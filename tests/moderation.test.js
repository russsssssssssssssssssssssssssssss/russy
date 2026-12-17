const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, Events } = require('discord.js');
const { createModeration } = require('../src/moderation');
const { createLogs } = require('../src/logs');
const { silent } = require('./helpers');

const role = (position) => ({ position, comparePositionTo(other) { return this.position - other.position; } });

function member(id, position, extra = {}) {
  const calls = [];
  const object = {
    id, user: { id, username: `u${id}`, bot: false, tag: `u${id}#0` }, displayName: `nome${id}`, roles: { highest: role(position) },
    bannable: true, kickable: true, moderatable: true, calls,
    kick: async (reason) => calls.push(['kick', reason]),
    timeout: async (ms, reason) => calls.push(['timeout', ms, reason]),
    voice: { channelId: null, serverMute: false, setChannel: async (channel, reason) => calls.push(['setChannel', channel?.id ?? null, reason]), setMute: async (value, reason) => calls.push(['setMute', value, reason]) },
    ...extra,
  };
  return object;
}

function setup() {
  const actions = [];
  const modLogs = [];
  const members = new Map([['11111', member('11111', 10)], ['22222', member('22222', 5)], ['33333', member('33333', 20)], ['99999', member('99999', 1)]]);
  const channels = new Map([
    ['V1', { id: 'V1', name: 'Sala', type: ChannelType.GuildVoice, members: new Map() }],
    ['S1', { id: 'S1', name: 'Palco', type: ChannelType.GuildStageVoice, members: new Map() }],
    ['T1', { id: 'T1', name: 'texto', type: ChannelType.GuildText, members: new Map() }],
  ]);
  const guild = {
    id: 'G', ownerId: '99999',
    members: {
      cache: members, fetch: async (id) => { if (!members.has(id)) throw new Error('Unknown'); return members.get(id); },
      ban: async (id, options) => actions.push(['ban', id, options]), unban: async (id, reason) => actions.push(['unban', id, reason]),
    },
    channels: { cache: channels },
  };
  const client = { user: { id: 'BOT' }, guilds: { cache: new Map([['G', guild]]) }, on() {} };
  const store = { addModAction: (row) => actions.push(['stored', row.action, row.targetId]) };
  const staffIds = ['11111', '33333'];
  const moderation = createModeration({
    client, config: { guildId: 'G' }, store, isStaff: async (id) => staffIds.includes(id),
    logs: { moderation: async (entry) => { modLogs.push(entry); } }, log: silent,
  });
  return { moderation, members, channels, actions, modLogs };
}

test('moderação: só Staff age e ninguém age em si, no dono ou em cargo igual ou maior', async () => {
  const { moderation, members, actions } = setup();
  assert.match(await moderation.run('22222', 'kick', { userId: '33333' }), /Somente a Staff/);
  assert.match(await moderation.run('11111', 'kick', { userId: '11111' }), /si mesmo/);
  assert.match(await moderation.run('11111', 'kick', { userId: '99999' }), /dono/);
  assert.match(await moderation.run('11111', 'ban', { userId: '33333' }), /cargo igual ou maior/);
  assert.equal(members.get('33333').calls.length, 0);
  assert.equal(actions.length, 0);
});

test('moderação: ban com motivo registrado, kick, mute em minutos com limite e unmute', async () => {
  const { moderation, members, actions, modLogs } = setup();
  assert.match(await moderation.run('11111', 'ban', { userId: '22222', reason: 'spam', deleteDays: 3 }), /banido/);
  const ban = actions.find((item) => item[0] === 'ban');
  assert.equal(ban[2].deleteMessageSeconds, 3 * 86400);
  assert.match(ban[2].reason, /spam.*por u11111/);
  assert.equal(modLogs.at(-1).label, 'Banimento');
  assert.match(await moderation.run('11111', 'kick', { userId: '22222', reason: 'x' }), /expulso/);
  assert.equal(members.get('22222').calls[0][0], 'kick');
  assert.match(await moderation.run('11111', 'mute', { userId: '22222', minutes: 0 }), /minutos/);
  assert.match(await moderation.run('11111', 'mute', { userId: '22222', minutes: 50000 }), /minutos/);
  assert.match(await moderation.run('11111', 'mute', { userId: '22222', minutes: 15, reason: 'flood' }), /15 min/);
  assert.equal(members.get('22222').calls.at(-1)[1], 15 * 60000);
  await moderation.run('11111', 'unmute', { userId: '22222' });
  assert.equal(members.get('22222').calls.at(-1)[1], null);
  assert.equal(actions.filter((item) => item[0] === 'stored').length, 4);
});

test('moderação: bot sem hierarquia (bannable falso) é avisado e nada é executado', async () => {
  const { moderation, members, actions } = setup();
  members.get('22222').bannable = false;
  assert.match(await moderation.run('11111', 'ban', { userId: '22222' }), /cargo do bot/);
  assert.equal(actions.length, 0);
});

test('moderação: banir e desbanir por ID de quem não está no servidor', async () => {
  const { moderation, actions } = setup();
  assert.match(await moderation.run('11111', 'ban', { userId: '77777', reason: 'raid' }), /banido/);
  assert.equal(actions.find((item) => item[0] === 'ban')[1], '77777');
  assert.match(await moderation.run('11111', 'unban', { userId: '77777' }), /desbanido/);
  assert.match(await moderation.run('11111', 'ban', { userId: 'abc' }), /Informe o ID/);
});

test('moderação: mover para call ou palco, desconectar e silenciar voz; exige estar em call', async () => {
  const { moderation, members } = setup();
  const target = members.get('22222');
  assert.match(await moderation.run('11111', 'move', { userId: '22222', channelId: 'V1' }), /não está em nenhuma call/);
  target.voice.channelId = 'V1';
  assert.match(await moderation.run('11111', 'move', { userId: '22222', channelId: 'S1' }), /movido para Palco/);
  assert.equal(target.calls.at(-1)[1], 'S1');
  assert.match(await moderation.run('11111', 'move', { userId: '22222', channelId: 'T1' }), /call ou um palco válido/);
  assert.match(await moderation.run('11111', 'vmute', { userId: '22222' }), /silenciado/);
  assert.deepEqual(target.calls.at(-1).slice(0, 2), ['setMute', true]);
  await moderation.run('11111', 'vunmute', { userId: '22222' });
  assert.deepEqual(target.calls.at(-1).slice(0, 2), ['setMute', false]);
  assert.match(await moderation.run('11111', 'disconnect', { userId: '22222' }), /desconectado/);
  assert.equal(target.calls.at(-1)[1], null);
});

test('moderação: lista quem está em cada call e palco', async () => {
  const { moderation, channels, members } = setup();
  channels.get('V1').members.set('22222', members.get('22222'));
  const overview = await moderation.voiceOverview();
  assert.equal(overview.length, 2);
  assert.equal(overview[0].id, 'V1');
  assert.deepEqual(overview[0].members.map((item) => item.id), ['22222']);
  assert.equal(overview.find((item) => item.id === 'S1').stage, true);
});

function logSetup(overrides = {}) {
  const sent = [];
  const channelFor = (id) => ({ id, send: async (payload) => sent.push({ id, payload }) });
  const client = { channels: { fetch: async (id) => channelFor(id) }, on() {} };
  const config = { guildId: 'G', logChannelId: 'LOG', logChannels: { messages: 'MSG', members: 'MEM', voice: 'VOX', moderation: 'MOD' }, randomCallId: 'RAND', ...overrides };
  return { logs: createLogs({ client, config, log: silent }), sent };
}

const user = (id, bot = false) => ({ id, bot, username: `u${id}`, tag: `u${id}#0`, createdTimestamp: Date.now() - 86400000 });

test('logs: mensagem apagada e editada vão para o canal de mensagens, bots e canais de log são ignorados', async () => {
  const { logs, sent } = logSetup();
  const base = { guild: {}, guildId: 'G', channelId: 'C1', author: user('1'), attachments: new Map() };
  await logs.handlers[Events.MessageDelete]({ ...base, content: 'oi pessoal' });
  assert.equal(sent.at(-1).id, 'MSG');
  assert.match(sent.at(-1).payload.embeds[0].data.description, /oi pessoal/);
  await logs.handlers[Events.MessageUpdate]({ ...base, content: 'antes' }, { ...base, content: 'depois', url: 'u' });
  const fields = sent.at(-1).payload.embeds[0].data.fields;
  assert.ok(fields.some((field) => field.value === 'antes') && fields.some((field) => field.value === 'depois'));
  const count = sent.length;
  await logs.handlers[Events.MessageDelete]({ ...base, author: user('2', true), content: 'bot' });
  await logs.handlers[Events.MessageDelete]({ ...base, channelId: 'MSG', content: 'log' });
  await logs.handlers[Events.MessageUpdate]({ ...base, content: 'igual' }, { ...base, content: 'igual' });
  assert.equal(sent.length, count);
});

test('logs: voz (entrou, saiu, moveu, Jazz Roulette) e membros (entrou) usam os canais certos', async () => {
  const { logs, sent } = logSetup();
  const guild = { id: 'G', memberCount: 10 };
  const state = (channelId, extra = {}) => ({ guild, channelId, member: { user: user('1') }, ...extra });
  await logs.handlers[Events.VoiceStateUpdate](state(null), state('A'));
  assert.match(sent.at(-1).payload.embeds[0].data.description, /entrou em <#A>/);
  await logs.handlers[Events.VoiceStateUpdate](state('A'), state('B'));
  assert.match(sent.at(-1).payload.embeds[0].data.description, /de <#A> para <#B>/);
  await logs.handlers[Events.VoiceStateUpdate](state('B'), state(null));
  assert.match(sent.at(-1).payload.embeds[0].data.description, /saiu de <#B>/);
  await logs.handlers[Events.VoiceStateUpdate](state('RAND'), state('C'));
  assert.match(sent.at(-1).payload.embeds[0].data.description, /Jazz Roulette/);
  const before = sent.length;
  await logs.handlers[Events.VoiceStateUpdate](state('A'), state('RAND'));
  assert.equal(sent.length, before);
  assert.ok(sent.every((item) => item.id === 'VOX'));
  await logs.handlers[Events.GuildMemberAdd]({ guild, user: user('5') });
  assert.equal(sent.at(-1).id, 'MEM');
});

test('logs: cargos e apelido vão para moderação; ação da Staff vira embed com alvo, autor e motivo; sem canal configurado usa LOG_CHANNEL_ID', async () => {
  const { logs, sent } = logSetup();
  const roles = (ids) => ({ cache: new Map(ids.map((id) => [id, { id }])) });
  const guild = { id: 'G' };
  await logs.handlers[Events.GuildMemberUpdate](
    { guild, user: user('1'), roles: roles(['a']), nickname: 'x', communicationDisabledUntilTimestamp: null },
    { guild, user: user('1'), roles: roles(['a', 'b']), nickname: 'y', communicationDisabledUntilTimestamp: null },
  );
  assert.equal(sent.length, 2);
  assert.ok(sent.every((item) => item.id === 'MOD'));
  await logs.moderation({ label: 'Banimento', targetId: '7', actorId: '8', reason: 'spam', detail: {} });
  assert.match(JSON.stringify(sent.at(-1).payload.embeds[0].data), /spam/);
  const fallback = logSetup({ logChannels: {} });
  await fallback.logs.moderation({ label: 'Kick', targetId: '7', actorId: '8', reason: '', detail: {} });
  assert.equal(fallback.sent.at(-1).id, 'LOG');
});
