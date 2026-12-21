const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType } = require('discord.js');
const { createAccess } = require('../src/access');
const { createXp, parseRewards, parseBonuses, planRewards, normalize, levelOf, DEFAULTS } = require('../src/xp');
const { makeClient, makeInteraction } = require('./discord-fakes');
const { makeEnv, silent } = require('./helpers');

const MANAGER = '1583916581761851473';
const DOOR = '1576347443606462464';
const TOAST = '1576347444428538087';
const REGULAR = '1576347445934424124';

function makeMember(id, roles = [], extra = {}) {
  const held = new Set(roles);
  const member = {
    id, displayName: `user${id}`, user: { id, username: `user${id}`, bot: false }, log: [], voice: {},
    roles: {
      cache: { has: (role) => held.has(role) },
      add: async (list) => { for (const role of [].concat(list)) held.add(role); member.log.push(['add', [].concat(list)]); },
      remove: async (list) => { for (const role of [].concat(list)) held.delete(role); member.log.push(['remove', [].concat(list)]); },
    },
    held, ...extra,
  };
  return member;
}

function build(extra = {}) {
  const env = makeEnv();
  const members = new Map();
  const base = makeClient(members);
  const guildChannels = new Map();
  const guild = { id: env.config.guildId, afkChannelId: '1590000000000000099', channels: { cache: guildChannels }, members: { cache: members, fetch: async (id) => { if (!members.has(id)) throw new Error('ausente'); return members.get(id); } } };
  base.client.guilds.cache = new Map([[env.config.guildId, guild]]);
  const original = base.client.channels.fetch;
  base.client.channels.fetch = async (id) => { const channel = await original(id); channel.guildId = env.config.guildId; return channel; };
  let clock = Date.parse('2026-12-21T15:00:00Z');
  const access = createAccess({ config: env.config, store: env.store });
  const xp = createXp({ client: base.client, config: env.config, store: env.store, access, log: silent, now: () => clock, random: () => 0, ...extra });
  const person = (id, roles) => { const member = makeMember(id, roles); members.set(id, member); return member; };
  const message = (member, content = 'oi', channel = { id: 'CH', parentId: '1590000000000000040' }) => ({ guildId: env.config.guildId, guild, author: member.user, member, content, channel, system: false });
  return { ...env, ...base, guild, guildChannels, xp, access, person, message, tick: (ms) => { clock += ms; } };
}

test('nível é XP/1000 e a lista padrão traz os 126 cargos informados', () => {
  assert.equal(levelOf(0), 0);
  assert.equal(levelOf(999), 0);
  assert.equal(levelOf(1000), 1);
  assert.equal(levelOf(9099900), 9099);
  assert.equal(DEFAULTS.rewards.length, 126);
  assert.deepEqual(DEFAULTS.rewards[0], { xp: 0, roleId: DOOR, name: 'Porta do Salão /The Front Door' });
  assert.equal(DEFAULTS.rewards.at(-1).xp, 10000000);
});

test('recompensas: remover anteriores mantém só o patamar mais alto, empilhar mantém todos', () => {
  const settings = normalize({ rewards: parseRewards(`0 ${DOOR} a\n1000 ${TOAST} b\n5000 ${REGULAR} c\n5000 1576000000000000001 d`) });
  const held = new Set([DOOR, TOAST]);
  let plan = planRewards(settings, 5200, (id) => held.has(id));
  assert.deepEqual(plan.add.sort(), [REGULAR, '1576000000000000001'].sort());
  assert.deepEqual(plan.remove.sort(), [DOOR, TOAST].sort());
  plan = planRewards({ ...settings, rewardMode: 'stack' }, 5200, (id) => held.has(id));
  assert.deepEqual(plan.remove, []);
  assert.equal(plan.add.length, 2);
  plan = planRewards(settings, 500, (id) => id === DOOR);
  assert.deepEqual(plan.add, []);
  assert.deepEqual(plan.remove, []);
  assert.throws(() => parseRewards('mil 123'), /inválida/);
  assert.throws(() => parseBonuses('role 12345 99'), /multiplicador/);
  assert.deepEqual(parseBonuses('role 1234567 1,5'), [{ kind: 'role', id: '1234567', multiplier: 1.5 }]);
});

test('mensagem: dá XP e o cargo do nível 0, respeita intervalo, bloqueios e bônus', async () => {
  const env = build();
  const ana = env.person('100000001');
  assert.ok(await env.xp.onMessage(env.message(ana)));
  assert.equal(env.xp.getUser(ana.id).xp, 10);
  assert.ok(ana.held.has(DOOR));
  assert.equal(await env.xp.onMessage(env.message(ana)), null);
  env.tick(61_000);
  await env.xp.onMessage(env.message(ana));
  assert.equal(env.xp.getUser(ana.id).xp, 20);
  assert.equal(env.xp.getUser(ana.id).messages, 2);

  env.xp.save({ blockedChannelIds: ['1590000000000000040'] });
  env.tick(61_000);
  assert.equal(await env.xp.onMessage(env.message(ana)), null);
  env.xp.save({ blockedChannelIds: [], blockedRoleIds: ['1590000000000000008'] });
  const bob = env.person('100000002', ['1590000000000000008']);
  assert.equal(await env.xp.onMessage(env.message(bob)), null);
  env.xp.save({ blockedRoleIds: [], bonuses: 'role 1590000000000000009 2\nchannel 1590000000000000010 3' });
  const vip = env.person('100000003', ['1590000000000000009']);
  await env.xp.onMessage(env.message(vip));
  assert.equal(env.xp.getUser(vip.id).xp, 20);
  env.tick(61_000);
  await env.xp.onMessage(env.message(vip, 'oi', { id: '1590000000000000010' }));
  assert.equal(env.xp.getUser(vip.id).xp, 50);
  const bot = { ...env.message(ana), author: { id: 'B', bot: true } };
  assert.equal(await env.xp.onMessage(bot), null);
});

test('subir de nível troca o cargo anterior pelo novo e avisa quando ligado', async () => {
  const env = build();
  const ana = env.person('100000001');
  env.xp.save({ levelUp: { enabled: true, mode: 'same' } });
  env.xp.setXp(ana.id, 990);
  await env.xp.applyRewards(ana, 990);
  assert.ok(ana.held.has(DOOR));
  const sent = [];
  const channel = { id: 'CH', parentId: '1590000000000000040', send: async (payload) => { sent.push(payload); } };
  await env.xp.onMessage(env.message(ana, 'oi', channel));
  assert.ok(ana.held.has(TOAST));
  assert.ok(!ana.held.has(DOOR));
  assert.equal(sent.length, 1);
  assert.match(sent[0].embeds[0].data.description, /<@100000001> chegou ao nível 1 e ganhou o cargo <@&1576347444428538087>/);
  assert.equal(sent[0].embeds[0].data.image.url, 'https://i.ibb.co/xKckJCZV/3d2f9945-df2c-4cbb-b1ab-4b288a0daa99.png');
  assert.equal(sent[0].content, '<@100000001>');
  env.xp.save({ levelUp: { enabled: true, mode: 'dm' } });
  env.xp.setXp(ana.id, 1990);
  env.tick(61_000);
  const dms = [];
  ana.user.send = async (payload) => { dms.push(payload); };
  await env.xp.onMessage(env.message(ana));
  assert.equal(dms.length, 1);
});

test('call: dá XP por minuto só com companhia, ignora ensurdecidos, AFK e calls bloqueadas', async () => {
  const env = build();
  const a = env.person('100000001');
  const b = env.person('100000002');
  const c = env.person('100000003');
  c.voice = { selfDeaf: true };
  const lonely = env.person('100000004');
  const call = { id: '1590000000000000051', type: ChannelType.GuildVoice, members: new Map([[a.id, a], [b.id, b], [c.id, c]]) };
  const solo = { id: '1590000000000000052', type: ChannelType.GuildVoice, members: new Map([[lonely.id, lonely]]) };
  const afk = { id: '1590000000000000099', type: ChannelType.GuildVoice, members: new Map([['x', env.person('100000005')], ['y', env.person('100000006')]]) };
  env.guildChannels.set('1590000000000000051', call); env.guildChannels.set('1590000000000000052', solo); env.guildChannels.set('1590000000000000099', afk);
  assert.equal(await env.xp.voiceTick(), 2);
  assert.equal(env.xp.getUser(a.id).xp, 5);
  assert.equal(env.xp.getUser(a.id).voice_seconds, 60);
  assert.equal(env.xp.getUser(c.id), null);
  assert.equal(env.xp.getUser(lonely.id), null);
  env.xp.save({ blockedVoiceChannelIds: ['1590000000000000051'] });
  assert.equal(await env.xp.voiceTick(), 0);
  env.xp.save({ blockedVoiceChannelIds: [], voice: { requireCompany: false } });
  assert.equal(await env.xp.voiceTick(), 3);
});

test('ranking total, por período e mais ativos', async () => {
  const env = build();
  const a = env.person('100000001');
  const b = env.person('100000002');
  env.xp.addXp(a.id, { xp: 500, messages: 5, voiceSeconds: 600 });
  env.tick(3 * 86_400_000);
  env.xp.addXp(b.id, { xp: 300, messages: 30 });
  env.tick(10 * 86_400_000);
  env.xp.addXp(a.id, { xp: 100, messages: 1 });
  assert.deepEqual(env.xp.board({ metric: 'xp', period: 'all' }).rows.map((row) => [row.user_id, row.xp]), [[a.id, 600], [b.id, 300]]);
  assert.deepEqual(env.xp.board({ metric: 'xp', period: 'today' }).rows.map((row) => row.user_id), [a.id]);
  assert.deepEqual(env.xp.board({ metric: 'xp', period: 'week' }).rows.map((row) => row.user_id), [a.id]);
  assert.deepEqual(env.xp.board({ metric: 'messages', period: 'month' }).rows.map((row) => [row.user_id, row.messages]), [[b.id, 30], [a.id, 6]]);
  assert.deepEqual(env.xp.board({ metric: 'voice', period: 'all' }).rows.map((row) => row.user_id), [a.id]);
  assert.equal(env.xp.rankOf(b.id), 2);
  assert.deepEqual({ ...env.xp.totals('month') }, { members: 2, messages: 36, voice: 600 });
});

test('painéis: publica, edita no lugar, botões e menu respondem só para quem clicou', async () => {
  const env = build();
  const a = env.person('100000001');
  env.xp.addXp(a.id, { xp: 2500, messages: 3 });
  assert.match(await env.xp.publishPanel('ranking', '1590000000000000020'), /publicado/);
  assert.match(await env.xp.publishPanel('active', '1590000000000000021'), /publicado/);
  const ranking = env.channels.get('1590000000000000020').sent[0];
  assert.equal(ranking.payload.embeds[0].data.title, 'Ranking de XP');
  assert.match(ranking.payload.embeds[0].data.description, /<@100000001>/);
  const active = env.channels.get('1590000000000000021').sent[0];
  assert.equal(active.payload.embeds[0].data.title, 'Membros mais ativos');
  assert.match(active.payload.embeds[0].data.description, /Últimos 7 dias/);
  assert.equal(active.payload.components[0].components[0].options.length, 12);
  assert.match(await env.xp.publishPanel('ranking', '1590000000000000020'), /atualizado/);
  assert.equal(env.channels.get('1590000000000000020').sent.length, 1);
  env.xp.addXp(a.id, { xp: 500 });
  await env.xp.refreshPanels();
  assert.match(ranking.payload.embeds[0].data.description, /3\.000/);
  await assert.rejects(() => env.xp.publishPanel('x', '1590000000000000020'), /inválido/);

  const replies = [];
  const pick = { customId: 'xp:pick', values: ['messages:week'], reply: async (payload) => replies.push(payload) };
  await env.xp.onSelect(pick);
  assert.equal(replies[0].flags, 64);
  assert.match(replies[0].embeds[0].data.footer.text, /Mensagens • 7 dias/);
  const me = { customId: 'xp:me', user: a.user, guild: env.guild, reply: async (payload) => replies.push(payload) };
  await env.xp.onButton(me);
  assert.match(replies[1].embeds[0].data.description, /Nível \*\*3\*\*/);
  const more = { customId: 'xp:pg:xp:all:0', message: { flags: { has: () => true } }, update: async (payload) => replies.push(payload) };
  await env.xp.onButton(more);
  assert.equal(replies[2].components[0].components.length, 2);
  assert.equal(await env.xp.onButton({ customId: 'xp:zzz' }), false);
});

test('comandos: rank é público; gerenciar XP só para cargos autorizados; reset geral exige RESET', async () => {
  const env = build();
  const ana = env.person('100000001');
  const boss = env.person('100000009', [MANAGER]);
  const opts = (map) => ({ getUser: (name) => map[name] ?? null, getString: (name) => map[name] ?? null, getInteger: (name) => map[name] ?? null, getChannel: () => null });
  const run = async (member, commandName, map) => {
    const interaction = makeInteraction({ userId: member.id, extra: { member, commandName, channelId: '1590000000000000030', guild: env.guild, options: opts(map) } });
    await env.xp.onCommand(interaction);
    return interaction;
  };
  let reply = await run(ana, 'rank', {});
  assert.equal(reply.replies[0].embeds[0].data.title, 'user100000001');
  reply = await run(ana, 'xp-set', { member: ana.user, amount: 5000 });
  assert.match(reply.replies[0].content, /autorizados/);
  reply = await run(boss, 'xp-set', { member: ana.user, amount: 5000 });
  assert.match(reply.edits[0].content, /5\.000 XP \(nível 5\)/);
  assert.ok(ana.held.has(REGULAR));
  reply = await run(boss, 'xp-add', { member: ana.user, amount: -1000 });
  assert.equal(env.xp.getUser(ana.id).xp, 4000);
  reply = await run(boss, 'xp-reset-all', { confirm: 'reset' });
  assert.match(reply.edits[0].content, /RESET/);
  assert.equal(env.xp.getUser(ana.id).xp, 4000);
  reply = await run(boss, 'xp-reset', { member: ana.user });
  assert.equal(env.xp.getUser(ana.id), null);
  assert.ok(!ana.held.has(REGULAR));
  env.xp.addXp(ana.id, { xp: 10 });
  await run(boss, 'xp-reset-all', { confirm: 'RESET' });
  assert.equal(env.store.sql('SELECT COUNT(*) AS n FROM xp_users').get().n, 0);
});

test('configurações: validação e persistência', () => {
  const env = build();
  assert.equal(env.xp.settings().rewardMode, 'replace');
  env.xp.save({ message: { min: 5, max: 9, cooldownSeconds: 30 }, rewardMode: 'stack' });
  assert.equal(env.xp.settings().message.max, 9);
  assert.throws(() => env.xp.save({ message: { min: 10, max: 5 } }), /mínimo/);
  assert.throws(() => env.xp.save({ levelUp: { mode: 'channel', channelId: '' } }), /canal/);
  assert.throws(() => env.xp.save({ blockedChannelIds: 'abc' }), /inválido/);
  assert.equal(env.xp.settings().rewardMode, 'stack');
});

test('staff nao ganha XP por mensagem', async () => {
  const env = build({ isStaff: async (id) => id === 'boss' });
  const boss = env.person('boss', []);
  const ana = env.person('ana', []);
  assert.equal(await env.xp.onMessage(env.message(boss)), null);
  assert.ok(await env.xp.onMessage(env.message(ana)));
});
