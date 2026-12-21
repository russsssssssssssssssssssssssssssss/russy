const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType } = require('discord.js');
const { createCleaner } = require('../src/cleaner');
const { silent } = require('./helpers');

const NOW = 2_000_000_000;

function channelWith(id, messages, deleted) {
  const list = messages.map((item) => ({ pinned: false, createdTimestamp: NOW - 1000, components: [], ...item, delete: async () => { deleted.push(item.id); } }));
  return {
    id, name: id, guildId: 'G', type: ChannelType.GuildText,
    messages: { fetch: async ({ limit, before }) => {
      const start = before ? list.findIndex((item) => item.id === before) + 1 : 0;
      const slice = list.slice(start, start + limit);
      return Object.assign(new Map(slice.map((item) => [item.id, item])), { last: () => slice.at(-1) });
    } },
    bulkDelete: async (items) => { deleted.push(...items.map((item) => item.id)); return new Map(items.map((item) => [item.id, item])); },
  };
}

function build({ channels, staff = ['STAFFER'], owners = ['OWNER'] }) {
  const logged = [];
  const client = {
    user: { id: 'BOT' }, on() {},
    channels: { fetch: async (id) => channels.find((channel) => channel.id === id) || null },
    guilds: { fetch: async () => ({ members: { fetch: async (id) => ({ roles: { cache: new Set(owners.includes(id) ? ['OWNERROLE'] : []) } }) }, channels: { fetch: async () => new Map(channels.map((channel) => [channel.id, channel])) } }) },
  };
  const cleaner = createCleaner({ client, config: { guildId: 'G', ownerRoleId: 'OWNERROLE' }, isStaff: async (id) => staff.includes(id), logs: { moderation: async (entry) => logged.push(entry) }, log: silent, now: () => NOW });
  return { cleaner, logged };
}

const command = (userId, name, { quantidade = 5, membro = null, manter = false, channel } = {}) => {
  const replies = [];
  return { replies, isChatInputCommand: () => true, isButton: () => false, commandName: name, guildId: 'G', channelId: channel?.id, channel, user: { id: userId },
    options: { getInteger: () => quantidade, getUser: () => membro, getBoolean: () => manter },
    deferReply: async () => {}, editReply: async (payload) => { replies.push(payload); } };
};

test('purge: Staff apaga até a quantidade, preserva fixadas, mensagens antigas vão uma a uma e fica registrado', async () => {
  const deleted = [];
  const channel = channelWith('C1', [{ id: 'm1' }, { id: 'm2' }, { id: 'm3', pinned: true }, { id: 'm4', createdTimestamp: NOW - 20 * 86_400_000 }, { id: 'm5' }], deleted);
  const { cleaner, logged } = build({ channels: [channel] });
  const ok = command('STAFFER', 'purge', { quantidade: 4, channel });
  await cleaner.onInteraction(ok);
  assert.deepEqual(deleted.sort(), ['m1', 'm2', 'm4']);
  assert.match(ok.replies[0].content, /3 mensagens apagadas/);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].label, 'Limpeza de mensagens');
});

test('purge: filtra por membro, recusa quem não é Staff e aceita no máximo 1000', async () => {
  const deleted = [];
  const channel = channelWith('C1', [{ id: 'a', author: { id: 'U1' } }, { id: 'b', author: { id: 'U2' } }], deleted);
  const { cleaner } = build({ channels: [channel] });
  await cleaner.onInteraction(command('STAFFER', 'purge', { quantidade: 10, membro: { id: 'U1' }, channel }));
  assert.deepEqual(deleted, ['a']);
  const denied = command('PLAIN', 'purge', { channel });
  await cleaner.onInteraction(denied);
  assert.match(denied.replies[0].content, /Somente a Staff/);
  const tooMany = command('STAFFER', 'purge', { quantidade: 1001, channel });
  await cleaner.onInteraction(tooMany);
  assert.match(tooMany.replies[0].content, /1 a 1000/);
});

test('purge: lê 1000 mensagens em várias páginas', async () => {
  const deleted = [];
  const channel = channelWith('C1', Array.from({ length: 1200 }, (_, index) => ({ id: `m${index}` })), deleted);
  const { cleaner } = build({ channels: [channel] });
  await cleaner.onInteraction(command('STAFFER', 'purge', { quantidade: 1000, channel }));
  assert.equal(deleted.length, 1000);
});

test('limpar-bot: só Owner pede, nada é apagado antes de confirmar, e só as mensagens do bot saem de todos os canais', async () => {
  const deleted = [];
  const one = channelWith('C1', [{ id: 'b1', author: { id: 'BOT' } }, { id: 'h1', author: { id: 'U1' } }], deleted);
  const two = channelWith('C2', [{ id: 'b2', author: { id: 'BOT' }, components: [{}] }, { id: 'b3', author: { id: 'BOT' } }], deleted);
  const { cleaner, logged } = build({ channels: [one, two] });
  const denied = command('STAFFER', 'clean-bot');
  await cleaner.onInteraction(denied);
  assert.match(denied.replies[0].content, /Somente Owners/);
  const ask = command('OWNER', 'clean-bot', { manter: true });
  await cleaner.onInteraction(ask);
  assert.equal(deleted.length, 0);
  const buttonId = ask.replies[0].components[0].components[0].data.custom_id;
  const press = (customId, userId) => { const updates = []; return { updates, isButton: () => true, customId, guildId: 'G', user: { id: userId }, update: async (p) => updates.push(p), editReply: async (p) => updates.push(p), reply: async (p) => updates.push(p) }; };
  const stranger = press(buttonId, 'STAFFER');
  await cleaner.onInteraction(stranger);
  assert.equal(deleted.length, 0);
  const go = press(buttonId, 'OWNER');
  await cleaner.onInteraction(go);
  assert.deepEqual(deleted.sort(), ['b1', 'b3']);
  assert.match(go.updates.at(-1).content, /2 mensagens do bot apagadas em 2 canais/);
  assert.equal(logged.at(-1).label, 'Limpeza geral do bot');
  const all = press(buttonId.replace(/:1$/, ':0'), 'OWNER');
  await cleaner.onInteraction(all);
  assert.ok(deleted.includes('b2'));
});
