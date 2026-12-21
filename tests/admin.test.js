const test = require('node:test');
const assert = require('node:assert/strict');
const { createAdmin, hashPassword, checkHash } = require('../src/web/admin');
const { makeEnv, silent } = require('./helpers');

function build(env = {}) {
  const parts = makeEnv({ env });
  const calls = [];
  const music = {
    report: () => ({ channels: [{ id: 'J1', name: 'jazz', genres: ['jazz'] }], skipped: [] }),
    cycle: async (options) => { calls.push(['cycle', options]); return { busy: false, posted: [1, 2], failed: [] }; },
    publishPanel: async (id) => { calls.push(['panel', id]); return 'Painel publicado.'; },
  };
  const counter = { refreshNow: async () => { calls.push(['counter']); } };
  const announce = { postNotice: async (payload) => { calls.push(['aviso', payload]); return 'Aviso postado.'; } };
  const admin = createAdmin({ config: parts.config, store: parts.store, music, counter, announce, log: silent, now: () => parts.clockNow ?? Date.now() });
  return { ...parts, admin, calls };
}

function exchange(admin, { method = 'GET', path = '/admin', body = {}, cookie = '', ip = '1.1.1.1' }) {
  const request = { method, headers: { cookie, 'x-forwarded-for': ip }, socket: {} };
  const out = { status: 0, headers: {}, body: '' };
  const response = { writeHead: (status, headers) => { out.status = status; out.headers = headers; }, end: (text) => { out.body = text; } };
  return admin.handle(request, response, new URL(`http://x${path}`), async () => Buffer.from(new URLSearchParams(body).toString())).then(() => out);
}

const cookieOf = (out) => String(out.headers['Set-Cookie'] || '').split(';')[0];
const csrfOf = (out) => out.body.match(/name="csrf" value="([^"]+)"/)?.[1];

async function login(env, password = '1234') {
  const out = await exchange(env.admin, { method: 'POST', path: '/admin/login', body: { user: 'admin', password } });
  return out;
}

test('admin: sem sessão mostra só o login; login padrão admin/1234 funciona e o cookie é HttpOnly, Secure e Strict', async () => {
  const env = build();
  const anon = await exchange(env.admin, {});
  assert.match(anon.body, /name="password"/);
  assert.doesNotMatch(anon.body, /Resumo/);
  const ok = await login(env);
  assert.equal(ok.status, 303);
  assert.match(ok.headers['Set-Cookie'], /HttpOnly; Secure; SameSite=Strict/);
  const page = await exchange(env.admin, { cookie: cookieOf(ok) });
  assert.match(page.body, /Resumo/);
  assert.match(page.body, /Senha padrão em uso/);
  assert.equal(page.headers['X-Robots-Tag'], 'noindex');
});

test('admin: usuário ou senha errados são recusados e há limite de tentativas por IP', async () => {
  const env = build();
  const bad = await login(env, 'errada');
  assert.equal(bad.status, 401);
  assert.equal(bad.headers['Set-Cookie'], undefined);
  const wrongUser = await exchange(env.admin, { method: 'POST', path: '/admin/login', body: { user: 'root', password: '1234' } });
  assert.equal(wrongUser.status, 401);
  let last;
  for (let index = 0; index < 8; index += 1) last = await login(env, 'x');
  assert.equal(last.status, 429);
  const other = await exchange(env.admin, { method: 'POST', path: '/admin/login', body: { user: 'admin', password: '1234' }, ip: '9.9.9.9' });
  assert.equal(other.status, 303);
});

test('admin: ações exigem sessão e token CSRF', async () => {
  const env = build();
  const noSession = await exchange(env.admin, { method: 'POST', path: '/admin/counter', body: {} });
  assert.equal(noSession.status, 401);
  const session = cookieOf(await login(env));
  const noCsrf = await exchange(env.admin, { method: 'POST', path: '/admin/counter', body: { csrf: 'falso' }, cookie: session });
  assert.equal(noCsrf.status, 403);
  assert.equal(env.calls.length, 0);
  const csrf = csrfOf(await exchange(env.admin, { cookie: session }));
  const ok = await exchange(env.admin, { method: 'POST', path: '/admin/counter', body: { csrf }, cookie: session });
  assert.equal(ok.status, 303);
  assert.deepEqual(env.calls, [['counter']]);
  const shown = await exchange(env.admin, { cookie: session });
  assert.match(shown.body, /Contador atualizado/);
  assert.doesNotMatch((await exchange(env.admin, { cookie: session })).body, /Contador atualizado/);
});

test('admin: salvar música muda a configuração na hora, limita os valores e persiste no banco', async () => {
  const env = build();
  const session = cookieOf(await login(env));
  const csrf = csrfOf(await exchange(env.admin, { cookie: session }));
  await exchange(env.admin, { method: 'POST', path: '/admin/music', cookie: session, body: { csrf, intervalMinutes: '1', perChannel: '500', pingRoleId: '1576437682911977633', enabled: '1' } });
  assert.equal(env.config.music.intervalMs, 5 * 60_000);
  assert.equal(env.config.music.perChannel, 100);
  assert.equal(env.config.music.pingRoleId, '1576437682911977633');
  assert.equal(env.config.music.enabled, true);
  await exchange(env.admin, { method: 'POST', path: '/admin/music', cookie: session, body: { csrf, intervalMinutes: '30', perChannel: '40', pingRoleId: '' } });
  assert.equal(env.config.music.enabled, false);
  assert.equal(env.config.music.pingRoleId, '');
  env.config.music.perChannel = 7;
  env.admin.loadMusicSettings();
  assert.equal(env.config.music.perChannel, 40);
  const bad = await exchange(env.admin, { method: 'POST', path: '/admin/music', cookie: session, body: { csrf, intervalMinutes: '30', perChannel: '40', pingRoleId: 'abc' } });
  assert.match((await exchange(env.admin, { cookie: session })).body, /ID de cargo inválido/);
  assert.equal(bad.status, 303);
});

test('admin: rodar rodada, publicar painel e postar aviso chamam os módulos', async () => {
  const env = build();
  const session = cookieOf(await login(env));
  const csrf = csrfOf(await exchange(env.admin, { cookie: session }));
  await exchange(env.admin, { method: 'POST', path: '/admin/music-cycle', cookie: session, body: { csrf } });
  await exchange(env.admin, { method: 'POST', path: '/admin/music-panel', cookie: session, body: { csrf } });
  await exchange(env.admin, { method: 'POST', path: '/admin/aviso', cookie: session, body: { csrf, titulo: 'T', texto: 'X', fixar: '1', cargo: '1576437682911977633' } });
  await exchange(env.admin, { method: 'POST', path: '/admin/aviso', cookie: session, body: { csrf, titulo: 'T', texto: 'X', cargo: 'abc' } });
  assert.deepEqual(env.calls[0], ['cycle', { force: true }]);
  assert.equal(env.calls[1][0], 'panel');
  assert.deepEqual(env.calls[2][1], { title: 'T', text: 'X', pin: true, roleId: '1576437682911977633' });
  assert.equal(env.calls.length, 3);
});

test('admin: trocar a senha exige a atual, desliga a senha padrão e encerra as sessões', async () => {
  const env = build();
  const session = cookieOf(await login(env));
  const csrf = csrfOf(await exchange(env.admin, { cookie: session }));
  await exchange(env.admin, { method: 'POST', path: '/admin/password', cookie: session, body: { csrf, current: 'errada', next: 'senhaboa123' } });
  assert.match((await exchange(env.admin, { cookie: session })).body, /Senha atual incorreta/);
  await exchange(env.admin, { method: 'POST', path: '/admin/password', cookie: session, body: { csrf, current: '1234', next: 'curta' } });
  assert.match((await exchange(env.admin, { cookie: session })).body, /pelo menos 8/);
  const changed = await exchange(env.admin, { method: 'POST', path: '/admin/password', cookie: session, body: { csrf, current: '1234', next: 'senhaboa123' } });
  assert.match(changed.body, /Senha alterada/);
  assert.doesNotMatch(env.store.getMeta('admin_panel_password'), /senhaboa123/);
  assert.match((await exchange(env.admin, { cookie: session })).body, /name="password"/);
  assert.equal((await login(env, '1234')).status, 401);
  const fresh = await login(env, 'senhaboa123');
  assert.equal(fresh.status, 303);
  assert.doesNotMatch((await exchange(env.admin, { cookie: cookieOf(fresh) })).body, /Senha padrão em uso/);
});

test('admin: usuário e senha padrão vêm de ADMIN_PANEL_USER e ADMIN_PANEL_PASSWORD; hash de senha confere só a certa', async () => {
  const env = build({ ADMIN_PANEL_USER: 'chefe', ADMIN_PANEL_PASSWORD: 'outra-senha-forte' });
  assert.equal((await login(env, '1234')).status, 401);
  const ok = await exchange(env.admin, { method: 'POST', path: '/admin/login', body: { user: 'chefe', password: 'outra-senha-forte' } });
  assert.equal(ok.status, 303);
  const hash = hashPassword('abc12345');
  assert.ok(checkHash(hash, 'abc12345'));
  assert.equal(checkHash(hash, 'abc12346'), false);
  assert.equal(checkHash('lixo', 'abc12345'), false);
});

test('admin: HTML escapa dados do banco e não expõe segredos', async () => {
  const env = build({ ADMIN_PANEL_PASSWORD: '1234' });
  env.store.sql("INSERT INTO music_history (channel_id, genre, track_key, title, artist, posted_at) VALUES ('J1','jazz','k','<script>x</script>','A',1)").run();
  env.store.sql('INSERT INTO music_likes (history_id, user_id, created_at) VALUES (1, ?, 1)').run('U1');
  const session = cookieOf(await login(env));
  const page = await exchange(env.admin, { cookie: session });
  assert.doesNotMatch(page.body, /<script>x<\/script>/);
  assert.match(page.body, /&lt;script&gt;/);
  assert.doesNotMatch(page.body, new RegExp(env.config.token || 'zzzz-no-token'));
});

test('admin: painéis aparecem, salvar cria e publica, editar preenche o formulário e apagar remove', async () => {
  const { createPanels } = require('../src/panels');
  const parts = makeEnv({});
  const published = [];
  const fakeClient = { channels: { fetch: async (id) => ({ id, guildId: 'G', guild: { roles: { cache: new Map() } }, send: async (payload) => { published.push(payload); return { id: `M${published.length}`, react: async () => {} }; }, messages: { fetch: async () => null } }) } };
  const panels = createPanels({ client: fakeClient, config: parts.config, store: parts.store, isStaff: async () => true, log: silent });
  const music = { report: () => ({ channels: [], skipped: [] }), cycle: async () => ({}), publishPanel: async () => '' };
  const admin = createAdmin({ config: parts.config, store: parts.store, music, counter: { refreshNow: async () => {} }, announce: {}, panels, verification: { status: () => ({ tracked: 2, enabled: true }) }, log: silent });
  const env = { admin };
  const ok = await login(env);
  const cookie = cookieOf(ok);
  let page = await exchange(admin, { cookie });
  assert.match(page.body, /languages/);
  assert.match(page.body, /verify-adult/);
  assert.match(page.body, /2 membro\(s\) recebendo lembretes/);
  const csrf = csrfOf(page);
  const saved = await exchange(admin, { method: 'POST', path: '/admin/panel-save', cookie, body: { csrf, key: 'extra', channelId: '1590000000000000009', mode: 'select', title: 'Extra', description: 'Texto', color: 'D4AF37', entries: '🎷|Jazz|1576359986013933628', single: '1' } });
  assert.equal(saved.status, 303);
  assert.equal(published.length, 1);
  assert.equal(panels.find('extra').single, true);
  page = await exchange(admin, { cookie, path: '/admin?edit=extra' });
  assert.match(page.body, /Editar painel: extra/);
  assert.match(page.body, /🎷\|Jazz\|1576359986013933628/);
  await exchange(admin, { method: 'POST', path: '/admin/panel-delete', cookie, body: { csrf, key: 'extra' } });
  assert.equal(panels.find('extra'), null);
  await exchange(admin, { method: 'POST', path: '/admin/panel-save', cookie, body: { csrf, key: 'Inválido!', entries: '' } });
  page = await exchange(admin, { cookie });
  assert.match(page.body, /chave do painel/);
});

test('admin: cargos autorizados, sorteios, enquetes, candidaturas e painéis de candidatura pela web', async () => {
  const { createAccess } = require('../src/access');
  const { createGiveaways } = require('../src/giveaways');
  const { createPolls } = require('../src/polls');
  const { createApplications } = require('../src/applications');
  const { makeClient } = require('./discord-fakes');
  const parts = makeEnv({});
  const base = makeClient(new Map());
  const original = base.client.channels.fetch;
  base.client.channels.fetch = async (id) => { const channel = await original(id); channel.guildId = parts.config.guildId; return channel; };
  const access = createAccess({ config: parts.config, store: parts.store });
  const giveaways = createGiveaways({ client: base.client, config: parts.config, store: parts.store, access, log: silent });
  const polls = createPolls({ client: base.client, config: parts.config, access, log: silent });
  const applications = createApplications({ client: base.client, config: parts.config, store: parts.store, access, isStaff: async () => false, log: silent });
  const music = { report: () => ({ channels: [], skipped: [] }), cycle: async () => ({}), publishPanel: async () => '' };
  const admin = createAdmin({ config: parts.config, store: parts.store, music, counter: { refreshNow: async () => {} }, announce: {}, access, giveaways, polls, applications, log: silent });
  const env = { admin };
  const cookie = cookieOf(await login(env));
  let page = await exchange(admin, { cookie });
  assert.match(page.body, /Permissões: quem cria sorteios/);
  assert.match(page.body, /1583916581761851473/);
  const csrf = csrfOf(page);
  const post = (path, body) => exchange(admin, { method: 'POST', path: `/admin/${path}`, cookie, body: { csrf, ...body } });
  const flashOf = async () => (await exchange(admin, { cookie })).body.match(/class="flash">([^<]*)</)?.[1] || '';

  await post('access-save', { roles: '1583916581761851473\n1590000000000000044' });
  assert.deepEqual(access.roles(), ['1583916581761851473', '1590000000000000044']);
  await post('access-save', { roles: 'xyz' });
  assert.match(await flashOf(), /inválido/);

  await post('gw-create', { channelId: '1590000000000000050', prize: 'Camiseta', duration: '2h', winners: '2' });
  assert.match(await flashOf(), /Sorteio #1 publicado/);
  assert.equal(base.channels.get('1590000000000000050').sent.length, 1);
  page = await exchange(admin, { cookie });
  assert.match(page.body, /Camiseta/);
  await post('gw-cancel', { id: '1' });
  assert.equal(giveaways.load(1).status, 'cancelled');

  await post('poll-create', { channelId: '1590000000000000051', question: 'Gosta?', options: 'Sim\nNão', hours: '12', multiple: '1' });
  assert.match(await flashOf(), /Enquete publicada/);
  assert.equal(base.channels.get('1590000000000000051').sent[0].payload.poll.allowMultiselect, true);

  page = await exchange(admin, { cookie, path: '/admin?form=staff' });
  assert.match(page.body, /Editar candidatura: staff/);
  assert.match(page.body, /\[text\]/);
  await post('form-save', {
    key: 'dj', name: 'Candidatura DJ', type: 'dm', enabled: '1', pendingChannelId: '1590000000000000060', requiredRoleIds: '1590000000000000061', requiredMatch: 'any', restrictedMatch: 'all',
    acceptedTitle: 'Aprovado', acceptedDescription: 'Olá {user}', deniedTitle: '', deniedDescription: '', questions: '[text]\nEstilo?\n---\n[choice: Sim | Não]\nTem equipamento?',
  });
  assert.match(await flashOf(), /Candidatura &quot;dj&quot; salva/);
  const saved = applications.findForm('dj');
  assert.deepEqual(saved.questions.map((question) => question.type), ['text', 'choice']);
  assert.deepEqual(saved.requiredRoleIds, ['1590000000000000061']);
  assert.equal(saved.acceptedMessage.description, 'Olá {user}');
  await post('form-toggle', { key: 'dj' });
  assert.equal(applications.findForm('dj').enabled, false);

  await post('apanel-save', { key: 'dj', channelId: '1590000000000000062', formKeys: 'dj', title: 'Seja DJ', description: 'Texto', color: '112233' });
  assert.match(await flashOf(), /publicado em/);
  assert.equal(base.channels.get('1590000000000000062').sent.length, 1);
  assert.equal(applications.findPanel('dj').color, 0x112233);
  await post('apanel-delete', { key: 'dj' });
  assert.equal(applications.findPanel('dj'), null);
  await post('form-delete', { key: 'dj' });
  assert.equal(applications.findForm('dj'), null);
  await post('form-save', { key: 'Inválido!', name: 'x', questions: '[text]\nq' });
  assert.match(await flashOf(), /chave/);
});

test('admin: XP, bloqueador de convites, registro de punições, regras de avisos, motivos e eventos pela web', async () => {
  const { createAccess } = require('../src/access');
  const { createGiveaways } = require('../src/giveaways');
  const { createPolls } = require('../src/polls');
  const { createApplications } = require('../src/applications');
  const { createXp } = require('../src/xp');
  const { createReasons } = require('../src/reasons');
  const { createPunishNotice } = require('../src/punishNotice');
  const { createWarnings } = require('../src/warnings');
  const { createInvites } = require('../src/invites');
  const { createLogs } = require('../src/logs');
  const { makeClient } = require('./discord-fakes');
  const parts = makeEnv({});
  const base = makeClient(new Map());
  const client = Object.assign(base.client, { on() {}, user: { id: 'BOT' } });
  const original = client.channels.fetch;
  client.channels.fetch = async (id) => { const channel = await original(id); channel.guildId = parts.config.guildId; return channel; };
  const access = createAccess({ config: parts.config, store: parts.store });
  const giveaways = createGiveaways({ client, config: parts.config, store: parts.store, access, log: silent });
  const polls = createPolls({ client, config: parts.config, access, log: silent });
  const applications = createApplications({ client, config: parts.config, store: parts.store, access, isStaff: async () => false, log: silent });
  const reasons = createReasons({ store: parts.store });
  const notice = createPunishNotice({ client, config: parts.config, store: parts.store, log: silent });
  const logs = createLogs({ client, config: parts.config, log: silent, store: parts.store });
  const warnings = createWarnings({ client, config: parts.config, store: parts.store, access, isStaff: async () => false, reasons, notice, punishments: null, logs, log: silent });
  const invites = createInvites({ client, config: parts.config, store: parts.store, access, isStaff: async () => false, warnings, logs, log: silent });
  const xp = createXp({ client, config: parts.config, store: parts.store, access, log: silent });
  const music = { report: () => ({ channels: [], skipped: [] }), cycle: async () => ({}), publishPanel: async () => '' };
  const admin = createAdmin({ config: parts.config, store: parts.store, music, counter: { refreshNow: async () => {} }, announce: {}, access, giveaways, polls, applications, xp, reasons, notice, warnings, invites, logs, log: silent });
  const cookie = cookieOf(await login({ admin }));
  let page = await exchange(admin, { cookie });
  assert.match(page.body, /XP e níveis/);
  assert.match(page.body, /Bloqueador de convites/);
  assert.match(page.body, /Registro de punições/);
  assert.match(page.body, /Punições de avisos/);
  assert.match(page.body, /Motivos de punição predefinidos/);
  assert.match(page.body, /Registro de eventos/);
  const csrf = csrfOf(page);
  const post = (path, body) => exchange(admin, { method: 'POST', path: `/admin/${path}`, cookie, body: { csrf, ...body } });
  const flashOf = async () => (await exchange(admin, { cookie })).body.match(/class="flash">([^<]*)</)?.[1] || '';

  const xpForm = { enabled: '1', msgMin: '10', msgMax: '30', cooldown: '45', voiceEnabled: '1', requireCompany: '1', perMinute: '12', rewardMode: 'stack', blockedChannelIds: '1590000000000000001', blockedRoleIds: '', blockedVoiceChannelIds: '', bonuses: 'role 1590000000000000002 2', lvEnabled: '1', lvOnlyRewards: '', lvMode: 'same', lvChannel: '', lvMessage: '{user} subiu para {level}', rewards: '1000 1590000000000000003 Teste' };
  await post('xp-save', xpForm);
  assert.match(await flashOf(), /XP salva/);
  assert.equal(xp.settings().message.max, 30);
  assert.equal(xp.settings().rewardMode, 'stack');
  assert.equal(xp.settings().rewards.length, 1);
  assert.equal(xp.settings().bonuses[0].multiplier, 2);
  assert.equal(xp.settings().levelUp.enabled, true);
  await post('xp-save', { ...xpForm, msgMin: '50', msgMax: '10' });
  assert.match(await flashOf(), /mínimo/);
  assert.equal(xp.settings().message.max, 30);

  await post('xp-panel', { kind: 'ranking', channelId: '1590000000000000009' });
  assert.match(await flashOf(), /Painel publicado/);
  await post('xp-panel', { kind: 'active', channelId: '1590000000000000009' });
  assert.match(await flashOf(), /Painel publicado/);

  await post('invites-save', { enabled: '1', allowOwnServer: '', warn: '1', exemptRoleIds: '1590000000000000004', exemptChannelIds: '', message: '{user}, sem convites.', warnReason: 'divdm' });
  assert.equal(invites.settings().allowOwnServer, false);
  assert.deepEqual(invites.settings().exemptRoleIds, ['1590000000000000004']);
  await post('invites-save', { enabled: '1', exemptRoleIds: 'abc' });
  assert.match(await flashOf(), /inválido/);

  await post('notice-save', { dm: '1', showDetails: '', channelId: '1590000000000000005', image: 'https://exemplo.com/a.png', color: 'ff8800', title: 'Titulo', description: 'Texto {reason}' });
  assert.equal(notice.settings().channelId, '1590000000000000005');
  assert.equal(notice.settings().showDetails, false);
  assert.equal(notice.settings().color, 0xff8800);
  await post('notice-save', { dm: '1', channelId: '', image: 'http://x.com/a.png', color: 'ff8800', title: 'T', description: 'D' });
  assert.match(await flashOf(), /https/);

  await post('warnrules-save', { rules: '3 mute 1d\n5 ban' });
  assert.deepEqual(warnings.settings().rules.map((rule) => rule.count), [3, 5]);
  await post('warnrules-save', { rules: '3 explodir' });
  assert.match(await flashOf(), /inválida/);

  await post('reasons-save', { reasons: 'flood | 30m | 2 | Texto do flood' });
  assert.equal(reasons.list().length, 1);
  await post('reasons-save', { reasons: 'linha sem formato' });
  assert.match(await flashOf(), /inválida/);
  assert.equal(reasons.list().length, 1);

  await post('events-save', { defaultChannelId: '1590000000000000006', events: 'memberJoin off\nvoice on 1590000000000000007' });
  assert.equal(logs.eventSettings().events.memberJoin.enabled, false);
  assert.equal(logs.eventSettings().events.voice.channelId, '1590000000000000007');
  await post('events-save', { defaultChannelId: '', events: 'inexistente on' });
  assert.match(await flashOf(), /inválida/);
});

test('admin: calls temporárias e AFK pela web', async () => {
  const { createAccess } = require('../src/access');
  const { createGiveaways } = require('../src/giveaways');
  const { createPolls } = require('../src/polls');
  const { createApplications } = require('../src/applications');
  const { createAfk } = require('../src/afk');
  const { createTempVoice } = require('../src/tempvoice');
  const { makeClient } = require('./discord-fakes');
  const parts = makeEnv({});
  const base = makeClient(new Map());
  const client = Object.assign(base.client, { on() {}, user: { id: 'BOT' } });
  const original = client.channels.fetch;
  client.channels.fetch = async (id) => { const channel = await original(id); channel.guildId = parts.config.guildId; return channel; };
  const access = createAccess({ config: parts.config, store: parts.store });
  const giveaways = createGiveaways({ client, config: parts.config, store: parts.store, access, log: silent });
  const polls = createPolls({ client, config: parts.config, access, log: silent });
  const applications = createApplications({ client, config: parts.config, store: parts.store, access, isStaff: async () => false, log: silent });
  const afk = createAfk({ client, config: parts.config, store: parts.store, log: silent });
  const tempVoice = createTempVoice({ client, config: parts.config, store: parts.store, access, isStaff: async () => false, log: silent, afk });
  const music = { report: () => ({ channels: [], skipped: [] }), cycle: async () => ({}), publishPanel: async () => '' };
  const admin = createAdmin({ config: parts.config, store: parts.store, music, counter: { refreshNow: async () => {} }, announce: {}, access, giveaways, polls, applications, afk, tempVoice, log: silent });
  const cookie = cookieOf(await login({ admin }));
  const page = await exchange(admin, { cookie });
  assert.match(page.body, /Calls temporárias/);
  assert.match(page.body, /1582157601225969846/);
  assert.match(page.body, /1582076141156573225/);
  assert.match(page.body, /gudnaitinis/);
  const csrf = csrfOf(page);
  const post = (path, body) => exchange(admin, { method: 'POST', path: `/admin/${path}`, cookie, body: { csrf, ...body } });
  const flashOf = async () => (await exchange(admin, { cookie })).body.match(/class="flash">([^<]*)</)?.[1] || '';

  await post('tempvoice-save', { enabled: '1', categoryId: '1590000000000000300', nameTemplate: 'Call de {user}', defaultLimit: '5', maxRooms: '20' });
  assert.equal(tempVoice.settings().maxRooms, 20);
  assert.equal(tempVoice.settings().categoryId, '1590000000000000300');
  await post('tempvoice-save', { enabled: '1', categoryId: '', nameTemplate: '', defaultLimit: '5', maxRooms: '20' });
  assert.match(await flashOf(), /modelo do nome/);

  await post('tempvoice-publish', { kind: 'panel', channelId: '' });
  assert.match(await flashOf(), /Painel publicado/);
  await post('tempvoice-publish', { kind: 'guide', channelId: '' });
  assert.match(await flashOf(), /Instruções publicado/);

  await post('afk-save', { enabled: '1', channelId: '1582076141156573225', minutes: '15', exemptChannelIds: '1590000000000000301', gifUrls: 'https://tenor.com/view/a-1\nhttps://giphy.com/gifs/abc' });
  assert.equal(afk.settings().minutes, 15);
  assert.equal(afk.settings().gifUrls.length, 2);
  await post('afk-save', { enabled: '1', channelId: '1582076141156573225', minutes: '0', exemptChannelIds: '', gifUrls: '' });
  assert.match(await flashOf(), /1 a 720/);
  assert.equal(afk.settings().minutes, 15);
});

test('admin: reset de XP, regras de avisos com reconvite, imagens do aviso, tipos de log, cumprimentos e hierarquia', async () => {
  const { createAccess } = require('../src/access');
  const { createGiveaways } = require('../src/giveaways');
  const { createPolls } = require('../src/polls');
  const { createApplications } = require('../src/applications');
  const { createXp } = require('../src/xp');
  const { createPunishNotice } = require('../src/punishNotice');
  const { createWarnings } = require('../src/warnings');
  const { createLogs } = require('../src/logs');
  const { createGoodday } = require('../src/goodday');
  const { createEphemeral } = require('../src/ephemeral');
  const { createHierarchy } = require('../src/hierarchy');
  const { makeClient } = require('./discord-fakes');
  const parts = makeEnv({});
  const base = makeClient(new Map());
  const roleCalls = [];
  const member = { id: '100000001', roles: { cache: new Map(), add: async (ids) => roleCalls.push(['add', ids]), remove: async (ids) => roleCalls.push(['remove', ids]) } };
  const guild = { id: parts.config.guildId, members: { cache: new Map([[member.id, member]]), fetch: async () => member }, roles: { cache: new Map() }, channels: { cache: new Map() } };
  const client = Object.assign(base.client, { on() {}, user: { id: 'BOT' }, guilds: { cache: new Map([[parts.config.guildId, guild]]), fetch: async () => guild } });
  const access = createAccess({ config: parts.config, store: parts.store });
  const giveaways = createGiveaways({ client, config: parts.config, store: parts.store, access, log: silent });
  const polls = createPolls({ client, config: parts.config, access, log: silent });
  const applications = createApplications({ client, config: parts.config, store: parts.store, access, isStaff: async () => false, log: silent });
  const xp = createXp({ client, config: parts.config, store: parts.store, access, log: silent });
  const ephemeral = createEphemeral({ client, store: parts.store, log: silent });
  const notice = createPunishNotice({ client, config: parts.config, store: parts.store, log: silent, ephemeral });
  const warnings = createWarnings({ client, config: parts.config, store: parts.store, access, isStaff: async () => false, reasons: null, notice, punishments: {}, logs: null, log: silent });
  const logs = createLogs({ client, config: parts.config, log: silent, store: parts.store });
  const goodday = createGoodday({ client, config: parts.config, store: parts.store, log: silent });
  const hierarchy = createHierarchy({ client, config: parts.config, store: parts.store, access, xp, log: silent });
  const music = { report: () => ({ channels: [], skipped: [] }), cycle: async () => ({}), publishPanel: async () => '' };
  const admin = createAdmin({ config: parts.config, store: parts.store, music, counter: { refreshNow: async () => {} }, announce: {}, access, giveaways, polls, applications, xp, notice, warnings, logs, goodday, ephemeral, hierarchy, log: silent });
  const cookie = cookieOf(await login({ admin }));
  const page = await exchange(admin, { cookie });
  for (const text of [/Zerar XP/, /Painel de hierarquia/, /Bom dia, boa tarde e boa noite/, /bot-add-logs/, /reinviteMinutes/, /image_unban/, /dmMinutes/]) assert.match(page.body, text);
  const csrf = csrfOf(page);
  const post = (path, body) => exchange(admin, { method: 'POST', path: `/admin/${path}`, cookie, body: { csrf, ...body } });
  const flashOf = async () => (await exchange(admin, { cookie })).body.match(/class="flash">([^<]*)</)?.[1] || '';

  xp.addXp(member.id, { xp: 2500, messages: 4, voiceSeconds: 120 });
  await post('xp-reset-activity', {});
  assert.equal(xp.getUser(member.id).xp, 2500);
  assert.equal(xp.getUser(member.id).messages, 0);
  await post('xp-reset-all', { confirm: 'reset' });
  assert.match(await flashOf(), /Nada foi apagado/);
  assert.equal(xp.getUser(member.id).xp, 2500);
  await post('xp-reset-all', { confirm: 'RESET' });
  assert.match(await flashOf(), /zerado/);
  assert.equal(xp.getUser(member.id), null);
  xp.addXp(member.id, { xp: 900 });
  await post('xp-reset-user', { userId: member.id });
  assert.equal(xp.getUser(member.id), null);
  await post('xp-reset-user', { userId: 'abc' });
  assert.match(await flashOf(), /inválido/);

  await post('warnrules-save', { rules: '3 mute 1d\n5 jail 1d\n6 kick\n7 ban 3d', reinviteMinutes: '30', inviteChannelId: '1590000000000000009' });
  assert.equal(warnings.settings().reinviteMinutes, 30);
  assert.equal(warnings.settings().inviteChannelId, '1590000000000000009');
  assert.equal(warnings.settings().rules.at(-1).durationMs, 3 * 86_400_000);

  await post('notice-save', { dm: '1', showDetails: '1', channelId: '', image: '', color: 'f1c40f', title: 'T', description: 'D', image_ban: 'https://exemplo.com/ban.png', image_warn: '', image_kick: '', image_mute: '', image_jail: '', image_unban: '', image_filter: '', dmMinutes: '5' });
  assert.equal(notice.settings().images.ban, 'https://exemplo.com/ban.png');
  assert.equal(notice.settings().images.warn, '');
  assert.equal(ephemeral.settings().dmMinutes, 5);

  await post('events-save', { defaultChannelId: '', events: 'botAdd on', type_botAdd: '1590000000000000011', type_emoji: '' });
  assert.equal(logs.typeOverrides().botAdd, '1590000000000000011');
  await post('events-save', { defaultChannelId: '', events: 'botAdd on', type_botAdd: 'abc' });
  assert.match(await flashOf(), /inválido/);

  await post('goodday-save', { enabled: '1', channelId: '1590000000000000012', slot_morning: '1', time_morning: '07:30', time_afternoon: '14:00', slot_night: '1', time_night: '22:00' });
  assert.equal(goodday.settings().slots.morning.time, '07:30');
  assert.equal(goodday.settings().slots.afternoon.enabled, false);
  await post('goodday-save', { enabled: '1', channelId: '', time_morning: '99:00', time_afternoon: '14:00', time_night: '22:00' });
  assert.match(await flashOf(), /HH:MM/);

  await post('hierarchy-save', { channelId: 'abc', staffRoleIds: '', staffRoleNames: '' });
  assert.match(await flashOf(), /inválido/);
});
