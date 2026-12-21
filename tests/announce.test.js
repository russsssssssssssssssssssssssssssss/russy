const test = require('node:test');
const assert = require('node:assert/strict');
const { createAnnounce, parseMessageRef } = require('../src/announce');
const { makeEnv, silent } = require('./helpers');

function build({ pinFails = false } = {}) {
  const parts = makeEnv({});
  const sent = [];
  const pins = [];
  const message = { id: '555555', pin: async () => { if (pinFails) throw new Error('Missing Permissions'); pins.push('pin'); }, unpin: async () => { pins.push('unpin'); } };
  const channel = { id: '1579853582038077570', guildId: 'G', send: async (payload) => { sent.push(payload); return message; }, messages: { fetch: async (id) => (id === '555555' ? message : Promise.reject(new Error('x'))) } };
  const client = { channels: { fetch: async (id) => (id === channel.id ? channel : null) }, on() {} };
  const announce = createAnnounce({ client, config: parts.config, isStaff: async (id) => id === 'STAFFER', log: silent });
  return { announce, sent, pins, config: parts.config };
}

function interaction(userId, name, { strings = {}, role = null, pin = null, channel = null } = {}) {
  const replies = [];
  return {
    replies, isChatInputCommand: () => true, commandName: name, guildId: 'G', channelId: '1579853582038077570', user: { id: userId },
    options: { getString: (key) => strings[key] ?? null, getRole: () => role, getBoolean: () => pin, getChannel: () => channel },
    deferReply: async () => {}, editReply: async (payload) => { replies.push(payload); },
  };
}

test('parseMessageRef aceita link do servidor e ID, e recusa link de outro servidor', () => {
  assert.deepEqual(parseMessageRef('https://discord.com/channels/G/111/222', 'G', null), { channelId: '111', messageId: '222' });
  assert.equal(parseMessageRef('https://discord.com/channels/OUTRO/111/222', 'G', null), null);
  assert.deepEqual(parseMessageRef('123456', 'G', '999'), { channelId: '999', messageId: '123456' });
  assert.equal(parseMessageRef('lixo', 'G', '999'), null);
});

test('/aviso: só Staff, posta embed no canal de avisos, marca só o cargo escolhido e fixa', async () => {
  const env = build();
  const denied = interaction('PLAIN', 'warn', { strings: { title: 'T', text: 'x' } });
  await env.announce.onCommand(denied);
  assert.match(denied.replies[0].content, /Somente a Staff/);
  assert.equal(env.sent.length, 0);
  const ok = interaction('STAFFER', 'warn', { strings: { title: 'Manutenção', text: 'Linha 1\\nLinha 2' }, role: { id: 'ROLE9' }, pin: true });
  await env.announce.onCommand(ok);
  assert.equal(env.sent.length, 1);
  assert.equal(env.sent[0].content, '<@&ROLE9>');
  assert.deepEqual(env.sent[0].allowedMentions, { roles: ['ROLE9'] });
  assert.equal(env.sent[0].embeds[0].data.title, 'Manutenção');
  assert.match(env.sent[0].embeds[0].data.description, /Linha 1\nLinha 2/);
  assert.deepEqual(env.pins, ['pin']);
  assert.match(ok.replies[0].content, /postado e fixado/);
});

test('/aviso: sem cargo não menciona ninguém; falha ao fixar é relatada', async () => {
  const env = build({ pinFails: true });
  const call = interaction('STAFFER', 'warn', { strings: { title: 'A', text: 'B' }, pin: true });
  await env.announce.onCommand(call);
  assert.deepEqual(env.sent[0].allowedMentions, { parse: [] });
  assert.equal(env.sent[0].content, undefined);
  assert.match(call.replies[0].content, /não consegui fixar/);
});

test('/fixar e /desafixar: por link ou ID, só Staff, erro de permissão relatado', async () => {
  const env = build();
  const link = 'https://discord.com/channels/G/1579853582038077570/555555';
  const denied = interaction('PLAIN', 'pin', { strings: { message: link } });
  await env.announce.onCommand(denied);
  assert.match(denied.replies[0].content, /Somente a Staff/);
  await env.announce.onCommand(interaction('STAFFER', 'pin', { strings: { message: link } }));
  const byId = interaction('STAFFER', 'unpin', { strings: { message: '555555' } });
  await env.announce.onCommand(byId);
  assert.deepEqual(env.pins, ['pin', 'unpin']);
  assert.match(byId.replies[0].content, /desafixada/);
  const missing = interaction('STAFFER', 'pin', { strings: { message: '999999' } });
  await env.announce.onCommand(missing);
  assert.match(missing.replies[0].content, /não encontrada/);
  const failing = build({ pinFails: true });
  const bad = interaction('STAFFER', 'pin', { strings: { message: link } });
  await failing.announce.onCommand(bad);
  assert.match(bad.replies[0].content, /Fixar Mensagens/);
});

test('/avisar-dm: só Staff, manda DM com gif conforme o tipo, registra no log e avisa se a DM está fechada', async () => {
  const parts = makeEnv({});
  const dms = [];
  const logsSeen = [];
  const client = { channels: { fetch: async () => null }, on() {} };
  const announce = createAnnounce({ client, config: parts.config, isStaff: async (id) => id === 'STAFFER', logs: { moderation: async (entry) => { logsSeen.push(entry); } }, log: silent });
  const make = (userId, strings, target) => {
    const replies = [];
    return {
      replies, isChatInputCommand: () => true, commandName: 'warn-dm', guildId: 'G', user: { id: userId },
      options: { getString: (key) => strings[key] ?? null, getUser: () => target },
      deferReply: async () => {}, editReply: async (payload) => { replies.push(payload); },
    };
  };
  const target = { id: 'T1', bot: false, send: async (payload) => { dms.push(payload); } };
  const denied = make('PLAIN', { text: 'oi' }, target);
  await announce.onCommand(denied);
  assert.match(denied.replies[0].content, /Somente a Staff/);
  assert.equal(dms.length, 0);
  const ok = make('STAFFER', { text: 'Linha 1\\nLinha 2', type: 'mute' }, target);
  await announce.onCommand(ok);
  assert.equal(dms.length, 1);
  assert.match(dms[0].embeds[0].data.description, /Linha 1\nLinha 2/);
  assert.ok(dms[0].embeds[0].data.image.url);
  assert.doesNotMatch(JSON.stringify(dms[0]), /\]\(|https:\/\/(tenor|giphy)\.com\/(view|gifs)/);
  assert.match(ok.replies[0].content, /<@T1>/);
  assert.deepEqual([logsSeen[0].verb, logsSeen[0].actorId, logsSeen[0].targetId], ['avisou na DM', 'STAFFER', 'T1']);
  const plain = make('STAFFER', { text: 'só texto' }, target);
  await announce.onCommand(plain);
  assert.ok(dms[1].embeds[0].data.image.url);
  const many = make('STAFFER', { text: 'varios' }, null);
  const group = Array.from({ length: 20 }, (_, n) => ({ id: `G${n}`, bot: false, send: async () => { dms.push({ to: `G${n}` }); } }));
  many.options.getUser = (key) => { const n = key === 'member' ? 1 : Number(key.replace('member', '')); return group[n - 1] || null; };
  const before = dms.length;
  await announce.onCommand(many);
  assert.equal(dms.length - before, 20);
  assert.match(many.replies[0].content, /DM de 20/);
  const closed = make('STAFFER', { text: 'x' }, { id: 'T2', bot: false, send: async () => { throw new Error('Cannot send messages to this user'); } });
  await announce.onCommand(closed);
  assert.match(closed.replies[0].content, /DM fechada/);
  const bot = make('STAFFER', { text: 'x' }, { id: 'B', bot: true, send: async () => {} });
  await announce.onCommand(bot);
  assert.match(bot.replies[0].content, /bot/);
});
