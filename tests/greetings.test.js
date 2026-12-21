const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Events, MessageType } = require('discord.js');
const { createGreetings, render } = require('../src/greetings');

function build() {
  const sent = [];
  const client = new EventEmitter();
  client.channels = { fetch: async (id) => ({ id, guildId: 'G', send: async (payload) => { sent.push(payload); } }) };
  const greetings = createGreetings({ client, config: { guildId: 'G', greetings: { channelId: 'C1', boostRoleId: 'R9' } }, log: { warn() {} } });
  greetings.attach();
  return { client, sent };
}

const dms = [];
const user = { id: 'U1', bot: false, send: async (payload) => { dms.push(payload); }, displayAvatarURL: () => 'https://cdn/avatar.png' };
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('boas-vindas: entrada marca o membro e usa avatar e imagem', async () => {
  const { client, sent } = build();
  client.emit(Events.GuildMemberAdd, { guild: { id: 'G' }, user });
  await tick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].content, '👋 <@U1>');
  const data = sent[0].embeds[0].data;
  assert.match(data.description, /Olá, \*\*<@U1>\*\*/);
  assert.equal(data.thumbnail.url, 'https://cdn/avatar.png');
  assert.equal(data.image.url, 'attachment://russ-welcome.jpg');
  assert.equal(sent[0].files.length, 1);
  assert.equal(data.color, 13938487);
});

test('boas-vindas: saída sem conteúdo e sem marcar ninguém', async () => {
  const { client, sent } = build();
  client.emit(Events.GuildMemberRemove, { guild: { id: 'G' }, user });
  await tick();
  assert.equal(sent[0].content, undefined);
  assert.deepEqual(sent[0].allowedMentions, { parse: [] });
  assert.match(sent[0].embeds[0].data.title, /SAÍDA/);
});

test('boas-vindas: boost só para mensagens de sistema de boost, bots e outros servidores ignorados', async () => {
  const { client, sent } = build();
  client.emit(Events.MessageCreate, { guildId: 'G', type: MessageType.Default, author: user });
  client.emit(Events.MessageCreate, { guildId: 'OUTRO', type: MessageType.GuildBoost, author: user });
  client.emit(Events.GuildMemberAdd, { guild: { id: 'G' }, user: { ...user, bot: true } });
  await tick();
  assert.equal(sent.length, 0);
  client.emit(Events.MessageCreate, { guildId: 'G', type: MessageType.GuildBoostTier2, author: user });
  await tick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].embeds[0].data.image.url, 'https://i.ibb.co/gZHj088b/34.png');
  assert.equal(sent[0].content, '💎 <@U1> <@&R9>');
  assert.deepEqual(sent[0].allowedMentions, { users: ['U1'], roles: ['R9'] });
  assert.ok(render('boost', user).embeds[0].data.description.includes('<@U1>'));
});

test('boas-vindas: DM de boas-vindas ao entrar, e falha de DM fechada não derruba', async () => {
  const { client } = build();
  dms.length = 0;
  client.emit(Events.GuildMemberAdd, { guild: { id: 'G' }, user });
  await tick();
  assert.equal(dms.length, 1);
  assert.match(dms[0].embeds[0].data.title, /WELCOME/);
  const closed = { ...user, id: 'U2', send: async () => { throw new Error('Cannot send messages to this user'); } };
  client.emit(Events.GuildMemberAdd, { guild: { id: 'G' }, user: closed });
  await tick();
  assert.equal(dms.length, 1);
});
