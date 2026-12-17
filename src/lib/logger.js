const secrets = new Set();

const PATTERNS = [
  [/((?:access_token|refresh_token|client_secret|fb_exchange_token|code_verifier|signed_request|code|state|ticket|key)=)[^&\s"']+/gi, '$1[oculto]'],
  [/("(?:access_token|refresh_token|client_secret|code_verifier|signed_request)"\s*:\s*")[^"]+/gi, '$1[oculto]'],
  [/\b(Bearer|Bot|OAuth)\s+[A-Za-z0-9._~+/=|-]{10,}/g, '$1 [oculto]'],
  [/\b(?:IG[A-Za-z]{2}|EAA)[A-Za-z0-9_-]{20,}/g, '[oculto]'],
  [/\b(?:act|rft|clt)\.[A-Za-z0-9!*._-]{10,}/g, '[oculto]'],
];

function registerSecret(value) {
  if (typeof value === 'string' && value.length >= 8) secrets.add(value);
}

function redact(value) {
  let text = value instanceof Error
    ? `${value.name}: ${value.message}${value.code ? ` (${value.code})` : ''}`
    : typeof value === 'string' ? value : JSON.stringify(value);
  text = String(text);
  for (const secret of secrets) text = text.split(secret).join('[oculto]');
  for (const [pattern, replacement] of PATTERNS) text = text.replace(pattern, replacement);
  return text;
}

function write(level, scope, parts) {
  const line = `${new Date().toISOString()} [${scope}] ${parts.map(redact).join(' ')}`;
  console[level](line);
}

function createLogger(scope) {
  return {
    info: (...parts) => write('log', scope, parts),
    warn: (...parts) => write('warn', scope, parts),
    error: (...parts) => write('error', scope, parts),
  };
}

module.exports = { createLogger, redact, registerSecret };
