const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class ApiError extends Error {
  constructor(message, { status = 0, code = null, kind = 'permanent', retryAfterMs = 0 } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
  }
}

function kindFromStatus(status) {
  if (status === 429) return 'rate';
  if (status === 408 || status >= 500) return 'temporary';
  if (status === 401) return 'auth';
  return 'permanent';
}

function retryAfter(response) {
  const value = response.headers.get('retry-after');
  if (value) {
    const seconds = Number(value);
    const wait = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
    return Number.isFinite(wait) ? Math.max(0, wait) : 0;
  }
  const reset = Number(response.headers.get('ratelimit-reset'));
  return reset ? Math.max(0, reset * 1000 - Date.now()) : 0;
}

function createHttp({ fetchImpl = globalThis.fetch, timeoutMs = 15_000, retryDelayMs = 600, maxRetries = 2 } = {}) {
  async function attempt(service, url, options) {
    let response;
    let text;
    try {
      response = await fetchImpl(String(url), { ...options, signal: AbortSignal.timeout(timeoutMs) });
      text = await response.text();
    } catch (error) {
      throw new ApiError(`${service}: falha de rede (${error.name})`, { kind: 'temporary', code: error.name });
    }
    return { response, text };
  }

  async function request(service, url, { classify, retry, raw = false, ...options } = {}) {
    const retries = (retry ?? (!options.method || options.method === 'GET')) ? maxRetries : 0;
    for (let turn = 0; ; turn += 1) {
      try {
        const { response, text } = await attempt(service, url, options);
        if (raw && response.ok) return text;
        let data = null;
        if (text) {
          try {
            data = JSON.parse(text);
          } catch {
            if (response.ok) throw new ApiError(`${service}: resposta inesperada`, { status: response.status, kind: 'temporary' });
          }
        }
        const custom = classify?.(response.status, data);
        if (!response.ok || custom) {
          const { code = null, kind = kindFromStatus(response.status) } = custom || {};
          throw new ApiError(`${service}: HTTP ${response.status}${code ? `, código ${code}` : ''}`, {
            status: response.status, code, kind, retryAfterMs: retryAfter(response),
          });
        }
        return data;
      } catch (error) {
        const transient = error instanceof ApiError && error.kind === 'temporary';
        if (!transient || turn >= retries) throw error;
        await sleep(retryDelayMs * 2 ** turn);
      }
    }
  }

  async function downloadImage(url, maxBytes = 8 * 1024 * 1024) {
    const target = new URL(url);
    if (target.protocol !== 'https:') throw new ApiError('Imagem: protocolo inválido');
    const response = await fetchImpl(target.toString(), { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    const type = (response.headers.get('content-type') || '').split(';')[0].toLowerCase();
    const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[type];
    if (!response.ok || !extension) throw new ApiError('Imagem: conteúdo indisponível', { status: response.status });
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBytes) throw new ApiError('Imagem: arquivo acima do limite');
      chunks.push(Buffer.from(chunk));
    }
    return { buffer: Buffer.concat(chunks), name: `publicacao.${extension}` };
  }

  return { request, downloadImage };
}

module.exports = { ApiError, createHttp, sleep };
