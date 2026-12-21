const http = require('node:http');
const crypto = require('node:crypto');
const { RateLimiter } = require('../lib/rateLimiter');
const { parseSignedRequest, randomToken, safeEqual } = require('../lib/crypto');
const { OAuthError } = require('../oauth/service');
const { PLATFORMS } = require('../platforms');
const { deletionPage, layout, messagePage, privacyPage } = require('./pages');
const { createPanel } = require('./panel');

const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=31536000',
};

const COOKIE = 'russy_oauth';

function readBody(request, limit = 65_536) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('grande'), { status: 413 }));
        request.destroy();
      } else chunks.push(chunk);
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

function cookieValue(request) {
  const match = String(request.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`));
  return match ? match.slice(COOKIE.length + 1) : null;
}

function createWebServer({ admin = null, apply = null, config, oauth, store, providers, http: client, staff, log, onLinked, onDeauthorized, now = Date.now }) {
  const limiter = new RateLimiter({ limit: 30, windowMs: 60_000, now });
  const webhookLimiter = new RateLimiter({ limit: 600, windowMs: 60_000, now });
  const twitchSecret = () => config.twitchSecret;
  const onTwitchEvent = { handler: null };
  const panel = createPanel({ config, http: client, staff, log, now });
  const panelLimiter = new RateLimiter({ limit: 120, windowMs: 60_000, now });

  function send(response, status, body, type = 'text/html; charset=utf-8', extra = {}) {
    response.writeHead(status, { 'Content-Type': type, ...HEADERS, ...extra });
    response.end(body);
  }

  const page = (response, status, key, extra = {}) => send(response, status, messagePage(key), undefined, extra);
  const clientIp = (request) => String(request.headers['x-forwarded-for'] || request.socket.remoteAddress || '').split(',').pop().trim();
  const clearCookie = `${COOKIE}=; Path=/oauth; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

  async function handleOAuth(request, response, url) {
    if (!limiter.allow(`oauth:${clientIp(request)}`)) return page(response, 429, 'ratelimit');
    if (url.pathname === '/oauth/start') {
      const { url: target, browser } = oauth.begin(url.searchParams.get('ticket'));
      return send(response, 302, '', 'text/plain', {
        Location: target,
        'Set-Cookie': `${COOKIE}=${browser}; Path=/oauth; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
      });
    }
    const platform = url.pathname.split('/')[3];
    if (!PLATFORMS[platform]?.needsAuthorization && !providers[platform]?.identityOnly) return page(response, 404, 'notfound');
    const result = await oauth.complete(platform, url.searchParams, cookieValue(request));
    return page(response, 200, result?.kind || 'success', { 'Set-Cookie': clearCookie });
  }

  async function handleDeletion(request, response) {
    const body = new URLSearchParams((await readBody(request)).toString('utf8'));
    const secrets = [config.instagram.metaAppSecret, config.instagram.clientSecret];
    const data = parseSignedRequest(body.get('signed_request'), secrets);
    if (!data?.user_id) return send(response, 400, JSON.stringify({ error: 'invalid_request' }), 'application/json');
    await onDeauthorized('instagram', String(data.user_id));
    const code = randomToken(18);
    store.addDeletionRequest(code, 'instagram');
    return send(response, 200, JSON.stringify({ url: `${config.publicUrl}/data-deletion?code=${code}`, confirmation_code: code }), 'application/json');
  }

  async function handleDeauthorize(request, response) {
    const body = new URLSearchParams((await readBody(request)).toString('utf8'));
    const data = parseSignedRequest(body.get('signed_request'), [config.instagram.metaAppSecret, config.instagram.clientSecret]);
    if (!data?.user_id) return send(response, 400, '{}', 'application/json');
    await onDeauthorized('instagram', String(data.user_id), { deleteData: false });
    return send(response, 200, '{}', 'application/json');
  }

  async function handleTwitch(request, response) {
    if (!webhookLimiter.allow('twitch')) return send(response, 429, '');
    const secret = twitchSecret();
    const raw = await readBody(request, 262_144);
    const id = request.headers['twitch-eventsub-message-id'];
    const timestamp = request.headers['twitch-eventsub-message-timestamp'];
    const signature = request.headers['twitch-eventsub-message-signature'];
    if (!secret || !id || !timestamp || !signature) return send(response, 403, '');
    const age = Math.abs(now() - Date.parse(timestamp));
    const expected = `sha256=${crypto.createHmac('sha256', secret).update(id + timestamp).update(raw).digest('hex')}`;
    if (!Number.isFinite(age) || age > 10 * 60_000 || !safeEqual(expected, signature)) return send(response, 403, '');
    let payload;
    try {
      payload = JSON.parse(raw.toString('utf8'));
    } catch {
      return send(response, 400, '');
    }
    const type = request.headers['twitch-eventsub-message-type'];
    if (type === 'webhook_callback_verification') return send(response, 200, String(payload.challenge || ''), 'text/plain');
    if (type === 'notification') {
      if (store.registerWebhookMessage(id)) {
        const handler = onTwitchEvent.handler;
        if (handler) setImmediate(() => handler(payload).catch((error) => log.error('Evento Twitch não processado:', error)));
      }
      return send(response, 204, '');
    }
    return send(response, 204, '');
  }

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      const { method } = request;
      if (url.pathname === '/painel' || url.pathname.startsWith('/painel/')) {
        if (!panelLimiter.allow(`panel:${clientIp(request)}`)) return page(response, 429, 'ratelimit');
        return await panel.handle(request, response, url, readBody);
      }
      if (admin && config.admin.enabled && (url.pathname === '/admin' || url.pathname.startsWith('/admin/'))) {
        if (!panelLimiter.allow(`admin:${clientIp(request)}`)) return page(response, 429, 'ratelimit');
        return await admin.handle(request, response, url, readBody);
      }
      if (apply && url.pathname.startsWith('/apply/')) return await apply.handle(request, response, url, readBody);
      if (url.pathname === '/health') return send(response, 200, '{"status":"ok"}', 'application/json');
      if (method === 'GET' && url.pathname === '/privacy') return send(response, 200, privacyPage(config.privacyContact));
      if (method === 'GET' && url.pathname === '/data-deletion') {
        const code = url.searchParams.get('code');
        const known = code && store.getDeletionRequest(code);
        const extra = known ? `<p>✅ Solicitação concluída / Request completed.<br><small>${code.replace(/[^\w-]/g, '')}</small></p>` : '';
        return send(response, 200, deletionPage(config.privacyContact, extra));
      }
      if (method === 'POST' && url.pathname === '/data-deletion/instagram') return await handleDeletion(request, response);
      if (method === 'POST' && url.pathname === '/deauthorize/instagram') return await handleDeauthorize(request, response);
      if (method === 'POST' && url.pathname === '/webhooks/twitch') return await handleTwitch(request, response);
      if (method === 'GET' && (url.pathname === '/oauth/start' || /^\/oauth\/callback\/[a-z]+$/.test(url.pathname))) return await handleOAuth(request, response, url);
      const verification = config.tiktok;
      if (method === 'GET' && verification.verificationFile && url.pathname === `/${verification.verificationFile}` && verification.verificationContent) {
        return send(response, 200, verification.verificationContent, 'text/plain; charset=utf-8');
      }
      return page(response, 404, 'notfound');
    } catch (error) {
      if (error instanceof OAuthError) return page(response, error.code === 'expired' ? 410 : 400, error.code, { 'Set-Cookie': clearCookie });
      if (error.status === 413) return send(response, 413, '');
      log.error('Falha no servidor web:', error);
      return send(response, 500, layout('Erro', '<p>Erro interno. Tente novamente mais tarde.</p>'));
    }
  });
  server.headersTimeout = 15_000;
  server.requestTimeout = 20_000;

  return {
    server,
    onTwitchEvent,
    listen: () => new Promise((resolve) => server.listen(config.port, '0.0.0.0', () => resolve(server))),
    close: () => new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections?.(); }),
  };
}

module.exports = { createWebServer };
