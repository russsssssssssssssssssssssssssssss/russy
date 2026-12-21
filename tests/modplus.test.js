const test = require('node:test');
const assert = require('node:assert/strict');
const { createReasons, parseText, toText, DEFAULT_REASONS } = require('../src/reasons');
const { createPunishNotice } = require('../src/punishNotice');
const { createWarnings, parseRules, rulesToText } = require('../src/warnings');
const { createInvites, codesIn } = require('../src/invites');
const { createLogs, EVENT_KEYS, parseEventLines, eventsToText } = require('../src/logs');
const { makeEnv, silent } = require('./helpers');

const GUILD = 'G';
const U1 = '111111111111111111';
const U2 = '222222222222222222';
const MOD = '333333333333333333';
const LOGCH = '444444444444444444';

function world(extraConfig = {}) {
  const parts = makeEnv({});
  const config = { ...parts.config, ...extraConfig };
  const dms = [];
  const sentByChannel = new Map();
  const channelFor = (id) => {
    if (!sentByChannel.has(id)) sentByChannel.set(id, { id, sent: [], send: async (payload) => { sentByChannel.get(id).sent.push(payload); return { id: `${id}-m`, delete: async () => {} }; } });
    return sentByChannel.get(id);
  };
  const actions = [];
  const members = new Map();
  const memberOf = (id, extra = {}) => {
    const member = {
      id, user: { id, bot: false, username: `u${id}` }, bannable: true, kickable: true, roles: { cache: { has: () => false }, highest: { comparePositionTo: () => 1 } },
      kick: async (reason) => actions.push(['kick', id, reason]), ...extra,
    };
    members.set(id, member);
    return member;
  };
  const guild = {
    id: GUILD, ownerId: '999999999999999999',
    members: { cache: members, fetch: async (id) => { if (!members.has(id)) throw new Error('Unknown'); return members.get(id); }, ban: async (id, options) => actions.push(['ban', id, options]) },
  };
  const handlers = [];
  const client = {
    user: { id: 'BOT' },
    guilds: { cache: new Map([[GUILD, guild]]), fetch: async () => guild },
    channels: { fetch: async (id) => channelFor(id) },
    users: { fetch: async (id) => ({ send: async (payload) => { if (id === 'closed') throw new Error('DMs fechadas'); dms.push({ id, payload }); } }) },
    on: (event, handler) => handlers.push([event, handler]),
    fetchInvite: async (code) => (code === 'ownserver' ? { guild: { id: GUILD } } : { guild: { id: 'OUTRO' } }),
  };
  return { parts, config, client, dms, channelFor, sentByChannel, actions, memberOf, handlers, guild };
}

const embedsOf = (payload) => payload.embeds.map((embed) => embed.toJSON());

test('motivos: padrões, resolução por qualquer metade do nome, sem acento e texto livre', () => {
  const { parts } = world();
  const reasons = createReasons({ store: parts.store });
  assert.equal(reasons.list().length, DEFAULT_REASONS.length);
  assert.equal(reasons.resolve('SCAM').key, 'golpe/scam');
  assert.equal(reasons.resolve('assedio').key, 'assedio/harrassment');
  assert.equal(reasons.resolve('gravacao').key, 'gravação/recording');
  assert.equal(reasons.resolve('divdm').durationMs, 3_600_000);
  assert.equal(reasons.resolve('divdm').deleteDays, 3);
  const free = reasons.resolve('motivo qualquer');
  assert.equal(free.key, null);
  assert.equal(free.text, 'motivo qualquer');
});

test('motivos: texto de edição faz ida e volta, valida limites e salva', () => {
  const { parts } = world();
  const reasons = createReasons({ store: parts.store });
  const again = parseText(toText(reasons.list()));
  assert.equal(again.length, DEFAULT_REASONS.length);
  assert.deepEqual(again.map((item) => item.key), DEFAULT_REASONS.map((item) => item.key));
  assert.throws(() => parseText('so um | | | '), /texto do motivo|Linha inválida/);
  assert.throws(() => parseText('a | | 9 | texto'), /0 a 7/);
  assert.throws(() => parseText('a | xx | 0 | texto'));
  assert.throws(() => parseText('a | | 0 | t\na | | 0 | t'), /repetido/);
  reasons.save(parseText('flood | 30m | 2 | Texto do flood'));
  assert.equal(reasons.list().length, 1);
  assert.equal(reasons.resolve('flood').durationMs, 1_800_000);
  assert.ok(Array.isArray(reasons.suggestions('fl')));
});

test('registro de punições: DM com a mensagem padrão e registro no canal configurado', async () => {
  const w = world();
  const notice = createPunishNotice({ client: w.client, config: { ...w.config, punishNoticeChannelId: LOGCH }, store: w.parts.store, log: silent });
  assert.equal(notice.settings().channelId, LOGCH);
  const result = await notice.notify({ userId: U1, action: 'ban', reason: 'spam', actorId: MOD });
  assert.deepEqual(result, { dm: true, channel: true });
  const dm = embedsOf(w.dms[0].payload)[0];
  assert.match(dm.title, /MODERA/);
  assert.ok(dm.fields.some((field) => /Ação/.test(field.name)));
  assert.ok(dm.fields.some((field) => /spam/.test(field.value)));
  const record = embedsOf(w.channelFor(LOGCH).sent[0])[0];
  assert.match(record.description, new RegExp(U1));
  assert.match(record.description, new RegExp(MOD));
});

test('registro de punições: DM fechada não derruba o registro e avisa no rodapé', async () => {
  const w = world();
  const notice = createPunishNotice({ client: w.client, config: w.config, store: w.parts.store, log: silent });
  notice.save({ channelId: LOGCH });
  const result = await notice.notify({ userId: 'closed', action: 'kick', reason: 'x', actorId: MOD });
  assert.deepEqual(result, { dm: false, channel: true });
  assert.match(embedsOf(w.channelFor(LOGCH).sent[0])[0].footer.text, /DM não entregue/);
});

test('registro de punições: valida imagem, cor e canal, e pode desligar a DM e os detalhes', async () => {
  const w = world();
  const notice = createPunishNotice({ client: w.client, config: w.config, store: w.parts.store, log: silent });
  assert.throws(() => notice.save({ image: 'http://x.com/a.png' }), /https/);
  assert.throws(() => notice.save({ color: 'zzzzzz' }), /Cor/);
  assert.throws(() => notice.save({ channelId: 'abc' }), /inválido/);
  notice.save({ dm: false, showDetails: false, color: 'ff0000', image: 'https://exemplo.com/a.png', images: { warn: '' } });
  assert.equal(notice.settings().color, 0xff0000);
  const result = await notice.notify({ userId: U1, action: 'warn', reason: 'x', actorId: MOD });
  assert.equal(result.dm, false);
  assert.equal(w.dms.length, 0);
  const embed = notice.userEmbed({ action: 'warn', reason: 'x', userName: 'u', actorName: 's' }).toJSON();
  assert.equal(embed.fields, undefined);
  assert.equal(embed.image.url, 'https://exemplo.com/a.png');
});

test('avisos: regras em texto, validação e ida e volta', () => {
  assert.deepEqual(parseRules('3 mute 1d\n5 kick\n7 ban').map((rule) => [rule.count, rule.action]), [[3, 'mute'], [5, 'kick'], [7, 'ban']]);
  assert.equal(rulesToText(parseRules('3 mute 1d\n5 kick')), '3 mute 1d\n5 kick');
  assert.throws(() => parseRules('3 explodir'), /inválida/);
  assert.throws(() => parseRules('5 kick 1d'), /duração/);
  assert.throws(() => parseRules('3 mute 1d\n3 ban'), /duas regras/);
});

function warningsSetup(w, extra = {}) {
  const reasons = createReasons({ store: w.parts.store });
  const notice = createPunishNotice({ client: w.client, config: w.config, store: w.parts.store, log: silent });
  notice.save({ channelId: LOGCH });
  const modLog = [];
  const punishCalls = [];
  const punishments = {
    mute: async (actor, userId, options) => { punishCalls.push(['mute', userId, options]); return '🔇 ok'; },
    jail: async (actor, userId, options) => { punishCalls.push(['jail', userId, options]); return '🔒 ok'; },
  };
  const access = { canManage: (member) => Boolean(member?.manager) };
  const warnings = createWarnings({
    client: w.client, config: w.config, store: w.parts.store, access, isStaff: async (id) => id === MOD, reasons, notice, punishments,
    logs: { moderation: async (entry) => { modLog.push(entry); } }, log: silent, ...extra,
  });
  return { warnings, notice, reasons, modLog, punishCalls };
}

test('avisos: registra com motivo predefinido, conta ativos e notifica', async () => {
  const w = world();
  w.memberOf(U1);
  const { warnings, modLog } = warningsSetup(w);
  const first = await warnings.add({ userId: U1, moderatorId: MOD, reason: 'spam' });
  assert.equal(first.total, 1);
  assert.match(warnings.find(first.id).reason, /spam|flood/i);
  assert.equal(w.dms.length, 1);
  assert.equal(w.channelFor(LOGCH).sent.length, 1);
  assert.equal(modLog.length, 1);
  await warnings.add({ userId: U1, moderatorId: MOD, reason: 'texto livre' });
  assert.equal(warnings.count(U1), 2);
});

test('avisos: regra dispara mute no total certo e ban/kick respeitam o cargo do bot', async () => {
  const w = world();
  const target = w.memberOf(U1);
  const { warnings, punishCalls } = warningsSetup(w);
  warnings.saveRules('2 mute 1d\n3 kick\n4 ban');
  await warnings.add({ userId: U1, moderatorId: MOD, reason: 'a' });
  assert.equal(punishCalls.length, 0);
  const second = await warnings.add({ userId: U1, moderatorId: MOD, reason: 'b' });
  assert.equal(punishCalls[0][0], 'mute');
  assert.equal(punishCalls[0][2].durationMs, 86_400_000);
  assert.equal(punishCalls[0][2].automated, true);
  assert.match(second.outcome, /mute/);
  const third = await warnings.add({ userId: U1, moderatorId: MOD, reason: 'c' });
  assert.equal(w.actions.find((item) => item[0] === 'kick')[1], U1);
  assert.match(third.outcome, /expuls/);
  target.bannable = false;
  const fourth = await warnings.add({ userId: U1, moderatorId: MOD, reason: 'd' });
  assert.match(fourth.outcome, /falhou/);
  assert.equal(w.actions.some((item) => item[0] === 'ban'), false);
});

test('avisos: ban dispara quando o cargo alcança e a DM sai antes', async () => {
  const w = world();
  w.memberOf(U2);
  const { warnings } = warningsSetup(w);
  warnings.saveRules('1 ban');
  const result = await warnings.add({ userId: U2, moderatorId: MOD, reason: 'golpe' });
  assert.match(result.outcome, /banimento/);
  assert.equal(w.actions[0][0], 'ban');
  assert.equal(w.dms.length, 1);
});

function interactionFor(name, options, { userId = MOD, manager = false } = {}) {
  const replies = [];
  return {
    replies, commandName: name, user: { id: userId }, member: { id: userId, manager, roles: { highest: { comparePositionTo: () => 1 } } },
    options: {
      getUser: (key) => options[key], getString: (key) => options[key] ?? null, getInteger: (key) => options[key],
    },
    reply: async (payload) => replies.push(payload), deferReply: async () => {}, editReply: async (payload) => replies.push(payload),
  };
}

test('avisos: comandos exigem Staff, listam, removem e limpam', async () => {
  const w = world();
  w.memberOf(U1);
  const { warnings } = warningsSetup(w);
  const denied = interactionFor('warning-add', { member: { id: U1, bot: false }, reason: 'spam' }, { userId: U2 });
  await warnings.onCommand(denied);
  assert.match(denied.replies[0].content, /Staff/);
  assert.equal(warnings.count(U1), 0);

  const add = interactionFor('warning-add', { member: { id: U1, bot: false }, reason: 'spam' });
  await warnings.onCommand(add);
  assert.match(add.replies[0].content, /Avisos ativos: 1/);
  const self = interactionFor('warning-add', { member: { id: MOD, bot: false }, reason: 'x' });
  await warnings.onCommand(self);
  assert.match(self.replies[0].content, /Não dá/);

  const list = interactionFor('warning-list', { member: { id: U1, username: 'um' } });
  await warnings.onCommand(list);
  assert.match(list.replies[0].embeds[0].toJSON().description, /#1/);

  const remove = interactionFor('warning-remove', { id: 1 });
  await warnings.onCommand(remove);
  assert.match(remove.replies[0].content, /removido/);
  assert.equal(warnings.count(U1), 0);
  const again = interactionFor('warning-remove', { id: 1 });
  await warnings.onCommand(again);
  assert.match(again.replies[0].content, /já removido|não encontrado/);

  await warnings.add({ userId: U1, moderatorId: MOD, reason: 'a' });
  await warnings.add({ userId: U1, moderatorId: MOD, reason: 'b' });
  const clear = interactionFor('warning-clear', { member: { id: U1 } });
  await warnings.onCommand(clear);
  assert.match(clear.replies[0].content, /2 aviso/);
  assert.equal(warnings.count(U1), 0);
});

function inviteSetup(w, { staff = [], withWarnings = true } = {}) {
  const added = [];
  const modLog = [];
  const warnings = { add: async (entry) => { added.push(entry); return { total: added.length, outcome: null }; } };
  const access = { canManage: (member) => Boolean(member?.manager) };
  const invites = createInvites({
    client: w.client, config: { ...w.config, guildId: GUILD }, store: w.parts.store, access, isStaff: async (id) => staff.includes(id),
    warnings: withWarnings ? warnings : null, logs: { moderation: async (entry) => { modLog.push(entry); } }, log: silent,
  });
  return { invites, added, modLog };
}

function messageOf(w, content, { authorId = U1, channelId = '555555555555555555', member = null } = {}) {
  const deleted = [];
  const channel = w.channelFor(channelId);
  channel.type = 0;
  const author = { id: authorId, bot: false };
  return {
    deleted, guildId: GUILD, channelId, channel, content, author, system: false, webhookId: null,
    member: member || w.memberOf(authorId), delete: async () => { deleted.push(true); },
  };
}

test('convites: reconhece vários formatos de link', () => {
  assert.deepEqual(codesIn('olha discord.gg/abc123 e https://discord.com/invite/XyZ e dsc.gg/foo'), ['abc123', 'xyz', 'foo']);
  assert.deepEqual(codesIn('sem convite aqui, discord.com/channels/1/2'), []);
});

test('convites: apaga convite de outro servidor, registra, avisa e responde', async () => {
  const w = world();
  const { invites, added, modLog } = inviteSetup(w);
  const message = messageOf(w, 'entra no meu discord.gg/outroserver');
  const result = await invites.check(message);
  assert.deepEqual(result.codes, ['outroserver']);
  assert.equal(message.deleted.length, 1);
  assert.equal(added.length, 1);
  assert.equal(added[0].userId, U1);
  assert.equal(modLog.length, 1);
  assert.match(message.channel.sent[0].content, new RegExp(U1));
  assert.equal(w.parts.store.sql("SELECT COUNT(*) AS n FROM mod_actions WHERE action = 'invite-block'").get().n, 1);
});

test('convites: convite do próprio servidor passa quando permitido e bloqueia quando não', async () => {
  const w = world();
  const { invites } = inviteSetup(w);
  const ok = messageOf(w, 'discord.gg/ownserver');
  assert.equal(await invites.check(ok), null);
  assert.equal(ok.deleted.length, 0);
  invites.save({ allowOwnServer: false });
  const blocked = messageOf(w, 'discord.gg/ownserver');
  assert.ok(await invites.check(blocked));
  assert.equal(blocked.deleted.length, 1);
});

test('convites: Staff, gerentes, cargos e canais liberados, bots e desligado não são bloqueados', async () => {
  const w = world();
  const { invites, added } = inviteSetup(w, { staff: [MOD] });
  assert.equal(await invites.check(messageOf(w, 'discord.gg/x1x1', { authorId: MOD })), null);
  const manager = w.memberOf(U2, { manager: true });
  assert.equal(await invites.check(messageOf(w, 'discord.gg/x2x2', { authorId: U2, member: manager })), null);
  invites.save({ exemptChannelIds: ['666666666666666666'] });
  assert.equal(await invites.check(messageOf(w, 'discord.gg/x3x3', { channelId: '666666666666666666' })), null);
  invites.save({ exemptChannelIds: [], exemptRoleIds: ['777777777777777777'] });
  const withRole = w.memberOf(U1, { roles: { cache: { has: (id) => id === '777777777777777777' } } });
  assert.equal(await invites.check(messageOf(w, 'discord.gg/x4x4', { member: withRole })), null);
  const bot = messageOf(w, 'discord.gg/x5x5');
  bot.author.bot = true;
  assert.equal(await invites.check(bot), null);
  invites.save({ exemptRoleIds: [], enabled: false });
  assert.equal(await invites.check(messageOf(w, 'discord.gg/x6x6')), null);
  assert.equal(added.length, 0);
});

test('convites: sem aviso configurado só apaga, e valida IDs', async () => {
  const w = world();
  const { invites, added } = inviteSetup(w);
  invites.save({ warn: false, message: '' });
  const message = messageOf(w, 'discord.gg/lixo99');
  await invites.check(message);
  assert.equal(message.deleted.length, 1);
  assert.equal(added.length, 0);
  assert.equal(message.channel.sent.length, 0);
  assert.throws(() => invites.save({ exemptRoleIds: 'abc' }), /inválido/);
});

test('registro de eventos: texto, validação e ida e volta', () => {
  assert.deepEqual(Object.keys(parseEventLines('messageDelete off\nmemberJoin on 888888888888888888').events), ['messageDelete', 'memberJoin']);
  assert.throws(() => parseEventLines('inexistente on'), /inválida/);
  assert.throws(() => parseEventLines('memberJoin talvez'), /inválida/);
  const w = world();
  const logs = createLogs({ client: w.client, config: w.config, log: silent, store: w.parts.store });
  const saved = logs.saveEventSettings({ defaultChannelId: '999999999999999991', events: parseEventLines('memberJoin off').events });
  assert.equal(saved.events.memberJoin.enabled, false);
  assert.match(eventsToText(logs.eventSettings()), /memberJoin off/);
  assert.match(eventsToText(logs.eventSettings()), /messageDelete on/);
  assert.throws(() => logs.saveEventSettings({ defaultChannelId: 'x' }), /inválido/);
  assert.throws(() => logs.saveEventSettings({ events: { nada: {} } }), /desconhecido/);
  assert.ok(Object.keys(EVENT_KEYS).length >= 10);
});

test('registro de eventos: desligado não envia, canal próprio vence e canal padrão cobre o resto', async () => {
  const w = world({ logChannelId: '', logChannels: {} });
  const logs = createLogs({ client: w.client, config: { ...w.config, logChannelId: '', logChannels: {} }, log: silent, store: w.parts.store });
  const embed = { setTimestamp() { return this; } };
  await logs.send('members', embed, 'memberJoin');
  assert.equal(w.sentByChannel.size, 0);
  logs.saveEventSettings({ defaultChannelId: '999999999999999991', events: { memberJoin: { enabled: true, channelId: '999999999999999992' }, memberLeave: { enabled: false } } });
  await logs.send('members', embed, 'memberJoin');
  await logs.send('members', embed, 'memberLeave');
  await logs.send('messages', embed, 'messageDelete');
  assert.equal(w.channelFor('999999999999999992').sent.length, 1);
  assert.equal(w.channelFor('999999999999999991').sent.length, 1);
});
