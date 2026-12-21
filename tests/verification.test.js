const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createVerification } = require('../src/verification');
const { makeEnv, silent } = require('./helpers');

const ADULT = '1581528118122782790';
const MINOR = '1581528823143338094';
const MEMBER = '1576437682911977633';
const PENDING = '1581861422827053227';
const LOBBY = '1581526962323857559';
const FISCAL = '1581529122792800428';
const INTERVIEW = '1581681711841017967';
const APPROVED = '1581543957891121312';

function build(overrides = {}) {
  const env = makeEnv({ env: overrides });
  let clock = 1_000_000;
  const client = new EventEmitter();
  client.user = { id: 'BOT' };
  const members = new Map();
  const channels = new Map();
  const created = [];
  const deletedChannels = [];
  const voiceStates = new Map();

  function addMember(id, roles = [], opts = {}) {
    const set = new Set(roles);
    const dms = [];
    const member = {
      id,
      displayName: `Nome${id}`,
      set,
      dms,
      user: { id, bot: false, send: async (payload) => { if (opts.dmClosed) throw Object.assign(new Error('closed'), { code: 50007 }); dms.push(payload); } },
      roles: {
        cache: { has: (role) => set.has(role) },
        add: async (list) => { for (const role of [].concat(list)) set.add(role); },
        remove: async (list) => { for (const role of [].concat(list)) set.delete(role); },
      },
      voice: { channelId: null, serverMute: false, setMute: async (value) => { member.voice.serverMute = value; }, setChannel: async (channel) => { member.voice.channelId = channel.id; if (voiceStates.has(id)) voiceStates.get(id).channelId = channel.id; } },
      get guild() { return guild; },
    };
    members.set(id, member);
    return member;
  }

  const guild = {
    id: 'G',
    roles: { everyone: { id: 'EVERYONE' }, cache: new Map([[FISCAL, {}], ['MOD', {}]]) },
    members: { cache: members, fetch: async (id) => members.get(id) || null },
    voiceStates: { cache: voiceStates },
    channels: {
      create: async (options) => {
        const channel = { id: `T${created.length + 1}`, name: options.name, parentId: options.parent, members: { size: 0 }, delete: async () => { deletedChannels.push(channel.id); channels.delete(channel.id); }, options };
        created.push(channel);
        channels.set(channel.id, channel);
        return channel;
      },
    },
  };
  guild.members.cache = members;
  client.guilds = { cache: new Map([['G', guild]]), fetch: async () => guild };
  for (const id of [LOBBY, INTERVIEW, APPROVED]) channels.set(id, { id, parentId: 'CAT', members: { size: 0 } });
  client.channels = { fetch: async (id) => channels.get(id) || null };

  const panels = {
    byMode: (mode) => ({ 'verify-adult': { channelId: 'ADULTCH' }, 'verify-minor': { channelId: 'MINORCH' } })[mode],
    byMessage: (id) => ({ MADULT: { mode: 'verify-adult' }, MMINOR: { mode: 'verify-minor' } })[id] || null,
  };
  const verification = createVerification({ client, config: env.config, store: env.store, panels, isStaff: async () => false, log: silent, now: () => clock, fetchImpl: async () => ({ ok: false }) });
  const state = (id, channelId) => {
    const member = members.get(id);
    member.voice.channelId = channelId;
    voiceStates.set(id, { member, channelId });
    return { member, channelId, guild };
  };
  return { ...env, verification, addMember, guild, created, deletedChannels, channels, state, voiceStates, tick: (ms) => { clock += ms; }, reaction: (messageId, emoji, userId) => ({ partial: false, emoji: { name: emoji }, message: { id: messageId, partial: false, guild }, users: { remove: async () => { reaction.removed.push(userId); } } }), clientEvents: client };
}

const reaction = { removed: [] };

test('verificação: ✅ no painel +18 dá +18 e Membro; menor de idade não consegue', async () => {
  const env = build();
  const adult = env.addMember('U1');
  await env.verification.onVerifyReaction(env.reaction('MADULT', '✅', 'U1'), { id: 'U1', bot: false }, true);
  assert.ok(adult.set.has(ADULT) && adult.set.has(MEMBER));
  assert.ok(adult.set.has('1576347443606462464'));
  const minor = env.addMember('U2', [MINOR]);
  reaction.removed.length = 0;
  await env.verification.onVerifyReaction(env.reaction('MADULT', '✅', 'U2'), { id: 'U2', bot: false }, true);
  assert.ok(!minor.set.has(ADULT));
  assert.deepEqual(reaction.removed, ['U2']);
});

test('verificação: ✅ no painel juvenil dá cargo pendente e DM; quem já é +18 é barrado', async () => {
  const env = build();
  const teen = env.addMember('U3');
  await env.verification.onVerifyReaction(env.reaction('MMINOR', '✅', 'U3'), { id: 'U3', bot: false }, true);
  assert.ok(teen.set.has(PENDING));
  assert.ok(teen.set.has('1581801283394871306'));
  assert.equal(teen.dms.length, 1);
  const adult = env.addMember('U4', [ADULT]);
  await env.verification.onVerifyReaction(env.reaction('MMINOR', '✅', 'U4'), { id: 'U4', bot: false }, true);
  assert.ok(!adult.set.has(PENDING));
});

test('verificação: sala de espera individual, fiscal e membro puxados, aprovação move e apaga a sala', async () => {
  const env = build();
  const teen = env.addMember('U3', [PENDING]);
  const fiscal = env.addMember('F1', [FISCAL]);
  const lobbyState = env.state('U3', LOBBY);
  await env.verification.onVoice({ channelId: null, guild: env.guild, member: teen }, { ...lobbyState, channel: env.channels.get(LOBBY) });
  assert.equal(env.created.length, 1);
  assert.match(env.created[0].name, / ・ aguardando$/);
  assert.equal(teen.voice.channelId, 'T1');
  assert.equal(teen.voice.serverMute, true);
  assert.equal(env.store.getMeta('verify_wait:U3'), 'T1');

  env.state('U3', 'T1');
  env.state('F1', 'OUTRA');
  await env.verification.dispatch();
  assert.equal(fiscal.voice.channelId, INTERVIEW);
  assert.equal(teen.voice.channelId, INTERVIEW);

  env.state('U3', INTERVIEW);
  teen.set.add(MINOR);
  await env.verification.onMemberUpdate({ roles: { cache: { has: () => false } }, guild: env.guild }, teen);
  assert.ok(!teen.set.has(PENDING));
  assert.equal(teen.voice.channelId, APPROVED);
  assert.equal(env.store.getMeta('verify_wait:U3'), null);
});

test('verificação: sem fiscal na call ninguém é puxado', async () => {
  const env = build();
  const teen = env.addMember('U3', [PENDING]);
  env.state('U3', 'T9');
  env.store.setMeta('verify_wait:U3', 'T9');
  await env.verification.dispatch();
  assert.equal(teen.voice.channelId, 'T9');
});

test('verificação: lembrete por DM a cada 5 minutos com limite, e aviso final quando verifica', async () => {
  const env = build();
  const member = env.addMember('U7');
  env.verification.track('U7');
  await env.verification.checkReminders();
  assert.equal(member.dms.length, 0);
  env.tick(5 * 60_000);
  await env.verification.checkReminders();
  assert.equal(member.dms.length >= 1, true);
  const first = member.dms.length;
  env.tick(2 * 60_000);
  await env.verification.checkReminders();
  assert.equal(member.dms.length, first);
  env.tick(3 * 60_000);
  await env.verification.checkReminders();
  assert.ok(member.dms.length > first);
  const before = member.dms.length;
  member.set.add(ADULT);
  await env.verification.checkReminders();
  assert.equal(member.dms.length, before + 1);
  assert.match(member.dms.at(-1).embeds[0].data.title, /VERIFICADO/);
  env.tick(10 * 60_000);
  await env.verification.checkReminders();
  assert.equal(member.dms.length, before + 1);
});

test('verificação: DM fechada para os lembretes', async () => {
  const env = build();
  env.addMember('U8', [], { dmClosed: true });
  env.verification.track('U8');
  env.tick(5 * 60_000);
  await env.verification.checkReminders();
  assert.equal(env.verification.status().tracked, 0);
});

test('verificação: /verify-setup ajusta o lobby e a imagem do painel juvenil é a nova', async () => {
  const env = build();
  const edits = [];
  env.channels.get(LOBBY).permissionOverwrites = { edit: async (id, options) => { edits.push([id, options]); } };
  env.channels.get(LOBBY).guildId = env.config.guildId;
  env.guild.roles.cache.set(PENDING, {});
  env.guild.roles.cache.set(MINOR, {});
  env.guild.roles.cache.set(ADULT, {});
  const result = await env.verification.setupLobby(env.guild);
  assert.equal(result.channelId, LOBBY);
  const byId = new Map(edits);
  assert.deepEqual(byId.get('EVERYONE'), { ViewChannel: false });
  assert.equal(byId.get(PENDING).Connect, true);
  assert.equal(byId.get(MINOR).ViewChannel, false);
  assert.equal(byId.get(ADULT).ViewChannel, false);
  assert.equal(byId.get(FISCAL).MoveMembers, true);
  const { DEFAULT_PANELS } = require('../src/panelDefaults');
  assert.equal(DEFAULT_PANELS.find((panel) => panel.key === 'verify-minor').image, 'https://i.ibb.co/7tGN6mTJ/32.png');
  assert.equal(DEFAULT_PANELS.find((panel) => panel.key === 'verify-adult').image, 'https://i.ibb.co/k68BKMgh/31.png');
});
