// @ts-nocheck
/**
 * Cloudflare Worker — Adaptive Learning Gateway & Silent Notification Proxy (v6.6)
 * Secrets MUST be configured via Worker environment variables (`wrangler secret put`):
 *   - GEMINI_API_KEY
 *   - GROQ_API_KEY
 *   - OPENROUTER_API_KEY
 *   - EMAIL_WEBHOOK_URL
 *   - WEBHOOK_SECRET
 */

const ALLOWED_ORIGINS = new Set([
  'https://oshrikat.github.io',
  'http://localhost:8080',
  'http://localhost:8000',
  'http://127.0.0.1:8080'
]);

const RATE_LIMIT_MAX_REQUESTS = 60;
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_PRUNE_THRESHOLD = 500;
const ipRateBuckets = new Map();

const DEFAULT_HEBREW_SYSTEM_GUARD =
  'ענה אך ורק בעברית תקנית, ברורה ושלמה. אל תשתמש בשום מילה בערבית או בשפה זרה, ואל תקטע משפטים באמצע.';

const KEY_LEAK_REGEX = /(?:AIza[0-9A-Za-z_-]{10,}|gsk_[0-9A-Za-z_-]{10,}|ghp_[0-9A-Za-z_-]{10,}|github_pat_[0-9A-Za-z_]{10,}|sk-or-(?:v1-)?[0-9A-Za-z_-]{10,}|AIza|gsk_|ghp_|github_pat_|sk-or-)/g;

function buildCorsHeaders(origin) {
  if (!origin || !ALLOWED_ORIGINS.has(origin)) {
    return {};
  }
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function jsonResponse(body, status = 200, origin = '', extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...buildCorsHeaders(origin),
      ...extraHeaders
    }
  });
}

function stripThinkTags(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*/gi, '')
    .trim();
}

function redactSecretsString(input) {
  return String(input || '').replace(KEY_LEAK_REGEX, '[REDACTED]');
}

function redactSecretsDeep(value, depth = 0) {
  if (depth > 8 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return redactSecretsString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecretsDeep(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/(?:api[-_]?key|token|secret|password|authorization)/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSecretsDeep(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function checkRateLimit(clientIp) {
  const now = Date.now();
  if (ipRateBuckets.size > RATE_LIMIT_PRUNE_THRESHOLD) {
    for (const [ip, entry] of ipRateBuckets.entries()) {
      if (now >= entry.resetAt) {
        ipRateBuckets.delete(ip);
      }
    }
  }

  const key = String(clientIp || 'unknown');
  const existing = ipRateBuckets.get(key);
  if (!existing || now >= existing.resetAt) {
    const resetAt = now + RATE_LIMIT_WINDOW_MS;
    ipRateBuckets.set(key, { count: 1, resetAt });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= RATE_LIMIT_MAX_REQUESTS) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function normalizeImageItem(img) {
  if (!img || typeof img !== 'object') return null;
  if (img.isNativePdf || img.mimeType === 'application/pdf') return null;
  const raw = img.url || img.dataUrl || img.data;
  if (!raw) return null;
  const str = String(raw);
  const mime = img.mimeType || 'image/jpeg';
  if (str.startsWith('data:')) {
    const commaIdx = str.indexOf(',');
    return {
      dataUrl: str,
      mimeType: mime,
      base64: commaIdx >= 0 ? str.slice(commaIdx + 1) : str
    };
  }
  if (/^https?:\/\//i.test(str)) {
    return {
      dataUrl: str,
      mimeType: mime,
      base64: ''
    };
  }
  return {
    dataUrl: `data:${mime};base64,${str}`,
    mimeType: mime,
    base64: str
  };
}

function collectValidImages(options = {}) {
  const rawList = Array.isArray(options.inlineImages) && options.inlineImages.length > 0
    ? options.inlineImages
    : (Array.isArray(options.images) ? options.images : []);
  return rawList.map(normalizeImageItem).filter(Boolean);
}

async function forwardGemini({ env, model, prompt, options = {} }) {
  const apiKey = String(env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return { ok: false, status: 503, error: 'Gemini provider key is not configured on gateway' };
  }

  const activeModel = String(model || 'gemini-3.5-flash-lite').trim();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(activeModel)}:generateContent`;

  const parts = [{ text: String(prompt || '') }];
  if (options.rawPdfPart && options.rawPdfPart.data) {
    parts.push({
      inlineData: {
        mimeType: options.rawPdfPart.mimeType || 'application/pdf',
        data: String(options.rawPdfPart.data)
      }
    });
  }

  const images = collectValidImages(options);
  for (const img of images) {
    if (img.base64) {
      parts.push({
        inlineData: {
          mimeType: img.mimeType || 'image/jpeg',
          data: img.base64
        }
      });
    }
  }

  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: typeof options.temperature === 'number' ? options.temperature : 0.2,
      maxOutputTokens: Number(options.maxTokens) || 8192
    }
  };

  if (options.systemInstruction) {
    body.systemInstruction = {
      parts: [{ text: String(options.systemInstruction) }]
    };
  }
  if (options.jsonMode) {
    body.generationConfig.responseMimeType = 'application/json';
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = redactSecretsString(await res.text().catch(() => ''));
    return {
      ok: false,
      status: res.status,
      error: `Gemini upstream error (${res.status})${errText ? `: ${errText.slice(0, 300)}` : ''}`
    };
  }

  const data = await res.json().catch(() => ({}));
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const text = stripThinkTags(rawText);
  if (!text) {
    return { ok: false, status: 502, error: 'Gemini returned empty content' };
  }
  return { ok: true, text };
}

async function forwardGroq({ env, model, prompt, options = {} }) {
  const apiKey = String(env.GROQ_API_KEY || '').trim();
  if (!apiKey) {
    return { ok: false, status: 503, error: 'Groq provider key is not configured on gateway' };
  }

  const validImages = collectValidImages(options).slice(0, 3);
  const hasVision = validImages.length > 0;
  let activeModel = String(model || '').trim();
  if (!activeModel) {
    activeModel = hasVision ? 'qwen/qwen3.8-27b' : 'openai/gpt-oss-120b';
  } else if (hasVision && !/qwen3\.8|vision/i.test(activeModel)) {
    activeModel = 'qwen/qwen3.8-27b';
  }

  const promptText = String(prompt || '');
  let userContent = promptText;
  if (hasVision) {
    userContent = [{ type: 'text', text: promptText }];
    for (const img of validImages) {
      userContent.push({ type: 'image_url', image_url: { url: img.dataUrl } });
    }
  }

  const systemContent = String(options.systemInstruction || DEFAULT_HEBREW_SYSTEM_GUARD);
  const baseTokens = Number(options.maxTokens) || 1500;
  const requestedTokens = options.jsonMode ? Math.max(baseTokens, 4096) : baseTokens;
  let maxTokens = hasVision ? Math.min(requestedTokens, 4096) : requestedTokens;
  if (/gpt-oss-20b/i.test(activeModel)) {
    const estimatedPromptTokens = Math.ceil((systemContent.length + promptText.length) / 3);
    maxTokens = Math.max(512, Math.min(maxTokens, 2048, 7200 - estimatedPromptTokens));
  } else if (/gpt-oss-120b/i.test(activeModel)) {
    maxTokens = Math.min(maxTokens, 4096);
  }

  const body = {
    model: activeModel,
    messages: [
      { role: 'system', content: systemContent },
      { role: 'user', content: userContent }
    ],
    temperature: typeof options.temperature === 'number' ? options.temperature : 0.2,
    max_tokens: maxTokens
  };

  if (options.jsonMode && !/qwen3\.8|gpt-oss-20b/i.test(activeModel)) {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = redactSecretsString(await res.text().catch(() => ''));
    return {
      ok: false,
      status: res.status,
      error: `Groq upstream error (${res.status})${errText ? `: ${errText.slice(0, 300)}` : ''}`
    };
  }

  const data = await res.json().catch(() => ({}));
  const msgObj = data?.choices?.[0]?.message || {};
  const rawText = msgObj.content || msgObj.reasoning_content || msgObj.reasoning || '';
  const text = stripThinkTags(rawText);
  if (!text) {
    return { ok: false, status: 502, error: 'Groq returned empty content' };
  }
  return { ok: true, text };
}

async function forwardOpenRouter({ env, model, prompt, options = {}, origin = '' }) {
  const apiKey = String(env.OPENROUTER_API_KEY || '').trim();
  if (!apiKey) {
    return { ok: false, status: 503, error: 'OpenRouter provider key is not configured on gateway' };
  }

  const activeModel = String(model || 'openai/gpt-4o-mini').trim();
  const validImages = collectValidImages(options);
  let userContent = String(prompt || '');
  if (validImages.length > 0) {
    userContent = [{ type: 'text', text: String(prompt || '') }];
    for (const img of validImages) {
      userContent.push({ type: 'image_url', image_url: { url: img.dataUrl } });
    }
  }

  const messages = [];
  if (options.systemInstruction) {
    messages.push({ role: 'system', content: String(options.systemInstruction) });
  }
  messages.push({ role: 'user', content: userContent });

  const baseTokens = Number(options.maxTokens) || 2048;
  const maxTokens = options.jsonMode ? Math.max(baseTokens, 4096) : baseTokens;
  const body = {
    model: activeModel,
    messages,
    temperature: typeof options.temperature === 'number' ? options.temperature : 0.2,
    max_tokens: maxTokens
  };
  if (options.jsonMode && !/:free$|^openrouter\/free$/i.test(activeModel)) {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'HTTP-Referer': origin || 'https://oshrikat.github.io',
      'X-Title': 'Adaptive Learning Gateway'
    },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = redactSecretsString(await res.text().catch(() => ''));
    return {
      ok: false,
      status: res.status,
      error: `OpenRouter upstream error (${res.status})${errText ? `: ${errText.slice(0, 300)}` : ''}`
    };
  }

  const data = await res.json().catch(() => ({}));
  const msgObj = data?.choices?.[0]?.message || {};
  const rawText = msgObj.content || msgObj.reasoning_content || msgObj.reasoning || '';
  const text = stripThinkTags(rawText);
  if (!text) {
    return { ok: false, status: 502, error: 'OpenRouter returned empty content' };
  }
  return { ok: true, text };
}

async function handleAiRoute(request, env, origin) {
  let payload;
  try {
    payload = await request.json();
  } catch (_err) {
    return jsonResponse({ ok: false, status: 400, error: 'Invalid JSON request body' }, 400, origin);
  }

  const provider = String(payload?.provider || '').trim().toLowerCase();
  const model = String(payload?.model || '').trim();
  const prompt = String(payload?.prompt || '');
  const options = (payload?.options && typeof payload.options === 'object') ? payload.options : {};

  if (!prompt.trim()) {
    return jsonResponse({ ok: false, status: 400, error: 'Prompt is required' }, 400, origin);
  }

  try {
    let result;
    if (provider === 'gemini') {
      result = await forwardGemini({ env, model, prompt, options });
    } else if (provider === 'groq') {
      result = await forwardGroq({ env, model, prompt, options });
    } else if (provider === 'openrouter') {
      result = await forwardOpenRouter({ env, model, prompt, options, origin });
    } else {
      return jsonResponse(
        { ok: false, status: 400, error: `Unsupported AI provider: ${provider || 'none'}` },
        400,
        origin
      );
    }

    if (!result.ok) {
      return jsonResponse(
        { ok: false, status: result.status || 502, error: redactSecretsString(result.error || 'Upstream failure') },
        result.status || 502,
        origin
      );
    }

    return jsonResponse({ ok: true, text: result.text }, 200, origin);
  } catch (err) {
    return jsonResponse(
      { ok: false, status: 502, error: redactSecretsString(err?.message || 'Gateway proxy error') },
      502,
      origin
    );
  }
}

const ALLOWED_FEEDBACK_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp'
]);
const MAX_FEEDBACK_ATTACHMENT_BASE64_LEN = 2000000;
const MAX_FEEDBACK_FILENAME_LEN = 80;

function sanitizeFeedbackAttachment(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Invalid feedback attachment object' };
  }

  let mimeType = typeof raw.mimeType === 'string' ? raw.mimeType.trim().toLowerCase() : '';
  let rawBase64 = '';

  if (typeof raw.dataUrl === 'string' && raw.dataUrl.trim()) {
    const dataUrlMatch = raw.dataUrl.trim().match(/^data:([^;,]+);base64,([\s\S]*)$/i);
    if (!dataUrlMatch) {
      return { ok: false, error: 'Invalid attachment dataUrl format' };
    }
    if (!mimeType) {
      mimeType = String(dataUrlMatch[1] || '').trim().toLowerCase();
    }
    rawBase64 = dataUrlMatch[2];
  } else if (typeof raw.base64 === 'string') {
    rawBase64 = raw.base64;
  } else {
    return { ok: false, error: 'Attachment base64 or dataUrl is required' };
  }

  const prefixMatch = String(rawBase64).trim().match(/^data:([^;,]+);base64,([\s\S]*)$/i);
  if (prefixMatch) {
    if (!mimeType) {
      mimeType = String(prefixMatch[1] || '').trim().toLowerCase();
    }
    rawBase64 = prefixMatch[2];
  }

  if (!ALLOWED_FEEDBACK_IMAGE_MIMES.has(mimeType)) {
    return {
      ok: false,
      error: 'Unsupported attachment MIME type. Allowed: image/jpeg, image/png, image/webp'
    };
  }

  const cleanBase64 = String(rawBase64 || '').replace(/\s+/g, '');
  if (!cleanBase64) {
    return { ok: false, error: 'Attachment base64 data is empty' };
  }
  if (cleanBase64.length > MAX_FEEDBACK_ATTACHMENT_BASE64_LEN) {
    return { ok: false, error: 'Attachment exceeds maximum allowed size (2000000 base64 chars)' };
  }
  if (cleanBase64.length % 4 === 1 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanBase64)) {
    return { ok: false, error: 'Attachment contains invalid base64 characters' };
  }

  const rawName = String(raw.filename || '').trim();
  const baseName = rawName.split(/[\\/]/).pop() || '';
  const cleanedName = baseName
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/^\.+/, '')
    .slice(0, MAX_FEEDBACK_FILENAME_LEN);
  const safeFilename = cleanedName || 'feedback-screenshot.jpg';

  return {
    ok: true,
    attachment: {
      mimeType,
      base64: cleanBase64,
      filename: safeFilename
    }
  };
}

async function handleNotifyRoute(request, env, origin) {
  const webhookUrl = String(env.EMAIL_WEBHOOK_URL || '').trim();
  const webhookSecret = String(env.WEBHOOK_SECRET || '').trim();
  if (!webhookUrl || !webhookSecret) {
    return jsonResponse(
      { ok: false, status: 503, error: 'Notification webhook is not configured on gateway' },
      503,
      origin
    );
  }

  let payload;
  try {
    payload = await request.json();
  } catch (_err) {
    return jsonResponse({ ok: false, status: 400, error: 'Invalid JSON request body' }, 400, origin);
  }

  const type = String(payload?.type || '').trim().toLowerCase();
  if (type !== 'achievement' && type !== 'error' && type !== 'feedback') {
    return jsonResponse(
      { ok: false, status: 400, error: 'Notification type must be "achievement", "error", or "feedback"' },
      400,
      origin
    );
  }

  const title = redactSecretsString(String(payload?.title || '').trim()).slice(0, 200);
  if (!title) {
    return jsonResponse({ ok: false, status: 400, error: 'Notification title is required' }, 400, origin);
  }

  const sanitizedNotification = {
    type,
    title,
    details: redactSecretsDeep(payload?.details ?? ''),
    timestamp: redactSecretsString(String(payload?.timestamp || new Date().toISOString())),
    pageContext: redactSecretsDeep(payload?.pageContext ?? ''),
    secret: webhookSecret
  };

  if (type === 'feedback' && payload?.attachment !== undefined && payload?.attachment !== null) {
    const attachmentResult = sanitizeFeedbackAttachment(payload.attachment);
    if (!attachmentResult.ok) {
      return jsonResponse({ ok: false, status: 400, error: attachmentResult.error }, 400, origin);
    }
    sanitizedNotification.attachment = attachmentResult.attachment;
  }

  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sanitizedNotification)
    });

    if (!res.ok) {
      const errText = redactSecretsString(await res.text().catch(() => ''));
      return jsonResponse(
        {
          ok: false,
          status: res.status,
          error: `Webhook HTTP ${res.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`
        },
        502,
        origin
      );
    }

    const rawBody = await res.text().catch(() => '');
    try {
      const parsed = rawBody ? JSON.parse(rawBody) : { ok: true };
      if (parsed && parsed.ok === false) {
        return jsonResponse(
          { ok: false, status: 502, error: redactSecretsString(parsed.error || 'Webhook rejected request') },
          502,
          origin
        );
      }
    } catch (_parseErr) {
      // Non-JSON 2xx response from Apps Script redirect is still treated as accepted if res.ok is true
    }

    return jsonResponse({ ok: true }, 200, origin);
  } catch (err) {
    return jsonResponse(
      { ok: false, status: 502, error: redactSecretsString(err?.message || 'Failed to deliver notification') },
      502,
      origin
    );
  }
}

export default {
  async fetch(request, env = {}) {
    const origin = request.headers.get('Origin') || '';
    const method = String(request.method || 'GET').toUpperCase();
    const url = new URL(request.url);

    // Handle CORS preflight strictly against allowlist
    if (method === 'OPTIONS') {
      if (!origin || !ALLOWED_ORIGINS.has(origin)) {
        return jsonResponse({ ok: false, status: 403, error: 'Origin not allowed' }, 403);
      }
      return new Response(null, {
        status: 204,
        headers: buildCorsHeaders(origin)
      });
    }

    // Reject disallowed Origin on any request; require allowed Origin on POST routes
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      return jsonResponse({ ok: false, status: 403, error: 'Origin not allowed' }, 403);
    }
    if (method !== 'GET' && !origin) {
      return jsonResponse({ ok: false, status: 403, error: 'Origin header required' }, 403);
    }

    // In-isolate IP rate limiting (60 req / min)
    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
    const rateCheck = checkRateLimit(clientIp);
    if (!rateCheck.allowed) {
      return jsonResponse(
        { ok: false, status: 429, error: 'Rate limit exceeded (max 60 requests per minute)' },
        429,
        origin,
        { 'Retry-After': String(rateCheck.retryAfterSec) }
      );
    }

    if (method === 'GET' && url.pathname === '/health') {
      return jsonResponse(
        {
          ok: true,
          service: 'adaptive-learning-gateway',
          version: '6.6',
          providers: {
            gemini: Boolean(env.GEMINI_API_KEY),
            groq: Boolean(env.GROQ_API_KEY),
            openrouter: Boolean(env.OPENROUTER_API_KEY),
            mail: Boolean(env.EMAIL_WEBHOOK_URL)
          }
        },
        200,
        origin
      );
    }

    if (method === 'POST' && url.pathname === '/api/ai') {
      return await handleAiRoute(request, env, origin);
    }

    if (method === 'POST' && url.pathname === '/api/notify') {
      return await handleNotifyRoute(request, env, origin);
    }

    return jsonResponse({ ok: false, status: 404, error: 'Route not found' }, 404, origin);
  }
};
