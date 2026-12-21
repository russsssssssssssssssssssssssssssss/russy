const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, Events } = require('discord.js');
const { createEphemeral } = require('../src/ephemeral');
const { createPunishNotice } = require('../src/punishNotice');
const { createWarnings, parseRules, rulesToText, DEFAULT_RULES_TEXT } = require('../src/warnings');
const { createGoodday, SLOTS } = require('../src/goodday');
const { createLogs, CHANNEL_NAMES } = require('../src/logs');
const { createHierarchy, chunkLines } = require('../src/hierarchy');
const { DEFAULTS: XP_DEFAULTS } = require('../src/xp');
const { makeEnv, silent } = require('./helpers');

const GUILD = 'G';
const U1 = '111111111111111111';

function clientWith(extra = {}) {
  const dms = [];
  const deleted = [];
  const channels = new Map();
  const guild = { id: GUILD, channels: { cache: new Map() }, roles: { cache: new Map() }, members: { cache: new Map(), fetch: async () => { throw new Error('ausente'); } }, bans: { fetch: async () => { throw new Error('none'); } }, ...extra.guild };
  const client = {
    user: { id: 'BOT' },
    rest: { delete: async (route) => { if (extra.restFail) { const e = new Error('x'); e.code = extra.restFail; throw e; } deleted.push(route); } },
    guilds: { cache: new Map([[GUILD, guild]]), fetch: async () => guild },
    channels: { fetch: async (id) => channels.get(id) || guild.channels.cache.get(id) || null },
    users: { fetch: async (id) => ({ id, send: async (payload) => { dms.push({ id, payload }); return { id: `m${dms.length}`, channelId: `dm-${id}` }; } }) },
    on: () => {},
  };
  return { client, dms, deleted, guild, channels };
}

test('ephemeral: agenda, apaga no vencimento e tira da fila; 0 minutos não agenda', async () => {
  const parts = makeEnv({});
  const { client, deleted } = clientWith();
  let clock = 1_000_000;
  const ephemeral = createEphemeral({ client, store: parts.store, log: silent, now: () => clock });
  assert.equal(ephemeral.settings().dmMinutes, 10);
  assert.equal(ephemeral.track({ id: 'M1', channelId: 'C1' }), true);
  assert.equal(ephemeral.track(null), false);
  assert.equal(await ephemeral.sweep(), 0);
  clock += 10 * 60_000 + 1;
  assert.equal(await ephemeral.sweep(), 1);
  assert.equal(deleted.length, 1);
  assert.equal(ephemeral.pending(), 0);
  ephemeral.save({ dmMinutes: 0 });
  assert.equal(ephemeral.track({ id: 'M2', channelId: 'C1' }), false);
  assert.throws(() => ephemeral.save({ dmMinutes: 99999 }), /0 a 10080/);
});

test('ephemeral: mensagem que já sumiu sai da fila sem erro', async () => {
  const parts = makeEnv({});
  const { client } = clientWith({ restFail: 10008 });
  let clock = 5;
  const ephemeral = createEphemeral({ client, store: parts.store, log: silent, now: () => clock });
  ephemeral.track({ id: 'M1', channelId: 'C1' }, 10);
  clock += 20;
  assert.equal(await ephemeral.sweep(), 0);
  assert.equal(ephemeral.pending(), 0);
});

test('aviso de punição: imagem por ação, jail usa a padrão, unban e filtro têm imagem própria, DM entra na fila de apagar', async () => {
  const parts = makeEnv({});
  const { client, dms } = clientWith();
  const tracked = [];
  const notice = createPunishNotice({ client, config: parts.config, store: parts.store, log: silent, ephemeral: { track: (m) => tracked.push(m) } });
  const image = (action) => notice.userEmbed({ action, reason: 'x', userName: 'u', actorName: 's' }).toJSON().image.url;
  assert.match(image('ban'), /nMRNv2Y4/);
  assert.match(image('kick'), /7d4qtHBd/);
  assert.match(image('mute'), /931br7xV/);
  assert.match(image('unban'), /d4JTj1J1/);
  assert.match(image('filter'), /POLK/);
  assert.match(image('warn'), /TUPAC/);
  assert.match(image('jail'), /TUPAC/);
  const result = await notice.notify({ userId: U1, action: 'unban', reason: 'perdão' });
  assert.equal(result.dm, true);
  assert.equal(dms.length, 1);
  assert.equal(tracked.length, 1);
  notice.save({ images: { ban: '' } });
  assert.match(image('ban'), /TUPAC/);
  assert.throws(() => notice.save({ images: { ban: 'http://x' } }), /https/);
});

test('aviso com texto próprio (AutoMod) usa o cartão e a imagem do filtro, sem repetir no canal de punições', async () => {
  const parts = makeEnv({});
  const { client, dms, channels } = clientWith();
  const posts = [];
  channels.set('444444444444444444', { id: '444444444444444444', send: async (p) => posts.push(p) });
  const notice = createPunishNotice({ client, config: parts.config, store: parts.store, log: silent });
  notice.save({ channelId: '444444444444444444' });
  await notice.notify({ userId: U1, action: 'filter', reason: 'Cripto', extra: '1/3', description: 'Aviso 1/3', record: false });
  assert.equal(posts.length, 0);
  const embed = dms[0].payload.embeds[0].toJSON();
  assert.match(embed.description, /Aviso 1\/3/);
  assert.match(embed.image.url, /POLK/);
});

test('avisos: regras padrão 3 mute, 5 jail, 6 kick, 7 ban; ban aceita dias de mensagens (máx 7d); salvar vazio vale', () => {
  const parts = makeEnv({});
  const { client } = clientWith();
  const warnings = createWarnings({ client, config: parts.config, store: parts.store, access: {}, isStaff: async () => false, reasons: null, notice: null, punishments: {}, logs: null, log: silent });
  assert.equal(rulesToText(warnings.settings().rules), DEFAULT_RULES_TEXT);
  assert.deepEqual(warnings.settings().rules.map((r) => [r.count, r.action]), [[3, 'mute'], [5, 'jail'], [6, 'kick'], [7, 'ban']]);
  assert.equal(warnings.settings().reinviteMinutes, 60);
  assert.equal(parseRules('7 ban 3d')[0].durationMs, 3 * 86_400_000);
  assert.throws(() => parseRules('7 ban 8d'), /7d/);
  assert.throws(() => parseRules('6 kick 1d'), /duração/);
  warnings.saveRules('');
  assert.deepEqual(warnings.settings().rules, []);
});

test('avisos: ban do aviso 7 apaga 3 dias de mensagens; kick agenda reconvite que sai 1h depois por DM e só uma vez', async () => {
  const parts = makeEnv({});
  const dmsList = [];
  const actions = [];
  const invitesMade = [];
  const member = { id: U1, kickable: true, bannable: true, kick: async () => actions.push('kick') };
  const members = new Map([[U1, member]]);
  const inviteChannel = { id: '1579853576769896499', createInvite: async (options) => { invitesMade.push(options); return { url: 'https://discord.gg/abc' }; } };
  const guild = {
    id: GUILD, ownerId: 'OWNER',
    members: { cache: members, fetch: async (id) => { if (!members.has(id)) throw new Error('x'); return members.get(id); }, ban: async (id, options) => actions.push(['ban', id, options]) },
    channels: { fetch: async (id) => (id === inviteChannel.id ? inviteChannel : null) }, bans: { fetch: async () => { throw new Error('none'); } },
  };
  const client = { user: { id: 'BOT' }, guilds: { cache: new Map([[GUILD, guild]]), fetch: async () => guild }, users: { fetch: async (id) => ({ id, send: async (p) => { dmsList.push({ id, p }); } }) }, on: () => {} };
  let clock = 1_000_000;
  const warnings = createWarnings({ client, config: parts.config, store: parts.store, access: {}, isStaff: async () => false, reasons: null, notice: null, punishments: {}, logs: null, log: silent, now: () => clock });
  warnings.saveRules('6 kick\n7 ban 3d');
  for (let i = 0; i < 6; i += 1) await warnings.add({ userId: U1, moderatorId: 'MOD', reason: 'r', quiet: true });
  assert.deepEqual(actions, ['kick']);
  assert.equal(await warnings.sweep(), 0);
  members.delete(U1);
  clock += 60 * 60_000 + 1;
  assert.equal(await warnings.sweep(), 1);
  assert.equal(dmsList.length, 1);
  assert.match(JSON.stringify(dmsList[0].p.embeds[0].toJSON()), /discord\.gg\/abc/);
  assert.deepEqual([invitesMade[0].maxUses, invitesMade[0].maxAge], [1, 604800]);
  assert.equal(await warnings.sweep(), 0);
  members.set(U1, { ...member, bannable: true });
  await warnings.add({ userId: U1, moderatorId: 'MOD', reason: 'r', quiet: true });
  const ban = actions.find((item) => item[0] === 'ban');
  assert.equal(ban[2].deleteMessageSeconds, 3 * 86_400);
});

test('avisos: reconvite não sai se o membro já voltou ou se está desligado (0)', async () => {
  const parts = makeEnv({});
  const dmsList = [];
  const member = { id: U1 };
  const guild = { id: GUILD, members: { cache: new Map([[U1, member]]), fetch: async () => member }, channels: { fetch: async () => null }, bans: { fetch: async () => { throw new Error('x'); } } };
  const client = { user: { id: 'BOT' }, guilds: { cache: new Map([[GUILD, guild]]), fetch: async () => guild }, users: { fetch: async (id) => ({ id, send: async (p) => dmsList.push(p) }) }, on: () => {} };
  let clock = 10;
  const warnings = createWarnings({ client, config: parts.config, store: parts.store, access: {}, isStaff: async () => false, reasons: null, notice: null, punishments: {}, logs: null, log: silent, now: () => clock });
  assert.equal(warnings.scheduleReinvite(U1), true);
  clock += 61 * 60_000;
  assert.equal(await warnings.sweep(), 0);
  assert.equal(dmsList.length, 0);
  warnings.saveRules('6 kick', { reinviteMinutes: 0 });
  assert.equal(warnings.scheduleReinvite(U1), false);
  assert.throws(() => warnings.saveRules('6 kick', { reinviteMinutes: 99999 }), /0 a 10080/);
});

test('XP: padrões 10 a 15 por mensagem, 60 s de intervalo, 5 por minuto em call', () => {
  assert.deepEqual(XP_DEFAULTS.message, { min: 10, max: 15, cooldownSeconds: 60 });
  assert.equal(XP_DEFAULTS.voice.perMinute, 5);
});

test('bom dia: horário de Brasília, janela de 15 min, uma vez por dia, canal vazio não envia, período desligado não envia', async () => {
  const parts = makeEnv({});
  const posts = [];
  const channel = { send: async (p) => posts.push(p) };
  const client = { channels: { fetch: async () => channel } };
  let clock = Date.parse('2026-12-21T11:05:00Z');
  const goodday = createGoodday({ client, config: parts.config, store: parts.store, log: silent, now: () => clock, random: () => 0 });
  assert.deepEqual(await goodday.tick(), []);
  goodday.save({ channelId: '1590000000000000001' });
  assert.deepEqual(await goodday.tick(), ['morning']);
  const embed = posts[0].embeds[0].toJSON();
  assert.match(embed.title, /BOM DIA/);
  assert.match(embed.description, /🇧🇷/);
  assert.match(embed.description, /🇺🇸/);
  assert.deepEqual(await goodday.tick(), []);
  clock = Date.parse('2026-12-21T11:30:00Z');
  assert.deepEqual(await goodday.tick(), []);
  clock = Date.parse('2026-12-21T17:00:00Z');
  assert.deepEqual(await goodday.tick(), []);
  clock = Date.parse('2026-12-22T00:02:00Z');
  assert.deepEqual(await goodday.tick(), ['night']);
  clock = Date.parse('2026-12-22T11:00:00Z');
  assert.deepEqual(await goodday.tick(), ['morning']);
  assert.throws(() => goodday.save({ slots: { morning: { time: '25:00' } } }), /HH:MM/);
  assert.equal(Object.keys(SLOTS).length, 3);
});

test('logs: acha canais pelo nome só quando é único, ID fixo vence, tipos novos sem canal não enviam', async () => {
  const parts = makeEnv({});
  const sent = [];
  const mk = (id, name) => ({ id, name, isTextBased: () => true, isThread: () => false, send: async (p) => sent.push([id, p]) });
  const list = [mk('1', 'bot-add-logs'), mk('2', '┃channels-logs'), mk('33333', 'emoji-logs'), mk('44444', 'emoji-logs'), mk('5', 'voice-logs')];
  const guild = { id: GUILD, channels: { cache: new Map(list.map((c) => [c.id, c])) } };
  const client = { user: { id: 'BOT' }, channels: { fetch: async (id) => list.find((c) => c.id === id) || null }, on: () => {} };
  const logs = createLogs({ client, config: { ...parts.config, guildId: GUILD, logChannels: {}, logChannelId: '' }, log: silent, store: parts.store });
  const report = logs.discover(guild);
  assert.equal(report.botAdd.status, 'found');
  assert.equal(report.channels.id, '2');
  assert.equal(report.emoji.status, 'ambiguous');
  assert.equal(report.polls.status, 'missing');
  const { EmbedBuilder } = require('discord.js');
  assert.equal(await logs.send('botAdd', new EmbedBuilder().setTitle('x')), true);
  assert.equal(await logs.send('emoji', new EmbedBuilder().setTitle('x')), false);
  assert.equal(await logs.send('polls', new EmbedBuilder().setTitle('x')), false);
  logs.saveTypeOverrides({ emoji: '33333' });
  assert.equal(await logs.send('emoji', new EmbedBuilder().setTitle('x')), true);
  assert.equal(sent.at(-1)[0], '33333');
  assert.throws(() => logs.saveTypeOverrides({ nada: '3' }), /desconhecido/);
  assert.ok(Object.keys(CHANNEL_NAMES).includes('webhooks'));
});

test('logs: handlers novos existem para canais, cargos, emoji, convites, enquetes, palco, tópicos, webhooks e AutoMod; canal temporário é ignorado', async () => {
  const parts = makeEnv({});
  const sent = [];
  const client = { user: { id: 'BOT' }, channels: { fetch: async (id) => ({ send: async (p) => sent.push([id, p]) }) }, on: () => {} };
  const config = { ...parts.config, guildId: GUILD, logChannels: { channels: 'CH', roles: 'RO', invites: 'IN', automod: 'AU', users: 'US', polls: 'PO', botAdd: 'BA' }, logChannelId: '' };
  const logs = createLogs({ client, config, log: silent, store: parts.store, skipChannel: (channel) => channel.parentId === 'TEMP' });
  for (const key of [Events.ChannelCreate, Events.ChannelDelete, Events.ChannelUpdate, Events.GuildRoleCreate, Events.GuildRoleDelete, Events.GuildRoleUpdate, Events.GuildEmojiCreate, Events.GuildStickerCreate,
    Events.GuildSoundboardSoundCreate, Events.GuildScheduledEventCreate, Events.InviteCreate, Events.InviteDelete, Events.MessagePollVoteAdd, Events.StageInstanceCreate, Events.GuildUpdate, Events.ThreadCreate, Events.WebhooksUpdate,
    Events.AutoModerationActionExecution, Events.UserUpdate]) {
    assert.equal(typeof logs.handlers[key], 'function', String(key));
  }
  const guild = { id: GUILD, fetchAuditLogs: async () => ({ entries: new Map() }) };
  await logs.handlers[Events.ChannelCreate]({ id: 'X', name: 'sala', type: ChannelType.GuildVoice, parentId: 'TEMP', guild, isThread: () => false });
  assert.equal(sent.length, 0);
  await logs.handlers[Events.ChannelCreate]({ id: 'X', name: 'sala', type: ChannelType.GuildText, parentId: 'OK', guild, isThread: () => false });
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'CH');
  await logs.handlers[Events.GuildRoleUpdate]({ name: 'a', hexColor: '#000000', hoist: false, mentionable: false, permissions: { bitfield: 1n } }, { id: 'R', guild, name: 'b', hexColor: '#000000', hoist: false, mentionable: false, permissions: { bitfield: 1n } });
  assert.equal(sent.at(-1)[0], 'RO');
  await logs.handlers[Events.GuildRoleUpdate]({ name: 'a', hexColor: '#000000', hoist: false, mentionable: false, permissions: { bitfield: 1n } }, { id: 'R', guild, name: 'a', hexColor: '#000000', hoist: false, mentionable: false, permissions: { bitfield: 1n } });
  assert.equal(sent.length, 2);
  await logs.handlers[Events.InviteCreate]({ guild, code: 'abc', channelId: '9', inviter: { id: '5' }, maxUses: 0, expiresTimestamp: null });
  assert.equal(sent.at(-1)[0], 'IN');
  await logs.handlers[Events.UserUpdate]({ username: 'a', globalName: 'A', avatar: 'x' }, { id: '7', username: 'b', globalName: 'A', avatar: 'x' });
  assert.equal(sent.at(-1)[0], 'US');
  await logs.handlers[Events.GuildMemberAdd]({ guild, user: { id: 'B', bot: true, username: 'bot' }, id: 'B' });
  assert.equal(sent.at(-1)[0], 'BA');
});

test('hierarquia: cargos apagados e repetidos somem, Staff por ID e por nome único, ordenada pela posição', async () => {
  const parts = makeEnv({});
  const role = (id, name, position, extra = {}) => ({ id, name, position, managed: false, ...extra });
  const roles = [role('1576347443606462464', 'Porta', 1), role('1576347444428538087', 'Primeiro', 2), role('1583916581761851473', 'Gerente/Manager', 50), role('900000000000000001', 'Admin', 60), role('900000000000000002', 'Nash', 55), role('900000000000000003', 'Admin', 10)];
  const guild = { id: GUILD, roles: { cache: new Map(roles.map((r) => [r.id, r])) } };
  const sent = [];
  const channel = { send: async (p) => { const m = { id: `M${sent.length}`, edit: async () => {}, delete: async () => {} }; sent.push(p); return m; }, messages: { fetch: async () => null } };
  const client = { guilds: { cache: new Map([[GUILD, guild]]) }, channels: { fetch: async () => channel } };
  const xp = { settings: () => ({ rewards: [{ xp: 0, roleId: '1576347443606462464' }, { xp: 1000, roleId: '1576347444428538087' }, { xp: 1000, roleId: '1576347444428538087' }, { xp: 180000, roleId: '1576749657919594626' }] }) };
  const hierarchy = createHierarchy({ client, config: { ...parts.config, guildId: GUILD, staffRoleIds: ['1583916581761851473'], ownerRoleId: '', xp: { hierarchyChannelId: '1579853586722988144' } }, store: parts.store, access: { roles: () => [] }, xp, log: silent });
  const built = hierarchy.build(guild);
  assert.equal(built.rewardCount, 2);
  assert.equal(built.skipped, 1);
  const staffText = built.embeds.at(-1).toJSON().description;
  assert.match(staffText, /1583916581761851473/);
  assert.match(staffText, /900000000000000002/);
  assert.doesNotMatch(staffText, /900000000000000001/);
  assert.ok(built.unmatched.includes('Admin'));
  const message = await hierarchy.publish();
  assert.match(message, /2 cargos de nível/);
  assert.equal(sent.length, built.embeds.length);
  assert.equal(chunkLines(['a'.repeat(3000), 'b'.repeat(3000)]).length, 2);
});

test('guia das calls temporarias traz o botao de criar', () => {
  const { guidePayload } = require('../src/tempvoice');
  const payload = guidePayload({ afkMinutes: 10 });
  const ids = payload.components.flatMap((row) => row.components.map((button) => button.data.custom_id));
  assert.deepEqual(ids, ['tv:btn:create']);
});

test('AFK sem gifs salvos usa os padrao e manda o link quando nao resolve', async () => {
  const { createAfk } = require('../src/afk');
  const { makeEnv, silent } = require('./helpers');
  const env = makeEnv();
  env.store.setMeta('afk_v1', JSON.stringify({ gifUrls: [] }));
  const sent = [];
  const afk = createAfk({ client: env.client, config: env.config, store: env.store, log: silent, fetchImpl: async () => ({ ok: false, text: async () => '' }), random: () => 0 });
  assert.ok(afk.settings().gifUrls.length >= 1);
  await afk.dm({ send: async (m) => { sent.push(m); } }, 10);
  assert.equal(sent.length, 2);
  assert.match(sent[1].content, /^https:\/\/tenor\.com\//);
});
