const test = require('node:test');
const assert = require('node:assert/strict');
const { createMusic, detectGenres, trackKey, parseOverrides } = require('../src/music');
const { createMusicProviders } = require('../src/integrations/music');
const { makeEnv, silent } = require('./helpers');

const HOUR = 3_600_000;

const track = (title, artist, extra = {}) => ({ title, artist, album: 'Álbum', image: 'https://img.example/c.jpg', explicit: false, links: { deezer: `https://www.deezer.com/track/${title}` }, source: 'Deezer', ...extra });

function build({ names = { J1: 'jazz-classical', B1: 'bossa-nova' }, env = {}, lastfm, deezer, spotify, staff = ['STAFFER'], describeLink = async () => null, logs = null, guild = {} } = {}) {
  const clock = { now: 2_000_000_000 };
  const parts = makeEnv({ clock: () => clock.now, env: { MUSIC_CHANNEL_IDS: Object.keys(names).join(','), ...env } });
  const posts = [];
  const channels = new Map(Object.entries(names).map(([id, name]) => [id, {
    id, name, guildId: 'G',
    send: async (payload) => { posts.push({ id, payload }); return { id: `MSG${posts.length}` }; },
  }]));
  const members = { SHARER: new Set(['1583916581761851473']), NASH: new Set(['1579852404268998797']), PLAIN: new Set(['OUTRO']), MEMBER1: new Set(['1576437682911977633', '1581528118122782790']), MEMBER2: new Set(['1576437682911977633']) };
  const client = { channels: { fetch: async (id) => channels.get(id) || null }, guilds: { fetch: async () => ({ ...guild, members: { fetch: async (id) => (members[id] ? { roles: { cache: members[id] } } : null) } }) }, on() {} };
  const providers = {
    lastfm: lastfm || { enabled: false, topTracks: async () => [] },
    deezer: deezer || { enabled: true, playlistTracks: async () => [], findTrack: async () => null },
    spotify: spotify || { enabled: false, byGenre: async () => [], findTrack: async () => null },
    describeLink,
  };
  const music = createMusic({
    client, config: parts.config, store: parts.store, providers, isStaff: async (id) => staff.includes(id), logs, log: silent,
    now: () => clock.now, random: () => 0.3, pause: async () => {},
  });
  return { ...parts, music, posts, clock, channels, client };
}

const embedOf = (post) => post.payload.embeds[0].data;
const ONE = { MUSIC_PER_CHANNEL: '1' };

test('gênero: reconhece pelo nome do canal, sem acento, com emoji e com vários gêneros', () => {
  assert.deepEqual(detectGenres('🎷│jazz-classical'), ['jazz', 'classical']);
  assert.deepEqual(detectGenres('🎻・clássica'), ['classical']);
  assert.deepEqual(detectGenres('rock-metal'), ['rock', 'metal']);
  assert.deepEqual(detectGenres('samba-e-pagode'), ['samba', 'pagode']);
  assert.deepEqual(detectGenres('latin-mpb'), ['latin', 'mpb']);
  assert.deepEqual(detectGenres('bossa-nova'), ['bossa']);
  assert.deepEqual(detectGenres('geral'), []);
  assert.deepEqual(detectGenres('prog-rocket'), []);
});

test('gênero: MUSIC_GENRE_OVERRIDES é lido com validação e ignora entradas inválidas', () => {
  const map = parseOverrides(['12345678:jazz+blues', 'abc:jazz', '99999999:inexistente', '55555555:rap']);
  assert.deepEqual([...map.entries()], [['12345678', ['jazz', 'blues']], ['55555555', ['rap']]]);
});

test('chave da faixa ignora acento, parênteses, remaster e artistas convidados', () => {
  assert.equal(trackKey('Garota de Ipanema (Remastered 2020)', 'Tom Jobim'), trackKey('Garota de Ipanema', 'Tom Jobim, Vinicius'));
  assert.notEqual(trackKey('Outra', 'Tom Jobim'), trackKey('Garota de Ipanema', 'Tom Jobim'));
});

test('ciclo: posta a lista por canal com embed pt/en, links e sem menções', async () => {
  const env = build({ env: ONE, deezer: { enabled: true, playlistTracks: async () => [track('So What', 'Miles Davis')], findTrack: async () => null } });
  const result = await env.music.cycle();
  assert.equal(result.posted.length, 2);
  assert.equal(env.posts.length, 2);
  const embed = embedOf(env.posts[0]);
  assert.match(embed.title, /DESCOBERTA MUSICAL/);
  assert.match(embed.description, /So What/);
  assert.match(embed.description, /Miles Davis/);
  assert.match(embed.description, /Sugestões de/);
  assert.match(embed.description, /picks for the community/);
  assert.deepEqual(env.posts[0].payload.allowedMentions, { parse: [] });
  assert.match(embed.description, /\(https:\/\/www\.deezer\.com\//);
  assert.match(embed.description, /\(https:\/\/www\.youtube\.com\/results\?search_query=/);
  assert.doesNotMatch(embed.description, /\(http:\/\//);
});

test('ciclo: 40 faixas por canal em 4 mensagens de 10, sem repetir faixa e com no máximo 2 por artista', async () => {
  let page = 0;
  const pool = () => Array.from({ length: 50 }, (_, index) => track(`Faixa ${page * 50 + index}`, `Artista ${Math.floor((page * 50 + index) / 2)}`));
  const env = build({ names: { J1: 'jazz' }, deezer: { enabled: true, playlistTracks: async () => pool(page++), findTrack: async () => null } });
  const result = await env.music.cycle();
  assert.equal(result.posted.length, 40);
  assert.equal(env.posts.length, 4);
  assert.equal(env.store.musicCount('J1'), 40);
  assert.equal(new Set(result.posted.map((item) => `${item.artist}|${item.title}`)).size, 40);
  for (const post of env.posts) assert.equal((embedOf(post).description.match(/^\*\*\d+\. /gm) || []).length, 10);
  assert.ok(embedOf(env.posts[0]).description.length < 4096);
});

test('ciclo: pool pequeno posta o que houver e relata o que faltou', async () => {
  const env = build({ names: { J1: 'jazz' }, deezer: { enabled: true, playlistTracks: async () => [track('Misty', 'Erroll Garner'), track('So What', 'Miles Davis')], findTrack: async () => null } });
  const result = await env.music.cycle();
  assert.equal(result.posted.length, 2);
  assert.match(result.failed[0].why, /só 2 de 40/);
});

test('ciclo: respeita o intervalo de 10 min e volta a postar depois', async () => {
  let call = 0;
  const env = build({ names: { J1: 'jazz' }, env: ONE, deezer: { enabled: true, playlistTracks: async () => [track(`Faixa ${call += 1}`, `Artista ${call}`)], findTrack: async () => null } });
  await env.music.cycle();
  env.clock.now += 5 * 60_000;
  await env.music.cycle();
  assert.equal(env.posts.length, 1);
  env.clock.now += 6 * 60_000;
  await env.music.cycle();
  assert.equal(env.posts.length, 2);
});

test('histórico: nunca repete a mesma faixa no canal, nem versão remasterizada, nem em ciclos seguintes', async () => {
  const pool = [track('Take Five', 'Dave Brubeck'), track('Blue in Green', 'Miles Davis'), track('Take Five (Remastered)', 'Dave Brubeck'), track('Misty', 'Erroll Garner')];
  const env = build({ names: { J1: 'jazz' }, deezer: { enabled: true, playlistTracks: async () => pool, findTrack: async () => null } });
  const first = await env.music.cycle({ force: true });
  assert.equal(first.posted.length, 3);
  const second = await env.music.cycle({ force: true });
  assert.equal(second.posted.length, 0);
  assert.equal(env.store.musicCount('J1'), 3);
});

test('explícito: bloqueado por padrão, inclusive quando a fonte não informa; permitido com MUSIC_ALLOW_EXPLICIT', async () => {
  const pool = [track('Suja', 'Artista A', { explicit: true }), track('Incerta', 'Artista B', { explicit: null }), track('Limpa', 'Artista C', { explicit: false })];
  const blocked = build({ names: { R1: 'rap' }, deezer: { enabled: true, playlistTracks: async () => pool, findTrack: async () => null } });
  const result = await blocked.music.cycle();
  assert.equal(result.posted[0].title, 'Limpa');
  const allowed = build({ names: { R1: 'rap' }, env: { MUSIC_ALLOW_EXPLICIT: 'true' }, deezer: { enabled: true, playlistTracks: async () => [pool[0]], findTrack: async () => null } });
  assert.equal((await allowed.music.cycle()).posted[0].title, 'Suja');
});

test('explícito: faixa sem flag é confirmada pela busca complementar antes de postar', async () => {
  const unknown = { ...track('Sem flag', 'Artista Z', { explicit: null }), links: { lastfm: 'https://www.last.fm/music/x' }, source: 'Last.fm' };
  const spotify = { enabled: true, byGenre: async () => [], findTrack: async () => track('Sem flag', 'Artista Z', { explicit: false, links: { spotify: 'https://open.spotify.com/track/1' }, source: 'Spotify' }) };
  const env = build({ names: { R1: 'rap' }, lastfm: { enabled: true, topTracks: async () => [unknown] }, spotify });
  const result = await env.music.cycle();
  assert.equal(result.posted.length, 1);
  assert.match(embedOf(env.posts[0]).description, /\(https:\/\/open\.spotify\.com\/track\/1\)/);
});

test('explícito: busca complementar que revela conteúdo explícito bloqueia a faixa', async () => {
  const unknown = { ...track('Duvidosa', 'Artista Y', { explicit: null }), source: 'Last.fm', links: { lastfm: 'https://www.last.fm/music/y' } };
  const deezer = { enabled: true, playlistTracks: async () => [], findTrack: async () => track('Duvidosa', 'Artista Y', { explicit: true }) };
  const env = build({ names: { R1: 'rap' }, lastfm: { enabled: true, topTracks: async () => [unknown] }, deezer });
  const result = await env.music.cycle();
  assert.equal(result.posted.length, 0);
  assert.equal(result.failed.length, 1);
  assert.equal(env.posts.length, 0);
});

test('fontes: Last.fm fora do ar não impede a recomendação pelo Deezer', async () => {
  const env = build({
    names: { J1: 'jazz' },
    lastfm: { enabled: true, topTracks: async () => { throw new Error('Last.fm indisponível'); } },
    deezer: { enabled: true, playlistTracks: async () => [track('Misty', 'Erroll Garner')], findTrack: async () => null },
  });
  assert.equal((await env.music.cycle()).posted.length, 1);
});

test('fontes: todas indisponíveis registra falha e não posta nada', async () => {
  const boom = async () => { throw new Error('fora do ar'); };
  const env = build({ names: { J1: 'jazz' }, deezer: { enabled: true, playlistTracks: boom, findTrack: boom } });
  const result = await env.music.cycle();
  assert.equal(result.posted.length, 0);
  assert.equal(result.failed.length, 1);
  assert.equal(env.posts.length, 0);
});

test('canal com gênero não reconhecido ou inexistente é ignorado e relatado, sem postar', async () => {
  const env = build({ names: { X1: 'geral', J1: 'jazz' }, env: { MUSIC_CHANNEL_IDS: 'X1,J1,GONE' }, deezer: { enabled: true, playlistTracks: async () => [track('Misty', 'Erroll Garner')], findTrack: async () => null } });
  const result = await env.music.cycle();
  assert.equal(result.posted.length, 1);
  assert.equal(result.skipped.filter((item) => ['X1', 'GONE'].includes(item.id)).length, 2);
  assert.match(result.skipped.map((item) => item.why).join(' '), /MUSIC_GENRE_OVERRIDES/);
  assert.match(await env.music.statusText(), /gênero não reconhecido/);
});

test('MUSIC_GENRE_OVERRIDES define o gênero de um canal com nome não reconhecido', async () => {
  const seen = [];
  const env = build({
    names: { X1: 'geral' }, env: { MUSIC_CHANNEL_IDS: '12345678', MUSIC_GENRE_OVERRIDES: '12345678:blues', MUSIC_PER_CHANNEL: '1' },
    deezer: { enabled: true, playlistTracks: async (term) => { seen.push(term); return [track('Crossroads', 'Cream')]; }, findTrack: async () => null },
  });
  env.channels.set('12345678', { id: '12345678', name: 'geral', guildId: 'G', send: async (payload) => { env.posts.push({ id: '12345678', payload }); return { id: 'M' }; } });
  assert.equal((await env.music.cycle()).posted.length, 1);
  assert.ok(seen.length >= 1 && seen.every((term) => term === 'blues'));
});

test('canal de outro servidor nunca recebe postagem', async () => {
  const env = build({ names: { J1: 'jazz' }, deezer: { enabled: true, playlistTracks: async () => [track('Misty', 'Erroll Garner')], findTrack: async () => null } });
  env.channels.get('J1').guildId = 'OUTRO';
  const result = await env.music.cycle();
  assert.equal(result.posted.length, 0);
  assert.equal(env.posts.length, 0);
});

test('canal com vários gêneros alterna entre eles a cada recomendação', async () => {
  const terms = [];
  const env = build({
    names: { J1: 'jazz-classical' }, env: { MUSIC_PER_CHANNEL: '4' },
    deezer: { enabled: true, playlistTracks: async (term) => { terms.push(term); return [track(`T ${terms.length}`, `A ${terms.length}`)]; }, findTrack: async () => null },
  });
  const result = await env.music.cycle({ force: true });
  assert.deepEqual([...new Set(terms)].sort(), ['classical music', 'jazz']);
  assert.deepEqual(new Set(result.posted.map((item) => item.genre)), new Set(['jazz', 'classical']));
  assert.equal(result.posted.length, 4);
});

test('ciclo simultâneo é recusado enquanto outro está em andamento', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const env = build({ names: { J1: 'jazz' }, deezer: { enabled: true, playlistTracks: async () => { await gate; return [track('Misty', 'Erroll Garner')]; }, findTrack: async () => null } });
  const first = env.music.cycle();
  const second = await env.music.cycle();
  assert.equal(second.busy, true);
  release();
  assert.equal((await first).posted.length, 1);
});

test('comandos: só Staff, resposta efêmera e sem menções', async () => {
  const env = build({ deezer: { enabled: true, playlistTracks: async () => [track('Misty', 'Erroll Garner')], findTrack: async () => null } });
  const replies = [];
  const interaction = (userId, name, channel = null) => ({
    isChatInputCommand: () => true, commandName: name, guildId: 'G', user: { id: userId }, options: { getChannel: () => channel },
    deferReply: async (payload) => replies.push(['defer', payload]), editReply: async (payload) => replies.push(['reply', payload]),
  });
  await env.music.onCommand(interaction('NINGUEM', 'music-recommend'));
  assert.match(replies.at(-1)[1].content, /Somente a Staff/);
  assert.equal(env.posts.length, 0);
  await env.music.onCommand(interaction('STAFFER', 'music-recommend', { id: 'B1' }));
  assert.equal(env.posts.length, 1);
  assert.equal(env.posts[0].id, 'B1');
  assert.deepEqual(replies.at(-1)[1].allowedMentions, { parse: [] });
  await env.music.onCommand(interaction('STAFFER', 'music-status'));
  assert.match(replies.at(-1)[1].content, /Recomendações musicais/);
  assert.ok(replies[0][1].flags);
});

test('status: informa fontes configuradas sem expor chaves', async () => {
  const env = build({ env: { LASTFM_API_KEY: 'lastfm-key-secret-123456', SPOTIFY_CLIENT_ID: 'sid', SPOTIFY_CLIENT_SECRET: 'sec-secret-123456' }, lastfm: { enabled: true, topTracks: async () => [] }, spotify: { enabled: true, byGenre: async () => [], findTrack: async () => null } });
  const text = await env.music.statusText();
  assert.match(text, /Last\.fm: chave configurada/);
  assert.match(text, /Spotify: credenciais configuradas/);
  assert.match(text, /Explícitas: bloqueadas/);
  assert.doesNotMatch(text, /secret-123456/);
});

test('provedores: Last.fm, Deezer e Spotify interpretam respostas simuladas e filtram URLs que não são https', async () => {
  const calls = [];
  const routes = {
    'GET https://ws.audioscrobbler.com/2.0/': ({ url }) => { calls.push(url.searchParams.get('tag')); return { body: { tracks: { track: [{ name: 'Blue Train', artist: { name: 'John Coltrane' }, url: 'https://www.last.fm/music/John+Coltrane/_/Blue+Train' }, { name: 'Sem artista' }, { name: 'Link ruim', artist: { name: 'X' }, url: 'http://inseguro' }] } } }; },
    'GET https://api.deezer.com/search/playlist': { body: { data: [{ id: 7, nb_tracks: 80 }, { id: 8, nb_tracks: 3 }] } },
    'GET https://api.deezer.com/playlist/7/tracks': { body: { data: [{ title: 'So What', title_short: 'So What', artist: { name: 'Miles Davis' }, album: { title: 'Kind of Blue', cover_big: 'https://cdn.example/c.jpg' }, link: 'https://www.deezer.com/track/1', explicit_lyrics: false }, { title: 'Sem link', artist: { name: 'Y' }, link: 'http://x' }] } },
    'POST https://accounts.spotify.com/api/token': { body: { access_token: 'tok', expires_in: 3600 } },
    'GET https://api.spotify.com/v1/search': ({ options }) => ({ body: { tracks: { items: [{ name: 'Blue in Green', artists: [{ name: 'Miles Davis' }], album: { name: 'Kind of Blue', images: [{ url: 'https://i.scdn.co/x' }] }, explicit: false, external_urls: { spotify: 'https://open.spotify.com/track/abc' }, auth: options.headers.Authorization }] } } }),
  };
  const env = makeEnv({ routes, env: { LASTFM_API_KEY: 'lastfm-key-123456', SPOTIFY_CLIENT_ID: 'sid', SPOTIFY_CLIENT_SECRET: 'sec-secret-123456' } });
  const providers = createMusicProviders(env.config, env.http);
  const fm = await providers.lastfm.topTracks('jazz', 2);
  assert.equal(fm.length, 2);
  assert.equal(fm[0].links.lastfm, 'https://www.last.fm/music/John+Coltrane/_/Blue+Train');
  assert.equal(fm[1].links.lastfm, null);
  const dz = await providers.deezer.playlistTracks('jazz', () => 0);
  assert.equal(dz.length, 2);
  assert.equal(dz[0].explicit, false);
  assert.equal(dz[1].links.deezer, null);
  const sp = await providers.spotify.byGenre('jazz', 0);
  assert.equal(sp[0].links.spotify, 'https://open.spotify.com/track/abc');
  assert.equal(sp[0].explicit, false);
  const tokenCalls = env.fetchImpl.calls.filter((call) => call.key.startsWith('POST https://accounts.spotify.com'));
  assert.equal(tokenCalls.length, 1);
  assert.match(tokenCalls[0].options.headers.Authorization, /^Basic /);
  await providers.spotify.findTrack('Blue in Green', 'Miles Davis');
  assert.equal(env.fetchImpl.calls.filter((call) => call.key.startsWith('POST https://accounts.spotify.com')).length, 1);
});

test('provedores: erro do Deezer em corpo 200 e erro do Last.fm viram falha tratada', async () => {
  const routes = {
    'GET https://api.deezer.com/search/playlist': { body: { error: { type: 'Exception', code: 4 } } },
    'GET https://ws.audioscrobbler.com/2.0/': { body: { error: 10, message: 'Invalid API key' } },
  };
  const env = makeEnv({ routes, env: { LASTFM_API_KEY: 'lastfm-key-123456' } });
  const providers = createMusicProviders(env.config, env.http);
  await assert.rejects(providers.deezer.playlistTracks('jazz'), (error) => error.name === 'ApiError' && error.kind === 'rate');
  await assert.rejects(providers.lastfm.topTracks('jazz'), (error) => error.name === 'ApiError' && error.kind === 'permanent');
});

test('provedores: Spotify e Last.fm ficam desligados sem credenciais e o Deezer público segue ligado', () => {
  const env = makeEnv({ env: { LASTFM_API_KEY: '', SPOTIFY_CLIENT_ID: '', SPOTIFY_CLIENT_SECRET: '' } });
  const providers = createMusicProviders(env.config, env.http);
  assert.equal(providers.lastfm.enabled, false);
  assert.equal(providers.spotify.enabled, false);
  assert.equal(providers.deezer.enabled, true);
});

test('provedores: Spotify com limite de requisições pausa novas chamadas', async () => {
  let hits = 0;
  const routes = {
    'POST https://accounts.spotify.com/api/token': { body: { access_token: 'tok', expires_in: 3600 } },
    'GET https://api.spotify.com/v1/search': () => { hits += 1; return { status: 429, headers: { 'retry-after': '1' }, body: {} }; },
  };
  const env = makeEnv({ routes, env: { SPOTIFY_CLIENT_ID: 'sid', SPOTIFY_CLIENT_SECRET: 'sec-secret-123456' } });
  const providers = createMusicProviders(env.config, env.http);
  await assert.rejects(providers.spotify.byGenre('jazz'));
  const before = hits;
  await assert.rejects(providers.spotify.byGenre('jazz'), /pausa/);
  assert.equal(hits, before);
});

test('/musica-enviar: Creators, Secretariat e o cargo autorizado postam o link; os outros não', async () => {
  const found = { title: 'So What', artist: 'Miles Davis', image: 'https://img.example/c.jpg', links: { deezer: 'https://www.deezer.com/track/1' }, source: 'Deezer' };
  let count = 0;
  const env = build({ names: { J1: 'jazz' }, describeLink: async () => ({ ...found, title: `So What ${count += 1}` }) });
  assert.match(await env.music.share('PLAIN', 'https://www.deezer.com/track/1', 'J1'), /Somente Creators/);
  assert.match(await env.music.share('NINGUEM', 'https://www.deezer.com/track/1', 'J1'), /Somente Creators/);
  assert.equal(env.posts.length, 0);
  assert.match(await env.music.share('SHARER', 'https://www.deezer.com/track/1', 'J1'), /Postado em <#J1>/);
  assert.match(await env.music.share('NASH', 'https://www.deezer.com/track/1', 'J1'), /Postado/);
  assert.equal(env.posts.length, 2);
  assert.match(embedOf(env.posts[0]).description, /So What/);
  assert.deepEqual(env.posts[0].payload.allowedMentions, { parse: [] });
  assert.match(await env.music.share('SHARER', 'https://www.deezer.com/track/1', 'OUTRO'), /canal de música/);
});

test('/musica-enviar: link não reconhecido ou falha da fonte não posta nada', async () => {
  const none = build({ names: { J1: 'jazz' }, describeLink: async () => null });
  assert.match(await none.music.share('SHARER', 'https://exemplo.com/x', 'J1'), /Link não reconhecido/);
  const broken = build({ names: { J1: 'jazz' }, describeLink: async () => { throw new Error('fora do ar'); } });
  assert.match(await broken.music.share('SHARER', 'https://www.deezer.com/track/1', 'J1'), /Não consegui ler/);
  assert.equal(none.posts.length + broken.posts.length, 0);
});

test('describeLink: Deezer, Spotify e YouTube viram faixa; http e outros sites são recusados', async () => {
  const routes = {
    'GET https://api.deezer.com/track/77': { body: { title: 'So What', artist: { name: 'Miles Davis' }, album: { title: 'Kind of Blue', cover_big: 'https://img.example/k.jpg' }, link: 'https://www.deezer.com/track/77', explicit_lyrics: false } },
    'GET https://open.spotify.com/oembed': { body: { title: 'Blue in Green', thumbnail_url: 'https://img.example/s.jpg' } },
    'GET https://www.youtube.com/oembed': { body: { title: 'Take Five', author_name: 'Dave Brubeck', thumbnail_url: 'https://img.example/y.jpg' } },
  };
  const env = makeEnv({ routes });
  const providers = createMusicProviders(env.config, env.http);
  const dz = await providers.describeLink('https://www.deezer.com/br/track/77?utm=1');
  assert.deepEqual([dz.title, dz.artist, dz.links.deezer], ['So What', 'Miles Davis', 'https://www.deezer.com/track/77']);
  const sp = await providers.describeLink('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=abc');
  assert.equal(sp.title, 'Blue in Green');
  assert.equal(sp.links.spotify, 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC');
  const yt = await providers.describeLink('https://youtu.be/dQw4w9WgXcQ');
  assert.deepEqual([yt.title, yt.artist, yt.links.youtube], ['Take Five', 'Dave Brubeck', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ']);
  assert.equal(await providers.describeLink('http://www.deezer.com/track/77'), null);
  assert.equal(await providers.describeLink('https://evil.example/track/77'), null);
  assert.equal(await providers.describeLink('não é link'), null);
});

const likeInteraction = (env, post, index, userId) => {
  const rows = post.payload.components.map((row) => ({ components: row.components.map((button) => ({ customId: button.data.custom_id })) }));
  const updates = [];
  return {
    updates, isButton: () => true, isStringSelectMenu: () => false, guildId: 'G', user: { id: userId },
    customId: rows.flatMap((row) => row.components)[index].customId,
    message: { components: rows, embeds: [{ ...post.payload.embeds[0].data }] },
    update: async (payload) => { updates.push(payload); }, reply: async (payload) => { updates.push(payload); }, deferUpdate: async () => {},
  };
};

test('curtidas: um botão por mensagem, alterna por usuário e a contagem aparece no fim da lista', async () => {
  const env = build({ names: { J1: 'jazz' }, deezer: { enabled: true, playlistTracks: async () => [track('Misty', 'Erroll Garner'), track('So What', 'Miles Davis'), track('Blue in Green', 'Bill Evans')], findTrack: async () => null } });
  await env.music.cycle();
  const post = env.posts[0];
  assert.equal(post.payload.components.length, 1);
  assert.equal(post.payload.components[0].components.length, 1);
  assert.match(embedOf(post).description, /Curtidas: \*\*0\*\*$/);
  const first = likeInteraction(env, post, 0, 'MEMBER1');
  await env.music.onComponent(first);
  assert.match(first.updates[0].embeds[0].data.description, /Curtidas: \*\*1\*\*$/);
  const second = likeInteraction(env, post, 0, 'MEMBER2');
  await env.music.onComponent(second);
  assert.match(second.updates[0].embeds[0].data.description, /Curtidas: \*\*2\*\*$/);
  const ids = [trackKey('Misty', 'Erroll Garner'), trackKey('So What', 'Miles Davis'), trackKey('Blue in Green', 'Bill Evans')].map((key) => env.store.musicId('J1', key));
  assert.ok(ids.every((id) => env.store.musicLikeCount(id) === 2));
  const off = likeInteraction(env, post, 0, 'MEMBER1');
  await env.music.onComponent(off);
  assert.match(off.updates[0].embeds[0].data.description, /Curtidas: \*\*1\*\*$/);
  assert.ok(ids.every((id) => env.store.musicLikeCount(id) === 1));
});

test('painel: só quem tem o cargo Membro escolhe canais, a escolha é salva e o log vai para os admins', async () => {
  const notices = [];
  const env = build({ names: { J1: 'jazz', B1: 'bossa-nova' }, logs: { notice: async (entry) => notices.push(entry) } });
  const select = (userId, values) => {
    const replies = [];
    return { replies, isButton: () => false, isStringSelectMenu: () => true, customId: 'music:panel:select', guildId: 'G', user: { id: userId }, values, reply: async (payload) => replies.push(payload) };
  };
  const stranger = select('PLAIN', ['J1']);
  await env.music.onComponent(stranger);
  assert.match(stranger.replies[0].content, /cargo Membro/);
  assert.deepEqual(env.store.musicSubsOf('PLAIN'), []);
  const ok = select('MEMBER1', ['J1', 'GONE']);
  await env.music.onComponent(ok);
  assert.deepEqual(env.store.musicSubsOf('MEMBER1'), ['J1']);
  assert.match(ok.replies[0].content, /<#J1>/);
  assert.match(notices[0].description, /MEMBER1/);
  assert.match(notices[0].description, /1576437682911977633/);
  await env.music.onComponent(select('MEMBER1', ['B1']));
  assert.deepEqual(env.store.musicSubsOf('MEMBER1'), ['B1']);
  const off = { replies: [], isButton: () => true, isStringSelectMenu: () => false, customId: 'music:panel:off', guildId: 'G', user: { id: 'MEMBER1' }, reply: async function reply(payload) { this.replies.push(payload); } };
  await env.music.onComponent(off);
  assert.deepEqual(env.store.musicSubsOf('MEMBER1'), []);
  assert.match(notices.at(-1).title, /desativadas/);
  const on = { ...off, replies: [], customId: 'music:panel:on' };
  await env.music.onComponent(on);
  assert.deepEqual([...env.store.musicSubsOf('MEMBER1')].sort(), ['B1', 'J1']);
  assert.match(on.replies[0].content, /<#J1>/);
});

test('painel: /musica-painel publica uma vez e depois edita a mesma mensagem', async () => {
  const env = build({ names: { J1: 'jazz', B1: 'bossa-nova' } });
  const panel = { id: 'PANEL', guildId: 'G', send: async (payload) => { panel.sent.push(payload); return { id: 'MSG1' }; }, sent: [], edited: [], messages: { fetch: async (id) => (id === 'MSG1' ? { edit: async (payload) => panel.edited.push(payload) } : null) } };
  env.channels.set('PANEL', panel);
  assert.match(await env.music.publishPanel('PANEL'), /publicado/);
  assert.match(await env.music.publishPanel('PANEL'), /atualizado/);
  assert.equal(panel.sent.length, 1);
  assert.equal(panel.edited.length, 1);
  assert.equal(panel.sent[0].components.length, 1);
  const buttons = panel.sent[0].components[0].components;
  assert.deepEqual(buttons.map((item) => item.data.custom_id), ['music:panel:on', 'music:panel:off']);
  assert.deepEqual(buttons.map((item) => item.data.emoji.name), ['🔔', '🔕']);
  assert.deepEqual(buttons.map((item) => item.data.style), [3, 4]);
});

test('marcação: só quem escolheu o canal é marcado, uma vez por rodada; sem inscritos não marca ninguém', async () => {
  const env = build({ names: { J1: 'jazz', B1: 'bossa-nova' }, deezer: { enabled: true, playlistTracks: async () => Array.from({ length: 25 }, (_, index) => track(`F${index}`, `A${Math.floor(index / 2)}`)), findTrack: async () => null } });
  env.store.musicSetSubs('MEMBER1', ['J1'], ['J1', 'B1']);
  env.store.musicSetSubs('MEMBER2', ['J1'], ['J1', 'B1']);
  await env.music.cycle();
  const jazz = env.posts.filter((post) => post.id === 'J1');
  const bossa = env.posts.filter((post) => post.id === 'B1');
  assert.equal(jazz[0].payload.content, '<@MEMBER1> <@MEMBER2>');
  assert.deepEqual(jazz[0].payload.allowedMentions.users, ['MEMBER1', 'MEMBER2']);
  assert.ok(jazz.slice(1).every((post) => !post.payload.content));
  assert.ok(bossa.every((post) => !post.payload.content));
});

test('marcação: MUSIC_PING_ROLE_ID marca o cargo inteiro na primeira mensagem da rodada', async () => {
  const env = build({ names: { J1: 'jazz' }, env: { MUSIC_PING_ROLE_ID: '1576437682911977633', MUSIC_PER_CHANNEL: '1' }, deezer: { enabled: true, playlistTracks: async () => [track('Misty', 'Erroll Garner')], findTrack: async () => null } });
  await env.music.cycle();
  assert.equal(env.posts[0].payload.content, '<@&1576437682911977633>');
  assert.deepEqual(env.posts[0].payload.allowedMentions.roles, ['1576437682911977633']);
});

test('envio falho não deixa a faixa marcada como vista', async () => {
  const env = build({ names: { J1: 'jazz' }, env: { MUSIC_PER_CHANNEL: '1' }, deezer: { enabled: true, playlistTracks: async () => [track('Misty', 'Erroll Garner')], findTrack: async () => null } });
  env.channels.get('J1').send = async () => { throw new Error('Missing Access'); };
  const result = await env.music.cycle();
  assert.equal(result.failed.length, 1);
  assert.equal(env.store.musicCount('J1'), 0);
});

test('mensagens de música: sem emojis em título, linhas, botões e painel', async () => {
  const env = build({ names: { J1: 'jazz', B1: 'bossa-nova' }, deezer: { enabled: true, playlistTracks: async () => [track('Misty', 'Erroll Garner')], findTrack: async () => null } });
  await env.music.cycle();
  const emoji = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
  const post = env.posts[0].payload;
  assert.doesNotMatch(post.embeds[0].data.title + post.embeds[0].data.description, emoji);
  assert.ok(post.components.flatMap((row) => row.components).every((button) => button.data.emoji?.name === '💛' && !emoji.test(button.data.label)));
  const panel = { id: 'PANEL', guildId: 'G', send: async (payload) => { panel.sent = payload; return { id: 'M' }; }, messages: { fetch: async () => null } };
  env.channels.set('PANEL', panel);
  await env.music.publishPanel('PANEL');
  assert.doesNotMatch(panel.sent.embeds[0].data.title + panel.sent.embeds[0].data.description, emoji);
  assert.ok(panel.sent.components[0].components.every((button) => !emoji.test(button.data.label)));
});

const withMemberOverwrites = (env, ids) => {
  const edits = [];
  for (const id of ids) {
    const cache = new Map();
    env.channels.get(id).permissionOverwrites = {
      cache,
      edit: async (userId, wants) => {
        edits.push({ id, userId, wants });
        if (wants.ViewChannel === false) cache.set(userId, { deny: { has: () => true } });
        else cache.delete(userId);
      },
    };
  }
  return edits;
};

const hideSelect = (userId, values) => {
  const replies = [];
  return { replies, isButton: () => false, isStringSelectMenu: () => true, customId: 'music:panel:hide', guildId: 'G', user: { id: userId }, values, reply: async (payload) => replies.push(payload) };
};

test('painel: membro esconde canais só para si, deixa de ser marcado neles e pode voltar a ver', async () => {
  const env = build({ names: { J1: 'jazz', B1: 'bossa-nova' } });
  const edits = withMemberOverwrites(env, ['J1', 'B1']);
  env.store.musicSetSubs('MEMBER1', ['J1', 'B1'], ['J1', 'B1']);
  const stranger = hideSelect('PLAIN', ['J1']);
  await env.music.onComponent(stranger);
  assert.match(stranger.replies[0].content, /cargo Membro/);
  assert.equal(edits.length, 0);
  const hide = hideSelect('MEMBER1', ['J1']);
  await env.music.onComponent(hide);
  assert.deepEqual(edits.map((item) => [item.id, item.userId, item.wants.ViewChannel]), [['J1', 'MEMBER1', false]]);
  assert.match(hide.replies[0].content, /<#J1>/);
  assert.deepEqual(env.store.musicSubsOf('MEMBER1'), ['B1']);
  const show = hideSelect('MEMBER1', []);
  await env.music.onComponent(show);
  assert.deepEqual(edits.at(-1).wants, { ViewChannel: null });
  assert.match(show.replies[0].content, /Nenhum canal/);
});

test('painel: só os dois botões, publicado sozinho quando o bot liga', async () => {
  const env = build({ names: { J1: 'jazz' }, env: { MUSIC_PANEL_CHANNEL_ID: 'PANEL', MUSIC_ENABLED: 'false' } });
  const panel = { id: 'PANEL', guildId: 'G', send: async (payload) => { panel.sent = payload; return { id: 'M' }; }, messages: { fetch: async () => null } };
  env.channels.set('PANEL', panel);
  await env.music.start();
  env.music.stop();
  assert.ok(panel.sent);
  const ids = panel.sent.components.flatMap((row) => row.components.map((item) => item.data.custom_id));
  assert.deepEqual(ids, ['music:panel:on', 'music:panel:off']);
});

test('esconder: o painel não oferece mais menus de esconder, e o tratador continua exigindo Membro + Verificado', async () => {
  const ChannelType = require('discord.js').ChannelType;
  const memberRole = { id: '1576437682911977633' };
  const cat = (name, rawPosition) => ({ name, rawPosition });
  const make = (id, name, parent, rawPosition, type = ChannelType.GuildText, visible = true) => ({ id, name, type, parent, rawPosition, permissionsFor: () => ({ has: () => visible }) });
  const general = cat('GERAL', 1);
  const fun = cat('DIVERSÃO', 2);
  const all = [
    make('G1', 'chat', general, 0), make('G2', 'regras', general, 1), make('V1', 'sala-voz', fun, 0, ChannelType.GuildVoice),
    make('STAFFCH', 'staff-chat', general, 2, ChannelType.GuildText, false),
    make('JAILCH', 'prison', general, 3), make('PANEL', 'notificacoes', general, 4), make('SUP1', 'support', general, 5),
    { id: 'CATX', name: 'cat', type: ChannelType.GuildCategory, rawPosition: 0, permissionsFor: () => ({ has: () => true }) },
  ];
  const guild = { roles: { cache: new Map([[memberRole.id, memberRole]]) }, channels: { cache: new Map(all.map((channel) => [channel.id, channel])) } };
  const env = build({ names: { J1: 'jazz' }, guild, env: { JAIL_CHANNEL_ID: 'JAILCH', MUSIC_PANEL_CHANNEL_ID: 'PANEL', MUTE_ALLOW_CHANNEL_IDS: 'SUP1' } });
  const panel = { id: 'PANEL', guildId: 'G', send: async (payload) => { panel.sent = payload; return { id: 'M' }; }, messages: { fetch: async () => null } };
  env.channels.set('PANEL', panel);
  await env.music.publishPanel('PANEL');
  assert.equal(panel.sent.components.flatMap((row) => row.components).some((item) => item.data.custom_id?.startsWith('music:panel:hide')), false);
  env.channels.set('G1', { id: 'G1', name: 'chat', guildId: 'G' });
  const edits = withMemberOverwrites(env, ['G1', 'J1']);
  const select = (userId, values) => {
    const replies = [];
    return { replies, isButton: () => false, isStringSelectMenu: () => true, customId: 'music:panel:hide:0', guildId: 'G', user: { id: userId }, values, reply: async (payload) => replies.push(payload) };
  };
  const unverified = select('MEMBER2', ['J1']);
  await env.music.onComponent(unverified);
  assert.match(unverified.replies[0].content, /Verificado/);
  assert.equal(edits.length, 0);
  const ok = select('MEMBER1', ['J1']);
  await env.music.onComponent(ok);
  assert.deepEqual(edits.map((item) => [item.id, item.wants.ViewChannel]), [['J1', false]]);
});

test('início: ao ligar apaga só as mensagens do bot nos canais de música e posta tudo do zero', async () => {
  const env = build({ names: { J1: 'jazz-classical' }, env: { MUSIC_ENABLED: 'true', MUSIC_PANEL_CHANNEL_ID: '', MUSIC_PER_CHANNEL: '1' }, deezer: { enabled: true, playlistTracks: async () => [track('Nova', 'Artista')], findTrack: async () => null } });
  env.client.user = { id: 'BOT' };
  const old = (id, author, age = 1000) => ({ id, author: { id: author }, createdTimestamp: env.clock.now - age, delete: async () => deleted.push(id) });
  const deleted = [];
  const messages = [old('a', 'BOT'), old('b', 'BOT'), old('c', 'HUMANO'), old('d', 'BOT', 20 * 86_400_000)];
  const channel = env.channels.get('J1');
  channel.messages = { fetch: async () => Object.assign(new Map(messages.map((item) => [item.id, item])), { last: () => messages.at(-1) }) };
  channel.bulkDelete = async (list) => { deleted.push(...list.map((item) => item.id)); return new Map(list.map((item) => [item.id, item])); };
  await env.music.start();
  env.music.stop();
  assert.deepEqual(deleted.sort(), ['a', 'b', 'd']);
  assert.ok(env.posts.length >= 1);
});

test('canais gospel e country/sertanejo entram sozinhos e usam termos em português e inglês', async () => {
  const env = build({ names: { J1: 'jazz' }, env: { MUSIC_PER_CHANNEL: '1' } });
  assert.deepEqual(env.config.music.channelIds.slice(-2), ['1584398617123233855', '1584395128976441437']);
  assert.deepEqual(env.config.music.overrides.slice(-2), ['1584398617123233855:gospel', '1584395128976441437:country']);
  const { GENRES, detectGenres } = require('../src/music');
  assert.ok(GENRES.gospel.tags.includes('louvor') && GENRES.gospel.tags.includes('worship'));
  assert.ok(GENRES.country.tags.includes('sertanejo universitario') && GENRES.country.tags.includes('country'));
  const share = (list, term) => list.filter((item) => item === term).length / list.length;
  assert.ok(share(GENRES.country.playlists, 'sertanejo raiz') > share(GENRES.country.playlists, 'sertanejo universitario'));
  assert.ok(share(GENRES.country.tags, 'sertanejo raiz') > share(GENRES.country.tags, 'sertanejo universitario'));
  assert.deepEqual(detectGenres('louvor-gospel'), ['gospel']);
  assert.deepEqual(detectGenres('country-sertanejo'), ['country']);
});
