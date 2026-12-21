const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Events } = require('discord.js');
const { createPanels, parseRolesOption, normalize } = require('../src/panels');
const { DEFAULT_PANELS } = require('../src/panelDefaults');
const { makeEnv, silent } = require('./helpers');

function fakeMember(id, roles = []) {
  const set = new Set(roles);
  const log = [];
  return {
    id,
    log,
    roles: {
      cache: { has: (role) => set.has(role) },
      add: async (list) => { for (const role of [].concat(list)) set.add(role); log.push(['add', [].concat(list)]); },
      remove: async (list) => { for (const role of [].concat(list)) set.delete(role); log.push(['remove', [].concat(list)]); },
    },
    set,
  };
}

function build({ functionsChannel = '1590000000000000001' } = {}) {
  const env = makeEnv({ env: { PANEL_FUNCTIONS_CHANNEL_ID: functionsChannel } });
  const sent = [];
  const deleted = [];
  const client = new EventEmitter();
  const channels = new Map();
  const makeChannel = (id) => ({
    id,
    guildId: 'G',
    guild: { roles: { cache: new Map() } },
    messages: { fetch: async (messageId) => { if (deleted.includes(messageId)) throw new Error('Unknown'); return { id: messageId, edit: async () => {}, delete: async () => { deleted.push(messageId); }, react: async () => {} }; } },
    send: async (payload) => { const message = { id: `M${sent.length + 1}`, payload, edit: async () => {}, delete: async () => { deleted.push(message.id); }, react: async () => {} }; sent.push({ channel: id, ...payload, id: message.id }); return message; },
  });
  client.channels = { fetch: async (id) => { if (!channels.has(id)) channels.set(id, makeChannel(id)); return channels.get(id); } };
  const panels = createPanels({ client, config: env.config, store: env.store, isStaff: async () => true, log: silent });
  return { ...env, panels, client, sent, deleted };
}

test('painéis: sete painéis fixos nos canais informados e funções sem canal quando falta o ID', () => {
  const env = build({ functionsChannel: '' });
  const keys = env.panels.list().map((panel) => panel.key);
  assert.deepEqual(keys, DEFAULT_PANELS.map((panel) => panel.key));
  assert.equal(env.panels.find('languages').channelId, '1579894804748443678');
  assert.equal(env.panels.find('verify-adult').channelId, '1580215026156044348');
  assert.equal(env.panels.find('verify-minor').channelId, '1581526720643866705');
  assert.equal(env.panels.find('functions').channelId, '');
});

test('painéis: publicar envia o embed com o menu e guarda a mensagem', async () => {
  const env = build();
  const text = await env.panels.publish('languages');
  assert.match(text, /publicado/);
  const message = env.sent[0];
  assert.equal(message.channel, '1579894804748443678');
  assert.equal(message.embeds[0].data.image.url, 'https://i.ibb.co/gMzT2h50/oppo.png');
  const menu = message.components[0].components[0].toJSON();
  assert.equal(menu.custom_id, 'pnl:sel:languages');
  assert.equal(menu.options.length, 12);
  assert.equal(menu.max_values, 12);
  assert.ok(env.panels.find('languages').messageId);
  assert.match(await env.panels.publish('functions'), /publicado/);
});

test('painéis: menu troca só os cargos do painel e respeita o cargo exigido', async () => {
  const env = build();
  const member = fakeMember('U1', ['1573373967987642440', 'OUTRO']);
  const replies = [];
  const interaction = (key, values, who = member) => ({ customId: `pnl:sel:${key}`, values, member: who, user: { id: who.id }, reply: async (payload) => { replies.push(payload); } });
  await env.panels.onSelect(interaction('languages', ['1', '2']));
  assert.ok(member.set.has('1575372111739097088') && member.set.has('1575372117791342753'));
  assert.ok(!member.set.has('1573373967987642440'));
  assert.ok(member.set.has('OUTRO'));
  await env.panels.onSelect(interaction('languages', []));
  assert.ok(!member.set.has('1575372111739097088'));
  assert.ok(member.set.has('OUTRO'));
  const young = fakeMember('U2');
  await env.panels.onSelect(interaction('ages', ['0'], young));
  assert.equal(young.set.size, 0);
  assert.match(replies.at(-1).content, /verificados/);
});

test('painéis: reação única troca de cargo e remove a reação anterior; sem o cargo exigido a reação some', async () => {
  const env = build();
  env.panels.upsert({ ...env.panels.find('status'), mode: 'reaction' });
  await env.panels.publish('status');
  const panel = env.panels.find('status');
  const member = fakeMember('U1', ['1581528118122782790', '1581819105009340556']);
  const removed = [];
  const guild = { members: { fetch: async () => member } };
  const reactionsCache = new Map([
    ['a', { emoji: { name: '💚', id: null }, users: { remove: async (id) => { removed.push(['💚', id]); } } }],
    ['b', { emoji: { name: '💍', id: null }, users: { remove: async (id) => { removed.push(['💍', id]); } } }],
  ]);
  const reaction = { partial: false, emoji: { name: '💍', id: null }, message: { id: panel.messageId, partial: false, guild, reactions: { cache: reactionsCache } }, users: { remove: async (id) => { removed.push(['self', id]); } } };
  await env.panels.onReaction(reaction, { id: 'U1', bot: false }, true);
  assert.ok(member.set.has('1581819645487358005'));
  assert.ok(!member.set.has('1581819105009340556'));
  assert.deepEqual(removed, [['💚', 'U1']]);
  const outsider = fakeMember('U9');
  guild.members.fetch = async () => outsider;
  await env.panels.onReaction(reaction, { id: 'U9', bot: false }, true);
  assert.equal(outsider.set.size, 0);
  assert.deepEqual(removed.at(-1), ['self', 'U9']);
});

test('painéis: membro novo é marcado no canal de funções e a marcação some quando ele usa o painel', async () => {
  const env = build();
  env.panels.attach();
  const member = fakeMember('U5');
  env.client.emit(Events.GuildMemberAdd, { id: 'U5', guild: { id: 'G' }, user: { id: 'U5', bot: false } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(env.sent.length, 1);
  assert.equal(env.sent[0].content, '<@U5>');
  assert.deepEqual(env.sent[0].allowedMentions, { users: ['U5'] });
  await env.panels.publish('functions');
  const replies = [];
  await env.panels.onSelect({ customId: 'pnl:sel:functions', values: ['0'], member, user: { id: 'U5' }, reply: async (payload) => { replies.push(payload); } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(env.deleted.includes('M1'));
});

test('painéis: comandos e validação', async () => {
  const env = build();
  assert.deepEqual(parseRolesOption('🎷 <@&111111> <:blues:222222222> <@&333333>', null).map((entry) => [entry.emoji, entry.roleId]), [['🎷', '111111'], ['<:blues:222222222>', '333333']]);
  assert.throws(() => normalize({ key: 'X!', entries: [] }), /chave/);
  assert.throws(() => normalize({ key: 'ok-1', entries: [{ emoji: '🎷', roleId: 'abc' }] }), /cargo inválido/);
  assert.throws(() => normalize({ key: 'ok-1', image: 'http://x', entries: [] }), /https/);
  const saved = env.panels.upsert({ key: 'novo', channelId: '555555', title: 'T', description: 'D', entries: [{ emoji: '🎷', label: 'Jazz', roleId: '111111' }] });
  assert.equal(saved.mode, 'select');
  assert.match(await env.panels.remove('novo'), /apagado/);
  assert.equal(env.panels.find('novo'), null);
  const replies = [];
  const handled = await env.panels.onCommand({ commandName: 'panel-list', user: { id: 'S' }, deferReply: async () => {}, editReply: async (payload) => { replies.push(payload); }, reply: async () => {}, options: {} });
  assert.equal(handled, true);
  assert.match(replies[0].content, /languages/);
});
