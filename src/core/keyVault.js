/**
 * Encrypted Cross-Device API Key Vault (`src/core/keyVault.js`)
 * Pure native Web Crypto API (`PBKDF2` + `AES-256-GCM`) with zero external dependencies.
 * Allows transferring API keys safely between computers via a passphrase-encrypted
 * `learning_keys.vault.json` file without exposing raw keys in cloud storage or Git.
 */

const VAULT_FORMAT_V1 = 'ADAPTIVE_LEARNING_VAULT_V1';
const VAULT_ALG = 'AES-256-GCM';
const VAULT_KDF = 'PBKDF2-SHA256';
const VAULT_PBKDF2_ITERATIONS = 150000;

function getWebCrypto() {
  const cryptoObj =
    (typeof globalThis !== 'undefined' && globalThis.crypto) ||
    (typeof window !== 'undefined' && window.crypto) ||
    (typeof self !== 'undefined' && self.crypto) ||
    null;
  if (!cryptoObj || !cryptoObj.subtle || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('דפדפן זה אינו תומך בהצפנת Web Crypto (נדרש HTTPS או localhost).');
  }
  return cryptoObj;
}

function uint8ToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof btoa === 'function') {
    let bin = '';
    for (let i = 0; i < arr.length; i++) {
      bin += String.fromCharCode(arr[i]);
    }
    return btoa(bin);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(arr).toString('base64');
  }
  throw new Error('Base64 encoding unavailable.');
}

function base64ToUint8(b64) {
  const clean = String(b64 || '').trim();
  if (!clean) {
    throw new Error('Empty Base64 payload');
  }
  if (typeof atob === 'function') {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }
  throw new Error('Base64 decoding unavailable.');
}

async function deriveVaultAesKey(webCrypto, passphrase, saltBytes, iterations, usages) {
  const encoder = new TextEncoder();
  const passBytes = encoder.encode(passphrase);
  const baseKey = await webCrypto.subtle.importKey(
    'raw',
    passBytes,
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return webCrypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256'
    },
    baseKey,
    {
      name: 'AES-GCM',
      length: 256
    },
    false,
    usages
  );
}

const KeyVault = {
  FORMAT_VERSION: VAULT_FORMAT_V1,

  /**
   * Encrypts `{ geminiKey, groqKey, openrouterKey }` using native Web Crypto `PBKDF2` + `AES-256-GCM`.
   * @param {{ geminiKey?: string, groqKey?: string, openrouterKey?: string }} keysObj
   * @param {string} passphrase
   * @returns {Promise<{ format: string, alg: string, kdf: string, iterations: number, salt: string, iv: string, ciphertext: string }>}
   */
  async encryptKeysPayload(keysObj, passphrase) {
    if (typeof passphrase !== 'string' || passphrase.length < 4) {
      throw new Error('נא להזין סיסמת מאסטר באורך 4 תווים לפחות.');
    }

    const webCrypto = getWebCrypto();
    const salt = new Uint8Array(16);
    const iv = new Uint8Array(12);
    webCrypto.getRandomValues(salt);
    webCrypto.getRandomValues(iv);

    const payloadObj = {
      geminiKey: String(keysObj?.geminiKey || '').trim(),
      groqKey: String(keysObj?.groqKey || '').trim(),
      openrouterKey: String(keysObj?.openrouterKey || '').trim(),
      exportedAt: new Date().toISOString()
    };

    const plainBytes = new TextEncoder().encode(JSON.stringify(payloadObj));
    const aesKey = await deriveVaultAesKey(
      webCrypto,
      passphrase,
      salt,
      VAULT_PBKDF2_ITERATIONS,
      ['encrypt']
    );

    const cipherBuffer = await webCrypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      plainBytes
    );

    return {
      format: VAULT_FORMAT_V1,
      alg: VAULT_ALG,
      kdf: VAULT_KDF,
      iterations: VAULT_PBKDF2_ITERATIONS,
      salt: uint8ToBase64(salt),
      iv: uint8ToBase64(iv),
      ciphertext: uint8ToBase64(new Uint8Array(cipherBuffer))
    };
  },

  /**
   * Decrypts a vault object (`ADAPTIVE_LEARNING_VAULT_V1`) back into `{ geminiKey, groqKey, openrouterKey }`.
   * Throws `'סיסמת המאסטר שגויה או שהקובץ פגום.'` on wrong passphrase or tampered vault content.
   * @param {object|string} vaultObj
   * @param {string} passphrase
   * @returns {Promise<{ geminiKey: string, groqKey: string, openrouterKey: string }>}
   */
  async decryptKeysPayload(vaultObj, passphrase) {
    if (typeof passphrase !== 'string' || passphrase.length < 4) {
      throw new Error('סיסמת המאסטר שגויה או שהקובץ פגום.');
    }

    try {
      const parsedVault = typeof vaultObj === 'string' ? JSON.parse(vaultObj) : vaultObj;
      if (
        !parsedVault ||
        typeof parsedVault !== 'object' ||
        parsedVault.format !== VAULT_FORMAT_V1 ||
        !parsedVault.salt ||
        !parsedVault.iv ||
        !parsedVault.ciphertext
      ) {
        throw new Error('Invalid vault structure');
      }

      const webCrypto = getWebCrypto();
      const saltBytes = base64ToUint8(parsedVault.salt);
      const ivBytes = base64ToUint8(parsedVault.iv);
      const cipherBytes = base64ToUint8(parsedVault.ciphertext);
      const iterations = Math.max(10000, Number(parsedVault.iterations) || VAULT_PBKDF2_ITERATIONS);

      const aesKey = await deriveVaultAesKey(
        webCrypto,
        passphrase,
        saltBytes,
        iterations,
        ['decrypt']
      );

      const plainBuffer = await webCrypto.subtle.decrypt(
        { name: 'AES-GCM', iv: ivBytes },
        aesKey,
        cipherBytes
      );

      const plainText = new TextDecoder().decode(plainBuffer);
      const decryptedObj = JSON.parse(plainText);

      return {
        geminiKey: String(decryptedObj?.geminiKey || '').trim(),
        groqKey: String(decryptedObj?.groqKey || '').trim(),
        openrouterKey: String(decryptedObj?.openrouterKey || '').trim()
      };
    } catch (_err) {
      throw new Error('סיסמת המאסטר שגויה או שהקובץ פגום.');
    }
  }
};

if (typeof window !== 'undefined') {
  window.KeyVault = KeyVault;
}
if (typeof globalThis !== 'undefined') {
  globalThis.KeyVault = KeyVault;
}
