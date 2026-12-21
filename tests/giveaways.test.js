const test = require('node:test');
const assert = require('node:assert/strict');
const { createAccess } = require('../src/access');
const { createGiveaways } = require('../src/giveaways');
const { createPolls, parseOptions } = require('../src/polls');
const { makeClient, makeInteraction, makeMember } = require('./discord-fakes');
const { makeEnv, silent } = require('./helpers');

const MANAGER = '1583916581761851473';
const MANAGER_2 = '1583916359987892377';

function options(map) {
  const get = (name) => (name in map ? map[name] : null);
  return {
    getString: (name, required) => { const value = get(name); if (required && value === null) throw new Error(`falta ${name}`); return value; },
    getInteger: get, getBoolean: get, getChannel: get, getRole: get,
  };
}

function build() {
  const env = makeEnv();
  const members = new Map();
  const base = makeClient(members);
  const original = base.client.channels.fetch;
  base.client.channels.fetch = async (id) => {
    const channel = await original(id);
    channel.guildId = env.config.guildId;
    return channel;
  };
  let clock = 1_000_000;
  const access = createAccess({ config: env.config, store: env.store });
  const giveaways = createGiveaways({ client: base.client, config: env.config, store: env.store, access, log: silent, now: () => clock, random: () => 0 });
  const polls = createPolls({ client: base.client, config: env.config, access, log: silent });
  const person = (id, roles = []) => { const member = makeMember(id, roles); members.set(id, member); return member; };
  return { ...env, ...base, access, giveaways, polls, person, tick: (ms) => { clock += ms; }, members };
}

const slash = (env, member, commandName, map) => makeInteraction({ userId: member.id, extra: { member, commandName, channelId: 'CH', options: options(map), channel: { send: async (payload) => { env.panelSent = payload; } } } });

test('acesso: cargos padrão, edição persistida e validação', () => {
  const env = build();
  assert.deepEqual(env.access.roles(), [MANAGER, MANAGER_2]);
  assert.ok(env.access.canManage(env.person('M1', [MANAGER_2])));
  assert.ok(!env.access.canManage(env.person('M2', ['OUTRO'])));
  env.access.setRoles('1583916581761851473, 1590000000000000007');
  assert.deepEqual(env.access.roles(), [MANAGER, '1590000000000000007']);
  assert.ok(!env.access.canManage(env.person('M3', [MANAGER_2])));
  assert.throws(() => env.access.setRoles('abc'), /inválido/);
  assert.throws(() => env.access.setRoles(''), /pelo menos um/);
});

test('sorteio: só cargos autorizados criam; mensagem com botão; entrar e sair; exigência de cargo', async () => {
  const env = build();
  const guest = env.person('U1');
  const denied = slash(env, guest, 'giveaway-create', { prize: 'Nitro', duration: '1h' });
  await env.giveaways.onCommand(denied);
  assert.match(denied.replies[0].content, /cargos autorizados/);

  const host = env.person('H1', [MANAGER]);
  const ok = slash(env, host, 'giveaway-create', { prize: 'Nitro', duration: '1h', winners: 2, channel: { id: 'GW' }, role: { id: '1590000000000000005' } });
  await env.giveaways.onCommand(ok);
  assert.match(ok.edits[0].content, /Sorteio #1 criado/);
  const message = env.channels.get('GW').sent[0];
  const embed = message.payload.embeds[0].toJSON();
  assert.match(embed.title, /GIVEAWAY/);
  assert.match(embed.fields.map((field) => field.value).join(' '), /1590000000000000005/);
  assert.equal(message.payload.components[0].toJSON().components[0].custom_id, 'gw:join:1');

  const joiner = (member) => makeInteraction({ userId: member.id, extra: { member, customId: 'gw:join:1' } });
  const outsider = joiner(env.person('U2'));
  await env.giveaways.onButton(outsider);
  assert.match(outsider.replies[0].content, /precisa do cargo/);
  const eligible = env.person('U3', ['1590000000000000005']);
  const first = joiner(eligible);
  await env.giveaways.onButton(first);
  assert.match(first.replies[0].content, /participando/);
  assert.equal(env.giveaways.load(1).entries.length, 1);
  const second = joiner(eligible);
  await env.giveaways.onButton(second);
  assert.match(second.replies[0].content, /removida/);
  assert.equal(env.giveaways.load(1).entries.length, 0);
});

test('sorteio: expira sozinho, sorteia só quem ainda é elegível, anuncia e permite sortear de novo', async () => {
  const env = build();
  const host = env.person('H1', [MANAGER_2]);
  await env.giveaways.onCommand(slash(env, host, 'giveaway-create', { prize: 'Cargo VIP', duration: '10m', winners: 1, channel: { id: 'GW' } }));
  for (const id of ['A', 'B', 'C']) {
    const member = env.person(id);
    await env.giveaways.onButton(makeInteraction({ userId: id, extra: { member, customId: 'gw:join:1' } }));
  }
  env.members.delete('A');
  await env.giveaways.sweep();
  assert.equal(env.giveaways.load(1).status, 'active');
  env.tick(11 * 60_000);
  await env.giveaways.sweep();
  const gw = env.giveaways.load(1);
  assert.equal(gw.status, 'ended');
  assert.equal(gw.winnerIds.length, 1);
  assert.notEqual(gw.winnerIds[0], 'A');
  const channel = env.channels.get('GW');
  const last = channel.sent.at(-1).payload;
  assert.match(last.content, new RegExp(`<@${gw.winnerIds[0]}>`));
  assert.deepEqual(last.allowedMentions.users, gw.winnerIds);
  const edited = channel.sent[0].payload;
  assert.equal(edited.components[0].toJSON().components[0].disabled, true);
  const again = await env.giveaways.reroll(1, 1);
  assert.equal(again.length, 1);
  assert.ok(!gw.winnerIds.includes(again[0]));
  await assert.rejects(() => env.giveaways.end(1), /já foi encerrado/);
});

test('sorteio: sem participantes válidos e cancelamento', async () => {
  const env = build();
  const host = env.person('H1', [MANAGER]);
  await env.giveaways.onCommand(slash(env, host, 'giveaway-create', { prize: 'Vazio', duration: '5m', channel: { id: 'GW' } }));
  await env.giveaways.onCommand(slash(env, host, 'giveaway-create', { prize: 'Cancelado', duration: '5m', channel: { id: 'GW' } }));
  const done = await env.giveaways.end(1);
  assert.deepEqual(done.winnerIds, []);
  assert.match(env.channels.get('GW').sent.at(-1).payload.content, /Sem participantes válidos/);
  const cancelled = await env.giveaways.end(2, { cancel: true });
  assert.equal(cancelled.status, 'cancelled');
  assert.match(env.channels.get('GW').sent[1].payload.embeds[0].toJSON().title, /CANCELLED/);
  await assert.rejects(() => env.giveaways.create({ channelId: 'GW', prize: '', duration: '1h' }), /prêmio/);
  await assert.rejects(() => env.giveaways.create({ channelId: 'GW', prize: 'x', duration: '1h', winners: 99 }), /1 a 20/);
  await assert.rejects(() => env.giveaways.create({ channelId: 'GW', prize: 'x', duration: 'abc' }), /Duração inválida/);
});

test('sorteio: painel mostra criar só para autorizados e o formulário cria o sorteio no canal do painel', async () => {
  const env = build();
  const host = env.person('H1', [MANAGER]);
  const panel = slash(env, host, 'giveaway-panel', { channel: { id: 'GW' } });
  await env.giveaways.onCommand(panel);
  const buttons = env.panelSent.components[0].toJSON().components;
  assert.equal(buttons[0].custom_id, 'gw:new:GW');

  const guest = makeInteraction({ userId: 'U9', extra: { member: env.person('U9'), customId: 'gw:new:GW' } });
  await env.giveaways.onButton(guest);
  assert.match(guest.replies[0].content, /cargos autorizados/);
  assert.equal(guest.modals.length, 0);

  const click = makeInteraction({ userId: 'H1', extra: { member: host, customId: 'gw:new:GW' } });
  await env.giveaways.onButton(click);
  assert.equal(click.modals.length, 1);

  const values = { prize: 'Camiseta', duration: '2h', winners: '3', description: 'Sorteio de teste', image: '' };
  const submit = makeInteraction({ userId: 'H1', extra: { member: host, customId: 'gw:modal:GW', channelId: 'STAFF', fields: { getTextInputValue: (name) => values[name] } } });
  await env.giveaways.onModal(submit);
  assert.match(submit.edits[0].content, /Sorteio #1 criado em <#GW>/);
  assert.equal(env.channels.get('GW').sent.length, 1);

  const list = slash(env, host, 'giveaway-list', {});
  await env.giveaways.onCommand(list);
  assert.match(list.edits[0].content, /#1 · Camiseta/);
});

test('enquetes: usa a enquete nativa do Discord, valida e encerra', async () => {
  const env = build();
  const host = env.person('H1', [MANAGER]);
  const ended = [];
  const message = { id: 'PM', poll: { end: async () => { ended.push('PM'); } } };
  const channel = await env.client.channels.fetch('PL');
  channel.messages.fetch = async (id) => (id === 'PM' ? message : null);
  const ok = slash(env, host, 'poll-create', { question: 'Qual música?', options: 'Jazz | Blues | Soul', hours: 48, multiple: true, channel: { id: 'PL' } });
  await env.polls.onCommand(ok);
  assert.match(ok.edits[0].content, /Enquete publicada/);
  const poll = channel.sent[0].payload.poll;
  assert.equal(poll.question.text, 'Qual música?');
  assert.deepEqual(poll.answers.map((answer) => answer.text), ['Jazz', 'Blues', 'Soul']);
  assert.equal(poll.duration, 48);
  assert.equal(poll.allowMultiselect, true);

  const bad = slash(env, host, 'poll-create', { question: 'x', options: 'só uma', channel: { id: 'PL' } });
  await env.polls.onCommand(bad);
  assert.match(bad.edits[0], /pelo menos 2/);
  assert.throws(() => parseOptions(Array.from({ length: 11 }, (_, index) => `o${index}`)), /no máximo 10/);

  const finish = slash(env, host, 'poll-end', { message: 'https://discord.com/channels/G/PL/PM' });
  await env.polls.onCommand(finish);
  assert.deepEqual(ended, ['PM']);

  const guest = slash(env, env.person('U1'), 'poll-create', { question: 'x', options: 'a|b' });
  await env.polls.onCommand(guest);
  assert.match(guest.replies[0].content, /cargos autorizados/);
});
