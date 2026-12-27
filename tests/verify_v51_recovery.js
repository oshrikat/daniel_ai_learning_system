/**
 * tests/verify_v51_recovery.js
 * Comprehensive End-to-End Verification Suite for v5.1 Full Recovery (Gates 1–8)
 *
 * Run with:
 *   node tests/verify_v51_recovery.js
 * Updated: 2026-12-27 19:57
 */

'use strict';

const assert = require('assert');
const { execFileSync } = require('child_process');
const { webcrypto } = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function createAppSandbox() {
  const storageMap = new Map();
  let throwQuotaOnSet = false;

  const localStorageMock = {
    getItem(key) {
      return storageMap.has(String(key)) ? storageMap.get(String(key)) : null;
    },
    setItem(key, val) {
      if (throwQuotaOnSet) {
        const err = new Error('QuotaExceededError: Simulated storage limit reached');
        err.name = 'QuotaExceededError';
        throw err;
      }
      storageMap.set(String(key), String(val));
    },
    removeItem(key) {
      storageMap.delete(String(key));
    },
    clear() {
      storageMap.clear();
    },
    _setThrowQuota(flag) {
      throwQuotaOnSet = Boolean(flag);
    }
  };

  const elementsById = new Map();

  function makeClassList() {
    const classes = new Set();
    return {
      add(...names) {
        names.forEach((n) => n && classes.add(n));
      },
      remove(...names) {
        names.forEach((n) => classes.delete(n));
      },
      contains(name) {
        return classes.has(name);
      },
      toggle(name, force) {
        const shouldAdd = typeof force === 'boolean' ? force : !classes.has(name);
        if (shouldAdd) classes.add(name);
        else classes.delete(name);
        return shouldAdd;
      }
    };
  }

  function createMockElement(tagName = 'div', id = '') {
    const attrs = new Map();
    const children = [];
    const listeners = new Map();
    const el = {
      tagName: String(tagName).toUpperCase(),
      id: id || '',
      className: '',
      value: '',
      textContent: '',
      _innerHTML: '',
      style: { display: '' },
      dataset: {},
      children,
      parentElement: null,
      classList: makeClassList(),
      setAttribute(k, v) {
        attrs.set(String(k), String(v));
        if (k === 'id' && v) {
          el.id = String(v);
          elementsById.set(el.id, el);
        }
      },
      getAttribute(k) {
        return attrs.has(String(k)) ? attrs.get(String(k)) : null;
      },
      appendChild(child) {
        if (child) {
          child.parentElement = el;
          children.push(child);
          if (child.id) elementsById.set(child.id, child);
        }
        return child;
      },
      insertBefore(newChild, refChild) {
        if (!newChild) return newChild;
        newChild.parentElement = el;
        if (!refChild) {
          children.push(newChild);
        } else {
          const idx = children.indexOf(refChild);
          if (idx >= 0) children.splice(idx, 0, newChild);
          else children.push(newChild);
        }
        if (newChild.id) elementsById.set(newChild.id, newChild);
        return newChild;
      },
      get firstChild() {
        return children[0] || null;
      },
      remove() {
        if (el.id) elementsById.delete(el.id);
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        if (!listeners.has(type)) return;
        listeners.set(
          type,
          listeners.get(type).filter((h) => h !== fn)
        );
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      closest() {
        return null;
      },
      focus() {},
      scrollIntoView() {}
    };

    Object.defineProperty(el, 'innerHTML', {
      get() {
        return el._innerHTML;
      },
      set(html) {
        el._innerHTML = String(html || '');
        const idMatches = el._innerHTML.matchAll(/\bid="([^"]+)"/g);
        for (const match of idMatches) {
          const nestedId = match[1];
          if (!elementsById.has(nestedId)) {
            elementsById.set(nestedId, createMockElement('div', nestedId));
          }
        }
      }
    });

    if (id) elementsById.set(id, el);
    return el;
  }

  const bodyEl = createMockElement('body', 'app-body');
  const documentMock = {
    body: bodyEl,
    readyState: 'loading',
    createElement(tag) {
      return createMockElement(tag);
    },
    getElementById(id) {
      return elementsById.get(String(id)) || null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener() {},
    removeEventListener() {}
  };

  const fetchLog = [];
  let customFetchHandler = null;

  async function fetchBridge(url, options = {}) {
    fetchLog.push({ url: String(url), options });
    if (typeof customFetchHandler === 'function') {
      return customFetchHandler(String(url), options);
    }
    return {
      ok: false,
      status: 503,
      async text() {
        return 'Mock 503';
      },
      async json() {
        return { error: 'Mock 503' };
      }
    };
  }

  const locationObj = {
    hostname: 'localhost',
    protocol: 'http:',
    href: 'http://localhost:8080/',
    pathname: '/'
  };

  const navigatorObj = { onLine: true };
  const windowListeners = new Map();
  const toastLog = [];

  const sandbox = {
    console: {
      log: () => {},
      info: () => {},
      warn: () => {},
      error: () => {}
    },
    performance: { now: () => Date.now() },
    crypto: globalThis.crypto || webcrypto,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    AbortController,
    DOMException: typeof DOMException !== 'undefined' ? DOMException : undefined,
    Promise,
    JSON,
    Math,
    Date,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Map,
    Set,
    Error,
    TypeError,
    encodeURIComponent,
    decodeURIComponent,
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    btoa: (bin) => Buffer.from(bin, 'binary').toString('base64'),
    localStorage: localStorageMock,
    document: documentMock,
    location: locationObj,
    navigator: navigatorObj,
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      if (!windowListeners.has(type)) return;
      windowListeners.set(type, windowListeners.get(type).filter((h) => h !== fn));
    },
    fetch: fetchBridge,
    showToast: (msg, type) => {
      toastLog.push({ msg: String(msg || ''), type: type || 'info' });
    },
    SoundService: { playSuccess: () => {}, playSuccessSound: () => {}, playError: () => {}, speakText: () => {} },
    CURRICULUM_GENERAL: [],
    CURRICULUM_ACCOUNTING: []
  };

  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  const moduleLoadOrder = [
    'src/db/IDatabaseRepo.js',
    'src/db/local/LocalRepo.js',
    'src/db/github/GithubRepo.js',
    'src/db/firebase/FirebaseRepo.js',
    'src/db/custom/CustomRestRepo.js',
    'src/db/DatabaseManager.js',
    'src/state/store.js',
    'src/core/keyVault.js',
    'src/core/opsClient.js',
    'src/services/ai/geminiService.js',
    'src/services/ai/groqService.js',
    'src/services/ai/openRouterService.js',
    'src/services/ai/aiOrchestrator.js',
    'src/components/journalGridBlock.js',
    'src/components/blockEngine.js',
    'src/components/feedbackHub.js',
    'src/controllers/studyHelpController.js',
    'src/components/globalAiBubble.js'
  ];

  for (const rel of moduleLoadOrder) {
    const code = readRepoFile(rel);
    vm.runInContext(code, sandbox, { filename: rel });
  }

  vm.runInContext(
    `
    globalThis.__exports = {
      STORAGE_KEY,
      appState,
      saveAppState,
      performSmartMergeAndMigration,
      syncEnvKeysFromServer,
      syncCloudDatabaseOnStartup,
      deleteUnitFromAnyTrack,
      StudySnapshotsIDB,
      isLocalPythonServerHost,
      DatabaseManager,
      LocalRepo,
      KeyVault,
      OpsClient,
      isValidGeminiModelId,
      getConfiguredCloudGatewayUrl,
      callCloudGatewayAI,
      callGeminiAPI,
      callGrokAPI,
      callOpenRouterAPI,
      callMultiTierAI,
      callGroqPreferredAI,
      sanitizeHebrewPedagogicalOutput,
      AIService,
      StudyGenerationCancelManager,
      consolidateAndCapQuestionOutlines,
      generateConceptBeatContent,
      generateHomeworkBeatContent,
      prewarmNextPendingBeat,
      cleanLearnerVisibleTitle,
      cleanLearnerVisibleSummary,
      GlobalAiAssistant,
      renderJournalGridBlock,
      resolveJournalEventText,
      buildCompactJournalFallback,
      buildAnalogousThinkingHint,
      evaluateJournalLocally,
      renderSpreadsheetBlock,
      normalizeSpreadsheetMcq,
      buildFallbackSummaryExamUnit,
      sanitizeSummaryExamSpreadsheetBlock,
      FeedbackHub
    };
    `,
    sandbox
  );

  return {
    sandbox,
    exports: sandbox.__exports,
    localStorageMock,
    documentMock,
    locationObj,
    navigatorObj,
    toastLog,
    clearToastLog() {
      toastLog.length = 0;
    },
    dispatchWindowEvent(type) {
      for (const fn of windowListeners.get(type) || []) {
        fn({ type });
      }
    },
    fetchLog,
    setFetchHandler(fn) {
      customFetchHandler = fn;
    },
    clearFetchLog() {
      fetchLog.length = 0;
    }
  };
}

async function runVerificationSuite() {
  const results = [];
  const env = createAppSandbox();
  const X = env.exports;

  // =========================================================================
  // [Gate 1 - Secret Stripping, Header Auth, .env Key Sync & Static Host Guard]
  // =========================================================================
  {
    const sampleStateWithKeys = {
      activeTrackId: 'study_help',
      apiConfig: {
        geminiKey: 'MOCK_GEMINI_KEY_111',
        groqKey: 'gsk_mock222',
        openrouterKey: 'MOCK_OR_KEY_333'
      },
      dbConfig: {
        activeProvider: 'github',
        githubToken: 'MOCK_GITHUB_TOKEN_444',
        githubGistId: 'gist_secret_555',
        firebaseSecret: 'fb_SECRET_666',
        customApiKey: 'custom_SECRET_777'
      },
      geminiKey: 'MOCK_TOPLEVEL_LEAK',
      studyHelpUnits: [
        {
          id: 'unit_acc_01',
          title: 'מבוא לחשבונאות פיננסית',
          completed: false,
          inlineImages: [{ mimeType: 'image/jpeg', data: 'HEAVY_BASE64_IMAGE' }],
          sourceContext: {
            fullExtractedText: 'תוכן שיעור מלא',
            pageSnapshots: [{ pageNumber: 1, data: 'HEAVY_SNAPSHOT' }]
          }
        }
      ],
      trackProgress: {
        general: [],
        accounting: ['acc_1'],
        study_help: []
      }
    };

    const sanitized = X.DatabaseManager.sanitizeStateForCloudStorage(sampleStateWithKeys);
    const serializedSanitized = JSON.stringify(sanitized);
    assert.strictEqual('apiConfig' in sanitized, false, 'apiConfig must be stripped from cloud payload');
    assert.strictEqual('dbConfig' in sanitized, false, 'dbConfig must be stripped from cloud payload');
    assert.strictEqual('geminiKey' in sanitized, false, 'top-level key fields must be stripped');
    assert.ok(!serializedSanitized.includes('MOCK_GEMINI_KEY'), 'No Gemini secret in cloud JSON');
    assert.ok(!serializedSanitized.includes('gsk_mock222'), 'No Groq secret in cloud JSON');
    assert.ok(!serializedSanitized.includes('MOCK_GITHUB_TOKEN'), 'No GitHub token in cloud JSON');
    assert.strictEqual(sanitized.studyHelpUnits.length, 1, 'studyHelpUnits preserved');
    assert.deepStrictEqual(sanitized.trackProgress, sampleStateWithKeys.trackProgress, 'trackProgress preserved');

    // Verify LocalRepo.sanitizeStateForLocalDisk & server/server.py sanitize_state_for_disk
    const localDiskSanitized = X.LocalRepo.sanitizeStateForLocalDisk(sampleStateWithKeys);
    assert.strictEqual('apiConfig' in localDiskSanitized, false, 'LocalRepo must strip apiConfig before POST /api/state');
    assert.strictEqual('dbConfig' in localDiskSanitized, false, 'LocalRepo must strip dbConfig before POST /api/state');

    const pySanitizeCheck = execFileSync(
      'python',
      [
        '-c',
        'import sys, json; sys.path.insert(0, "server"); import server; out = server.sanitize_state_for_disk({"apiConfig":{"geminiKey":"SECRET"},"dbConfig":{"githubToken":"SECRET"},"studyHelpUnits":[{"id":"u1","pageSnapshots":["BIG"]}]}); print(json.dumps(out))'
      ],
      { cwd: ROOT, encoding: 'utf8' }
    ).trim();
    const pyParsed = JSON.parse(pySanitizeCheck);
    assert.strictEqual('apiConfig' in pyParsed, false, 'server.py sanitize_state_for_disk must strip apiConfig');
    assert.strictEqual('dbConfig' in pyParsed, false, 'server.py sanitize_state_for_disk must strip dbConfig');
    assert.deepStrictEqual(pyParsed.studyHelpUnits[0].pageSnapshots, [], 'server.py must strip pageSnapshots');

    // Verify flushCloudSync passes sanitized state to cloud repo
    await X.DatabaseManager.init();
    let pushedCloudPayload = null;
    const origGithubRepo = X.DatabaseManager.providers.github;
    X.DatabaseManager.activeProviderType = 'github';
    X.DatabaseManager.providers.github = {
      async init() {},
      async saveFullState(payload) {
        pushedCloudPayload = payload;
        return { ok: true, provider: 'github', updatedAt: new Date().toISOString() };
      }
    };
    await X.DatabaseManager.flushCloudSync(sampleStateWithKeys);
    assert.ok(pushedCloudPayload, 'flushCloudSync should invoke cloud repo saveFullState');
    assert.strictEqual('apiConfig' in pushedCloudPayload, false);
    assert.strictEqual('dbConfig' in pushedCloudPayload, false);

    // Verify syncCloudDatabaseOnStartup NEVER allows stale cloud apiConfig to overwrite local keys
    X.appState.apiConfig.geminiKey = 'MOCK_FRESH_LOCAL_ENV_KEY';
    env.localStorageMock.setItem('gemini_api_key', 'MOCK_FRESH_LOCAL_ENV_KEY');
    X.appState.dbConfig.activeProvider = 'github';
    X.appState.dbConfig.githubToken = 'MOCK_LOCAL_VALID_TOKEN';
    X.DatabaseManager.providers.github = {
      config: { gistId: 'gist_123' },
      async init() {},
      async loadFullState() {
        return {
          source: 'github',
          updatedAt: '2099-01-01T00:00:00.000Z',
          state: {
            _updatedAt: '2099-01-01T00:00:00.000Z',
            apiConfig: { geminiKey: 'MOCK_STALE_REVOKED_CLOUD_KEY' },
            studyHelpUnits: [{ id: 'cloud_u1', title: 'יחידה מהענן' }]
          }
        };
      }
    };
    await X.syncCloudDatabaseOnStartup({ forcePull: true, targetProvider: 'github' });
    assert.strictEqual(
      X.appState.apiConfig.geminiKey,
      'MOCK_FRESH_LOCAL_ENV_KEY',
      'Cloud sync must NEVER overwrite local .env / apiConfig keys'
    );
    X.DatabaseManager.activeProviderType = 'local';
    X.DatabaseManager.providers.github = origGithubRepo;
    X.appState.dbConfig.activeProvider = 'local';

    // Header auth & zero ?key= check
    const geminiSrc = readRepoFile('src/services/ai/geminiService.js');
    const orchestratorSrc = readRepoFile('src/services/ai/aiOrchestrator.js');
    const discoverPySrc = readRepoFile('scripts/discover_models.py');
    assert.strictEqual(geminiSrc.includes('?key='), false, 'Zero ?key= in geminiService.js');
    assert.strictEqual(orchestratorSrc.includes('?key='), false, 'Zero ?key= in aiOrchestrator.js');
    assert.strictEqual(discoverPySrc.includes('?key='), false, 'Zero ?key= in discover_models.py');
    assert.strictEqual(geminiSrc.includes('x-goog-api-key'), true);

    let capturedGeminiReq = null;
    env.setFetchHandler(async (url, options) => {
      capturedGeminiReq = { url, options };
      return {
        ok: true,
        status: 200,
        async json() {
          return { candidates: [{ content: { parts: [{ text: 'תשובה תקינה' }] } }] };
        }
      };
    });
    await X.callGeminiAPI('gemini-3.5-flash-lite', 'MOCK_HEADER_ONLY_KEY', 'בדיקה');
    assert.strictEqual(capturedGeminiReq.url.includes('?key='), false);
    assert.strictEqual(capturedGeminiReq.options.headers['x-goog-api-key'], 'MOCK_HEADER_ONLY_KEY');

    // Static Host Guard verification (*.github.io)
    assert.strictEqual(X.isLocalPythonServerHost('learner-portal.github.io'), false);
    assert.strictEqual(X.isLocalPythonServerHost('localhost'), true);
    assert.strictEqual(X.isLocalPythonServerHost('127.0.0.1'), true);

    env.locationObj.hostname = 'learner-portal.github.io';
    env.locationObj.protocol = 'https:';
    env.clearFetchLog();
    await X.syncEnvKeysFromServer();
    const localRepoInstance = new X.LocalRepo();
    await localRepoInstance.saveFullState({ activeTrackId: 'general', studyHelpUnits: [] });
    await localRepoInstance.loadFullState();
    const apiCallsOnStaticHost = env.fetchLog.filter(
      (entry) => entry.url.includes('/api/env') || entry.url.includes('/api/state')
    );
    assert.strictEqual(apiCallsOnStaticHost.length, 0, 'Zero /api/env or /api/state calls on GitHub Pages');

    // Localhost /api/env key rotation clears stale verified_gemini_model cache
    env.locationObj.hostname = 'localhost';
    env.locationObj.protocol = 'http:';
    X.appState.apiConfig.geminiKey = 'MOCK_OLD_KEY';
    env.localStorageMock.setItem('gemini_api_key', 'MOCK_OLD_KEY');
    env.localStorageMock.setItem('verified_gemini_model', 'stale-cached-model');
    X.appState.apiConfig.verifiedGeminiModel = 'stale-cached-model';

    env.setFetchHandler(async (url) => {
      if (url.includes('/api/env')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { groqKey: 'gsk_env1', geminiKey: 'MOCK_NEW_ENV', openrouterKey: 'MOCK_OR_ENV' };
          }
        };
      }
      return { ok: false, status: 404, async json() { return {}; } };
    });
    await X.syncEnvKeysFromServer();
    assert.strictEqual(X.appState.apiConfig.geminiKey, 'MOCK_NEW_ENV');
    assert.strictEqual(
      env.localStorageMock.getItem('verified_gemini_model'),
      null,
      'Changing Gemini key via /api/env must clear stale verified_gemini_model cache'
    );

    results.push('[Gate 1 - Secret Stripping, Header Auth, .env Sync & Static Host Guard] PASSED');
  }

  // =========================================================================
  // [Gate 2 - Live Model Discovery, Smart Cost-Efficient Routing & Hebrew JSON Repair]
  // =========================================================================
  {
    // Verify client-side testGroq / testOpenRouter / testGemini dynamic discovery
    env.setFetchHandler(async (url, options) => {
      if (url === 'https://api.groq.com/openai/v1/models') {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              data: [
                { id: 'openai/gpt-oss-120b', input_modalities: ['text'], output_modalities: ['text'] },
                { id: 'openai/gpt-oss-20b', input_modalities: ['text'], output_modalities: ['text'] },
                { id: 'qwen/qwen3.8-27b', input_modalities: ['text', 'image'], output_modalities: ['text'] },
                { id: 'llama-3.3-70b-versatile', input_modalities: ['text'], output_modalities: ['text'] },
                { id: 'meta-llama/llama-4-scout-17b-16e-instruct', input_modalities: ['text', 'image'], output_modalities: ['text'] },
                { id: 'qwen/qwen3-32b', input_modalities: ['text'], output_modalities: ['text'] },
                { id: 'canopylabs/orpheus-arabic-saudi', input_modalities: ['text'], output_modalities: ['speech'] }
              ]
            };
          }
        };
      }
      if (url === 'https://api.groq.com/openai/v1/chat/completions') {
        const b = JSON.parse(options.body);
        assert.strictEqual(typeof b.temperature, 'number', 'Groq calls must always include explicit numeric temperature');
        return { ok: true, status: 200, async json() { return { choices: [{ message: { content: 'פעיל' } }] }; } };
      }
      throw new Error('Unexpected URL in testGroq: ' + url);
    });
    const groqTestRes = await X.AIService.testGroq('gsk_probe1');
    assert.strictEqual(groqTestRes.success, true);
    assert.ok(X.appState.apiConfig.verifiedGroqModels.includes('openai/gpt-oss-120b'));
    assert.ok(!X.appState.apiConfig.verifiedGroqModels.includes('llama-3.3-70b-versatile'), 'Retired llama-3.3-70b-versatile must be excluded');
    assert.ok(!X.appState.apiConfig.verifiedGroqModels.includes('qwen/qwen3-32b'), 'Retired qwen/qwen3-32b must be excluded');
    assert.ok(!X.appState.apiConfig.verifiedGroqModels.includes('canopylabs/orpheus-arabic-saudi'));
    assert.ok(X.appState.apiConfig.verifiedGroqVisionModels.includes('qwen/qwen3.8-27b'));
    assert.ok(!X.appState.apiConfig.verifiedGroqVisionModels.includes('meta-llama/llama-4-scout-17b-16e-instruct'), 'Retired llama-4-scout must be excluded');

    // Hebrew JSON repair (מע"מ, עו"ש, בע"מ, ש"ח, דו"ח, literal newlines, trailing commas)
    const brokenHebrewJson = `\`\`\`json
{
  "title": "עסקאות מע"מ והתאמות עו"ש בחברה בע"מ",
  "summary": "ניתוח דו"ח רווח והפסד בסך 1,500 ש"ח
כולל שורה חדשה באמצע מחרוזת.",
  "items": ["חשבונית מע"מ", "דף עו"ש",],
}
\`\`\``;
    const directRepaired = X.AIService.repairHebrewJsonString('{"term":"מע"מ"}');
    assert.ok(directRepaired.includes('מע״מ'), 'repairHebrewJsonString must convert internal Hebrew quotes to ״');

    const parsedJson = X.AIService.cleanAndParseJSON(brokenHebrewJson);
    assert.ok(parsedJson && typeof parsedJson === 'object', 'cleanAndParseJSON must parse repaired Hebrew JSON');
    assert.ok(/מע["״]מ/.test(parsedJson.title) && /עו["״]ש/.test(parsedJson.title) && /בע["״]מ/.test(parsedJson.title));
    assert.ok(/דו["״]ח/.test(parsedJson.summary) && /ש["״]ח/.test(parsedJson.summary));
    assert.strictEqual(parsedJson.items.length, 2);

    // Smart Task Routing:
    // A) Text task -> Groq (0.2 temp) -> OpenRouter -> Gemini
    env.localStorageMock.clear();
    X.appState.apiConfig = {
      geminiKey: 'MOCK_TIER_GEMINI',
      groqKey: 'gsk_tier1',
      openrouterKey: 'MOCK_TIER_OR',
      verifiedGroqModels: [],
      verifiedGroqVisionModels: [],
      verifiedOpenRouterModels: [],
      verifiedGeminiModels: []
    };

    const textOrder = [];
    let groqSentTemp = null;
    env.setFetchHandler(async (url, options) => {
      const body = options && options.body ? JSON.parse(options.body) : {};
      if (url.includes('api.groq.com')) {
        groqSentTemp = body.temperature;
        if (textOrder[textOrder.length - 1] !== 'groq') textOrder.push('groq');
        return { ok: false, status: 503, async json() { return {}; }, async text() { return '503'; } };
      }
      if (url.includes('openrouter.ai')) {
        if (textOrder[textOrder.length - 1] !== 'openrouter') textOrder.push('openrouter');
        return { ok: false, status: 503, async json() { return {}; }, async text() { return '503'; } };
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        if (textOrder[textOrder.length - 1] !== 'gemini') textOrder.push('gemini');
        return {
          ok: true,
          status: 200,
          async json() {
            return { candidates: [{ content: { parts: [{ text: 'תשובת גיבוי' }] } }] };
          }
        };
      }
      throw new Error('Unexpected URL: ' + url);
    });

    const textOut = await X.callMultiTierAI('הסבר על מאזן בוחן', { inlineImages: [], preferVision: false });
    assert.strictEqual(textOut, 'תשובת גיבוי');
    assert.deepStrictEqual(textOrder, ['groq', 'openrouter', 'gemini']);
    assert.strictEqual(groqSentTemp, 0.2, 'Groq text tier must pass temperature: 0.2');

    // B) Vision task -> Gemini Vision -> Groq Vision (max_tokens <= 4096, JPEG) -> OpenRouter Vision (unblocked!) -> Fallback to Groq Text with extractedText!
    const visionStages = [];
    const pushStage = (s) => {
      if (visionStages[visionStages.length - 1] !== s) visionStages.push(s);
    };
    let groqVisionMaxTokens = null;
    let openRouterHadImageUrl = false;
    env.setFetchHandler(async (url, options) => {
      const body = options && options.body ? JSON.parse(options.body) : {};
      if (url.includes('generativelanguage.googleapis.com')) {
        pushStage('gemini_vision');
        return { ok: false, status: 429, async text() { return '429'; }, async json() { return {}; } };
      }
      if (url.includes('api.groq.com')) {
        const userMsg = (body.messages || []).find((m) => m.role === 'user');
        if (Array.isArray(userMsg?.content)) {
          pushStage('groq_vision');
          groqVisionMaxTokens = body.max_tokens;
          return { ok: false, status: 503, async text() { return '503'; }, async json() { return {}; } };
        }
        pushStage('groq_text_fallback');
        assert.ok(String(userMsg.content).includes('טקסט שחולץ מהקובץ'), 'Vision-to-text fallback must include extractedText');
        return {
          ok: true,
          status: 200,
          async json() {
            return { choices: [{ message: { content: 'פענוח מטקסט שחולץ בגיבוי' } }] };
          }
        };
      }
      if (url.includes('openrouter.ai')) {
        const userMsg = (body.messages || []).find((m) => m.role === 'user');
        if (Array.isArray(userMsg?.content)) {
          pushStage('openrouter_vision');
          openRouterHadImageUrl = userMsg.content.some((p) => p.type === 'image_url');
        }
        return { ok: false, status: 503, async text() { return '503'; }, async json() { return {}; } };
      }
      throw new Error('Unexpected URL: ' + url);
    });

    const visionFallbackReply = await X.callMultiTierAI('מפה עמוד סרוק', {
      inlineImages: [{ mimeType: 'image/jpeg', data: 'QUJDREVGRw==' }],
      preferVision: true,
      maxTokens: 8192,
      extractedText: 'עמוד 1: חובה קופה 500 ש״ח, זכות לקוחות 500 ש״ח.'
    });
    assert.strictEqual(visionFallbackReply, 'פענוח מטקסט שחולץ בגיבוי');
    assert.ok(groqVisionMaxTokens <= 4096, `Groq Vision max_tokens must be capped <= 4096, got ${groqVisionMaxTokens}`);
    assert.strictEqual(openRouterHadImageUrl, true, 'OpenRouter Vision must NOT be blocked by !hasImages');
    assert.deepStrictEqual(visionStages, ['gemini_vision', 'groq_vision', 'openrouter_vision', 'groq_text_fallback']);

    results.push('[Gate 2 - Live Model Discovery, Cost-Efficient Routing & Hebrew JSON Repair] PASSED');
  }

  // =========================================================================
  // [Gate 3 - IndexedDB 10-Page Snapshot Separation, Deduplication & Storage Status]
  // =========================================================================
  {
    env.localStorageMock.clear();
    const pageBlob = 'B'.repeat(180 * 1024); // ~180KB * 10 pages = ~1.8MB raw snapshots
    const tenPageSnapshots = Array.from({ length: 10 }, (_, idx) => ({
      pageNumber: idx + 1,
      mimeType: 'image/jpeg',
      data: pageBlob
    }));
    const activeUnitId = 'study_unit_10pages_active';
    const activeUnitObj = {
      id: activeUnitId,
      title: 'שיעור 10 עמודים פעיל',
      completed: false,
      pageSnapshots: tenPageSnapshots,
      inlineImages: tenPageSnapshots,
      sourceContext: {
        fullExtractedText: 'טקסט מחולץ מתוך 10 עמודים',
        pageSnapshots: tenPageSnapshots
      }
    };

    // Even if legacy code placed the same unit in both studyHelpUnits and dailyCards, saveAppState must deduplicate!
    X.appState.studyHelpUnits = [activeUnitObj];
    X.appState.studyHelp.dailyCards = [activeUnitObj];

    const saveOkRes = X.saveAppState();
    assert.ok(saveOkRes && saveOkRes.ok === true, 'saveAppState() must return { ok: true } when storage succeeds');

    const rawStored = env.localStorageMock.getItem('DANIEL_AI_V3_CLEAN');
    assert.ok(rawStored.length < 300000, `Serialized localStorage must be <300KB for 10-page PDF, got ${rawStored.length}`);
    assert.strictEqual(rawStored.includes(pageBlob.slice(0, 128)), false, 'Zero base64 page data in localStorage');

    const parsedLocal = JSON.parse(rawStored);
    assert.strictEqual(parsedLocal.studyHelpUnits.length, 1);
    assert.strictEqual(
      parsedLocal.studyHelp.dailyCards.length,
      0,
      'saveAppState must NOT duplicate studyHelpUnits entries inside dailyCards in localStorage'
    );

    const idbSnaps = await X.StudySnapshotsIDB.getSnapshots(activeUnitId);
    assert.strictEqual(idbSnaps.length, 10, 'All 10 page snapshots must be accessible in StudySnapshotsIDB');

    // Verify QuotaExceededError returns { ok: false } instead of false green success
    env.localStorageMock._setThrowQuota(true);
    const failedSaveRes = X.saveAppState({ skipCloudSync: true });
    env.localStorageMock._setThrowQuota(false);
    assert.strictEqual(failedSaveRes.ok, false, 'saveAppState() must return { ok: false } if localStorage throws QuotaExceededError');

    // Verify deleting the unit automatically purges its snapshots from StudySnapshotsIDB
    X.deleteUnitFromAnyTrack('study_help', activeUnitId);
    const afterDeleteSnaps = await X.StudySnapshotsIDB.getSnapshots(activeUnitId);
    assert.strictEqual(afterDeleteSnaps.length, 0, 'Deleting a unit must purge its snapshots from StudySnapshotsIDB');

    results.push('[Gate 3 - IndexedDB 10-Page Snapshot Store, Deduplication & Quota Guard] PASSED');
  }

  // =========================================================================
  // [Gate 4 - Upload & Generation Cancellation (AbortController + RunToken)]
  // =========================================================================
  {
    const shSrc = readRepoFile('src/controllers/studyHelpController.js');
    const pdfSrc = readRepoFile('src/services/pdf/pdfExtractor.js');
    assert.ok(shSrc.includes('🛑 בטל העלאה ויצירת יחידה'), 'Cancel button label must exist in loading overlay');
    assert.ok(pdfSrc.includes('throwIfUploadAborted(abortSignal)'), 'PDFExtractor must enforce abortSignal cancellation');

    const baselineUnit = { id: 'existing_safe_unit', title: 'יחידה קיימת', completed: false };
    const partialUnit = { id: 'partial_inflight_unit', title: 'יחידה בבנייה', completed: false };
    X.appState.studyHelpUnits = [partialUnit, baselineUnit];

    const session = X.StudyGenerationCancelManager.startNewSession();
    X.StudyGenerationCancelManager._partialUnitId = 'partial_inflight_unit';

    env.setFetchHandler((_url, options) => {
      return new Promise((_resolve, reject) => {
        if (options && options.signal) {
          options.signal.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }
      });
    });

    const inflightPromise = X.callMultiTierAI('בנה שלד יחידה', { abortSignal: session.signal });
    X.StudyGenerationCancelManager.cancelActiveSession();

    assert.strictEqual(session.signal.aborted, true);
    assert.strictEqual(session.isCancelled(), true);
    await assert.rejects(inflightPromise, (err) => err && err.name === 'AbortError');
    assert.strictEqual(X.appState.studyHelpUnits.length, 1);
    assert.strictEqual(X.appState.studyHelpUnits[0].id, 'existing_safe_unit');

    results.push('[Gate 4 - Meaningful Upload & Generation Cancellation] PASSED');
  }

  // =========================================================================
  // [Gate 5 - English Blueprint, 12-Question Cap, Text-Only Beats & 1-Beat Lookahead]
  // =========================================================================
  {
    // 5A: 12-Question Consolidation & Solved-Example Separation
    const rawOutlines = [
      { question_number_label: 'דוגמה פתורה 1', exact_book_text: 'דוגמה פתורה עם פתרון מלא מהספר.', is_solved_example: true, page_number: 1 },
      { question_number_label: 'שאלה 1 סעיף א\'', exact_book_text: 'חשב יתרת מזומנים ליום 31.12.', question_type: 'calculation', page_number: 2 },
      { question_number_label: 'שאלה 1 סעיף ב\'', exact_book_text: 'רשום פקודת יומן לתשלום שכירות.', question_type: 'journal_table', page_number: 2 },
      { question_number_label: 'סעיף ג\'', exact_book_text: 'הצג השפעה על משוואת המאזן.', question_type: 'open_question', page_number: 2 }
    ];
    for (let q = 2; q <= 17; q++) {
      rawOutlines.push({
        question_number_label: `שאלה ${q}`,
        exact_book_text: `נתח אירוע חשבונאי בשאלה ${q}.`,
        question_type: 'open_question',
        page_number: 3
      });
    }
    const consolidated = X.consolidateAndCapQuestionOutlines(rawOutlines, 12);
    assert.strictEqual(consolidated.length, 12, 'Questions must be capped at <= 12');
    assert.strictEqual(consolidated.some((q) => /דוגמה\s*פתורה/.test(q.question_number_label || '')), false);
    assert.ok(consolidated[0].exact_book_text.includes('31.12') && consolidated[0].exact_book_text.includes('פקודת יומן'));
    assert.ok(Array.isArray(consolidated[0].sub_steps) && consolidated[0].sub_steps.length >= 2, 'Merged parent question must include sub_steps');

    // 5B: Text-only Beat generation (inlineImages: []) & 1-Beat Lookahead (warms ONLY 1 pending beat!)
    const beatCalls = [];
    env.setFetchHandler(async (url, options) => {
      if (url.includes('/api/state') || url.includes('/api/env')) {
        return { ok: true, status: 200, async json() { return { status: 'ok' }; } };
      }
      const body = JSON.parse(options.body);
      beatCalls.push({ url, body });
      const isHw = body.messages.some((m) => String(m.content || '').includes('Homework Beat'));
      const mockPayload = isHw
        ? {
            questions: [
              {
                question_number_label: 'שאלה 1',
                page_number: 1,
                question_type: 'calculation',
                exact_book_text: 'חשב מע״מ על 1,000 ש״ח.',
                friendly_translation: 'נחשב 18% מתוך 1,000 ש״ח.',
                sub_steps: ['צעד 1: רשום סכום', 'צעד 2: הכפל ב-0.18'],
                table_schema: { has_table: false, columns: [], account_choices: [], expected_rows: [] },
                guided_options: ['180 ש״ח', '100 ש״ח'],
                correct_option_index: 0,
                step_by_step_solution: ['1,000 * 0.18 = 180'],
                final_answer: '180 ש״ח'
              }
            ]
          }
        : {
            slides: [
              {
                term_name: 'משוואת המאזן',
                page_number: 1,
                source_section_label: 'עמוד 1',
                paragraphs: ['כל נכס ממומן מהון עצמי או מהתחייבות.'],
                book_example: { title: 'דוגמה', exact_excerpt: 'ציוד ב-5,000 ש״ח', steps: ['נכס עולה', 'מזומן יורד'] },
                interactive_widget: { widget_type: 'mini_balance_check', prompt: 'בדיקה', options: ['מאוזן', 'לא'], correct_index: 0, explanation: 'מאוזן' },
                bottom_questions: {
                  mc_question: { question: 'שאלה?', options: ['א', 'ב', 'ג', 'ד'], correct_index: 0, explanation: 'נכון' },
                  open_question: { question: 'הסבר במילים שלך', expected_core_idea: 'איזון', hint: 'רמז' }
                }
              }
            ]
          };
      return { ok: true, status: 200, async json() { return { choices: [{ message: { content: JSON.stringify(mockPayload) } }] }; } };
    });

    const lookaheadUnit = {
      id: 'unit_lookahead_test',
      title: 'בדיקת פעימות',
      lesson_title: 'בדיקת פעימות',
      inlineImages: [{ mimeType: 'image/jpeg', data: 'NEVER_SEND_ON_BEATS' }],
      conceptBeats: [
        { beatIndex: 0, status: 'ready', slides: [{ term_name: 'מוכן' }], conceptOutlines: [{ term_name: 'מוכן', page_number: 1, raw_book_excerpt: 'א' }] },
        { beatIndex: 1, status: 'pending', slides: [], conceptOutlines: [{ term_name: 'פעימה 2', page_number: 2, raw_book_excerpt: 'ב' }] },
        { beatIndex: 2, status: 'pending', slides: [], conceptOutlines: [{ term_name: 'פעימה 3', page_number: 3, raw_book_excerpt: 'ג' }] }
      ],
      homeworkBeats: [
        { beatIndex: 0, status: 'pending', questions: [], questionOutlines: [{ question_number_label: 'שאלה 1', page_number: 4, question_type: 'calculation', exact_book_text: 'חשב מע״מ' }] }
      ]
    };
    X.appState.studyHelpUnits = [lookaheadUnit];

    await X.prewarmNextPendingBeat(lookaheadUnit.id);
    assert.strictEqual(
      beatCalls.length,
      1,
      `1-Beat Lookahead must generate ONLY 1 immediate next pending beat, got ${beatCalls.length} calls`
    );
    assert.strictEqual(lookaheadUnit.conceptBeats[1].status, 'ready');
    assert.strictEqual(lookaheadUnit.conceptBeats[2].status, 'pending', 'Beat 3 must remain pending until learner advances');

    await X.generateHomeworkBeatContent(lookaheadUnit, 0, null);
    assert.strictEqual(beatCalls.length, 2);
    for (const call of beatCalls) {
      assert.ok(call.url.includes('api.groq.com'), 'Stage 2 & 3 beats must route to Groq text first (0 Gemini Vision calls)');
      const uMsg = call.body.messages.find((m) => m.role === 'user');
      assert.strictEqual(typeof uMsg.content, 'string', 'Beats must pass inlineImages: []');
    }

    results.push('[Gate 5 - English Blueprint, 12-Question Cap, Text-Only Beats & 1-Beat Lookahead] PASSED');
  }

  // =========================================================================
  // [Gate 6 - High-Precision Hebrew & Accounting Ground-Truth Anchor in Chats]
  // =========================================================================
  {
    const shSrc = readRepoFile('src/controllers/studyHelpController.js');
    const bubbleSrc = readRepoFile('src/components/globalAiBubble.js');

    assert.ok(
      shSrc.includes('ACCOUNTING GROUND-TRUTH ANCHOR') &&
        shSrc.includes('DEBITED (בחובה)') &&
        shSrc.includes('CREDITED (בזכות)'),
      'studyHelpController tutor prompts must include explicit double-entry Debit/Credit ground-truth anchor'
    );
    assert.ok(
      bubbleSrc.includes('ACCOUNTING GROUND-TRUTH ANCHOR') &&
        bubbleSrc.includes('DEBITED (בחובה)') &&
        bubbleSrc.includes('CREDITED (בזכות)'),
      'GlobalAiAssistant.sendMessage must include explicit double-entry Debit/Credit ground-truth anchor'
    );

    let capturedBubbleSystem = '';
    let capturedBubbleTemp = null;
    env.setFetchHandler(async (_url, options) => {
      const body = JSON.parse(options.body);
      capturedBubbleTemp = body.temperature;
      capturedBubbleSystem = (body.messages.find((m) => m.role === 'system') || {}).content || '';
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            choices: [
              {
                message: {
                  content: '<think>internal</think>כאשר לקוח משלם לעסק במזומן, מחייבים את חשבון הקופה ומזכים את חשבון הלקוח.'
                }
              }
            ]
          };
        }
      };
    });

    X.GlobalAiAssistant.syncDelayMs = 0;
    await X.GlobalAiAssistant.open();
    await X.GlobalAiAssistant.sendMessage('לקוח שילם לנו 500 ש״ח במזומן, מה בחובה ומה בזכות?');
    assert.strictEqual(capturedBubbleTemp, 0.2, 'GlobalAiAssistant must use temperature: 0.2');
    assert.ok(capturedBubbleSystem.includes('ACCOUNTING GROUND-TRUTH ANCHOR'));
    const lastMsg = X.GlobalAiAssistant.chatHistory[X.GlobalAiAssistant.chatHistory.length - 1];
    assert.ok(lastMsg && !lastMsg.text.includes('<think>'), 'sanitizeHebrewPedagogicalOutput must strip think tags');

    results.push('[Gate 6 - High-Precision Hebrew & Accounting Ground-Truth Anchor] PASSED');
  }

  // =========================================================================
  // [Gate 7 - Generalized Identity, Clean Headers, 1fr Flow & Split-View Assistant]
  // =========================================================================
  {
    const dirsToScan = ['src', 'server', 'scripts', 'styles'];
    const filesToScan = ['index.html'];

    function collectFiles(dirRel) {
      const absDir = path.join(ROOT, dirRel);
      for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
        const relChild = path.join(dirRel, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'key' || entry.name === '__pycache__') continue;
          collectFiles(relChild);
        } else if (entry.name !== 'scaleBlock.js') {
          filesToScan.push(relChild);
        }
      }
    }
    dirsToScan.forEach(collectFiles);

    const forbiddenIdentityRe = /(דניאל|אושרי|Daniel|Oshri|בן\s*28|28-year-old)/;
    for (const rel of filesToScan) {
      const lines = readRepoFile(rel).split(/\r?\n/);
      lines.forEach((line, idx) => {
        const scrubbed = line
          .replace(/DANIEL_AI_[A-Z0-9_]+/g, '')
          .replace(/daniel_ai_[a-z0-9_]+/g, '')
          .replace(/daniel_state(\.json)?/g, '');
        assert.strictEqual(
          forbiddenIdentityRe.test(scrubbed),
          false,
          `Hardcoded personal name found in ${rel}:${idx + 1} -> ${line.trim()}`
        );
      });
    }

    // Technical backwards-compatibility keys preserved
    assert.ok(readRepoFile('src/state/store.js').includes("'DANIEL_AI_V3_CLEAN'"));
    assert.ok(readRepoFile('src/db/DatabaseManager.js').includes("'DANIEL_AI_DB_CONFIG_V1'"));

    // Clean headers & compact learner summaries (8-chunk wall-of-text shortening + PROMO_OVERVIEW_SLIDE <ul>)
    assert.strictEqual(
      X.cleanLearnerVisibleTitle('התהליך החשבונאי | מיפוי מלא של עמודים 29 עד 31'),
      'התהליך החשבונאי'
    );
    assert.ok(!X.cleanLearnerVisibleSummary('מיפוי מלא ללא שום השמטה. נלמד על חובה וזכות.').includes('מיפוי מלא'));
    const eightChunkSummary = [
      'מיפוי מלא עמודים 1-2: הכרת מאזן הפתיחה ומיון נכסים והתחייבויות בעסק קטן.',
      'הבנת כללי הרישום הכפול בחובה ובזכות עם דוגמאות של רכישת ציוד והפקדות בנק.',
      'עמוד 5-6: רישום חשבוניות מס ומע״מ עסקאות לעומת מע״מ תשומות.',
      'ניתוח כרטסת לקוחות וספקים והתאמות דפי בנק חודשיים.',
      'עריכת מאזן בוחן מתואם לבדיקת איזון יתרות.',
      'הכנת דוח רווח והפסד בסיסי לזיהוי הכנסות והוצאות תפעוליות.',
      'חישוב פחת שנתי על רכוש קבוע והשפעתו על הרווח הנקי.',
      'תרגול שאלות חזרה מסכמות מתוך פרק התרגול המרכזי.'
    ].join(' • ');
    const compactedSummary = X.cleanLearnerVisibleSummary(eightChunkSummary, { maxChars: 170 });
    assert.ok(compactedSummary.length > 0 && compactedSummary.length <= 170, `Compacted summary must be <= 170 chars, got ${compactedSummary.length}`);
    assert.ok(!compactedSummary.includes('מיפוי מלא'), 'Internal mapping phrases must be stripped');
    assert.ok(!compactedSummary.includes('תרגול שאלות חזרה'), 'Late chunks beyond first 2 sentences must be trimmed');
    assert.ok(
      readRepoFile('src/controllers/studyHelpController.js').includes('<ul class="study-promo-summary-list"'),
      'PROMO_OVERVIEW_SLIDE must render a clean <ul> summary list'
    );

    // Single-column 1fr & docked non-blurring split-view CSS
    const cssSrc = readRepoFile('styles/tutor-chat.css');
    const conceptCols = cssSrc.match(/\.study-concept-columns\s*\{([^}]*)\}/);
    const dualQuestions = cssSrc.match(/\.study-dual-bottom-questions-grid\s*\{([^}]*)\}/);
    const backdropRule = cssSrc.match(/\.global-ai-backdrop\s*\{([^}]*)\}/);
    const chipsRule = cssSrc.match(/\.global-ai-quick-chips\s*\{([^}]*)\}/);

    assert.ok(conceptCols && /grid-template-columns\s*:\s*1fr\s*;/.test(conceptCols[1]));
    assert.ok(dualQuestions && /grid-template-columns\s*:\s*1fr\s*;/.test(dualQuestions[1]));
    assert.ok(
      backdropRule &&
        /display\s*:\s*none\s*!important/.test(backdropRule[1]) &&
        /backdrop-filter\s*:\s*none\s*!important/.test(backdropRule[1])
    );
    assert.ok(chipsRule && /flex-wrap\s*:\s*nowrap/.test(chipsRule[1]));
    assert.ok(cssSrc.includes('body.global-ai-split-active') && cssSrc.includes('padding-left: 418px'));

    await X.GlobalAiAssistant.open();
    assert.strictEqual(env.documentMock.body.classList.contains('global-ai-split-active'), true);
    assert.strictEqual(env.documentMock.getElementById('global-ai-assistant-backdrop').style.display, 'none');
    X.GlobalAiAssistant.close();
    assert.strictEqual(env.documentMock.body.classList.contains('global-ai-split-active'), false);

    results.push('[Gate 7 - Generalized Identity, Clean Headers, 1fr Flow & Split-View UI] PASSED');
  }

  // =========================================================================
  // [Gate 8 - Syntax Compilation, Gitignore Hygiene & Secret Safety]
  // =========================================================================
  {
    const gitignoreSrc = readRepoFile('.gitignore');
    assert.ok(gitignoreSrc.includes('.env'), '.gitignore must ignore .env');
    assert.ok(gitignoreSrc.includes('data/daniel_state.json'), '.gitignore must ignore data/daniel_state.json');

    execFileSync('python', ['-m', 'py_compile', 'server/server.py', 'scripts/discover_models.py'], {
      cwd: ROOT,
      stdio: 'pipe'
    });

    results.push('[Gate 8 - Python/JS Compilation, Gitignore Hygiene & Full Suite Integrity] PASSED');
  }

  // =========================================================================
  // [Gate 9 - v5.2 Resilience: 401 Early-Exit, Vision Guard, OpenRouter 402, DB Auth Pause, KeyVault & Track Tabs]
  // =========================================================================
  {
    // (a) Dead gemini-2.5-* & slow gemini-3.7/3.8 are filtered out while verified v6.2 models are allowed
    assert.strictEqual(X.isValidGeminiModelId('gemini-2.5-flash'), false);
    assert.strictEqual(X.isValidGeminiModelId('gemini-2.5-flash-lite'), false);
    assert.strictEqual(X.isValidGeminiModelId('gemini-3.7-flash'), false);
    assert.strictEqual(X.isValidGeminiModelId('gemini-3.8-flash'), false);
    assert.strictEqual(X.isValidGeminiModelId('gemini-3.5-flash-lite'), true);
    assert.strictEqual(X.isValidGeminiModelId('gemini-3.1-flash-lite'), true);
    assert.strictEqual(X.isValidGeminiModelId('gemini-3.5-flash'), true);
    assert.strictEqual(X.isValidGeminiModelId('gemini-flash-lite-latest'), true);
    assert.strictEqual(X.isValidGeminiModelId('gemini-3.6-flash'), true);
    env.localStorageMock.clear();
    env.localStorageMock.setItem('verified_gemini_model', 'gemini-3.8-flash');
    X.appState.apiConfig = {
      geminiKey: 'MOCK_GEM_VALID',
      groqKey: '',
      openrouterKey: '',
      verifiedGeminiModel: 'gemini-3.8-flash',
      verifiedGeminiModels: ['gemini-3.8-flash', 'gemini-2.5-flash-lite', 'gemini-3.5-flash-lite']
    };
    const gemUrls = [];
    env.setFetchHandler(async (url) => {
      gemUrls.push(url);
      return {
        ok: true,
        status: 200,
        async json() {
          return { candidates: [{ content: { parts: [{ text: 'תשובה נקייה' }] } }] };
        }
      };
    });
    const gemOut = await X.callMultiTierAI('שלום', { inlineImages: [], preferVision: false });
    assert.strictEqual(gemOut, 'תשובה נקייה');
    assert.strictEqual(gemUrls.some((u) => /gemini-3\.[78]|gemini-2\.5-/i.test(u)), false, 'Invalid/deprecated Gemini models must NEVER be called');
    assert.ok(gemUrls[0].includes('gemini-3.5-flash-lite'), `Expected primary Gemini model gemini-3.5-flash-lite, got ${gemUrls[0]}`);
    assert.notStrictEqual(env.localStorageMock.getItem('verified_gemini_model'), 'gemini-3.8-flash');

    // (b) HTTP 401 triggers immediate early-exit per provider tier after 1 request
    env.localStorageMock.clear();
    X.appState.apiConfig = {
      geminiKey: 'MOCK_GEM_401',
      groqKey: 'gsk_401',
      openrouterKey: 'MOCK_OR_401',
      verifiedOpenRouterModels: ['qwen/qwen-2.5:free'],
      verifiedGeminiModels: ['gemini-3.5-flash-lite', 'gemini-flash-latest']
    };
    const auth401Hits = { gemini: 0, groq: 0, openrouter: 0 };
    env.setFetchHandler(async (url) => {
      if (url.includes('generativelanguage.googleapis.com')) auth401Hits.gemini++;
      else if (url.includes('api.groq.com')) auth401Hits.groq++;
      else if (url.includes('openrouter.ai')) auth401Hits.openrouter++;
      return { ok: false, status: 401, async json() { return {}; } };
    });
    const authFailOut = await X.callMultiTierAI('פענח עמוד', {
      inlineImages: [{ mimeType: 'image/jpeg', data: 'QUJD' }],
      preferVision: true,
      extractedText: 'טקסט חלופי'
    });
    assert.strictEqual(authFailOut, '');
    assert.deepStrictEqual(auth401Hits, { gemini: 1, groq: 1, openrouter: 1 }, 'Must break immediately after 1 HTTP 401 per provider');
    assert.strictEqual(env.sandbox.window.__lastAiChainFailure?.allAuthFailed, true);

    // (c) openai/gpt-oss-20b and shut-down Groq models are excluded from Groq Vision calls in favor of qwen/qwen3.8-27b
    X.appState.apiConfig = {
      geminiKey: '',
      groqKey: 'gsk_vis1',
      openrouterKey: '',
      verifiedGroqModel: 'openai/gpt-oss-20b',
      verifiedGroqVisionModel: 'openai/gpt-oss-20b',
      verifiedGroqVisionModels: [
        'openai/gpt-oss-20b',
        'llama-3.3-70b-versatile',
        'meta-llama/llama-4-scout-17b-16e-instruct',
        'qwen/qwen3.8-27b'
      ]
    };
    const visionModelsUsed = [];
    env.setFetchHandler(async (_url, opts) => {
      visionModelsUsed.push(JSON.parse(opts.body).model);
      return { ok: true, status: 200, async json() { return { choices: [{ message: { content: 'תקין' } }] }; } };
    });
    await X.callMultiTierAI('סרוק תמונה', { inlineImages: [{ mimeType: 'image/jpeg', data: 'QUJD' }], preferVision: true });
    assert.strictEqual(visionModelsUsed.includes('openai/gpt-oss-20b'), false, 'openai/gpt-oss-20b must NEVER run in Groq Vision mode');
    assert.strictEqual(visionModelsUsed.includes('meta-llama/llama-4-scout-17b-16e-instruct'), false, 'Retired llama-4-scout must NEVER run');
    assert.deepStrictEqual(visionModelsUsed, ['qwen/qwen3.8-27b']);

    // (d) OpenRouter HTTP 402 triggers automatic maxTokens: 1200 retry on same model
    env.localStorageMock.clear();
    X.appState.apiConfig = { geminiKey: '', groqKey: '', openrouterKey: 'MOCK_OR_402' };
    const or402Sequence = [];
    env.setFetchHandler(async (_url, opts) => {
      const body = JSON.parse(opts.body);
      or402Sequence.push({ model: body.model, max_tokens: body.max_tokens });
      if (body.model === 'openrouter/free' && body.max_tokens > 1200) {
        return { ok: false, status: 402, async json() { return {}; } };
      }
      if (body.model === 'openrouter/free' && body.max_tokens === 1200) {
        return { ok: true, status: 200, async json() { return { choices: [{ message: { content: 'תגובה מ-1200 טוקנים' } }] }; } };
      }
      return { ok: false, status: 404, async json() { return {}; } };
    });
    const or402Res = await X.callMultiTierAI('שלום', { inlineImages: [], preferVision: false, maxTokens: 8192 });
    assert.strictEqual(or402Res, 'תגובה מ-1200 טוקנים');
    assert.deepStrictEqual(or402Sequence, [
      { model: 'openrouter/free', max_tokens: 8192 },
      { model: 'openrouter/free', max_tokens: 1200 }
    ]);

    // (e) DatabaseManager auto-pauses cloud sync on HTTP 401 (_cloudAuthPaused === true)
    await X.DatabaseManager.init({
      activeProviderType: 'github',
      providerConfigs: { github: { token: 'MOCK_GH_401', gistId: 'gist_expired_v52', filename: 'daniel_ai_cloud_state.json' } }
    });
    let ghHitCount = 0;
    env.setFetchHandler(async (url) => {
      if (url.includes('api.github.com')) {
        ghHitCount++;
        return { ok: false, status: 401, async json() { return { message: 'Bad credentials' }; } };
      }
      return { ok: false, status: 404, async json() { return {}; } };
    });
    await X.DatabaseManager.loadFullState();
    assert.strictEqual(X.DatabaseManager._cloudAuthPaused, true, 'DatabaseManager must set _cloudAuthPaused = true on HTTP 401');
    assert.strictEqual(X.DatabaseManager.syncStatus.state, 'auth_error');
    const hitsAfterPause = ghHitCount;
    await X.DatabaseManager.flushCloudSync({ activeTrackId: 'study_help', studyHelpUnits: [] });
    assert.strictEqual(ghHitCount, hitsAfterPause, 'No further GitHub calls once _cloudAuthPaused is true');
    X.DatabaseManager.resetToLocalOfflineFirst();

    // (e2) Dead-Gist auto-cleanup preserves 100% of study units, progress, stars, checkpoints & notes
    env.localStorageMock.clear();
    env.localStorageMock.setItem(
      'DANIEL_AI_DB_CONFIG_V1',
      JSON.stringify({
        activeProviderType: 'github',
        providerConfigs: {
          local: {},
          github: {
            token: 'MOCK_EXPIRED_TOKEN',
            gistId: '020970f3ea15d4744d5d534519466f1b',
            filename: 'daniel_ai_cloud_state.json'
          }
        }
      })
    );
    env.localStorageMock.setItem(
      'DANIEL_AI_V3_CLEAN',
      JSON.stringify({
        activeTrackId: 'study_help',
        dbConfig: {
          activeProvider: 'github',
          githubToken: 'MOCK_EXPIRED_TOKEN',
          githubGistId: '020970f3ea15d4744d5d534519466f1b'
        },
        trackProgress: { general: ['unit_1'], accounting: ['acc_2'], study_help: ['sh_1'] },
        studyHelpUnits: [{ id: 'sh_1', title: 'שיעור חשוב של הלומד', completed: false }],
        studyHelpStats: { streakDays: 5, lastStudyDate: '2026-11-28', totalStars: 42, lessonsCompleted: 3 },
        caregiverNotes: [{ text: 'הערת מעקב שמורה' }],
        checkpoints: [{ id: 'cp_1', isPassed: true, lastScore: 95 }]
      })
    );
    X.performSmartMergeAndMigration({ skipCloudSync: true });
    assert.strictEqual(X.appState.dbConfig.activeProvider, 'local');
    assert.strictEqual(X.appState.dbConfig.githubToken, '');
    assert.strictEqual(X.appState.dbConfig.githubGistId, '');
    const cleanedDbCfg = JSON.parse(env.localStorageMock.getItem('DANIEL_AI_DB_CONFIG_V1'));
    assert.strictEqual(cleanedDbCfg.activeProviderType, 'local');
    assert.strictEqual(cleanedDbCfg.providerConfigs.github.token, '');
    assert.strictEqual(cleanedDbCfg.providerConfigs.github.gistId, '');
    assert.strictEqual(X.appState.studyHelpUnits.length, 1);
    assert.strictEqual(X.appState.studyHelpUnits[0].title, 'שיעור חשוב של הלומד');
    assert.strictEqual(X.appState.studyHelpStats.totalStars, 42);
    assert.deepStrictEqual(X.appState.trackProgress.accounting, ['acc_2']);
    assert.strictEqual(X.appState.caregiverNotes[0].text, 'הערת מעקב שמורה');

    // (f) KeyVault encryptKeysPayload & decryptKeysPayload round-trip + wrong passphrase error
    const vaultInputKeys = {
      geminiKey: 'MOCK_V52_GEM',
      groqKey: 'gsk_v52_test',
      openrouterKey: 'MOCK_V52_OR'
    };
    const encryptedVault = await X.KeyVault.encryptKeysPayload(vaultInputKeys, 'PassV52!#');
    assert.strictEqual(encryptedVault.format, 'ADAPTIVE_LEARNING_VAULT_V1');
    assert.strictEqual(encryptedVault.alg, 'AES-256-GCM');
    assert.strictEqual(encryptedVault.iterations, 150000);
    const decryptedVault = await X.KeyVault.decryptKeysPayload(encryptedVault, 'PassV52!#');
    assert.deepStrictEqual({ ...decryptedVault }, vaultInputKeys);
    await assert.rejects(
      X.KeyVault.decryptKeysPayload(encryptedVault, 'WrongPass!99'),
      (err) => err && err.message === 'סיסמת המאסטר שגויה או שהקובץ פגום.'
    );

    // Track tabs CSS layout & index.html ?v=5.2 cache-busting check
    const mainCssSrc = readRepoFile('styles/main.css');
    const trackNavMatch = mainCssSrc.match(/#track-nav-container[\s\S]*?\.track-tabs-nav\s*\{([^}]*)\}/);
    assert.ok(trackNavMatch, '#track-nav-container / .track-tabs-nav CSS rule must exist in styles/main.css');
    assert.ok(/flex-wrap\s*:\s*wrap\s*;/.test(trackNavMatch[1]), '#track-nav-container must use flex-wrap: wrap;');
    assert.ok(/justify-content\s*:\s*center\s*;/.test(trackNavMatch[1]), '#track-nav-container must use justify-content: center;');
    assert.ok(/overflow-x\s*:\s*visible\s*;/.test(trackNavMatch[1]), '#track-nav-container must use overflow-x: visible;');

    const indexHtmlSrc = readRepoFile('index.html');
    assert.ok(
      indexHtmlSrc.includes('<title>מאמן ה-AI האישי ללמידה מותאמת</title>'),
      'index.html must use generalized <title>מאמן ה-AI האישי ללמידה מותאמת</title>'
    );
    const localAssetRefs = [
      ...indexHtmlSrc.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="((?:styles)\/[^"]+)"/g),
      ...indexHtmlSrc.matchAll(/<script[^>]+src="((?:data|src)\/[^"]+)"/g)
    ].map((m) => m[1]);
    assert.ok(localAssetRefs.length >= 26, 'All local stylesheets and scripts in index.html must be checked');
    for (const ref of localAssetRefs) {
      assert.ok(ref.endsWith('?v=6.6.5'), `Local asset in index.html must use ?v=6.6.5 cache-busting, found: ${ref}`);
    }

    results.push('[Gate 9 - v5.2 Resilience (401 Early-Exit, Vision Guard, 402 Retry, DB Pause, KeyVault & UI/Cache)] PASSED');
  }

  // =========================================================================
  // [Gate 10 - v6.0 Active Groq Models, JSON-Validation Fallback, Cloud Gateway, OpsClient & Release]
  // =========================================================================
  {
    // 10A: Active Groq models (openai/gpt-oss-120b -> openai/gpt-oss-20b text, qwen/qwen3.8-27b vision) & shut-down models excluded
    env.localStorageMock.clear();
    env.localStorageMock.setItem('verified_groq_model', 'llama-3.3-70b-versatile');
    delete env.sandbox.__OPS_CONTROL__;
    X.appState.apiConfig = {
      geminiKey: '',
      groqKey: 'gsk_v6_text',
      openrouterKey: '',
      verifiedGroqModel: 'qwen/qwen3-32b',
      verifiedGroqModels: ['meta-llama/llama-4-scout-17b-16e-instruct', 'qwen/qwen3-32b', 'llama-3.1-8b-instant']
    };
    const groqTextSequence = [];
    env.setFetchHandler(async (_url, opts) => {
      const body = JSON.parse(opts.body);
      groqTextSequence.push(body.model);
      if (body.model === 'openai/gpt-oss-120b') {
        return { ok: false, status: 429, async text() { return 'Rate limit'; } };
      }
      return { ok: true, status: 200, async json() { return { choices: [{ message: { content: 'מענה פעיל תקין' } }] }; } };
    });
    const textOut = await X.callGroqPreferredAI('שאלה כללית', {});
    assert.strictEqual(textOut, 'מענה פעיל תקין');
    assert.deepStrictEqual(groqTextSequence, ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
    assert.strictEqual(env.localStorageMock.getItem('verified_groq_model'), null, 'Retired verified_groq_model must be purged');

    // 10B: JSON-validation-aware fallback rejects non-JSON HTTP 200 replies under jsonMode: true
    X.appState.apiConfig = { geminiKey: '', groqKey: 'gsk_v6_json', openrouterKey: '' };
    const jsonFallbackModels = [];
    env.setFetchHandler(async (_url, opts) => {
      const body = JSON.parse(opts.body);
      jsonFallbackModels.push(body.model);
      if (body.model === 'openai/gpt-oss-120b') {
        return {
          ok: true,
          status: 200,
          async json() {
            return { choices: [{ message: { content: 'זוהי תשובה טקסטואלית בלבד שאינה JSON' } }] };
          }
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return { choices: [{ message: { content: '{"ok":true,"mode":"fallback"}' } }] };
        }
      };
    });
    const jsonCheckedReply = await X.callGroqPreferredAI('החזר אובייקט JSON', { jsonMode: true });
    assert.strictEqual(jsonCheckedReply, '{"ok":true,"mode":"fallback"}');
    assert.deepStrictEqual(jsonFallbackModels, ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
    assert.strictEqual(X.appState.apiConfig.verifiedGroqModel, 'openai/gpt-oss-20b');

    // 10C: cloud/cloudflare_worker.js enforces Origin allowlist & exposes /health, /api/ai, /api/notify
    const workerSrc = readRepoFile('cloud/cloudflare_worker.js');
    const workerUri = 'data:text/javascript;base64,' + Buffer.from(workerSrc, 'utf8').toString('base64');
    const { default: cfWorker } = await import(workerUri);
    assert.strictEqual(typeof cfWorker.fetch, 'function');

    const prevGlobalFetch = globalThis.fetch;
    const workerUpstreamCalls = [];
    globalThis.fetch = async (url, init = {}) => {
      workerUpstreamCalls.push({ url: String(url), init, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
      if (String(url).includes('script.google.com')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: '<think>secret</think>תשובת שער' }] } }] }),
        { status: 200 }
      );
    };

    try {
      const workerEnv = {
        GEMINI_API_KEY: 'MOCK_GW_GEM',
        GROQ_API_KEY: 'gsk_gw_mock',
        OPENROUTER_API_KEY: '',
        EMAIL_WEBHOOK_URL: 'https://script.google.com/macros/s/mock/exec',
        WEBHOOK_SECRET: 'mock-webhook-secret'
      };

      const preflightOk = await cfWorker.fetch(
        new Request('https://gw.example.com/api/ai', { method: 'OPTIONS', headers: { Origin: 'https://oshrikat.github.io' } }),
        workerEnv
      );
      assert.strictEqual(preflightOk.status, 204);
      assert.strictEqual(preflightOk.headers.get('Access-Control-Allow-Origin'), 'https://oshrikat.github.io');

      const blockedOriginRes = await cfWorker.fetch(
        new Request('https://gw.example.com/api/ai', {
          method: 'POST',
          headers: { Origin: 'https://unauthorized.example.com', 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'gemini', prompt: 'hi' })
        }),
        workerEnv
      );
      assert.strictEqual(blockedOriginRes.status, 403);

      const healthRes = await cfWorker.fetch(
        new Request('https://gw.example.com/health', { method: 'GET', headers: { Origin: 'https://oshrikat.github.io' } }),
        workerEnv
      );
      assert.strictEqual(healthRes.status, 200);
      assert.deepStrictEqual(await healthRes.json(), {
        ok: true,
        service: 'adaptive-learning-gateway',
        version: '6.6',
        providers: { gemini: true, groq: true, openrouter: false, mail: true }
      });

      const aiRes = await cfWorker.fetch(
        new Request('https://gw.example.com/api/ai', {
          method: 'POST',
          headers: { Origin: 'https://oshrikat.github.io', 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'gemini', model: 'gemini-3.5-flash-lite', prompt: 'בדיקה' })
        }),
        workerEnv
      );
      assert.strictEqual(aiRes.status, 200);
      assert.deepStrictEqual(await aiRes.json(), { ok: true, text: 'תשובת שער' });
      assert.strictEqual(workerUpstreamCalls[0].headers['x-goog-api-key'], 'MOCK_GW_GEM');

      const notifyRes = await cfWorker.fetch(
        new Request('https://gw.example.com/api/notify', {
          method: 'POST',
          headers: { Origin: 'https://oshrikat.github.io', 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'error', title: 'כשל עם gsk_LeakAttempt999999', details: 'AIzaTest1234567890' })
        }),
        workerEnv
      );
      assert.strictEqual(notifyRes.status, 200);
      assert.deepStrictEqual(await notifyRes.json(), { ok: true });
      assert.strictEqual(workerUpstreamCalls[1].init.redirect, 'follow');
      assert.strictEqual(workerUpstreamCalls[1].body.secret, 'mock-webhook-secret');
      assert.ok(!JSON.stringify({ ...workerUpstreamCalls[1].body, secret: '' }).match(/gsk_LeakAttempt|AIzaTest/));
    } finally {
      globalThis.fetch = prevGlobalFetch;
    }

    // 10D: OpsClient offline banner, silent deduplicated reporting & ops_control.json one-time announcements
    env.localStorageMock.clear();
    env.clearToastLog();
    X.OpsClient._recentErrorTimestamps.clear();

    env.navigatorObj.onLine = false;
    X.OpsClient.initOfflineMonitor();
    env.dispatchWindowEvent('offline');
    const offlineBanner = env.documentMock.getElementById('ops-offline-banner');
    assert.ok(offlineBanner && offlineBanner.style.display === 'block', 'Offline banner must display when offline');
    assert.strictEqual(offlineBanner.textContent, '📡 אין חיבור לאינטרנט — המערכת ממשיכה לעבוד במצב מקומי עם תשובות מערכת');

    env.navigatorObj.onLine = true;
    env.dispatchWindowEvent('online');
    assert.strictEqual(offlineBanner.style.display, 'none', 'Offline banner must hide when back online');

    env.setFetchHandler(async (url) => {
      if (url.startsWith('./ops_control.json?t=')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              version: '6.0',
              cloudGatewayUrl: 'https://v6-gw.example.workers.dev',
              remoteModels: { groqText: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'], groqVision: ['qwen/qwen3.8-27b'] },
              announcements: [{ id: 'v6_release_note', title: 'עדכון גרסה', message: 'ברוכים הבאים לגרסה 6.0!' }]
            };
          }
        };
      }
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    });

    await X.OpsClient.loadOpsControl();
    const modal = env.documentMock.getElementById('ops-announcement-modal');
    assert.ok(modal, 'Unseen announcement modal must appear on launch');
    const dismissBtn = env.documentMock.getElementById('ops-announcement-dismiss-btn');
    dismissBtn.onclick();
    assert.deepStrictEqual(JSON.parse(env.localStorageMock.getItem('SEEN_OPS_NOTICES_V1')), ['v6_release_note']);

    await X.OpsClient.loadOpsControl();
    assert.strictEqual(env.documentMock.getElementById('ops-announcement-modal'), null, 'Seen announcement must not repeat');

    env.clearFetchLog();
    const errFirst = await X.OpsClient.reportError('שגיאת רשת זמנית', { code: 503 });
    const errDup = await X.OpsClient.reportError('שגיאת רשת זמנית', { code: 503 });
    assert.strictEqual(errFirst, true);
    assert.strictEqual(errDup, false, 'Identical error within 15-min cooldown must be deduplicated');
    assert.strictEqual(env.toastLog.length, 0, 'OpsClient telemetry must be 100% silent with zero toasts');

    // 10E: ops_control.json v6.6.5 valid JSON, AIService defaults, discover_models.py qwen3.8 unblocked, index.html ?v=6.6.5 & CHUNK_SIZE = 2
    const opsControlParsed = JSON.parse(readRepoFile('ops_control.json'));
    assert.strictEqual(opsControlParsed.version, '6.6.5');
    assert.deepStrictEqual(opsControlParsed.remoteModels.groqText, [
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b'
    ]);
    assert.deepStrictEqual(opsControlParsed.remoteModels.groqVision, ['qwen/qwen3.8-27b']);
    assert.deepStrictEqual(opsControlParsed.remoteModels.gemini, [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash',
      'gemini-flash-lite-latest'
    ]);
    assert.deepStrictEqual(opsControlParsed.remoteModels.openrouter, [
      'openrouter/free',
      'nvidia/nemotron-3.5-super-vl:free',
      'openai/gpt-4o-mini'
    ]);
    assert.deepStrictEqual(opsControlParsed.remoteModels.openrouterVision, [
      'nvidia/nemotron-3.5-super-vl:free',
      'openrouter/free',
      'openai/gpt-4o-mini'
    ]);
    assert.deepStrictEqual([...X.AIService.geminiModels], opsControlParsed.remoteModels.gemini);
    assert.deepStrictEqual([...X.AIService.groqModels], opsControlParsed.remoteModels.groqText);
    assert.deepStrictEqual([...X.AIService.groqVisionModels], opsControlParsed.remoteModels.groqVision);
    assert.deepStrictEqual([...X.AIService.openrouterModels], opsControlParsed.remoteModels.openrouter);
    assert.strictEqual(
      X.AIService.openrouterModels.includes('google/gemini-2.0-flash-exp:free'),
      false,
      'Dead google/gemini-2.0-flash-exp:free must be removed from AIService.openrouterModels'
    );
    const discoverPyV62 = readRepoFile('scripts/discover_models.py');
    assert.ok(
      discoverPyV62.includes('"qwen/qwen3.8-27b"') && !discoverPyV62.includes('if not re.search(r"qwen3\\.8", mid'),
      'scripts/discover_models.py must unblock qwen3.8'
    );
    assert.ok(
      /const\s+CHUNK_SIZE\s*=\s*2\s*;/.test(readRepoFile('src/controllers/studyHelpController.js')),
      'extractLessonBeatBlueprint must use CHUNK_SIZE = 2'
    );

    const indexHtmlSrcV6 = readRepoFile('index.html');
    const opsScriptPos = indexHtmlSrcV6.indexOf('src="src/core/opsClient.js?v=6.6.5"');
    const orchScriptPos = indexHtmlSrcV6.indexOf('src="src/services/ai/aiOrchestrator.js?v=6.6.5"');
    assert.ok(opsScriptPos > 0 && orchScriptPos > opsScriptPos, 'index.html must load src/core/opsClient.js?v=6.6.5 before aiOrchestrator.js');

    results.push('[Gate 10 - v6.0 Active Groq Models, JSON Fallback, Cloud Gateway, OpsClient & Release] PASSED');
  }

  // =========================================================================
  // [Gate 11 - v6.4 Drift Guard, jsonMode 4096 Floor, No-Duplicate Retry & View Telemetry]
  // =========================================================================
  {
    const opsControl = JSON.parse(readRepoFile('ops_control.json'));
    const opsClientSrc = readRepoFile('src/core/opsClient.js');
    const orchSrc = readRepoFile('src/services/ai/aiOrchestrator.js');
    const workerSrcV64 = readRepoFile('cloud/cloudflare_worker.js');

    // 11A: Drift Guard - ops_control.json remoteModels.gemini IDs are NEVER blocked by opsClient.js LEGACY_GEMINI_RE or isValidGeminiModelId
    const legacyMatch = opsClientSrc.match(/const\s+LEGACY_GEMINI_RE\s*=\s*(\/[^;]+\/[gimuy]*);/);
    assert.ok(legacyMatch, 'LEGACY_GEMINI_RE must exist in src/core/opsClient.js');
    const legacyRe = vm.runInNewContext(legacyMatch[1]);
    for (const gModel of opsControl.remoteModels.gemini) {
      assert.strictEqual(legacyRe.test(gModel), false, `opsClient.js LEGACY_GEMINI_RE must NOT block active model ${gModel}`);
      assert.strictEqual(X.isValidGeminiModelId(gModel), true, `isValidGeminiModelId must allow active model ${gModel}`);
    }

    // Verify runtime OpsClient.loadOpsControl keeps ALL remoteModels.gemini (including gemini-3.5-*)
    X.AIService.geminiModels = ['gemini-3.5-flash-lite'];
    env.setFetchHandler(async (url) => {
      if (url.startsWith('./ops_control.json?t=')) {
        return { ok: true, status: 200, async json() { return opsControl; } };
      }
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    });
    await X.OpsClient.loadOpsControl();
    for (const gModel of opsControl.remoteModels.gemini) {
      assert.ok(X.AIService.geminiModels.includes(gModel), `OpsClient merge must preserve ${gModel} in AIService.geminiModels`);
    }

    // 11B: qwen/qwen3.8-27b absent from remoteModels.groqText, ACTIVE_GROQ_TEXT_MODELS, and AIService.groqModels (stays in groqVision)
    assert.strictEqual(opsControl.remoteModels.groqText.includes('qwen/qwen3.8-27b'), false, 'qwen/qwen3.8-27b must not be in remoteModels.groqText');
    assert.strictEqual(X.AIService.groqModels.includes('qwen/qwen3.8-27b'), false, 'qwen/qwen3.8-27b must not be in AIService.groqModels');
    const activeGroqTextMatch = orchSrc.match(/const\s+ACTIVE_GROQ_TEXT_MODELS\s*=\s*\[([^\]]*)\]/);
    assert.ok(activeGroqTextMatch && !activeGroqTextMatch[1].includes('qwen/qwen3.8-27b'), 'qwen/qwen3.8-27b must not be in ACTIVE_GROQ_TEXT_MODELS');
    assert.ok(opsControl.remoteModels.groqVision.includes('qwen/qwen3.8-27b'), 'qwen/qwen3.8-27b must remain in remoteModels.groqVision');

    // Verify free-first ordering in ops_control.json openrouter lists
    for (const listName of ['openrouter', 'openrouterVision']) {
      const list = opsControl.remoteModels[listName];
      const paidIdx = list.indexOf('openai/gpt-4o-mini');
      assert.ok(paidIdx > 0, `${listName} must place free models ahead of openai/gpt-4o-mini`);
      for (let i = 0; i < paidIdx; i++) {
        assert.ok(/:free$|^openrouter\/free$/i.test(list[i]), `${listName}[${i}] before paid model must be free: ${list[i]}`);
      }
    }

    // 11C: Worker v6.6 checks: forwardGemini default != gemini-2.5-flash-lite, gpt-oss-20b 2048 cap, 4096 jsonMode floor, response_format guards, OR reasoning fallback
    assert.ok(workerSrcV64.includes("version: '6.6'"), 'cloud/cloudflare_worker.js must expose /health version 6.6');
    assert.ok(!/function\s+forwardGemini[\s\S]{0,400}gemini-2\.5-flash-lite/.test(workerSrcV64), 'forwardGemini must NOT default to gemini-2.5-flash-lite');
    assert.ok(/function\s+forwardGemini[\s\S]{0,400}gemini-3\.5-flash-lite/.test(workerSrcV64), 'forwardGemini must default to gemini-3.5-flash-lite');

    const workerUri64 = 'data:text/javascript;base64,' + Buffer.from(workerSrcV64, 'utf8').toString('base64');
    const { default: cfWorker64 } = await import(workerUri64);
    const prevGlobalFetch64 = globalThis.fetch;
    const workerOutBodies = [];
    globalThis.fetch = async (url, init = {}) => {
      const parsedBody = init.body ? JSON.parse(init.body) : {};
      workerOutBodies.push({ url: String(url), body: parsedBody });
      if (String(url).includes('openrouter.ai')) {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '', reasoning_content: '{"fromReasoning":true}' } }] }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }), { status: 200 });
    };
    try {
      const wEnv = {
        GEMINI_API_KEY: 'MOCK_GW_GEM64',
        GROQ_API_KEY: 'gsk_gw_mock64',
        OPENROUTER_API_KEY: 'sk-or-v1-mock64'
      };
      // Groq gpt-oss-20b in jsonMode -> max_tokens capped at 2048 (v6.6 TPM guard), response_format omitted
      await cfWorker64.fetch(
        new Request('https://gw.example.com/api/ai', {
          method: 'POST',
          headers: { Origin: 'https://oshrikat.github.io', 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'groq', model: 'openai/gpt-oss-20b', prompt: 'json', options: { jsonMode: true, maxTokens: 1500 } })
        }),
        wEnv
      );
      // Groq gpt-oss-120b in jsonMode -> max_tokens >= 4096, response_format INCLUDED
      await cfWorker64.fetch(
        new Request('https://gw.example.com/api/ai', {
          method: 'POST',
          headers: { Origin: 'https://oshrikat.github.io', 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'groq', model: 'openai/gpt-oss-120b', prompt: 'json', options: { jsonMode: true, maxTokens: 1500 } })
        }),
        wEnv
      );
      // OpenRouter :free in jsonMode -> max_tokens >= 4096, response_format omitted, reasoning_content extracted
      const orWorkerRes = await cfWorker64.fetch(
        new Request('https://gw.example.com/api/ai', {
          method: 'POST',
          headers: { Origin: 'https://oshrikat.github.io', 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: 'openrouter', model: 'openrouter/free', prompt: 'json', options: { jsonMode: true, maxTokens: 1200 } })
        }),
        wEnv
      );
      const orWorkerJson = await orWorkerRes.json();
      assert.strictEqual(orWorkerJson.text, '{"fromReasoning":true}');
      assert.strictEqual(workerOutBodies[0].body.max_tokens, 2048);
      assert.strictEqual('response_format' in workerOutBodies[0].body, false, 'Worker forwardGroq must omit response_format for gpt-oss-20b');
      assert.strictEqual(workerOutBodies[1].body.max_tokens, 4096);
      assert.deepStrictEqual(workerOutBodies[1].body.response_format, { type: 'json_object' });
      assert.strictEqual(workerOutBodies[2].body.max_tokens, 4096);
      assert.strictEqual('response_format' in workerOutBodies[2].body, false, 'Worker forwardOpenRouter must omit response_format for openrouter/free');
    } finally {
      globalThis.fetch = prevGlobalFetch64;
    }

    // 11D: Client callGrokAPI + callGroqPreferredAI enforce 4096 floor in jsonMode & omit response_format on gpt-oss-20b
    const clientGroqRequests = [];
    env.setFetchHandler(async (_url, opts) => {
      const parsed = JSON.parse(opts.body);
      clientGroqRequests.push(parsed);
      return { ok: true, status: 200, async json() { return { choices: [{ message: { content: '{"ok":true}' } }] }; } };
    });
    await X.callGrokAPI('gsk_client64', 'json', 'openai/gpt-oss-20b', { jsonMode: true, maxTokens: 1500 });
    assert.strictEqual(clientGroqRequests[0].max_tokens, 4096);
    assert.strictEqual('response_format' in clientGroqRequests[0], false, 'callGrokAPI must omit response_format for gpt-oss-20b');

    // 11E: Prevent duplicate provider retries on callGroqPreferredAI -> callMultiTierAI fall-through + auth errors prioritized up to 10 in OpsClient.reportError
    env.localStorageMock.clear();
    vm.runInContext('delete window.__OPS_CONTROL__; delete globalThis.__OPS_CONTROL__;', env.sandbox);
    X.appState.apiConfig = {
      geminiKey: 'MOCK_GEM_DUP',
      groqKey: 'gsk_dup_401',
      openrouterKey: 'MOCK_OR_DUP',
      verifiedOpenRouterModels: [],
      verifiedGeminiModels: []
    };
    const modelAttemptCounts = new Map();
    env.setFetchHandler(async (_url, opts) => {
      let key = _url;
      if (_url.includes('api.groq.com') || _url.includes('openrouter.ai')) {
        const b = JSON.parse(opts.body);
        key = `${_url}::${b.model}`;
      }
      modelAttemptCounts.set(key, (modelAttemptCounts.get(key) || 0) + 1);
      if (_url.includes('generativelanguage.googleapis.com') || _url.includes('api.groq.com')) {
        return { ok: false, status: 401, async json() { return {}; } };
      }
      return { ok: false, status: 404, async text() { return 'Not found'; }, async json() { return {}; } };
    });
    const prevReportError = X.OpsClient.reportError;
    let capturedReportPayload = null;
    X.OpsClient.reportError = async (title, details) => {
      capturedReportPayload = { title, details };
      return true;
    };
    const allFailOut = await X.callGroqPreferredAI('שאלה שנכשלת', { jsonMode: true });
    X.OpsClient.reportError = prevReportError;
    assert.strictEqual(allFailOut, '');
    for (const [attemptKey, count] of modelAttemptCounts.entries()) {
      assert.strictEqual(count, 1, `Duplicate retry detected for ${attemptKey}: ran ${count} times`);
    }
    assert.ok(capturedReportPayload && Array.isArray(capturedReportPayload.details.errors), 'OpsClient.reportError must be called when all providers fail');
    assert.ok(capturedReportPayload.details.errors.length <= 10 && capturedReportPayload.details.errors.length >= 2);
    assert.ok(/HTTP\s*401/.test(capturedReportPayload.details.errors[0]), `Auth error must be prioritized first in telemetry, got: ${capturedReportPayload.details.errors[0]}`);

    // 11F: opsClient.js getActivePageContext captures .view-section.active
    const prevQuerySelector = env.documentMock.querySelector;
    env.documentMock.querySelector = (sel) => {
      if (String(sel).includes('.view-section.active')) {
        return { id: 'study-help-view' };
      }
      return null;
    };
    let capturedNotifyBody = null;
    X.OpsClient._recentErrorTimestamps.clear();
    env.navigatorObj.onLine = true;
    vm.runInContext('window.__OPS_CONTROL__ = { cloudGatewayUrl: "https://gw.example.com" };', env.sandbox);
    env.setFetchHandler(async (url, opts) => {
      if (url.endsWith('/api/notify')) {
        capturedNotifyBody = JSON.parse(opts.body);
      }
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    });
    await X.OpsClient.reportAchievement('בדיקת מסך פעיל', { score: 100 });
    env.documentMock.querySelector = prevQuerySelector;
    assert.strictEqual(capturedNotifyBody.pageContext.view, 'study-help-view', 'opsClient getActivePageContext must capture active .view-section.active id');

    results.push('[Gate 11 - v6.4 Drift Guard, jsonMode 4096 Floor, No-Duplicate Retry & View Telemetry] PASSED');
  }

  // =========================================================================
  // [Gate 12 - v6.5 Free-Text Journal Entry, Thinking Hint & 3-Point Learner Feedback Hub]
  // =========================================================================
  {
    // 12A: journalGridBlock.js renders free-text event prompt, thinking hint button, compact fallback & no select table
    const sampleJournalBlock = {
      type: 'journal_grid',
      instruction: 'העסק קנה מחשב ב-3,000 ₪ ושילם במזומן מהקופה.',
      expected_rows: [
        { account: 'ציוד ומחשבים', debit: 3000, credit: 0 },
        { account: 'קופה', debit: 0, credit: 3000 }
      ]
    };
    const journalHost = env.documentMock.createElement('div');
    X.renderJournalGridBlock(journalHost, sampleJournalBlock);
    assert.ok(journalHost.innerHTML.includes('להלן אירוע שהתקיים בעסק:'), 'journalGridBlock must render explicit Hebrew event header');
    assert.ok(journalHost.innerHTML.includes('נדרש לרשום פקודת יומן לחובה ולזכות:'), 'journalGridBlock must render clear debit/credit prompt');
    assert.ok(journalHost.innerHTML.includes('<textarea'), 'journalGridBlock must render free-text textarea');
    assert.ok(journalHost.innerHTML.includes('💡 רמז לפיתוח חשיבה'), 'journalGridBlock must render thinking-first hint button');
    assert.ok(journalHost.innerHTML.includes('בדוק פקודה ✨'), 'journalGridBlock must render AI check button');
    assert.strictEqual(journalHost.innerHTML.includes('-- בחר חשבון (3 אפשרויות) --'), false, 'journalGridBlock must NOT render legacy dropdown options');
    assert.strictEqual(journalHost.innerHTML.includes('<select'), false, 'journalGridBlock must NOT render <select> table');

    const compactFallback = X.buildCompactJournalFallback(sampleJournalBlock);
    assert.ok(compactFallback.includes('ציוד ומחשבים') && compactFallback.includes('קופה'), 'buildCompactJournalFallback must summarize expected accounts');
    const thinkingHint = X.buildAnalogousThinkingHint(sampleJournalBlock);
    assert.ok(thinkingHint && !thinkingHint.includes('3,000') && !thinkingHint.includes('3000') && !thinkingHint.includes('ציוד ומחשבים'), 'Analogous hint must not spoil exact accounts or amounts');
    const resolvedGeneric = X.resolveJournalEventText({ instruction: 'ערוך פקודת יומן', title: 'רכישת מדפסת', expected_rows: [{ account: 'ציוד', debit: 800, credit: 0 }] });
    assert.ok(resolvedGeneric !== 'ערוך פקודת יומן' && resolvedGeneric.includes('רכישת מדפסת'), 'resolveJournalEventText must replace generic instruction');
    assert.strictEqual(X.evaluateJournalLocally('חובה ציוד ומחשבים 3000 זכות קופה 3000', sampleJournalBlock.expected_rows), true);
    assert.strictEqual(X.evaluateJournalLocally('חובה הוצאות חשמל 500', sampleJournalBlock.expected_rows), false);

    // 12B: Cloudflare Worker v6.6 accepts type === 'feedback' and exposes /health version '6.6'
    const workerSrcV65 = readRepoFile('cloud/cloudflare_worker.js');
    const workerUri65 = 'data:text/javascript;base64,' + Buffer.from(workerSrcV65, 'utf8').toString('base64');
    const { default: cfWorker65 } = await import(workerUri65);
    const prevFetch65 = globalThis.fetch;
    let forwardedFeedbackPayload = null;
    globalThis.fetch = async (_url, init = {}) => {
      forwardedFeedbackPayload = init.body ? JSON.parse(init.body) : null;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };
    try {
      const workerEnv65 = {
        EMAIL_WEBHOOK_URL: 'https://script.google.com/macros/s/mock/exec',
        WEBHOOK_SECRET: 'mock-secret-65'
      };
      const health65 = await cfWorker65.fetch(
        new Request('https://gw.example.com/health', { method: 'GET', headers: { Origin: 'https://oshrikat.github.io' } }),
        workerEnv65
      );
      const health65Json = await health65.json();
      assert.strictEqual(health65Json.version, '6.6', 'Worker /health version must be 6.6');

      const fbRes = await cfWorker65.fetch(
        new Request('https://gw.example.com/api/notify', {
          method: 'POST',
          headers: { Origin: 'https://oshrikat.github.io', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'feedback',
            title: 'משוב מהלומד (רעיון לשיפור)',
            details: { category: 'רעיון לשיפור 💡', message: 'הייתי שמח לעוד דוגמה עם gsk_SecretLeak999' },
            pageContext: { track: 'accounting', view: 'unit', unitTitle: 'יחידה 1' }
          })
        }),
        workerEnv65
      );
      assert.strictEqual(fbRes.status, 200, 'Worker /api/notify must accept type === "feedback"');
      assert.strictEqual(forwardedFeedbackPayload.type, 'feedback');
      assert.strictEqual(forwardedFeedbackPayload.secret, 'mock-secret-65');
      assert.ok(!JSON.stringify(forwardedFeedbackPayload).includes('gsk_SecretLeak999'));
    } finally {
      globalThis.fetch = prevFetch65;
    }

    // 12C: Google Apps Script handles [LEARNING-SYS-FEEDBACK]
    const gasSrc = readRepoFile('cloud/google_apps_script_mail.gs');
    const sentEmails = [];
    const gasSandbox = {
      PropertiesService: {
        getScriptProperties() {
          return {
            getProperty(k) {
              if (k === 'WEBHOOK_SECRET') return 'mock-secret-65';
              if (k === 'ADMIN_EMAIL') return 'admin@example.com';
              return '';
            }
          };
        }
      },
      ContentService: {
        MimeType: { JSON: 'application/json' },
        createTextOutput(txt) {
          return {
            txt,
            setMimeType() { return { txt }; }
          };
        }
      },
      MailApp: {
        sendEmail(to, subject, body) {
          sentEmails.push({ to, subject, body });
        }
      }
    };
    vm.createContext(gasSandbox);
    vm.runInContext(gasSrc, gasSandbox, { filename: 'cloud/google_apps_script_mail.gs' });
    const gasOut = gasSandbox.doPost({
      postData: {
        contents: JSON.stringify({
          secret: 'mock-secret-65',
          type: 'feedback',
          title: 'משוב מהלומד (משהו לא היה מובן 🤔)',
          timestamp: '2026-12-12T17:00:00Z',
          pageContext: { track: 'accounting', view: 'unit', unitTitle: 'יסודות חובה וזכות' },
          details: { category: 'משהו לא היה מובן 🤔', message: 'ההסבר על השיק היה קצת מהיר' }
        })
      }
    });
    assert.strictEqual(JSON.parse(gasOut.txt).ok, true);
    assert.strictEqual(sentEmails.length, 1);
    assert.ok(sentEmails[0].subject.startsWith('[LEARNING-SYS-FEEDBACK]'), 'GAS email subject must start with [LEARNING-SYS-FEEDBACK]');
    assert.ok(sentEmails[0].body.includes('משוב / הערה ישירה מהלומד'), 'GAS email body must include Hebrew feedback label');
    assert.ok(sentEmails[0].body.includes('יסודות חובה וזכות'), 'GAS email body must include unit title context');

    // 12D: OpsClient.sendFeedback, index.html & FeedbackHub 3 touchpoints
    assert.strictEqual(typeof X.OpsClient.sendFeedback, 'function', 'OpsClient.sendFeedback must be exposed');
    const emptyFbRes = await X.OpsClient.sendFeedback({ category: 'רעיון לשיפור 💡', message: '   ' });
    assert.strictEqual(emptyFbRes.ok, false, 'OpsClient.sendFeedback must reject empty messages');
    const longFbRes = await X.OpsClient.sendFeedback({ category: 'רעיון לשיפור 💡', message: 'א'.repeat(1501) });
    assert.strictEqual(longFbRes.ok, false, 'OpsClient.sendFeedback must enforce 1500 char limit');

    env.navigatorObj.onLine = true;
    vm.runInContext('window.__OPS_CONTROL__ = { cloudGatewayUrl: "https://gw.example.com" };', env.sandbox);
    let capturedClientFb = null;
    env.setFetchHandler(async (url, opts) => {
      if (url.endsWith('/api/notify')) capturedClientFb = JSON.parse(opts.body);
      return { ok: true, status: 200, async json() { return { ok: true }; } };
    });
    const okFbRes = await X.OpsClient.sendFeedback({
      category: 'אהבתי מאוד ⭐',
      message: 'התרגול של פקודות היומן ברור מאוד!',
      contextExtra: { source: 'test_gate_12', unitTitle: 'יחידת יומן' }
    });
    assert.strictEqual(okFbRes.ok, true);
    assert.strictEqual(capturedClientFb.type, 'feedback');
    assert.strictEqual(capturedClientFb.details.category, 'אהבתי מאוד ⭐');

    X.FeedbackHub.init();
    const modalEl = env.documentMock.getElementById('learner-feedback-modal');
    assert.ok(modalEl && modalEl.innerHTML.includes('💬 יש לך הערה, רעיון או משהו שלא היה מובן?'), 'FeedbackHub must create #learner-feedback-modal');
    const inlineHost = env.documentMock.createElement('div');
    const inlineCard = X.FeedbackHub.renderInlineFeedbackCard(inlineHost, 'סיום יחידה לדוגמה');
    assert.ok(inlineCard && inlineCard.innerHTML.includes('איך היה? משהו לא היה מובן או יש רעיון לשיפור?'), 'FeedbackHub.renderInlineFeedbackCard must render inline feedback card');

    const indexHtml65 = readRepoFile('index.html');
    assert.ok(indexHtml65.includes('id="global-feedback-btn"'), 'index.html must include #global-feedback-btn');
    assert.ok(indexHtml65.includes('src="src/components/feedbackHub.js?v=6.6.5"'), 'index.html must load src/components/feedbackHub.js?v=6.6.5');
    const bubbleSrc65 = readRepoFile('src/components/globalAiBubble.js');
    assert.ok(bubbleSrc65.includes('id="global-ai-feedback-btn"') && bubbleSrc65.includes('💬 שלח הערה על המסך הזה'), 'globalAiBubble.js must include feedback trigger button');

    results.push('[Gate 12 - v6.5 Free-Text Journal Entry, Thinking Hint & 3-Point Learner Feedback Hub] PASSED');
  }

  // =========================================================================
  // [Gate 13 - v6.6 Pulse 1 OpsClient Context Cleanup & Redacted Error Diagnostics]
  // =========================================================================
  {
    const prevQuerySelector = env.documentMock.querySelector;
    const prevAiContext = X.GlobalAiAssistant.activeContext;
    const prevConsoleError = env.sandbox.console.error;
    const unitMainEl = env.documentMock.createElement('h2');
    unitMainEl.setAttribute('id', 'unit-main-title');
    const unitViewEl = env.documentMock.createElement('h2');
    unitViewEl.setAttribute('id', 'unit-view-title');
    const cpHeaderEl = env.documentMock.createElement('h2');
    cpHeaderEl.setAttribute('id', 'checkpoint-view-header');

    try {
      let currentActiveViewId = 'view-roadmap';
      env.documentMock.querySelector = (sel) => {
        if (String(sel).includes('.view-section.active')) {
          return { id: currentActiveViewId };
        }
        return null;
      };

      // 13A: On view-roadmap, hidden unit DOM placeholder AND stale non-roadmap aiContext must NOT leak into unitTitle
      unitMainEl.textContent = 'טוען יחידה...';
      unitViewEl.textContent = 'יחידה ישנה מוסתרת';
      X.GlobalAiAssistant.activeContext = { currentView: 'unit', unitTitle: 'יחידה ישנה מהקשר' };
      const roadmapCtx = X.OpsClient.getActivePageContext();
      assert.strictEqual(roadmapCtx.view, 'view-roadmap');
      assert.strictEqual(roadmapCtx.unitTitle, '', 'view-roadmap must return unitTitle: "" even when hidden unit DOM holds placeholder');

      // On view-unit, placeholder DOM titles ("טוען יחידה...", "טוען...") are rejected cleanly
      currentActiveViewId = 'view-unit';
      X.GlobalAiAssistant.activeContext = { currentView: 'unit', unitTitle: 'טוען...' };
      unitMainEl.textContent = 'טוען יחידה...';
      unitViewEl.textContent = 'טוען...';
      const loadingUnitCtx = X.OpsClient.getActivePageContext();
      assert.strictEqual(loadingUnitCtx.view, 'view-unit');
      assert.strictEqual(loadingUnitCtx.unitTitle, '', 'Placeholder titles must be rejected on view-unit');

      // Real unit title on view-unit is returned cleanly
      X.GlobalAiAssistant.activeContext = null;
      unitMainEl.textContent = 'יסודות חובה וזכות בחשבונאות';
      const realUnitCtx = X.OpsClient.getActivePageContext();
      assert.strictEqual(realUnitCtx.unitTitle, 'יסודות חובה וזכות בחשבונאות');

      // Checkpoint header on view-checkpoint is returned cleanly
      currentActiveViewId = 'view-checkpoint';
      cpHeaderEl.textContent = 'מבחן שלב 2';
      const cpCtx = X.OpsClient.getActivePageContext();
      assert.strictEqual(cpCtx.unitTitle, 'מבחן שלב 2');

      // Placeholder filter inside sendFeedback() prevents placeholder leakage into pageContext/details
      currentActiveViewId = 'view-roadmap';
      unitMainEl.textContent = 'טוען יחידה...';
      env.navigatorObj.onLine = true;
      vm.runInContext('window.__OPS_CONTROL__ = { cloudGatewayUrl: "https://gw.example.com" };', env.sandbox);
      let capturedCleanFb = null;
      env.setFetchHandler(async (url, opts) => {
        if (url.endsWith('/api/notify')) capturedCleanFb = JSON.parse(opts.body);
        return { ok: true, status: 200, async text() { return '{"ok":true}'; }, async json() { return { ok: true }; } };
      });
      const fbPlaceholderRes = await X.OpsClient.sendFeedback({
        category: 'רעיון לשיפור 💡',
        message: 'הצעה לשיפור מפת הלמידה',
        contextExtra: {
          unitTitle: 'טוען יחידה...',
          activeContext: { unitTitle: 'טוען...', slideLabel: 'טוען...' }
        }
      });
      assert.strictEqual(fbPlaceholderRes.ok, true);
      assert.strictEqual(capturedCleanFb.pageContext.unitTitle, '', 'sendFeedback must filter placeholder unitTitle in pageContext');
      assert.strictEqual(capturedCleanFb.details.unitTitle, '', 'sendFeedback must filter placeholder unitTitle in details');

      // 13B: console.error structured diagnostics & secret redaction on HTTP failure + catch exception
      const consoleErrors = [];
      env.sandbox.console.error = (...args) => {
        consoleErrors.push(args);
      };

      const longBodyWithSecret = 'Upstream failed for AIzaSyFakeKey1234567890 and gsk_FakeSecretToken987654 ' + 'x'.repeat(400);
      env.setFetchHandler(async () => ({
        ok: false,
        status: 502,
        statusText: 'Bad Gateway',
        async text() {
          return JSON.stringify({ error: longBodyWithSecret });
        }
      }));

      const fbFailRes = await X.OpsClient.sendFeedback({
        category: 'משהו לא היה מובן 🤔',
        message: 'שליחה עם שגיאת שרת'
      });
      assert.strictEqual(fbFailRes.ok, false);
      assert.ok(consoleErrors.length >= 1, 'sendFeedback must log structured diagnostic via console.error on HTTP failure');
      const fbErrMeta = consoleErrors[consoleErrors.length - 1][1];
      assert.strictEqual(fbErrMeta.type, 'feedback');
      assert.strictEqual(fbErrMeta.status, 502);
      assert.strictEqual(fbErrMeta.statusText, 'Bad Gateway');
      assert.ok(fbErrMeta.endpoint.endsWith('/api/notify'));
      assert.ok(fbErrMeta.responseSnippet.length <= 300, 'responseSnippet must be capped at 300 chars');
      assert.ok(fbErrMeta.serverError.length <= 300, 'serverError must be capped at 300 chars');
      const serializedFbErr = JSON.stringify(consoleErrors[consoleErrors.length - 1]);
      assert.strictEqual(serializedFbErr.includes('AIza'), false, 'AIza secret must be redacted from console.error output');
      assert.strictEqual(serializedFbErr.includes('gsk_'), false, 'gsk_ secret must be redacted from console.error output');
      assert.ok(serializedFbErr.includes('[REDACTED]'), 'Redacted marker must replace secret tokens');

      // _postNotify HTTP failure + catch exception diagnostics
      X.OpsClient._recentErrorTimestamps.clear();
      env.setFetchHandler(async () => ({
        ok: false,
        status: 500,
        statusText: 'Internal Error',
        async text() {
          return 'Fatal error with AIzaTestKey999999999 and gsk_LeakKey888888888';
        }
      }));
      const notifyFailOk = await X.OpsClient.reportAchievement('בדיקת כשל טלמטריה', { token: 'gsk_ShouldBeRedacted' });
      assert.strictEqual(notifyFailOk, false);
      const notifyHttpMeta = consoleErrors[consoleErrors.length - 1][1];
      assert.strictEqual(notifyHttpMeta.type, 'achievement');
      assert.strictEqual(notifyHttpMeta.status, 500);
      const serializedNotifyHttp = JSON.stringify(consoleErrors[consoleErrors.length - 1]);
      assert.strictEqual(/AIza|gsk_/.test(serializedNotifyHttp), false, 'Secrets must be redacted in _postNotify HTTP error log');

      // Thrown network exception in _postNotify
      env.setFetchHandler(async () => {
        throw new Error('Network failure using AIzaThrownKey111111111 and gsk_ThrownSecret222222222');
      });
      const notifyCatchOk = await X.OpsClient.reportAchievement('בדיקת חריגת רשת', {});
      assert.strictEqual(notifyCatchOk, false);
      const notifyCatchMeta = consoleErrors[consoleErrors.length - 1][1];
      assert.strictEqual(notifyCatchMeta.type, 'achievement');
      assert.strictEqual(notifyCatchMeta.name, 'Error');
      assert.ok(notifyCatchMeta.endpoint.endsWith('/api/notify'));
      const serializedNotifyCatch = JSON.stringify(consoleErrors[consoleErrors.length - 1]);
      assert.strictEqual(/AIza|gsk_/.test(serializedNotifyCatch), false, 'Secrets must be redacted in _postNotify catch error log');
    } finally {
      env.documentMock.querySelector = prevQuerySelector;
      X.GlobalAiAssistant.activeContext = prevAiContext;
      env.sandbox.console.error = prevConsoleError;
      unitMainEl.remove();
      unitViewEl.remove();
      cpHeaderEl.remove();
    }

    results.push('[Gate 13 - v6.6 Pulse 1 OpsClient Context Cleanup & Redacted Error Diagnostics] PASSED');
  }

  // =========================================================================
  // [Gate 14 - v6.6.1 Cloud Gateway Stale-Local-Key 401 Trap Fix & Broken Model Removal]
  // =========================================================================
  {
    const prevOpsControl = env.sandbox.__OPS_CONTROL__;
    const prevConsoleWarn = env.sandbox.console.warn;
    const prevApiConfig = { ...(X.appState.apiConfig || {}) };
    const prevStoredGeminiKey = env.localStorageMock.getItem('gemini_api_key');
    const prevStoredVerifiedGemini = env.localStorageMock.getItem('verified_gemini_model');

    try {
      // 14A: Gateway 503 on gemini-3.5-flash-lite + stale local key 401 must NOT abort Gemini tier;
      // orchestrator must continue through Cloud Gateway and succeed on gemini-3.1-flash-lite.
      const warnMessages = [];
      env.sandbox.console.warn = (...args) => {
        warnMessages.push(args.map((a) => String(a)).join(' '));
      };
      env.localStorageMock.removeItem('verified_gemini_model');
      env.localStorageMock.setItem('gemini_api_key', 'MOCK_STALE_LOCAL_GEM_401');
      X.appState.apiConfig = {
        geminiKey: 'MOCK_STALE_LOCAL_GEM_401',
        groqKey: '',
        openrouterKey: '',
        verifiedGeminiModel: '',
        verifiedGeminiModels: []
      };
      vm.runInContext(
        'window.__OPS_CONTROL__ = { cloudGatewayUrl: "https://gw.example.com", remoteModels: { gemini: ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.5-flash"] } };',
        env.sandbox
      );

      const callSeq = [];
      env.setFetchHandler(async (url, opts = {}) => {
        if (url === 'https://gw.example.com/api/ai') {
          const body = JSON.parse(opts.body || '{}');
          callSeq.push(`gateway:${body.provider}:${body.model}`);
          if (body.provider === 'gemini' && body.model === 'gemini-3.5-flash-lite') {
            return {
              ok: false,
              status: 503,
              async json() {
                return { error: 'Upstream temporarily unavailable' };
              }
            };
          }
          if (body.provider === 'gemini' && body.model === 'gemini-3.1-flash-lite') {
            return {
              ok: true,
              status: 200,
              async json() {
                return { reply: 'הצלחה דרך שער הענן ב-gemini-3.1-flash-lite' };
              }
            };
          }
          return {
            ok: false,
            status: 503,
            async json() {
              return { error: 'Unexpected model call' };
            }
          };
        }
        if (url.includes('generativelanguage.googleapis.com')) {
          callSeq.push('direct:gemini:401');
          return {
            ok: false,
            status: 401,
            async json() {
              return { error: 'API key expired' };
            }
          };
        }
        throw new Error(`Unexpected URL in Gate 14A: ${url}`);
      });

      const gwRecoveryReply = await X.callMultiTierAI('פענח עמוד בדיקה', {
        inlineImages: [{ mimeType: 'image/jpeg', data: 'QUJD' }],
        preferVision: true
      });
      assert.strictEqual(
        gwRecoveryReply,
        'הצלחה דרך שער הענן ב-gemini-3.1-flash-lite',
        'Gemini tier must succeed on gemini-3.1-flash-lite via Cloud Gateway after stale local key 401'
      );
      assert.deepStrictEqual(callSeq, [
        'gateway:gemini:gemini-3.5-flash-lite',
        'direct:gemini:401',
        'gateway:gemini:gemini-3.1-flash-lite'
      ]);
      assert.ok(
        warnMessages.some((m) => /stale local/i.test(m) && /Cloud Gateway/i.test(m)),
        'Expected console.warn explaining stale local key auth error is ignored while Cloud Gateway is active'
      );
      assert.strictEqual(env.sandbox.window.__lastAiChainFailure, null);
    } finally {
      if (typeof prevOpsControl === 'undefined') {
        delete env.sandbox.__OPS_CONTROL__;
      } else {
        env.sandbox.__OPS_CONTROL__ = prevOpsControl;
      }
      env.sandbox.console.warn = prevConsoleWarn;
      X.appState.apiConfig = prevApiConfig;
      if (prevStoredGeminiKey === null) env.localStorageMock.removeItem('gemini_api_key');
      else env.localStorageMock.setItem('gemini_api_key', prevStoredGeminiKey);
      if (prevStoredVerifiedGemini === null) env.localStorageMock.removeItem('verified_gemini_model');
      else env.localStorageMock.setItem('verified_gemini_model', prevStoredVerifiedGemini);
    }

    // 14B: ops_control.json and AIService.openrouterModels exclude degraded nemotron-3-ultra model
    const opsControlV662 = JSON.parse(readRepoFile('ops_control.json'));
    assert.strictEqual(opsControlV662.version, '6.6.5', 'ops_control.json version must be 6.6.5');
    assert.strictEqual(
      opsControlV662.remoteModels.openrouter.includes('nvidia/nemotron-3-ultra-550b-a55b:free'),
      false,
      'ops_control.json must exclude nvidia/nemotron-3-ultra-550b-a55b:free'
    );
    assert.strictEqual(
      X.AIService.openrouterModels.includes('nvidia/nemotron-3-ultra-550b-a55b:free'),
      false,
      'AIService.openrouterModels must exclude nvidia/nemotron-3-ultra-550b-a55b:free'
    );

    results.push('[Gate 14 - v6.6.1 Cloud Gateway Stale-Local-Key 401 Trap Fix & Broken Model Removal] PASSED');
  }

  // =========================================================================
  // [Gate 15 - v6.6.2 Spreadsheet / Adjusted-Balance Multiple-Choice Conversion]
  // =========================================================================
  {
    function makeInteractiveSpreadsheetContainer() {
      const makeClassList = () => {
        const set = new Set();
        return {
          add(...names) { names.forEach((n) => n && set.add(n)); },
          remove(...names) { names.forEach((n) => set.delete(n)); },
          contains(n) { return set.has(n); }
        };
      };
      let html = '';
      let optionButtons = [];
      let hintBtn = null;
      let hintText = null;
      let feedbackEl = null;

      return {
        get innerHTML() { return html; },
        set innerHTML(val) {
          html = String(val || '');
          optionButtons = [];
          const btnMatches = html.matchAll(/<button[^>]*class="[^"]*ss-option-btn[^"]*"[^>]*data-idx="(\d+)"[^>]*>([\s\S]*?)<\/button>/g);
          for (const m of btnMatches) {
            optionButtons.push({
              disabled: false,
              dataset: { idx: m[1] },
              textContent: m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
              classList: makeClassList(),
              onclick: null
            });
          }
          hintBtn = html.includes('ss-hint-btn') ? { onclick: null } : null;
          hintText = html.includes('ss-hint-text') ? { style: { display: 'none' }, textContent: '' } : null;
          feedbackEl = html.includes('ss-feedback-msg') ? { style: { display: 'none' }, className: '', textContent: '' } : null;
        },
        querySelector(sel) {
          if (sel === '.ss-hint-btn') return hintBtn;
          if (sel === '.ss-hint-text') return hintText;
          if (sel === '.ss-feedback-msg') return feedbackEl;
          return null;
        },
        querySelectorAll(sel) {
          if (sel === '.ss-option-btn') return optionButtons;
          return [];
        }
      };
    }

    const origPlaySuccess = env.sandbox.SoundService.playSuccessSound;
    let successSoundCalls = 0;
    env.sandbox.SoundService.playSuccessSound = () => { successSoundCalls += 1; };

    try {
      // 15A: New explicit options + correct_index + explanation spreadsheet_task
      const explicitBlock = {
        type: 'spreadsheet_task',
        title: 'דף התאמה בנקאית — יתרה מתואמת',
        instructions: 'בחר את היתרה המתואמת הנכונה לפי הטבלה.',
        table_data: {
          headers: ['פריט', 'סכום (₪)'],
          rows: [['יתרה לפי דף בנק', '10,000'], ['הפקדה בדרך', '2,500'], ['שיקים שלא נפרעו', '1,200']]
        },
        action_prompt: 'מהי היתרה המתואמת?',
        options: ['10,000 ₪', '11,300 ₪', '12,500 ₪', '8,800 ₪'],
        correct_index: 1,
        explanation: 'יתרה בדף בנק 10,000 + הפקדה בדרך 2,500 - שיקים שלא נפרעו 1,200 = 11,300 ₪.',
        hint: 'מוסיפים הפקדות בדרך ומחסירים שיקים שלא נפרעו.'
      };
      const explicitHost = makeInteractiveSpreadsheetContainer();
      X.renderSpreadsheetBlock(explicitHost, explicitBlock);

      assert.strictEqual(/<input[^>]*type=["']number["']/i.test(explicitHost.innerHTML), false, 'Must render zero <input type="number"> for explicit spreadsheet_task');
      assert.strictEqual(explicitHost.innerHTML.includes('דף התאמה בנקאית'), true, 'Title must remain rendered');
      assert.strictEqual(explicitHost.innerHTML.includes('10,000'), true, 'Table data must remain rendered');
      const explicitBtns = explicitHost.querySelectorAll('.ss-option-btn');
      assert.strictEqual(explicitBtns.length, 4, 'Must render exactly 4 multiple-choice buttons');

      // Hint toggle works
      const hintBtn = explicitHost.querySelector('.ss-hint-btn');
      const hintBox = explicitHost.querySelector('.ss-hint-text');
      assert.ok(hintBtn && hintBox, 'Hint button and text must render when block.hint is present');
      hintBtn.onclick();
      assert.strictEqual(hintBox.style.display, 'block', 'Clicking hint button must show hint');

      // Wrong click gives gentle error without locking buttons
      const fb = explicitHost.querySelector('.ss-feedback-msg');
      explicitBtns[0].onclick();
      assert.strictEqual(fb.style.display, 'block');
      assert.strictEqual(fb.className, 'ss-feedback-msg error');
      assert.strictEqual(explicitBtns[0].classList.contains('wrong'), true);
      assert.strictEqual(explicitBtns.every((b) => !b.disabled), true, 'Wrong click must NOT lock out retries');
      assert.strictEqual(successSoundCalls, 0);

      // Correct click gives green success + explanation + SoundService.playSuccessSound()
      explicitBtns[1].onclick();
      assert.strictEqual(fb.className, 'ss-feedback-msg success');
      assert.strictEqual(explicitBtns[1].classList.contains('correct'), true);
      assert.strictEqual(explicitBtns[0].classList.contains('wrong'), false);
      assert.ok(fb.textContent.includes(explicitBlock.explanation), 'Success feedback must include block.explanation');
      assert.strictEqual(successSoundCalls, 1, 'Correct click must trigger SoundService.playSuccessSound()');

      // 15B: Legacy expected_numeric_answer-only block renders 4 deterministic numeric options & zero <input type="number">
      const legacyBlock = {
        type: 'spreadsheet_task',
        title: 'חישוב יתרת בנק מתואמת',
        instructions: 'חשב את היתרה הסופית.',
        table_data: { headers: ['תיאור', 'סכום (₪)'], rows: [['יתרה', '8,400']] },
        action_prompt: 'מהי היתרה המתואמת?',
        expected_numeric_answer: 8400
      };
      const normLegacyA = X.normalizeSpreadsheetMcq(legacyBlock);
      const normLegacyB = X.normalizeSpreadsheetMcq(legacyBlock);
      assert.deepStrictEqual(normLegacyA, normLegacyB, 'normalizeSpreadsheetMcq must be deterministic');
      assert.strictEqual(normLegacyA.options.length, 4, 'Legacy normalization must produce 4 options');
      assert.strictEqual(new Set(normLegacyA.options).size, 4, 'All 4 normalized options must be distinct');
      assert.ok(normLegacyA.options[normLegacyA.correct_index].includes('8,400'), 'Correct normalized option must contain exact expected numeric answer');

      const legacyHost = makeInteractiveSpreadsheetContainer();
      X.renderSpreadsheetBlock(legacyHost, legacyBlock);
      assert.strictEqual(/<input[^>]*type=["']number["']/i.test(legacyHost.innerHTML), false, 'Must render zero <input type="number"> for legacy spreadsheet_task');
      const legacyBtns = legacyHost.querySelectorAll('.ss-option-btn');
      assert.strictEqual(legacyBtns.length, 4, 'Legacy block must render 4 multiple-choice buttons');
      const legacyFb = legacyHost.querySelector('.ss-feedback-msg');
      const wrongIdx = normLegacyA.correct_index === 0 ? 1 : 0;
      legacyBtns[wrongIdx].onclick();
      assert.strictEqual(legacyFb.className, 'ss-feedback-msg error');
      legacyBtns[normLegacyA.correct_index].onclick();
      assert.strictEqual(legacyFb.className, 'ss-feedback-msg success');
      assert.strictEqual(successSoundCalls, 2);

      // 15C: studyHelpController.js fallback, prompt & sanitizer for spreadsheet_task
      const fallbackExam = X.buildFallbackSummaryExamUnit({ id: 'u_test_15', lesson_title: 'התאמת בנקים' }, 'acc_exam_test_15');
      const fallbackSs = fallbackExam.blocks.find((b) => b && b.type === 'spreadsheet_task');
      assert.ok(fallbackSs, 'Fallback summary exam must include a spreadsheet_task block');
      assert.strictEqual(Array.isArray(fallbackSs.options) && fallbackSs.options.length, 4, 'Fallback spreadsheet_task must include 4 options');
      assert.ok(Number.isInteger(fallbackSs.correct_index) && fallbackSs.correct_index >= 0 && fallbackSs.correct_index < 4, 'Fallback spreadsheet_task must include valid correct_index');
      assert.ok(fallbackSs.options[fallbackSs.correct_index].includes('5,900'), 'Fallback correct option must sync with expected_numeric_answer 5900');
      assert.ok(String(fallbackSs.explanation || '').trim().length > 0, 'Fallback spreadsheet_task must include explanation');

      const shSrc15 = readRepoFile('src/controllers/studyHelpController.js');
      assert.ok(
        /3\.\s*"spreadsheet_task"\s+block[^\n]*"options"[^\n]*"correct_index"[^\n]*"explanation"/.test(shSrc15),
        'Summary exam prompt item 3 must require options, correct_index, and explanation'
      );
      assert.ok(
        /multiple-choice/i.test(shSrc15) && /never free numeric typing/i.test(shSrc15),
        'Summary exam prompt must explicitly forbid free numeric typing'
      );

      // Sanitizer must NOT leak fallback options onto an AI block that only returned expected_numeric_answer
      const aiNumericOnlyBlock = {
        type: 'spreadsheet_task',
        title: 'התאמת בנק של חברת אלפא',
        instructions: 'חשב יתרה מתואמת',
        table_data: { headers: ['פריט', 'סכום (₪)'], rows: [['בנק', '12,000']] },
        action_prompt: 'מהי היתרה המתואמת?',
        expected_numeric_answer: 12000
      };
      const sanitizedNumericOnly = X.sanitizeSummaryExamSpreadsheetBlock(aiNumericOnlyBlock, fallbackSs);
      assert.strictEqual(sanitizedNumericOnly.options.length, 4);
      assert.ok(sanitizedNumericOnly.options[sanitizedNumericOnly.correct_index].includes('12,000'), 'Sanitizer must generate options matching AI expected_numeric_answer');
      assert.notDeepStrictEqual(sanitizedNumericOnly.options, fallbackSs.options, 'Sanitizer must not leak fallback options onto numeric-only AI block');
      assert.strictEqual(sanitizedNumericOnly.explanation, '', 'Sanitizer must not leak fallback explanation onto numeric-only AI block');

      // Sanitizer preserves valid AI options & correct_index (including index 0)
      const aiMcqBlock = {
        type: 'spreadsheet_task',
        title: 'התאמת בנק',
        options: ['7,500 ₪', '8,000 ₪', '8,500 ₪', '9,000 ₪'],
        correct_index: 0,
        explanation: 'הסבר מותאם'
      };
      const sanitizedMcq = X.sanitizeSummaryExamSpreadsheetBlock(aiMcqBlock, fallbackSs);
      assert.deepStrictEqual(sanitizedMcq.options, aiMcqBlock.options);
      assert.strictEqual(sanitizedMcq.correct_index, 0);
      assert.strictEqual(sanitizedMcq.explanation, 'הסבר מותאם');
    } finally {
      env.sandbox.SoundService.playSuccessSound = origPlaySuccess;
    }

    results.push('[Gate 15 - v6.6.2 Spreadsheet / Adjusted-Balance Multiple-Choice Conversion] PASSED');
  }

  // =========================================================================
  // [Gate 16 - v6.6.3 Backend Groq 20B TPM Cap & Feedback Screenshot Attachment]
  // =========================================================================
  {
    const workerSrc66 = readRepoFile('cloud/cloudflare_worker.js');
    const workerUri66 = 'data:text/javascript;base64,' + Buffer.from(workerSrc66, 'utf8').toString('base64');
    const { default: cfWorker66 } = await import(workerUri66);
    const prevFetch66 = globalThis.fetch;

    const capturedGroqBodies = [];
    const capturedWebhookPayloads = [];
    globalThis.fetch = async (url, init = {}) => {
      const urlStr = String(url);
      if (urlStr.includes('api.groq.com')) {
        capturedGroqBodies.push(JSON.parse(init.body || '{}'));
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('script.google.com')) {
        capturedWebhookPayloads.push(JSON.parse(init.body || '{}'));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      throw new Error(`Unexpected fetch in Gate 16: ${urlStr}`);
    };

    try {
      const workerEnv66 = {
        GROQ_API_KEY: 'gsk_mock_worker_66',
        EMAIL_WEBHOOK_URL: 'https://script.google.com/macros/s/mock66/exec',
        WEBHOOK_SECRET: 'mock-secret-66'
      };

      // 16A: forwardGroq caps max_tokens <= 2048 & within 7200 TPM budget for openai/gpt-oss-20b
      const largePrompt = 'שאלה חשבונאית מפורטת '.repeat(800); // ~18,400 chars -> ~6,150+ est prompt tokens
      const groq20bLargeRes = await cfWorker66.fetch(
        new Request('https://gw.example.com/api/ai', {
          method: 'POST',
          headers: { Origin: 'https://oshrikat.github.io', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: 'groq',
            model: 'openai/gpt-oss-20b',
            prompt: largePrompt,
            options: { jsonMode: true, maxTokens: 8192 }
          })
        }),
        workerEnv66
      );
      assert.strictEqual(groq20bLargeRes.status, 200, 'Worker /api/ai gpt-oss-20b large prompt must succeed');
      const body20bLarge = capturedGroqBodies[0];
      const sysLen = body20bLarge.messages[0].content.length;
      const estPrompt20b = Math.ceil((sysLen + largePrompt.length) / 3);
      assert.ok(body20bLarge.max_tokens <= 2048, `gpt-oss-20b max_tokens must be <= 2048, got ${body20bLarge.max_tokens}`);
      assert.ok(
        body20bLarge.max_tokens <= Math.max(512, 7200 - estPrompt20b),
        `gpt-oss-20b max_tokens (${body20bLarge.max_tokens}) must fit within 7200 TPM budget (estPrompt=${estPrompt20b})`
      );

      // Small prompt on gpt-oss-20b with jsonMode + maxTokens 8192 still caps at 2048
      const groq20bSmallRes = await cfWorker66.fetch(
        new Request('https://gw.example.com/api/ai', {
          method: 'POST',
          headers: { Origin: 'https://oshrikat.github.io', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: 'groq',
            model: 'openai/gpt-oss-20b',
            prompt: 'בדיקה קצרה',
            options: { jsonMode: true, maxTokens: 8192 }
          })
        }),
        workerEnv66
      );
      assert.strictEqual(groq20bSmallRes.status, 200);
      assert.strictEqual(capturedGroqBodies[1].max_tokens, 2048, 'gpt-oss-20b small prompt must cap max_tokens at 2048');

      // gpt-oss-120b keeps cap at 4096
      const groq120bRes = await cfWorker66.fetch(
        new Request('https://gw.example.com/api/ai', {
          method: 'POST',
          headers: { Origin: 'https://oshrikat.github.io', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: 'groq',
            model: 'openai/gpt-oss-120b',
            prompt: 'בדיקה ל-120b',
            options: { jsonMode: true, maxTokens: 8192 }
          })
        }),
        workerEnv66
      );
      assert.strictEqual(groq120bRes.status, 200);
      assert.strictEqual(capturedGroqBodies[2].max_tokens, 4096, 'gpt-oss-120b must remain capped at 4096');

      // 16B: Worker /api/notify feedback attachment validation & forwarding
      const validPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
      const validAttachRes = await cfWorker66.fetch(
        new Request('https://gw.example.com/api/notify', {
          method: 'POST',
          headers: { Origin: 'https://oshrikat.github.io', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'feedback',
            title: 'משוב עם צילום מסך',
            details: { category: 'תקלה', message: 'מצורף צילום מסך' },
            attachment: {
              mimeType: 'image/png',
              base64: `data:image/png;base64,${validPngBase64}`,
              filename: '../../my screenshot?.png'
            }
          })
        }),
        workerEnv66
      );
      assert.strictEqual(validAttachRes.status, 200, 'Valid PNG attachment on feedback must return 200');
      assert.strictEqual(capturedWebhookPayloads.length, 1);
      assert.deepStrictEqual(capturedWebhookPayloads[0].attachment, {
        mimeType: 'image/png',
        base64: validPngBase64,
        filename: 'my_screenshot_.png'
      });

      // Unsupported MIME rejected with 400 and not forwarded
      const badMimeRes = await cfWorker66.fetch(
        new Request('https://gw.example.com/api/notify', {
          method: 'POST',
          headers: { Origin: 'https://oshrikat.github.io', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'feedback',
            title: 'קובץ לא נתמך',
            attachment: { mimeType: 'application/pdf', base64: 'JVBERi0xLjQK', filename: 'doc.pdf' }
          })
        }),
        workerEnv66
      );
      assert.strictEqual(badMimeRes.status, 400, 'Unsupported MIME attachment must return 400');
      assert.strictEqual(capturedWebhookPayloads.length, 1, 'Rejected MIME must not call webhook');

      // Oversized base64 (> 2,000,000 chars) rejected with 400 and not forwarded
      const oversizedRes = await cfWorker66.fetch(
        new Request('https://gw.example.com/api/notify', {
          method: 'POST',
          headers: { Origin: 'https://oshrikat.github.io', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'feedback',
            title: 'קובץ גדול מדי',
            attachment: { mimeType: 'image/jpeg', base64: 'A'.repeat(2000001), filename: 'huge.jpg' }
          })
        }),
        workerEnv66
      );
      assert.strictEqual(oversizedRes.status, 400, 'Oversized base64 attachment must return 400');
      assert.strictEqual(capturedWebhookPayloads.length, 1, 'Oversized attachment must not call webhook');

      // No attachment still succeeds and omits attachment field
      const plainFbRes = await cfWorker66.fetch(
        new Request('https://gw.example.com/api/notify', {
          method: 'POST',
          headers: { Origin: 'https://oshrikat.github.io', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'feedback',
            title: 'משוב ללא צילום',
            details: { category: 'כללי', message: 'הכל עובד מעולה' }
          })
        }),
        workerEnv66
      );
      assert.strictEqual(plainFbRes.status, 200, 'Feedback without attachment must return 200');
      assert.strictEqual(capturedWebhookPayloads.length, 2);
      assert.strictEqual('attachment' in capturedWebhookPayloads[1], false, 'attachment field must be omitted when not provided');
    } finally {
      globalThis.fetch = prevFetch66;
    }

    // 16C: Google Apps Script v6.6 attachment decoding, fallback on error & plain feedback
    const gasSrc66 = readRepoFile('cloud/google_apps_script_mail.gs');
    assert.ok(gasSrc66.includes('(v6.6)'), 'GAS header comment must reflect v6.6');

    function createGasSandbox({ throwOnDecode = false } = {}) {
      const sentEmails = [];
      const gasSandbox = {
        PropertiesService: {
          getScriptProperties() {
            return {
              getProperty(k) {
                if (k === 'WEBHOOK_SECRET') return 'mock-secret-66';
                if (k === 'ADMIN_EMAIL') return 'admin@example.com';
                return '';
              }
            };
          }
        },
        ContentService: {
          MimeType: { JSON: 'application/json' },
          createTextOutput(txt) {
            return {
              txt,
              setMimeType() { return { txt }; }
            };
          }
        },
        Utilities: {
          base64Decode(b64) {
            if (throwOnDecode) throw new Error('Simulated base64 decode failure');
            return Array.from(Buffer.from(b64, 'base64'));
          },
          newBlob(bytes, mimeType, filename) {
            return { bytes, mimeType, filename, _isBlob: true };
          }
        },
        MailApp: {
          sendEmail(to, subject, body, options) {
            sentEmails.push({ to, subject, body, options });
          }
        }
      };
      vm.createContext(gasSandbox);
      vm.runInContext(gasSrc66, gasSandbox, { filename: 'cloud/google_apps_script_mail.gs' });
      return { gasSandbox, sentEmails };
    }

    const validPng66 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    const gasAttachCase = createGasSandbox();
    const gasAttachOut = gasAttachCase.gasSandbox.doPost({
      postData: {
        contents: JSON.stringify({
          secret: 'mock-secret-66',
          type: 'feedback',
          title: 'משוב עם תמונה',
          timestamp: '2026-12-26T18:00:00Z',
          pageContext: { track: 'accounting', view: 'view-unit', unitTitle: 'יחידה 3' },
          details: { category: 'תקלה', message: 'הנה צילום של השאלה' },
          attachment: { mimeType: 'image/png', base64: validPng66, filename: 'screen-bug.png' }
        })
      }
    });
    assert.strictEqual(JSON.parse(gasAttachOut.txt).ok, true);
    assert.strictEqual(gasAttachCase.sentEmails.length, 1);
    assert.ok(gasAttachCase.sentEmails[0].body.includes('screen-bug.png'), 'Email body must note attached filename');
    assert.ok(
      gasAttachCase.sentEmails[0].options && Array.isArray(gasAttachCase.sentEmails[0].options.attachments) && gasAttachCase.sentEmails[0].options.attachments.length === 1,
      'GAS must pass attachments array with blob to MailApp.sendEmail'
    );
    assert.strictEqual(gasAttachCase.sentEmails[0].options.attachments[0].mimeType, 'image/png');
    assert.strictEqual(gasAttachCase.sentEmails[0].options.attachments[0].filename, 'screen-bug.png');

    // Fallback when Utilities.base64Decode throws
    const gasFallbackCase = createGasSandbox({ throwOnDecode: true });
    const gasFallbackOut = gasFallbackCase.gasSandbox.doPost({
      postData: {
        contents: JSON.stringify({
          secret: 'mock-secret-66',
          type: 'feedback',
          title: 'משוב עם פענוח שבור',
          details: { category: 'תקלה', message: 'התוכן חשוב מאוד' },
          attachment: { mimeType: 'image/jpeg', base64: 'YWJj', filename: 'broken.jpg' }
        })
      }
    });
    assert.strictEqual(JSON.parse(gasFallbackOut.txt).ok, true, 'Decode failure must still return ok: true');
    assert.strictEqual(gasFallbackCase.sentEmails.length, 1);
    assert.strictEqual(gasFallbackCase.sentEmails[0].options, undefined, 'Fallback email must not pass options.attachments');
    assert.ok(gasFallbackCase.sentEmails[0].body.includes('התוכן חשוב מאוד'), 'Fallback email must preserve learner feedback');
    assert.ok(gasFallbackCase.sentEmails[0].body.includes('לא ניתן היה לפענח'), 'Fallback email must note decode failure');

    // Plain feedback without attachment remains identical (3-arg MailApp.sendEmail)
    const gasPlainCase = createGasSandbox();
    const gasPlainOut = gasPlainCase.gasSandbox.doPost({
      postData: {
        contents: JSON.stringify({
          secret: 'mock-secret-66',
          type: 'feedback',
          title: 'משוב רגיל',
          details: { category: 'כללי', message: 'טקסט בלבד' }
        })
      }
    });
    assert.strictEqual(JSON.parse(gasPlainOut.txt).ok, true);
    assert.strictEqual(gasPlainCase.sentEmails.length, 1);
    assert.strictEqual(gasPlainCase.sentEmails[0].options, undefined, 'Plain feedback must use 3-arg MailApp.sendEmail');
    assert.ok(!gasPlainCase.sentEmails[0].body.includes('צילום מסך'), 'Plain feedback body must not mention attachment');

    results.push('[Gate 16 - v6.6.3 Backend Groq 20B TPM Cap & Feedback Screenshot Attachment] PASSED');
  }

  // =========================================================================
  // [Gate 17 - v6.6.4 Client-Side Screenshot Paste & Upload in Feedback Hub]
  // =========================================================================
  {
    const prevConsoleError17 = env.sandbox.console.error;
    const prevOpsControl17 = env.sandbox.__OPS_CONTROL__;
    const prevSendFeedback17 = X.OpsClient.sendFeedback;
    const prevQuerySelector17 = env.documentMock.querySelector;
    const prevFileReader17 = env.sandbox.FileReader;

    try {
      // 17A: OpsClient.sendFeedback forwards attachment untouched, omits when absent, and redacts raw base64 from console.error
      env.navigatorObj.onLine = true;
      vm.runInContext('window.__OPS_CONTROL__ = { cloudGatewayUrl: "https://gw.example.com" };', env.sandbox);

      const sampleBase64WithKeyLikeToken = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABgsk_FAKEKEYNOTARealKey123456==';
      const sampleAttachment = {
        mimeType: 'image/png',
        base64: sampleBase64WithKeyLikeToken,
        filename: 'paste-bug.png'
      };

      const sentPayloads17 = [];
      env.setFetchHandler(async (url, opts) => {
        if (String(url).endsWith('/api/notify')) {
          sentPayloads17.push(JSON.parse(opts.body));
        }
        return { ok: true, status: 200, async text() { return '{"ok":true}'; }, async json() { return { ok: true }; } };
      });

      const okWithAttach = await X.OpsClient.sendFeedback({
        category: 'משהו לא היה מובן 🤔',
        message: 'מצורף צילום מסך לבדיקה',
        attachment: sampleAttachment
      });
      assert.strictEqual(okWithAttach.ok, true);
      assert.strictEqual(sentPayloads17.length, 1);
      assert.deepStrictEqual(
        sentPayloads17[0].attachment,
        sampleAttachment,
        'OpsClient.sendFeedback must forward attachment base64 untouched (no redactSecretsDeep corruption)'
      );

      const okWithoutAttach = await X.OpsClient.sendFeedback({
        category: 'רעיון לשיפור 💡',
        message: 'משוב טקסטואלי ללא תמונה'
      });
      assert.strictEqual(okWithoutAttach.ok, true);
      assert.strictEqual(sentPayloads17.length, 2);
      assert.strictEqual(
        'attachment' in sentPayloads17[1],
        false,
        'OpsClient.sendFeedback must omit payload.attachment completely when null/omitted'
      );

      // Verify logOpsError never prints raw base64 on HTTP failure
      const consoleErrors17 = [];
      env.sandbox.console.error = (...args) => {
        consoleErrors17.push(args);
      };
      env.setFetchHandler(async () => ({
        ok: false,
        status: 502,
        statusText: 'Bad Gateway',
        async text() {
          return JSON.stringify({ error: 'Upstream webhook error' });
        }
      }));
      const failWithAttach = await X.OpsClient.sendFeedback({
        category: 'משהו לא היה מובן 🤔',
        message: 'כשל שליחה עם צילום מסך',
        attachment: sampleAttachment
      });
      assert.strictEqual(failWithAttach.ok, false);
      assert.ok(consoleErrors17.length >= 1, 'Expected console.error log on sendFeedback HTTP failure');
      const serializedErr17 = JSON.stringify(consoleErrors17[consoleErrors17.length - 1]);
      assert.strictEqual(
        serializedErr17.includes(sampleBase64WithKeyLikeToken),
        false,
        'console.error must NEVER contain raw attachment base64 string'
      );
      const errMeta17 = consoleErrors17[consoleErrors17.length - 1][1];
      assert.deepStrictEqual(JSON.parse(JSON.stringify(errMeta17.attachment)), {
        hasAttachment: true,
        mimeType: 'image/png',
        filename: 'paste-bug.png'
      }, 'console.error must log only safe attachment metadata');

      // 17B: FeedbackHub modal DOM controls, prepareFeedbackImageAttachment, submit forwarding & cleanup
      X.FeedbackHub.init();
      const modalEl17 = env.documentMock.getElementById('learner-feedback-modal');
      assert.ok(modalEl17, 'FeedbackHub modal must exist');
      assert.ok(modalEl17.innerHTML.includes('id="learner-feedback-file-input"'), 'Modal must include hidden file input');
      assert.ok(modalEl17.innerHTML.includes('accept="image/png,image/jpeg,image/webp"'), 'File input must accept PNG/JPEG/WebP');
      assert.ok(modalEl17.innerHTML.includes('id="learner-feedback-attach-btn"'), 'Modal must include attach button');
      assert.ok(modalEl17.innerHTML.includes('📷 צרף צילום מסך (או הדבק Ctrl+V)'), 'Attach button must show expected Hebrew label');
      assert.ok(modalEl17.innerHTML.includes('id="learner-feedback-attachment-preview"'), 'Modal must include preview container');
      assert.ok(modalEl17.innerHTML.includes('id="learner-feedback-attachment-thumb"'), 'Preview must include thumbnail img');
      assert.ok(modalEl17.innerHTML.includes('id="learner-feedback-remove-attachment-btn"') && modalEl17.innerHTML.includes('✕ הסר'), 'Preview must include remove button');

      // Mock FileReader for prepareFeedbackImageAttachment (canvas unavailable fallback)
      const validTinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
      env.sandbox.FileReader = class MockFileReader {
        readAsDataURL(file) {
          this.result = `data:${file.type};base64,${file._mockBase64 || validTinyPng}`;
          if (typeof this.onload === 'function') this.onload();
        }
      };

      const prepared = await X.FeedbackHub.prepareFeedbackImageAttachment({
        name: 'screen cap.png',
        type: 'image/png',
        _mockBase64: validTinyPng
      });
      assert.deepStrictEqual(JSON.parse(JSON.stringify(prepared)), {
        mimeType: 'image/png',
        base64: validTinyPng,
        filename: 'screen_cap.png'
      });

      // Reject unsupported MIME
      let rejectedMime = false;
      try {
        await X.FeedbackHub.prepareFeedbackImageAttachment({ name: 'doc.pdf', type: 'application/pdf' });
      } catch (_err) {
        rejectedMime = true;
      }
      assert.strictEqual(rejectedMime, true, 'prepareFeedbackImageAttachment must reject unsupported MIME');

      // Reject oversized image >= 1,800,000 base64 chars
      let rejectedOversize = false;
      try {
        await X.FeedbackHub.prepareFeedbackImageAttachment({
          name: 'huge.jpg',
          type: 'image/jpeg',
          _mockBase64: 'A'.repeat(1800000)
        });
      } catch (_err) {
        rejectedOversize = true;
      }
      assert.strictEqual(rejectedOversize, true, 'prepareFeedbackImageAttachment must reject base64 >= 1,800,000 chars');

      // Wire submit forwarding & post-success clearing
      const textarea17 = env.documentMock.getElementById('learner-feedback-textarea');
      const submitBtn17 = env.documentMock.getElementById('learner-feedback-submit-btn');
      const previewEl17 = env.documentMock.getElementById('learner-feedback-attachment-preview');
      const thumbEl17 = env.documentMock.getElementById('learner-feedback-attachment-thumb');
      const infoEl17 = env.documentMock.getElementById('learner-feedback-attachment-info');
      assert.ok(textarea17 && submitBtn17 && previewEl17 && thumbEl17 && infoEl17, 'Feedback modal elements must be registered');

      const forwardedFromHub = [];
      X.OpsClient.sendFeedback = async (args) => {
        forwardedFromHub.push(args);
        return { ok: true };
      };

      X.FeedbackHub.openModal({ contextExtra: { source: 'gate_17_test' } });
      X.FeedbackHub._setAttachmentPreview(prepared, modalEl17);
      assert.strictEqual(previewEl17.style.display, 'flex', 'Preview must show when attachment is set');
      assert.ok(infoEl17.textContent.includes('screen_cap.png'), 'Preview info must display filename');
      textarea17.value = 'בדיקת שליחת משוב עם צילום מסך';
      await submitBtn17.onclick();

      assert.strictEqual(forwardedFromHub.length, 1);
      assert.deepStrictEqual(forwardedFromHub[0].attachment, prepared, 'FeedbackHub must pass _pendingAttachment into OpsClient.sendFeedback');
      assert.strictEqual(X.FeedbackHub._pendingAttachment, null, '_pendingAttachment must be cleared after successful send');
      assert.strictEqual(previewEl17.style.display, 'none', 'Preview box must hide after successful send');

      // closeModal() also clears _pendingAttachment and hides preview
      X.FeedbackHub.openModal();
      X.FeedbackHub._setAttachmentPreview(prepared, modalEl17);
      assert.strictEqual(X.FeedbackHub._pendingAttachment.filename, 'screen_cap.png');
      X.FeedbackHub.closeModal();
      assert.strictEqual(X.FeedbackHub._pendingAttachment, null, 'closeModal must clear _pendingAttachment');
      assert.strictEqual(previewEl17.style.display, 'none', 'closeModal must hide preview box');
    } finally {
      env.sandbox.console.error = prevConsoleError17;
      X.OpsClient.sendFeedback = prevSendFeedback17;
      env.documentMock.querySelector = prevQuerySelector17;
      env.sandbox.FileReader = prevFileReader17;
      if (typeof prevOpsControl17 === 'undefined') {
        delete env.sandbox.__OPS_CONTROL__;
      } else {
        env.sandbox.__OPS_CONTROL__ = prevOpsControl17;
      }
    }

    results.push('[Gate 17 - v6.6.4 Client-Side Screenshot Paste & Upload in Feedback Hub] PASSED');
  }

  // =========================================================================
  // [Gate 18 - v6.6.5 English Internal AI Prompts, Deduplicated Lesson System Prompt & Hebrew Output Guardrails]
  // =========================================================================
  {
    const orchSrc18 = readRepoFile('src/services/ai/aiOrchestrator.js');
    const shSrc18 = readRepoFile('src/controllers/studyHelpController.js');
    const aiEvalSrc18 = readRepoFile('src/components/aiEvalBlock.js');
    const journalSrc18 = readRepoFile('src/components/journalGridBlock.js');
    const groqSrc18 = readRepoFile('src/services/ai/groqService.js');

    // 18A: All 5 files contain concise English prompt instructions and explicit Israeli Hebrew output guardrails
    const promptChecks = [
      {
        name: 'aiOrchestrator.js generateLessonWithFallback',
        src: orchSrc18,
        mustInclude: [
          'You are an expert in adaptive pedagogy and cognitive accessibility.',
          'Create a practical learning unit for topic:',
          '100% natural, grammatically correct Israeli Hebrew',
          'ZERO hardcoded personal names'
        ]
      },
      {
        name: 'aiOrchestrator.js askStudyHelper',
        src: orchSrc18,
        mustInclude: [
          'You are a personal AI coach for adaptive learning in the "Study Help" track.',
          'Debit (חובה), Credit (זכות), Journal Entry (פקודת יומן), VAT (מע"מ)'
        ]
      },
      {
        name: 'aiOrchestrator.js generateAccountingSummaryExam',
        src: orchSrc18,
        mustInclude: [
          'You are an empowering adaptive-learning accounting examiner.',
          'Create a practical summary exam with EXACTLY'
        ]
      },
      {
        name: 'aiOrchestrator.js evaluateAccountingExam',
        src: orchSrc18,
        mustInclude: [
          'You are an adaptive-learning accounting exam grader.',
          '("scoreRatio" must be a number from 0 to 1 reflecting answer accuracy.)'
        ]
      },
      {
        name: 'aiOrchestrator.js createDailyStudyCardFromMaterial',
        src: orchSrc18,
        mustInclude: [
          'You are a personal AI coach for adaptive learning in accounting and practical skills.',
          'Organize this material into a calm, clear daily study unit:'
        ]
      },
      {
        name: 'aiOrchestrator.js evaluateSocraticHomeworkStep',
        src: orchSrc18,
        mustInclude: [
          'You are a warm, patient, empowering Socratic learning mentor',
          'If actionType is "hint", "simplify", or "how_to_start"'
        ]
      },
      {
        name: 'aiOrchestrator.js generateHomeworkSummaryExamFromCard',
        src: orchSrc18,
        mustInclude: [
          'Create a NEW practical summary exam (3 to 5 questions)',
          '"open_journal_or_case"'
        ]
      },
      {
        name: 'aiEvalBlock.js renderAiEvalBlock',
        src: aiEvalSrc18,
        mustInclude: [
          'You are a warm, accurate adaptive-learning pedagogical coach.',
          '100% natural, grammatically correct Israeli Hebrew',
          'ZERO hardcoded personal names',
          'Debit (חובה), Credit (זכות)'
        ]
      },
      {
        name: 'journalGridBlock.js renderJournalGridBlock',
        src: journalSrc18,
        mustInclude: [
          'You are a clear, accurate, respectful accounting exercise grader.',
          '100% natural, grammatically correct Israeli Hebrew',
          'ZERO hardcoded personal names',
          '"verdict" MUST be exactly "נכון" or "לא נכון"'
        ]
      },
      {
        name: 'studyHelpController.js completeStudyHelpUnitAndGenerateExam',
        src: shSrc18,
        mustInclude: [
          'You are an expert in designing practical adaptive-learning accounting summary exams.',
          'The learner just completed the daily practice unit:',
          '100% natural, grammatically correct Israeli Hebrew',
          'ZERO hardcoded personal names',
          'never free numeric typing'
        ]
      },
      {
        name: 'groqService.js callGrokAPI default fallback',
        src: groqSrc18,
        mustInclude: [
          'Respond exclusively in 100% natural, grammatically correct Israeli Hebrew',
          'ZERO hardcoded personal names'
        ]
      }
    ];

    for (const check of promptChecks) {
      for (const snippet of check.mustInclude) {
        assert.ok(
          check.src.includes(snippet),
          `Gate 18 missing expected English prompt snippet in ${check.name}: ${snippet}`
        );
      }
    }

    // 18B: buildAdaptationGuidanceBlock runtime output uses concise English (no Hebrew instructions)
    const guidanceSimpler = env.sandbox.buildAdaptationGuidanceBlock({
      askedForSimplerAnalogyCount: 1,
      wrongMcAttemptsCount: 2,
      pace: 'careful_step_by_step',
      challengingTerms: ['חובה וזכות'],
      masteredTerms: ['מע"מ'],
      recentLearnerNotes: ['במילים שלי']
    });
    assert.ok(guidanceSimpler.includes('The learner asked for simpler, more concrete explanations'), 'Adaptation guidance must be in English');
    assert.ok(guidanceSimpler.includes('Terms needing gentle reinforcement'), 'Challenging terms label must be in English');
    assert.ok(guidanceSimpler.includes('Terms already mastered'), 'Mastered terms label must be in English');
    assert.ok(guidanceSimpler.includes("Learner's own phrasing style"), 'Learner notes label must be in English');

    const guidanceDefault = env.sandbox.buildAdaptationGuidanceBlock({
      askedForSimplerAnalogyCount: 0,
      wrongMcAttemptsCount: 0,
      pace: 'normal'
    });
    assert.ok(guidanceDefault.includes('Keep a warm, encouraging, accessible tone'), 'Default adaptation guidance must be in English');

    // 18C: generateLessonWithFallback does NOT duplicate systemInstruction inside the user prompt
    const prevGroqKey18 = env.localStorageMock.getItem('groq_api_key');
    const prevApiConfig18 = JSON.stringify(X.appState.apiConfig || {});
    let capturedLessonBody18 = null;
    try {
      env.localStorageMock.setItem('groq_api_key', 'gsk_gate18_test_key');
      X.appState.apiConfig = { ...(X.appState.apiConfig || {}), groqKey: 'gsk_gate18_test_key' };
      env.setFetchHandler(async (url, options) => {
        if (String(url).includes('api.groq.com')) {
          capturedLessonBody18 = JSON.parse(options.body || '{}');
          return {
            ok: true,
            status: 200,
            async json() {
              return {
                choices: [
                  {
                    message: {
                      content: JSON.stringify({
                        title: 'בדיקה',
                        category: 'כישורי חיים',
                        goal: 'מטרה',
                        trafficLight: 'green',
                        trafficLightDesc: 'ירוק: אפשר להשתמש לבד.',
                        step1_demo: { badPrompt: 'א', badResult: 'ב', goodPrompt: 'ג', goodResult: 'ד' },
                        step2_takeaway: 'סיכום',
                        step3_strategy: { question: 'שאלה', options: [] },
                        step4_mission: { executePrompt: 'פ', doText: 'ע', comprehensionQ: 'מ', comprehensionOpts: [], transferPrompt: 'ה', teachBackText: 'ל' }
                      })
                    }
                  }
                ]
              };
            }
          };
        }
        return { ok: false, status: 503, async text() { return '503'; }, async json() { return {}; } };
      });

      const lessonRes18 = await X.AIService.generateLessonWithFallback('תקציב אישי');
      assert.ok(lessonRes18 && lessonRes18.unit && lessonRes18.unit.title === 'בדיקה', 'generateLessonWithFallback must parse mocked JSON reply');
      assert.ok(capturedLessonBody18 && Array.isArray(capturedLessonBody18.messages), 'Groq request messages must be captured');
      const sysMsg18 = (capturedLessonBody18.messages.find((m) => m.role === 'system') || {}).content || '';
      const usrMsg18 = (capturedLessonBody18.messages.find((m) => m.role === 'user') || {}).content || '';
      assert.ok(sysMsg18.includes('adaptive pedagogy and cognitive accessibility'), 'System message must carry systemInstruction');
      assert.ok(usrMsg18.includes('Create a practical learning unit for topic: תקציב אישי'), 'User message must contain concise topic request');
      assert.strictEqual(usrMsg18.includes('adaptive pedagogy and cognitive accessibility'), false, 'User message must NOT duplicate systemInstruction');
      assert.strictEqual(usrMsg18.includes('Exact JSON schema:'), false, 'User message must NOT duplicate JSON schema');
    } finally {
      if (prevGroqKey18 === null) env.localStorageMock.removeItem('groq_api_key');
      else env.localStorageMock.setItem('groq_api_key', prevGroqKey18);
      X.appState.apiConfig = JSON.parse(prevApiConfig18);
    }

    // 18D: Zero hardcoded personal names inside any converted prompt across all 5 files
    const extractPromptSegments = (source, patterns) => {
      const segments = [];
      for (const re of patterns) {
        const match = source.match(re);
        assert.ok(match, `Gate 18 could not locate prompt block for regex: ${re}`);
        segments.push(match[0]);
      }
      return segments;
    };

    const allConvertedPromptSegments = [
      ...extractPromptSegments(orchSrc18, [
        /async generateLessonWithFallback\([\s\S]*?maxTokens:\s*1500/,
        /async askStudyHelper\([\s\S]*?maxTokens:\s*1200/,
        /async generateAccountingSummaryExam\([\s\S]*?callMultiTierAI\(prompt,/,
        /const evalPrompt = `You are an adaptive-learning accounting exam grader\.[\s\S]*?`;/,
        /async createDailyStudyCardFromMaterial\([\s\S]*?callGeminiAPI\(model,/,
        /async evaluateSocraticHomeworkStep\([\s\S]*?callMultiTierAI\(prompt,/,
        /const prompt = `You are an empowering adaptive-learning accounting examiner\.[\s\S]*?`;/
      ]),
      ...extractPromptSegments(aiEvalSrc18, [
        /const evalPrompt = `You are a warm, accurate adaptive-learning pedagogical coach\.[\s\S]*?`;/
      ]),
      ...extractPromptSegments(journalSrc18, [
        /const evalPrompt = `You are a clear, accurate, respectful accounting exercise grader\.[\s\S]*?`;/
      ]),
      ...extractPromptSegments(shSrc18, [
        /function buildAdaptationGuidanceBlock\(profile\)[\s\S]*?\n\}/,
        /const systemInstruction = `You are an expert in designing practical adaptive-learning accounting summary exams\.[\s\S]*?maxTokens:\s*8192/
      ]),
      ...extractPromptSegments(groqSrc18, [
        /const hebrewSystemGuard = [\s\S]*?;/
      ])
    ];

    for (const seg of allConvertedPromptSegments) {
      assert.strictEqual(/דניאל|\bDaniel\b/i.test(seg), false, `Converted prompt must contain zero hardcoded personal names: ${seg.slice(0, 80)}`);
    }

    // 18E: Legacy test-pinned Hebrew extracted-text prefixes and connectivity pings remain intact
    assert.ok(orchSrc18.includes('טקסט שחולץ מהקובץ:'), 'Gate 2 pinned extracted-text prefix must remain untouched');
    assert.strictEqual((orchSrc18.match(/ענה במילה אחת/g) || []).length, 3, 'Three connectivity ping prompts must remain untouched');

    results.push('[Gate 18 - v6.6.5 English Internal AI Prompts, Deduplicated Lesson System Prompt & Hebrew Output Guardrails] PASSED');
  }

  console.log('================================================================');
  console.log('v6.6.5 FULL SELF-HEALING AUDIT & E2E VERIFICATION SUITE');
  console.log('================================================================');
  for (const line of results) {
    console.log('✅ ' + line);
  }
  console.log('----------------------------------------------------------------');
  console.log(`TOTAL: ${results.length}/18 AUDIT GATES PASSED (100%)`);
  console.log('================================================================');
}

runVerificationSuite().catch((err) => {
  console.error('❌ AUDIT SUITE FAILED:', err);
  process.exit(1);
});
