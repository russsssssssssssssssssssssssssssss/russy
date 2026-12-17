const test = require('node:test');
const assert = require('node:assert/strict');
const { Monitor } = require('../src/monitor');
const { ApiError } = require('../src/lib/http');
const { AuthorizationLostError } = require('../src/oauth/accounts');
const { makeEnv, seedCreator, silent } = require('./helpers');

const T0 = Date.UTC(2026, 5, 1, 12);

function build({ routes = {}, clock } = {}) {
  const state = { time: T0 };
  const env = makeEnv({ routes, clock: clock || (() => state.time) });
  const published = [];
  const lost = [];
  const notifier = {
    publish: async (creator, item) => { published.push({ platform: creator.platform, id: item.id }); return `msg-${published.length}`; },
    authorizationLost: async (creator, reason) => { lost.push({ platform: creator.platform, reason }); },
  };
  const monitor = new Monitor({ ...env, log: silent, notifier, now: () => state.time });
  return { ...env, state, monitor, published, lost };
}

const igMedia = (id, offsetMs) => ({ id, media_type: 'IMAGE', permalink: `https://www.instagram.com/p/${id}/`, media_url: 'https://cdn.example.com/a.jpg', caption: `legenda ${id}`, timestamp: new Date(T0 + offsetMs).toISOString() });

function igRoutes(getMedia) {
  return { 'GET https://graph.facebook.com/v27.0/IGACC1/media': () => ({ body: { data: getMedia() } }) };
}

function approvedInstagram(ctx) {
  seedCreator(ctx.store, 'u1', 'instagram', { monitor_since: T0 });
  ctx.store.saveTokens('u1', 'instagram', { accountId: 'IGACC1', accessToken: 'IGTOKEN-aaaaaaaaaaaa', scopes: [], accessExpiresAt: T0 + 30 * 86_400_000 });
}

test('publicações anteriores à aprovação nunca são anunciadas; novas são, uma vez só', async () => {
  let media = [igMedia('old', -3600_000)];
  const ctx = build({ routes: igRoutes(() => media) });
  approvedInstagram(ctx);
  await ctx.monitor.pollCreators('instagram');
  assert.deepEqual(ctx.published, []);
  media = [igMedia('new1', 60_000), igMedia('old', -3600_000)];
  ctx.state.time = T0 + 120_000;
  await ctx.monitor.pollCreators('instagram');
  await ctx.monitor.pollCreators('instagram');
  assert.deepEqual(ctx.published, [{ platform: 'instagram', id: 'new1' }]);
  assert.equal(ctx.store.getPublication('instagram', 'new1').state, 'sent');
  assert.equal(ctx.store.getCreator('u1', 'instagram').latest_publication_id, 'new1');
});

test('duplicatas: duas execuções simultâneas anunciam o mesmo post uma única vez', async () => {
  const ctx = build({ routes: igRoutes(() => [igMedia('p1', 1000)]) });
  approvedInstagram(ctx);
  ctx.state.time = T0 + 5000;
  const creator = ctx.store.getCreator('u1', 'instagram');
  const item = { id: 'p1', url: 'https://x', publishedAt: T0 + 1000 };
  const results = await Promise.all([ctx.monitor.announce(creator, item), ctx.monitor.announce(creator, item)]);
  assert.deepEqual(results.sort(), [false, true]);
  assert.equal(ctx.published.length, 1);
});

test('duplicatas sobrevivem à reinicialização: o ID anunciado fica no banco', async () => {
  const ctx = build({ routes: igRoutes(() => [igMedia('p1', 1000)]) });
  approvedInstagram(ctx);
  ctx.state.time = T0 + 5000;
  await ctx.monitor.pollCreators('instagram');
  assert.equal(ctx.published.length, 1);
  const again = new Monitor({ ...ctx, log: silent, notifier: { publish: async () => { throw new Error('não deveria anunciar'); } }, now: () => ctx.state.time });
  await again.pollCreators('instagram');
  assert.equal(ctx.published.length, 1);
});

test('falha ao publicar no Discord libera o post para nova tentativa e não o perde', async () => {
  const ctx = build({ routes: igRoutes(() => [igMedia('p1', 1000)]) });
  approvedInstagram(ctx);
  ctx.state.time = T0 + 5000;
  let fail = true;
  ctx.monitor.notifier = { publish: async (creator, item) => { if (fail) throw new Error('Discord fora'); ctx.published.push(item.id); return 'm1'; } };
  await ctx.monitor.pollCreators('instagram');
  assert.equal(ctx.published.length, 0);
  assert.equal(ctx.store.getPublication('instagram', 'p1'), null);
  fail = false;
  await ctx.monitor.pollCreators('instagram');
  assert.deepEqual(ctx.published, ['p1']);
});

test('publicação muito antiga em primeira consulta vira linha de base', async () => {
  const ctx = build({ routes: igRoutes(() => [igMedia('antigo', -86_400_000 * 30)]) });
  seedCreator(ctx.store, 'u1', 'instagram', { monitor_since: T0 - 86_400_000 * 40 });
  ctx.store.saveTokens('u1', 'instagram', { accountId: 'IGACC1', accessToken: 'IGTOKEN-aaaaaaaaaaaa', scopes: [], accessExpiresAt: T0 + 86_400_000 });
  await ctx.monitor.pollCreators('instagram');
  assert.equal(ctx.published.length, 0);
  assert.equal(ctx.store.getPublication('instagram', 'antigo').state, 'baseline');
});

test('TikTok: vídeo novo é anunciado; sem create_time o item não é anunciado na primeira leitura', async () => {
  let videos = [{ id: 't0', share_url: 'https://www.tiktok.com/@a/video/t0' }];
  const ctx = build({ routes: { 'POST https://open.tiktokapis.com/v2/video/list/': () => ({ body: { data: { videos, has_more: false }, error: { code: 'ok' } } }) } });
  seedCreator(ctx.store, 'u2', 'tiktok', { monitor_since: T0 });
  ctx.store.saveTokens('u2', 'tiktok', { accessToken: 'act.AAAAAAAAAAAAAA', refreshToken: 'rft.BBBBBBBBBBBB', scopes: [], accessExpiresAt: T0 + 86_400_000, refreshExpiresAt: T0 + 86_400_000 * 300 });
  await ctx.monitor.pollCreators('tiktok');
  assert.deepEqual(ctx.published, []);
  videos = [{ id: 't1', create_time: Math.floor((T0 + 60_000) / 1000), share_url: 'https://www.tiktok.com/@a/video/t1', title: 'novo' }, ...videos];
  ctx.state.time = T0 + 120_000;
  await ctx.monitor.pollCreators('tiktok');
  assert.deepEqual(ctx.published, [{ platform: 'tiktok', id: 't1' }]);
});

test('autorização perdida (token revogado) notifica o app e não derruba os demais membros', async () => {
  const ctx = build({ routes: igRoutes(() => [igMedia('p1', 1000)]) });
  approvedInstagram(ctx);
  seedCreator(ctx.store, 'u9', 'instagram', { monitor_since: T0, external_id: 'ext-9' });
  ctx.store.saveTokens('u9', 'instagram', { accountId: 'IGACC1', accessToken: 'IGTOKEN-bbbbbbbbbbbb', scopes: [], accessExpiresAt: T0 - 1000 });
  ctx.state.time = T0 + 5000;
  await ctx.monitor.pollCreators('instagram');
  assert.deepEqual(ctx.lost, [{ platform: 'instagram', reason: 'expired' }]);
  assert.deepEqual(ctx.published, [{ platform: 'instagram', id: 'p1' }]);
});

test('falha temporária da API não perde nada: no ciclo seguinte o post é anunciado', async () => {
  let down = true;
  const ctx = build({ routes: { 'GET https://graph.facebook.com/v27.0/IGACC1/media': () => (down ? { status: 503, body: {} } : { body: { data: [igMedia('p1', 1000)] } }) } });
  approvedInstagram(ctx);
  ctx.state.time = T0 + 5000;
  await ctx.monitor.pollCreators('instagram');
  assert.equal(ctx.published.length, 0);
  assert.equal(ctx.store.getCreator('u1', 'instagram').monitoring, 'active');
  down = false;
  await ctx.monitor.pollCreators('instagram');
  assert.equal(ctx.published.length, 1);
});

test('limite de requisições pausa a plataforma e retoma depois', async () => {
  let limited = true;
  const ctx = build({ routes: { 'GET https://graph.facebook.com/v27.0/IGACC1/media': () => (limited ? { status: 429, body: {}, headers: { 'retry-after': '1' } } : { body: { data: [igMedia('p1', 1000)] } }) } });
  approvedInstagram(ctx);
  ctx.state.time = T0 + 5000;
  await ctx.monitor.runPlatform('instagram');
  const calls = ctx.fetchImpl.calls.length;
  limited = false;
  await ctx.monitor.runPlatform('instagram');
  assert.equal(ctx.fetchImpl.calls.length, calls, 'em pausa não consulta');
  ctx.state.time += 11 * 60_000;
  await ctx.monitor.runPlatform('instagram');
  assert.equal(ctx.published.length, 1);
});

test('YouTube: vídeo novo do feed é anunciado uma vez; vídeo conhecido é ignorado', async () => {
  const feed = (id, when) => `<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom"><entry><yt:videoId>${id}</yt:videoId><title>Título ${id}</title><link rel="alternate" href="https://www.youtube.com/watch?v=${id}"/><published>${new Date(when).toISOString()}</published></entry></feed>`;
  let current = feed('vid1', T0 + 60_000);
  const ctx = build({
    routes: {
      'GET https://www.youtube.com/feeds/videos.xml': () => ({ body: current }),
      'GET https://www.googleapis.com/youtube/v3/videos': ({ url }) => ({ body: { items: url.searchParams.get('id').split(',').map((id) => ({ id, snippet: { title: `Título ${id}`, liveBroadcastContent: 'none', thumbnails: { high: { url: 'https://i.ytimg.com/a.jpg' } } } })) } }),
    },
  });
  seedCreator(ctx.store, 'u3', 'youtube', { external_id: 'UC1234567890123456789012', monitor_since: T0 });
  ctx.state.time = T0 + 120_000;
  await ctx.monitor.pollCreators('youtube');
  await ctx.monitor.pollCreators('youtube');
  assert.deepEqual(ctx.published, [{ platform: 'youtube', id: 'vid1' }]);
});

function twitchCtx(stream) {
  const ctx = build({
    routes: {
      'POST https://id.twitch.tv/oauth2/token': { body: { access_token: 'app', expires_in: 100000 } },
      'GET https://api.twitch.tv/helix/streams': () => ({ body: { data: stream.current ? [stream.current] : [] } }),
    },
  });
  ctx.config.twitch.reconnectGraceMs = 5 * 60_000;
  seedCreator(ctx.store, 'u4', 'twitch', { external_id: 'tw1', monitor_since: T0 });
  return ctx;
}

const live = (id, startOffset) => ({ id, user_id: 'tw1', user_login: 'ana', game_name: 'Jazz', title: 'ao vivo', started_at: new Date(T0 + startOffset).toISOString(), thumbnail_url: 'https://cdn/x-{width}x{height}.jpg' });

test('Twitch: live anunciada uma vez, fim registrado e nova live depois é anunciada de novo', async () => {
  const stream = { current: live('s1', 60_000) };
  const ctx = twitchCtx(stream);
  ctx.state.time = T0 + 120_000;
  await ctx.monitor.pollTwitch();
  await ctx.monitor.pollTwitch();
  assert.equal(ctx.published.length, 1);
  stream.current = null;
  ctx.state.time += 60_000;
  await ctx.monitor.pollTwitch();
  assert.ok(ctx.store.getLive('u4', 'twitch').ended_at);
  stream.current = live('s2', 3_600_000);
  ctx.state.time = T0 + 3_700_000;
  await ctx.monitor.pollTwitch();
  assert.deepEqual(ctx.published.map((entry) => entry.id), ['s1', 's2']);
});

test('Twitch: queda e retorno dentro da tolerância não reanuncia', async () => {
  const stream = { current: live('s1', 60_000) };
  const ctx = twitchCtx(stream);
  ctx.state.time = T0 + 120_000;
  await ctx.monitor.pollTwitch();
  stream.current = null;
  ctx.state.time += 30_000;
  await ctx.monitor.pollTwitch();
  stream.current = live('s1b', 60_000);
  ctx.state.time += 30_000;
  await ctx.monitor.pollTwitch();
  assert.equal(ctx.published.length, 1);
});

test('Twitch: live já em andamento antes da aprovação não é anunciada', async () => {
  const stream = { current: live('s0', -3_600_000) };
  const ctx = twitchCtx(stream);
  await ctx.monitor.pollTwitch();
  assert.equal(ctx.published.length, 0);
});

test('rodar o monitor duas vezes ao mesmo tempo na mesma plataforma é bloqueado', async () => {
  let calls = 0;
  const ctx = build({ routes: { 'GET https://graph.facebook.com/v27.0/IGACC1/media': async () => { calls += 1; await new Promise((resolve) => setTimeout(resolve, 20)); return { body: { data: [] } }; } } });
  approvedInstagram(ctx);
  await Promise.all([ctx.monitor.runPlatform('instagram'), ctx.monitor.runPlatform('instagram')]);
  assert.equal(calls, 1);
});
