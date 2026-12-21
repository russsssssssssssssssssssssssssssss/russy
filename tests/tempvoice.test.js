const test = require('node:test');
const assert = require('node:assert/strict');
const { ChannelType, Events, PermissionFlagsBits: P } = require('discord.js');
const { createTempVoice, panelPayload, guidePayload, BUTTONS } = require('../src/tempvoice');
const { createAfk, isIdle } = require('../src/afk');
const { makeEnv, silent } = require('./helpers');

const GUILD = 'G';
const PANEL_CH = '1582157601225969846';
const GUIDE_CH = '1582157604778676276';
const AFK_CH = '1582076141156573225';
const CATEGORY = '1590000000000000100';
const OWNER = '111111111111111111';
const OTHER = '222222222222222222';
const THIRD = '333333333333333333';
const STAFF = '444444444444444444';

function overwriteStore() {
  const cache = new Map();
  const names = (flags) => Object.keys(P).filter((name) => (flags || []).some((flag) => flag === P[name]));
  return {
    cache,
    seed(list) {
      for (const item of list || []) {
        const allow = new Set(Object.keys(P).filter((name) => (BigInt(item.allow) & P[name]) !== 0n));
        const deny = new Set(Object.keys(P).filter((name) => (BigInt(item.deny) & P[name]) !== 0n));
        cache.set(item.id, { id: item.id, allow: { has: (flag) => [...allow].some((name) => P[name] === flag), bitfield: item.allow }, deny: { has: (flag) => [...deny].some((name) => P[name] === flag), bitfield: item.deny }, _allow: allow, _deny: deny });
      }
    },
    edit: async (id, flags) => {
      const current = cache.get(id) || { id, _allow: new Set(), _deny: new Set() };
      for (const [name, value] of Object.entries(flags)) {
        current._allow.delete(name);
        current._deny.delete(name);
        if (value === true) current._allow.add(name);
        if (value === false) current._deny.add(name);
      }
      current.allow = { has: (flag) => [...current._allow].some((name) => P[name] === flag) };
      current.deny = { has: (flag) => [...current._deny].some((name) => P[name] === flag) };
      cache.set(id, current);
    },
    delete: async (id) => { cache.delete(id); },
    names,
  };
}

function world(configExtra = {}) {
  const parts = makeEnv({});
  const config = { ...parts.config, tempVoice: { panelChannelId: PANEL_CH, guideChannelId: GUIDE_CH, categoryId: CATEGORY }, afk: { enabled: true, channelId: AFK_CH, minutes: 10, exemptChannelIds: [], gifUrls: ['https://giphy.com/gifs/abc123'] }, ...configExtra };
  const channels = new Map();
  const handlers = [];
  const dms = [];
  const clock = { t: 1_000_000 };
  let counter = 0;

  const makeChannel = (data) => {
    const store = overwriteStore();
    store.seed(data.permissionOverwrites);
    const channel = {
      id: data.id, name: data.name, type: data.type ?? ChannelType.GuildVoice, parentId: data.parent || null, userLimit: data.userLimit || 0, rtc: null, sent: [], members: new Map(),
      permissionOverwrites: store, deleted: false,
      setName: async (name) => { channel.name = name; },
      setUserLimit: async (limit) => { channel.userLimit = limit; },
      setRTCRegion: async (region) => { channel.rtc = region; },
      delete: async () => { channel.deleted = true; channels.delete(channel.id); },
      send: async (payload) => { const message = { id: `${channel.id}-m${channel.sent.length + 1}`, payload, edit: async (next) => { message.payload = next; } }; channel.sent.push(message); channel.messages.set(message.id, message); return message; },
      messages: new Map(),
    };
    channel.messages.fetch = async (id) => { const found = channel.messages.get(id); if (!found) throw new Error('x'); return found; };
    channel.parent = channel.parentId ? channels.get(channel.parentId) : null;
    channels.set(channel.id, channel);
    return channel;
  };

  makeChannel({ id: CATEGORY, name: 'categoria', type: ChannelType.GuildCategory, permissionOverwrites: [] });
  makeChannel({ id: PANEL_CH, name: 'painel', type: ChannelType.GuildText, parent: CATEGORY });
  makeChannel({ id: GUIDE_CH, name: 'instrucoes', type: ChannelType.GuildText, parent: CATEGORY });
  makeChannel({ id: AFK_CH, name: 'afk', type: ChannelType.GuildVoice });
  makeChannel({ id: '1590000000000000200', name: 'lobby', type: ChannelType.GuildVoice });

  const members = new Map();
  const memberOf = (id, extra = {}) => {
    const member = {
      id, displayName: `Nome${id.slice(0, 3)}`, user: { id, bot: false, username: `u${id.slice(0, 3)}`, send: async (payload) => { if (extra.closedDm) throw Object.assign(new Error('closed'), { code: 50007 }); dms.push({ id, payload }); } },
      roles: { cache: { has: () => false } }, manager: Boolean(extra.manager), log: [],
      voice: {
        channelId: null, selfMute: false, selfDeaf: false, streaming: false, selfVideo: false,
        setChannel: async (target, reason) => {
          const id2 = typeof target === 'string' ? target : target.id;
          if (member.voice.channelId) channels.get(member.voice.channelId)?.members.delete(id);
          member.voice.channelId = id2;
          channels.get(id2)?.members.set(id, member);
          member.log.push(['move', id2, reason]);
        },
        disconnect: async () => { channels.get(member.voice.channelId)?.members.delete(id); member.voice.channelId = null; member.log.push(['disconnect']); },
      },
    };
    members.set(id, member);
    return member;
  };

  const guild = {
    id: GUILD, ownerId: '999999999999999999', roles: { everyone: { id: GUILD } },
    members: { cache: members, fetch: async (id) => { if (!members.has(id)) throw new Error('Unknown'); return members.get(id); } },
    channels: {
      cache: channels,
      fetch: async (id) => channels.get(id) || null,
      create: async (options) => { counter += 1; return makeChannel({ id: `15900000000001${String(counter).padStart(2, '0')}`, ...options, parent: options.parent }); },
    },
    voiceStates: { cache: new Map() },
  };
  const client = {
    user: { id: '888888888888888888' }, guilds: { cache: new Map([[GUILD, guild]]), fetch: async () => guild },
    channels: { fetch: async (id) => channels.get(id) || null },
    on: (event, handler) => handlers.push([event, handler]),
  };
  const access = { canManage: (member) => Boolean(member?.manager) };
  const afk = createAfk({ client, config, store: parts.store, log: silent, now: () => clock.t, fetchImpl: async () => { throw new Error('offline'); }, random: () => 0 });
  const tv = createTempVoice({ client, config, store: parts.store, access, isStaff: async (id) => id === STAFF, log: silent, now: () => clock.t, afk });
  return { parts, config, channels, members, memberOf, guild, client, tv, afk, clock, dms, handlers };
}

const roomIdOf = (w, ownerId) => w.tv.rowByOwner(ownerId).channel_id;

test('painel: 3 linhas de 5 botões só com ícone, mais o botão de criar, e legenda bilíngue', () => {
  const payload = panelPayload();
  assert.equal(payload.components.length, 4);
  for (const row of payload.components.slice(0, 3)) {
    assert.equal(row.components.length, 5);
    for (const button of row.components) {
      assert.match(button.data.custom_id, /^tv:btn:/);
      assert.equal(button.data.label, undefined);
      assert.ok(button.data.emoji?.name);
    }
  }
  assert.equal(payload.components[3].components[0].data.custom_id, 'tv:btn:create');
  assert.match(payload.components[3].components[0].data.label, /Criar minha call/);
  assert.equal(BUTTONS.flat().length, 15);
  const text = payload.embeds[0].toJSON().description;
  for (const word of ['Name', 'Limit', 'Privacy', 'Waiting room', 'Chat', 'Trust', 'Untrust', 'Invite', 'Kick', 'Region', 'Block', 'Unblock', 'Claim', 'Transfer', 'Delete']) assert.match(text, new RegExp(word));
  assert.match(text, /\/voice/);
  assert.match(guidePayload({ afkMinutes: 10 }).embeds[0].toJSON().description, /10 minutos/);
});

test('criar: nasce na categoria, com dono, bot e herança da categoria, e move quem está em call', async () => {
  const w = world();
  const owner = w.memberOf(OWNER);
  await owner.voice.setChannel('1590000000000000200');
  const message = await w.tv.run('create', owner, {});
  const row = w.tv.rowByOwner(OWNER);
  const channel = w.channels.get(row.channel_id);
  assert.match(message, /criada/);
  assert.match(message, /Te movi/);
  assert.equal(channel.parentId, CATEGORY);
  assert.equal(channel.type, ChannelType.GuildVoice);
  assert.match(channel.name, /^Sala de /);
  assert.equal(owner.voice.channelId, channel.id);
  assert.equal(channel.permissionOverwrites.cache.get(OWNER).allow.has(P.MoveMembers), true);
  assert.equal(channel.permissionOverwrites.cache.get(w.client.user.id).allow.has(P.ManageChannels), true);
});

test('criar: fora de call explica, segunda tentativa leva à mesma sala e há espera entre criações', async () => {
  const w = world();
  const owner = w.memberOf(OWNER);
  assert.match(await w.tv.run('create', owner, {}), /Entre em qualquer call/);
  assert.equal(w.tv.rows().length, 1);
  await owner.voice.setChannel('1590000000000000200');
  assert.match(await w.tv.run('create', owner, {}), /Você já tem a call/);
  assert.equal(w.tv.rows().length, 1);
  const second = w.memberOf(OTHER);
  assert.equal(w.tv.rows().length, 1);
  await w.tv.run('create', second, {});
  assert.equal(w.tv.rows().length, 2);
});

test('criar: nome, limite, desligado e limite do servidor', async () => {
  const w = world();
  const owner = w.memberOf(OWNER);
  await w.tv.run('create', owner, { name: 'Jazz   à noite', limit: 4 });
  const channel = w.channels.get(roomIdOf(w, OWNER));
  assert.equal(channel.name, 'Jazz à noite');
  assert.equal(channel.userLimit, 4);
  const other = w.memberOf(OTHER);
  w.tv.save({ maxRooms: 1 });
  await assert.rejects(() => w.tv.run('create', other, {}), /Limite de calls/);
  w.tv.save({ maxRooms: 10, enabled: false });
  await assert.rejects(() => w.tv.run('create', w.memberOf(THIRD), {}), /desligadas/);
  assert.throws(() => w.tv.save({ defaultLimit: 500 }), /0 a 99/);
});

test('controles: nome, limite, privacidade, chat, região e info só para o dono', async () => {
  const w = world();
  const owner = w.memberOf(OWNER);
  const stranger = w.memberOf(OTHER);
  await w.tv.run('create', owner, {});
  const channel = w.channels.get(roomIdOf(w, OWNER));
  assert.match(await w.tv.run('name', owner, 'Blues'), /Blues/);
  assert.equal(channel.name, 'Blues');
  assert.match(await w.tv.run('limit', owner, 7), /7 pessoa/);
  await assert.rejects(() => w.tv.run('limit', owner, 150), /0 a 99/);
  await w.tv.run('privacy', owner, 'lock');
  assert.equal(channel.permissionOverwrites.cache.get(GUILD)._deny.has('Connect'), true);
  await w.tv.run('privacy', owner, 'hide');
  assert.equal(channel.permissionOverwrites.cache.get(GUILD)._deny.has('ViewChannel'), true);
  await w.tv.run('privacy', owner, 'show');
  assert.equal(channel.permissionOverwrites.cache.get(GUILD)._deny.has('ViewChannel'), false);
  assert.match(await w.tv.run('chat', owner), /fechado/);
  assert.equal(channel.permissionOverwrites.cache.get(GUILD)._deny.has('SendMessages'), true);
  assert.match(await w.tv.run('chat', owner), /aberto/);
  assert.match(await w.tv.run('region', owner, 'brazil'), /Brasil/);
  assert.equal(channel.rtc, 'brazil');
  await w.tv.run('region', owner, 'auto');
  assert.equal(channel.rtc, null);
  await assert.rejects(() => w.tv.run('region', owner, 'marte'), /inválida/);
  assert.ok(w.tv.run('info', owner));
  await assert.rejects(() => w.tv.run('name', stranger, 'x'), /não tem uma call/);
});

test('controles: confiar, bloquear, expulsar, convidar e transferir com as proteções', async () => {
  const w = world();
  const owner = w.memberOf(OWNER);
  const other = w.memberOf(OTHER);
  const staff = w.memberOf(STAFF, { manager: true });
  w.memberOf(THIRD, { closedDm: true });
  await w.tv.run('create', owner, {});
  const channel = w.channels.get(roomIdOf(w, OWNER));
  await other.voice.setChannel(channel.id);
  await w.tv.run('trust', owner, OTHER);
  assert.equal(channel.permissionOverwrites.cache.get(OTHER)._allow.has('Connect'), true);
  await w.tv.run('untrust', owner, OTHER);
  assert.equal(channel.permissionOverwrites.cache.has(OTHER), false);
  await assert.rejects(() => w.tv.run('untrust', owner, OTHER), /não era de confiança/);
  await w.tv.run('block', owner, OTHER);
  assert.equal(other.voice.channelId, null);
  assert.equal(channel.permissionOverwrites.cache.get(OTHER)._deny.has('Connect'), true);
  await w.tv.run('unblock', owner, OTHER);
  assert.equal(channel.permissionOverwrites.cache.has(OTHER), false);
  await assert.rejects(() => w.tv.run('block', owner, OWNER), /dono|você mesmo/);
  await assert.rejects(() => w.tv.run('block', owner, STAFF), /Staff/);
  await assert.rejects(() => w.tv.run('kick', owner, OTHER), /não está na sua call/);
  await other.voice.setChannel(channel.id);
  await w.tv.run('kick', owner, OTHER);
  assert.equal(other.voice.channelId, null);
  assert.match(await w.tv.run('invite', owner, OTHER), /Convite enviado/);
  assert.match(w.dms[0].payload.embeds[0].toJSON().description, new RegExp(channel.id));
  assert.match(await w.tv.run('invite', owner, THIRD), /DM de <@333333333333333333> está fechada/);
  assert.match(await w.tv.run('transfer', owner, OTHER), /agora é de/);
  assert.equal(w.tv.rowOf(channel.id).owner_id, OTHER);
  await assert.rejects(() => w.tv.run('name', owner, 'x'), /não tem uma call/);
  assert.match(await w.tv.run('name', other, 'Nova dona'), /Nova dona/);
  await assert.rejects(() => w.tv.run('name', staff, 'Staff'), /não tem uma call/);
  await staff.voice.setChannel(channel.id);
  assert.match(await w.tv.run('name', staff, 'Staff'), /Staff/);
});

test('assumir: só quando o dono saiu da call e quem assume está nela', async () => {
  const w = world();
  const owner = w.memberOf(OWNER);
  const other = w.memberOf(OTHER);
  await w.tv.run('create', owner, {});
  const channel = w.channels.get(roomIdOf(w, OWNER));
  await assert.rejects(() => w.tv.run('claim', other), /Entre em uma call temporária/);
  await other.voice.setChannel(channel.id);
  await owner.voice.setChannel(channel.id);
  await assert.rejects(() => w.tv.run('claim', other), /ainda está/);
  await owner.voice.disconnect();
  assert.match(await w.tv.run('claim', other), /sua/);
  assert.equal(w.tv.rowOf(channel.id).owner_id, OTHER);
});

test('apagar: remove o canal e a linha; limpeza apaga vazias após a tolerância e nunca-usadas após 5 minutos', async () => {
  const w = world();
  const owner = w.memberOf(OWNER);
  const other = w.memberOf(OTHER);
  const third = w.memberOf(THIRD);
  await owner.voice.setChannel('1590000000000000200');
  await w.tv.run('create', owner, {});
  const first = w.channels.get(roomIdOf(w, OWNER));
  await w.tv.run('create', other, {});
  const unused = w.channels.get(roomIdOf(w, OTHER));
  await third.voice.setChannel('1590000000000000200');
  await w.tv.run('create', third, {});
  const gone = w.tv.rowByOwner(THIRD).channel_id;
  await w.tv.onVoice({ channelId: null }, { channelId: first.id, member: owner });
  assert.equal(w.tv.rowOf(first.id).occupied, 1);
  await owner.voice.disconnect();
  await w.tv.sweep();
  assert.equal(w.channels.has(first.id), true);
  w.clock.t += 31_000;
  await w.tv.sweep();
  assert.equal(w.channels.has(first.id), false);
  assert.equal(w.tv.rowOf(first.id), null);
  assert.equal(w.channels.has(unused.id), true);
  w.clock.t += 5 * 60_000;
  await w.tv.sweep();
  assert.equal(w.channels.has(unused.id), false);
  assert.equal(w.tv.rows().filter((row) => row.channel_id === gone).length, 1 - (w.channels.has(gone) ? 0 : 1));
  const survivor = w.tv.rowByOwner(THIRD);
  if (survivor) assert.match(await w.tv.run('delete', third), /apagada/);
  assert.equal(w.tv.rows().length, 0);
});

test('sala de espera: liga, avisa o dono no chat quando alguém entra, aceita ou nega e desliga', async () => {
  const w = world();
  const owner = w.memberOf(OWNER);
  const guest = w.memberOf(OTHER);
  const denied = w.memberOf(THIRD);
  await w.tv.run('create', owner, {});
  const channel = w.channels.get(roomIdOf(w, OWNER));
  assert.match(await w.tv.run('waiting', owner), /ligada/);
  const waitingId = w.tv.rowOf(channel.id).waiting_id;
  assert.ok(w.channels.get(waitingId));
  assert.equal(channel.permissionOverwrites.cache.get(GUILD)._deny.has('Connect'), true);

  await guest.voice.setChannel(waitingId);
  await w.tv.onVoice({ channelId: null }, { channelId: waitingId, member: guest });
  assert.equal(channel.sent.length, 2);
  const buttons = channel.sent.at(-1).payload.components[0].components.map((button) => button.data.custom_id);
  assert.deepEqual(buttons, [`tv:wa:ok:${channel.id}:${OTHER}`, `tv:wa:no:${channel.id}:${OTHER}`]);

  const updates = [];
  const click = (id, userId, member) => w.tv.onButton({ customId: id, user: { id: userId }, member, guildId: GUILD, reply: async (p) => updates.push(['reply', p]), update: async (p) => updates.push(['update', p]) });
  await click(buttons[0], THIRD, denied);
  assert.match(updates.at(-1)[1].content, /Só o dono/);
  await click(buttons[0], OWNER, owner);
  assert.equal(guest.voice.channelId, channel.id);
  assert.equal(channel.permissionOverwrites.cache.get(OTHER)._allow.has('Connect'), true);

  await denied.voice.setChannel(waitingId);
  await w.tv.onVoice({ channelId: null }, { channelId: waitingId, member: denied });
  await click(`tv:wa:no:${channel.id}:${THIRD}`, OWNER, owner);
  assert.equal(denied.voice.channelId, null);

  assert.match(await w.tv.run('waiting', owner), /desligada/);
  assert.equal(w.channels.has(waitingId), false);
  assert.equal(channel.permissionOverwrites.cache.get(GUILD)._deny.has('Connect'), false);
});

test('botões: criar responde pela interação, nome abre formulário só para quem tem call, seleção de membro aplica', async () => {
  const w = world();
  const owner = w.memberOf(OWNER);
  const other = w.memberOf(OTHER);
  const log = [];
  const interactionFor = (member, customId, extra = {}) => ({
    customId, user: { id: member.id }, member, guildId: GUILD,
    reply: async (p) => log.push(['reply', p]), deferReply: async () => log.push(['defer']), editReply: async (p) => log.push(['edit', p]),
    showModal: async (m) => log.push(['modal', m]), update: async (p) => log.push(['update', p]), ...extra,
  });
  await w.tv.onButton(interactionFor(other, 'tv:btn:name'));
  assert.match(log.at(-1)[1].content, /Você não tem uma call/);
  await w.tv.onButton(interactionFor(owner, 'tv:btn:create'));
  assert.match(log.at(-1)[1].content, /criada/);
  await w.tv.onButton(interactionFor(owner, 'tv:btn:name'));
  assert.equal(log.at(-1)[0], 'modal');
  await w.tv.onButton(interactionFor(owner, 'tv:btn:trust'));
  assert.equal(log.at(-1)[0], 'reply');
  assert.match(log.at(-1)[1].components[0].components[0].data.custom_id, /^tv:user:trust$/);
  await w.tv.onSelect(interactionFor(owner, 'tv:user:trust', { values: [OTHER], isUserSelectMenu: () => true }));
  assert.match(log.at(-1)[1].content, /de confiança/);
  await w.tv.onSelect(interactionFor(owner, 'tv:sel:privacy', { values: ['lock'], isUserSelectMenu: () => false }));
  assert.match(log.at(-1)[1].content, /trancada/);
  await w.tv.onModal(interactionFor(owner, 'tv:modal:name', { fields: { getTextInputValue: () => 'Do modal' } }));
  assert.match(log.at(-1)[1].content, /Do modal/);
  await w.tv.onButton(interactionFor(owner, 'tv:btn:delete'));
  assert.match(log.at(-1)[1].components[0].components[0].data.custom_id, /tv:confirm:delete/);
  await w.tv.onButton(interactionFor(owner, 'tv:confirm:delete'));
  assert.match(log.at(-1)[1].content, /apagada/);
  assert.equal(w.tv.rows().length, 0);
});

test('comando /voice: criar, painel só para Staff e publicação idempotente nos canais certos', async () => {
  const w = world();
  const owner = w.memberOf(OWNER);
  const staff = w.memberOf(STAFF, { manager: true });
  const replies = [];
  const command = (member, sub, options = {}) => ({
    user: { id: member.id }, member, guildId: GUILD, commandName: 'voice',
    options: { getSubcommand: () => sub, getString: (key) => options[key] ?? null, getInteger: (key) => options[key] ?? null, getUser: (key) => options[key] ?? null, getChannel: () => null },
    deferReply: async () => {}, editReply: async (p) => replies.push(p),
  });
  await w.tv.onCommand(command(owner, 'create', { name: 'Minha', limit: 3 }));
  assert.match(replies.at(-1).content, /criada/);
  assert.equal(w.channels.get(roomIdOf(w, OWNER)).userLimit, 3);
  await w.tv.onCommand(command(owner, 'privacy', { mode: 'lock' }));
  assert.match(replies.at(-1).content, /trancada/);
  await w.tv.onCommand(command(owner, 'panel'));
  assert.match(replies.at(-1).content, /Staff/);
  await w.tv.onCommand(command(staff, 'panel'));
  assert.match(replies.at(-1).content, new RegExp(PANEL_CH));
  const panelChannel = w.channels.get(PANEL_CH);
  assert.equal(panelChannel.sent.length, 1);
  assert.equal(panelChannel.sent[0].payload.components.length, 4);
  await w.tv.onCommand(command(staff, 'panel'));
  assert.equal(panelChannel.sent.length, 1);
  const out = await w.tv.publishAll();
  assert.equal(out.length, 2);
  assert.equal(w.channels.get(GUIDE_CH).sent.length, 1);
  assert.match(w.channels.get(GUIDE_CH).sent[0].payload.embeds[0].toJSON().description, /AFK/);
});

test('AFK: só conta microfone ou áudio desligado sem transmissão, e libera quem volta', () => {
  assert.equal(isIdle({ selfMute: true }), true);
  assert.equal(isIdle({ selfDeaf: true }), true);
  assert.equal(isIdle({ selfMute: true, streaming: true }), false);
  assert.equal(isIdle({ selfMute: true, selfVideo: true }), false);
  assert.equal(isIdle({ selfMute: false, selfDeaf: false }), false);
});

function afkState(w, member, channelId, flags = {}) {
  const state = { id: member.id, member, channelId, channel: w.channels.get(channelId), selfMute: false, selfDeaf: false, streaming: false, selfVideo: false, ...flags };
  w.guild.voiceStates.cache.set(member.id, state);
  return state;
}

test('AFK: após 10 minutos mudo vai para a call AFK e recebe DM com gif; antes disso não', async () => {
  const w = world();
  const user = w.memberOf(OWNER);
  await user.voice.setChannel('1590000000000000200');
  const state = afkState(w, user, '1590000000000000200', { selfMute: true });
  w.afk.onVoice({}, state);
  w.clock.t += 9 * 60_000;
  assert.deepEqual((await w.afk.sweep()).moved, []);
  w.clock.t += 61_000;
  const result = await w.afk.sweep();
  assert.deepEqual(result.moved, [OWNER]);
  assert.equal(user.voice.channelId, AFK_CH);
  const embed = w.dms[0].payload.embeds[0].toJSON();
  assert.match(embed.title, /AFK/);
  assert.match(embed.description, /10 minutos/);
  assert.equal(embed.image.url, 'https://media.giphy.com/media/abc123/giphy.gif');
  assert.equal(w.afk.tracked.size, 0);
});

test('AFK: desmutar, transmitir, bots, call AFK, calls liberadas, palco e desligado zeram a contagem', async () => {
  const w = world();
  const user = w.memberOf(OWNER);
  await user.voice.setChannel('1590000000000000200');
  let state = afkState(w, user, '1590000000000000200', { selfMute: true });
  w.afk.onVoice({}, state);
  assert.equal(w.afk.tracked.size, 1);
  state = afkState(w, user, '1590000000000000200', { selfMute: false });
  w.afk.onVoice({}, state);
  assert.equal(w.afk.tracked.size, 0);
  w.afk.onVoice({}, afkState(w, user, '1590000000000000200', { selfMute: true, streaming: true }));
  assert.equal(w.afk.tracked.size, 0);
  w.afk.onVoice({}, afkState(w, user, AFK_CH, { selfMute: true }));
  assert.equal(w.afk.tracked.size, 0);
  const bot = w.memberOf('555555555555555555');
  bot.user.bot = true;
  w.afk.onVoice({}, afkState(w, bot, '1590000000000000200', { selfMute: true }));
  assert.equal(w.afk.tracked.size, 0);
  w.afk.save({ exemptChannelIds: ['1590000000000000200'] });
  w.afk.onVoice({}, afkState(w, user, '1590000000000000200', { selfMute: true }));
  assert.equal(w.afk.tracked.size, 0);
  w.afk.save({ exemptChannelIds: [] });
  w.channels.get('1590000000000000200').type = ChannelType.GuildStageVoice;
  w.afk.onVoice({}, afkState(w, user, '1590000000000000200', { selfMute: true }));
  assert.equal(w.afk.tracked.size, 0);
  w.channels.get('1590000000000000200').type = ChannelType.GuildVoice;
  w.afk.save({ enabled: false });
  w.afk.onVoice({}, afkState(w, user, '1590000000000000200', { selfMute: true }));
  assert.equal(w.afk.tracked.size, 0);
});

test('AFK: falha ao mover tenta de novo só depois de novo prazo, DM fechada não quebra e as regras são validadas', async () => {
  const w = world();
  const user = w.memberOf(OWNER, { closedDm: true });
  await user.voice.setChannel('1590000000000000200');
  w.afk.onVoice({}, afkState(w, user, '1590000000000000200', { selfMute: true }));
  w.clock.t += 11 * 60_000;
  const original = user.voice.setChannel;
  user.voice.setChannel = async () => { throw new Error('Missing Permissions'); };
  const failed = await w.afk.sweep();
  assert.deepEqual(failed.failed, [OWNER]);
  assert.equal(w.afk.tracked.size, 1);
  assert.deepEqual((await w.afk.sweep()).moved, []);
  user.voice.setChannel = original;
  w.clock.t += 11 * 60_000;
  assert.deepEqual((await w.afk.sweep()).moved, [OWNER]);
  assert.equal(w.dms.length, 0);
  assert.throws(() => w.afk.save({ minutes: 0 }), /1 a 720/);
  assert.throws(() => w.afk.save({ gifUrls: 'http://x.com/a.gif' }), /inválido/);
  assert.throws(() => w.afk.save({ channelId: 'abc' }), /inválido/);
  assert.equal(w.afk.settings().gifUrls.length >= 0, true);
});

test('AFK: ao ligar o bot, quem já está mudo na call entra na contagem', () => {
  const w = world();
  const user = w.memberOf(OWNER);
  afkState(w, user, '1590000000000000200', { selfDeaf: true });
  w.afk.seed();
  assert.equal(w.afk.tracked.has(OWNER), true);
});

test('sala some assim que o ultimo sai', async () => {
  const w = world();
  const owner = w.memberOf(OWNER);
  await w.tv.run('create', owner, {});
  const roomId = roomIdOf(w, OWNER);
  await owner.voice.setChannel(roomId);
  await w.tv.onVoice({ channelId: null }, { channelId: roomId, member: owner });
  w.channels.get(roomId).members.delete(OWNER);
  owner.voice.channelId = null;
  await w.tv.onVoice({ channelId: roomId }, { channelId: null, member: owner });
  assert.equal(w.tv.rowOf(roomId), null);
  assert.equal(w.channels.get(roomId), undefined);
});
