const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { createCounter } = require('../src/counter');
const { makeEnv, silent } = require('./helpers');

function build({ env = {}, intent = true, total = 6, members, voice, large = false, startMessages = [] } = {}) {
  const clock = { now: Date.UTC(2026, 11, 20, 15, 30, 0) };
  const parts = makeEnv({ clock: () => clock.now, env: { COUNTER_CHANNEL_ID: 'STATS', ...env } });
  const people = members || [
    ['1', false, 'online'], ['2', false, 'idle'], ['3', false, 'dnd'], ['4', false, undefined], ['5', true, 'online'], ['6', true, undefined],
  ].map(([id, bot, status]) => ({ id, user: { id, bot }, presence: status ? { status } : null }));
  const memberCache = new Map(people.map((member) => [member.id, member]));
  const channelDefs = new Map([
    ['PUB', { id: 'PUB', type: ChannelType.GuildVoice, parentId: 'CAT1', permissionsFor: () => ({ has: (flag) => flag === PermissionFlagsBits.ViewChannel }) }],
    ['PRIV', { id: 'PRIV', type: ChannelType.GuildVoice, parentId: 'CAT1', permissionsFor: () => ({ has: () => false }) }],
    ['OTHERCAT', { id: 'OTHERCAT', type: ChannelType.GuildVoice, parentId: 'CATX', permissionsFor: () => ({ has: (flag) => flag === PermissionFlagsBits.ViewChannel }) }],
  ]);
  const voiceStates = voice || [
    { id: '1', channelId: 'PUB', member: { id: '1', user: { bot: false } } },
    { id: '1', channelId: 'PUB', member: { id: '1', user: { bot: false } } },
    { id: '2', channelId: 'PRIV', member: { id: '2', user: { bot: false } } },
    { id: '5', channelId: 'PUB', member: { id: '5', user: { bot: true } } },
    { id: '3', channelId: null, member: { id: '3', user: { bot: false } } },
  ];
  let fetchedAll = 0;
  const guild = {
    id: 'G', memberCount: total, large, roles: { everyone: { id: 'G' } },
    members: { cache: memberCache, fetch: async () => { fetchedAll += 1; return memberCache; } },
    voiceStates: { cache: new Map(voiceStates.map((state, index) => [`${state.id}-${index}`, state])) },
    channels: { cache: channelDefs },
  };
  const messages = new Map(startMessages.map((message) => [message.id, message]));
  const sent = [];
  const edits = [];
  const channel = {
    id: 'STATS', guildId: 'G',
    send: async (payload) => {
      const message = { id: `M${sent.length + 1}`, author: { id: 'BOT' }, embeds: [{ footer: { text: payload.embeds[0].data.footer.text } }], edit: async (body) => { edits.push([`M${sent.length}`, body]); } };
      message.edit = async (body) => { edits.push([message.id, body]); };
      sent.push(payload);
      messages.set(message.id, message);
      return message;
    },
    messages: {
      fetch: async (arg) => {
        if (typeof arg === 'string') {
          if (!messages.has(arg)) throw Object.assign(new Error('Unknown Message'), { code: 10008 });
          return messages.get(arg);
        }
        return new Map(messages);
      },
    },
  };
  const client = { user: { id: 'BOT' }, guilds: { cache: new Map([['G', guild]]) }, channels: { fetch: async (id) => (id === 'STATS' ? channel : null) }, on() {} };
  const counter = createCounter({ client, config: parts.config, store: parts.store, log: silent, hasMembersIntent: intent, now: () => clock.now });
  return { ...parts, counter, guild, channel, sent, edits, messages, clock, fetched: () => fetchedAll };
}

const textOf = (payload) => payload.embeds[0].data.fields.map((field) => `${field.name}: ${field.value.replace(/\*\*/g, '')}`).join('\n');
const footerOf = (payload) => payload.embeds[0].data.footer.text;

test('contador: números exatos e legenda pt/en quando o intent de membros e a lista completa existem', () => {
  const env = build({ env: { COUNTER_PRESENCES: 'true' } });
  const text = textOf(env.counter.payload(env.guild));
  assert.match(text, /Membros · Members: 4/);
  assert.doesNotMatch(text, /bot|pessoas|people/i);
  assert.match(text, /Online: 2/);
  assert.match(text, /Ausentes · Idle: 1/);
  assert.match(text, /Ocupados · Busy: 1/);
  assert.match(text, /Offline: 2/);
  const payload = env.counter.payload(env.guild);
  assert.equal(footerOf(payload), 'Ao vivo · Live');
  assert.equal(payload.embeds[0].data.timestamp, new Date(Date.UTC(2026, 11, 20, 15, 30, 0)).toISOString());
  assert.ok(payload.embeds[0].data.fields.every((field) => field.inline));
  assert.match(payload.embeds[0].data.description, /## 4 ativos agora · active now/);
  assert.match(payload.embeds[0].data.description, /\*\*100%\*\*/);
});

test('contador: voz conta pessoas únicas, sem mostrar bots, ignora quem não está em canal e exclui canais privados por padrão', () => {
  const env = build();
  const { values } = env.counter.compute(env.guild);
  assert.equal(values.voice_humans, 1);
  assert.equal(values.voice_bots, 1);
  assert.match(textOf(env.counter.payload(env.guild)), /Em chamadas · In voice: 1/);
});

test('contador: canais privados só entram com COUNTER_INCLUDE_PRIVATE_VOICE e exclusões por canal e categoria valem', () => {
  const included = build({ env: { COUNTER_INCLUDE_PRIVATE_VOICE: 'true' } });
  assert.equal(included.counter.compute(included.guild).values.voice_humans, 2);
  assert.match(textOf(included.counter.payload(included.guild)), /Em chamadas \(todas\)/);
  const byChannel = build({ env: { COUNTER_EXCLUDE_CHANNEL_IDS: 'PUB' } });
  assert.equal(byChannel.counter.compute(byChannel.guild).values.voice_humans, 0);
  const byCategory = build({ env: { COUNTER_EXCLUDE_CATEGORY_IDS: 'CAT1', COUNTER_INCLUDE_PRIVATE_VOICE: 'true' } });
  assert.equal(byCategory.counter.compute(byCategory.guild).values.voice_humans, 0);
});

test('contador: sem intent de membros mostra apenas o total e o resto como Indisponível, nunca número parcial', () => {
  const env = build({ intent: false });
  const { values } = env.counter.compute(env.guild);
  assert.equal(values.members, 6);
  for (const key of ['humans', 'bots', 'online', 'idle', 'dnd', 'offline']) assert.equal(values[key], null);
  assert.match(textOf(env.counter.payload(env.guild)), /Membros · Members: 6/);
});

test('contador: lista de membros incompleta deixa pessoas, bots e presenças indisponíveis', () => {
  const env = build({ total: 50, env: { COUNTER_PRESENCES: 'true' } });
  const { values } = env.counter.compute(env.guild);
  assert.equal(values.members, 50);
  assert.equal(values.humans, null);
  assert.equal(values.online, null);
});

test('contador: presenças ficam indisponíveis sem COUNTER_PRESENCES mesmo com pessoas e bots exatos', () => {
  const env = build();
  const { values } = env.counter.compute(env.guild);
  assert.equal(values.humans, 4);
  assert.equal(values.online, null);
});

test('contador: servidor grande marca presenças como aproximadas', () => {
  const env = build({ large: true, env: { COUNTER_PRESENCES: 'true' } });
  assert.match(textOf(env.counter.payload(env.guild)), /Online: ≈ 2/);
  assert.match(footerOf(env.counter.payload(env.guild)), /≈ estimado/);
});

test('contador: voz com membro não classificável vira Indisponível em vez de número parcial', () => {
  const env = build({ voice: [{ id: '9', channelId: 'PUB', member: null }, { id: '1', channelId: 'PUB', member: { id: '1', user: { bot: false } } }] });
  const { values } = env.counter.compute(env.guild);
  assert.equal(values.voice_humans, null);
  assert.equal(values.voice_bots, null);
});

test('contador: indicadores configuráveis mostram só os escolhidos', () => {
  const env = build({ env: { COUNTER_INDICATORS: 'members,humans,bots,voice_bots' } });
  const text = textOf(env.counter.payload(env.guild));
  assert.match(text, /Membros/);
  assert.doesNotMatch(text, /bot|Online|chamadas/i);
});

test('contador: sem nomes, menções ou listas de pessoas e sem menções permitidas', () => {
  const env = build();
  const payload = env.counter.payload(env.guild);
  assert.deepEqual(payload.allowedMentions, { parse: [] });
  assert.doesNotMatch(textOf(payload) + footerOf(payload), /<@|@everyone|@here|joined|entrou/i);
});

test('contador: cria uma mensagem, salva o ID e edita a mesma nas atualizações seguintes', async () => {
  const env = build();
  assert.equal(await env.counter.refreshNow(), true);
  assert.equal(env.sent.length, 1);
  assert.equal(env.store.getMeta('counter_message_id'), 'M1');
  assert.equal(env.store.getMeta('counter_channel_id'), 'STATS');
  await env.counter.refreshNow();
  await env.counter.refreshNow();
  assert.equal(env.sent.length, 1);
  assert.equal(env.edits.length, 2);
});

test('contador: depois de reinício encontra a mensagem pelo ID salvo e não duplica', async () => {
  const env = build();
  await env.counter.refreshNow();
  const again = createCounter({ client: { user: { id: 'BOT' }, guilds: { cache: new Map([['G', env.guild]]) }, channels: { fetch: async () => env.channel }, on() {} }, config: env.config, store: env.store, log: silent, hasMembersIntent: true, now: () => env.clock.now });
  await again.refreshNow();
  assert.equal(env.sent.length, 1);
  assert.equal(env.edits.length, 1);
});

test('contador: sem ID salvo adota a mensagem do bot com a marca no rodapé em vez de criar outra', async () => {
  const existing = { id: 'OLD', author: { id: 'BOT' }, embeds: [{ footer: { text: 'RUSS-COUNTER • antigo' } }], edit: async () => {} };
  const env = build({ startMessages: [existing] });
  existing.edit = async (body) => env.edits.push(['OLD', body]);
  await env.counter.refreshNow();
  assert.equal(env.sent.length, 0);
  assert.equal(env.edits[0][0], 'OLD');
  assert.equal(env.store.getMeta('counter_message_id'), 'OLD');
});

test('contador: mensagem apagada é recriada uma única vez', async () => {
  const env = build();
  await env.counter.refreshNow();
  env.messages.delete('M1');
  await env.counter.refreshNow();
  assert.equal(env.sent.length, 2);
  assert.equal(env.store.getMeta('counter_message_id'), 'M2');
  await env.counter.refreshNow();
  assert.equal(env.sent.length, 2);
});

test('contador: mensagem de outro autor com a mesma marca não é adotada', async () => {
  const foreign = { id: 'FOREIGN', author: { id: 'OTHERBOT' }, embeds: [{ footer: { text: 'RUSS-COUNTER' } }], edit: async () => { throw new Error('não devia editar'); } };
  const env = build({ startMessages: [foreign] });
  await env.counter.refreshNow();
  assert.equal(env.sent.length, 1);
});

test('contador: canal inexistente não quebra e não grava ID', async () => {
  const env = build({ env: { COUNTER_CHANNEL_ID: 'NOPE' } });
  assert.equal(await env.counter.refreshNow(), false);
  assert.equal(env.store.getMeta('counter_message_id'), null);
});

test('contador: atualização simultânea não cria duas mensagens', async () => {
  const env = build();
  await Promise.all([env.counter.refreshNow(), env.counter.refreshNow(), env.counter.refreshNow()]);
  assert.equal(env.sent.length, 1);
  env.counter.stop();
});

test('contador: busca a lista completa de membros no máximo uma vez por janela e só com o intent', async () => {
  const withIntent = build({ total: 8 });
  await withIntent.counter.refreshNow();
  await withIntent.counter.refreshNow();
  assert.equal(withIntent.fetched(), 1);
  const without = build({ total: 8, intent: false });
  await without.counter.refreshNow();
  assert.equal(without.fetched(), 0);
});

test('contador: título e rótulos sem emojis', () => {
  const env = build();
  const embed = env.counter.payload(env.guild).embeds[0].data;
  const emoji = /\p{Extended_Pictographic}/u;
  assert.doesNotMatch(embed.author.name, emoji);
  assert.ok(embed.fields.every((field) => !emoji.test(field.name)));
});

test('contador: banner anexado, dois botões e botão de call responde só para quem clicou', async () => {
  const env = build();
  await env.counter.refreshNow();
  const first = env.sent[0];
  assert.equal(first.files.length, 1);
  assert.equal(first.embeds[0].data.image.url, 'attachment://russ-contador.jpg');
  assert.deepEqual(first.components[0].components.map((button) => button.data.custom_id), ['counter:refresh', 'counter:voice']);
  const replies = [];
  await env.counter.onInteraction({ isButton: () => true, customId: 'counter:voice', guildId: 'G', user: { id: 'U1' }, reply: async (payload) => { replies.push(payload); } });
  assert.equal(replies.length, 1);
  assert.ok(replies[0].flags);
});
