const test = require('node:test');
const assert = require('node:assert/strict');
const { createWebServer } = require('../src/web/server');
const { makeEnv, seedCreator, silent } = require('./helpers');

const STAFF = '111111111111111111';
const MEMBER = '222222222222222222';

async function start({ staffIds = [STAFF], userId = STAFF } = {}) {
  const actions = [];
  const env = makeEnv({
    routes: {
      'POST https://discord.com/api/oauth2/token': { body: { access_token: 'discord-access-aaaaaaaa', token_type: 'Bearer' } },
      'POST https://discord.com/api/oauth2/token/revoke': { body: {} },
      'GET https://discord.com/api/users/@me': { body: { id: userId, username: 'staff' } },
    },
  });
  env.config.port = 0;
  env.config.panelSecret = 'panel-secret-for-tests';
  const staff = {
    isStaff: async (id) => staffIds.includes(id),
    list: (filter) => env.store.listCreators(filter),
    approve: async (...args) => { actions.push(['approve', ...args]); return 'Inscrição aprovada.'; },
    decide: async (...args) => { actions.push(['decide', ...args]); return 'Ação concluída.'; },
    voice: async () => [{ id: 'V1', name: 'Sala <b>', stage: false, members: [{ id: '22222', name: 'Ana', muted: false }] }],
    moderate: async (...args) => { actions.push(['mod', ...args]); return 'Feito.'; },
    modHistory: () => env.store.listModActions(10),
    extras: () => env.store.listPendingAccounts(),
    accounts: () => env.store.listAccounts(),
    metrics: () => env.store.panelMetrics(),
    decideExtra: async (...args) => { actions.push(['extra', ...args]); return 'Canal decidido.'; },
    mode: () => 'manual',
  };
  const web = createWebServer({ config: env.config, oauth: env.oauth, store: env.store, providers: env.providers, http: env.http, staff, log: silent, onDeauthorized: async () => {} });
  await web.listen();
  return { ...env, web, actions, base: `http://127.0.0.1:${web.server.address().port}` };
}

const cookieOf = (response, name) => response.headers.getSetCookie().map((item) => item.split(';')[0]).find((item) => item.startsWith(`${name}=`));

async function login(ctx) {
  const first = await fetch(`${ctx.base}/painel`, { redirect: 'manual' });
  const target = new URL(first.headers.get('location'));
  const state = target.searchParams.get('state');
  const callback = await fetch(`${ctx.base}/painel/callback?code=abc&state=${state}`, { redirect: 'manual', headers: { Cookie: cookieOf(first, 'russy_panel_state') } });
  return { first, target, callback, session: cookieOf(callback, 'russy_panel') };
}

test('painel web: sem sessão redireciona para o login do Discord com escopo identify', async () => {
  const ctx = await start();
  try {
    const { first, target } = await login(ctx);
    assert.equal(first.status, 303);
    assert.equal(target.origin + target.pathname, 'https://discord.com/oauth2/authorize');
    assert.equal(target.searchParams.get('scope'), 'identify');
    assert.equal(target.searchParams.get('redirect_uri'), 'https://russy.example.com/painel/callback');
    assert.match(first.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Lax/);
  } finally { await ctx.web.close(); }
});

test('painel web: staff entra, vê pendentes e aprova com token CSRF', async () => {
  const ctx = await start();
  try {
    seedCreator(ctx.store, MEMBER, 'instagram', { status: 'pending', handle: 'bia<script>', username: 'bia' });
    const { callback, session } = await login(ctx);
    assert.equal(callback.status, 303);
    assert.ok(session);
    const html = await (await fetch(`${ctx.base}/painel?status=pending`, { headers: { Cookie: session } })).text();
    assert.match(html, /bia&lt;script&gt;/);
    assert.doesNotMatch(html, /bia<script>/);
    const csrf = /name="csrf" value="([^"]+)"/.exec(html)[1];
    const body = new URLSearchParams({ csrf, action: 'approve', platform: 'instagram', user: MEMBER });
    const done = await fetch(`${ctx.base}/painel/acao`, { method: 'POST', body, redirect: 'manual', headers: { Cookie: session } });
    assert.equal(done.status, 303);
    assert.deepEqual(ctx.actions, [['approve', STAFF, 'instagram', MEMBER]]);
    const bad = await fetch(`${ctx.base}/painel/acao`, { method: 'POST', body: new URLSearchParams({ csrf: 'x', action: 'approve', platform: 'instagram', user: MEMBER }), redirect: 'manual', headers: { Cookie: session } });
    assert.equal(bad.status, 403);
    const noReason = await fetch(`${ctx.base}/painel/acao`, { method: 'POST', body: new URLSearchParams({ csrf, action: 'reject', platform: 'instagram', user: MEMBER }), redirect: 'manual', headers: { Cookie: session } });
    assert.match(noReason.headers.get('location'), /motivo/i);
    assert.equal(ctx.actions.length, 1);
  } finally { await ctx.web.close(); }
});

test('painel web: conta sem cargo de Owner ou Mod é recusada', async () => {
  const ctx = await start({ staffIds: [], userId: MEMBER });
  try {
    const { callback, session } = await login(ctx);
    assert.equal(callback.status, 403);
    assert.equal(session, undefined);
  } finally { await ctx.web.close(); }
});

test('painel web: cookie forjado e state errado são recusados', async () => {
  const ctx = await start();
  try {
    const forged = await fetch(`${ctx.base}/painel`, { redirect: 'manual', headers: { Cookie: `russy_panel=${STAFF}.${Date.now() + 99999999}.falso` } });
    assert.equal(forged.status, 303);
    assert.match(forged.headers.get('location'), /discord\.com/);
    const wrong = await fetch(`${ctx.base}/painel/callback?code=abc&state=errado`, { redirect: 'manual', headers: { Cookie: 'russy_panel_state=outro' } });
    assert.equal(wrong.status, 400);
  } finally { await ctx.web.close(); }
});

test('painel web funciona sem TOKEN_ENCRYPTION_KEY e mostra a variável que falta', async () => {
  const keyless = makeEnv({ env: { TOKEN_ENCRYPTION_KEY: '' } });
  keyless.config.port = 0;
  const on = createWebServer({ config: keyless.config, oauth: keyless.oauth, store: keyless.store, providers: keyless.providers, http: keyless.http, staff: { isStaff: async () => false }, log: silent, onDeauthorized: async () => {} });
  await on.listen();
  try {
    const response = await fetch(`http://127.0.0.1:${on.server.address().port}/painel`, { redirect: 'manual' });
    assert.equal(response.status, 303);
  } finally { await on.close(); }
  const env = makeEnv({ env: { DISCORD_CLIENT_SECRET: '' } });
  env.config.port = 0;
  const web = createWebServer({ config: env.config, oauth: env.oauth, store: env.store, providers: env.providers, http: env.http, staff: {}, log: silent, onDeauthorized: async () => {} });
  await web.listen();
  try {
    const response = await fetch(`http://127.0.0.1:${web.server.address().port}/painel`);
    assert.equal(response.status, 503);
    assert.match(await response.text(), /DISCORD_CLIENT_SECRET/);
  } finally { await web.close(); }
});

test('painel web lista canais extras de YouTube pendentes e decide com CSRF', async () => {
  const ctx = await start();
  try {
    const account = ctx.store.addPendingAccount({ platform: 'youtube', handle: 'extra<b>', externalId: 'UCbbbbbbbbbbbbbbbbbbbbbb', name: 'Extra<b>', profileUrl: 'https://www.youtube.com/@extra', addedBy: MEMBER, followers: 1500, description: 'Jazz' });
    const { session } = await login(ctx);
    const html = await (await fetch(`${ctx.base}/painel`, { headers: { Cookie: session } })).text();
    assert.match(html, /Canais extras de YouTube pendentes/);
    assert.match(html, /Extra&lt;b&gt;/);
    assert.doesNotMatch(html, /Extra<b>/);
    const csrf = /name="csrf" value="([^"]+)"/.exec(html)[1];
    const bad = await fetch(`${ctx.base}/painel/canal`, { method: 'POST', body: new URLSearchParams({ csrf: 'x', id: String(account.id), action: 'approve' }), redirect: 'manual', headers: { Cookie: session } });
    assert.equal(bad.status, 403);
    const ok = await fetch(`${ctx.base}/painel/canal`, { method: 'POST', body: new URLSearchParams({ csrf, id: String(account.id), action: 'approve' }), redirect: 'manual', headers: { Cookie: session } });
    assert.equal(ok.status, 303);
    assert.deepEqual(ctx.actions, [['extra', STAFF, 'approve', String(account.id)]]);
    const invalid = await fetch(`${ctx.base}/painel/canal`, { method: 'POST', body: new URLSearchParams({ csrf, id: 'abc', action: 'approve' }), redirect: 'manual', headers: { Cookie: session } });
    assert.match(invalid.headers.get('location'), /inv/i);
    assert.equal(ctx.actions.length, 1);
  } finally { await ctx.web.close(); }
});

test('painel web novo: visão geral com métricas e páginas de aprovações, canais e atividade', async () => {
  const ctx = await start();
  try {
    seedCreator(ctx.store, MEMBER, 'youtube', { status: 'approved', handle: 'canal', creator_name: 'Canal <i>', followers: 1234 });
    ctx.store.addAccount({ platform: 'twitch', handle: 'russlive', externalId: '9', name: 'RussLive', profileUrl: 'https://www.twitch.tv/russlive', addedBy: STAFF });
    ctx.store.addDecision(MEMBER, 'youtube', 'approved', STAFF, 'ok');
    const { session } = await login(ctx);
    const get = async (path) => (await fetch(`${ctx.base}${path}`, { headers: { Cookie: session } }));
    const home = await get('/painel');
    assert.equal(home.status, 200);
    const html = await home.text();
    for (const text of ['Visão geral', 'Criadores aprovados', 'Divulgações nos últimos 14 dias', 'Situação dos cadastros', 'Por plataforma']) assert.match(html, new RegExp(text), text);
    assert.match(html, /http-equiv="refresh" content="60"/);
    const channels = await (await get('/painel/canais')).text();
    assert.match(channels, /RussLive/);
    assert.match(channels, /Canal &lt;i&gt;/);
    assert.doesNotMatch(channels, /Canal <i>/);
    const activity = await (await get('/painel/atividade')).text();
    assert.match(activity, /Aprovado/);
    const approvals = await (await get('/painel/aprovacoes')).text();
    assert.match(approvals, /Aprovações/);
    assert.equal((await get('/painel/inexistente')).status, 404);
  } finally { await ctx.web.close(); }
});

test('métricas do painel: divulgações por dia, totais por plataforma e curtidas', () => {
  const env = makeEnv();
  seedCreator(env.store, MEMBER, 'youtube', { status: 'approved', handle: 'canal', creator_name: 'Canal', followers: 10 });
  env.store.sql("INSERT INTO publications (platform, publication_id, user_id, state, url, created_at) VALUES ('youtube', 'v1', ?, 'sent', 'https://x/y', ?)").run(MEMBER, Date.now());
  env.store.sql("INSERT INTO publications (platform, publication_id, user_id, state, url, created_at) VALUES ('youtube', 'v0', ?, 'baseline', NULL, ?)").run(MEMBER, Date.now());
  env.store.togglePostLike('m1', 'u1');
  const metrics = env.store.panelMetrics();
  assert.equal(metrics.perDay.length, 14);
  assert.equal(metrics.perDay.at(-1).total, 1);
  assert.equal(metrics.publicationsTotal, 1);
  assert.equal(metrics.publicationsWeek, 1);
  assert.equal(metrics.platformTotals.youtube, 1);
  assert.equal(metrics.likes, 1);
  assert.equal(metrics.top[0].name, 'Canal');
});

test('painel web: página Moderação lista quem está em call e executa ações com CSRF', async () => {
  const ctx = await start();
  try {
    ctx.store.addModAction({ action: 'kick', targetId: '555', actorId: STAFF, reason: 'spam<i>' });
    const { session } = await login(ctx);
    const html = await (await fetch(`${ctx.base}/painel/moderacao`, { headers: { Cookie: session } })).text();
    assert.match(html, /Quem está em call agora/);
    assert.match(html, /Sala &lt;b&gt;/);
    assert.doesNotMatch(html, /Sala <b>/);
    assert.match(html, /spam&lt;i&gt;/);
    const csrf = /name="csrf" value="([^"]+)"/.exec(html)[1];
    const post = (fields) => fetch(`${ctx.base}/painel/mod`, { method: 'POST', body: new URLSearchParams(fields), redirect: 'manual', headers: { Cookie: session } });
    assert.equal((await post({ csrf: 'x', action: 'kick', user: '22222' })).status, 403);
    const ok = await post({ csrf, action: 'move', user: '22222', channel: 'V1', reason: 'teste' });
    assert.equal(ok.status, 303);
    assert.deepEqual(ctx.actions.at(-1), ['mod', STAFF, 'move', { userId: '22222', reason: 'teste', minutes: null, deleteDays: null, channelId: 'V1' }]);
    const invalid = await post({ csrf, action: 'explodir', user: '22222' });
    assert.match(invalid.headers.get('location'), /inv/i);
  } finally { await ctx.web.close(); }
});
