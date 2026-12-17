const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createWebServer } = require('../src/web/server');
const { makeEnv, seedCreator, silent } = require('./helpers');

async function start(extra = {}) {
  const env = makeEnv(extra.env ? { env: extra.env } : {});
  env.config.port = 0;
  const deauthorized = [];
  const web = createWebServer({
    config: env.config, oauth: env.oauth, store: env.store, providers: env.providers, log: silent,
    onLinked: async () => ({ kind: 'success' }), onDeauthorized: async (...args) => { deauthorized.push(args); },
  });
  await web.listen();
  const base = `http://127.0.0.1:${web.server.address().port}`;
  return { ...env, web, base, deauthorized };
}

const sign = (payload, secret) => {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${crypto.createHmac('sha256', secret).update(body).digest('base64url')}.${body}`;
};

test('páginas públicas: /health, política de privacidade e exclusão de dados respondem com cabeçalhos de segurança', async () => {
  const ctx = await start();
  try {
    for (const path of ['/health', '/privacy', '/data-deletion']) {
      const response = await fetch(ctx.base + path);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    }
    const privacy = await (await fetch(`${ctx.base}/privacy`)).text();
    assert.doesNotMatch(privacy, /access_token|client_secret/i);
    assert.equal((await fetch(`${ctx.base}/inexistente`)).status, 404);
  } finally { await ctx.web.close(); }
});

test('/oauth/start sem ticket válido é recusado e com ticket redireciona definindo cookie HttpOnly', async () => {
  const ctx = await start();
  try {
    assert.equal((await fetch(`${ctx.base}/oauth/start?ticket=invalido`, { redirect: 'manual' })).status, 410);
    const link = ctx.oauth.createLink({ userId: '1', username: 'a', platform: 'instagram' });
    const ticket = new URL(link).searchParams.get('ticket');
    const response = await fetch(`${ctx.base}/oauth/start?ticket=${ticket}`, { redirect: 'manual' });
    assert.equal(response.status, 302);
    assert.match(response.headers.get('location'), /^https:\/\/www\.facebook\.com\/v27\.0\/dialog\/oauth/);
    assert.match(response.headers.get('set-cookie'), /HttpOnly/);
    assert.match(response.headers.get('set-cookie'), /SameSite=Lax/);
  } finally { await ctx.web.close(); }
});

test('/oauth/callback sem cookie do navegador ou com state falso é recusado', async () => {
  const ctx = await start();
  try {
    const response = await fetch(`${ctx.base}/oauth/callback/instagram?code=x&state=${'a'.repeat(43)}`);
    assert.ok([400, 410].includes(response.status));
    assert.equal((await fetch(`${ctx.base}/oauth/callback/desconhecida?code=x&state=y`)).status, 404);
  } finally { await ctx.web.close(); }
});

test('Twitch EventSub: verificação devolve o challenge só com assinatura correta', async () => {
  const ctx = await start();
  try {
    const body = JSON.stringify({ challenge: 'desafio-123' });
    const send = (signatureSecret, type = 'webhook_callback_verification', id = 'id-1', stamp = new Date().toISOString()) => {
      const signature = `sha256=${crypto.createHmac('sha256', signatureSecret).update(id + stamp + body).digest('hex')}`;
      return fetch(`${ctx.base}/webhooks/twitch`, { method: 'POST', body, headers: { 'Twitch-Eventsub-Message-Id': id, 'Twitch-Eventsub-Message-Timestamp': stamp, 'Twitch-Eventsub-Message-Signature': signature, 'Twitch-Eventsub-Message-Type': type } });
    };
    const ok = await send(ctx.config.twitchSecret);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'desafio-123');
    assert.equal((await send('segredo-errado-12345')).status, 403);
    assert.equal((await send(ctx.config.twitchSecret, 'webhook_callback_verification', 'id-2', new Date(Date.now() - 3_600_000).toISOString())).status, 403);
  } finally { await ctx.web.close(); }
});

test('Twitch EventSub: notificação repetida (mesmo ID) dispara a consulta uma única vez', async () => {
  const ctx = await start();
  let triggered = 0;
  ctx.web.onTwitchEvent.handler = async () => { triggered += 1; };
  try {
    const body = JSON.stringify({ subscription: {}, event: {} });
    const stamp = new Date().toISOString();
    const signature = `sha256=${crypto.createHmac('sha256', ctx.config.twitchSecret).update('dup-1' + stamp + body).digest('hex')}`;
    const headers = { 'Twitch-Eventsub-Message-Id': 'dup-1', 'Twitch-Eventsub-Message-Timestamp': stamp, 'Twitch-Eventsub-Message-Signature': signature, 'Twitch-Eventsub-Message-Type': 'notification' };
    assert.equal((await fetch(`${ctx.base}/webhooks/twitch`, { method: 'POST', body, headers })).status, 204);
    assert.equal((await fetch(`${ctx.base}/webhooks/twitch`, { method: 'POST', body, headers })).status, 204);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(triggered, 1);
  } finally { await ctx.web.close(); }
});

test('callback de exclusão do Instagram: assinatura válida devolve url e código; inválida é recusada', async () => {
  const ctx = await start();
  try {
    const good = sign({ algorithm: 'HMAC-SHA256', user_id: '17841' }, 'ig-secret-xxxxxxxx');
    const response = await fetch(`${ctx.base}/data-deletion/instagram`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ signed_request: good }) });
    assert.equal(response.status, 200);
    const json = await response.json();
    assert.match(json.url, /^https:\/\/russy\.example\.com\/data-deletion\?code=/);
    assert.ok(json.confirmation_code);
    assert.deepEqual(ctx.deauthorized, [['instagram', '17841']]);
    const bad = sign({ algorithm: 'HMAC-SHA256', user_id: '1' }, 'outro-segredo');
    const refused = await fetch(`${ctx.base}/data-deletion/instagram`, { method: 'POST', body: new URLSearchParams({ signed_request: bad }) });
    assert.equal(refused.status, 400);
    assert.equal(ctx.deauthorized.length, 1);
  } finally { await ctx.web.close(); }
});

test('limite de taxa: excesso de chamadas OAuth do mesmo IP devolve 429', async () => {
  const ctx = await start();
  try {
    let last = 0;
    for (let index = 0; index < 40; index += 1) last = (await fetch(`${ctx.base}/oauth/start?ticket=x`, { redirect: 'manual' })).status;
    assert.equal(last, 429);
  } finally { await ctx.web.close(); }
});

test('corpo grande demais no webhook é rejeitado', async () => {
  const ctx = await start();
  try {
    const response = await fetch(`${ctx.base}/webhooks/twitch`, { method: 'POST', body: 'x'.repeat(300_000) }).catch(() => ({ status: 413 }));
    assert.ok([413, 403].includes(response.status));
  } finally { await ctx.web.close(); }
});
