/**
 * Learner Feedback Hub (v6.6.4)
 * Shared modal (#learner-feedback-modal), header/drawer triggers, and inline end-of-unit/exam card.
 * Uses calm, respectful, generic Hebrew with zero hardcoded personal names.
 */
(function (globalScope) {
  const FEEDBACK_CATEGORIES = [
    'משהו לא היה מובן 🤔',
    'רעיון לשיפור 💡',
    'אהבתי מאוד ⭐'
  ];

  const SUCCESS_TOAST_TEXT = 'תודה רבה! ההערה שלך נשלחה ותעזור לנו לשפר את המערכת 💡';
  const ALLOWED_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
  const MAX_ATTACHMENT_WIDTH = 1280;
  const ATTACHMENT_JPEG_QUALITY = 0.78;
  const MAX_ATTACHMENT_BASE64_CHARS = 1800000;
  const MAX_ATTACHMENT_FILENAME_CHARS = 80;

  function sanitizeAttachmentFilename(rawName, mimeType) {
    const rawStr = String(rawName || '').trim();
    const baseName = rawStr.split(/[\\/]/).pop() || '';
    const cleaned = baseName
      .replace(/[^A-Za-z0-9._-]/g, '_')
      .replace(/^\.+/, '')
      .slice(0, MAX_ATTACHMENT_FILENAME_CHARS);

    if (cleaned) {
      return cleaned;
    }
    if (mimeType === 'image/png') {
      return 'feedback-screenshot.png';
    }
    if (mimeType === 'image/webp') {
      return 'feedback-screenshot.webp';
    }
    return 'feedback-screenshot.jpg';
  }

  function parseDataUrl(dataUrl) {
    if (typeof dataUrl !== 'string') {
      return null;
    }
    const trimmed = dataUrl.trim();
    const match = trimmed.match(/^data:([^;,]+);base64,([\s\S]*)$/i);
    if (!match) {
      return null;
    }
    const mimeType = String(match[1] || '').trim().toLowerCase();
    const base64 = String(match[2] || '').replace(/\s+/g, '');
    if (!mimeType || !base64) {
      return null;
    }
    return { mimeType, base64 };
  }

  function formatApproxSizeKb(base64Str) {
    const length = String(base64Str || '').length;
    const approxBytes = Math.round((length * 3) / 4);
    const kb = Math.max(1, Math.round(approxBytes / 1024));
    return `${kb} KB`;
  }

  function readBlobAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (typeof FileReader === 'undefined') {
        reject(new Error('הדפדפן אינו תומך בקריאת קבצים כרגע.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string' && reader.result) {
          resolve(reader.result);
        } else {
          reject(new Error('לא הצלחנו לקרוא את התמונה שבחרת.'));
        }
      };
      reader.onerror = () => {
        reject(new Error('אירעה שגיאה בקריאת הקובץ. נסה לבחור תמונה אחרת.'));
      };
      reader.readAsDataURL(file);
    });
  }

  function compressImageDataUrlViaCanvas(dataUrl, fallbackMimeType) {
    return new Promise((resolve) => {
      const hasDoc = typeof document !== 'undefined' && typeof document.createElement === 'function';
      const hasImage = typeof Image === 'function';
      if (!hasDoc || !hasImage) {
        resolve({ dataUrl, mimeType: fallbackMimeType });
        return;
      }

      const canvas = document.createElement('canvas');
      if (!canvas || typeof canvas.getContext !== 'function' || typeof canvas.toDataURL !== 'function') {
        resolve({ dataUrl, mimeType: fallbackMimeType });
        return;
      }

      const img = new Image();
      img.onload = () => {
        try {
          const origWidth = Number(img.naturalWidth || img.width || 0);
          const origHeight = Number(img.naturalHeight || img.height || 0);
          if (origWidth <= 0 || origHeight <= 0) {
            resolve({ dataUrl, mimeType: fallbackMimeType });
            return;
          }

          let targetWidth = origWidth;
          let targetHeight = origHeight;
          if (origWidth > MAX_ATTACHMENT_WIDTH) {
            const scale = MAX_ATTACHMENT_WIDTH / origWidth;
            targetWidth = MAX_ATTACHMENT_WIDTH;
            targetHeight = Math.max(1, Math.round(origHeight * scale));
          }

          canvas.width = targetWidth;
          canvas.height = targetHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve({ dataUrl, mimeType: fallbackMimeType });
            return;
          }

          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, targetWidth, targetHeight);
          ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

          const compressedUrl = canvas.toDataURL('image/jpeg', ATTACHMENT_JPEG_QUALITY);
          const parsedCompressed = parseDataUrl(compressedUrl);
          if (parsedCompressed && parsedCompressed.base64) {
            resolve({ dataUrl: compressedUrl, mimeType: parsedCompressed.mimeType });
          } else {
            resolve({ dataUrl, mimeType: fallbackMimeType });
          }
        } catch (_err) {
          resolve({ dataUrl, mimeType: fallbackMimeType });
        }
      };
      img.onerror = () => {
        resolve({ dataUrl, mimeType: fallbackMimeType });
      };
      img.src = dataUrl;
    });
  }

  async function prepareFeedbackImageAttachment(file) {
    if (!file || typeof file !== 'object') {
      throw new Error('לא נבחרה תמונה תקינה.');
    }

    const inputMime = String(file.type || '').trim().toLowerCase();
    if (!ALLOWED_IMAGE_MIMES.includes(inputMime)) {
      throw new Error('אפשר לצרף רק תמונות מסוג PNG, JPEG או WebP.');
    }

    const rawDataUrl = await readBlobAsDataUrl(file);
    const processed = await compressImageDataUrlViaCanvas(rawDataUrl, inputMime);
    const parsed = parseDataUrl(processed.dataUrl);
    if (!parsed || !parsed.base64) {
      throw new Error('לא ניתן היה לעבד את התמונה שנבחרה.');
    }

    const finalMime = ALLOWED_IMAGE_MIMES.includes(parsed.mimeType) ? parsed.mimeType : inputMime;
    if (parsed.base64.length >= MAX_ATTACHMENT_BASE64_CHARS) {
      throw new Error('התמונה גדולה מדי גם לאחר דחיסה. נסה צילום מסך קטן יותר.');
    }

    const filename = sanitizeAttachmentFilename(file.name, finalMime);
    return {
      mimeType: finalMime,
      base64: parsed.base64,
      filename
    };
  }

  function findModalElement(modal, id) {
    if (modal && typeof modal.querySelector === 'function') {
      const inside = modal.querySelector(`#${id}`);
      if (inside) {
        return inside;
      }
    }
    if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
      return document.getElementById(id);
    }
    return null;
  }

  function showStatusMessage(statusBox, levelClass, text) {
    if (!statusBox) {
      return;
    }
    statusBox.style.display = 'block';
    statusBox.className = `learner-feedback-status ${levelClass}`;
    statusBox.textContent = text;
  }

  function escapeFeedbackHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getOpsClient() {
    return globalScope.OpsClient || (typeof window !== 'undefined' ? window.OpsClient : null) || null;
  }

  function notifyToast(msg, type = 'success') {
    if (typeof globalScope.showToast === 'function') {
      globalScope.showToast(msg, type);
    } else if (typeof showToast === 'function') {
      showToast(msg, type);
    }
  }

  const FeedbackHub = {
    _initialized: false,
    _pasteListenerBound: false,
    _selectedCategory: FEEDBACK_CATEGORIES[0],
    _pendingContextExtra: null,
    _pendingAttachment: null,
    prepareFeedbackImageAttachment,

    init() {
      if (typeof document === 'undefined' || !document.body) return;
      this._ensureModalDom();
      this._bindHeaderButton();
      this._bindPasteListener();
      this._initialized = true;
    },

    _bindHeaderButton() {
      const headerBtn = document.getElementById('global-feedback-btn');
      if (headerBtn) {
        headerBtn.onclick = () => {
          this.openModal({
            contextExtra: { source: 'top_header_button' }
          });
        };
      }
    },

    _ensureModalDom() {
      if (typeof document === 'undefined' || !document.body) return null;
      let modal = document.getElementById('learner-feedback-modal');
      if (modal) return modal;

      modal = document.createElement('div');
      modal.id = 'learner-feedback-modal';
      modal.className = 'learner-feedback-overlay';
      modal.setAttribute('dir', 'rtl');
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'learner-feedback-modal-title');
      modal.style.display = 'none';

      const pillsHtml = FEEDBACK_CATEGORIES.map((cat, idx) => `
        <button
          type="button"
          class="feedback-pill-btn${idx === 0 ? ' active' : ''}"
          data-feedback-category="${escapeFeedbackHtml(cat)}"
          aria-pressed="${idx === 0 ? 'true' : 'false'}"
        >${escapeFeedbackHtml(cat)}</button>
      `).join('');

      modal.innerHTML = `
        <div class="learner-feedback-card">
          <div class="learner-feedback-header">
            <h3 id="learner-feedback-modal-title" class="learner-feedback-title">💬 יש לך הערה, רעיון או משהו שלא היה מובן?</h3>
            <button type="button" id="learner-feedback-close-btn" class="learner-feedback-close-btn" aria-label="סגור חלונית משוב">✕</button>
          </div>
          <p class="learner-feedback-subtitle">
            נשמח לשמוע ממך בקצרה — ההודעה תישלח עם הקשר המסך הנוכחי כדי שנוכל להשתפר מהר.
          </p>
          <div id="learner-feedback-pills" class="feedback-pills-row" role="group" aria-label="בחירת סוג המשוב">
            ${pillsHtml}
          </div>
          <textarea
            id="learner-feedback-textarea"
            class="styled-textarea learner-feedback-textarea"
            dir="rtl"
            rows="4"
            maxlength="1500"
            placeholder="כתוב כאן חופשי מה הפריע לך, מה כדאי לשפר או מה אהבת — ההודעה תגיע ישירות אלינו לשיפור המערכת..."
          ></textarea>
          <div class="learner-feedback-attachment-section" style="margin-top: 0.65rem; display: flex; flex-direction: column; gap: 0.5rem;">
            <input type="file" id="learner-feedback-file-input" accept="image/png,image/jpeg,image/webp" style="display: none;">
            <div style="display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap;">
              <button type="button" id="learner-feedback-attach-btn" class="secondary-btn" style="font-size: 0.88rem; padding: 0.4rem 0.85rem;">📷 צרף צילום מסך (או הדבק Ctrl+V)</button>
            </div>
            <div id="learner-feedback-attachment-preview" style="display: none; align-items: center; gap: 0.75rem; padding: 0.5rem 0.75rem; border: 1px solid #cbd5e1; border-radius: 10px; background: #f8fafc;">
              <img id="learner-feedback-attachment-thumb" alt="תצוגה מקדימה של צילום מסך מצורף" style="width: 56px; height: 56px; object-fit: cover; border-radius: 6px; border: 1px solid #e2e8f0; background: #ffffff;">
              <span id="learner-feedback-attachment-info" style="font-size: 0.85rem; color: #334155; flex: 1; word-break: break-word;"></span>
              <button type="button" id="learner-feedback-remove-attachment-btn" class="secondary-btn" style="font-size: 0.82rem; padding: 0.3rem 0.65rem;">✕ הסר</button>
            </div>
          </div>
          <div id="learner-feedback-status" class="learner-feedback-status" style="display: none;"></div>
          <div class="learner-feedback-actions">
            <button type="button" id="learner-feedback-cancel-btn" class="secondary-btn">ביטול</button>
            <button type="button" id="learner-feedback-submit-btn" class="primary-btn">
              <span>שלח משוב ✉️</span>
            </button>
          </div>
        </div>
      `;

      document.body.appendChild(modal);
      this._bindModalEvents(modal);
      this._bindPasteListener();
      return modal;
    },

    _isModalOpen() {
      if (typeof document === 'undefined' || typeof document.getElementById !== 'function') {
        return false;
      }
      const modal = document.getElementById('learner-feedback-modal');
      if (!modal) {
        return false;
      }
      if (modal.classList && typeof modal.classList.contains === 'function' && modal.classList.contains('open')) {
        return true;
      }
      return Boolean(modal.style && modal.style.display && modal.style.display !== 'none');
    },

    _setAttachmentPreview(attachment, modal) {
      this._pendingAttachment = attachment;
      const previewBox = findModalElement(modal, 'learner-feedback-attachment-preview');
      const thumbImg = findModalElement(modal, 'learner-feedback-attachment-thumb');
      const infoSpan = findModalElement(modal, 'learner-feedback-attachment-info');

      if (!attachment) {
        if (previewBox && previewBox.style) {
          previewBox.style.display = 'none';
        }
        if (thumbImg) {
          thumbImg.src = '';
          if (typeof thumbImg.removeAttribute === 'function') {
            thumbImg.removeAttribute('src');
          }
        }
        if (infoSpan) {
          infoSpan.textContent = '';
        }
        return;
      }

      if (thumbImg) {
        thumbImg.src = `data:${attachment.mimeType};base64,${attachment.base64}`;
      }
      if (infoSpan) {
        const sizeLabel = formatApproxSizeKb(attachment.base64);
        infoSpan.textContent = `${attachment.filename} (${sizeLabel})`;
      }
      if (previewBox && previewBox.style) {
        previewBox.style.display = 'flex';
      }
    },

    _clearPendingAttachment(modal) {
      this._setAttachmentPreview(null, modal);
      const fileInput = findModalElement(modal, 'learner-feedback-file-input');
      if (fileInput) {
        fileInput.value = '';
      }
    },

    async _handleSelectedImageFile(file, modal) {
      const statusBox = findModalElement(modal, 'learner-feedback-status');
      try {
        const attachment = await prepareFeedbackImageAttachment(file);
        this._setAttachmentPreview(attachment, modal);
        if (statusBox && statusBox.style) {
          statusBox.style.display = 'none';
          statusBox.textContent = '';
        }
      } catch (err) {
        const errText = (err && err.message) ? err.message : 'לא ניתן היה לצרף את התמונה שנבחרה.';
        showStatusMessage(statusBox, 'error', errText);
      }
    },

    _bindPasteListener() {
      if (this._pasteListenerBound) {
        return;
      }
      if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') {
        return;
      }
      this._pasteListenerBound = true;

      document.addEventListener('paste', (event) => {
        if (!this._isModalOpen()) {
          return;
        }
        const items = event && event.clipboardData ? event.clipboardData.items : null;
        if (!items || !items.length) {
          return;
        }

        let imageFile = null;
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i];
          if (item && typeof item.type === 'string' && item.type.indexOf('image/') === 0) {
            if (typeof item.getAsFile === 'function') {
              imageFile = item.getAsFile();
              if (imageFile) {
                break;
              }
            }
          }
        }

        if (!imageFile) {
          return;
        }

        if (event && typeof event.preventDefault === 'function') {
          event.preventDefault();
        }
        const modal = document.getElementById('learner-feedback-modal');
        this._handleSelectedImageFile(imageFile, modal);
      });
    },

    _bindModalEvents(modal) {
      const closeBtn = findModalElement(modal, 'learner-feedback-close-btn');
      const cancelBtn = findModalElement(modal, 'learner-feedback-cancel-btn');
      const submitBtn = findModalElement(modal, 'learner-feedback-submit-btn');
      const textarea = findModalElement(modal, 'learner-feedback-textarea');
      const statusBox = findModalElement(modal, 'learner-feedback-status');
      const attachBtn = findModalElement(modal, 'learner-feedback-attach-btn');
      const fileInput = findModalElement(modal, 'learner-feedback-file-input');
      const removeAttachBtn = findModalElement(modal, 'learner-feedback-remove-attachment-btn');
      const pills = modal.querySelectorAll('.feedback-pill-btn');

      if (closeBtn) closeBtn.onclick = () => this.closeModal();
      if (cancelBtn) cancelBtn.onclick = () => this.closeModal();

      if (attachBtn && fileInput) {
        attachBtn.onclick = () => {
          if (typeof fileInput.click === 'function') {
            fileInput.click();
          }
        };
      }

      if (fileInput) {
        fileInput.onchange = async () => {
          const files = fileInput.files;
          const file = files && files.length > 0 ? files[0] : null;
          if (!file) {
            return;
          }
          await this._handleSelectedImageFile(file, modal);
          fileInput.value = '';
        };
      }

      if (removeAttachBtn) {
        removeAttachBtn.onclick = () => {
          this._clearPendingAttachment(modal);
        };
      }

      modal.onclick = (e) => {
        if (e && e.target === modal) {
          this.closeModal();
        }
      };

      Array.from(pills || []).forEach((pill) => {
        pill.onclick = () => {
          const cat = pill.getAttribute('data-feedback-category') || pill.textContent || FEEDBACK_CATEGORIES[0];
          this._selectedCategory = cat;
          Array.from(pills).forEach((p) => {
            const isActive = p === pill;
            if (p.classList) p.classList.toggle('active', isActive);
            p.setAttribute('aria-pressed', isActive ? 'true' : 'false');
          });
        };
      });

      if (submitBtn && textarea) {
        submitBtn.onclick = async () => {
          const text = String(textarea.value || '').trim();
          if (!text) {
            showStatusMessage(statusBox, 'warning', 'אנא כתוב כמה מילים לפני השליחה.');
            if (typeof textarea.focus === 'function') textarea.focus();
            return;
          }

          const opsClient = getOpsClient();
          if (!opsClient || typeof opsClient.sendFeedback !== 'function') {
            showStatusMessage(statusBox, 'error', 'שירות השליחה אינו זמין כרגע.');
            return;
          }

          const defaultHtml = '<span>שלח משוב ✉️</span>';
          submitBtn.disabled = true;
          submitBtn.innerHTML = '<span>שולח משוב...</span>';
          if (statusBox) statusBox.style.display = 'none';

          try {
            const result = await opsClient.sendFeedback({
              category: this._selectedCategory,
              message: text,
              contextExtra: this._pendingContextExtra || { source: 'feedback_modal' },
              attachment: this._pendingAttachment || null
            });

            if (result && result.ok) {
              textarea.value = '';
              this._clearPendingAttachment(modal);
              if (statusBox) statusBox.style.display = 'none';
              this.closeModal();
              notifyToast(SUCCESS_TOAST_TEXT, 'success');
            } else if (statusBox) {
              showStatusMessage(
                statusBox,
                'error',
                (result && result.error) || 'לא ניתן היה לשלוח את המשוב כרגע. נסה שוב בעוד רגע.'
              );
            }
          } finally {
            submitBtn.disabled = false;
            submitBtn.innerHTML = defaultHtml;
          }
        };
      }
    },

    openModal(options = {}) {
      if (typeof document === 'undefined' || !document.body) return;
      const modal = this._ensureModalDom();
      if (!modal) return;

      this._pendingContextExtra = options && options.contextExtra ? options.contextExtra : { source: 'feedback_modal' };
      if (options && options.defaultCategory && FEEDBACK_CATEGORIES.includes(options.defaultCategory)) {
        this._selectedCategory = options.defaultCategory;
      }

      const statusBox = modal.querySelector('#learner-feedback-status') || document.getElementById('learner-feedback-status');
      if (statusBox) {
        statusBox.style.display = 'none';
        statusBox.textContent = '';
      }

      modal.style.display = 'flex';
      if (modal.classList) modal.classList.add('open');

      const textarea = modal.querySelector('#learner-feedback-textarea') || document.getElementById('learner-feedback-textarea');
      if (textarea && typeof textarea.focus === 'function') {
        textarea.focus();
      }
    },

    closeModal() {
      if (typeof document === 'undefined') return;
      const modal = document.getElementById('learner-feedback-modal');
      this._clearPendingAttachment(modal);
      if (!modal) return;
      modal.style.display = 'none';
      if (modal.classList) modal.classList.remove('open');
    },

    renderInlineFeedbackCard(container, contextLabel = '') {
      if (!container || typeof document === 'undefined') return null;

      let selectedCategory = FEEDBACK_CATEGORIES[0];
      const card = document.createElement('div');
      card.className = 'inline-feedback-card';
      card.setAttribute('dir', 'rtl');

      const pillsHtml = FEEDBACK_CATEGORIES.map((cat, idx) => `
        <button
          type="button"
          class="feedback-pill-btn inline-feedback-pill${idx === 0 ? ' active' : ''}"
          data-feedback-category="${escapeFeedbackHtml(cat)}"
          aria-pressed="${idx === 0 ? 'true' : 'false'}"
        >${escapeFeedbackHtml(cat)}</button>
      `).join('');

      card.innerHTML = `
        <div class="inline-feedback-title">💬 איך היה? משהו לא היה מובן או יש רעיון לשיפור?</div>
        <div class="feedback-pills-row inline-feedback-pills">${pillsHtml}</div>
        <div class="inline-feedback-input-row">
          <textarea
            class="styled-textarea inline-feedback-textarea"
            dir="rtl"
            rows="2"
            maxlength="1500"
            placeholder="כתוב כאן משוב קצר (אופציונלי)..."
          ></textarea>
          <button type="button" class="primary-btn inline-feedback-send-btn">
            <span>שלח משוב ✉️</span>
          </button>
        </div>
        <div class="learner-feedback-status inline-feedback-status" style="display: none;"></div>
      `;

      container.innerHTML = '';
      container.appendChild(card);

      const pills = card.querySelectorAll('.inline-feedback-pill');
      const textarea = card.querySelector('.inline-feedback-textarea');
      const sendBtn = card.querySelector('.inline-feedback-send-btn');
      const statusBox = card.querySelector('.inline-feedback-status');

      Array.from(pills || []).forEach((pill) => {
        pill.onclick = () => {
          selectedCategory = pill.getAttribute('data-feedback-category') || pill.textContent || FEEDBACK_CATEGORIES[0];
          Array.from(pills).forEach((p) => {
            const active = p === pill;
            if (p.classList) p.classList.toggle('active', active);
            p.setAttribute('aria-pressed', active ? 'true' : 'false');
          });
        };
      });

      if (sendBtn && textarea) {
        sendBtn.onclick = async () => {
          const text = String(textarea.value || '').trim();
          if (!text) {
            if (statusBox) {
              statusBox.style.display = 'block';
              statusBox.className = 'learner-feedback-status warning';
              statusBox.textContent = 'אנא כתוב הערה קצרה לפני השליחה.';
            }
            if (typeof textarea.focus === 'function') textarea.focus();
            return;
          }

          const opsClient = getOpsClient();
          if (!opsClient || typeof opsClient.sendFeedback !== 'function') {
            if (statusBox) {
              statusBox.style.display = 'block';
              statusBox.className = 'learner-feedback-status error';
              statusBox.textContent = 'ערוץ השליחה אינו זמין כרגע.';
            }
            return;
          }

          const defaultHtml = '<span>שלח משוב ✉️</span>';
          sendBtn.disabled = true;
          sendBtn.innerHTML = '<span>שולח...</span>';
          if (statusBox) statusBox.style.display = 'none';

          try {
            const result = await opsClient.sendFeedback({
              category: selectedCategory,
              message: text,
              contextExtra: {
                source: 'inline_completion_card',
                contextLabel: String(contextLabel || '').slice(0, 160)
              }
            });

            if (result && result.ok) {
              textarea.value = '';
              if (statusBox) {
                statusBox.style.display = 'block';
                statusBox.className = 'learner-feedback-status success';
                statusBox.textContent = SUCCESS_TOAST_TEXT;
              }
              notifyToast(SUCCESS_TOAST_TEXT, 'success');
            } else if (statusBox) {
              statusBox.style.display = 'block';
              statusBox.className = 'learner-feedback-status error';
              statusBox.textContent = (result && result.error) || 'לא ניתן היה לשלוח את המשוב כרגע.';
            }
          } finally {
            sendBtn.disabled = false;
            sendBtn.innerHTML = defaultHtml;
          }
        };
      }

      return card;
    }
  };

  globalScope.FeedbackHub = FeedbackHub;
})(typeof window !== 'undefined' ? window : globalThis);
