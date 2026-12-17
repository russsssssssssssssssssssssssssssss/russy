const crypto = require('node:crypto');

const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function parseKey(value) {
  if (!value) return null;
  const text = value.trim();
  const key = /^[0-9a-f]{64}$/i.test(text) ? Buffer.from(text, 'hex') : Buffer.from(text, 'base64');
  if (key.length !== 32) {
    throw new Error('TOKEN_ENCRYPTION_KEY precisa ter 32 bytes (64 caracteres hexadecimais ou base64).');
  }
  return key;
}

class TokenVault {
  constructor(key) {
    this.key = key;
  }

  get fingerprint() {
    return crypto.createHmac('sha256', this.key).update('russy-key-fingerprint').digest('hex').slice(0, 24);
  }

  derive(label) {
    return crypto.createHmac('sha256', this.key).update(`russy:${label}`).digest('hex');
  }

  encrypt(value, context) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(context));
    const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return ['v1', iv, cipher.getAuthTag(), body]
      .map((part) => (Buffer.isBuffer(part) ? part.toString('base64url') : part))
      .join('.');
  }

  decrypt(payload, context) {
    const [version, iv, tag, body] = String(payload).split('.');
    if (version !== 'v1' || !iv || !tag || !body) throw new Error('Registro criptografado inválido.');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, Buffer.from(iv, 'base64url'), { authTagLength: 16 });
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    const text = Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]);
    return JSON.parse(text.toString('utf8'));
  }
}

function parseSignedRequest(signedRequest, appSecrets) {
  const [signature, payload] = String(signedRequest || '').split('.', 2);
  if (!signature || !payload) return null;
  const received = Buffer.from(signature, 'base64url');
  const valid = appSecrets.filter(Boolean).some((secret) => {
    const expected = crypto.createHmac('sha256', secret).update(payload).digest();
    return expected.length === received.length && crypto.timingSafeEqual(expected, received);
  });
  if (!valid) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return String(data.algorithm || '').toUpperCase() === 'HMAC-SHA256' ? data : null;
  } catch {
    return null;
  }
}

function pkcePair(encoding = 'hex') {
  const verifier = randomToken(48);
  const challenge = crypto.createHash('sha256').update(verifier).digest(encoding);
  return { verifier, challenge };
}

module.exports = { TokenVault, parseKey, parseSignedRequest, pkcePair, randomToken, safeEqual, sha256 };
