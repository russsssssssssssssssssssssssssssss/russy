const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { createRoulette } = require('../src/roulette');
const { silent } = require('./helpers');

const VIEW_CONNECT = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect];

function voice(id, { name = id.toLowerCase(), parentName = null, limit = 0, members = 0, parentId = null, everyone = true, member = true, me = true, type = ChannelType.GuildVoice } = {}) {
  const allow = (flag) => (permissions) => permissions.every((item) => (Array.isArray(flag) ? flag.includes(item) : flag));
  return {
    id, name, parent: parentName ? { name: parentName } : null, type, userLimit: limit, parentId, members: { size: members },
    permissionsFor: (who) => {
      const granted = who === 'everyone' ? everyone : who === 'member' ? member : me;
      return { has: (permissions) => (granted ? true : !(Array.isArray(permissions) ? permissions : [permissions]).some((item) => VIEW_CONNECT.includes(item))) && (granted || false) };
    },
  };
}

function setup(channels, overrides = {}) {
  const config = { randomCallId: 'RANDOM', verifiedRoleId: 'VERIFIED', excludedChannelIds: [], excludedCategoryIds: [], ...overrides };
  const memberObject = { id: 'm1', user: { bot: false }, roles: { cache: { has: (role) => role === 'VERIFIED' } } };
  const guild = {
    afkChannelId: 'AFK', roles: { everyone: 'everyone' },
    channels: { cache: new Map(channels.map((channel) => [channel.id, channel])) },
    members: { me: 'me' },
  };
  const moves = [];
  const state = { channelId: 'RANDOM', member: memberObject, guild, setChannel: async (channel) => { moves.push(channel.id); } };
  const old = { channelId: null };
  const pickMember = (who) => who;
  for (const channel of channels) {
    const original = channel.permissionsFor;
    channel.permissionsFor = (who) => original(who === memberObject ? 'member' : who);
  }
  return { roulette: createRoulette({ client: { on() {} }, config, log: silent, random: () => 0, now: (() => { let t = 0; return () => (t += 10_000); })() }), state, old, moves, memberObject, config, pickMember };
}

test('Jazz Roulette move o membro Verificado da chamada aleatória para outra sala válida', async () => {
  const { roulette, state, old, moves } = setup([voice('RANDOM'), voice('A'), voice('B', { members: 3 })]);
  await roulette.onVoice(old, state);
  assert.ok(['A', 'B'].includes(moves[0]));
  assert.equal(moves.length, 1);
});

test('Jazz Roulette exclui AFK, sala cheia, inacessível ao membro, administrativa e a própria chamada', async () => {
  const channels = [
    voice('RANDOM'), voice('AFK'), voice('CHEIA', { limit: 2, members: 2 }), voice('SEM_ACESSO', { member: false }), voice('BOT_SEM_PERMISSAO', { me: false }), voice('ADMIN'), voice('CATEGORIA', { parentId: 'CAT_ADM' }),
    voice('PALCO', { type: ChannelType.GuildStageVoice }), voice('OK', { limit: 5, members: 1 }),
  ];
  const { roulette, state, old, moves } = setup(channels, { excludedChannelIds: ['ADMIN'], excludedCategoryIds: ['CAT_ADM'] });
  await roulette.onVoice(old, state);
  assert.deepEqual(moves, ['OK']);
});

test('Jazz Roulette inclui sala privada a que o membro tem acesso por cargo', async () => {
  const { roulette, state, old, moves } = setup([voice('RANDOM'), voice('PRIVADA_COM_ACESSO', { everyone: false })]);
  await roulette.onVoice(old, state);
  assert.deepEqual(moves, ['PRIVADA_COM_ACESSO']);
});

test('Jazz Roulette não move quem não tem o cargo Verificado nem bots', async () => {
  const { roulette, state, old, moves, memberObject } = setup([voice('RANDOM'), voice('A')]);
  memberObject.roles.cache.has = () => false;
  await roulette.onVoice(old, state);
  assert.equal(moves.length, 0);
  memberObject.roles.cache.has = () => true;
  memberObject.user.bot = true;
  await roulette.onVoice(old, state);
  assert.equal(moves.length, 0);
});

test('Jazz Roulette ignora quem não entrou na chamada aleatória e não faz nada sem sala elegível', async () => {
  const { roulette, state, old, moves } = setup([voice('RANDOM')]);
  await roulette.onVoice(old, state);
  assert.equal(moves.length, 0);
  await roulette.onVoice({ channelId: 'RANDOM' }, state);
  await roulette.onVoice(old, { ...state, channelId: 'A' });
  assert.equal(moves.length, 0);
});

test('Jazz Roulette evita repetir o último destino quando há outro', async () => {
  const { roulette, state, old, moves } = setup([voice('RANDOM'), voice('A'), voice('B')]);
  await roulette.onVoice(old, state);
  await roulette.onVoice(old, state);
  assert.equal(moves.length, 2);
  assert.notEqual(moves[0], moves[1]);
});

test('Jazz Roulette é independente do sistema de influenciadores: só usa o cargo Verificado', () => {
  const source = require('node:fs').readFileSync(require.resolve('../src/roulette.js'), 'utf8');
  assert.equal(/ROLE_ID|roleIds|influencer|creator/i.test(source), false);
});

test('Jazz Roulette sorteia entre todas as salas elegíveis, vazias ou não', async () => {
  let pick = 0;
  const channels = [voice('RANDOM'), voice('VAZIA'), voice('COM_GENTE', { members: 2 })];
  const first = setup(channels);
  first.roulette = createRoulette({ client: { on() {} }, config: first.config, log: silent, random: () => pick });
  await first.roulette.onVoice(first.old, first.state);
  pick = 0.99;
  first.state.member.id = 'm2';
  await first.roulette.onVoice(first.old, first.state);
  assert.deepEqual([...first.moves].sort(), ['COM_GENTE', 'VAZIA']);
});

test('Jazz Roulette nunca leva para calls de Owners, Staff, Suporte e Crianças, nem por nome do canal nem da categoria', async () => {
  const channels = [
    voice('RANDOM'), voice('O', { name: '👑 Owners' }), voice('S', { name: 'Sala Staff' }), voice('SU', { name: 'Suporte 1' }), voice('K', { name: 'Área Criança' }),
    voice('K2', { name: 'Kids Room' }), voice('CAT', { name: 'Geral 2', parentName: 'ÁREA STAFF' }), voice('LIVRE', { name: 'Jazz Lounge' }),
  ];
  const { roulette, state, old, moves } = setup(channels, { excludedNameWords: ['owner', 'owners', 'staff', 'suporte', 'support', 'crianca', 'kids', 'kid', 'infantil'] });
  await roulette.onVoice(old, state);
  assert.deepEqual(moves, ['LIVRE']);
});

test('Jazz Roulette move na hora, mesmo para quem entra de novo logo em seguida, e tenta outra sala se a primeira falhar', async () => {
  const { roulette, state, old, moves } = setup([voice('RANDOM'), voice('A', { members: 1 }), voice('B', { members: 1 })]);
  await roulette.onVoice(old, state);
  await roulette.onVoice(old, state);
  assert.equal(moves.length, 2);
  const failing = setup([voice('RANDOM'), voice('A', { members: 1 }), voice('B', { members: 1 })]);
  let calls = 0;
  failing.state.setChannel = async (channel) => { calls += 1; if (calls === 1) throw new Error('Missing Access'); failing.moves.push(channel.id); };
  await failing.roulette.onVoice(failing.old, failing.state);
  assert.equal(calls, 2);
  assert.equal(failing.moves.length, 1);
});

test('Jazz Roulette varre quem já estava na chamada aleatória quando o bot liga', async () => {
  const { roulette, state, moves, memberObject, config } = setup([voice('RANDOM'), voice('A', { members: 1 })]);
  const lobby = { members: new Map([['m1', { ...memberObject, voice: state }]]) };
  const guild = { channels: { cache: new Map([[config.randomCallId, lobby]]) } };
  assert.equal(await roulette.sweep(guild), 1);
  assert.deepEqual(moves, ['A']);
});
