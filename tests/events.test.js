const test = require('node:test');
const assert = require('node:assert/strict');
const { createEvents, parseWhen } = require('../src/events');
const { makeChannel } = require('./discord-fakes');
const { makeEnv, silent } = require('./helpers');

const MIN = 60_000;
const DAY = 86_400_000;
const BRASILIA = -180;

function build({ env = {}, dmClosed = false } = {}) {
  const clock = { now: Date.UTC(2026, 11, 20, 12, 0) };
  const parts = makeEnv({ clock: () => clock.now, env: { EVENTS_CHANNEL_ID: 'AGENDA', ...env } });
  const channel = makeChannel('AGENDA');
  const dms = [];
  const client = {
    channels: { fetch: async (id) => (id === 'AGENDA' ? channel : null) },
    users: { fetch: async (id) => ({ send: async (payload) => { if (dmClosed) throw new Error('Cannot send messages to this user'); dms.push({ id, ...payload }); } }) },
    guilds: { cache: new Map() }, on() {},
  };
  const events = createEvents({ client, config: parts.config, store: parts.store, isStaff: async (id) => id === 'STAFFER', log: silent, now: () => clock.now });
  const click = async (customId, userId = 'U1') => {
    const replies = [];
    const interaction = {
      guildId: parts.config.guildId, customId, user: { id: userId }, isButton: () => true,
      reply: async (payload) => { replies.push(payload); }, update: async (payload) => { replies.push({ updated: true, ...payload }); },
    };
    await events.onButton(interaction);
    return replies;
  };
  return { ...parts, events, channel, clock, dms, click };
}

const embedOf = (payload) => payload.embeds[0].data;

test('parseWhen entende datas no horário de Brasília e recusa datas inválidas', () => {
  const now = Date.UTC(2026, 11, 20, 12, 0);
  assert.equal(parseWhen('25/12/2026 21:00', { now, offsetMinutes: BRASILIA }), Date.UTC(2026, 11, 26, 0, 0));
  assert.equal(parseWhen('25/12 21h30', { now, offsetMinutes: BRASILIA }), Date.UTC(2026, 11, 26, 0, 30));
  assert.equal(parseWhen('10/01 20:00', { now, offsetMinutes: BRASILIA }), Date.UTC(2027, 0, 10, 23, 0));
  for (const bad of ['', 'amanhã', '31/02/2026 10:00', '25/13/2026 10:00', '25/12/2026 25:00', '25/12/2026']) assert.equal(parseWhen(bad, { now, offsetMinutes: BRASILIA }), null, bad);
});

test('só a Staff cria evento; o cartão e a agenda saem no canal configurado', async () => {
  const env = build();
  assert.match(await env.events.create('PLAIN', { title: 'Noite de jazz', when: '25/12/2026 21:00' }), /Somente a Staff/);
  assert.equal(env.channel.sent.length, 0);
  const text = await env.events.create('STAFFER', { title: 'Noite de jazz', when: '25/12/2026 21:00', description: 'Venha ouvir', voiceChannelId: 'VC1' });
  assert.match(text, /Evento #1 criado/);
  assert.equal(env.channel.sent.length, 2);
  const card = env.channel.sent[0].payload;
  assert.equal(embedOf(card).title, 'Noite de jazz');
  assert.equal(embedOf(card).fields[0].value.includes(`<t:${Date.UTC(2026, 11, 26, 0, 0) / 1000}:F>`), true);
  assert.match(embedOf(card).fields[1].value, /<#VC1>/);
  assert.equal(card.components[0].components.length, 5);
  const agenda = env.channel.sent[1].payload;
  assert.match(embedOf(agenda).description, /Noite de jazz/);
  assert.match(embedOf(agenda).description, /discord\.com\/channels\/.+\/AGENDA\/AGENDA-m1/);
  assert.match(await env.events.create('STAFFER', { title: 'x', when: '01/01/2026 10:00' }), /já passou/);
  assert.match(await env.events.create('STAFFER', { title: 'x', when: 'quando' }), /Data inválida/);
  assert.match(await env.events.create('STAFFER', { title: 'x', when: '25/12/2026 21:00', imageUrl: 'http://x' }), /https/);
});

test('botões: Vou, Talvez e Não vou trocam de lado, repetir desmarca, e a contagem do cartão acompanha', async () => {
  const env = build();
  await env.events.create('STAFFER', { title: 'Karaokê', when: '25/12/2026 21:00' });
  let replies = await env.click('ev:go:1', 'U1');
  assert.equal(embedOf(replies[0]).fields[2].value.includes('Vou / Going: **1**'), true);
  await env.click('ev:go:1', 'U2');
  await env.click('ev:maybe:1', 'U2');
  assert.deepEqual(env.store.eventCounts(1), { going: 1, maybe: 1, no: 0 });
  await env.click('ev:go:1', 'U1');
  assert.deepEqual(env.store.eventCounts(1), { going: 0, maybe: 1, no: 0 });
  await env.click('ev:no:1', 'U3');
  assert.deepEqual(env.store.eventCounts(1), { going: 0, maybe: 1, no: 1 });
  replies = await env.click('ev:who:1', 'U9');
  assert.match(replies[0].content, /<@U2>/);
  assert.match(replies[0].content, /<@U3>/);
  assert.deepEqual(replies[0].allowedMentions, { parse: [] });
});

test('lembrete: o botão liga e desliga, e a DM sai uma vez, 30 min antes, só para quem pediu ou vai', async () => {
  const env = build();
  await env.events.create('STAFFER', { title: 'Jogos em grupo', when: '25/12/2026 21:00', voiceChannelId: 'VC1' });
  assert.match((await env.click('ev:remind:1', 'U1'))[0].content, /30 min/);
  await env.click('ev:go:1', 'U2');
  await env.click('ev:no:1', 'U3');
  await env.click('ev:remind:1', 'U3');
  await env.click('ev:remind:1', 'U4');
  assert.match((await env.click('ev:remind:1', 'U4'))[0].content, /desligado/);
  await env.events.sweep();
  assert.equal(env.dms.length, 0);
  env.clock.now = Date.UTC(2026, 11, 26, 0, 0) - 29 * MIN;
  await env.events.sweep();
  assert.deepEqual(env.dms.map((dm) => dm.id).sort(), ['U1', 'U2']);
  assert.match(env.dms[0].content, /Jogos em grupo/);
  assert.match(env.dms[0].content, /<#VC1>/);
  await env.events.sweep();
  assert.equal(env.dms.length, 2);
});

test('DM fechada não quebra a varredura', async () => {
  const env = build({ dmClosed: true });
  await env.events.create('STAFFER', { title: 'Encontro', when: '25/12/2026 21:00' });
  await env.click('ev:go:1', 'U1');
  env.clock.now = Date.UTC(2026, 11, 26, 0, 0) - 10 * MIN;
  await env.events.sweep();
  assert.equal(env.store.eventById(1).reminded, 1);
});

test('editar muda o cartão e a agenda; mudar a data libera um novo lembrete', async () => {
  const env = build();
  await env.events.create('STAFFER', { title: 'Encontro', when: '25/12/2026 21:00' });
  assert.match(await env.events.edit('PLAIN', 1, { title: 'x' }), /Somente a Staff/);
  assert.match(await env.events.edit('STAFFER', 1, {}), /Nada para mudar/);
  env.store.updateEvent(1, { reminded: 1 });
  assert.match(await env.events.edit('STAFFER', 1, { title: 'Encontro de jazz', when: '27/12/2026 20:00' }), /atualizado/);
  assert.equal(embedOf(env.channel.sent[0].payload).title, 'Encontro de jazz');
  assert.equal(env.store.eventById(1).reminded, 0);
  assert.equal(env.store.eventById(1).starts_at, Date.UTC(2026, 11, 27, 23, 0));
  assert.match(embedOf(env.channel.sent[1].payload).description, /Encontro de jazz/);
  assert.match(await env.events.edit('STAFFER', 99, { title: 'x' }), /não encontrado/);
});

test('cancelar marca o cartão, tira os botões, avisa quem ia e tira da agenda', async () => {
  const env = build();
  await env.events.create('STAFFER', { title: 'Encontro', when: '25/12/2026 21:00' });
  await env.click('ev:go:1', 'U1');
  assert.match(await env.events.cancel('STAFFER', 1), /cancelado/);
  const card = env.channel.sent[0].payload;
  assert.match(embedOf(card).title, /Cancelado/);
  assert.equal(card.components.length, 0);
  assert.equal(env.dms.length, 1);
  assert.match(env.dms[0].content, /cancelado/);
  assert.match(embedOf(env.channel.sent[1].payload).description, /Nenhum evento/);
  const replies = await env.click('ev:go:1', 'U2');
  assert.match(replies[0].content, /terminou ou foi cancelado/);
});

test('evento termina sozinho: cartão encerrado, sem botões, fora da agenda', async () => {
  const env = build();
  await env.events.create('STAFFER', { title: 'Encontro', when: '25/12/2026 21:00' });
  env.clock.now = Date.UTC(2026, 11, 26, 0, 0) + 3 * 60 * MIN;
  await env.events.sweep();
  assert.equal(env.store.eventById(1).state, 'done');
  const card = env.channel.sent[0].payload;
  assert.match(embedOf(card).title, /Encerrado/);
  assert.equal(card.components.length, 0);
  assert.match(embedOf(env.channel.sent[1].payload).description, /Nenhum evento/);
});

test('agenda: Meus eventos e Lembrar de todos', async () => {
  const env = build();
  await env.events.create('STAFFER', { title: 'Um', when: '25/12/2026 21:00' });
  await env.events.create('STAFFER', { title: 'Dois', when: '26/12/2026 21:00' });
  assert.match((await env.click('ev:mine', 'U1'))[0].content, /ainda não marcou/);
  await env.click('ev:go:1', 'U1');
  assert.match((await env.click('ev:remindall', 'U1'))[0].content, /Só a Staff/);
  assert.equal(env.store.eventRsvp(2, 'U1').remind, 0);
  assert.match((await env.click('ev:remindall', 'STAFFER'))[0].content, /2 evento/);
  await env.click('ev:remind:1', 'U1');
  await env.click('ev:remind:2', 'U1');
  const mine = (await env.click('ev:mine', 'U1'))[0].content;
  assert.match(mine, /Um/);
  assert.match(mine, /Dois/);
  assert.equal(env.channel.sent.length, 3);
});

test('a agenda reaproveita a mesma mensagem e eventos futuros aparecem em ordem de data', async () => {
  const env = build();
  await env.events.create('STAFFER', { title: 'Depois', when: '30/12/2026 21:00' });
  await env.events.create('STAFFER', { title: 'Antes', when: '24/12/2026 21:00' });
  const text = await env.events.refreshAgenda();
  assert.match(text, /atualizada/);
  const agenda = env.channel.sent.find((message) => /^Agenda/.test(message.payload.embeds?.[0]?.data?.title || ''));
  const description = embedOf(agenda.payload).description;
  assert.ok(description.indexOf('Antes') < description.indexOf('Depois'));
  assert.equal(env.channel.sent.filter((message) => /^Agenda/.test(message.payload.embeds?.[0]?.data?.title || '')).length, 1);
});

const { MessageFlags } = require('discord.js');

function interact(env, extra) {
  const replies = [];
  const interaction = {
    guildId: env.config.guildId, user: { id: 'U1' }, replies,
    reply: async (payload) => { replies.push({ kind: 'reply', ...payload }); },
    update: async (payload) => { replies.push({ kind: 'update', ...payload }); },
    showModal: async (modal) => { replies.push({ kind: 'modal', modal }); },
    deferReply: async () => { replies.push({ kind: 'defer' }); },
    editReply: async (payload) => { replies.push({ kind: 'edit', ...payload }); },
    ...extra,
  };
  return interaction;
}

test('calendário: grade do mês com dia de hoje e dias com evento marcados, em português', async () => {
  const env = build();
  await env.events.create('STAFFER', { title: 'Noite de jazz', when: '25/12/2026 21:00' });
  const payload = env.events.calendarPayload();
  const embed = embedOf(payload);
  assert.equal(embed.title, 'Agenda · Dezembro 2026');
  assert.match(embed.description, /Seg\s+Ter\s+Qua\s+Qui\s+Sex\s+Sáb\s+Dom/);
  assert.match(embed.description, /\(20\)/);
  assert.match(embed.description, /\[25\]/);
  assert.match(embed.description, /Noite de jazz/);
  const first = embed.description.split('\n').find((line) => /^\s+\s*01|01 /.test(line));
  assert.ok(first);
  const ids = payload.components[0].components.map((item) => item.data.custom_id);
  assert.deepEqual(ids, ['ev:cal:2026-11', 'ev:cal:2027-01', 'ev:mine', 'ev:remindall', 'ev:create:2026-12']);
  const select = payload.components[1].components[0];
  assert.equal(select.data.custom_id, 'ev:day');
  assert.equal(select.options[0].data.value, '2026-12-25');
});

test('calendário: dezembro começa numa terça e as semanas começam na segunda', () => {
  const env = build();
  const lines = embedOf(env.events.calendarPayload()).description.split('\n');
  const header = lines.findIndex((line) => /Seg/.test(line));
  const firstWeek = lines[header + 1];
  assert.match(firstWeek, /^\s{5}\s*01/);
  assert.match(lines[header + 2], /^\s*07/);
});

test('calendário: setas mudam de mês sem mudar a mensagem pública; na resposta privada atualizam no lugar', async () => {
  const env = build();
  const pub = interact(env, { customId: 'ev:cal:2027-01', isButton: () => true, message: { flags: { has: () => false } } });
  await env.events.onButton(pub);
  assert.equal(pub.replies[0].kind, 'reply');
  assert.equal(pub.replies[0].flags, MessageFlags.Ephemeral);
  assert.equal(embedOf(pub.replies[0]).title, 'Agenda · Janeiro 2027');
  const priv = interact(env, { customId: 'ev:cal:2026-11', isButton: () => true, message: { flags: { has: (flag) => flag === MessageFlags.Ephemeral } } });
  await env.events.onButton(priv);
  assert.equal(priv.replies[0].kind, 'update');
  assert.equal(embedOf(priv.replies[0]).title, 'Agenda · Novembro 2026');
});

test('calendário: escolher um dia mostra os eventos dele com os botões de presença', async () => {
  const env = build();
  await env.events.create('STAFFER', { title: 'Karaokê', when: '25/12/2026 21:00' });
  await env.events.create('STAFFER', { title: 'Cinema', when: '25/12/2026 23:00' });
  await env.events.create('STAFFER', { title: 'Outro dia', when: '27/12/2026 21:00' });
  const pick = interact(env, { customId: 'ev:day', values: ['2026-12-25'], isStringSelectMenu: () => true });
  await env.events.onSelect(pick);
  const reply = pick.replies[0];
  assert.deepEqual(reply.embeds.map((item) => item.data.title), ['Karaokê', 'Cinema']);
  assert.equal(reply.components.length, 2);
  const none = interact(env, { customId: 'ev:day', values: ['2026-12-26'], isStringSelectMenu: () => true });
  await env.events.onSelect(none);
  assert.match(none.replies[0].content, /Nenhum evento/);
});

test('declarar evento: só a Staff vê o seletor de dia, escolhe o dia, preenche o formulário e o evento nasce no dia e hora certos', async () => {
  const env = build();
  const plain = interact(env, { customId: 'ev:create:2026-12', isButton: () => true, message: { flags: { has: () => false } } });
  await env.events.onButton(plain);
  assert.match(plain.replies[0].content, /Somente a Staff/);
  const staff = interact(env, { customId: 'ev:create:2026-12', isButton: () => true, user: { id: 'STAFFER' }, message: { flags: { has: () => false } } });
  await env.events.onButton(staff);
  const reply = staff.replies[0];
  assert.match(reply.content, /Dezembro 2026/);
  const menus = reply.components.filter((row) => row.components[0].data.custom_id?.startsWith('ev:pick:'));
  assert.equal(menus.length, 1);
  const values = menus[0].components[0].options.map((item) => item.data.value);
  assert.equal(values[0], '2026-12-20');
  assert.equal(values.includes('2026-12-19'), false);
  const denied = interact(env, { customId: 'ev:pick:a', values: ['2026-12-25'], isStringSelectMenu: () => true });
  await env.events.onSelect(denied);
  assert.match(denied.replies[0].content, /Somente a Staff/);
  const chosen = interact(env, { customId: 'ev:pick:a', values: ['2026-12-25'], user: { id: 'STAFFER' }, isStringSelectMenu: () => true });
  await env.events.onSelect(chosen);
  assert.equal(chosen.replies[0].kind, 'modal');
  assert.equal(chosen.replies[0].modal.data.custom_id, 'ev:new:2026-12-25');
  assert.equal(chosen.replies[0].modal.components.length, 5);
  const fields = { hora: '21:00', titulo: 'Noite de jazz', descricao: 'Venha', canal: '', imagem: '' };
  const submit = interact(env, { customId: 'ev:new:2026-12-25', user: { id: 'STAFFER' }, isModalSubmit: () => true, fields: { getTextInputValue: (id) => fields[id] } });
  await env.events.onModal(submit);
  assert.match(submit.replies.at(-1).content, /Evento #1 criado/);
  const event = env.store.eventById(1);
  assert.equal(event.starts_at, Date.UTC(2026, 11, 26, 0, 0));
  assert.equal(event.title, 'Noite de jazz');
  const bad = interact(env, { customId: 'ev:new:2026-12-25', user: { id: 'STAFFER' }, isModalSubmit: () => true, fields: { getTextInputValue: (id) => ({ hora: '99:99', titulo: 'x', descricao: '', canal: '', imagem: '' })[id] } });
  await env.events.onModal(bad);
  assert.match(bad.replies.at(-1).content, /Data inválida/);
  const outsider = interact(env, { customId: 'ev:new:2026-12-26', user: { id: 'PLAIN' }, isModalSubmit: () => true, fields: { getTextInputValue: (id) => fields[id] } });
  await env.events.onModal(outsider);
  assert.match(outsider.replies.at(-1).content, /Somente a Staff/);
  assert.equal(env.store.eventById(2), null);
});

test('declarar evento: mês com mais de 16 dias futuros ganha um segundo seletor, e navegar entre meses atualiza o seletor', async () => {
  const env = build();
  const staff = interact(env, { customId: 'ev:create:2027-01', isButton: () => true, user: { id: 'STAFFER' }, message: { flags: { has: () => false } } });
  await env.events.onButton(staff);
  const menus = staff.replies[0].components.filter((row) => row.components[0].data.custom_id?.startsWith('ev:pick:'));
  assert.equal(menus.length, 2);
  assert.equal(menus[0].components[0].options.length, 16);
  assert.equal(menus[1].components[0].options.length, 15);
  const nav = interact(env, { customId: 'ev:pickmonth:2027-02', isButton: () => true, user: { id: 'STAFFER' }, message: { flags: { has: () => true } } });
  await env.events.onButton(nav);
  assert.equal(nav.replies[0].kind, 'update');
  assert.match(nav.replies[0].content, /Fevereiro 2027/);
});

test('agenda no canal ganha o calendário e se atualiza sozinha quando o dia muda', async () => {
  const env = build();
  await env.events.create('STAFFER', { title: 'Noite de jazz', when: '25/12/2026 21:00' });
  await env.events.sweep();
  const agenda = env.channel.sent.find((message) => /^Agenda/.test(message.payload.embeds?.[0]?.data?.title || ''));
  assert.match(embedOf(agenda.payload).description, /\(20\)/);
  await env.events.sweep();
  env.clock.now += DAY;
  await env.events.sweep();
  assert.match(embedOf(agenda.payload).description, /\(21\)/);
  assert.doesNotMatch(embedOf(agenda.payload).description, /\(20\)/);
  assert.equal(env.channel.sent.filter((message) => /^Agenda/.test(message.payload.embeds?.[0]?.data?.title || '')).length, 1);
});
