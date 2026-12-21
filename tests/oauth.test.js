const test = require('node:test');
const assert = require('node:assert/strict');
const { OAuthError } = require('../src/oauth/service');
const { AuthorizationLostError } = require('../src/oauth/accounts');
const { redact, registerSecret } = require('../src/lib/logger');
const { makeEnv, seedCreator } = require('./helpers');

const IG = {
  'GET https://graph.facebook.com/v27.0/oauth/access_token': ({ url }) => {
    if (url.searchParams.get('code') !== 'CODIGO123') return { status: 400, body: { error: { message: 'invalid code', type: 'OAuthException', code: 100 } } };
    return { body: { access_token: 'LONGTOKEN-abcdefghijkl', token_type: 'bearer', expires_in: 5183944 } };
  },
  'GET https://graph.facebook.com/v27.0/me/assigned_instagram_accounts': { body: { data: [{ id: '17841' }] } },
  'GET https://graph.facebook.com/v27.0/17841': ({ url }) => (url.searchParams.get('fields') === 'followers_count' ? { body: { followers_count: 640 } } : { body: { id: '17841', username: 'Bia.Music' } }),
};

function startIg(env, ticketUser = { userId: '10', username: 'bia' }) {
  const link = env.oauth.createLink({ ...ticketUser, platform: 'instagram' });
  const ticket = new URL(link).searchParams.get('ticket');
  const { url, browser } = env.oauth.begin(ticket);
  return { ticket, authorize: new URL(url), browser };
}

test('Instagram: URL de autorização usa o login unificado com config_id, código e state', () => {
  const env = makeEnv({ routes: IG });
  const { authorize } = startIg(env);
  assert.equal(authorize.origin + authorize.pathname, 'https://www.facebook.com/v27.0/dialog/oauth');
  assert.equal(authorize.searchParams.get('client_id'), 'igid');
  assert.equal(authorize.searchParams.get('config_id'), 'cfg123');
  assert.equal(authorize.searchParams.get('response_type'), 'code');
  assert.equal(authorize.searchParams.get('override_default_response_type'), 'true');
  assert.equal(authorize.searchParams.get('redirect_uri'), 'https://russy.example.com/oauth/callback/instagram');
  assert.ok(authorize.searchParams.get('state').length >= 40);
});

test('Instagram: callback válido troca o código, descobre a conta compartilhada e entrega o perfil', async () => {
  const env = makeEnv({ routes: IG });
  const { authorize, browser } = startIg(env);
  let received;
  env.oauth.onLinked = async (payload) => { received = payload; return { kind: 'success' }; };
  const query = new URLSearchParams({ code: 'CODIGO123', state: authorize.searchParams.get('state') });
  assert.deepEqual(await env.oauth.complete('instagram', query, browser), { kind: 'success' });
  assert.equal(received.session.user_id, '10');
  assert.equal(received.profile.handle, 'bia.music');
  assert.equal(received.profile.followers, 640);
  assert.equal(received.tokens.accessToken, 'LONGTOKEN-abcdefghijkl');
  assert.equal(received.tokens.accountId, '17841');
  assert.equal(received.profile.externalId, '17841');
  assert.ok(received.tokens.accessExpiresAt > Date.now() + 50 * 86_400_000);
});

test('OAuth: state inválido, reutilizado ou de outro navegador é recusado (CSRF)', async () => {
  const env = makeEnv({ routes: IG });
  env.oauth.onLinked = async () => ({ kind: 'success' });
  const { authorize, browser } = startIg(env);
  const state = authorize.searchParams.get('state');
  await assert.rejects(env.oauth.complete('instagram', new URLSearchParams({ code: 'CODIGO123', state: 'x'.repeat(43) }), browser), { code: 'expired' });
  await assert.rejects(env.oauth.complete('instagram', new URLSearchParams({ code: 'CODIGO123', state }), 'outro-navegador'), { code: 'browser' });
  await assert.rejects(env.oauth.complete('instagram', new URLSearchParams({ code: 'CODIGO123', state }), null), { code: 'browser' });
  await env.oauth.complete('instagram', new URLSearchParams({ code: 'CODIGO123', state }), browser);
  await assert.rejects(env.oauth.complete('instagram', new URLSearchParams({ code: 'CODIGO123', state }), browser), { code: 'expired' });
  await assert.rejects(env.oauth.complete('tiktok', new URLSearchParams({ code: 'c', state }), browser), { code: 'expired' });
});

test('OAuth: link de início vale uma vez e expira', () => {
  let time = 1_000_000;
  const env = makeEnv({ routes: IG, clock: () => time });
  const link = env.oauth.createLink({ userId: '10', username: 'a', platform: 'instagram' });
  const ticket = new URL(link).searchParams.get('ticket');
  env.oauth.begin(ticket);
  assert.throws(() => env.oauth.begin(ticket), OAuthError);
  const second = new URL(env.oauth.createLink({ userId: '11', username: 'b', platform: 'instagram' })).searchParams.get('ticket');
  time += 11 * 60_000;
  assert.throws(() => env.oauth.begin(second), OAuthError);
});

test('OAuth: usuário que negou a autorização recebe "denied" e nada é trocado', async () => {
  const env = makeEnv({ routes: IG });
  const { authorize, browser } = startIg(env);
  const query = new URLSearchParams({ error: 'access_denied', error_reason: 'user_denied', state: authorize.searchParams.get('state') });
  await assert.rejects(env.oauth.complete('instagram', query, browser), { code: 'denied' });
  assert.equal(env.fetchImpl.calls.length, 0);
});

test('Instagram: nenhuma conta compartilhada vira "not_professional" e mais de uma vira "multiple_accounts"', async () => {
  for (const [data, code] of [[[], 'not_professional'], [[{ id: '1' }, { id: '2' }], 'multiple_accounts']]) {
    const env = makeEnv({ routes: { ...IG, 'GET https://graph.facebook.com/v27.0/me/assigned_instagram_accounts': { body: { data } } } });
    env.oauth.onLinked = async () => ({ kind: 'success' });
    const { authorize, browser } = startIg(env);
    await assert.rejects(env.oauth.complete('instagram', new URLSearchParams({ code: 'CODIGO123', state: authorize.searchParams.get('state') }), browser), { code });
  }
});

test('Instagram: código inválido não vincula conta', async () => {
  const env = makeEnv({ routes: IG });
  env.oauth.onLinked = async () => { throw new Error('não deveria vincular'); };
  const { authorize, browser } = startIg(env);
  await assert.rejects(env.oauth.complete('instagram', new URLSearchParams({ code: 'ERRADO', state: authorize.searchParams.get('state') }), browser), { code: 'not_professional' });
});

test('TikTok: URL inclui client_key, escopos e PKCE só quando habilitado; troca envia code_verifier', async () => {
  let exchangeBody;
  const routes = {
    'POST https://open.tiktokapis.com/v2/oauth/token/': ({ options }) => {
      exchangeBody = new URLSearchParams(options.body);
      return { body: { open_id: 'OPEN1', scope: 'user.info.basic,video.list', access_token: 'act.AAAAAAAAAAAA', expires_in: 86400, refresh_token: 'rft.BBBBBBBBBBBB', refresh_expires_in: 31536000, token_type: 'Bearer' } };
    },
    'GET https://open.tiktokapis.com/v2/user/info/': { body: { data: { user: { open_id: 'OPEN1', union_id: 'U1', display_name: 'Caio' } }, error: { code: 'ok', message: '', log_id: 'l' } } },
    'POST https://open.tiktokapis.com/v2/video/list/': { body: { data: { videos: [{ id: '1', share_url: 'https://www.tiktok.com/@caio.tt/video/1' }], has_more: false }, error: { code: 'ok' } } },
  };
  const env = makeEnv({ routes, env: { TIKTOK_USE_PKCE: 'true' } });
  const link = env.oauth.createLink({ userId: '20', username: 'caio', platform: 'tiktok' });
  const { url, browser } = env.oauth.begin(new URL(link).searchParams.get('ticket'));
  const authorize = new URL(url);
  assert.equal(authorize.origin + authorize.pathname, 'https://www.tiktok.com/v2/auth/authorize/');
  assert.equal(authorize.searchParams.get('client_key'), 'ttkey');
  assert.equal(authorize.searchParams.get('scope'), 'user.info.basic,video.list');
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  let profile;
  env.oauth.onLinked = async (payload) => { profile = payload.profile; return { kind: 'success' }; };
  await env.oauth.complete('tiktok', new URLSearchParams({ code: 'abc', scopes: 'user.info.basic,video.list', state: authorize.searchParams.get('state') }), browser);
  const crypto = require('node:crypto');
  assert.equal(crypto.createHash('sha256').update(exchangeBody.get('code_verifier')).digest('hex'), authorize.searchParams.get('code_challenge'));
  assert.equal(exchangeBody.get('redirect_uri'), 'https://russy.example.com/oauth/callback/tiktok');
  assert.equal(profile.externalId, 'OPEN1');
  assert.equal(profile.handle, 'caio.tt');
});

test('TikTok: sem video.list concedido o vínculo é recusado', async () => {
  const routes = { 'POST https://open.tiktokapis.com/v2/oauth/token/': { body: { open_id: 'O', scope: 'user.info.basic', access_token: 'act.AAAAAAAAAAAA', expires_in: 86400, refresh_token: 'rft.B', refresh_expires_in: 31536000 } } };
  const env = makeEnv({ routes });
  await assert.rejects(env.providers.tiktok.exchange({ code: 'c', redirectUri: 'https://x' }), { code: 'scope_missing' });
});

test('Instagram: token sem prazo informado não é tratado como expirado e não é renovado', async () => {
  const time = Date.UTC(2026, 0, 1);
  const env = makeEnv({ clock: () => time + 400 * 86_400_000, routes: {} });
  seedCreator(env.store, '10', 'instagram');
  env.store.saveTokens('10', 'instagram', { accessToken: 'BISU-TOKEN-aaaaaaa', accountId: '17841', scopes: [] });
  const tokens = await env.accounts.valid('10', 'instagram');
  assert.equal(tokens.accessToken, 'BISU-TOKEN-aaaaaaa');
  assert.equal(tokens.accountId, '17841');
  assert.equal(env.fetchImpl.calls.length, 0);
});

test('Instagram: token expirado vira autorização perdida', async () => {
  let time = Date.UTC(2026, 0, 1);
  const env = makeEnv({ clock: () => time, routes: {} });
  seedCreator(env.store, '10', 'instagram');
  env.store.saveTokens('10', 'instagram', { accessToken: 'VELHO-TOKEN-aaaaaaa', accountId: '17841', scopes: [], accessExpiresAt: time + 1000 });
  time += 5000;
  await assert.rejects(env.accounts.valid('10', 'instagram'), (error) => error instanceof AuthorizationLostError && error.state === 'expired');
});

test('TikTok: token perto de expirar é renovado com refresh_token e o novo refresh_token é guardado', async () => {
  let time = Date.UTC(2026, 0, 1);
  let body;
  const env = makeEnv({
    clock: () => time,
    routes: { 'POST https://open.tiktokapis.com/v2/oauth/token/': ({ options }) => { body = new URLSearchParams(options.body); return { body: { open_id: 'O', scope: 'user.info.basic,video.list', access_token: 'act.NOVO-aaaaaaaa', expires_in: 86400, refresh_token: 'rft.NOVO-bbbbbb', refresh_expires_in: 31536000 } }; } },
  });
  seedCreator(env.store, '20', 'tiktok');
  env.store.saveTokens('20', 'tiktok', { accessToken: 'act.VELHO-aaaaaaa', refreshToken: 'rft.VELHO-bbbbbb', scopes: ['video.list'], accessExpiresAt: time + 3_600_000, refreshExpiresAt: time + 30 * 86_400_000 });
  const tokens = await env.accounts.valid('20', 'tiktok');
  assert.equal(body.get('grant_type'), 'refresh_token');
  assert.equal(body.get('refresh_token'), 'rft.VELHO-bbbbbb');
  assert.equal(tokens.refreshToken, 'rft.NOVO-bbbbbb');
});

test('TikTok: autorização revogada (access_token_invalid + refresh recusado) vira AuthorizationLostError', async () => {
  const env = makeEnv({
    routes: {
      'POST https://open.tiktokapis.com/v2/video/list/': { status: 401, body: { error: { code: 'access_token_invalid', message: 'x', log_id: 'l' } } },
      'POST https://open.tiktokapis.com/v2/oauth/token/': { status: 400, body: { error: 'invalid_grant', error_description: 'x', log_id: 'l' } },
    },
  });
  seedCreator(env.store, '20', 'tiktok');
  env.store.saveTokens('20', 'tiktok', { accessToken: 'act.AAAAAAAAAAAA', refreshToken: 'rft.BBBBBBBBBBBB', scopes: ['video.list'], accessExpiresAt: Date.now() + 20 * 3_600_000, refreshExpiresAt: Date.now() + 86_400_000 });
  await assert.rejects(env.accounts.use('20', 'tiktok', (tokens) => env.providers.tiktok.listPublications(tokens)), AuthorizationLostError);
});

test('falha temporária da API tenta de novo e depois funciona; 5xx persistente vira erro temporário', async () => {
  let attempts = 0;
  const env = makeEnv({ routes: { 'GET https://api.twitch.tv/helix/users': () => { attempts += 1; return attempts < 3 ? { status: 503, body: {} } : { body: { data: [{ id: '1', login: 'ana', display_name: 'Ana' }] } }; }, 'POST https://id.twitch.tv/oauth2/token': { body: { access_token: 'app', expires_in: 5000 } } } });
  const users = await env.providers.twitch.findUsers(['ana']);
  assert.equal(users.get('ana').externalId, '1');
  assert.equal(attempts, 3);
  const failing = makeEnv({ routes: { 'GET https://api.twitch.tv/helix/users': { status: 500, body: {} }, 'POST https://id.twitch.tv/oauth2/token': { body: { access_token: 'app', expires_in: 5000 } } } });
  await assert.rejects(failing.providers.twitch.findUsers(['ana']), { kind: 'temporary' });
});

test('logs removem tokens, segredos registrados e parâmetros sensíveis', () => {
  registerSecret('segredo-super-longo-123');
  const text = redact('falha https://x/cb?code=ABC123&state=ZZZ access_token=IGQVJabcdefghijklmnopqrstuv segredo-super-longo-123 Bearer act.abcdefghijklmno');
  for (const leak of ['ABC123', 'ZZZ', 'IGQVJabcdefghijklmnopqrstuv', 'segredo-super-longo-123', 'act.abcdefghijklmno']) assert.equal(text.includes(leak), false, leak);
});
