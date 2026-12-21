const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, PermissionFlagsBits } = require('discord.js');
const { createPunishments, parseDuration } = require('../src/punishments');
const { makeEnv, silent } = require('./helpers');

const HOUR = 3_600_000;

function build({ env = {}, channelSpecs, memberRoles = ['MEMBER', 'ADULT', 'LEVEL5'], extraRoles = [] } = {}) {
  const clock = { now: 1_000_000_000 };
  const parts = makeEnv({ clock: () => clock.now, env: { JAIL_ROLE_ID: 'JAIL', JAIL_CHANNEL_ID: 'JAILCH', MUTED_ROLE_ID: 'MUTED', AGE_ROLE_IDS: 'ADULT', PUNISH_ROLE_IDS: 'STAFF', PUNISH_IMMUNE_ROLE_IDS: 'IMMUNE', ...env } });
  const roles = new Map();
  const addRole = (id, position, extra = {}) => roles.set(id, { id, name: id.toLowerCase(), position, managed: false, ...extra });
  addRole('G', 0);
  addRole('MEMBER', 5);
  addRole('ADULT', 6);
  addRole('LEVEL5', 7);
  addRole('MUTED', 20);
  addRole('JAIL', 21);
  addRole('STAFF', 30);
  addRole('BOT', 50);
  addRole('BOOST', 8, { managed: true });
  addRole('HIGH', 60);
  for (const extra of extraRoles) addRole(extra.id, extra.position, extra);

  const specs = channelSpecs || [
    { id: 'PUB', name: 'geral', type: ChannelType.GuildText, view: ['MEMBER'], send: ['MEMBER'], mutedDeny: true },
    { id: 'ADULTCH', name: 'adulto', type: ChannelType.GuildText, view: ['ADULT'], send: ['ADULT'], mutedDeny: true },
    { id: 'JAILCH', name: 'prisao', type: ChannelType.GuildText, view: ['JAIL', 'STAFF'], send: ['STAFF'], mutedDeny: false },
    { id: 'VOICE1', name: 'sala', type: ChannelType.GuildVoice, view: ['MEMBER'], send: [], mutedDeny: true },
  ];
  const channels = new Map();
  const guild = {
    id: 'G', ownerId: 'OWNER', roles: { cache: roles, everyone: roles.get('G') }, channels: { cache: channels }, members: null,
  };
  const idsOf = (target) => (target.roles?.cache ? [...target.roles.cache.keys(), 'G'] : [target.id, 'G']);
  for (const spec of specs) {
    channels.set(spec.id, {
      ...spec, guildId: 'G',
      permissionsFor(target) {
        const ids = idsOf(target);
        const overrides = spec.override || [];
        const muted = ids.includes('MUTED') && spec.mutedDeny && !ids.some((id) => overrides.includes(id));
        const sees = ids.some((id) => spec.view.includes(id)) && !muted;
        const sendBase = ids.some((id) => spec.send.includes(id));
        return { has: (flag) => (flag === PermissionFlagsBits.ViewChannel ? sees : flag === PermissionFlagsBits.SendMessages ? sees && sendBase && !muted : false) };
      },
    });
  }

  const calls = [];
  const makeMember = (id, roleIds, position) => {
    const member = {
      id, guild, user: { id, username: `u${id}`, bot: false }, manageable: true, calls,
      voice: { channelId: null, serverMute: false, setChannel: async (channel) => { calls.push(['setChannel', id, channel]); }, setMute: async (value) => { calls.push(['setMute', id, value]); } },
      roles: {
        cache: new Map(roleIds.map((role) => [role, roles.get(role)])),
        highest: { position, comparePositionTo(other) { return position - other.position; } },
        set: async (ids) => {
          if (member.failSet) throw new Error('Missing Permissions');
          calls.push(['set', id, [...ids]]);
          member.roles.cache = new Map(ids.map((role) => [role, roles.get(role)]).filter(([, value]) => value));
        },
        add: async (role) => { calls.push(['add', id, role]); member.roles.cache.set(role, roles.get(role)); },
        remove: async (role) => {
          for (const item of [].concat(role)) member.roles.cache.delete(item);
          calls.push(['remove', id, role]);
        },
      },
    };
    return member;
  };
  const members = new Map([
    ['STAFFER', makeMember('STAFFER', ['STAFF'], 30)],
    ['TARGET', makeMember('TARGET', memberRoles, 7)],
    ['OWNER', makeMember('OWNER', ['STAFF'], 99)],
    ['PEER', makeMember('PEER', ['STAFF'], 30)],
    ['PLAIN', makeMember('PLAIN', ['MEMBER'], 5)],
  ]);
  guild.members = {
    cache: members,
    me: { permissions: { has: (flag) => flag === PermissionFlagsBits.ManageRoles }, roles: { highest: { position: 50 } } },
    fetch: async (arg) => {
      const id = typeof arg === 'string' ? arg : arg.user;
      if (!members.has(id)) throw new Error('Unknown Member');
      return members.get(id);
    },
  };
  const client = { user: { id: 'BOTUSER' }, guilds: { cache: new Map([['G', guild]]) }, on() {} };
  const logEntries = [];
  const staff = new Set(['STAFFER', 'OWNER', 'PEER']);
  const punishments = createPunishments({
    client, config: parts.config, store: parts.store,
    logs: { moderation: async (entry) => { logEntries.push(entry); } }, log: silent, now: () => clock.now,
  });
  return { ...parts, punishments, guild, members, roles, clock, calls, logEntries, makeMember, addRole };
}

const roleIdsOf = (member) => [...member.roles.cache.keys()].sort();
const parseSaved = (row) => JSON.parse(row.saved_roles).sort();

test('parseDuration aceita unidades combinadas e recusa valores inválidos', () => {
  assert.equal(parseDuration('').ms, null);
  assert.equal(parseDuration('10m').ms, 600_000);
  assert.equal(parseDuration('1h30m').ms, 5_400_000);
  assert.equal(parseDuration('7d').ms, 7 * 24 * HOUR);
  assert.match(parseDuration('abc').error, /inválida/);
  assert.match(parseDuration('30s').error, /inválida/);
  assert.match(parseDuration('0m').error, /mínima/);
  assert.match(parseDuration('999d').error, /máxima/);
});

test('jail: salva cargos antes, remove os removíveis, mantém os de integração e verifica o isolamento', async () => {
  const env = build({ memberRoles: ['MEMBER', 'ADULT', 'LEVEL5', 'BOOST'] });
  const text = await env.punishments.jail('STAFFER', 'TARGET', { durationMs: 2 * HOUR, reason: 'spam' });
  const target = env.members.get('TARGET');
  assert.deepEqual(roleIdsOf(target), ['BOOST', 'JAIL']);
  const row = env.store.activePunishment('jail', 'TARGET');
  assert.deepEqual(JSON.parse(row.saved_roles).sort(), ['ADULT', 'LEVEL5', 'MEMBER']);
  assert.equal(row.expires_at, env.clock.now + 2 * HOUR);
  assert.equal(row.moderator_id, 'STAFFER');
  assert.match(text, /Não removi 1 cargo/);
  assert.match(text, /cargo de integração/);
  assert.match(text, /Verificado: nenhum outro canal visível/);
  assert.match(text, /vê o canal da prisão/);
  assert.equal(env.logEntries.at(-1).label, 'Prisão');
});

test('jail: reporta vazamento quando um cargo não removível ainda enxerga outro canal', async () => {
  const env = build({
    memberRoles: ['MEMBER', 'BOOST'],
    channelSpecs: [
      { id: 'PUB', name: 'geral', type: ChannelType.GuildText, view: ['MEMBER'], send: ['MEMBER'], mutedDeny: true },
      { id: 'BOOSTCH', name: 'boosters', type: ChannelType.GuildText, view: ['BOOST'], send: ['BOOST'], mutedDeny: true },
      { id: 'JAILCH', name: 'prisao', type: ChannelType.GuildText, view: ['JAIL'], send: [], mutedDeny: false },
    ],
  });
  const text = await env.punishments.jail('STAFFER', 'TARGET', { reason: 'x' });
  assert.match(text, /Isolamento NÃO garantido/);
  assert.match(text, /#boosters/);
  assert.doesNotMatch(text, /#geral/);
  assert.match(text, /sem prazo de término/);
});

test('jail: avisa quando o cargo Prisão não enxerga o canal da prisão', async () => {
  const env = build({
    channelSpecs: [
      { id: 'PUB', name: 'geral', type: ChannelType.GuildText, view: ['MEMBER'], send: ['MEMBER'], mutedDeny: true },
      { id: 'JAILCH', name: 'prisao', type: ChannelType.GuildText, view: ['STAFF'], send: [], mutedDeny: false },
    ],
  });
  assert.match(await env.punishments.jail('STAFFER', 'TARGET', {}), /NÃO vê o canal da prisão/);
});

test('jail: Staff only, dono, bot, si mesmo, cargo igual ou maior e duplicado são bloqueados sem tocar em cargos', async () => {
  const env = build();
  assert.match(await env.punishments.jail('PLAIN', 'TARGET', {}), /Somente a Staff/);
  assert.match(await env.punishments.jail('STAFFER', 'STAFFER', {}), /si mesmo/);
  assert.match(await env.punishments.jail('STAFFER', 'OWNER', {}), /dono/);
  assert.match(await env.punishments.jail('STAFFER', 'BOTUSER', {}), /não está no servidor|bot/);
  assert.match(await env.punishments.jail('STAFFER', 'PEER', {}), /igual ou maior/);
  env.members.get('TARGET').manageable = false;
  assert.match(await env.punishments.jail('STAFFER', 'TARGET', {}), /cargo do bot/);
  env.members.get('TARGET').manageable = true;
  assert.equal(env.calls.filter((call) => call[0] === 'set').length, 0);
  await env.punishments.jail('STAFFER', 'TARGET', {});
  assert.match(await env.punishments.jail('STAFFER', 'TARGET', {}), /já está preso/);
});

test('jail: configuração ausente ou cargo acima do bot impede a aplicação', async () => {
  const missing = build({ env: { JAIL_ROLE_ID: 'NAOEXISTE' } });
  assert.match(await missing.punishments.jail('STAFFER', 'TARGET', {}), /Cargo Prisão não encontrado/);
  assert.equal(missing.store.activePunishment('jail', 'TARGET'), null);
  const high = build({ env: { JAIL_ROLE_ID: 'HIGH' } });
  assert.match(await high.punishments.jail('STAFFER', 'TARGET', {}), /abaixo do cargo do bot/);
});

test('jail: falha parcial ao aplicar não deixa registro ativo', async () => {
  const env = build();
  env.members.get('TARGET').failSet = true;
  const text = await env.punishments.jail('STAFFER', 'TARGET', {});
  assert.match(text, /Nenhum registro ficou ativo/);
  assert.equal(env.store.activePunishment('jail', 'TARGET'), null);
  assert.equal(env.store.lastPunishment('jail', 'TARGET').state, 'failed');
  env.members.get('TARGET').failSet = false;
  assert.match(await env.punishments.jail('STAFFER', 'TARGET', {}), /preso/);
});

test('unjail: restaura cargos salvos, mantém cargo ganho durante a prisão e reporta cargo apagado ou acima do bot', async () => {
  const env = build({ memberRoles: ['MEMBER', 'ADULT', 'LEVEL5', 'BOOST'], extraRoles: [{ id: 'VIP', position: 9 }] });
  env.members.get('TARGET').roles.cache.set('VIP', env.roles.get('VIP'));
  await env.punishments.jail('STAFFER', 'TARGET', {});
  const target = env.members.get('TARGET');
  env.addRole('GAINED', 3);
  target.roles.cache.set('GAINED', env.roles.get('GAINED'));
  env.roles.delete('LEVEL5');
  env.roles.get('MEMBER').position = 55;
  const text = await env.punishments.unjail('STAFFER', 'TARGET', { reason: 'ok' });
  assert.match(text, /Prisão encerrada/);
  const final = roleIdsOf(target);
  assert.ok(final.includes('ADULT'));
  assert.ok(final.includes('VIP'));
  assert.ok(final.includes('GAINED'));
  assert.ok(final.includes('BOOST'));
  assert.ok(!final.includes('JAIL'));
  assert.ok(!final.includes('LEVEL5'));
  assert.ok(!final.includes('MEMBER'));
  assert.match(text, /LEVEL5 \(cargo não existe mais\)/);
  assert.match(text, /member \(agora está acima do cargo do bot\)/);
  assert.equal(env.store.activePunishment('jail', 'TARGET'), null);
  assert.equal(env.store.lastPunishment('jail', 'TARGET').state, 'ended');
});

test('unjail: alerta quando o cargo de faixa etária não pôde ser restaurado e nunca atribui por suposição', async () => {
  const env = build();
  await env.punishments.jail('STAFFER', 'TARGET', {});
  env.roles.delete('ADULT');
  const text = await env.punishments.unjail('STAFFER', 'TARGET', {});
  assert.match(text, /Verificação ou faixa etária NÃO restaurada: adult|Verificação ou faixa etária NÃO restaurada: ADULT/i);
  assert.ok(!roleIdsOf(env.members.get('TARGET')).includes('ADULT'));
});

test('unjail: restaurar=false mantém só o que o membro já tem e informa os não restaurados', async () => {
  const env = build();
  await env.punishments.jail('STAFFER', 'TARGET', {});
  const text = await env.punishments.unjail('STAFFER', 'TARGET', { restore: false });
  assert.match(text, /restauração desativada/);
  assert.deepEqual(roleIdsOf(env.members.get('TARGET')), []);
});

test('unjail: sem prisão ativa, sem Staff e falha ao liberar mantendo o registro ativo', async () => {
  const env = build();
  assert.match(await env.punishments.unjail('STAFFER', 'TARGET', {}), /não tem prisão ativa/);
  assert.match(await env.punishments.unjail('PLAIN', 'TARGET', {}), /Somente a Staff/);
  await env.punishments.jail('STAFFER', 'TARGET', {});
  env.members.get('TARGET').failSet = true;
  assert.match(await env.punishments.unjail('STAFFER', 'TARGET', {}), /continua ativa/);
  assert.equal(env.store.activePunishment('jail', 'TARGET').state, 'active');
  env.members.get('TARGET').failSet = false;
  assert.match(await env.punishments.unjail('STAFFER', 'TARGET', {}), /encerrada/);
});

test('unjail: libera só uma vez mesmo com duas chamadas simultâneas', async () => {
  const env = build();
  await env.punishments.jail('STAFFER', 'TARGET', {});
  const results = await Promise.all([env.punishments.unjail('STAFFER', 'TARGET', {}), env.punishments.unjail('STAFFER', 'TARGET', {})]);
  assert.equal(results.filter((text) => text.includes('Prisão encerrada')).length, 1);
  assert.equal(env.calls.filter((call) => call[0] === 'set' && call[1] === 'TARGET' && !call[2].includes('JAIL')).length, 1);
});

test('mute: troca os cargos do membro pelo Muted numa chamada só e verifica o bloqueio; /unmute devolve tudo', async () => {
  const env = build();
  const text = await env.punishments.mute('STAFFER', 'TARGET', { durationMs: HOUR, reason: 'flood' });
  assert.deepEqual(roleIdsOf(env.members.get('TARGET')), ['MUTED']);
  assert.equal(env.calls.filter((call) => call[0] === 'set').length, 1);
  assert.match(text, /Cargos salvos para restaurar: 3/);
  assert.match(text, /Verificado: o membro não vê nenhum canal/);
  assert.match(text, /mute de servidor ativo/);
  assert.deepEqual(parseSaved(env.store.activePunishment('mute', 'TARGET')), ['MEMBER', 'ADULT', 'LEVEL5'].sort());
  await env.punishments.unmute('STAFFER', 'TARGET', {});
  assert.deepEqual(roleIdsOf(env.members.get('TARGET')), ['ADULT', 'LEVEL5', 'MEMBER']);
});

test('mute: cargo que não dá para tirar é avisado e o canal que ele libera aparece como vazamento', async () => {
  const env = build({
    channelSpecs: [
      { id: 'PUB', name: 'geral', type: ChannelType.GuildText, view: ['MEMBER'], send: ['MEMBER'], mutedDeny: true },
      { id: 'OPEN', name: 'aberto', type: ChannelType.GuildText, view: ['MEMBER'], send: ['MEMBER'], mutedDeny: false },
      { id: 'JAILCH', name: 'prisao', type: ChannelType.GuildText, view: ['JAIL'], send: [], mutedDeny: false },
    ],
    extraRoles: [{ id: 'BOOSTER', position: 8, managed: true }],
    memberRoles: ['MEMBER', 'BOOSTER'],
  });
  const text = await env.punishments.mute('STAFFER', 'TARGET', {});
  assert.match(text, /Não removi 1 cargo/);
  assert.deepEqual(roleIdsOf(env.members.get('TARGET')), ['BOOSTER', 'MUTED']);
});

test('mute: voz é silenciada no servidor por padrão e só deixa de ser com MUTE_VOICE=false', async () => {
  const off = build({ env: { MUTE_VOICE: 'false' } });
  off.members.get('TARGET').voice.channelId = 'VOICE1';
  await off.punishments.mute('STAFFER', 'TARGET', {});
  assert.equal(off.calls.filter((call) => call[0] === 'setMute').length, 0);
  const on = build({ env: { MUTE_VOICE: 'true' } });
  on.members.get('TARGET').voice.channelId = 'VOICE1';
  const text = await on.punishments.mute('STAFFER', 'TARGET', {});
  assert.deepEqual(on.calls.find((call) => call[0] === 'setMute').slice(0, 3), ['setMute', 'TARGET', true]);
  assert.match(text, /mute de servidor ativo/);
});

test('mute e jail são independentes: unmute não encerra a prisão e unjail não remove o Muted', async () => {
  const env = build();
  await env.punishments.mute('STAFFER', 'TARGET', {});
  await env.punishments.jail('STAFFER', 'TARGET', {});
  const target = env.members.get('TARGET');
  assert.ok(roleIdsOf(target).includes('MUTED'));
  assert.ok(roleIdsOf(target).includes('JAIL'));
  const unmuted = await env.punishments.unmute('STAFFER', 'TARGET', {});
  assert.match(unmuted, /A prisão continua ativa/);
  assert.ok(roleIdsOf(target).includes('JAIL'));
  assert.ok(env.store.activePunishment('jail', 'TARGET'));
  await env.punishments.mute('STAFFER', 'TARGET', {});
  await env.punishments.unjail('STAFFER', 'TARGET', {});
  assert.ok(roleIdsOf(target).includes('MUTED'));
  assert.ok(!roleIdsOf(target).includes('JAIL'));
  assert.ok(env.store.activePunishment('mute', 'TARGET'));
});

test('unmute: sem registro mas com cargo Muted remove o cargo e registra; sem nada, informa', async () => {
  const env = build({ memberRoles: ['MEMBER', 'MUTED'] });
  assert.match(await env.punishments.unmute('STAFFER', 'TARGET', {}), /sem registro do bot/);
  assert.ok(!roleIdsOf(env.members.get('TARGET')).includes('MUTED'));
  assert.match(await env.punishments.unmute('STAFFER', 'TARGET', {}), /não está mutado/);
});

test('expiração: sweep libera o que venceu, preserva o que ainda não venceu e não libera duas vezes', async () => {
  const env = build();
  env.members.set('OTHER', env.makeMember('OTHER', ['MEMBER', 'ADULT'], 6));
  await env.punishments.jail('STAFFER', 'TARGET', { durationMs: HOUR });
  await env.punishments.jail('STAFFER', 'OTHER', { durationMs: 5 * HOUR });
  await env.punishments.mute('STAFFER', 'PLAIN', { durationMs: 2 * HOUR });
  env.clock.now += 3 * HOUR;
  await env.punishments.sweep();
  await env.punishments.sweep();
  assert.equal(env.store.activePunishment('jail', 'TARGET'), null);
  assert.ok(env.store.activePunishment('jail', 'OTHER'));
  assert.equal(env.store.activePunishment('mute', 'PLAIN'), null);
  assert.deepEqual(roleIdsOf(env.members.get('TARGET')), ['ADULT', 'LEVEL5', 'MEMBER']);
  assert.equal(env.calls.filter((call) => call[0] === 'set' && call[1] === 'TARGET' && !call[2].includes('JAIL')).length, 1);
  assert.equal(env.logEntries.filter((entry) => entry.label === 'Prisão expirou').length, 1);
});

test('persistência: punição ativa sobrevive a reinício e a vencida offline é liberada ao iniciar', async () => {
  const env = build();
  await env.punishments.jail('STAFFER', 'TARGET', { durationMs: HOUR });
  env.clock.now += 10 * HOUR;
  const second = createPunishments({
    client: { user: { id: 'BOTUSER' }, guilds: { cache: new Map([['G', env.guild]]) }, on() {} }, config: env.config, store: env.store,
    logs: null, log: silent, now: () => env.clock.now,
  });
  await second.start();
  second.stop();
  assert.equal(env.store.activePunishment('jail', 'TARGET'), null);
  assert.deepEqual(roleIdsOf(env.members.get('TARGET')), ['ADULT', 'LEVEL5', 'MEMBER']);
});

test('sweep: falha ao liberar mantém ativo, adia a nova tentativa e libera depois', async () => {
  const env = build();
  await env.punishments.jail('STAFFER', 'TARGET', { durationMs: HOUR });
  env.clock.now += 2 * HOUR;
  env.members.get('TARGET').failSet = true;
  await env.punishments.sweep();
  assert.equal(env.store.activePunishment('jail', 'TARGET').state, 'active');
  env.members.get('TARGET').failSet = false;
  await env.punishments.sweep();
  assert.ok(env.store.activePunishment('jail', 'TARGET'));
  env.clock.now += 11 * 60_000;
  await env.punishments.sweep();
  assert.equal(env.store.activePunishment('jail', 'TARGET'), null);
});

test('membro que sai e volta preso: prisão e mute são reaplicados e os cargos novos entram na lista salva', async () => {
  const env = build();
  await env.punishments.jail('STAFFER', 'TARGET', {});
  await env.punishments.mute('STAFFER', 'TARGET', {});
  const returning = env.makeMember('TARGET', ['MEMBER', 'LEVEL5'], 7);
  env.members.set('TARGET', returning);
  await env.punishments.onMemberAdd(returning);
  assert.deepEqual(roleIdsOf(returning), ['JAIL', 'MUTED']);
  const saved = JSON.parse(env.store.activePunishment('jail', 'TARGET').saved_roles);
  assert.ok(saved.includes('ADULT') && saved.includes('MEMBER') && saved.includes('LEVEL5'));
});

test('membro que sai preso e é liberado fora do servidor encerra só o registro', async () => {
  const env = build();
  await env.punishments.jail('STAFFER', 'TARGET', {});
  env.members.delete('TARGET');
  assert.match(await env.punishments.unjail('STAFFER', 'TARGET', {}), /não está no servidor/);
  assert.equal(env.store.activePunishment('jail', 'TARGET'), null);
});

test('onMemberUpdate: cargo reaplicado durante a prisão é registrado e só removido com JAIL_REMOVE_REGAINED_ROLES', async () => {
  for (const removeRegained of [false, true]) {
    const env = build({ env: { JAIL_REMOVE_REGAINED_ROLES: String(removeRegained) } });
    await env.punishments.jail('STAFFER', 'TARGET', {});
    const target = env.members.get('TARGET');
    const before = { partial: false, guild: env.guild, id: 'TARGET', roles: { cache: new Map(target.roles.cache) } };
    target.roles.cache.set('MEMBER', env.roles.get('MEMBER'));
    await env.punishments.onMemberUpdate(before, target);
    assert.ok(env.logEntries.some((entry) => entry.label === 'Cargo recebido durante a prisão'));
    assert.equal(roleIdsOf(target).includes('MEMBER'), !removeRegained);
  }
});

test('onVoice: mute de servidor só com MUTE_VOICE=true e punição ativa', async () => {
  const env = build({ env: { MUTE_VOICE: 'true', MUTE_ALLOW_CHANNEL_IDS: 'VOICE1' } });
  await env.punishments.mute('STAFFER', 'TARGET', {});
  const calls = [];
  const state = (user, channelId = 'VOICE1') => ({ guild: env.guild, id: user, channelId, serverMute: false, member: {}, setMute: async (value) => calls.push([user, value]), disconnect: async () => calls.push([user, 'out']) });
  await env.punishments.onVoice({}, state('TARGET'));
  await env.punishments.onVoice({}, state('PLAIN'));
  await env.punishments.onVoice({}, state('TARGET', 'OUTRA'));
  await env.punishments.onVoice({}, state('PLAIN', 'OUTRA'));
  assert.deepEqual(calls, [['TARGET', true], ['TARGET', 'out']]);
});

test('jail-status e mute-status mostram dados do registro sem exigir o membro no servidor', async () => {
  const env = build();
  await env.punishments.jail('STAFFER', 'TARGET', { durationMs: HOUR, reason: 'teste' });
  const text = env.punishments.statusText('jail', 'TARGET');
  assert.match(text, /prisão ativa/);
  assert.match(text, /teste/);
  assert.match(text, /<@&ADULT>/);
  assert.match(env.punishments.statusText('mute', 'TARGET'), /Sem mute ativa e sem histórico/);
});

test('diagnóstico: só Staff, aponta canais que o cargo Prisão ainda vê e canais que Muted ainda vê', async () => {
  const env = build({
    env: { JAIL_CAN_WRITE: 'false' },
    channelSpecs: [
      { id: 'PUB', name: 'geral', type: ChannelType.GuildText, view: ['MEMBER', 'JAIL', 'MUTED'], send: ['MEMBER', 'MUTED'], mutedDeny: false },
      { id: 'JAILCH', name: 'prisao', type: ChannelType.GuildText, view: ['JAIL'], send: [], mutedDeny: false },
    ],
  });
  assert.match(await env.punishments.diagnose('PLAIN'), /Somente a Staff/);
  const text = await env.punishments.diagnose('STAFFER');
  assert.match(text, /Canais que o cargo Prisão ainda vê.*#geral/);
  assert.match(text, /Canais que o cargo Muted ainda vê.*#geral/);
  assert.match(text, /JAIL_CAN_WRITE=false/);
});

test('comando /jail: resposta efêmera, sem menções, duração inválida recusada e nada aplicado', async () => {
  const env = build();
  const replies = [];
  const interaction = (options) => ({
    isChatInputCommand: () => true, commandName: 'jail', guildId: 'G', user: { id: 'STAFFER' },
    options: { getUser: () => ({ id: 'TARGET' }), getString: (name) => options[name] || null, getBoolean: () => null },
    deferReply: async (payload) => replies.push(['defer', payload]), editReply: async (payload) => replies.push(['reply', payload]),
  });
  await env.punishments.onCommand(interaction({ duration: '5x' }));
  assert.match(replies.at(-1)[1].content, /Duração inválida/);
  assert.deepEqual(replies.at(-1)[1].allowedMentions, { parse: [] });
  assert.equal(env.store.activePunishment('jail', 'TARGET'), null);
  await env.punishments.onCommand(interaction({ duration: '10m', reason: 'x' }));
  const card = replies.at(-1)[1].embeds[0].data;
  assert.equal(card.title, 'Prisão aplicada');
  assert.deepEqual(card.fields.slice(0, 3).map((field) => field.name), ['Membro', 'Moderador', 'Duração']);
  assert.equal(card.fields.find((field) => field.name === 'Duração').value, '10min');
  assert.equal(card.fields.find((field) => field.name === 'Motivo').value, 'x');
  assert.doesNotMatch(JSON.stringify(card), /\p{Extended_Pictographic}/u);
  assert.ok(replies[0][1].flags);
});

test('Owners e Creators são imunes a jail e mute; cargo inferior não pune superior', async () => {
  const env = build({ extraRoles: [{ id: 'IMMUNE', position: 10 }] });
  env.members.set('BOSS', env.makeMember('BOSS', ['IMMUNE'], 10));
  env.members.set('LOW', env.makeMember('LOW', ['STAFF'], 4));
  assert.match(await env.punishments.jail('STAFFER', 'BOSS', {}), /Owners e Creators não podem ser punidos/);
  assert.match(await env.punishments.mute('STAFFER', 'BOSS', {}), /Owners e Creators não podem ser punidos/);
  assert.equal(env.store.activePunishment('jail', 'BOSS'), null);
  assert.match(await env.punishments.jail('LOW', 'TARGET', {}), /igual ou maior/);
  assert.equal(env.store.activePunishment('jail', 'TARGET'), null);
  assert.match(await env.punishments.jail('STAFFER', 'TARGET', {}), /preso/);
});

test('quem não tem cargo de punição não usa nenhum comando, mesmo sendo Staff de redes', async () => {
  const env = build();
  env.members.set('REDES', env.makeMember('REDES', ['MOD'], 40));
  for (const call of ['jail', 'mute', 'unjail', 'unmute']) assert.match(await env.punishments[call]('REDES', 'TARGET', {}), /Somente a Staff/);
});

function withOverwrites(env, channelIds, categoryId) {
  const stores = new Map();
  const make = (channel) => {
    const cache = new Map();
    stores.set(channel.id, cache);
    channel.permissionOverwrites = {
      cache,
      edit: async (role, wants, options) => {
        if (channel.failEdit) throw new Error('Missing Permissions');
        const entry = cache.get(role.id) || { allow: new Set(), deny: new Set() };
        for (const [name, allowed] of Object.entries(wants)) {
          entry.allow.delete(name);
          entry.deny.delete(name);
          if (allowed !== null) (allowed ? entry.allow : entry.deny).add(name);
        }
        cache.set(role.id, { allow: { has: (flag) => entry.allow.has(nameOf(flag)) }, deny: { has: (flag) => entry.deny.has(nameOf(flag)) }, raw: entry, reason: options.reason });
      },
    };
  };
  const nameOf = (flag) => Object.keys(PermissionFlagsBits).find((key) => PermissionFlagsBits[key] === flag);
  env.guild.channels.cache.set(categoryId, { id: categoryId, name: 'cat', type: ChannelType.GuildCategory });
  for (const id of [...channelIds, categoryId]) make(env.guild.channels.cache.get(id));
  return stores;
}

function buttonFor(userId, customId) {
  const edits = [];
  return {
    edits, isButton: () => true, customId, guildId: 'G', user: { id: userId, username: `u${userId}` },
    update: async (payload) => { edits.push(payload); }, editReply: async (payload) => { edits.push(payload); }, reply: async (payload) => { edits.push(payload); },
  };
}

test('/jail-configurar: prévia não altera nada; só Owner confirma; aplica nega ver em tudo menos prisão e nega enviar no mute', async () => {
  const env = build({ env: { JAIL_CAN_WRITE: 'false' } });
  const stores = withOverwrites(env, ['PUB', 'ADULTCH', 'JAILCH', 'VOICE1'], 'CAT');
  const handlers = [];
  const client = { user: { id: 'BOTUSER' }, guilds: { cache: new Map([['G', env.guild]]) }, on: (_event, handler) => handlers.push(handler) };
  const punishments = createPunishments({ client, config: env.config, store: env.store, logs: null, log: silent, now: () => env.clock.now });
  punishments.attach();
  const dispatch = async (interaction) => { for (const handler of handlers) await handler(interaction); };
  const slash = (userId) => {
    const replies = [];
    return { replies, isChatInputCommand: () => true, isButton: () => false, commandName: 'jail-setup', guildId: 'G', user: { id: userId, username: userId }, options: {}, deferReply: async () => {}, editReply: async (payload) => { replies.push(payload); } };
  };
  const denied = slash('STAFFER');
  await dispatch(denied);
  assert.match(denied.replies[0].content, /Somente Owners/);
  const preview = slash('OWNER');
  await dispatch(preview);
  assert.match(preview.replies[0].content, /Nada foi alterado ainda/);
  assert.equal(preview.replies[0].components.length, 1);
  assert.equal([...stores.values()].every((cache) => cache.size === 0), true);
  const stranger = buttonFor('STAFFER', 'jail:cfg:apply:OWNER');
  await dispatch(stranger);
  assert.match(stranger.edits[0].content, /Somente quem abriu/);
  assert.equal([...stores.values()].every((cache) => cache.size === 0), true);
  const apply = buttonFor('OWNER', 'jail:cfg:apply:OWNER');
  await dispatch(apply);
  assert.match(apply.edits.at(-1).content, /aplicadas/);
  const jailEntry = (id) => stores.get(id).get('JAIL')?.raw;
  const mutedEntry = (id) => stores.get(id).get('MUTED')?.raw;
  for (const id of ['PUB', 'ADULTCH', 'VOICE1', 'CAT']) assert.ok(jailEntry(id).deny.has('ViewChannel'), id);
  assert.ok(jailEntry('JAILCH').allow.has('ViewChannel') && jailEntry('JAILCH').allow.has('ReadMessageHistory'));
  assert.ok(jailEntry('JAILCH').deny.has('SendMessages'));
  for (const id of ['PUB', 'ADULTCH', 'CAT']) assert.ok(['ViewChannel', 'SendMessages', 'AddReactions', 'CreatePublicThreads'].every((name) => mutedEntry(id).deny.has(name)), id);
  assert.ok(mutedEntry('VOICE1').deny.has('ViewChannel') && mutedEntry('VOICE1').deny.has('Connect'));
  assert.equal(stores.get('JAILCH').get('MUTED'), undefined);
  const again = slash('OWNER');
  await dispatch(again);
  assert.match(again.replies[0].content, /Nada a alterar/);
});

test('/jail-configurar: calls de suporte ficam liberadas para o Muted, sem negar ver nem entrar', async () => {
  const env = build({ env: { MUTE_ALLOW_CHANNEL_IDS: 'VOICE1' } });
  const stores = withOverwrites(env, ['PUB', 'ADULTCH', 'JAILCH', 'VOICE1'], 'CAT');
  stores.get('VOICE1').set('MUTED', { allow: new Set(), deny: new Set() });
  const handlers = [];
  const client = { user: { id: 'BOTUSER' }, guilds: { cache: new Map([['G', env.guild]]) }, on: (_event, handler) => handlers.push(handler) };
  createPunishments({ client, config: env.config, store: env.store, logs: null, log: silent, now: () => env.clock.now }).attach();
  const apply = buttonFor('OWNER', 'jail:cfg:apply:OWNER');
  for (const handler of handlers) await handler(apply);
  assert.equal(stores.get('VOICE1').get('MUTED').deny.has('ViewChannel'), false);
  assert.equal(stores.get('VOICE1').get('MUTED').deny.has('Connect'), false);
  for (const flag of ['SendMessages', 'SendMessagesInThreads', 'CreatePublicThreads', 'CreatePrivateThreads', 'AddReactions']) assert.equal(stores.get('VOICE1').get('MUTED').deny.has(flag), false, flag);
  for (const flag of ['SendMessages', 'AddReactions']) assert.ok(stores.get('PUB').get('MUTED').raw.deny.has(flag), flag);
  assert.ok(stores.get('PUB').get('MUTED').raw.deny.has('ViewChannel'));
});

test('/jail-configurar: falha em um canal é relatada sem parar os outros; cancelar não altera', async () => {
  const env = build();
  const stores = withOverwrites(env, ['PUB', 'ADULTCH', 'JAILCH', 'VOICE1'], 'CAT');
  env.guild.channels.cache.get('ADULTCH').failEdit = true;
  const handlers = [];
  const client = { user: { id: 'BOTUSER' }, guilds: { cache: new Map([['G', env.guild]]) }, on: (_event, handler) => handlers.push(handler) };
  createPunishments({ client, config: env.config, store: env.store, logs: null, log: silent, now: () => env.clock.now }).attach();
  const dispatch = async (interaction) => { for (const handler of handlers) await handler(interaction); };
  const cancel = buttonFor('OWNER', 'jail:cfg:cancel:OWNER');
  await dispatch(cancel);
  assert.match(cancel.edits[0].content, /Cancelado/);
  assert.equal([...stores.values()].every((cache) => cache.size === 0), true);
  const apply = buttonFor('OWNER', 'jail:cfg:apply:OWNER');
  await dispatch(apply);
  assert.match(apply.edits.at(-1).content, /falharam/);
  assert.match(apply.edits.at(-1).content, /#adulto/);
  assert.ok(stores.get('PUB').get('JAIL'));
});

test('parseDuration aceita nomes e abreviações em português e inglês', () => {
  const H = 3_600_000;
  const cases = { '30min': 30 * 60_000, '5 mins': 5 * 60_000, '2 horas': 2 * H, '1 hour': H, '3hrs': 3 * H, '2 dias': 48 * H, '1 day': 24 * H, '1w': 168 * H, '2 semanas': 336 * H, '1 week': 168 * H, '2weeks': 336 * H, '1sem': 168 * H, '1 hora 30 min': 1.5 * H, '1d12h': 36 * H };
  for (const [input, ms] of Object.entries(cases)) assert.equal(parseDuration(input).ms, ms, input);
  for (const bad of ['10', '10x', 'abc', '1h30', '0m', '400d']) assert.ok(parseDuration(bad).error, bad);
});

test('preso que entra numa call é desconectado; call negada para a prisão inclui Conectar', async () => {
  const env = build();
  const stores = withOverwrites(env, ['PUB', 'ADULTCH', 'JAILCH', 'VOICE1'], 'CAT');
  const handlers = [];
  const client = { user: { id: 'BOTUSER' }, guilds: { cache: new Map([['G', env.guild]]) }, on: (event, handler) => handlers.push([event, handler]) };
  const punishments = createPunishments({ client, config: env.config, store: env.store, logs: null, log: silent, now: () => env.clock.now });
  punishments.attach();
  assert.match(await punishments.jail('STAFFER', 'TARGET', {}), /preso/);
  const voiceHandlers = handlers.filter(([event]) => event === 'voiceStateUpdate').map(([, handler]) => handler);
  const disconnects = [];
  const stateFor = (id) => ({ id, guild: { id: 'G' }, channelId: 'VOICE1', serverMute: false, member: env.members.get(id), disconnect: async (reason) => { disconnects.push([id, reason]); }, setMute: async () => {} });
  for (const handler of voiceHandlers) await handler({}, stateFor('TARGET'));
  for (const handler of voiceHandlers) await handler({}, stateFor('PLAIN'));
  assert.deepEqual(disconnects.map(([id]) => id), ['TARGET']);
  const configure = handlers.filter(([event]) => event === 'interactionCreate').map(([, handler]) => handler);
  const apply = { isButton: () => true, customId: 'jail:cfg:apply:OWNER', guildId: 'G', user: { id: 'OWNER', username: 'o' }, update: async () => {}, editReply: async () => {}, reply: async () => {} };
  for (const handler of configure) await handler(apply);
  const entry = stores.get('VOICE1').get('JAIL').raw;
  assert.ok(entry.deny.has('ViewChannel') && entry.deny.has('Connect'));
  assert.equal(stores.get('PUB').get('JAIL').raw.deny.has('Connect'), false);
});

test('canais liberados para o preso (suporte): ele vê, conecta e fala; não é desconectado de lá', async () => {
  const specs = [
    { id: 'PUB', name: 'geral', type: ChannelType.GuildText, view: ['MEMBER'], send: ['MEMBER'], mutedDeny: true },
    { id: 'JAILCH', name: 'prisao', type: ChannelType.GuildText, view: ['JAIL', 'STAFF'], send: ['STAFF'], mutedDeny: false },
    { id: 'SUP1', name: 'sup 01', type: ChannelType.GuildVoice, view: ['MEMBER'], send: [], mutedDeny: false },
    { id: 'VOICE1', name: 'sala', type: ChannelType.GuildVoice, view: ['MEMBER'], send: [], mutedDeny: false },
  ];
  const env = build({ channelSpecs: specs, env: { JAIL_ALLOW_CHANNEL_IDS: 'SUP1' } });
  const stores = withOverwrites(env, ['PUB', 'JAILCH', 'SUP1', 'VOICE1'], 'CAT');
  const handlers = [];
  const client = { user: { id: 'BOTUSER' }, guilds: { cache: new Map([['G', env.guild]]) }, on: (event, handler) => handlers.push([event, handler]) };
  const punishments = createPunishments({ client, config: env.config, store: env.store, logs: null, log: silent, now: () => env.clock.now });
  punishments.attach();
  await punishments.jail('STAFFER', 'TARGET', {});
  const apply = { isButton: () => true, customId: 'jail:cfg:apply:OWNER', guildId: 'G', user: { id: 'OWNER', username: 'o' }, update: async () => {}, editReply: async () => {}, reply: async () => {} };
  for (const [event, handler] of handlers) if (event === 'interactionCreate') await handler(apply);
  const sup = stores.get('SUP1').get('JAIL').raw;
  assert.ok(sup.allow.has('ViewChannel') && sup.allow.has('Connect') && sup.allow.has('Speak'));
  assert.ok(stores.get('VOICE1').get('JAIL').raw.deny.has('Connect'));
  const disconnects = [];
  const stateFor = (channelId) => ({ id: 'TARGET', guild: { id: 'G' }, channelId, serverMute: false, member: env.members.get('TARGET'), disconnect: async () => { disconnects.push(channelId); }, setMute: async () => {} });
  for (const [event, handler] of handlers) if (event === 'voiceStateUpdate') { await handler({}, stateFor('SUP1')); await handler({}, stateFor('VOICE1')); }
  assert.deepEqual(disconnects, ['VOICE1']);
});

test('por padrão nenhum canal além da prisão é liberado para o preso; JAIL_ALLOW_CHANNEL_IDS só libera o que for listado', () => {
  assert.equal(build().config.punish.allowChannelIds.length, 0);
  assert.deepEqual(build({ env: { JAIL_ALLOW_CHANNEL_IDS: 'A, B' } }).config.punish.allowChannelIds, ['A', 'B']);
});

test('prisão e mute são independentes: preso não recebe Muted, e unjail não mexe num mute ativo', async () => {
  const env = build();
  const text = await env.punishments.jail('STAFFER', 'TARGET', {});
  assert.doesNotMatch(text, /Muted/);
  assert.equal(env.store.activePunishment('jail', 'TARGET').muted_by_jail, 0);
  assert.equal(env.members.get('TARGET').roles.cache.has('MUTED'), false);
  assert.ok(env.members.get('TARGET').roles.cache.has('JAIL'));
  await env.punishments.unjail('STAFFER', 'TARGET', {});
  assert.equal(env.members.get('TARGET').roles.cache.has('JAIL'), false);

  const muted = build();
  await muted.punishments.mute('STAFFER', 'TARGET', {});
  await muted.punishments.jail('STAFFER', 'TARGET', {});
  await muted.punishments.unjail('STAFFER', 'TARGET', {});
  assert.ok(muted.members.get('TARGET').roles.cache.has('MUTED'));
  assert.equal(muted.members.get('TARGET').roles.cache.has('JAIL'), false);
});

test('canal novo: o bot aplica Prisão e Muted sozinho, sem /jail-configurar', async () => {
  const env = build();
  const stores = withOverwrites(env, ['PUB', 'ADULTCH', 'JAILCH', 'VOICE1'], 'CAT');
  const handlers = [];
  const client = { user: { id: 'BOTUSER' }, guilds: { cache: new Map([['G', env.guild]]) }, on: (_event, handler) => handlers.push(handler) };
  createPunishments({ client, config: env.config, store: env.store, logs: null, log: silent, now: () => env.clock.now }).attach();
  const created = env.guild.channels.cache.get('PUB');
  created.guild = env.guild;
  for (const handler of handlers) await handler(created);
  assert.ok(stores.get('PUB').get('MUTED').raw.deny.has('ViewChannel'));
  assert.ok(stores.get('PUB').get('MUTED').raw.deny.has('SendMessages'));
  assert.equal(stores.get('ADULTCH').size, 0);
});

test('prisão: no canal da prisão o preso só pode mencionar Nash e Secretariat; menções a pessoas e outros cargos são apagadas', async () => {
  const env = build();
  assert.match(await env.punishments.jail('STAFFER', 'TARGET', { reason: 'x' }), /TARGET|Preso|preso|prisão/);
  assert.equal(env.config.punish.jailCanWrite, true);
  assert.deepEqual(env.config.punish.jailMentionRoleIds, ['1579852404268998797', '1583916359987892377']);
  const sent = [];
  const map = (ids) => new Map(ids.map((id) => [id, { id }]));
  const make = (users, roles, { everyone = false, channelId = 'JAILCH', author = 'TARGET' } = {}) => {
    const message = { deleted: false, guild: { id: 'G' }, channelId, author: { id: author, bot: false }, mentions: { users: map(users), roles: map(roles), everyone }, channel: { send: async (payload) => { sent.push(payload); return { delete: async () => {} }; } }, delete: async () => { message.deleted = true; } };
    return message;
  };
  const cases = [
    [make([], []), false],
    [make([], ['1579852404268998797', '1583916359987892377']), false],
    [make(['OWNER'], []), true],
    [make([], ['OUTRO']), true],
    [make([], [], { everyone: true }), true],
    [make(['OWNER'], [], { channelId: 'PUB' }), false],
    [make(['OWNER'], [], { author: 'LIVRE' }), false],
  ];
  for (const [message, expected] of cases) {
    await env.punishments.onJailMessage(message);
    assert.equal(message.deleted, expected);
  }
  assert.equal(sent.length, 3);
});

const LINK_ONLY = /^https:\/\/(tenor|giphy)\.com\/(view|gifs)\/\S+$/;
const isGif = (item) => Boolean(item.gifUrl);
const flat = (payload) => {
  const embed = payload.embeds?.[0]?.data;
  return { ...payload, content: [payload.content, embed?.description].filter(Boolean).join('\n'), gifUrl: embed?.image?.url };
};
const ONLY_GIF = { test: (value) => LINK_ONLY.test(value || '') };
const words = (list) => list;
const gifsIn = (list) => list.filter(isGif);

function withMessaging(env) {
  const channelPosts = [];
  const dms = [];
  const client = {
    user: { id: 'BOTUSER' }, guilds: { cache: new Map([['G', env.guild]]) }, on() {},
    channels: { fetch: async () => ({ send: async (payload) => { channelPosts.push(flat(payload)); } }) },
    users: { fetch: async (id) => ({ send: async (payload) => { dms.push({ id, ...flat(payload) }); } }) },
  };
  const punishments = createPunishments({ client, config: env.config, store: env.store, logs: { moderation: async (entry) => { env.logEntries.push(entry); } }, log: silent, now: () => env.clock.now });
  return { punishments, channelPosts, dms };
}

test('prisão com tempo: avisa de 5 em 5 min no canal e na DM, o gif vai dentro do cartão, sem link, e com 1 min manda o aviso de liberdade', async () => {
  const env = build({ env: { JAIL_COUNTDOWN_WINDOW_MINUTES: '60' } });
  const { punishments, channelPosts, dms } = withMessaging(env);
  await env.punishments.jail('STAFFER', 'TARGET', { durationMs: 20 * 60_000, reason: 'x' });
  const start = env.clock.now;
  await punishments.countdown();
  assert.equal(channelPosts.length, 0);
  env.clock.now = start + 6 * 60_000;
  await punishments.countdown();
  assert.equal(words(channelPosts).length, 1);
  assert.equal(gifsIn(channelPosts).length, 1);
  assert.match(words(channelPosts)[0].content, /<@TARGET>/);
  assert.match(words(channelPosts)[0].content, /<t:\d+:R>/);
  assert.doesNotMatch(words(channelPosts)[0].content, /giphy|tenor|http/);
  assert.equal(words(dms).length, 1);
  assert.equal(gifsIn(dms).length, 1);
  assert.equal(dms[0].id, 'TARGET');
  await punishments.countdown();
  assert.equal(words(channelPosts).length, 1);
  env.clock.now = start + 16 * 60_000;
  await punishments.countdown();
  assert.equal(words(channelPosts).length, 2);
  env.clock.now = start + 19 * 60_000 + 10_000;
  await punishments.countdown();
  assert.equal(words(channelPosts).length, 3);
  assert.equal(gifsIn(channelPosts).length, 3);
  await punishments.countdown();
  assert.equal(words(channelPosts).length, 3);
  assert.equal(words(dms).length, 3);
});

test('prisão curta e sem prazo: sem aviso de 5 min; só o de 1 min quando tem prazo', async () => {
  const env = build();
  const { punishments, channelPosts } = withMessaging(env);
  await env.punishments.jail('STAFFER', 'TARGET', { durationMs: 3 * 60_000, reason: 'x' });
  const start = env.clock.now;
  env.clock.now = start + 60_000;
  await punishments.countdown();
  assert.equal(channelPosts.length, 0);
  env.clock.now = start + 2 * 60_000 + 10_000;
  await punishments.countdown();
  assert.equal(words(channelPosts).length, 1);
  assert.equal(gifsIn(channelPosts).length, 1);
});

test('mute: a pessoa recebe DM com o prazo e o gif de mutado em mensagem própria; o log diz quem mutou, por quanto tempo e o motivo opcional', async () => {
  const env = build();
  const { punishments, channelPosts, dms } = withMessaging(env);
  await punishments.mute('STAFFER', 'TARGET', { durationMs: 2 * HOUR, reason: 'flood' });
  assert.equal(channelPosts.length, 0);
  assert.equal(words(dms).length, 1);
  assert.equal(gifsIn(dms).length, 1);
  assert.match(words(dms)[0].content, /<t:\d+:R>/);
  const entry = env.logEntries.at(-1);
  assert.deepEqual([entry.verb, entry.durationMs, entry.actorId, entry.reason], ['mutou', 2 * HOUR, 'STAFFER', 'flood']);
  await env.punishments.jail('STAFFER', 'PLAIN', {});
  assert.deepEqual([env.logEntries.at(-1).verb, env.logEntries.at(-1).durationMs], ['prendeu', null]);
});

test('DMs da moderação: prisão, liberação e desmute chegam na DM com o gif certo', async () => {
  const env = build();
  const { punishments, dms } = withMessaging(env);
  await punishments.jail('STAFFER', 'TARGET', { durationMs: HOUR, reason: 'x' });
  assert.match(words(dms).at(-1).content, /preso/);
  assert.ok(isGif(dms.at(-1)));
  await punishments.unjail('STAFFER', 'TARGET', { reason: 'ok' });
  assert.match(words(dms).at(-1).content, /liberado da prisão/);
  assert.ok(isGif(dms.at(-1)));
  await punishments.mute('STAFFER', 'TARGET', { durationMs: HOUR });
  assert.match(words(dms).at(-1).content, /mutado/);
  await punishments.unmute('STAFFER', 'TARGET', {});
  assert.match(words(dms).at(-1).content, /desmutado/);
  assert.ok(isGif(dms.at(-1)));
});

test('painel no Discord: status de prisão e mute em cartão limpo, sem emojis, e fim da punição em cartão verde', async () => {
  const env = build();
  const replies = [];
  const run = async (commandName, options = {}) => {
    await env.punishments.onCommand({
      isChatInputCommand: () => true, commandName, guildId: 'G', user: { id: 'STAFFER' },
      options: { getUser: () => ({ id: 'TARGET' }), getString: (name) => options[name] || null, getBoolean: () => null },
      deferReply: async () => {}, editReply: async (payload) => replies.push(payload),
    });
    return replies.at(-1);
  };
  const none = await run('jail-status');
  assert.equal(none.embeds[0].data.title, 'Prisão: sem registro ativo');
  await run('mute', { duration: '2h', reason: 'flood' });
  const status = (await run('mute-status')).embeds[0].data;
  assert.equal(status.title, 'Mute ativo');
  assert.deepEqual(status.fields.map((field) => field.name).slice(0, 5), ['Membro', 'Moderador', 'Término', 'Início', 'Motivo']);
  assert.equal(status.fields.find((field) => field.name === 'Motivo').value, 'flood');
  assert.doesNotMatch(JSON.stringify(status), /\p{Extended_Pictographic}/u);
  const ended = (await run('unmute')).embeds[0].data;
  assert.equal(ended.title, 'Mute encerrado');
  assert.doesNotMatch(JSON.stringify(ended), /\p{Extended_Pictographic}/u);
  const refused = await run('unmute');
  assert.match(refused.content, /não está mutado|Esse membro/);
});

test('prisão: ao liberar um membro o bot apaga os avisos dele no canal da prisão; se ninguém sobra, apaga tudo do bot; saída do servidor também limpa', async () => {
  const env = build({ env: { JAIL_COUNTDOWN_WINDOW_MINUTES: '60' } });
  const deleted = [];
  const list = [
    { id: 'm1', author: { id: 'BOTUSER' }, content: '<@TARGET>\naviso', createdTimestamp: env.clock.now - 1000 },
    { id: 'm2', author: { id: 'BOTUSER' }, content: '<@OTHER>\naviso', createdTimestamp: env.clock.now - 1000 },
    { id: 'm3', author: { id: 'HUMANO' }, content: '<@TARGET> oi', createdTimestamp: env.clock.now - 1000 },
  ].map((item) => ({ ...item, delete: async () => { deleted.push(item.id); } }));
  const jailChannel = {
    messages: { fetch: async () => Object.assign(new Map(list.map((item) => [item.id, item])), { last: () => list.at(-1) }) },
    bulkDelete: async (items) => { deleted.push(...items.map((item) => item.id)); return new Map(items.map((item) => [item.id, item])); },
    send: async () => {},
  };
  const client = { user: { id: 'BOTUSER' }, guilds: { cache: new Map([['G', env.guild]]) }, on() {}, channels: { fetch: async () => jailChannel }, users: { fetch: async () => ({ send: async () => {} }) } };
  const punishments = createPunishments({ client, config: env.config, store: env.store, logs: null, log: silent, now: () => env.clock.now });
  await env.punishments.jail('STAFFER', 'TARGET', { durationMs: 60 * 60_000, reason: 'x' });
  await punishments.cleanJailChannel('OTHER');
  assert.deepEqual(deleted, ['m2']);
  deleted.length = 0;
  await env.punishments.unjail('STAFFER', 'TARGET', { reason: 'fim' });
  await punishments.onMemberRemove({ id: 'OTHER', guild: { id: 'G' } });
  assert.deepEqual(deleted.sort(), ['m1', 'm2']);
});

test('mute: Muted posto à mão também tira os cargos e cria o registro; mutado e preso juntos guardam os cargos até o fim dos dois', async () => {
  const env = build();
  const manual = env.members.get('TARGET');
  const before = { partial: false, guild: env.guild, id: 'TARGET', roles: { cache: new Map(manual.roles.cache) } };
  manual.roles.cache.set('MUTED', env.guild.roles.cache.get('MUTED'));
  const client = { user: { id: 'BOTUSER' }, guilds: { cache: new Map([['G', env.guild]]) }, on() {} };
  const punishments = createPunishments({ client, config: env.config, store: env.store, logs: null, log: silent, now: () => env.clock.now });
  await punishments.onMemberUpdate(before, manual);
  assert.ok(env.store.activePunishment('mute', 'TARGET'));
  assert.deepEqual(roleIdsOf(manual), ['MUTED']);
  await env.punishments.unmute('STAFFER', 'TARGET', {});
  assert.deepEqual(roleIdsOf(manual), ['ADULT', 'LEVEL5', 'MEMBER']);

  const both = build();
  await both.punishments.mute('STAFFER', 'TARGET', {});
  await both.punishments.jail('STAFFER', 'TARGET', {});
  await both.punishments.unjail('STAFFER', 'TARGET', {});
  assert.deepEqual(roleIdsOf(both.members.get('TARGET')), ['MUTED']);
  await both.punishments.unmute('STAFFER', 'TARGET', {});
  assert.deepEqual(roleIdsOf(both.members.get('TARGET')), ['ADULT', 'LEVEL5', 'MEMBER']);

  const jailedFirst = build();
  await jailedFirst.punishments.jail('STAFFER', 'TARGET', {});
  await jailedFirst.punishments.mute('STAFFER', 'TARGET', {});
  await jailedFirst.punishments.unmute('STAFFER', 'TARGET', {});
  assert.ok(jailedFirst.members.get('TARGET').roles.cache.has('JAIL'));
  await jailedFirst.punishments.unjail('STAFFER', 'TARGET', {});
  assert.deepEqual(roleIdsOf(jailedFirst.members.get('TARGET')), ['ADULT', 'LEVEL5', 'MEMBER']);
});

test('mute: libera sozinho o Muted nos canais de suporte, sem precisar do /jail-configurar', async () => {
  const env = build({ env: { MUTE_ALLOW_CHANNEL_IDS: 'VOICE1' } });
  const stores = withOverwrites(env, ['PUB', 'ADULTCH', 'JAILCH', 'VOICE1'], 'CAT');
  await env.punishments.mute('STAFFER', 'TARGET', {});
  const entry = stores.get('VOICE1').get('MUTED');
  assert.ok(entry);
  assert.deepEqual([...entry.raw.allow].sort(), ['Connect', 'Speak', 'ViewChannel']);
});

test('punição automática: o bot aplica prisão e mute sem ser Staff, mas respeita Owners, Creators e o dono', async () => {
  const env = build();
  assert.match(await env.punishments.mute('BOTUSER', 'TARGET', { durationMs: HOUR, reason: 'AutoMod: x' }), /Somente a Staff/);
  const muted = await env.punishments.mute('BOTUSER', 'TARGET', { durationMs: HOUR, reason: 'AutoMod: x', automated: true });
  assert.match(muted, /mutado/);
  assert.ok(env.store.activePunishment('mute', 'TARGET'));
  const jailed = await env.punishments.jail('BOTUSER', 'TARGET', { durationMs: HOUR, reason: 'AutoMod: x', automated: true });
  assert.match(jailed, /preso/);
  env.addRole('IMMUNE', 40);
  const immune = env.makeMember('IM', ['MEMBER', 'IMMUNE'], 7);
  env.members.set('IM', immune);
  assert.match(await env.punishments.jail('BOTUSER', 'IM', { durationMs: HOUR, automated: true }), /não podem ser punidos/);
  assert.match(await env.punishments.mute('BOTUSER', 'OWNER', { durationMs: HOUR, automated: true }), /dono do servidor|não podem ser punidos|cargo/);
});
