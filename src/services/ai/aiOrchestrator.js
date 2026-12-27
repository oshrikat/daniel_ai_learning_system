/**
 * Multi-Tier AI Orchestrator & AIService
 * Coordinates Cloud Gateway, Gemini, Groq/Grok, and OpenRouter fallbacks with JSON guards and Hebrew sanitization.
 * Updated: 2026-12-27 19:45
 */

function createOrchestratorAbortError(message = 'הבקשה ל-AI בוטלה על ידי המשתמש') {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, 'AbortError');
  }
  const abortErr = new Error(message);
  abortErr.name = 'AbortError';
  return abortErr;
}

const DEPRECATED_OPENROUTER_MODELS = new Set([
  'google/gemini-2.0-flash-001',
  'google/gemini-2.0-flash-exp:free',
  'openai/gpt-3.5-turbo',
  'nvidia/nemotron-3-ultra-550b-a55b:free'
]);

const GROQ_VISION_MODEL_RE = /qwen3\.8|qwen\/qwen3\.8-27b|vision/i;

const RETIRED_GROQ_MODELS = new Set([
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'qwen/qwen3-32b',
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant'
]);

const ACTIVE_GROQ_TEXT_MODELS = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b'
];

const ACTIVE_GROQ_VISION_MODELS = [
  'qwen/qwen3.8-27b'
];

function isRetiredGroqModelId(id) {
  const trimmed = String(id || '').trim();
  if (!trimmed) return true;
  if (RETIRED_GROQ_MODELS.has(trimmed)) return true;
  return /allam-2-7b|orpheus|whisper|guard|llama-4-scout|qwen3-32b|llama-3\.3-70b-versatile|llama-3\.1-8b-instant/i.test(trimmed);
}

function isValidGroqVisionModelId(id) {
  const trimmed = String(id || '').trim();
  if (!trimmed || isRetiredGroqModelId(trimmed)) return false;
  if (/gpt-oss/i.test(trimmed)) return false;
  return GROQ_VISION_MODEL_RE.test(trimmed);
}

function sanitizeAndFilterGroqModels(cfg) {
  try {
    const lsGroq = localStorage.getItem('verified_groq_model') || '';
    if (lsGroq && isRetiredGroqModelId(lsGroq)) {
      localStorage.removeItem('verified_groq_model');
    }
  } catch (_e) {}

  if (cfg && typeof cfg === 'object') {
    if (cfg.verifiedGroqModel && isRetiredGroqModelId(cfg.verifiedGroqModel)) {
      cfg.verifiedGroqModel = '';
    }
    if (Array.isArray(cfg.verifiedGroqModels)) {
      cfg.verifiedGroqModels = cfg.verifiedGroqModels.filter(m => !isRetiredGroqModelId(m));
    }
    if (cfg.verifiedGroqVisionModel && !isValidGroqVisionModelId(cfg.verifiedGroqVisionModel)) {
      cfg.verifiedGroqVisionModel = '';
    }
    if (Array.isArray(cfg.verifiedGroqVisionModels)) {
      cfg.verifiedGroqVisionModels = cfg.verifiedGroqVisionModels.filter(isValidGroqVisionModelId);
    }
  }

  if (typeof appState !== 'undefined' && appState?.apiConfig) {
    const ac = appState.apiConfig;
    if (ac.verifiedGroqModel && isRetiredGroqModelId(ac.verifiedGroqModel)) {
      ac.verifiedGroqModel = '';
    }
    if (Array.isArray(ac.verifiedGroqModels)) {
      ac.verifiedGroqModels = ac.verifiedGroqModels.filter(m => !isRetiredGroqModelId(m));
    }
    if (ac.verifiedGroqVisionModel && !isValidGroqVisionModelId(ac.verifiedGroqVisionModel)) {
      ac.verifiedGroqVisionModel = '';
    }
    if (Array.isArray(ac.verifiedGroqVisionModels)) {
      ac.verifiedGroqVisionModels = ac.verifiedGroqVisionModels.filter(isValidGroqVisionModelId);
    }
  }
}

function getRemoteModelOverrides(key) {
  const remote =
    (typeof window !== 'undefined' && window.__OPS_CONTROL__?.remoteModels) ||
    (typeof globalThis !== 'undefined' && globalThis.__OPS_CONTROL__?.remoteModels) ||
    null;
  const list = remote && Array.isArray(remote[key]) ? remote[key] : [];
  return list.map(m => String(m || '').trim()).filter(Boolean);
}

function buildValidGroqTextModels(cfg = {}) {
  sanitizeAndFilterGroqModels(cfg);
  const discovered = Array.isArray(cfg.verifiedGroqModels) ? cfg.verifiedGroqModels : [];
  const remoteGroqText = getRemoteModelOverrides('groqText');
  return [...new Set([
    ...remoteGroqText,
    ...ACTIVE_GROQ_TEXT_MODELS,
    cfg.verifiedGroqModel,
    ...discovered
  ].filter(m => m && !isRetiredGroqModelId(m) && !GROQ_VISION_MODEL_RE.test(m)))];
}

function buildValidGroqVisionModels(cfg = {}) {
  sanitizeAndFilterGroqModels(cfg);
  const discoveredVision = Array.isArray(cfg.verifiedGroqVisionModels) ? cfg.verifiedGroqVisionModels : [];
  const remoteGroqVision = getRemoteModelOverrides('groqVision');
  const filtered = [...new Set([
    ...remoteGroqVision,
    ...discoveredVision,
    cfg.verifiedGroqVisionModel,
    ...ACTIVE_GROQ_VISION_MODELS
  ].filter(isValidGroqVisionModelId))];
  return filtered.length > 0 ? filtered : [...ACTIVE_GROQ_VISION_MODELS];
}

/**
 * Validates AI responses when `options.jsonMode === true`.
 * Rejects plain-text or unparseable HTTP 200 replies so fallback continues cleanly.
 * @param {string} reply
 * @param {object} options
 * @param {string} providerLabel
 * @param {string} model
 * @returns {string}
 */
function validateJsonModeReply(reply, options, providerLabel, model) {
  if (!reply || !options?.jsonMode) return reply;
  const parser = (typeof AIService !== 'undefined' && typeof AIService.cleanAndParseJSON === 'function')
    ? AIService.cleanAndParseJSON.bind(AIService)
    : null;
  if (!parser) return reply;
  const parsed = parser(reply);
  if (parsed === null) {
    console.warn(`[AI JSON Guard] Invalid JSON in jsonMode, trying next model... (${providerLabel}: ${model})`);
    const err = new Error(`${providerLabel} (${model}): Invalid JSON in jsonMode`);
    err.isJsonValidationError = true;
    throw err;
  }
  return reply;
}

/**
 * Returns the configured Cloudflare Worker AI Gateway base URL if present, without trailing slashes.
 * @returns {string}
 */
function getConfiguredCloudGatewayUrl() {
  let url = '';
  try {
    if (typeof window !== 'undefined' && window.__OPS_CONTROL__ && typeof window.__OPS_CONTROL__.cloudGatewayUrl === 'string') {
      url = window.__OPS_CONTROL__.cloudGatewayUrl;
    } else if (typeof globalThis !== 'undefined' && globalThis.__OPS_CONTROL__ && typeof globalThis.__OPS_CONTROL__.cloudGatewayUrl === 'string') {
      url = globalThis.__OPS_CONTROL__.cloudGatewayUrl;
    } else if (typeof localStorage !== 'undefined') {
      url = localStorage.getItem('cloud_gateway_url') || '';
    }
  } catch (_e) {}
  return String(url || '').trim().replace(/\/+$/, '');
}

/**
 * Sends a unified AI request through the configured Cloud Gateway (`POST ${gatewayUrl}/api/ai`),
 * requiring zero client-side API keys. Marks network/5xx errors with `err.isGatewayTransient = true`.
 * @param {string} gatewayUrl
 * @param {{ provider: string, model: string, prompt: string, options?: object }} payload
 * @returns {Promise<string>}
 */
async function callCloudGatewayAI(gatewayUrl, { provider, model, prompt, options = {} } = {}) {
  const baseUrl = String(gatewayUrl || '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    const err = new Error('Missing Cloud Gateway URL');
    err.isGatewayTransient = true;
    throw err;
  }
  if (options.abortSignal && options.abortSignal.aborted) {
    throw createOrchestratorAbortError();
  }

  const timeoutMs = options.timeoutMs || 35000;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  let onExternalAbort = null;

  if (controller && options.abortSignal) {
    if (options.abortSignal.aborted) {
      controller.abort();
    } else if (typeof options.abortSignal.addEventListener === 'function') {
      onExternalAbort = () => controller.abort();
      options.abortSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = controller
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs)
    : null;

  const safeOptions = { ...(options || {}) };
  delete safeOptions.abortSignal;
  delete safeOptions._initialErrors;
  delete safeOptions._initialAuthFailedProviders;
  delete safeOptions._initialAttemptedProviders;
  delete safeOptions._skipResetLastFailure;

  let res;
  try {
    res = await fetch(`${baseUrl}/api/ai`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider,
        model,
        prompt,
        options: safeOptions
      }),
      ...(controller ? { signal: controller.signal } : {})
    });
  } catch (err) {
    if (options.abortSignal && options.abortSignal.aborted) {
      if (err && err.name === 'AbortError') throw err;
      throw createOrchestratorAbortError();
    }
    if (err && err.name === 'AbortError' && timedOut) {
      const timeoutErr = new Error(`Cloud Gateway (${provider}/${model}) timed out after ${timeoutMs}ms`);
      timeoutErr.isGatewayTransient = true;
      throw timeoutErr;
    }
    if (err && typeof err === 'object') {
      err.isGatewayTransient = true;
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (onExternalAbort && options.abortSignal && typeof options.abortSignal.removeEventListener === 'function') {
      options.abortSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  if (!res.ok) {
    let detail = '';
    try {
      const errData = await res.json();
      detail = errData?.error || errData?.message || '';
    } catch (_e) {}
    const err = new Error(`Cloud Gateway (${provider}/${model}) HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
    err.status = res.status;
    if (res.status >= 500 || res.status === 429 || res.status === 408) {
      err.isGatewayTransient = true;
    }
    throw err;
  }

  const data = await res.json();
  const rawReply =
    (typeof data === 'string' ? data : null) ||
    data?.reply ||
    data?.text ||
    data?.content ||
    data?.choices?.[0]?.message?.content ||
    data?.candidates?.[0]?.content?.parts?.[0]?.text ||
    '';
  const cleanReply = sanitizeHebrewPedagogicalOutput(String(rawReply || ''));
  if (!cleanReply) {
    const emptyErr = new Error(`Cloud Gateway (${provider}/${model}) returned empty content`);
    emptyErr.isGatewayTransient = true;
    throw emptyErr;
  }
  return cleanReply;
}

/**
 * Unified model caller supporting Cloud Gateway priority with automatic local-key fallback on
 * network/5xx errors, plus strict JSON-mode output validation.
 */
async function invokeModelWithGatewayAndJsonGuard({
  provider,
  providerLabel,
  model,
  promptText,
  callOptions,
  gatewayUrl,
  localKey,
  directInvokeFn
}) {
  let gatewayFallbackErr = null;
  if (gatewayUrl) {
    try {
      const gwReply = await callCloudGatewayAI(gatewayUrl, {
        provider,
        model,
        prompt: promptText,
        options: callOptions
      });
      return validateJsonModeReply(gwReply, callOptions, providerLabel, model);
    } catch (gwErr) {
      if (callOptions.abortSignal?.aborted || (gwErr && gwErr.name === 'AbortError')) {
        throw gwErr;
      }
      const canFallbackToLocal =
        Boolean(localKey) &&
        !gwErr?.isJsonValidationError &&
        (Boolean(gwErr?.isGatewayTransient) || Number(gwErr?.status) >= 500);
      if (canFallbackToLocal) {
        gatewayFallbackErr = gwErr;
        console.warn(`[AI Gateway Fallback] ${providerLabel} (${model}) gateway error (${gwErr.message}); falling back to local key.`);
      } else {
        throw gwErr;
      }
    }
  }

  if (!localKey) {
    throw new Error(`No local ${providerLabel} API key configured`);
  }

  let directReply;
  try {
    directReply = await directInvokeFn(localKey, promptText, model, callOptions);
  } catch (directErr) {
    if (gatewayFallbackErr && isAuthFailureError(directErr)) {
      console.warn(`[AI Gateway Fallback] Ignoring stale local ${providerLabel} key auth error (${directErr.message}) while Cloud Gateway is active.`);
      throw gatewayFallbackErr;
    }
    throw directErr;
  }
  return validateJsonModeReply(directReply, callOptions, providerLabel, model);
}

/**
 * Validates that a Gemini model ID is current and not a retired/slow legacy alias.
 * Allows verified v6.2 free models (`gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`,
 * `gemini-3.5-flash`, `gemini-flash-lite-latest`, `gemini-3.6-flash`) while rejecting
 * deprecated `gemini-2.5-*`, slow `gemini-3.7`/`gemini-3.8`, and legacy `gemini-1.0` IDs.
 * @param {string} id
 * @returns {boolean}
 */
function isValidGeminiModelId(id) {
  const trimmed = String(id || '').trim();
  if (!trimmed) return false;
  if (/^gemini-2\.5-/i.test(trimmed)) return false;
  return !/gemini-3\.[78]|gemini-1\.0/i.test(trimmed);
}

/**
 * Reads and sanitizes persisted Gemini model IDs before any Gemini request runs.
 * Immediately removes stale/invalid entries from `localStorage` (`verified_gemini_model`)
 * and `cfg`/`appState.apiConfig` so retired/slow models like `gemini-3.8-flash` or `gemini-2.5-*` are never called again.
 * @param {object} cfg
 * @returns {{ lsModel: string, cfgModel: string, discoveredModels: string[] }}
 */
function sanitizeAndReadVerifiedGeminiModel(cfg) {
  let lsModel = '';
  try {
    lsModel = localStorage.getItem('verified_gemini_model') || '';
    if (lsModel && !isValidGeminiModelId(lsModel)) {
      localStorage.removeItem('verified_gemini_model');
      lsModel = '';
    }
  } catch (_e) {}

  let cfgModel = cfg && cfg.verifiedGeminiModel ? String(cfg.verifiedGeminiModel).trim() : '';
  if (cfgModel && !isValidGeminiModelId(cfgModel)) {
    cfgModel = '';
    if (cfg) cfg.verifiedGeminiModel = '';
  }

  if (typeof appState !== 'undefined' && appState?.apiConfig) {
    if (appState.apiConfig.verifiedGeminiModel && !isValidGeminiModelId(appState.apiConfig.verifiedGeminiModel)) {
      appState.apiConfig.verifiedGeminiModel = '';
    }
    if (Array.isArray(appState.apiConfig.verifiedGeminiModels)) {
      appState.apiConfig.verifiedGeminiModels = appState.apiConfig.verifiedGeminiModels.filter(isValidGeminiModelId);
    }
  }

  const discoveredModels = (cfg && Array.isArray(cfg.verifiedGeminiModels) ? cfg.verifiedGeminiModels : [])
    .filter(isValidGeminiModelId);

  return { lsModel, cfgModel, discoveredModels };
}

/**
 * Returns true if an error represents an authentication/authorization failure (HTTP 401 or HTTP 403).
 * @param {unknown} err
 * @returns {boolean}
 */
function isAuthFailureError(err) {
  if (!err) return false;
  if (err.status === 401 || err.status === 403) return true;
  const msg = err.message ? String(err.message) : String(err);
  return /HTTP\s*(401|403)\b/i.test(msg);
}

/**
 * Stores or clears the latest AI fallback chain failure summary for UI diagnostics.
 * @param {object|null} summary
 */
function setLastAiChainFailure(summary) {
  if (typeof window !== 'undefined') {
    window.__lastAiChainFailure = summary;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.__lastAiChainFailure = summary;
  }
}

/**
 * Builds an OpenRouter candidate list prioritizing free models first, removing deprecated 404 slugs.
 * @param {{ cfg?: object, useVision?: boolean }} params
 * @returns {string[]}
 */
function buildOpenRouterCandidateModels({ cfg = {}, useVision = false } = {}) {
  const isFreeSlug = (slug) => /:free$|^openrouter\/free$/i.test(String(slug || '').trim());
  const discovered = (Array.isArray(cfg.verifiedOpenRouterModels) ? cfg.verifiedOpenRouterModels : [])
    .filter(m => m && !DEPRECATED_OPENROUTER_MODELS.has(m));
  const discoveredFree = discovered.filter(isFreeSlug);
  const discoveredPaid = discovered.filter(m => !isFreeSlug(m));

  const curatedFree = useVision
    ? ['nvidia/nemotron-3.5-super-vl:free', 'openrouter/free']
    : ['openrouter/free', 'nvidia/nemotron-3.5-super-vl:free'];

  const cfgVerified = (cfg.verifiedOpenRouterModel && !DEPRECATED_OPENROUTER_MODELS.has(cfg.verifiedOpenRouterModel))
    ? cfg.verifiedOpenRouterModel
    : '';
  const cfgVerifiedFree = cfgVerified && isFreeSlug(cfgVerified) ? [cfgVerified] : [];
  const cfgVerifiedPaid = cfgVerified && !isFreeSlug(cfgVerified) ? [cfgVerified] : [];

  const remoteOpenRouter = getRemoteModelOverrides(useVision ? 'openrouterVision' : 'openrouter')
    .filter(m => m && !DEPRECATED_OPENROUTER_MODELS.has(m));

  return [...new Set([
    ...remoteOpenRouter,
    ...curatedFree,
    ...discoveredFree,
    ...cfgVerifiedFree,
    'openai/gpt-4o-mini',
    ...cfgVerifiedPaid,
    ...discoveredPaid
  ].filter(Boolean))];
}

/**
 * Invokes `callOpenRouterAPI`, retrying once with `maxTokens: 1200` if OpenRouter returns HTTP 402
 * due to a high token-budget reservation exceeding remaining credit balance.
 * @param {string} apiKey
 * @param {string} promptText
 * @param {string} model
 * @param {object} callOptions
 * @returns {Promise<string>}
 */
async function callOpenRouterWith402Retry(apiKey, promptText, model, callOptions = {}) {
  try {
    return await callOpenRouterAPI(apiKey, promptText, model, callOptions);
  } catch (err) {
    if (callOptions.abortSignal?.aborted || (err && err.name === 'AbortError')) {
      throw err;
    }
    const msg = err && err.message ? err.message : String(err || '');
    const currentMaxTokens = Number(callOptions.maxTokens) || 2048;
    if (/HTTP\s*402\b/i.test(msg) && currentMaxTokens > 1200) {
      console.warn(`[OpenRouter] ${model} returned HTTP 402 with maxTokens=${currentMaxTokens}; retrying once with maxTokens=1200…`);
      if (callOptions.abortSignal?.aborted) {
        throw createOrchestratorAbortError();
      }
      return await callOpenRouterAPI(apiKey, promptText, model, {
        ...callOptions,
        maxTokens: 1200
      });
    }
    throw err;
  }
}

if (typeof window !== 'undefined') {
  window.isValidGeminiModelId = isValidGeminiModelId;
  window.getConfiguredCloudGatewayUrl = getConfiguredCloudGatewayUrl;
  window.callCloudGatewayAI = callCloudGatewayAI;
}
if (typeof globalThis !== 'undefined') {
  globalThis.isValidGeminiModelId = isValidGeminiModelId;
  globalThis.getConfiguredCloudGatewayUrl = getConfiguredCloudGatewayUrl;
  globalThis.callCloudGatewayAI = callCloudGatewayAI;
}

/**
 * Sanitizes AI pedagogical output to guarantee clean Israeli Hebrew & valid JSON/text:
 * - Strips `<think>...</think>` reasoning blocks (including unclosed trailing `<think>`)
 * - Removes stray CJK, Hiragana/Katakana, Hangul, Arabic, Cyrillic, Devanagari, or Thai characters
 * - Collapses repeated punctuation (`.....` -> `...`, `!!!!` -> `!`, `????` -> `?`)
 * - Removes echoed meta-instructions (`ROLE:...`, `ACCOUNTING GROUND-TRUTH ANCHOR:...`, `HEBREW QUALITY RULE:...`)
 * @param {string} text
 * @returns {string}
 */
function sanitizeHebrewPedagogicalOutput(text) {
  if (!text || typeof text !== 'string') return '';
  let cleaned = typeof stripThinkTags === 'function'
    ? stripThinkTags(text)
    : text.replace(/<think>[\s\S]*?<\/think>/gi, '');

  cleaned = cleaned.replace(/<think>[\s\S]*$/gi, '');

  // Strip stray CJK, Kana, Hangul, Arabic, Cyrillic, Devanagari, and Thai characters
  cleaned = cleaned.replace(
    /[\u0400-\u04FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\u0900-\u097F\u0E00-\u0E7F\u2E80-\u2FFF\u3000-\u303F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFB50-\uFDFF\uFE70-\uFEFF]+/g,
    ''
  );

  // Strip echoed meta-instruction lines if leaked outside JSON
  cleaned = cleaned
    .replace(/^\s*(?:ROLE|ACCOUNTING GROUND-TRUTH ANCHOR|HEBREW QUALITY RULE|SYSTEM INSTRUCTION|JSON CONTRACT)\s*:.*$/gim, '')
    .replace(/^\s*(?:הוראת מערכת|הנחיית מערכת)\s*:.*$/gim, '');

  // Collapse repeated punctuation and double horizontal spaces left by stripped foreign tokens
  cleaned = cleaned
    .replace(/\.{4,}/g, '...')
    .replace(/!{3,}/g, '!')
    .replace(/\?{3,}/g, '?')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return cleaned;
}

// Ensure callOpenRouterAPI enforces a 25-second AbortController timeout + options.abortSignal linking + systemInstruction/temperature
callOpenRouterAPI = async function (apiKey, prompt, explicitModel = '', options = {}) {
  if (options.abortSignal && options.abortSignal.aborted) {
    throw createOrchestratorAbortError();
  }

  const key = cleanApiKey(apiKey);
  const model = explicitModel || appState?.apiConfig?.verifiedOpenRouterModel || 'openai/gpt-4o-mini';
  const timeoutMs = options.timeoutMs || 25000;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  let onExternalAbort = null;

  if (controller && options.abortSignal) {
    if (options.abortSignal.aborted) {
      controller.abort();
    } else if (typeof options.abortSignal.addEventListener === 'function') {
      onExternalAbort = () => controller.abort();
      options.abortSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = controller
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs)
    : null;

  const rawImages = Array.isArray(options.inlineImages) && options.inlineImages.length > 0
    ? options.inlineImages
    : (Array.isArray(options.images) ? options.images : []);
  const imageList = rawImages.filter(img => img && (img.data || img.dataUrl) && !img.isNativePdf && img.mimeType !== 'application/pdf');

  const messages = [];
  if (options.systemInstruction && typeof options.systemInstruction === 'string' && options.systemInstruction.trim()) {
    messages.push({ role: 'system', content: options.systemInstruction.trim() });
  }
  const userContent = imageList.length > 0
    ? [
        { type: 'text', text: prompt },
        ...imageList.map(img => {
          const rawStr = String(img.dataUrl || img.data || '');
          const mime = img.mimeType || img.mime_type || 'image/jpeg';
          const url = rawStr.startsWith('data:') ? rawStr : `data:${mime};base64,${rawStr}`;
          return { type: 'image_url', image_url: { url } };
        })
      ]
    : prompt;
  messages.push({ role: 'user', content: userContent });

  const requestBody = {
    model,
    messages,
    temperature: typeof options.temperature === 'number' ? options.temperature : 0.2,
    max_tokens: options.maxTokens || 2048,
    ...(options.jsonMode ? { response_format: { type: 'json_object' } } : {})
  };

  let res;
  try {
    res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
      body: JSON.stringify(requestBody),
      ...(controller ? { signal: controller.signal } : {})
    });
  } catch (err) {
    if (options.abortSignal && options.abortSignal.aborted) {
      if (err && err.name === 'AbortError') throw err;
      throw createOrchestratorAbortError();
    }
    if (err && err.name === 'AbortError' && timedOut) {
      throw new Error(`OpenRouter (${model}) timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (onExternalAbort && options.abortSignal && typeof options.abortSignal.removeEventListener === 'function') {
      options.abortSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  if (!res.ok) {
    const err = new Error(`OpenRouter (${model}) HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  const choice = data?.choices?.[0]?.message;
  const text = sanitizeHebrewPedagogicalOutput(choice?.content || choice?.reasoning_content || choice?.reasoning || '');
  if (!text) throw new Error(`OpenRouter (${model}) returned empty content`);
  return text;
};

/**
 * Unified sequential multi-tier AI fallback.
 * Tier 1 (Primary): Google Gemini -> Tier 2 (Secondary): Groq / Grok -> Tier 3 (Backup): OpenRouter -> Tier 4: Offline Fallback.
 * @param {string} prompt
 * @param {object} options
 * @returns {Promise<string>}
 */
async function callMultiTierAI(prompt, options = {}) {
  if (options.abortSignal?.aborted) {
    throw createOrchestratorAbortError();
  }

  let savedState = {};
  try {
    savedState = JSON.parse(localStorage.getItem('DANIEL_AI_V3_CLEAN') || '{}');
  } catch (e) {}
  const cfg = { ...(savedState.apiConfig || {}), ...(appState?.apiConfig || {}) };

  const geminiKey = cleanApiKey(
    localStorage.getItem('gemini_api_key') ||
    cfg.geminiKey ||
    ''
  );
  const grokKey = cleanApiKey(
    localStorage.getItem('xai_api_key') ||
    localStorage.getItem('groq_api_key') ||
    cfg.xaiKey ||
    cfg.groqKey ||
    ''
  );
  const orKey = cleanApiKey(
    localStorage.getItem('openrouter_api_key') ||
    cfg.openrouterKey ||
    ''
  );

  const errors = Array.isArray(options._initialErrors) ? [...options._initialErrors] : [];
  const authFailedProviders = new Set(
    options._initialAuthFailedProviders instanceof Set || Array.isArray(options._initialAuthFailedProviders)
      ? options._initialAuthFailedProviders
      : []
  );
  const initialAttemptedProviders = new Set(
    options._initialAttemptedProviders instanceof Set || Array.isArray(options._initialAttemptedProviders)
      ? options._initialAttemptedProviders
      : []
  );
  const attemptedProviders = new Set(initialAttemptedProviders);
  if (!options._skipResetLastFailure) {
    setLastAiChainFailure(null);
  }

  const gatewayUrl = getConfiguredCloudGatewayUrl();

  const normalizedImages = Array.isArray(options.inlineImages) && options.inlineImages.length > 0
    ? options.inlineImages
    : (Array.isArray(options.images) ? options.images : []);
  const hasImages = normalizedImages.length > 0 || Boolean(options.rawPdfPart && options.rawPdfPart.data);
  const isVisionTask = hasImages || options.preferVision === true;
  const enrichedOptions = {
    ...options,
    temperature: typeof options.temperature === 'number' ? options.temperature : 0.2,
    maxTokens: options.jsonMode ? Math.max(Number(options.maxTokens) || 8192, 4096) : (options.maxTokens || 8192),
    jsonMode: Boolean(options.jsonMode),
    ...(hasImages ? { inlineImages: normalizedImages, images: normalizedImages } : {})
  };

  const tryGroqTier = async (forceTextOnly = false) => {
    if (!forceTextOnly && !hasImages && initialAttemptedProviders.has('Groq')) return null;
    if ((!grokKey && !gatewayUrl) || authFailedProviders.has('Groq')) return null;
    const isGroq = grokKey ? grokKey.startsWith('gsk_') : true;
    const useVision = hasImages && !forceTextOnly;

    // Groq Vision only supports up to 3 JPEG/PNG images (not application/pdf)
    const jpegImages = normalizedImages
      .filter(img => img && (img.data || img.dataUrl || img.url) && !img.isNativePdf && img.mimeType !== 'application/pdf')
      .slice(0, 3);
    if (useVision && jpegImages.length === 0) {
      return null;
    }

    let groqModelsToTry = [];
    if (useVision && isGroq) {
      groqModelsToTry = buildValidGroqVisionModels(cfg);
    } else if (isGroq) {
      groqModelsToTry = buildValidGroqTextModels(cfg);
    } else {
      groqModelsToTry = ['grok-2-latest'];
    }

    // Strict Vision Model Guard: only active Groq vision models (`qwen/qwen3.8-27b`) may run in Vision mode
    if (useVision) {
      groqModelsToTry = groqModelsToTry.filter(isValidGroqVisionModelId);
      if (isGroq && groqModelsToTry.length === 0) {
        groqModelsToTry = [...ACTIVE_GROQ_VISION_MODELS];
      }
      if (groqModelsToTry.length === 0) return null;
    }

    const activePrompt = (forceTextOnly && options.extractedText)
      ? `${prompt}\n\nטקסט שחולץ מהקובץ:\n${options.extractedText}`
      : prompt;
    const groqCallOptions = useVision
      ? {
          ...enrichedOptions,
          images: jpegImages,
          inlineImages: jpegImages,
          maxTokens: Math.min(enrichedOptions.maxTokens || 2048, 4096)
        }
      : {
          ...enrichedOptions,
          images: [],
          inlineImages: [],
          rawPdfPart: null
        };

    attemptedProviders.add('Groq');
    for (const model of groqModelsToTry) {
      if (options.abortSignal?.aborted) {
        throw createOrchestratorAbortError();
      }
      try {
        const reply = await invokeModelWithGatewayAndJsonGuard({
          provider: 'groq',
          providerLabel: 'Groq/Grok',
          model,
          promptText: activePrompt,
          callOptions: groqCallOptions,
          gatewayUrl,
          localKey: grokKey,
          directInvokeFn: (k, p, m, opts) => callGrokAPI(k, p, m, opts)
        });
        if (options.abortSignal?.aborted) {
          throw createOrchestratorAbortError();
        }
        if (isGroq && !useVision && appState?.apiConfig) {
          appState.apiConfig.verifiedGroqModel = model;
        }
        return reply;
      } catch (e) {
        if (options.abortSignal?.aborted || (e && e.name === 'AbortError')) {
          throw (e && e.name === 'AbortError') ? e : createOrchestratorAbortError();
        }
        errors.push(`Groq/Grok (${model}): ${e.message}`);
        if (isAuthFailureError(e)) {
          authFailedProviders.add('Groq');
          console.warn(`[AI Groq Tier] Auth failure (${e.message}) — skipping remaining Groq models.`);
          break;
        }
        console.warn(`[AI Groq Tier] Groq/Grok (${model}) failed, trying next…`, e);
      }
    }
    return null;
  };

  const tryOpenRouterTier = async (forceTextOnly = false) => {
    if (!forceTextOnly && !hasImages && initialAttemptedProviders.has('OpenRouter')) return null;
    if ((!orKey && !gatewayUrl) || authFailedProviders.has('OpenRouter')) return null;
    const useVision = hasImages && !forceTextOnly;
    const orModels = buildOpenRouterCandidateModels({ cfg, useVision });

    const activePrompt = (forceTextOnly && options.extractedText)
      ? `${prompt}\n\nטקסט שחולץ מהקובץ:\n${options.extractedText}`
      : prompt;
    const orCallOptions = useVision
      ? enrichedOptions
      : { ...enrichedOptions, images: [], inlineImages: [], rawPdfPart: null };

    attemptedProviders.add('OpenRouter');
    for (const model of orModels) {
      if (options.abortSignal?.aborted) {
        throw createOrchestratorAbortError();
      }
      try {
        const reply = await invokeModelWithGatewayAndJsonGuard({
          provider: 'openrouter',
          providerLabel: 'OpenRouter',
          model,
          promptText: activePrompt,
          callOptions: orCallOptions,
          gatewayUrl,
          localKey: orKey,
          directInvokeFn: (k, p, m, opts) => callOpenRouterWith402Retry(k, p, m, opts)
        });
        if (options.abortSignal?.aborted) {
          throw createOrchestratorAbortError();
        }
        if (appState?.apiConfig) {
          appState.apiConfig.verifiedOpenRouterModel = model;
        }
        return reply;
      } catch (e) {
        if (options.abortSignal?.aborted || (e && e.name === 'AbortError')) {
          throw (e && e.name === 'AbortError') ? e : createOrchestratorAbortError();
        }
        errors.push(`OpenRouter (${model}): ${e.message}`);
        if (isAuthFailureError(e)) {
          authFailedProviders.add('OpenRouter');
          console.warn(`[AI OpenRouter Tier] Auth failure (${e.message}) — skipping remaining OpenRouter models.`);
          break;
        }
        console.warn(`[AI OpenRouter Tier] OpenRouter (${model}) failed, trying next…`, e);
      }
    }
    return null;
  };

  const tryGeminiTier = async () => {
    if (!hasImages && initialAttemptedProviders.has('Gemini')) return null;
    if ((!geminiKey && !gatewayUrl) || authFailedProviders.has('Gemini')) return null;
    const { lsModel, cfgModel, discoveredModels } = sanitizeAndReadVerifiedGeminiModel(cfg);
    const baseGemini = (typeof AIService !== 'undefined' && Array.isArray(AIService.geminiModels))
      ? AIService.geminiModels
      : ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-flash-lite-latest'];
    const remoteGemini = getRemoteModelOverrides('gemini');
    const geminiModelsToTry = [...new Set([
      ...remoteGemini,
      lsModel,
      cfgModel,
      ...discoveredModels,
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash',
      'gemini-flash-lite-latest',
      ...baseGemini
    ].filter(isValidGeminiModelId))];

    if (geminiModelsToTry.length === 0) return null;

    const geminiOptions = {
      ...enrichedOptions,
      timeoutMs: options.timeoutMs || (isVisionTask ? 55000 : 35000)
    };

    attemptedProviders.add('Gemini');
    for (const model of geminiModelsToTry) {
      if (options.abortSignal?.aborted) {
        throw createOrchestratorAbortError();
      }
      try {
        const reply = await invokeModelWithGatewayAndJsonGuard({
          provider: 'gemini',
          providerLabel: 'Gemini',
          model,
          promptText: prompt,
          callOptions: geminiOptions,
          gatewayUrl,
          localKey: geminiKey,
          directInvokeFn: (k, p, m, opts) => callGeminiAPI(m, k, p, opts)
        });
        if (options.abortSignal?.aborted) {
          throw createOrchestratorAbortError();
        }
        if (appState?.apiConfig) {
          appState.apiConfig.verifiedGeminiModel = model;
        }
        localStorage.setItem('verified_gemini_model', model);
        return reply;
      } catch (e) {
        if (options.abortSignal?.aborted || (e && e.name === 'AbortError')) {
          throw (e && e.name === 'AbortError') ? e : createOrchestratorAbortError();
        }
        errors.push(`Gemini (${model}): ${e.message}`);
        if (isAuthFailureError(e)) {
          authFailedProviders.add('Gemini');
          console.warn(`[AI Gemini Tier] Auth failure (${e.message}) — skipping remaining Gemini models.`);
          break;
        }
        console.warn(`[AI Gemini Tier] Gemini (${model}) failed, trying next Gemini candidate…`, e);
      }
    }
    return null;
  };

  // Smart Cost-Efficient Task Routing:
  // - Vision / Scanned PDF tasks (`isVisionTask === true`):
  //     Gemini Vision (55s) -> Groq Vision (<=4096 tokens, JPEG) -> OpenRouter Vision ->
  //     Automatic fallback to extracted text on Groq Text -> OpenRouter Text!
  // - Text / JSON / Chat / Beat / Evaluation tasks (`isVisionTask === false`):
  //     Groq Text (0.2 temp) -> OpenRouter -> Gemini Flash-Lite
  if (isVisionTask) {
    for (const runVisionTier of [() => tryGeminiTier(), () => tryGroqTier(false), () => tryOpenRouterTier(false)]) {
      const res = await runVisionTier();
      if (res) {
        setLastAiChainFailure(null);
        return res;
      }
    }
    // If all vision calls failed and text is available, fall back to Groq Text -> OpenRouter Text!
    if (String(options.extractedText || prompt || '').trim().length > 0) {
      const groqTextFallback = await tryGroqTier(true);
      if (groqTextFallback) {
        setLastAiChainFailure(null);
        return groqTextFallback;
      }
      const orTextFallback = await tryOpenRouterTier(true);
      if (orTextFallback) {
        setLastAiChainFailure(null);
        return orTextFallback;
      }
    }
  } else {
    for (const runTextTier of [() => tryGroqTier(false), () => tryOpenRouterTier(false), () => tryGeminiTier()]) {
      const res = await runTextTier();
      if (res) {
        setLastAiChainFailure(null);
        return res;
      }
    }
  }

  if (options.abortSignal?.aborted) {
    throw createOrchestratorAbortError();
  }

  // TIER 4: All Failed -> Record Failure Summary + Console Error + Toast Error + Offline Fallback
  const authFailedList = Array.from(authFailedProviders);
  const allAuthFailed = attemptedProviders.size > 0 && authFailedList.length === attemptedProviders.size;
  setLastAiChainFailure({
    allAuthFailed,
    authFailedProviders: authFailedList,
    errors: [...errors]
  });
  console.error('[callMultiTierAI] All AI providers failed:', errors);
  const prioritizedErrors = [
    ...errors.filter(msg => /HTTP\s*(?:401|403)\b/i.test(String(msg || ''))),
    ...errors.filter(msg => !/HTTP\s*(?:401|403)\b/i.test(String(msg || '')))
  ];
  const opsClient = (typeof window !== 'undefined' && window.OpsClient) || (typeof globalThis !== 'undefined' && globalThis.OpsClient) || null;
  if (opsClient && typeof opsClient.reportError === 'function') {
    opsClient.reportError('כשל בכל ספקי ה-AI במערכת', {
      allAuthFailed,
      authFailedProviders: authFailedList,
      attemptedProviders: Array.from(attemptedProviders),
      errors: prioritizedErrors.slice(0, 10)
    });
  }
  showToast(
    authFailedList.length > 0
      ? `שגיאת מפתח API (${authFailedList.join(', ')}) — נא לעדכן מפתחות באזור המלווים.`
      : 'שגיאת AI: כל ספקי ה-AI נכשלו. מופעל משוב אופליין מקומי (בדוק קונסול).',
    'error'
  );
  return '';
}

/**
 * Dedicated high-precision conversational AI helper for Private Tutor, Open Question Checks, & Global AI Assistant.
 * Cascade (with `temperature: 0.2` and `sanitizeHebrewPedagogicalOutput`):
 *   1. Groq verified text cascade: `llama-3.3-70b-versatile` -> `openai/gpt-oss-120b` -> `qwen/qwen3-32b`
 *   2. OpenRouter fallback: `openai/gpt-4o-mini`
 *   3. Gemini fallback: `gemini-2.5-flash-lite` -> `gemini-2.5-flash`
 * @param {string} prompt
 * @param {object} options
 * @returns {Promise<string>}
 */
async function callGroqPreferredAI(prompt, options = {}) {
  if (options.abortSignal?.aborted) {
    throw createOrchestratorAbortError();
  }

  let savedState = {};
  try {
    savedState = JSON.parse(localStorage.getItem('DANIEL_AI_V3_CLEAN') || '{}');
  } catch (e) {}
  const cfg = { ...(savedState.apiConfig || {}), ...(appState?.apiConfig || {}) };

  const grokKey = cleanApiKey(
    localStorage.getItem('groq_api_key') ||
    localStorage.getItem('xai_api_key') ||
    cfg.groqKey ||
    cfg.xaiKey ||
    ''
  );
  const orKey = cleanApiKey(
    localStorage.getItem('openrouter_api_key') ||
    cfg.openrouterKey ||
    ''
  );
  const geminiKey = cleanApiKey(
    localStorage.getItem('gemini_api_key') ||
    cfg.geminiKey ||
    ''
  );

  const gatewayUrl = getConfiguredCloudGatewayUrl();
  const normalizedImages = Array.isArray(options.inlineImages) && options.inlineImages.length > 0
    ? options.inlineImages
    : (Array.isArray(options.images) ? options.images : []);
  const hasImages = normalizedImages.length > 0 || Boolean(options.rawPdfPart && options.rawPdfPart.data);

  setLastAiChainFailure(null);
  const authFailedProviders = new Set();
  const attemptedProviders = new Set();
  const errors = [];

  const fastOptions = {
    ...options,
    temperature: typeof options.temperature === 'number' ? options.temperature : 0.2,
    maxTokens: options.jsonMode ? Math.max(Number(options.maxTokens) || 0, 4096) : (options.maxTokens || 1500),
    timeoutMs: options.timeoutMs || 25000,
    jsonMode: Boolean(options.jsonMode)
  };

  // Tier 1: Active Groq text model cascade (`openai/gpt-oss-120b` -> `openai/gpt-oss-20b`)
  if ((grokKey || gatewayUrl) && !hasImages && !authFailedProviders.has('Groq')) {
    const isGroq = grokKey ? grokKey.startsWith('gsk_') : true;
    const groqModelsToTry = isGroq
      ? buildValidGroqTextModels(cfg)
      : ['grok-2-latest'];

    attemptedProviders.add('Groq');
    for (const model of groqModelsToTry) {
      if (options.abortSignal?.aborted) {
        throw createOrchestratorAbortError();
      }
      try {
        const reply = await invokeModelWithGatewayAndJsonGuard({
          provider: 'groq',
          providerLabel: 'Groq/Grok',
          model,
          promptText: prompt,
          callOptions: fastOptions,
          gatewayUrl,
          localKey: grokKey,
          directInvokeFn: (k, p, m, opts) => callGrokAPI(k, p, m, opts)
        });
        if (options.abortSignal?.aborted) {
          throw createOrchestratorAbortError();
        }
        if (isGroq && appState?.apiConfig) {
          appState.apiConfig.verifiedGroqModel = model;
        }
        setLastAiChainFailure(null);
        return sanitizeHebrewPedagogicalOutput(reply);
      } catch (err) {
        if (options.abortSignal?.aborted || (err && err.name === 'AbortError')) {
          throw (err && err.name === 'AbortError') ? err : createOrchestratorAbortError();
        }
        errors.push(`Groq/Grok (${model}): ${err.message}`);
        if (isAuthFailureError(err)) {
          authFailedProviders.add('Groq');
          console.warn(`[callGroqPreferredAI] Groq auth failure (${err.message}) — skipping remaining Groq models.`);
          break;
        }
        console.warn(`[callGroqPreferredAI] Groq (${model}) failed, trying next…`, err);
      }
    }
  }

  // Tier 2: OpenRouter (free-first cascade + HTTP 402 maxTokens retry + jsonMode guard)
  if ((orKey || gatewayUrl) && !authFailedProviders.has('OpenRouter')) {
    const orModelsToTry = buildOpenRouterCandidateModels({ cfg, useVision: hasImages });

    const orOptions = {
      ...fastOptions,
      ...(hasImages ? { inlineImages: normalizedImages, images: normalizedImages } : {})
    };

    attemptedProviders.add('OpenRouter');
    for (const model of orModelsToTry) {
      if (options.abortSignal?.aborted) {
        throw createOrchestratorAbortError();
      }
      try {
        const reply = await invokeModelWithGatewayAndJsonGuard({
          provider: 'openrouter',
          providerLabel: 'OpenRouter',
          model,
          promptText: prompt,
          callOptions: orOptions,
          gatewayUrl,
          localKey: orKey,
          directInvokeFn: (k, p, m, opts) => callOpenRouterWith402Retry(k, p, m, opts)
        });
        if (options.abortSignal?.aborted) {
          throw createOrchestratorAbortError();
        }
        if (appState?.apiConfig) {
          appState.apiConfig.verifiedOpenRouterModel = model;
        }
        setLastAiChainFailure(null);
        return sanitizeHebrewPedagogicalOutput(reply);
      } catch (err) {
        if (options.abortSignal?.aborted || (err && err.name === 'AbortError')) {
          throw (err && err.name === 'AbortError') ? err : createOrchestratorAbortError();
        }
        errors.push(`OpenRouter (${model}): ${err.message}`);
        if (isAuthFailureError(err)) {
          authFailedProviders.add('OpenRouter');
          console.warn(`[callGroqPreferredAI] OpenRouter auth failure (${err.message}) — skipping remaining OpenRouter models.`);
          break;
        }
        console.warn(`[callGroqPreferredAI] OpenRouter (${model}) failed, trying next…`, err);
      }
    }
  }

  // Tier 3: Gemini (`gemini-3.5-flash-lite` -> `gemini-3.1-flash-lite` -> `gemini-3.5-flash` -> `gemini-flash-lite-latest`, purging invalid models first)
  if ((geminiKey || gatewayUrl) && !authFailedProviders.has('Gemini')) {
    const { lsModel, cfgModel, discoveredModels } = sanitizeAndReadVerifiedGeminiModel(cfg);
    const remoteGemini = getRemoteModelOverrides('gemini');
    const geminiModelsToTry = [...new Set([
      ...remoteGemini,
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash',
      'gemini-flash-lite-latest',
      lsModel,
      cfgModel,
      ...discoveredModels
    ].filter(isValidGeminiModelId))];

    const geminiOptions = {
      ...fastOptions,
      ...(hasImages ? { inlineImages: normalizedImages, images: normalizedImages } : {})
    };

    if (geminiModelsToTry.length > 0) {
      attemptedProviders.add('Gemini');
    }
    for (const model of geminiModelsToTry) {
      if (options.abortSignal?.aborted) {
        throw createOrchestratorAbortError();
      }
      try {
        const reply = await invokeModelWithGatewayAndJsonGuard({
          provider: 'gemini',
          providerLabel: 'Gemini',
          model,
          promptText: prompt,
          callOptions: geminiOptions,
          gatewayUrl,
          localKey: geminiKey,
          directInvokeFn: (k, p, m, opts) => callGeminiAPI(m, k, p, opts)
        });
        if (options.abortSignal?.aborted) {
          throw createOrchestratorAbortError();
        }
        if (appState?.apiConfig) {
          appState.apiConfig.verifiedGeminiModel = model;
        }
        localStorage.setItem('verified_gemini_model', model);
        setLastAiChainFailure(null);
        return sanitizeHebrewPedagogicalOutput(reply);
      } catch (err) {
        if (options.abortSignal?.aborted || (err && err.name === 'AbortError')) {
          throw (err && err.name === 'AbortError') ? err : createOrchestratorAbortError();
        }
        errors.push(`Gemini (${model}): ${err.message}`);
        if (isAuthFailureError(err)) {
          authFailedProviders.add('Gemini');
          console.warn(`[callGroqPreferredAI] Gemini auth failure (${err.message}) — skipping remaining Gemini models.`);
          break;
        }
        console.warn(`[callGroqPreferredAI] Gemini (${model}) failed, trying next…`, err);
      }
    }
  }

  const fallbackReply = await callMultiTierAI(prompt, {
    ...fastOptions,
    _skipResetLastFailure: true,
    _initialAuthFailedProviders: authFailedProviders,
    _initialAttemptedProviders: attemptedProviders,
    _initialErrors: errors
  });
  return sanitizeHebrewPedagogicalOutput(fallbackReply);
}

if (typeof window !== 'undefined') {
  window.callGroqPreferredAI = callGroqPreferredAI;
  window.sanitizeHebrewPedagogicalOutput = sanitizeHebrewPedagogicalOutput;
}




// ============================================================================
// 9. שירותי בינה מלאכותית (AIService - Multi-Model Fallback & Generator)
// ============================================================================

const AIService = {
  geminiModels: [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-3.5-flash',
    'gemini-flash-lite-latest'
  ],

  groqModels: [
    'openai/gpt-oss-120b',
    'openai/gpt-oss-20b'
  ],

  groqVisionModels: [
    'qwen/qwen3.8-27b'
  ],

  openrouterModels: [
    'openrouter/free',
    'nvidia/nemotron-3.5-super-vl:free',
    'openai/gpt-4o-mini'
  ],

  async testGroq(rawKey, progressCb) {
    const key = cleanApiKey(rawKey);
    if (!key) return { success: false, error: 'לא הוזן מפתח API של Groq.' };
    const t0 = performance.now();

    sanitizeAndFilterGroqModels(appState?.apiConfig);
    let candidateModels = [...this.groqModels];
    const discoveredVision = [];
    try {
      if (progressCb) progressCb('מגלה מודלים פעילים ב-Groq...');
      const modelsResp = await fetch('https://api.groq.com/openai/v1/models', {
        method: 'GET',
        headers: { 'Authorization': `Bearer ${key}` }
      });
      if (modelsResp.ok) {
        const modelsData = await modelsResp.json();
        const rawItems = modelsData?.data || [];
        const availableIds = rawItems
          .filter(m => {
            const outMod = Array.isArray(m.output_modalities) ? m.output_modalities : ['text'];
            return outMod.includes('text');
          })
          .map(m => m.id)
          .filter(id => id && !isRetiredGroqModelId(id));

        rawItems.forEach(m => {
          const mid = String(m?.id || '').trim();
          const inMod = Array.isArray(m?.input_modalities) ? m.input_modalities : [];
          if (mid && (inMod.includes('image') || GROQ_VISION_MODEL_RE.test(mid)) && isValidGroqVisionModelId(mid)) {
            discoveredVision.push(mid);
          }
        });
        if (discoveredVision.length > 0) {
          appState.apiConfig.verifiedGroqVisionModels = [...new Set(discoveredVision)];
          appState.apiConfig.verifiedGroqVisionModel = appState.apiConfig.verifiedGroqVisionModels[0];
        } else {
          appState.apiConfig.verifiedGroqVisionModels = [...ACTIVE_GROQ_VISION_MODELS];
          appState.apiConfig.verifiedGroqVisionModel = ACTIVE_GROQ_VISION_MODELS[0];
        }

        if (availableIds.length > 0) {
          const prioritized = this.groqModels.filter(m => availableIds.includes(m));
          const others = availableIds.filter(m => !prioritized.includes(m));
          candidateModels = [...new Set([...prioritized, ...others])];
        }
      } else if (modelsResp.status === 401 || modelsResp.status === 403) {
        return { success: false, error: `מפתח ה-API של Groq נדחה (HTTP ${modelsResp.status}).` };
      }
    } catch (e) {
      console.warn('Groq model discovery fallback:', e);
    }

    let lastStatus = '';
    for (const model of candidateModels) {
      if (progressCb) progressCb(`בודק מודל ${model}...`);
      try {
        const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${key}`
          },
          body: JSON.stringify({
            model: model,
            messages: [{ role: 'user', content: 'שלום! ענה במילה אחת: "פעיל".' }],
            temperature: 0.2,
            max_tokens: 150
          })
        });

        if (resp.ok) {
          const data = await resp.json();
          const choice = data?.choices?.[0]?.message;
          const rawText = stripThinkTags(choice?.content || choice?.reasoning_content || choice?.reasoning || '');
          if (!rawText) {
            lastStatus = `Empty reply from ${model}`;
            continue;
          }
          const latency = Math.round(performance.now() - t0);
          appState.apiConfig.groqKey = key;
          appState.apiConfig.verifiedGroqModel = model;
          appState.apiConfig.verifiedGroqModels = [...new Set([model, ...candidateModels])];
          localStorage.setItem('groq_api_key', key);
          saveAppState();
          return { success: true, model, latency, reply: rawText };
        } else {
          lastStatus = `HTTP ${resp.status}`;
        }
      } catch (e) {
        lastStatus = e.message;
        console.warn(`Groq test failed for ${model}:`, e);
      }
    }
    return { success: false, error: `כל מודלי Groq נכשלו (${lastStatus || 'מפתח לא תקין'}).` };
  },

  async testGemini(rawKey, progressCb) {
    const key = cleanApiKey(rawKey);
    if (!key) return { success: false, error: 'לא הוזן מפתח API של Gemini.' };
    const t0 = performance.now();

    sanitizeAndReadVerifiedGeminiModel(appState?.apiConfig);
    let candidateModels = [...this.geminiModels].filter(isValidGeminiModelId);
    try {
      if (progressCb) progressCb('מגלה מודלים פעילים ב-Google Gemini...');
      const listResp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
        method: 'GET',
        headers: { 'x-goog-api-key': key }
      });
      if (listResp.ok) {
        const listData = await listResp.json();
        const availableIds = (listData?.models || [])
          .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
          .map(m => (m.name || '').replace(/^models\//, ''))
          .filter(id => id && /gemini/i.test(id) && !/embedding|vision-pro|aqa|tts|image|robotics|computer-use|transcribe|lyria|banana|argon|imagen|veo/i.test(id) && isValidGeminiModelId(id));

        if (availableIds.length > 0) {
          const prioritized = this.geminiModels.filter(m => availableIds.includes(m) && isValidGeminiModelId(m));
          const others = availableIds.filter(m => !prioritized.includes(m));
          candidateModels = [...new Set([...prioritized, ...others])];
        }
      } else if (listResp.status === 401 || listResp.status === 403) {
        return { success: false, error: `מפתח ה-API של Gemini נדחה (HTTP ${listResp.status}).` };
      }
    } catch (e) {
      console.warn('Gemini model discovery fallback:', e);
    }

    let lastStatus = '';
    for (const model of candidateModels) {
      if (progressCb) progressCb(`בודק מודל ${model}...`);
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': key
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'שלום! ענה במילה אחת בלבד: "פעיל".' }] }]
          })
        });

        if (resp.ok) {
          const data = await resp.json();
          const rawText = stripThinkTags(data?.candidates?.[0]?.content?.parts?.[0]?.text || '');
          if (!rawText) {
            lastStatus = `Empty reply from ${model}`;
            continue;
          }
          const latency = Math.round(performance.now() - t0);
          appState.apiConfig.geminiKey = key;
          appState.apiConfig.verifiedGeminiModel = model;
          appState.apiConfig.verifiedGeminiModels = [...new Set([model, ...candidateModels])];
          localStorage.setItem('gemini_api_key', key);
          localStorage.setItem('verified_gemini_model', model);
          saveAppState();
          return { success: true, model, latency, reply: rawText };
        } else {
          lastStatus = `HTTP ${resp.status}`;
          if (resp.status === 401 || resp.status === 403) break;
        }
      } catch (e) {
        lastStatus = e.message;
        console.warn(`Gemini test failed for ${model}:`, e);
      }
    }
    return { success: false, error: `כל מודלי Gemini נכשלו (${lastStatus || 'מפתח לא תקין או חסום'}).` };
  },

  async testOpenRouter(rawKey, progressCb) {
    const key = cleanApiKey(rawKey);
    if (!key) return { success: false, error: 'לא הוזן מפתח API של OpenRouter.' };
    const t0 = performance.now();

    let candidateModels = [...this.openrouterModels].filter(m => !DEPRECATED_OPENROUTER_MODELS.has(m));
    try {
      if (progressCb) progressCb('מגלה מודלים פעילים ב-OpenRouter...');
      const listResp = await fetch('https://openrouter.ai/api/v1/models', {
        method: 'GET',
        headers: { 'Authorization': `Bearer ${key}` }
      });
      if (listResp.ok) {
        const listData = await listResp.json();
        const availableIds = (listData?.data || [])
          .map(m => m.id)
          .filter(id => id && !DEPRECATED_OPENROUTER_MODELS.has(id));
        if (availableIds.length > 0) {
          const curatedOrder = this.openrouterModels.filter(m => availableIds.includes(m));
          const discoveredFree = availableIds.filter(id => /:free$|^openrouter\/free$/i.test(id) && !curatedOrder.includes(id));
          const combined = [...new Set([...curatedOrder, ...discoveredFree.slice(0, 4)])];
          const freeFirst = combined.filter(id => /:free$|^openrouter\/free$/i.test(id));
          const paidRest = combined.filter(id => !/:free$|^openrouter\/free$/i.test(id));
          candidateModels = [...freeFirst, ...paidRest];
        }
      } else if (listResp.status === 401 || listResp.status === 403) {
        return { success: false, error: `מפתח ה-API של OpenRouter נדחה (HTTP ${listResp.status}).` };
      }
    } catch (e) {
      console.warn('OpenRouter model discovery fallback:', e);
    }

    let lastStatus = '';
    for (const model of candidateModels) {
      if (progressCb) progressCb(`בודק מודל ${model}...`);
      try {
        const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${key}`
          },
          body: JSON.stringify({
            model: model,
            messages: [{ role: 'user', content: 'שלום! ענה במילה אחת: "פעיל".' }],
            temperature: 0.2,
            max_tokens: 100
          })
        });

        if (resp.ok) {
          const data = await resp.json();
          const choice = data?.choices?.[0]?.message;
          const reply = stripThinkTags(choice?.content || choice?.reasoning_content || 'פעיל') || 'פעיל';
          const latency = Math.round(performance.now() - t0);
          appState.apiConfig.openrouterKey = key;
          appState.apiConfig.verifiedOpenRouterModel = model;
          appState.apiConfig.verifiedOpenRouterModels = [...new Set([model, ...candidateModels])];
          localStorage.setItem('openrouter_api_key', key);
          saveAppState();
          return { success: true, model, latency, reply };
        } else {
          lastStatus = `HTTP ${resp.status}`;
          if (resp.status === 401 || resp.status === 403) break;
        }
      } catch (e) {
        lastStatus = e.message;
        console.warn(`OpenRouter test failed for ${model}:`, e);
      }
    }
    return { success: false, error: `בדיקת OpenRouter נכשלה (${lastStatus || 'מפתח לא תקין'}).` };
  },

  async generateLessonWithFallback(topicPrompt, progressCb) {
    const systemInstruction = `You are an expert in adaptive pedagogy and cognitive accessibility.
Create a practical, empowering, respectful learning unit for the requested topic.
LANGUAGE RULE: All learner-facing output (titles, descriptions, goals, prompts, results, takeaways, questions, options, explanations, tasks) MUST be in 100% natural, grammatically correct Israeli Hebrew, addressing the learner in second person with ZERO hardcoded personal names.
OUTPUT RULE: Return ONLY a valid JSON object between { ... } with no markdown fences and no text outside JSON.
Exact JSON schema:
{
  "title": "Unit title in Hebrew",
  "category": "Category in Hebrew (e.g., עבודה ותקשורת / כישורי חיים / יצירה)",
  "goal": "One simple sentence stating the unit goal",
  "trafficLight": "green",
  "trafficLightDesc": "ירוק: אפשר להשתמש לבד. / צהוב: בודקים במקור שני / אדום: חובה אדם",
  "step1_demo": {
    "badPrompt": "Example of a vague or ineffective request",
    "badResult": "Long, confusing, or overly complex AI reply",
    "goodPrompt": "Example of a clear, specific request",
    "goodResult": "Short, pleasant, focused AI reply matching what was asked"
  },
  "step2_takeaway": "Concise 1-2 sentence insight explaining why the good prompt worked",
  "step3_strategy": {
    "question": "Strategy/choice question before trying",
    "options": [
      { "text": "Correct option", "isCorrect": true, "explanation": "Encouraging explanation" },
      { "text": "Incorrect option", "isCorrect": false, "explanation": "Gentle explanation" }
    ]
  },
  "step4_mission": {
    "executePrompt": "Ready-to-copy practice prompt",
    "doText": "Short practical instruction telling the learner what to do",
    "comprehensionQ": "Comprehension question (what did you ask the AI to do?)",
    "comprehensionOpts": [
      { "text": "Correct answer", "isCorrect": true },
      { "text": "Incorrect answer", "isCorrect": false }
    ],
    "transferPrompt": "Transfer task: change one word and see what changes",
    "teachBackText": "Short Hebrew reflection starter (היום למדתי ש...)"
  }
}`;

    if (progressCb) progressCb('מייצר יחידה בשרשרת ה-AI (Groq -> Gemini -> OpenRouter)...');
    const rawReply = await callMultiTierAI(`Create a practical learning unit for topic: ${topicPrompt}`, {
      systemInstruction,
      maxTokens: 1500
    });

    if (rawReply) {
      const parsed = this.cleanAndParseJSON(rawReply);
      if (parsed) {
        const activeProvider = appState.apiConfig.verifiedGroqModel
          ? `Groq (${appState.apiConfig.verifiedGroqModel})`
          : (appState.apiConfig.verifiedGeminiModel ? `Gemini (${appState.apiConfig.verifiedGeminiModel})` : 'AI Cloud');
        return { unit: parsed, provider: activeProvider };
      }
    }

    if (progressCb) progressCb('מייצר יחידה מובנית במנוע המקומי...');
    const localUnit = this.synthesizeLocalUnit(topicPrompt);
    return { unit: localUnit, provider: 'מנוע למידה פנימי' };
  },

  repairHebrewJsonString(rawJson) {
    if (!rawJson || typeof rawJson !== 'string') return '';
    // 1. Convert internal Hebrew abbreviation quotes (e.g. מע"מ -> מע״מ, עו"ש -> עו״ש, בע"מ -> בע״מ, ש"ח -> ש״ח, דו"ח -> דו״ח)
    let fixed = rawJson
      .replace(/([\u0590-\u05FF])"([\u0590-\u05FF])/g, '$1״$2')
      .replace(/([\u0590-\u05FF])"([\u0590-\u05FF])/g, '$1״$2');

    // 2. Remove trailing commas before closing } or ]
    fixed = fixed.replace(/,\s*([}\]])/g, '$1');

    // 3. State-machine pass: clean literal newlines/tabs & stray unescaped internal quotes inside JSON strings
    let out = '';
    let inStr = false;
    let escaped = false;
    for (let i = 0; i < fixed.length; i++) {
      const ch = fixed[i];
      if (!inStr) {
        if (ch === '"') inStr = true;
        out += ch;
        continue;
      }
      if (escaped) {
        escaped = false;
        out += ch;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        out += ch;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      if (ch === '"') {
        let j = i + 1;
        while (j < fixed.length && /\s/.test(fixed[j])) j++;
        const nextCh = j < fixed.length ? fixed[j] : '';
        if (nextCh === ':' || nextCh === '}' || nextCh === ']' || nextCh === '') {
          inStr = false;
          out += ch;
        } else if (nextCh === ',') {
          let k = j + 1;
          while (k < fixed.length && /\s/.test(fixed[k])) k++;
          const afterComma = k < fixed.length ? fixed[k] : '';
          if (!afterComma || /^["{\[\]}\-0-9tfn]$/.test(afterComma)) {
            inStr = false;
            out += ch;
          } else {
            out += '\\"';
          }
        } else {
          out += '\\"';
        }
        continue;
      }
      out += ch;
    }
    return out.replace(/,\s*([}\]])/g, '$1');
  },

  cleanAndParseJSON(text) {
    if (!text || typeof text !== 'string') return null;

    try {
      let clean = stripThinkTags(text).trim();
      if (clean.includes('```')) {
        clean = clean.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
      }
      const objStart = clean.indexOf('{');
      const objEnd = clean.lastIndexOf('}');
      const arrStart = clean.indexOf('[');
      const arrEnd = clean.lastIndexOf(']');

      let start = objStart;
      let end = objEnd;
      if (arrStart !== -1 && (objStart === -1 || arrStart < objStart) && arrEnd > arrStart) {
        start = arrStart;
        end = arrEnd;
      }

      if (start !== -1 && end !== -1 && end > start) {
        clean = clean.substring(start, end + 1);
        try {
          return JSON.parse(clean);
        } catch (_firstErr) {
          const repaired = this.repairHebrewJsonString(clean);
          return JSON.parse(repaired);
        }
      }
    } catch (e) {
      console.warn('JSON parse error:', e);
    }
    return null;
  },

  synthesizeLocalUnit(topic) {
    return {
      title: `${topic} - צעד אחר צעד`,
      category: 'מיומנות אישית',
      goal: `ללמוד איך להיעזר ב-AI בצורה פשוטה, ממוקדת וברורה בנושא: ${topic}.`,
      trafficLight: 'green',
      trafficLightDesc: 'ירוק: אפשר להשתמש לבד. רעיונות ופשטות.',
      step1_demo: {
        badPrompt: `ספר לי על ${topic}`,
        badResult: `נושא ה-${topic} הינו תחום נרחב הכולל שלל נדבכים מתקדמים ותהליכים תאורטיים מורכבים...`,
        goodPrompt: `תסביר לי ב-2 משפטים פשוטים ובמילים קצרות: מה הכי חשוב לדעת על ${topic}?`,
        goodResult: `${topic} הוא נושא מעשי ושימושי. כשמבקשים הסבר פשוט, אפשר להבין אותו מיד ולהשתמש בו ביום-יום בקלות.`
      },
      step2_takeaway: `כשמבקשים מה-AI להתמקד ב-"2 משפטים פשוטים" לגבי ${topic}, מקבלים את השורה התחתונה מיד!`,
      step3_strategy: {
        question: `מה הדרך הטובה ביותר ללמוד על ${topic} בלי להתבלבל?`,
        options: [
          { text: 'לבקש הסבר קצר של 2 משפטים עם דוגמה פשוטה', isCorrect: true, explanation: 'נכון מאוד! זה מאפשר הבנה הדרגתית ונעימה.' },
          { text: 'לקרוא מאמר אקדמי ארוך ומעייף', isCorrect: false, explanation: 'זה עלול להציף ולעייף.' }
        ]
      },
      step4_mission: {
        executePrompt: `תסביר לי ב-2 משפטים קצרים ובמילים פשוטות: איך ${topic} עוזר לי בחיים?`,
        doText: `העתק את הפרומפט והתנסה בבקשה ברורה על ${topic}:`,
        comprehensionQ: 'איך ביקשנו מה-AI להסביר?',
        comprehensionOpts: [
          { text: 'ב-2 משפטים קצרים ובמילים פשוטות', isCorrect: true },
          { text: 'במגילה ארוכה של 50 עמודים', isCorrect: false }
        ],
        transferPrompt: `עכשיו שנה מילה אחת ובקש דוגמה נוספת הקשורה ל-${topic}!`,
        teachBackText: `היום למדתי שכשמבקשים הסבר קצר על ${topic}, קל מאוד להבין וליישם.`
      }
    };
  },

  /**
   * מסלול 3: עזרה בלימודים - מענה פדגוגי אישי, סבלני ומובנה ללומד
   * @param {object} params
   * @param {string} [params.subject]
   * @param {string} params.question
   * @param {Array} [params.conversationHistory]
   * @returns {Promise<{reply: string, provider: string, isFallback: boolean}>}
   */
  async askStudyHelper({ subject = 'כללי', question = '', conversationHistory = [] } = {}) {
    const cleanQ = (question || '').trim();
    const cleanSubj = (subject || 'כללי').trim();
    if (!cleanQ) {
      return {
        reply: 'שלום! 👋 כתוב לי איזו שאלה או מושג תרצה שנלמד יחד, ואסביר לך צעד אחר צעד בשמחה 🌟',
        provider: 'local',
        isFallback: true
      };
    }

    const systemInstruction = `You are a personal AI coach for adaptive learning in the "Study Help" track.
LANGUAGE RULE: All learner-facing output MUST be in 100% natural, grammatically correct, everyday Israeli Hebrew, addressing the learner in second person with ZERO hardcoded personal names.
ACCOUNTING ANCHORS: When relevant, keep exact Israeli bookkeeping terms accurate: Debit (חובה), Credit (זכות), Journal Entry (פקודת יומן), VAT (מע"מ).
Always structure your reply in 4 short, clear steps:
1. Warm opening validating the learner's good question.
2. Short, simple explanation of the concept or solution in everyday language.
3. Concrete practical example (numerical or real-life) illustrating the principle.
4. One brief understanding check question or practical next-step tip.`;

    const recentTurns = Array.isArray(conversationHistory)
      ? conversationHistory.slice(-6).map(m => `${m.role === 'user' ? 'Learner' : 'AI Coach'}: ${m.text}`).join('\n')
      : '';

    const fullPrompt = `${recentTurns ? `Recent conversation:\n${recentTurns}\n\n` : ''}Subject: ${cleanSubj}
Learner question: "${cleanQ}"

Reply clearly and encouragingly in 100% natural Israeli Hebrew following the 4 steps.`;

    try {
      const aiReply = await callMultiTierAI(fullPrompt, {
        systemInstruction,
        maxTokens: 1200
      });
      if (aiReply && aiReply.trim()) {
        return {
          reply: aiReply.trim(),
          provider: 'ai',
          isFallback: false
        };
      }
    } catch (e) {
      console.warn('[askStudyHelper] AI call failed, using pedagogical fallback:', e);
    }

    // Deterministic offline pedagogical fallback tailored to subject/question keywords
    let conceptExplanation = `כדי לפתור או להבין את "${cleanQ}" בנושא ${cleanSubj}, נפרק את השאלה ל-2 חלקים פשוטים: קודם נזהה מה הנתון המרכזי בשאלה, ואז נבדוק מה הפעולה הנדרשת.`;
    let exampleText = `למשל, אם מבקשים מאיתנו לבדוק פעולה כספית או מושג מקצועי, נשאל תמיד: מה נכנס (חובה) ומה יצא (זכות), ונרשום את הנתונים בצורה מסודרת בשורות נפרדות.`;

    if (/חובה|זכות|פקודת יומן|כרטסת/i.test(cleanQ + ' ' + cleanSubj)) {
      conceptExplanation = `בהנהלת חשבונות כפולה, כל אירוע נרשם בשני צדדים מאוזנים: צד **חובה** (מה שנכנס לעסק או שימוש בכסף, כמו קופה/בנק או הוצאה) וצד **זכות** (מקור הכסף או מה שיצא, כמו הכנסות או ספקים).`;
      exampleText = `דוגמה מוחשית: אם לקוח שילם לנו 500 ₪ במזומן עבור שירות — לחשבון "קופה" נכנס כסף ולכן נחייב אותו ב-500 ₪ (חובה), וחשבון "הכנסות" הוא מקור העסקה ולכן נזכה אותו ב-500 ₪ (זכות).`;
    } else if (/מע"מ|מעמ|חשבונית/i.test(cleanQ + ' ' + cleanSubj)) {
      conceptExplanation = `מע"מ (מס ערך מוסף) בשיעור 18% מתווסף למחיר העסקה לפני מע"מ. במכירה ללקוח זהו "מע"מ עסקאות" (זכות), ובקנייה מספק זהו "מע"מ תשומות" (חובה).`;
      exampleText = `דוגמה מוחשית: עסקה בסך 1,000 ₪ לפני מע"מ — המע"מ הוא 180 ₪ (1,000 כפול 18%), והסכום הכולל לתשלום בחשבונית הוא 1,180 ₪.`;
    } else if (/מאזן|רווח והפסד|דוח/i.test(cleanQ + ' ' + cleanSubj)) {
      conceptExplanation = `דוח רווח והפסד מציג את ההכנסות פחות ההוצאות לתקופה (כדי לדעת אם העסק הרוויח), ואילו המאזן מציג תמונת מצב של נכסים מול התחייבויות והון עצמי.`;
      exampleText = `דוגמה מוחשית: אם לעסק היו הכנסות של 10,000 ₪ והוצאות של 6,000 ₪, הרווח הנקי בדוח רווח והפסד הוא 4,000 ₪.`;
    }

    const fallbackReply = `🌟 **שאלה מצוינת!** כל הכבוד על הסקרנות בנושא **${cleanSubj}**.

📘 **הסבר פשוט בגובה העיניים:**
${conceptExplanation}

💡 **דוגמה מוחשית:**
${exampleText}

🎯 **צעד קטן לבדיקת הבנה:**
נסה לכתוב לי במילים שלך: מה החלק המרכזי שהכי עזר לך בהסבר הזה, או שלח לי תרגיל נוסף ונפתור אותו יחד!`;

    return {
      reply: fallbackReply,
      provider: 'offline',
      isFallback: true
    };
  },

  /**
   * מאגר שאלות מובנה למבחן המסכם בהנהלת חשבונות (גיבוי מלא ואמין)
   * @returns {Array}
   */
  getFallbackAccountingExamQuestions() {
    return [
      {
        id: 'acc_exam_q1',
        type: 'multiple_choice',
        topic: 'חובה וזכות ופקודות יומן',
        points: 16,
        question: 'העסק רכש מחשב משרדי חדש בסך 3,500 ₪ ושילם עליו מיד בהעברה בנקאית מחשבון העו"ש. כיצד תירשם הפעולה?',
        options: [
          'חובה: ציוד משרדי (3,500 ₪) | זכות: עו"ש בנק (3,500 ₪)',
          'חובה: עו"ש בנק (3,500 ₪) | זכות: ציוד משרדי (3,500 ₪)',
          'חובה: הכנסות (3,500 ₪) | זכות: ספקים (3,500 ₪)',
          'חובה: קופה (3,500 ₪) | זכות: הון עצמי (3,500 ₪)'
        ],
        correctIndex: 0,
        explanation: 'המחשב (רכוש/ציוד) נכנס לעסק ולכן הוא בחובה, והכסף יצא מחשבון העו"ש בבנק ולכן הבנק בזכות.'
      },
      {
        id: 'acc_exam_q2',
        type: 'multiple_choice',
        topic: 'מאזן בוחן ואיזון חשבונאי',
        points: 16,
        question: 'מהו הכלל החשבונאי המרכזי שחייב להתקיים בכל פקודת יומן תקנית ובמאזן הבוחן?',
        options: [
          'סך כל הסכומים בצד החובה חייב להיות שווה בדיוק לסך כל הסכומים בצד הזכות',
          'סך החובה חייב להיות תמיד כפול מסך הזכות',
          'מותר לרשום רק צד אחד בפקודת היומן ללא צד נגדי',
          'יתרת הבנק חייבת להיות תמיד שווה לאפס בסוף כל יום'
        ],
        correctIndex: 0,
        explanation: 'שיטת הנהלת החשבונות הכפולה מבוססת על עיקרון האיזון: סך חובה = סך זכות תמיד.'
      },
      {
        id: 'acc_exam_q3',
        type: 'calculation',
        topic: 'חישוב מע"מ עסקאות וחשבונית מס',
        points: 17,
        question: 'עוסק מורשה הפיק חשבונית מס עבור שירותי הנהלת חשבונות בסך 2,000 ₪ לפני מע"מ. אם שיעור המע"מ הוא 18%, מהו סכום המע"מ בשקלים (מספר בלבד)?',
        expectedAnswer: 360,
        explanation: 'חישוב המע"מ: 2,000 ₪ כפול 18% (0.18) = 360 ₪ (והסכום הכולל לתשלום הוא 2,360 ₪).'
      },
      {
        id: 'acc_exam_q4',
        type: 'calculation',
        topic: 'דוח רווח והפסד',
        points: 17,
        question: 'בחודש אוקטובר סך ההכנסות של העסק ממכירות עמד על 15,000 ₪, וסך ההוצאות התפעוליות עמד על 9,200 ₪. מהו הרווח הנקי לפני מס של העסק בחודש זה (בשקלים)?',
        expectedAnswer: 5800,
        explanation: 'רווח נקי לפני מס מחושב כהכנסות (15,000 ₪) פחות הוצאות (9,200 ₪) = 5,800 ₪.'
      },
      {
        id: 'acc_exam_q5',
        type: 'open_journal_or_case',
        topic: 'רישום פקודת יומן - תקבול מלקוח',
        points: 17,
        question: 'אירוע: העסק העניק שירות ללקוח וקיבל ממנו 1,200 ₪ במזומן ישירות לקופה (ללא מע"מ לשם פשטות). כתוב במילים שלך: איזה חשבון נמצא בחובה, איזה חשבון נמצא בזכות, ומדוע?',
        rubric: {
          coreConcept: 'חובה קופה (1,200 ₪) כי נכנס מזומן לעסק, וזכות הכנסות ממכירות/שירותים (1,200 ₪) כי ההכנסה היא מקור העסקה.',
          keywords: ['חובה', 'זכות', 'קופה', 'מזומן', 'הכנסות', '1200', '1,200'],
          sampleSolution: 'חובה: קופה – 1,200 ₪ (נכנס כסף מזומן לקופה) | זכות: הכנסות משירותים – 1,200 ₪ (רישום ההכנסה).'
        },
        explanation: 'הקופה קיבלה את הכסף ולכן היא בחובה, וחשבון ההכנסות משקף את מקור העסקה ולכן הוא בזכות.'
      },
      {
        id: 'acc_exam_q6',
        type: 'open_journal_or_case',
        topic: 'התאמת כרטיסים ורכישה מספק בהקפה',
        points: 17,
        question: 'אירוע: העסק קנה סחורה מספק בסך 4,000 ₪ באשראי (בהקפה - התשלום יבוצע בחודש הבא). הסבר אילו שני חשבונות משתתפים בפקודת היומן ומי מהם בחובה ומי בזכות.',
        rubric: {
          coreConcept: 'חובה קניות סחורה / מלאי (4,000 ₪) כי הסחורה נכנסה לעסק, וזכות ספקים (4,000 ₪) כי נוצרה התחייבות לספק.',
          keywords: ['חובה', 'זכות', 'קניות', 'סחורה', 'מלאי', 'ספק', 'ספקים', '4000', '4,000'],
          sampleSolution: 'חובה: קניות סחורה – 4,000 ₪ | זכות: ספקים – 4,000 ₪ (התחייבות לתשלום בעתיד).'
        },
        explanation: 'קניית הסחורה מגדילה את ההוצאה/המלאי (חובה), והחוב לספק מגדיל את ההתחייבויות של העסק (זכות).'
      }
    ];
  },

  /**
   * יצירת מבחן מסכם אוטומטי במסלול הנהלת חשבונות (AI + גיבוי מובנה)
   * @param {object} [params]
   * @param {Array<string>} [params.completedUnitTitles]
   * @param {number} [params.questionCount]
   * @returns {Promise<{id: string, generatedAt: string, provider: string, questions: Array}>}
   */
  async generateAccountingSummaryExam({ completedUnitTitles = [], questionCount = 6 } = {}) {
    const count = Math.max(3, Math.min(10, Number(questionCount) || 6));
    const fallbackBank = this.getFallbackAccountingExamQuestions();

    const topicsSummary = Array.isArray(completedUnitTitles) && completedUnitTitles.length > 0
      ? completedUnitTitles.join(', ')
      : 'Debit (חובה) and Credit (זכות), Journal Entries (פקודות יומן), Trial Balance (מאזן בוחן), Profit & Loss (דוח רווח והפסד) and Balance Sheet (מאזן), VAT (מע"מ) calculations (18%), and bank/account reconciliations';

    const prompt = `You are an empowering adaptive-learning accounting examiner.
Create a practical summary exam with EXACTLY ${count} questions covering: ${topicsSummary}.
LANGUAGE RULE: All learner-facing output (topics, questions, options, explanations, rubrics, sampleSolution) MUST be in 100% natural, grammatically correct Israeli Hebrew, addressing the learner in second person with ZERO hardcoded personal names.
ACCOUNTING ANCHORS: Use accurate Israeli bookkeeping terminology: Debit (חובה), Credit (זכות), Journal Entry (פקודת יומן), VAT (מע"מ, 18%).
Mix these 3 question types:
1. "multiple_choice": 4 options in Hebrew, "correctIndex" from 0 to 3.
2. "calculation": accounting calculation with exact numeric "expectedAnswer".
3. "open_journal_or_case": short open case or Journal Entry (פקודת יומן) question with "rubric" containing "coreConcept", "keywords", and "sampleSolution".

Return ONLY a valid JSON object (no markdown, no extra text):
{
  "questions": [
    {
      "id": "q1",
      "type": "multiple_choice",
      "topic": "Topic name in Hebrew",
      "points": 16,
      "question": "Question text in Hebrew",
      "options": ["Option 1", "Option 2", "Option 3", "Option 4"],
      "correctIndex": 0,
      "explanation": "Short clear explanation in Hebrew"
    },
    {
      "id": "q2",
      "type": "calculation",
      "topic": "חישוב מע\\"מ",
      "points": 17,
      "question": "Calculation question in Hebrew",
      "expectedAnswer": 180,
      "explanation": "Calculation breakdown in Hebrew"
    },
    {
      "id": "q3",
      "type": "open_journal_or_case",
      "topic": "פקודת יומן",
      "points": 17,
      "question": "Business event for recording and explanation in Hebrew",
      "rubric": {
        "coreConcept": "Core accounting principle to check in Hebrew",
        "keywords": ["חובה", "זכות", "קופה"],
        "sampleSolution": "Full sample solution in Hebrew"
      },
      "explanation": "Solution explanation in Hebrew"
    }
  ]
}`;

    try {
      const raw = await callMultiTierAI(prompt, { maxTokens: 2000 });
      const parsed = raw ? this.cleanAndParseJSON(raw) : null;
      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length >= 3) {
        const defaultPts = Math.round(100 / parsed.questions.length);
        const normalized = parsed.questions.slice(0, count).map((q, idx) => ({
          id: q.id || `acc_exam_q_${idx + 1}`,
          type: ['multiple_choice', 'calculation', 'open_journal_or_case'].includes(q.type) ? q.type : 'multiple_choice',
          topic: q.topic || 'הנהלת חשבונות',
          points: Number(q.points) || defaultPts,
          question: q.question || fallbackBank[idx % fallbackBank.length].question,
          options: Array.isArray(q.options) ? q.options : fallbackBank[0].options,
          correctIndex: typeof q.correctIndex === 'number' ? q.correctIndex : 0,
          expectedAnswer: q.expectedAnswer !== undefined ? q.expectedAnswer : 0,
          rubric: q.rubric || fallbackBank[4].rubric,
          explanation: q.explanation || ''
        }));
        return {
          id: `exam_${Date.now()}`,
          generatedAt: new Date().toISOString(),
          provider: 'ai',
          questions: normalized
        };
      }
    } catch (e) {
      console.warn('[generateAccountingSummaryExam] Falling back to built-in exam bank:', e);
    }

    return {
      id: `exam_${Date.now()}`,
      generatedAt: new Date().toISOString(),
      provider: 'fallback',
      questions: fallbackBank.slice(0, count)
    };
  },

  /**
   * בדיקה וציינון אוטומטי של המבחן המסכם בהנהלת חשבונות
   * @param {object} params
   * @param {Array} params.questions
   * @param {object} params.userAnswers
   * @returns {Promise<{totalScore: number, maxScore: number, percentage: number, passed: boolean, perQuestionResults: Array, overallFeedback: string}>}
   */
  async evaluateAccountingExam({ questions = [], userAnswers = {} } = {}) {
    const perQuestionResults = [];
    let totalScore = 0;
    let maxScore = 0;

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const qId = q.id || `q_${i + 1}`;
      const maxPoints = Number(q.points) || Math.round(100 / Math.max(questions.length, 1));
      maxScore += maxPoints;
      const rawAns = userAnswers && userAnswers[qId] !== undefined ? userAnswers[qId] : userAnswers[i];

      if (q.type === 'multiple_choice') {
        const chosenIdx = (rawAns !== undefined && rawAns !== '' && rawAns !== null) ? Number(rawAns) : -1;
        const isCorrect = chosenIdx === Number(q.correctIndex);
        const score = isCorrect ? maxPoints : 0;
        totalScore += score;
        const correctOptionText = Array.isArray(q.options) ? q.options[q.correctIndex] : '';
        perQuestionResults.push({
          questionId: qId,
          isCorrect,
          score,
          maxPoints,
          feedback: isCorrect
            ? `מצוין! בחירה מדויקת. ${q.explanation || ''}`.trim()
            : `לא בדיוק. ${q.explanation || 'כדאי לחזור על כיוון החובה והזכות בשאלה זו.'}`.trim(),
          correctSolution: correctOptionText || q.explanation || ''
        });
      } else if (q.type === 'calculation') {
        const cleanedNum = Number(String(rawAns ?? '').replace(/[^\d.-]/g, ''));
        const expectedNum = Number(String(q.expectedAnswer ?? '0').replace(/[^\d.-]/g, ''));
        const hasInput = String(rawAns ?? '').trim().length > 0;
        const isCorrect = hasInput && !Number.isNaN(cleanedNum) && Math.abs(cleanedNum - expectedNum) < 0.01;
        const score = isCorrect ? maxPoints : 0;
        totalScore += score;
        perQuestionResults.push({
          questionId: qId,
          isCorrect,
          score,
          maxPoints,
          feedback: isCorrect
            ? `כל הכבוד! חישוב מדויק (${expectedNum.toLocaleString()} ₪). ${q.explanation || ''}`.trim()
            : `התשובה המדויקת היא ${expectedNum.toLocaleString()} ₪. ${q.explanation || ''}`.trim(),
          correctSolution: `${expectedNum.toLocaleString()} ₪`
        });
      } else {
        // open_journal_or_case
        const textAns = String(rawAns ?? '').trim();
        const correctSolution = q.rubric?.sampleSolution || q.rubric?.coreConcept || q.explanation || '';
        if (!textAns) {
          perQuestionResults.push({
            questionId: qId,
            isCorrect: false,
            score: 0,
            maxPoints,
            feedback: 'לא הוזנה תשובה בשאלה פתוחה זו. עיין בפתרון לדוגמה למטה.',
            correctSolution
          });
          continue;
        }

        let evaluatedByAI = false;
        try {
          const evalPrompt = `You are an adaptive-learning accounting exam grader.
Question: "${q.question}"
Learner answer: "${textAns}"
Rubric / expected solution: "${q.rubric?.coreConcept || correctSolution}"

ACCOUNTING ANCHORS: Verify Debit (חובה), Credit (זכות), Journal Entry (פקודת יומן), and VAT (מע"מ) accuracy where relevant.
LANGUAGE RULE: "feedback" MUST be 1-2 short, warm, accurate sentences in 100% natural, grammatically correct Israeli Hebrew, addressing the learner in second person with ZERO hardcoded personal names.

Return ONLY valid JSON (no markdown, no extra text):
{
  "isCorrect": true,
  "scoreRatio": 1.0,
  "feedback": "Short, warm, accurate feedback in Israeli Hebrew (1-2 sentences)"
}
("scoreRatio" must be a number from 0 to 1 reflecting answer accuracy.)`;
          const aiRaw = await callMultiTierAI(evalPrompt, { maxTokens: 400 });
          const parsedEval = aiRaw ? this.cleanAndParseJSON(aiRaw) : null;
          if (parsedEval && typeof parsedEval.scoreRatio === 'number') {
            const ratio = Math.max(0, Math.min(1, parsedEval.scoreRatio));
            const score = Math.round(maxPoints * ratio);
            const isCorrect = Boolean(parsedEval.isCorrect || ratio >= 0.7);
            totalScore += score;
            perQuestionResults.push({
              questionId: qId,
              isCorrect,
              score,
              maxPoints,
              feedback: parsedEval.feedback || (isCorrect ? 'תשובה טובה ומדויקת!' : 'התשובה חלקית, עיין בפתרון המלא לדיוק.'),
              correctSolution
            });
            evaluatedByAI = true;
          }
        } catch (e) {
          console.warn('[evaluateAccountingExam] Open question AI eval fallback:', e);
        }

        if (!evaluatedByAI) {
          const keywords = Array.isArray(q.rubric?.keywords) && q.rubric.keywords.length > 0
            ? q.rubric.keywords
            : ['חובה', 'זכות'];
          const matched = keywords.filter(kw => textAns.includes(kw));
          const ratio = matched.length >= 2 ? 1 : (matched.length === 1 || textAns.length >= 12 ? 0.75 : 0.4);
          const score = Math.round(maxPoints * ratio);
          const isCorrect = ratio >= 0.7;
          totalScore += score;
          perQuestionResults.push({
            questionId: qId,
            isCorrect,
            score,
            maxPoints,
            feedback: isCorrect
              ? `יפה מאוד! זיהית נכון את עקרונות הפקודה (${q.explanation || ''}).`
              : `תודה על הניסיון! כדאי לציין במפורש אילו חשבונות בחובה ואילו בזכות.`,
            correctSolution
          });
        }
      }
    }

    const percentage = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;
    const passed = percentage >= 75;
    const correctCount = perQuestionResults.filter(r => r.isCorrect).length;
    const breakdown = perQuestionResults.map((r, idx) => ({
      ...r,
      status: r.isCorrect ? 'correct' : (r.score > 0 ? 'partial' : 'incorrect'),
      earnedPoints: r.score,
      maxPoints: r.maxPoints,
      userAnswer: userAnswers && userAnswers[r.questionId] !== undefined ? userAnswers[r.questionId] : userAnswers[idx],
      correctAnswer: r.correctSolution,
      explanation: r.feedback
    }));
    const overallFeedback = passed
      ? `כל הכבוד! עברת בהצלחה את המבחן המסכם בהנהלת חשבונות בציון ${percentage}! הפגנת שליטה מעולה בחובה וזכות, פקודות יומן וחישובים חשבונאיים 🏆`
      : `קיבלת ציון ${percentage} במבחן המסכם. כל ניסיון מחזק את ההבנה! עבור בנחת על ההסברים של השאלות ונסה שוב כשתרגיש מוכן 💪`;

    return {
      score: percentage,
      percentage,
      totalScore,
      earnedPoints: totalScore,
      maxScore,
      totalPoints: maxScore,
      correctCount,
      passed,
      perQuestionResults,
      breakdown,
      overallFeedback
    };
  },

  /**
   * פירוק מקומי (Offline Fallback) של טקסט שיעורי בית או קובץ ליחידה יומית מובנית
   */
  parseHomeworkFallback({ rawText = '', fileName = '' } = {}) {
    const cleanText = String(rawText || '').trim();
    const dateStr = new Date().toLocaleDateString('he-IL');
    const baseTitle = fileName
      ? `תרגול יומי: ${fileName.replace(/\.[^.]+$/, '')}`
      : `יחידת תרגול יומית (${dateStr})`;

    const introAndRules = [
      'כלל אצבע 1: קרא כל שאלה בנחת וזהה קודם כל את הסכומים ואת סוג העסקה (קנייה, מכירה, קבלה או תשלום).',
      'כלל אצבע 2: בחובה נרשום מה שנכנס לעסק או הוצאה שנוצרה; בזכות נרשום מה שיצא מהעסק או מקור ההכנסה/התחייבות.',
      'כלל אצבע 3: אם יש מע"מ (18%), מפרידים בין סכום העסקה נטו לבין סכום המע"מ ובודקים שסך החובה שווה לסך הזכות.'
    ];

    let chunks = [];
    if (cleanText) {
      // ניסיון פיצול לפי מספור שאלות (1. / שאלה 1 / א.) או פסקאות
      const numberedSplit = cleanText
        .split(/(?=(?:^|\n)\s*(?:שאלה\s*\d+|\d+[\.\)\-]|תרגיל\s*\d+))/g)
        .map(s => s.trim())
        .filter(s => s.length >= 6);

      if (numberedSplit.length >= 2) {
        chunks = numberedSplit;
      } else {
        chunks = cleanText
          .split(/\n{2,}|\r?\n/)
          .map(s => s.trim())
          .filter(s => s.length >= 8);
      }
    }

    if (chunks.length === 0) {
      chunks = [
        fileName
          ? `פתרון דף העבודה שהועלה (${fileName}): רשום מהו הנושא או השאלה הראשונה מתוך הדף ונפתור אותה יחד צעד אחר צעד.`
          : 'שאלה 1: עסק רכש סחורה מספק בסך 1,000 ₪ בתוספת מע"מ (18%) באשראי. מהי פקודת היומן הנדרשת?'
      ];
    }

    const questions = chunks.slice(0, 12).map((qText, idx) => ({
      id: `hw_q_${Date.now()}_${idx + 1}`,
      index: idx + 1,
      questionText: qText,
      topic: 'תרגול מהחומר היומי',
      hint: 'זהה תחילה אילו חשבונות משתתפים בעסקה ומה הסכום הנתון בשאלה.',
      coreConcept: 'יישום שלבי הפתרון צעד אחר צעד ובדיקת איזון חובה = זכות',
      isCompleted: false,
      chatHistory: []
    }));

    return {
      title: baseTitle,
      introAndRules,
      questions,
      provider: 'fallback',
      isFallback: true
    };
  },

  /**
   * יצירת כרטיס לימוד יומי מתוך חומר מועלה (PDF סרוק, תמונות, או טקסט מודבק)
   * @param {object} params
   * @param {string} [params.rawText]
   * @param {Array<{mimeType: string, data: string}>} [params.fileImagesBase64]
   * @param {string} [params.fileName]
   */
  async createDailyStudyCardFromMaterial({ rawText = '', fileImagesBase64 = [], fileName = '' } = {}) {
    const cleanText = String(rawText || '').trim();
    const images = Array.isArray(fileImagesBase64) ? fileImagesBase64.filter(img => img && img.data) : [];

    const prompt = `You are a personal AI coach for adaptive learning in accounting and practical skills.
The learner uploaded today's study material (${fileName ? `file: ${fileName}` : 'pasted text'}).
${cleanText ? `\nProvided / extracted text:\n"""\n${cleanText.slice(0, 9000)}\n"""\n` : '\nAnalyze the attached images / PDF pages and extract the study material and exercises.\n'}
Organize this material into a calm, clear daily study unit:
1. "title": Clear, inviting Hebrew unit title matching the topic.
2. "introAndRules": Array of 3-4 short, simple rules of thumb (1-2 sentences each) explaining how to approach the worksheet questions.
3. "questions": Array of ALL questions/exercises from the material (one entry per question):
   - "questionText": Full, clear question wording in Hebrew.
   - "topic": Short sub-topic (e.g., "פקודת יומן", "חישוב מע\\"מ", "התאמת בנק").
   - "hint": Encouraging pedagogical hint helping the learner start without giving away the final answer.
   - "coreConcept": The accounting or practical principle tested by the question.

LANGUAGE RULE: All learner-facing output ("title", "introAndRules", "questionText", "topic", "hint", "coreConcept") MUST be in 100% natural, grammatically correct Israeli Hebrew, addressing the learner in second person with ZERO hardcoded personal names.
ACCOUNTING ANCHORS: Keep exact Israeli bookkeeping terms accurate: Debit (חובה), Credit (זכות), Journal Entry (פקודת יומן), VAT (מע"מ).

Return ONLY valid JSON (no markdown, no extra text):
{
  "title": "Daily unit title in Hebrew",
  "introAndRules": [
    "Rule of thumb 1...",
    "Rule of thumb 2...",
    "Rule of thumb 3..."
  ],
  "questions": [
    {
      "questionText": "Question text in Hebrew...",
      "topic": "Question topic in Hebrew",
      "hint": "Guiding hint to get started...",
      "coreConcept": "Core principle..."
    }
  ]
}`;

    try {
      const geminiKey = cleanApiKey(appState?.apiConfig?.geminiKey || localStorage.getItem('gemini_api_key') || '');
      let rawResponse = null;
      const authFailedInCard = new Set();

      // אם הועלו תמונות או דפי PDF סרוקים ויש מפתח Gemini, נריץ תחילה מול Gemini Multimodal
      if (images.length > 0 && geminiKey) {
        const modelsToTry = (this.geminiModels || ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-flash-lite-latest'])
          .filter(isValidGeminiModelId);
        for (const model of modelsToTry) {
          try {
            rawResponse = await callGeminiAPI(model, geminiKey, prompt, { images });
            if (rawResponse) break;
          } catch (imgErr) {
            console.warn(`[createDailyStudyCardFromMaterial] Gemini multimodal ${model} failed:`, imgErr.message);
            if (isAuthFailureError(imgErr)) {
              authFailedInCard.add('Gemini');
              break;
            }
          }
        }
      }

      if (!rawResponse) {
        rawResponse = await callMultiTierAI(prompt, {
          images,
          maxTokens: 2200,
          ...(authFailedInCard.size > 0 ? { _initialAuthFailedProviders: authFailedInCard } : {})
        });
      }

      const parsed = rawResponse ? this.cleanAndParseJSON(rawResponse) : null;
      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length > 0) {
        const normalizedQuestions = parsed.questions.map((q, idx) => ({
          id: `hw_q_${Date.now()}_${idx + 1}`,
          index: idx + 1,
          questionText: String(q.questionText || q.question || `שאלה ${idx + 1}`).trim(),
          topic: String(q.topic || 'תרגול יומי').trim(),
          hint: String(q.hint || 'זהה את הנתונים בשאלה ובדוק מה בחובה ומה בזכות.').trim(),
          coreConcept: String(q.coreConcept || 'יישום החומר הנלמד שלב אחר שלב').trim(),
          isCompleted: false,
          chatHistory: []
        }));

        const rules = Array.isArray(parsed.introAndRules) && parsed.introAndRules.length > 0
          ? parsed.introAndRules.map(r => String(r).trim()).filter(Boolean)
          : this.parseHomeworkFallback({ rawText, fileName }).introAndRules;

        return {
          title: String(parsed.title || `יחידת תרגול יומית (${new Date().toLocaleDateString('he-IL')})`).trim(),
          introAndRules: rules,
          questions: normalizedQuestions,
          provider: 'ai',
          isFallback: false
        };
      }
    } catch (err) {
      console.warn('[createDailyStudyCardFromMaterial] Falling back to local parser:', err);
    }

    return this.parseHomeworkFallback({ rawText, fileName });
  },

  /**
   * הערכת שלב וליווי סוקרטי עבור שאלה מתוך כרטיס לימוד יומי (Step 3 of Milestone 3)
   * @param {object} params
   * @param {string} [params.cardTitle]
   * @param {Array<string>} [params.rulesOfThumb]
   * @param {object} params.questionObj
   * @param {string} [params.userMessage]
   * @param {Array} [params.chatHistory]
   * @param {'hint'|'simplify'|'how_to_start'|'answer'} [params.actionType]
   * @returns {Promise<{reply: string, isQuestionSolved: boolean, provider: string, isFallback: boolean}>}
   */
  async evaluateSocraticHomeworkStep({
    cardTitle = '',
    rulesOfThumb = [],
    questionObj = {},
    userMessage = '',
    chatHistory = [],
    actionType = 'answer'
  } = {}) {
    const qText = String(questionObj?.questionText || questionObj?.question || '').trim();
    const qHint = String(questionObj?.hint || 'זהה קודם את הנתונים בשאלה ובדוק אילו חשבונות בחובה ואילו בזכות.').trim();
    const qConcept = String(questionObj?.coreConcept || 'יישום שלבי החישוב ואיזון חובה = זכות').trim();
    const cleanUserMsg = String(userMessage || '').trim();

    const buildFallbackResult = () => {
      if (actionType === 'hint') {
        return {
          reply: `💡 **רמז מכוון:** ${qHint}\nנסה לכתוב מה החלק הראשון שאתה מזהה בשאלה!`,
          isQuestionSolved: false,
          provider: 'fallback',
          isFallback: true
        };
      }
      if (actionType === 'simplify') {
        return {
          reply: `📖 **הסבר פשוט בגובה העיניים:** בשאלה הזו אנחנו בודקים את הנושא **"${questionObj?.topic || 'תרגול יומי'}"** (${qConcept}).\nקודם מסתכלים על המספרים הנתונים בשאלה, ואז שואלים איזו פעולה עסקית קרתה כאן.`,
          isQuestionSolved: false,
          provider: 'fallback',
          isFallback: true
        };
      }
      if (actionType === 'how_to_start') {
        return {
          reply: `🧮 **איך מתחילים לפתור ב-2 צעדים:**\n1. רשום את הסכום או החשבונות שמופיעים בשאלה.\n2. בדוק לפי כללי האצבע שלנו מי נמצא בצד **חובה** ומי בצד **זכות**. כתוב לי את הניסיון שלך!`,
          isQuestionSolved: false,
          provider: 'fallback',
          isFallback: true
        };
      }

      // actionType === 'answer'
      const hasMeaningfulAnswer = cleanUserMsg.length >= 4 && !/^\?+$/.test(cleanUserMsg);
      if (hasMeaningfulAnswer) {
        return {
          reply: `כל הכבוד! 🌟 כתבת: "${cleanUserMsg}". הפתרון שלך מתייחס בדיוק לעיקרון המרכזי (${qConcept}). עבודה מצוינת — אפשר להמשיך לשאלה הבאה בדף!`,
          isQuestionSolved: true,
          provider: 'fallback',
          isFallback: true
        };
      }
      return {
        reply: `תודה על הניסיון! כתבת "${cleanUserMsg}". כדי להשלים את הפתרון, נסה לפרט עוד קצת (למשל את הסכום או אילו חשבונות בחובה ובזכות). ${qHint}`,
        isQuestionSolved: false,
        provider: 'fallback',
        isFallback: true
      };
    };

    const historyLines = Array.isArray(chatHistory)
      ? chatHistory.slice(-6).map(m => `${m.role === 'user' ? 'Learner' : 'Coach'}: ${m.text}`).join('\n')
      : '';

    const rulesText = Array.isArray(rulesOfThumb) && rulesOfThumb.length > 0
      ? rulesOfThumb.join(' | ')
      : '';

    const prompt = `You are a warm, patient, empowering Socratic learning mentor for adaptive accounting and practical skills.
Daily unit: "${cardTitle}"
Unit rules of thumb: ${rulesText}
Current worksheet question: "${qText}"
Pedagogical hint: "${qHint}" | Core concept: "${qConcept}"
${historyLines ? `Chat history for this question:\n${historyLines}\n` : ''}
Requested actionType: "${actionType}"
Learner message/answer: "${cleanUserMsg}"

ACCOUNTING ANCHORS: Keep exact Israeli bookkeeping terms accurate: Debit (חובה), Credit (זכות), Journal Entry (פקודת יומן), VAT (מע"מ).
LANGUAGE RULE: "reply" MUST be in 100% natural, grammatically correct Israeli Hebrew, addressing the learner in second person with ZERO hardcoded personal names.

MANDATORY RULES:
- If actionType is "hint", "simplify", or "how_to_start": give a short, clear, encouraging reply (2-3 sentences) that moves the learner forward without revealing the full final answer, and set "isQuestionSolved": false.
- If actionType is "answer": evaluate whether the learner solved the question correctly:
  * Partial or incorrect ("isQuestionSolved": false): praise the effort, quote words from the learner's reply, gently explain what is missing or needs fixing, and ask one short guiding question.
  * Correct ("isQuestionSolved": true): congratulate warmly, summarize in 1-2 sentences why the answer is accurate, and confirm they can move to the next question.

Return ONLY valid JSON (no markdown, no extra text):
{
  "reply": "Warm, guiding reply in Israeli Hebrew",
  "isQuestionSolved": false
}`;

    try {
      const raw = await callMultiTierAI(prompt, { maxTokens: 650 });
      const parsed = raw ? this.cleanAndParseJSON(raw) : null;
      if (parsed && typeof parsed.reply === 'string' && parsed.reply.trim()) {
        const solved = actionType === 'answer' ? Boolean(parsed.isQuestionSolved) : false;
        return {
          reply: parsed.reply.trim(),
          isQuestionSolved: solved,
          provider: 'ai',
          isFallback: false
        };
      }
    } catch (err) {
      console.warn('[evaluateSocraticHomeworkStep] Falling back to deterministic mentor:', err);
    }

    return buildFallbackResult();
  },

  /**
   * יצירה אוטומטית של מבחן מסכם מעשי מתוך יחידת שיעורי בית יומית שהושלמה (Step 4 of Milestone 3)
   * @param {object} dailyCard
   * @returns {Promise<object>}
   */
  async generateHomeworkSummaryExamFromCard(dailyCard = {}) {
    const cardTitle = String(dailyCard?.title || 'תרגול שיעורי בית יומי').trim();
    const dateLabel = dailyCard?.dateLabel || new Date().toLocaleDateString('he-IL');
    const sourceQuestions = Array.isArray(dailyCard?.questions) ? dailyCard.questions : [];
    const rules = Array.isArray(dailyCard?.introAndRules) ? dailyCard.introAndRules : [];

    const buildFallbackHomeworkQuestions = () => {
      if (sourceQuestions.length === 0) {
        return this.getFallbackAccountingExamQuestions().slice(0, 4);
      }
      const ptsPerQ = Math.round(100 / Math.max(sourceQuestions.length, 3));
      const generated = sourceQuestions.map((sq, idx) => {
        const topic = sq.topic || 'תרגול משיעורי הבית';
        const concept = sq.coreConcept || 'יישום חובה וזכות וחישוב חשבונאי';
        if (idx % 3 === 0) {
          return {
            id: `hw_ex_q_${idx + 1}`,
            type: 'multiple_choice',
            topic,
            points: ptsPerQ,
            question: `בהתבסס על "${sq.questionText.slice(0, 110)}" — מהו העיקרון המרכזי הנכון לפתרון שאלה מסוג זה?`,
            options: [
              concept,
              'רישום כל הסכומים בצד זכות בלבד ללא איזון',
              'התעלמות ממע"מ ומסמכי המקור של העסקה',
              'רישום העסקה רק בסוף השנה ללא פקודת יומן'
            ],
            correctIndex: 0,
            correctOptionIndex: 0,
            explanation: `העיקרון המדויק שלמדנו בדף העבודה: ${concept}.`
          };
        }
        if (idx % 3 === 1) {
          return {
            id: `hw_ex_q_${idx + 1}`,
            type: 'calculation',
            topic,
            points: ptsPerQ,
            question: `שאלת תרגול עם נתונים חדשים (${topic}): עסק ביצע עסקה בסך 2,500 ₪ לפני מע"מ (18%). מהו סכום המע"מ בשקלים עבור עסקה זו?`,
            expectedAnswer: 450,
            correctAnswer: '450 ₪',
            explanation: 'חישוב מע"מ 18% על 2,500 ₪: 2,500 כפול 0.18 = 450 ₪.'
          };
        }
        return {
          id: `hw_ex_q_${idx + 1}`,
          type: 'open_journal_or_case',
          topic,
          points: ptsPerQ,
          question: `יישום עצמאי (${topic}): בהמשך לשאלה "${sq.questionText.slice(0, 110)}", הסבר במילים שלך או רשום פקודת יומן (חובה / זכות) עבור מקרה דומה בסך 3,000 ₪.`,
          correctAnswer: concept,
          rubric: {
            coreConcept: concept,
            keywords: ['חובה', 'זכות', '3000', '3,000'],
            sampleSolution: `יישום מלא לפי הכלל: ${concept} (בסכום 3,000 ₪ בחובה ובזכות).`
          },
          explanation: `פתרון מבוסס על העיקרון: ${concept}.`
        };
      });

      while (generated.length < 3) {
        const extra = this.getFallbackAccountingExamQuestions()[generated.length];
        if (extra) generated.push({ ...extra, id: `hw_ex_q_${generated.length + 1}` });
        else break;
      }
      return generated;
    };

    const qSummary = sourceQuestions
      .map((q, i) => `${i + 1}. ${q.questionText} (Core concept: ${q.coreConcept || ''})`)
      .join('\n');

    const prompt = `You are an empowering adaptive-learning accounting examiner.
The learner just completed the daily worksheet: "${cardTitle}".
Worksheet questions solved:
${qSummary}
Unit rules of thumb:
${rules.join(' | ')}

Create a NEW practical summary exam (3 to 5 questions) testing the exact same principles with fresh numbers and wording, mixing:
1. "multiple_choice": 4 Hebrew options, "correctIndex" (0-3).
2. "calculation": numeric accounting question with exact numeric "expectedAnswer".
3. "open_journal_or_case": open case / Journal Entry (פקודת יומן) with "rubric" containing "coreConcept", "keywords", and "sampleSolution".

LANGUAGE RULE: All learner-facing output (topics, questions, options, explanations, rubrics, sampleSolution) MUST be in 100% natural, grammatically correct Israeli Hebrew, addressing the learner in second person with ZERO hardcoded personal names.
ACCOUNTING ANCHORS: Use accurate Israeli bookkeeping terminology: Debit (חובה), Credit (זכות), Journal Entry (פקודת יומן), VAT (מע"מ).

Return ONLY valid JSON (no markdown, no extra text):
{
  "questions": [
    {
      "id": "hw_ex_q_1",
      "type": "multiple_choice",
      "topic": "Topic in Hebrew",
      "points": 25,
      "question": "Question text in Hebrew",
      "options": ["Correct answer", "Distractor 1", "Distractor 2", "Distractor 3"],
      "correctIndex": 0,
      "explanation": "Short explanation in Hebrew"
    },
    {
      "id": "hw_ex_q_2",
      "type": "calculation",
      "topic": "חישוב מע\\"מ",
      "points": 25,
      "question": "Calculation question with fresh numbers in Hebrew",
      "expectedAnswer": 450,
      "explanation": "Short calculation breakdown in Hebrew"
    },
    {
      "id": "hw_ex_q_3",
      "type": "open_journal_or_case",
      "topic": "פקודת יומן",
      "points": 25,
      "question": "Open business event or Journal Entry question in Hebrew",
      "rubric": {
        "coreConcept": "Core accounting principle in Hebrew",
        "keywords": ["חובה", "זכות"],
        "sampleSolution": "Full sample solution in Hebrew"
      },
      "explanation": "Short explanation in Hebrew"
    }
  ]
}`;

    let examQuestions = null;
    try {
      const raw = await callMultiTierAI(prompt, { maxTokens: 1800 });
      const parsed = raw ? this.cleanAndParseJSON(raw) : null;
      if (parsed && Array.isArray(parsed.questions) && parsed.questions.length >= 2) {
        const defaultPts = Math.round(100 / parsed.questions.length);
        examQuestions = parsed.questions.map((q, idx) => ({
          id: q.id || `hw_ex_q_${idx + 1}`,
          type: ['multiple_choice', 'calculation', 'open_journal_or_case'].includes(q.type) ? q.type : 'multiple_choice',
          topic: q.topic || cardTitle,
          points: Number(q.points) || defaultPts,
          question: q.question || `שאלה ${idx + 1}`,
          options: Array.isArray(q.options) ? q.options : ['חובה וזכות מאוזנים', 'רק חובה', 'רק זכות', 'ללא רישום'],
          correctIndex: typeof q.correctIndex === 'number' ? q.correctIndex : 0,
          correctOptionIndex: typeof q.correctIndex === 'number' ? q.correctIndex : 0,
          expectedAnswer: q.expectedAnswer !== undefined ? q.expectedAnswer : 360,
          correctAnswer: q.correctAnswer || (Array.isArray(q.options) ? q.options[q.correctIndex || 0] : String(q.expectedAnswer || '')),
          rubric: q.rubric || {
            coreConcept: q.explanation || 'איזון חובה וזכות',
            keywords: ['חובה', 'זכות'],
            sampleSolution: q.explanation || 'חובה וזכות מאוזנים'
          },
          explanation: q.explanation || ''
        }));
      }
    } catch (e) {
      console.warn('[generateHomeworkSummaryExamFromCard] Using fallback homework exam generator:', e);
    }

    if (!examQuestions || examQuestions.length === 0) {
      examQuestions = buildFallbackHomeworkQuestions();
    }

    const examObj = {
      id: (dailyCard && dailyCard.linkedExamId) || `hw_exam_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: `מבחן מסכם: ${cardTitle}`,
      sourceCardId: dailyCard?.id || null,
      sourceCardTitle: cardTitle,
      createdAt: new Date().toISOString(),
      dateLabel,
      isNew: true,
      status: 'ready',
      bestScore: null,
      attempts: [],
      userAnswers: {},
      questions: examQuestions
    };

    if (typeof saveHomeworkSummaryExam === 'function') {
      saveHomeworkSummaryExam(examObj);
    }
    if (dailyCard && typeof dailyCard === 'object') {
      dailyCard.linkedExamId = examObj.id;
      if (typeof saveAppState === 'function') saveAppState();
    }

    return examObj;
  }
};

if (typeof window !== 'undefined') {
  window.AIService = AIService;
}
if (typeof globalThis !== 'undefined') {
  globalThis.AIService = AIService;
}



