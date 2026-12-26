/**
 * Client-Side Operations Telemetry, Offline Banner & Remote Control Channel (v6.6.4)
 * Exposes `window.OpsClient` without any hardcoded secrets or personal identifiers.
 */
(function (globalScope) {
  const SEEN_NOTICES_KEY = 'SEEN_OPS_NOTICES_V1';
  const CLOUD_GATEWAY_STORAGE_KEY = 'cloud_gateway_url';
  const ERROR_COOLDOWN_MS = 15 * 60 * 1000;
  const OFFLINE_BANNER_TEXT = '📡 אין חיבור לאינטרנט — המערכת ממשיכה לעבוד במצב מקומי עם תשובות מערכת';

  const RETIRED_GROQ_MODELS = new Set([
    'meta-llama/llama-4-scout-17b-16e-instruct',
    'qwen/qwen3-32b',
    'llama-3.3-70b-versatile',
    'llama-3.1-8b-instant'
  ]);
  const LEGACY_GEMINI_RE = /^gemini-2\.5-|gemini-3\.[78]|gemini-1\.0/i;
  const KEY_LEAK_REGEX = /(?:[Bb]earer\s+[0-9A-Za-z._-]+|AIza[0-9A-Za-z_-]*|gsk_[0-9A-Za-z_-]*|ghp_[0-9A-Za-z_-]*|github_pat_[0-9A-Za-z_]*|sk-or-(?:v1-)?[0-9A-Za-z_-]*)/g;
  const PLACEHOLDER_UNIT_TITLES = new Set([
    'טוען יחידה...',
    'טוען יחידה',
    'טוען...',
    'טוען',
    'טוען שיעור...',
    'טוען שיעור',
    'טוען מבחן...',
    'טוען מבחן',
    'loading...',
    'loading',
    'loading unit...',
    'loading unit'
  ]);

  function redactSecretsString(val) {
    return String(val === null || val === undefined ? '' : val).replace(KEY_LEAK_REGEX, '[REDACTED]');
  }

  function redactSecretsDeep(value, depth = 0) {
    if (depth > 6 || value === null || value === undefined) return value;
    if (typeof value === 'string') return redactSecretsString(value);
    if (value instanceof Error) {
      return {
        name: redactSecretsString(value.name || 'Error'),
        message: redactSecretsString(value.message || ''),
        stack: redactSecretsString(String(value.stack || '').slice(0, 500))
      };
    }
    if (Array.isArray(value)) return value.map((item) => redactSecretsDeep(item, depth + 1));
    if (typeof value === 'object') {
      const clean = {};
      for (const [k, v] of Object.entries(value)) {
        if (/(?:api[-_]?key|token|secret|password|authorization)/i.test(k)) {
          clean[k] = '[REDACTED]';
        } else {
          clean[k] = redactSecretsDeep(v, depth + 1);
        }
      }
      return clean;
    }
    return value;
  }

  function isPlaceholderUnitTitle(val) {
    const normalized = String(val === null || val === undefined ? '' : val)
      .replace(/\s+/g, ' ')
      .trim();
    if (!normalized) return true;
    const lower = normalized.toLowerCase();
    if (PLACEHOLDER_UNIT_TITLES.has(lower)) return true;
    if (/^[.\-–—…\s]+$/.test(normalized)) return true;
    if (/^(?:טוען(?:\s+(?:יחידה|שיעור|מבחן))?|loading(?:\s+unit)?)[.\s…]*$/i.test(normalized)) return true;
    return false;
  }

  function sanitizeUnitTitle(raw) {
    const normalized = String(raw === null || raw === undefined ? '' : raw)
      .replace(/\s+/g, ' ')
      .trim();
    if (isPlaceholderUnitTitle(normalized)) return '';
    return redactSecretsString(normalized).slice(0, 160);
  }

  function isUnitOrCheckpointView(viewId) {
    const normalized = String(viewId || '').trim().toLowerCase();
    return normalized === 'view-unit'
      || normalized === 'view-checkpoint'
      || normalized === 'unit'
      || normalized === 'checkpoint';
  }

  function normalizeFeedbackAttachment(attachment) {
    if (!attachment || typeof attachment !== 'object' || Array.isArray(attachment)) {
      return null;
    }
    const mimeType = typeof attachment.mimeType === 'string'
      ? attachment.mimeType.trim().toLowerCase()
      : '';
    const base64 = typeof attachment.base64 === 'string'
      ? attachment.base64.trim()
      : '';
    if (!mimeType || !base64) {
      return null;
    }
    const filename = typeof attachment.filename === 'string' && attachment.filename.trim()
      ? attachment.filename.trim().slice(0, 80)
      : 'feedback-screenshot.jpg';
    return { mimeType, base64, filename };
  }

  function sanitizeLogMeta(meta, depth = 0) {
    if (depth > 6 || meta === null || meta === undefined) {
      return meta;
    }
    if (typeof meta === 'string') {
      return redactSecretsString(meta);
    }
    if (meta instanceof Error) {
      return {
        name: redactSecretsString(meta.name || 'Error'),
        message: redactSecretsString(meta.message || ''),
        stack: redactSecretsString(String(meta.stack || '').slice(0, 500))
      };
    }
    if (Array.isArray(meta)) {
      return meta.map((item) => sanitizeLogMeta(item, depth + 1));
    }
    if (typeof meta === 'object') {
      const clean = {};
      for (const [k, v] of Object.entries(meta)) {
        if (k === 'attachment') {
          if (v && typeof v === 'object' && !Array.isArray(v)) {
            clean.attachment = {
              hasAttachment: Boolean(v.hasAttachment || (v.mimeType && v.base64)),
              mimeType: v.mimeType ? redactSecretsString(String(v.mimeType)) : '',
              filename: v.filename ? redactSecretsString(String(v.filename)) : ''
            };
          } else {
            clean.attachment = { hasAttachment: false, mimeType: '', filename: '' };
          }
        } else if (k === 'base64' || k === 'dataUrl') {
          clean[k] = '[OMITTED]';
        } else if (/(?:api[-_]?key|token|secret|password|authorization)/i.test(k)) {
          clean[k] = '[REDACTED]';
        } else {
          clean[k] = sanitizeLogMeta(v, depth + 1);
        }
      }
      return clean;
    }
    return meta;
  }

  function logOpsError(contextLabel, meta = {}) {
    try {
      const logger = (globalScope.console && typeof globalScope.console.error === 'function')
        ? globalScope.console
        : (typeof console !== 'undefined' ? console : null);
      if (!logger || typeof logger.error !== 'function') return;
      const cleanLabel = redactSecretsString(String(contextLabel || 'error').trim());
      const cleanMeta = sanitizeLogMeta(meta);
      logger.error(`[OpsClient] ${cleanLabel}`, cleanMeta);
    } catch (_e) {}
  }

  async function readErrorResponseDetails(res) {
    let serverError = '';
    let responseSnippet = '';
    if (!res) return { serverError, responseSnippet };

    let rawText = '';
    if (typeof res.text === 'function') {
      try {
        rawText = await res.text();
      } catch (_e) {}
    }
    if (rawText) {
      const trimmed = String(rawText).trim();
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object') {
          serverError = parsed.error || parsed.message || '';
        }
      } catch (_e) {}
      responseSnippet = redactSecretsString(trimmed).slice(0, 300);
      serverError = serverError ? redactSecretsString(serverError).slice(0, 300) : '';
      return { serverError, responseSnippet };
    }

    if (typeof res.json === 'function') {
      try {
        const errJson = await res.json();
        if (errJson && typeof errJson === 'object') {
          serverError = redactSecretsString(errJson.error || errJson.message || '').slice(0, 300);
          responseSnippet = redactSecretsString(JSON.stringify(errJson)).slice(0, 300);
        }
      } catch (_e) {}
    }
    return { serverError, responseSnippet };
  }

  function normalizeGatewayUrl(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return '';
    if (!/^https?:\/\//i.test(trimmed)) return '';
    return trimmed.replace(/\/+$/, '');
  }

  function isOnlineNow() {
    if (typeof navigator === 'undefined') return true;
    return navigator.onLine !== false;
  }

  function readSeenNoticeIds() {
    try {
      const raw = globalScope.localStorage?.getItem(SEEN_NOTICES_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch (_e) {
      return [];
    }
  }

  function markNoticeIdSeen(noticeId) {
    try {
      const id = String(noticeId || '').trim();
      if (!id || !globalScope.localStorage) return;
      const existing = readSeenNoticeIds();
      if (!existing.includes(id)) {
        existing.push(id);
        globalScope.localStorage.setItem(SEEN_NOTICES_KEY, JSON.stringify(existing));
      }
    } catch (_e) {}
  }

  function getActivePageContext() {
    try {
      const path = globalScope.location?.pathname || '';
      const activeTrack = globalScope.appState?.activeTrackId || globalScope.appState?.currentTrack || '';
      const activeView = globalScope.document?.querySelector?.('.view-section.active, .view.active')?.id || '';
      const aiCtx = globalScope.GlobalAiAssistant?.activeContext || null;

      const inUnitOrCheckpoint = isUnitOrCheckpointView(activeView);
      const aiCtxView = aiCtx?.currentView ? String(aiCtx.currentView) : '';
      const canUseAiCtxUnit = Boolean(
        aiCtx && (
          (inUnitOrCheckpoint && (!aiCtxView || isUnitOrCheckpointView(aiCtxView)))
          || (!activeView && isUnitOrCheckpointView(aiCtxView))
        )
      );

      let domUnitTitle = '';
      if (inUnitOrCheckpoint) {
        const normalizedView = String(activeView || '').trim().toLowerCase();
        const candidateIds = (normalizedView === 'view-checkpoint' || normalizedView === 'checkpoint')
          ? ['checkpoint-view-header']
          : ['unit-main-title', 'unit-view-title'];
        for (const elId of candidateIds) {
          const el = globalScope.document?.getElementById?.(elId);
          const candidate = sanitizeUnitTitle(el ? el.textContent : '');
          if (candidate) {
            domUnitTitle = candidate;
            break;
          }
        }
      }

      const aiUnitTitle = canUseAiCtxUnit ? sanitizeUnitTitle(aiCtx?.unitTitle) : '';
      const unitTitle = aiUnitTitle || domUnitTitle || '';
      const slideLabel = sanitizeUnitTitle(aiCtx?.slideLabel);
      return {
        path: String(path).slice(0, 120),
        track: String(activeTrack),
        view: String(activeView),
        unitTitle,
        slideLabel
      };
    } catch (_e) {
      return {};
    }
  }

  function mergeUniqueModels(remoteList, existingList, filterFn) {
    const validRemote = (Array.isArray(remoteList) ? remoteList : [])
      .map((m) => String(m || '').trim())
      .filter((m) => m && (!filterFn || filterFn(m)));
    const validExisting = (Array.isArray(existingList) ? existingList : [])
      .map((m) => String(m || '').trim())
      .filter((m) => m && (!filterFn || filterFn(m)));
    return [...new Set([...validRemote, ...validExisting])];
  }

  function applyRemoteModelsToRuntime(remoteModels) {
    if (!remoteModels || typeof remoteModels !== 'object') return;
    const aiService = globalScope.AIService;
    if (!aiService || typeof aiService !== 'object') return;

    if (Array.isArray(remoteModels.groqText) && remoteModels.groqText.length > 0) {
      aiService.groqModels = mergeUniqueModels(
        remoteModels.groqText,
        aiService.groqModels,
        (m) => !RETIRED_GROQ_MODELS.has(m)
      );
    }
    if (Array.isArray(remoteModels.groqVision) && remoteModels.groqVision.length > 0) {
      aiService.groqVisionModels = mergeUniqueModels(
        remoteModels.groqVision,
        aiService.groqVisionModels,
        (m) => !RETIRED_GROQ_MODELS.has(m)
      );
    }
    if (Array.isArray(remoteModels.gemini) && remoteModels.gemini.length > 0) {
      aiService.geminiModels = mergeUniqueModels(
        remoteModels.gemini,
        aiService.geminiModels,
        (m) => !LEGACY_GEMINI_RE.test(m)
      );
    }
    if (Array.isArray(remoteModels.openrouter) && remoteModels.openrouter.length > 0) {
      aiService.openrouterModels = mergeUniqueModels(
        remoteModels.openrouter,
        aiService.openrouterModels
      );
    }
  }

  function ensureOfflineBannerElement() {
    const doc = globalScope.document;
    if (!doc || !doc.createElement) return null;
    let banner = doc.getElementById('ops-offline-banner');
    if (banner) return banner;

    banner = doc.createElement('div');
    banner.id = 'ops-offline-banner';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    banner.setAttribute('dir', 'rtl');
    banner.style.cssText = [
      'display: none',
      'position: sticky',
      'top: 0',
      'z-index: 9500',
      'width: 100%',
      'box-sizing: border-box',
      'padding: 0.55rem 1rem',
      'background: #fffbeb',
      'color: #92400e',
      'border-bottom: 1px solid #fde68a',
      'font-size: 0.92rem',
      'font-weight: 600',
      'text-align: center',
      'box-shadow: 0 2px 6px rgba(15, 23, 42, 0.06)'
    ].join('; ');
    banner.textContent = OFFLINE_BANNER_TEXT;

    if (doc.body && typeof doc.body.insertBefore === 'function') {
      doc.body.insertBefore(banner, doc.body.firstChild || null);
    }
    return banner;
  }

  function showAnnouncementModal(announcement) {
    const doc = globalScope.document;
    if (!doc || !doc.createElement || !doc.body) return;
    if (doc.getElementById('ops-announcement-modal')) return;

    const id = String(announcement?.id || '').trim();
    const title = String(announcement?.title || 'עדכון מערכת').trim();
    const message = String(announcement?.message || announcement?.body || announcement?.text || '').trim();
    if (!id || !message) return;

    const overlay = doc.createElement('div');
    overlay.id = 'ops-announcement-modal';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('dir', 'rtl');
    overlay.style.cssText = [
      'position: fixed',
      'inset: 0',
      'z-index: 9900',
      'display: flex',
      'align-items: center',
      'justify-content: center',
      'padding: 1rem',
      'background: rgba(15, 23, 42, 0.42)'
    ].join('; ');

    const card = doc.createElement('div');
    card.style.cssText = [
      'width: 100%',
      'max-width: 440px',
      'background: #ffffff',
      'color: #0f172a',
      'border-radius: 16px',
      'padding: 1.5rem',
      'border: 1px solid #e2e8f0',
      'box-shadow: 0 18px 40px rgba(15, 23, 42, 0.16)',
      'text-align: right'
    ].join('; ');

    const heading = doc.createElement('h3');
    heading.style.cssText = 'margin: 0 0 0.65rem 0; font-size: 1.15rem; font-weight: 700; color: #0f172a;';
    heading.textContent = title;

    const bodyPara = doc.createElement('p');
    bodyPara.style.cssText = 'margin: 0 0 1.2rem 0; font-size: 0.98rem; line-height: 1.6; color: #334155; white-space: pre-line;';
    bodyPara.textContent = message;

    const btnWrap = doc.createElement('div');
    btnWrap.style.cssText = 'display: flex; justify-content: flex-end;';

    const confirmBtn = doc.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.id = 'ops-announcement-dismiss-btn';
    confirmBtn.className = 'primary-btn';
    confirmBtn.style.cssText = 'padding: 0.6rem 1.25rem; border-radius: 10px; font-weight: 700; cursor: pointer;';
    confirmBtn.textContent = 'הבנתי, ממשיכים ✨';

    const closeModal = () => {
      markNoticeIdSeen(id);
      if (typeof overlay.remove === 'function') {
        overlay.remove();
      } else if (overlay.parentElement) {
        overlay.parentElement.removeChild(overlay);
      }
    };

    confirmBtn.onclick = closeModal;
    btnWrap.appendChild(confirmBtn);
    card.appendChild(heading);
    card.appendChild(bodyPara);
    card.appendChild(btnWrap);
    overlay.appendChild(card);
    doc.body.appendChild(overlay);
  }

  const OpsClient = {
    _initialized: false,
    _offlineMonitorInitialized: false,
    _recentErrorTimestamps: new Map(),

    getActivePageContext() {
      return getActivePageContext();
    },

    getGatewayUrl() {
      const fromOps = globalScope.__OPS_CONTROL__?.cloudGatewayUrl || '';
      let fromStorage = '';
      try {
        fromStorage = globalScope.localStorage?.getItem(CLOUD_GATEWAY_STORAGE_KEY) || '';
      } catch (_e) {}
      return normalizeGatewayUrl(fromOps || fromStorage);
    },

    updateOfflineBanner() {
      const banner = ensureOfflineBannerElement();
      if (!banner) return false;
      const offline = !isOnlineNow();
      banner.style.display = offline ? 'block' : 'none';
      return offline;
    },

    initOfflineMonitor() {
      this.updateOfflineBanner();
      if (this._offlineMonitorInitialized) return;
      this._offlineMonitorInitialized = true;

      const onConnectivityChange = () => {
        this.updateOfflineBanner();
      };
      if (typeof globalScope.addEventListener === 'function') {
        globalScope.addEventListener('offline', onConnectivityChange);
        globalScope.addEventListener('online', onConnectivityChange);
      }
    },

    async loadOpsControl() {
      if (!isOnlineNow()) return null;
      if (typeof globalScope.fetch !== 'function') return null;

      try {
        const res = await globalScope.fetch(`./ops_control.json?t=${Date.now()}`, {
          cache: 'no-store'
        });
        if (!res || !res.ok) return null;
        const data = await res.json();
        if (!data || typeof data !== 'object') return null;

        globalScope.__OPS_CONTROL__ = data;
        applyRemoteModelsToRuntime(data.remoteModels);

        if (Array.isArray(data.announcements) && data.announcements.length > 0) {
          const seenIds = readSeenNoticeIds();
          const nextUnseen = data.announcements.find((item) => {
            if (!item || typeof item !== 'object') return false;
            const id = String(item.id || '').trim();
            const text = String(item.message || item.body || item.text || '').trim();
            return Boolean(id && text && !seenIds.includes(id));
          });
          if (nextUnseen) {
            showAnnouncementModal(nextUnseen);
          }
        }
        return data;
      } catch (_silentErr) {
        return null;
      }
    },

    async _postNotify(type, title, details) {
      let endpoint = '';
      let pageContext = {};
      let timestamp = new Date().toISOString();
      try {
        if (!isOnlineNow()) return false;
        const gatewayUrl = this.getGatewayUrl();
        if (!gatewayUrl || typeof globalScope.fetch !== 'function') return false;

        const cleanTitle = redactSecretsString(String(title || '').trim()).slice(0, 180);
        if (!cleanTitle) return false;

        endpoint = `${gatewayUrl}/api/notify`;
        pageContext = getActivePageContext();
        timestamp = new Date().toISOString();

        const payload = {
          type,
          title: cleanTitle,
          details: redactSecretsDeep(details ?? ''),
          timestamp,
          pageContext
        };

        const res = await globalScope.fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        if (!res || !res.ok) {
          const { serverError, responseSnippet } = await readErrorResponseDetails(res);
          logOpsError('_postNotify HTTP failure', {
            type,
            endpoint,
            status: res ? res.status : null,
            statusText: res?.statusText ? String(res.statusText) : '',
            serverError,
            responseSnippet,
            pageContext,
            timestamp
          });
          return false;
        }
        return true;
      } catch (err) {
        logOpsError('_postNotify exception', {
          type,
          endpoint,
          name: err?.name || 'Error',
          message: err?.message || String(err || ''),
          stack: String(err?.stack || '').slice(0, 500),
          pageContext,
          timestamp
        });
        return false;
      }
    },

    async reportAchievement(title, details = {}) {
      return await this._postNotify('achievement', title, details);
    },

    async sendFeedback({ category = 'משהו לא היה מובן 🤔', message = '', contextExtra = null, attachment = null } = {}) {
      let endpoint = '';
      let pageContext = {};
      let timestamp = new Date().toISOString();
      const normalizedAttachment = normalizeFeedbackAttachment(attachment);
      const attachmentLogInfo = normalizedAttachment
        ? {
            hasAttachment: true,
            mimeType: normalizedAttachment.mimeType,
            filename: normalizedAttachment.filename
          }
        : null;
      try {
        const cleanMessage = redactSecretsString(String(message || '').trim());
        if (!cleanMessage) {
          return { ok: false, error: 'אנא כתוב כמה מילים לפני השליחה.' };
        }
        if (cleanMessage.length > 1500) {
          return { ok: false, error: 'ההודעה ארוכה מדי (עד 1,500 תווים).' };
        }
        if (!isOnlineNow()) {
          return { ok: false, error: 'אין חיבור לאינטרנט כרגע — אפשר לנסות שוב כשהחיבור יחזור.' };
        }
        const gatewayUrl = this.getGatewayUrl();
        if (!gatewayUrl || typeof globalScope.fetch !== 'function') {
          return { ok: false, error: 'ערוץ השליחה לענן אינו זמין כרגע.' };
        }

        const cleanCategory = redactSecretsString(String(category || 'משוב כללי').trim()).slice(0, 80) || 'משוב כללי';
        const baseContext = getActivePageContext();
        const sanitizedExtra = contextExtra ? redactSecretsDeep(contextExtra) : null;
        if (sanitizedExtra && typeof sanitizedExtra === 'object') {
          if ('unitTitle' in sanitizedExtra) {
            sanitizedExtra.unitTitle = sanitizeUnitTitle(sanitizedExtra.unitTitle);
          }
          if (sanitizedExtra.activeContext && typeof sanitizedExtra.activeContext === 'object' && 'unitTitle' in sanitizedExtra.activeContext) {
            sanitizedExtra.activeContext.unitTitle = sanitizeUnitTitle(sanitizedExtra.activeContext.unitTitle);
          }
        }
        const resolvedUnitTitle = sanitizeUnitTitle(sanitizedExtra?.activeContext?.unitTitle)
          || sanitizeUnitTitle(sanitizedExtra?.unitTitle)
          || sanitizeUnitTitle(baseContext.unitTitle)
          || '';
        const resolvedSlideLabel = sanitizeUnitTitle(sanitizedExtra?.activeContext?.slideLabel)
          || sanitizeUnitTitle(sanitizedExtra?.slideLabel)
          || sanitizeUnitTitle(baseContext.slideLabel)
          || '';

        pageContext = redactSecretsDeep({
          ...baseContext,
          unitTitle: resolvedUnitTitle,
          slideLabel: resolvedSlideLabel,
          extra: sanitizedExtra
        });

        const cleanTitle = redactSecretsString(`משוב מהלומד (${cleanCategory})`).slice(0, 180);
        endpoint = `${gatewayUrl}/api/notify`;
        timestamp = new Date().toISOString();
        const payload = {
          type: 'feedback',
          title: cleanTitle,
          details: redactSecretsDeep({
            category: cleanCategory,
            message: cleanMessage,
            unitTitle: resolvedUnitTitle,
            slideLabel: resolvedSlideLabel,
            contextExtra: sanitizedExtra
          }),
          timestamp,
          pageContext
        };

        if (normalizedAttachment) {
          payload.attachment = {
            mimeType: normalizedAttachment.mimeType,
            base64: normalizedAttachment.base64,
            filename: normalizedAttachment.filename
          };
        }

        const res = await globalScope.fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });

        if (!res || !res.ok) {
          const { serverError, responseSnippet } = await readErrorResponseDetails(res);
          const errorMeta = {
            type: 'feedback',
            endpoint,
            status: res ? res.status : null,
            statusText: res?.statusText ? String(res.statusText) : '',
            serverError,
            responseSnippet,
            pageContext,
            timestamp
          };
          if (attachmentLogInfo) {
            errorMeta.attachment = attachmentLogInfo;
          }
          logOpsError('sendFeedback HTTP failure', errorMeta);
          return {
            ok: false,
            error: serverError || 'לא הצלחנו לשלוח את המשוב כרגע. נסה שוב בעוד רגע.'
          };
        }

        return { ok: true };
      } catch (err) {
        const catchMeta = {
          type: 'feedback',
          endpoint,
          name: err?.name || 'Error',
          message: err?.message || String(err || ''),
          stack: String(err?.stack || '').slice(0, 500),
          pageContext,
          timestamp
        };
        if (attachmentLogInfo) {
          catchMeta.attachment = attachmentLogInfo;
        }
        logOpsError('sendFeedback exception', catchMeta);
        return { ok: false, error: 'שגיאה זמנית בשליחת המשוב. אנא נסה שוב מאוחר יותר.' };
      }
    },

    async reportError(title, details = {}) {
      try {
        const cleanTitle = redactSecretsString(String(title || '').trim()).slice(0, 180);
        if (!cleanTitle) return false;

        const rawDetailsText = typeof details === 'string'
          ? details
          : JSON.stringify(redactSecretsDeep(details ?? ''));
        const signature = `${cleanTitle}::${String(rawDetailsText || '').slice(0, 160)}`;
        const now = Date.now();
        const lastSentAt = this._recentErrorTimestamps.get(signature) || 0;
        if (lastSentAt > 0 && (now - lastSentAt) < ERROR_COOLDOWN_MS) {
          return false;
        }
        this._recentErrorTimestamps.set(signature, now);

        // Keep deduplication cache bounded
        if (this._recentErrorTimestamps.size > 100) {
          for (const [sig, ts] of this._recentErrorTimestamps.entries()) {
            if ((now - ts) >= ERROR_COOLDOWN_MS) {
              this._recentErrorTimestamps.delete(sig);
            }
          }
        }

        return await this._postNotify('error', cleanTitle, details);
      } catch (_silentErr) {
        return false;
      }
    },

    init() {
      this.initOfflineMonitor();
      if (this._initialized) return;
      this._initialized = true;
      this.loadOpsControl();
    }
  };

  globalScope.OpsClient = OpsClient;

  if (globalScope.document && typeof globalScope.document.addEventListener === 'function') {
    if (globalScope.document.readyState === 'loading') {
      globalScope.document.addEventListener('DOMContentLoaded', () => {
        OpsClient.init();
      });
    } else {
      OpsClient.init();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
