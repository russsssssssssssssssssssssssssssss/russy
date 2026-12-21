const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, Events, MessageFlags, ModalBuilder, PermissionFlagsBits: P,
  StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} = require('discord.js');

const EPHEMERAL = MessageFlags.Ephemeral;
const META_KEY = 'tempvoice_v1';
const MSGS_KEY = 'tempvoice_msgs_v1';
const ID = /^\d{5,25}$/;
const SWEEP_MS = 15_000;
const CREATE_COOLDOWN_MS = 15_000;
const COLOR = 0xE74C3C;
const GRACE_EMPTY_MS = 30_000;
const GRACE_NEVER_JOINED_MS = 5 * 60_000;
const DM_CLOSED = 50007;

const REGIONS = [
  ['auto', 'Automático / Automatic'], ['brazil', 'Brasil'], ['us-east', 'US East'], ['us-central', 'US Central'], ['us-west', 'US West'], ['us-south', 'US South'],
  ['rotterdam', 'Rotterdam'], ['singapore', 'Singapore'], ['japan', 'Japan'], ['hongkong', 'Hong Kong'], ['sydney', 'Sydney'], ['india', 'India'], ['south-africa', 'South Africa'],
];

const BUTTONS = [
  [['name', '✏️'], ['limit', '👥'], ['privacy', '🔒'], ['waiting', '🕒'], ['chat', '💬']],
  [['trust', '🤝'], ['untrust', '🙅'], ['invite', '📞'], ['kick', '📵'], ['region', '🌐']],
  [['block', '⛔'], ['unblock', '🔓'], ['claim', '👑'], ['transfer', '🔄'], ['delete', '🗑️']],
];

const LEGEND = [
  ['✏️', 'Nome', 'Name'], ['👥', 'Limite', 'Limit'], ['🔒', 'Privacidade', 'Privacy'], ['🕒', 'Sala de espera', 'Waiting room'], ['💬', 'Chat', 'Chat'],
  ['🤝', 'Confiar', 'Trust'], ['🙅', 'Remover confiança', 'Untrust'], ['📞', 'Convidar', 'Invite'], ['📵', 'Expulsar', 'Kick'], ['🌐', 'Região', 'Region'],
  ['⛔', 'Bloquear', 'Block'], ['🔓', 'Desbloquear', 'Unblock'], ['👑', 'Assumir', 'Claim'], ['🔄', 'Transferir', 'Transfer'], ['🗑️', 'Apagar', 'Delete'],
];

const DEFAULTS = { enabled: true, categoryId: '', nameTemplate: 'Sala de {user}', defaultLimit: 0, maxRooms: 50 };

const clip = (value, size) => (String(value ?? '').length > size ? `${String(value).slice(0, size - 1)}…` : String(value ?? ''));
const cleanName = (value) => String(value ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);

class Notice extends Error {}

function normalize(input = {}) {
  const out = { ...DEFAULTS, ...input };
  out.enabled = Boolean(out.enabled);
  out.categoryId = String(out.categoryId || '').trim();
  if (out.categoryId && !ID.test(out.categoryId)) throw new Error('ID da categoria inválido.');
  out.nameTemplate = String(out.nameTemplate || '').trim();
  if (!out.nameTemplate || out.nameTemplate.length > 90) throw new Error('O modelo do nome precisa ter de 1 a 90 caracteres (use {user} para o nome de quem criou).');
  out.defaultLimit = Math.floor(Number(out.defaultLimit));
  if (!(out.defaultLimit >= 0 && out.defaultLimit <= 99)) throw new Error('Limite padrão: de 0 a 99 (0 = sem limite).');
  out.maxRooms = Math.floor(Number(out.maxRooms));
  if (!(out.maxRooms >= 1 && out.maxRooms <= 200)) throw new Error('Máximo de calls temporárias: de 1 a 200.');
  return out;
}

function panelPayload() {
  const lines = [];
  for (let index = 0; index < LEGEND.length; index += 5) {
    lines.push(LEGEND.slice(index, index + 5).map(([icon, pt, en]) => `${icon} ${pt} · ${en}`).join('   '));
  }
  const embed = new EmbedBuilder().setColor(COLOR).setTitle('Calls temporárias ● Temp voice')
    .setDescription([
      'Esta **interface** gerencia calls de voz temporárias. Mais opções com os comandos **/voice**.',
      'This **interface** manages temporary voice channels. More options are available with **/voice** commands.',
      '',
      lines.join('\n'),
      '',
      '**Aperte os botões abaixo para usar a interface · Press the buttons below to use the interface**',
    ].join('\n'));
  const rows = BUTTONS.map((row) => new ActionRowBuilder().addComponents(row.map(([action, emoji]) => new ButtonBuilder().setCustomId(`tv:btn:${action}`).setStyle(ButtonStyle.Secondary).setEmoji(emoji))));
  rows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('tv:btn:create').setStyle(ButtonStyle.Success).setLabel('Criar minha call · Create my call')));
  return { embeds: [embed], components: rows };
}

function guidePayload({ afkMinutes = 10 } = {}) {
  const embed = new EmbedBuilder().setColor(COLOR).setTitle('Como usar as calls temporárias ● How to use temp voice')
    .setDescription([
      '**Criar · Create**',
      `Aperte **Criar minha call** no painel ou use \`/voice create\`. Se você estiver em uma call de voz, o bot move você para a sua sala. Se não estiver, entre em qualquer call e aperte de novo. A sala some sozinha quando fica vazia.`,
      'Press **Create my call** on the panel or use `/voice create`. If you are in a voice channel the bot moves you to your room. If not, join any voice channel and press again. The room deletes itself when empty.',
      '',
      '**Botões · Buttons**',
      'Nome, limite de pessoas, privacidade (trancar, destrancar, esconder, mostrar), sala de espera, chat, confiar, remover confiança, convidar, expulsar, região, bloquear, desbloquear, assumir (se o dono saiu), transferir e apagar.',
      'Name, user limit, privacy (lock, unlock, hide, show), waiting room, chat, trust, untrust, invite, kick, region, block, unblock, claim (if the owner left), transfer and delete.',
      '',
      '**Comandos · Commands**',
      '`/voice create` `name` `limit` `privacy` `chat` `waiting-room` `trust` `untrust` `invite` `kick` `region` `block` `unblock` `claim` `transfer` `delete` `info`',
      '',
      '**AFK**',
      `Quem fica ${afkMinutes} minutos com o microfone ou o áudio desligado (sem transmitir tela ou câmera) é movido para a call AFK e recebe um aviso na DM.`,
      `Anyone muted or deafened for ${afkMinutes} minutes (without streaming or camera) is moved to the AFK call and gets a DM.`,
    ].join('\n'));
  const rows = [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('tv:btn:create').setStyle(ButtonStyle.Success).setLabel('Criar minha call · Create my call'))];
  return { embeds: [embed], components: rows };
}

function createTempVoice({ client, config, store, access, isStaff, log, now = Date.now, afk = null }) {
  let cache = null;
  let timer = null;
  const emptySince = new Map();
  const cooldown = new Map();
  const creating = new Set();
  const pendingWaiting = new Map();

  function settings() {
    if (cache) return cache;
    try {
      cache = normalize({ categoryId: config.tempVoice?.categoryId || '', ...(JSON.parse(store.getMeta(META_KEY) || '{}') || {}) });
    } catch {
      cache = normalize({});
    }
    return cache;
  }

  function save(patch) {
    const next = normalize({ ...settings(), ...patch });
    store.setMeta(META_KEY, JSON.stringify(next));
    cache = next;
    return next;
  }

  const guildOf = async () => client.guilds.cache.get(config.guildId) || client.guilds.fetch(config.guildId);
  const rowOf = (channelId) => store.sql('SELECT * FROM temp_voice WHERE channel_id = ?').get(channelId) || null;
  const rowByOwner = (userId) => store.sql('SELECT * FROM temp_voice WHERE owner_id = ? ORDER BY created_at DESC').get(userId) || null;
  const rowByWaiting = (channelId) => store.sql('SELECT * FROM temp_voice WHERE waiting_id = ?').get(channelId) || null;
  const rows = () => store.sql('SELECT * FROM temp_voice').all();
  const dropRow = (channelId) => store.sql('DELETE FROM temp_voice WHERE channel_id = ?').run(channelId);
  const isManager = async (member) => Boolean(access?.canManage?.(member) || (await isStaff(member.id)));

  async function roomFor(member, { allowStaff = true } = {}) {
    const guild = await guildOf();
    let row = rowByOwner(member.id);
    if (!row && allowStaff) {
      const here = member.voice?.channelId;
      const present = here ? rowOf(here) : null;
      if (present && (await isManager(member))) row = present;
    }
    if (!row) throw new Notice('Você não tem uma call temporária. Crie uma com o botão Criar minha call ou /voice create. / You do not have a temp channel. Create one first.');
    const channel = guild.channels.cache.get(row.channel_id) || await guild.channels.fetch(row.channel_id).catch(() => null);
    if (!channel) {
      dropRow(row.channel_id);
      throw new Notice('Sua call temporária não existe mais. Crie outra. / Your temp channel no longer exists.');
    }
    return { guild, row, channel };
  }

  async function targetOf(guild, userId, { allowBot = false } = {}) {
    const target = await guild.members.fetch(userId).catch(() => null);
    if (!target) throw new Notice('Esse membro não está no servidor. / That member is not in the server.');
    if (target.user.bot && !allowBot) throw new Notice('Isso não vale para bots. / Not for bots.');
    return target;
  }

  const ownerNames = ['ViewChannel', 'Connect', 'Speak', 'Stream', 'UseVAD', 'SendMessages', 'MoveMembers'];
  const ownerPerms = ownerNames.map((name) => P[name]);
  const ownerGrant = Object.fromEntries(ownerNames.map((name) => [name, true]));
  const botPerms = [P.ViewChannel, P.Connect, P.Speak, P.ManageChannels, P.ManageRoles, P.MoveMembers, P.SendMessages, P.EmbedLinks];

  const bits = (list) => (list || []).reduce((total, flag) => total | BigInt(flag), 0n);

  function mergedOverwrites(parent, extra) {
    const map = new Map();
    for (const overwrite of parent?.permissionOverwrites?.cache?.values?.() || []) {
      map.set(overwrite.id, { id: overwrite.id, type: overwrite.type, allow: BigInt(overwrite.allow.bitfield), deny: BigInt(overwrite.deny.bitfield) });
    }
    for (const item of extra) {
      const before = map.get(item.id) || { id: item.id, type: item.type, allow: 0n, deny: 0n };
      const allow = bits(item.allow);
      const deny = bits(item.deny);
      map.set(item.id, { id: item.id, type: item.type, allow: (before.allow | allow) & ~deny, deny: (before.deny & ~allow) | deny });
    }
    return [...map.values()];
  }

  async function categoryFor(guild) {
    const rules = settings();
    const id = rules.categoryId || (config.tempVoice?.panelChannelId ? (guild.channels.cache.get(config.tempVoice.panelChannelId) || await guild.channels.fetch(config.tempVoice.panelChannelId).catch(() => null))?.parentId : null);
    if (!id) return null;
    return guild.channels.cache.get(id) || guild.channels.fetch(id).catch(() => null);
  }

  async function create(member, { name = '', limit = null } = {}) {
    const rules = settings();
    if (!rules.enabled) throw new Notice('As calls temporárias estão desligadas. / Temp channels are off.');
    const guild = await guildOf();
    const existing = rowByOwner(member.id);
    if (existing) {
      const channel = guild.channels.cache.get(existing.channel_id) || await guild.channels.fetch(existing.channel_id).catch(() => null);
      if (channel) {
        const moved = await moveIn(member, channel);
        return `Você já tem a call <#${channel.id}>.${moved ? ' Te movi para ela.' : ' Entre em qualquer call de voz e aperte de novo para eu te mover.'}`;
      }
      dropRow(existing.channel_id);
    }
    const wait = (cooldown.get(member.id) || 0) + CREATE_COOLDOWN_MS - now();
    if (wait > 0) throw new Notice(`Aguarde ${Math.ceil(wait / 1000)} s para criar outra call. / Wait a few seconds.`);
    if (creating.has(member.id)) throw new Notice('Já estou criando sua call. / Already creating.');
    if (rows().length >= rules.maxRooms) throw new Notice('Limite de calls temporárias do servidor atingido. Tente mais tarde. / Server limit reached.');
    creating.add(member.id);
    try {
      const display = cleanName(member.displayName || member.user?.username || 'membro') || 'membro';
      const finalName = cleanName(name) || cleanName(rules.nameTemplate.replaceAll('{user}', display)) || `Sala de ${display}`;
      const finalLimit = limit === null || limit === undefined ? rules.defaultLimit : limit;
      if (!(finalLimit >= 0 && finalLimit <= 99)) throw new Notice('O limite vai de 0 a 99. / Limit is 0 to 99.');
      const parent = await categoryFor(guild);
      const everyone = guild.roles?.everyone?.id || guild.id;
      const channel = await guild.channels.create({
        name: finalName, type: ChannelType.GuildVoice, parent: parent?.id, userLimit: finalLimit,
        permissionOverwrites: mergedOverwrites(parent, [
          { id: everyone, type: 0, allow: [P.ViewChannel, P.Connect] },
          { id: client.user.id, type: 1, allow: botPerms },
          { id: member.id, type: 1, allow: ownerPerms },
        ]),
        reason: `Call temporária de ${member.user?.username || member.id}`,
      });
      store.sql('INSERT INTO temp_voice (channel_id, owner_id, waiting_id, occupied, created_at) VALUES (?, ?, NULL, 0, ?)').run(channel.id, member.id, now());
      cooldown.set(member.id, now());
      if (channel.send) await channel.send({ ...panelPayload(), content: `<@${member.id}>`, allowedMentions: { users: [member.id] } }).catch((error) => log.warn('Call temporária: painel não enviado no chat da sala:', error?.message || error));
      const moved = await moveIn(member, channel);
      return `Call <#${channel.id}> criada.${moved ? ' Te movi para ela.' : ' Entre em qualquer call de voz e aperte Criar minha call de novo para eu te mover, ou entre direto nela. Ela some se ninguém entrar em 5 minutos.'}`;
    } catch (error) {
      if (error instanceof Notice) throw error;
      log.warn('Call temporária não criada:', error);
      throw new Notice(`Não consegui criar a call: ${clip(error.message || error, 150)}. O bot precisa de Gerenciar Canais, Gerenciar Permissões e Mover Membros. / Could not create the channel.`);
    } finally {
      creating.delete(member.id);
    }
  }

  async function moveIn(member, channel) {
    if (!member.voice?.channelId) return false;
    try {
      await member.voice.setChannel(channel, 'Call temporária');
      return true;
    } catch (error) {
      log.warn('Call temporária: não consegui mover o membro:', error?.message || error);
      return false;
    }
  }

  async function rename(ctx, value) {
    const name = cleanName(value);
    if (!name) throw new Notice('Informe um nome. / Enter a name.');
    await ctx.channel.setName(name, 'Dono renomeou');
    if (ctx.row.waiting_id) {
      const waiting = ctx.guild.channels.cache.get(ctx.row.waiting_id);
      await waiting?.setName(clip(`Espera · ${name}`, 100), 'Dono renomeou').catch(() => {});
    }
    return `Nome alterado para **${name}**.`;
  }

  async function setLimit(ctx, value) {
    const number = Math.floor(Number(value));
    if (!(number >= 0 && number <= 99) || !Number.isFinite(Number(value))) throw new Notice('O limite vai de 0 a 99 (0 = sem limite). / Limit is 0 to 99.');
    await ctx.channel.setUserLimit(number, 'Dono alterou o limite');
    return number ? `Limite: ${number} pessoa(s).` : 'Sem limite de pessoas.';
  }

  async function privacy(ctx, mode) {
    const everyone = ctx.guild.roles?.everyone?.id || ctx.guild.id;
    const edit = (flags) => ctx.channel.permissionOverwrites.edit(everyone, flags, { reason: 'Privacidade da call' });
    if (mode === 'lock') {
      await edit({ Connect: false });
      return 'Call trancada: só quem é de confiança entra. / Locked.';
    }
    if (mode === 'unlock') {
      await edit({ Connect: null });
      return 'Call destrancada. / Unlocked.';
    }
    if (mode === 'hide') {
      await edit({ ViewChannel: false, Connect: false });
      return 'Call escondida e trancada. / Hidden and locked.';
    }
    if (mode === 'show') {
      await edit({ ViewChannel: null, Connect: null });
      return 'Call visível e destrancada. / Visible and unlocked.';
    }
    throw new Notice('Modo de privacidade inválido.');
  }

  async function chat(ctx) {
    const everyone = ctx.guild.roles?.everyone?.id || ctx.guild.id;
    const overwrite = ctx.channel.permissionOverwrites.cache.get(everyone);
    const closed = Boolean(overwrite?.deny?.has?.(P.SendMessages));
    await ctx.channel.permissionOverwrites.edit(everyone, { SendMessages: closed ? null : false }, { reason: 'Chat da call' });
    return closed ? 'Chat aberto para todos. / Chat opened.' : 'Chat fechado: só você e quem é de confiança escrevem. / Chat closed.';
  }

  async function waiting(ctx) {
    const everyone = ctx.guild.roles?.everyone?.id || ctx.guild.id;
    if (ctx.row.waiting_id) {
      const old = ctx.guild.channels.cache.get(ctx.row.waiting_id) || await ctx.guild.channels.fetch(ctx.row.waiting_id).catch(() => null);
      await old?.delete('Sala de espera desligada').catch(() => {});
      store.sql('UPDATE temp_voice SET waiting_id = NULL WHERE channel_id = ?').run(ctx.row.channel_id);
      await ctx.channel.permissionOverwrites.edit(everyone, { Connect: null }, { reason: 'Sala de espera desligada' });
      return 'Sala de espera desligada e call destrancada. / Waiting room off.';
    }
    const wait = await ctx.guild.channels.create({
      name: clip(`Espera · ${ctx.channel.name}`, 100), type: ChannelType.GuildVoice, parent: ctx.channel.parentId || undefined,
      permissionOverwrites: mergedOverwrites(ctx.channel.parent, [
        { id: everyone, type: 0, allow: [P.ViewChannel, P.Connect], deny: [P.Speak] },
        { id: client.user.id, type: 1, allow: botPerms },
        { id: ctx.row.owner_id, type: 1, allow: [P.ViewChannel, P.Connect, P.MoveMembers] },
      ]),
      reason: 'Sala de espera da call temporária',
    });
    store.sql('UPDATE temp_voice SET waiting_id = ? WHERE channel_id = ?').run(wait.id, ctx.row.channel_id);
    await ctx.channel.permissionOverwrites.edit(everyone, { Connect: false }, { reason: 'Sala de espera ligada' });
    return `Sala de espera <#${wait.id}> ligada e a call foi trancada. Quem entrar lá aparece no chat da sua call com botões para permitir ou negar. / Waiting room on.`;
  }

  async function trust(ctx, userId) {
    const target = await targetOf(ctx.guild, userId);
    await ctx.channel.permissionOverwrites.edit(target.id, { ViewChannel: true, Connect: true, SendMessages: true }, { reason: 'Membro de confiança' });
    return `<@${target.id}> agora é de confiança: entra mesmo com a call trancada.`;
  }

  async function untrust(ctx, userId) {
    const overwrite = ctx.channel.permissionOverwrites.cache.get(userId);
    if (!overwrite?.allow?.has?.(P.Connect)) throw new Notice('Esse membro não era de confiança. / Not trusted.');
    await ctx.channel.permissionOverwrites.delete(userId, 'Confiança removida');
    return `Confiança removida de <@${userId}>.`;
  }

  async function guardAgainst(ctx, target, verb) {
    if (target.id === ctx.row.owner_id) throw new Notice(`Não dá para ${verb} o dono da call. / Cannot target the owner.`);
    if (target.id === ctx.actorId) throw new Notice(`Não dá para ${verb} você mesmo. / Cannot target yourself.`);
    if (await isManager(target)) throw new Notice(`Não dá para ${verb} a Staff. / Cannot target staff.`);
  }

  async function block(ctx, userId) {
    const target = await targetOf(ctx.guild, userId);
    await guardAgainst(ctx, target, 'bloquear');
    await ctx.channel.permissionOverwrites.edit(target.id, { ViewChannel: false, Connect: false }, { reason: 'Membro bloqueado' });
    if (target.voice?.channelId === ctx.channel.id) await target.voice.disconnect('Bloqueado da call').catch(() => {});
    return `<@${target.id}> bloqueado.`;
  }

  async function unblock(ctx, userId) {
    const overwrite = ctx.channel.permissionOverwrites.cache.get(userId);
    if (!overwrite?.deny?.has?.(P.Connect)) throw new Notice('Esse membro não estava bloqueado. / Not blocked.');
    await ctx.channel.permissionOverwrites.delete(userId, 'Membro desbloqueado');
    return `<@${userId}> desbloqueado.`;
  }

  async function kick(ctx, userId) {
    const target = await targetOf(ctx.guild, userId);
    await guardAgainst(ctx, target, 'expulsar');
    if (target.voice?.channelId !== ctx.channel.id) throw new Notice('Esse membro não está na sua call. / Not in your channel.');
    await target.voice.disconnect('Expulso da call temporária');
    return `<@${target.id}> expulso da call.`;
  }

  async function invite(ctx, userId) {
    const target = await targetOf(ctx.guild, userId);
    await ctx.channel.permissionOverwrites.edit(target.id, { ViewChannel: true, Connect: true }, { reason: 'Convidado para a call' });
    const embed = new EmbedBuilder().setColor(COLOR).setTitle('Convite para uma call ● Voice invite')
      .setDescription(`<@${ctx.actorId}> convidou você para **${clip(ctx.channel.name, 100)}**.\n<@${ctx.actorId}> invited you to **${clip(ctx.channel.name, 100)}**.\n\nhttps://discord.com/channels/${ctx.guild.id}/${ctx.channel.id}`);
    try {
      await target.user.send({ embeds: [embed] });
      return `Convite enviado na DM de <@${target.id}>.`;
    } catch (error) {
      if (error?.code !== DM_CLOSED) log.warn('Call temporária: DM de convite falhou:', error?.message || error);
      return `A DM de <@${target.id}> está fechada, mas a permissão de entrar foi liberada. Mande este link: https://discord.com/channels/${ctx.guild.id}/${ctx.channel.id}`;
    }
  }

  async function region(ctx, value) {
    if (!REGIONS.some(([key]) => key === value)) throw new Notice('Região inválida. / Invalid region.');
    await ctx.channel.setRTCRegion(value === 'auto' ? null : value, 'Região da call');
    return value === 'auto' ? 'Região automática. / Automatic region.' : `Região: ${REGIONS.find(([key]) => key === value)[1]}.`;
  }

  async function transfer(ctx, userId) {
    const target = await targetOf(ctx.guild, userId);
    if (target.id === ctx.row.owner_id) throw new Notice('Esse membro já é o dono. / Already the owner.');
    const previous = ctx.row.owner_id;
    await ctx.channel.permissionOverwrites.edit(target.id, ownerGrant, { reason: 'Call transferida' });
    await ctx.channel.permissionOverwrites.edit(previous, { ViewChannel: true, Connect: true, SendMessages: true, MoveMembers: null, Speak: null, Stream: null, UseVAD: null }, { reason: 'Call transferida' });
    store.sql('UPDATE temp_voice SET owner_id = ? WHERE channel_id = ?').run(target.id, ctx.row.channel_id);
    return `A call agora é de <@${target.id}>.`;
  }

  async function claim(member) {
    const guild = await guildOf();
    const channelId = member.voice?.channelId;
    const row = channelId ? rowOf(channelId) : null;
    if (!row) throw new Notice('Entre em uma call temporária para assumir. / Join a temp channel to claim it.');
    if (row.owner_id === member.id) throw new Notice('Você já é o dono. / You already own it.');
    const channel = guild.channels.cache.get(channelId);
    if (!channel) throw new Notice('Canal não encontrado.');
    if (channel.members?.has?.(row.owner_id)) throw new Notice('O dono ainda está na call. / The owner is still here.');
    if (rowByOwner(member.id)) throw new Notice('Você já tem outra call temporária. / You already own another temp channel.');
    const previous = row.owner_id;
    await channel.permissionOverwrites.edit(member.id, ownerGrant, { reason: 'Call assumida' });
    await channel.permissionOverwrites.edit(previous, { ViewChannel: true, Connect: true, SendMessages: true, MoveMembers: null, Speak: null, Stream: null, UseVAD: null }, { reason: 'Call assumida' }).catch(() => {});
    store.sql('UPDATE temp_voice SET owner_id = ? WHERE channel_id = ?').run(member.id, channelId);
    return 'Agora a call é sua. / You now own this channel.';
  }

  async function destroy(row, reason) {
    const guild = await guildOf();
    for (const id of [row.channel_id, row.waiting_id].filter(Boolean)) {
      const channel = guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null);
      await channel?.delete(reason).catch((error) => log.warn(`Call temporária: não apaguei ${id}:`, error?.message || error));
    }
    dropRow(row.channel_id);
    emptySince.delete(row.channel_id);
  }

  async function remove(ctx) {
    await destroy(ctx.row, 'Apagada pelo dono');
    return 'Call apagada. / Channel deleted.';
  }

  function info(ctx) {
    const members = [...(ctx.channel.members?.values?.() || [])];
    const embed = new EmbedBuilder().setColor(COLOR).setTitle(clip(ctx.channel.name, 100))
      .addFields(
        { name: 'Dono · Owner', value: `<@${ctx.row.owner_id}>`, inline: true },
        { name: 'Limite · Limit', value: ctx.channel.userLimit ? String(ctx.channel.userLimit) : '∞', inline: true },
        { name: 'Sala de espera · Waiting room', value: ctx.row.waiting_id ? `<#${ctx.row.waiting_id}>` : 'Off', inline: true },
        { name: 'Na call · Inside', value: members.length ? clip(members.map((item) => `<@${item.id}>`).join(' '), 1000) : '—' },
      );
    return { embeds: [embed] };
  }

  async function run(action, member, arg) {
    if (action === 'create') return create(member, arg || {});
    if (action === 'claim') return claim(member);
    const ctx = { ...(await roomFor(member)), actorId: member.id };
    if (action === 'name') return rename(ctx, arg);
    if (action === 'limit') return setLimit(ctx, arg);
    if (action === 'privacy') return privacy(ctx, arg);
    if (action === 'chat') return chat(ctx);
    if (action === 'waiting') return waiting(ctx);
    if (action === 'trust') return trust(ctx, arg);
    if (action === 'untrust') return untrust(ctx, arg);
    if (action === 'block') return block(ctx, arg);
    if (action === 'unblock') return unblock(ctx, arg);
    if (action === 'kick') return kick(ctx, arg);
    if (action === 'invite') return invite(ctx, arg);
    if (action === 'region') return region(ctx, arg);
    if (action === 'transfer') return transfer(ctx, arg);
    if (action === 'delete') return remove(ctx);
    if (action === 'info') return info(ctx);
    throw new Notice('Ação desconhecida.');
  }

  async function guarded(interaction, action, arg) {
    try {
      const member = interaction.member?.roles?.cache ? interaction.member : await (await guildOf()).members.fetch(interaction.user.id);
      return await run(action, member, arg);
    } catch (error) {
      if (error instanceof Notice) return error.message;
      log.warn(`Call temporária (${action}):`, error);
      return `Não consegui fazer isso: ${clip(error.message || error, 150)}. O bot precisa de Gerenciar Canais, Gerenciar Permissões e Mover Membros. / Failed.`;
    }
  }

  const reply = (interaction, content) => (typeof content === 'string' ? { content, flags: EPHEMERAL, allowedMentions: { parse: [] } } : { ...content, flags: EPHEMERAL });

  function userPicker(action) {
    const labels = { trust: 'Quem será de confiança?', untrust: 'De quem remover a confiança?', invite: 'Quem convidar?', kick: 'Quem expulsar da call?', block: 'Quem bloquear?', unblock: 'Quem desbloquear?', transfer: 'Para quem transferir a call?' };
    return { content: `${labels[action]} / Pick a member`, flags: EPHEMERAL, components: [new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`tv:user:${action}`).setPlaceholder('Selecione · Select').setMinValues(1).setMaxValues(1))] };
  }

  function modalFor(action) {
    const isName = action === 'name';
    return new ModalBuilder().setCustomId(`tv:modal:${action}`).setTitle(isName ? 'Nome da call · Channel name' : 'Limite · User limit')
      .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('value').setLabel(isName ? 'Novo nome · New name' : 'Pessoas (0 a 99, 0 = sem limite)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(isName ? 100 : 2)));
  }

  const privacyMenu = () => ({
    content: 'Privacidade · Privacy', flags: EPHEMERAL,
    components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('tv:sel:privacy').setPlaceholder('Escolha · Choose').addOptions(
      { label: 'Trancar · Lock', value: 'lock', description: 'Só quem é de confiança entra' },
      { label: 'Destrancar · Unlock', value: 'unlock', description: 'Todos podem entrar' },
      { label: 'Esconder · Hide', value: 'hide', description: 'Some da lista e fica trancada' },
      { label: 'Mostrar · Show', value: 'show', description: 'Volta a aparecer e destranca' },
    ))],
  });

  const regionMenu = () => ({
    content: 'Região · Region', flags: EPHEMERAL,
    components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('tv:sel:region').setPlaceholder('Escolha · Choose').addOptions(REGIONS.map(([value, label]) => ({ label, value }))))],
  });

  async function hasRoom(interaction) {
    if (rowByOwner(interaction.user.id)) return true;
    const here = interaction.member?.voice?.channelId;
    return Boolean(here && rowOf(here) && interaction.member && (await isManager(interaction.member)));
  }

  async function onButton(interaction) {
    const [, kind, action, extra, extra2] = interaction.customId.split(':');
    if (kind === 'btn') {
      if (['name', 'limit'].includes(action)) {
        if (!(await hasRoom(interaction))) return interaction.reply(reply(interaction, 'Você não tem uma call temporária. Crie uma com o botão Criar minha call. / You do not have a temp channel.'));
        return interaction.showModal(modalFor(action));
      }
      if (['trust', 'untrust', 'invite', 'kick', 'block', 'unblock', 'transfer'].includes(action)) {
        if (!(await hasRoom(interaction))) return interaction.reply(reply(interaction, 'Você não tem uma call temporária. Crie uma com o botão Criar minha call. / You do not have a temp channel.'));
        return interaction.reply(userPicker(action));
      }
      if (action === 'privacy') return interaction.reply(privacyMenu());
      if (action === 'region') return interaction.reply(regionMenu());
      if (action === 'delete') {
        return interaction.reply({
          content: 'Apagar a sua call temporária? Todos serão desconectados. / Delete your temp channel?', flags: EPHEMERAL,
          components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('tv:confirm:delete').setStyle(ButtonStyle.Danger).setLabel('Apagar · Delete'))],
        });
      }
      await interaction.deferReply({ flags: EPHEMERAL });
      const result = await guarded(interaction, action, action === 'create' ? {} : undefined);
      return interaction.editReply(typeof result === 'string' ? { content: result, allowedMentions: { parse: [] } } : result);
    }
    if (kind === 'confirm' && action === 'delete') {
      const result = await guarded(interaction, 'delete');
      return interaction.update({ content: result, components: [] });
    }
    if (kind === 'wa') return onWaitingButton(interaction, action, extra, extra2);
    return undefined;
  }

  async function onWaitingButton(interaction, decision, roomId, userId) {
    const row = rowOf(roomId);
    const member = interaction.member?.roles?.cache ? interaction.member : await (await guildOf()).members.fetch(interaction.user.id).catch(() => null);
    if (!row || !member || (row.owner_id !== member.id && !(await isManager(member)))) return interaction.reply(reply(interaction, 'Só o dono da call decide. / Only the owner decides.'));
    const guild = await guildOf();
    const target = await guild.members.fetch(userId).catch(() => null);
    const inWaiting = target?.voice?.channelId && target.voice.channelId === row.waiting_id;
    if (!target || !inWaiting) return interaction.update({ content: `<@${userId}> saiu da sala de espera. / left the waiting room.`, embeds: [], components: [] });
    const channel = guild.channels.cache.get(roomId);
    if (decision === 'ok') {
      await channel?.permissionOverwrites.edit(userId, { ViewChannel: true, Connect: true }, { reason: 'Aceito da sala de espera' }).catch(() => {});
      await target.voice.setChannel(roomId, 'Aceito da sala de espera').catch((error) => log.warn('Sala de espera: não movi:', error?.message || error));
      return interaction.update({ content: `<@${userId}> foi aceito por <@${member.id}>.`, embeds: [], components: [], allowedMentions: { parse: [] } });
    }
    await target.voice.disconnect('Recusado na sala de espera').catch(() => {});
    return interaction.update({ content: `<@${userId}> foi recusado por <@${member.id}>.`, embeds: [], components: [], allowedMentions: { parse: [] } });
  }

  async function onModal(interaction) {
    const action = interaction.customId.split(':')[2];
    await interaction.deferReply({ flags: EPHEMERAL });
    const result = await guarded(interaction, action, interaction.fields.getTextInputValue('value'));
    return interaction.editReply({ content: result, allowedMentions: { parse: [] } });
  }

  async function onSelect(interaction) {
    const [, kind, action] = interaction.customId.split(':');
    const value = interaction.values[0];
    if (kind === 'user' && interaction.isUserSelectMenu?.()) {
      const result = await guarded(interaction, action, value);
      return interaction.update({ content: typeof result === 'string' ? result : 'Pronto.', components: [], allowedMentions: { parse: [] } });
    }
    if (kind === 'sel') {
      const result = await guarded(interaction, action, value);
      return interaction.update({ content: result, components: [] });
    }
    return undefined;
  }

  async function onCommand(interaction) {
    await interaction.deferReply({ flags: EPHEMERAL });
    const sub = interaction.options.getSubcommand();
    const member = interaction.member?.roles?.cache ? interaction.member : await (await guildOf()).members.fetch(interaction.user.id).catch(() => null);
    if (!member) return interaction.editReply({ content: 'Não consegui identificar você no servidor.' });
    let result;
    if (sub === 'panel') {
      if (!(await isManager(member))) return interaction.editReply({ content: 'Só a Staff autorizada publica os painéis. / Authorized staff only.' });
      const kind = interaction.options.getString('kind') || 'panel';
      const channelId = interaction.options.getChannel('channel')?.id || (kind === 'guide' ? config.tempVoice?.guideChannelId : config.tempVoice?.panelChannelId);
      try {
        result = await publish(kind, channelId);
      } catch (error) {
        result = `Não consegui publicar: ${clip(error.message || error, 200)}`;
      }
      return interaction.editReply({ content: result });
    }
    const argument = {
      create: { name: interaction.options.getString('name') || '', limit: interaction.options.getInteger('limit') },
      name: interaction.options.getString('name'), limit: interaction.options.getInteger('limit'), privacy: interaction.options.getString('mode'),
      region: interaction.options.getString('region'),
    }[sub === 'waiting-room' ? 'waiting' : sub];
    const userOption = ['trust', 'untrust', 'invite', 'kick', 'block', 'unblock', 'transfer'].includes(sub) ? interaction.options.getUser('member')?.id : undefined;
    const action = sub === 'waiting-room' ? 'waiting' : sub;
    const out = await guarded(interaction, action, userOption ?? argument);
    return interaction.editReply(typeof out === 'string' ? { content: out, allowedMentions: { parse: [] } } : out);
  }

  function messages() {
    try {
      return JSON.parse(store.getMeta(MSGS_KEY) || '{}') || {};
    } catch {
      return {};
    }
  }

  async function publish(kind, channelId) {
    if (!['panel', 'guide'].includes(kind)) throw new Error('Tipo inválido.');
    if (!ID.test(String(channelId || ''))) throw new Error('Informe o canal.');
    const channel = await client.channels.fetch(channelId);
    if (!channel?.send) throw new Error('Esse canal não aceita mensagens.');
    const payload = kind === 'panel' ? panelPayload() : guidePayload({ afkMinutes: afk?.settings?.().minutes || config.afk?.minutes || 10 });
    const saved = messages();
    const old = saved[kind];
    if (old?.channelId === channelId && old.messageId) {
      const message = await channel.messages.fetch(old.messageId).catch(() => null);
      if (message) {
        await message.edit(payload);
        return `${kind === 'panel' ? 'Painel' : 'Instruções'} atualizado em <#${channelId}>.`;
      }
    }
    const sent = await channel.send(payload);
    saved[kind] = { channelId, messageId: sent.id };
    store.setMeta(MSGS_KEY, JSON.stringify(saved));
    return `${kind === 'panel' ? 'Painel' : 'Instruções'} publicado em <#${channelId}>.`;
  }

  async function publishAll() {
    const out = [];
    for (const [kind, channelId] of [['panel', config.tempVoice?.panelChannelId], ['guide', config.tempVoice?.guideChannelId]]) {
      if (!channelId) continue;
      try {
        out.push(await publish(kind, channelId));
      } catch (error) {
        log.warn(`Calls temporárias: ${kind} não publicado:`, error?.message || error);
      }
    }
    return out;
  }

  async function onVoice(before, after) {
    const left = before.channelId && before.channelId !== after.channelId ? before.channelId : null;
    if (left) {
      const row = rowOf(left);
      const guild = row ? client.guilds.cache.get(config.guildId) : null;
      const channel = guild ? (guild.channels.cache.get(left) || await guild.channels.fetch(left).catch(() => null)) : null;
      if (row && channel && (channel.members?.size ?? 0) === 0 && row.occupied) await destroy(row, 'Call temporária vazia').catch((error) => log.warn('Call temporária: não apaguei ao esvaziar:', error?.message || error));
    }
    const joined = after.channelId && after.channelId !== before.channelId ? after.channelId : null;
    if (joined) {
      const room = rowOf(joined);
      if (room) {
        store.sql('UPDATE temp_voice SET occupied = 1 WHERE channel_id = ?').run(joined);
        emptySince.delete(joined);
      }
      const waitingRoom = rowByWaiting(joined);
      if (waitingRoom && after.member && !after.member.user?.bot) await announceWaiting(waitingRoom, after.member);
    }
  }

  async function announceWaiting(row, member) {
    const key = `${row.channel_id}:${member.id}`;
    if (pendingWaiting.get(key) && now() - pendingWaiting.get(key) < 20_000) return;
    pendingWaiting.set(key, now());
    const guild = await guildOf();
    const channel = guild.channels.cache.get(row.channel_id);
    if (!channel?.send) return;
    const embed = new EmbedBuilder().setColor(COLOR).setTitle('Sala de espera ● Waiting room')
      .setDescription(`<@${member.id}> quer entrar na call.\n<@${member.id}> wants to join.`);
    await channel.send({
      content: `<@${row.owner_id}>`, embeds: [embed], allowedMentions: { users: [row.owner_id] },
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`tv:wa:ok:${row.channel_id}:${member.id}`).setStyle(ButtonStyle.Success).setLabel('Permitir · Allow'),
        new ButtonBuilder().setCustomId(`tv:wa:no:${row.channel_id}:${member.id}`).setStyle(ButtonStyle.Danger).setLabel('Negar · Deny'),
      )],
    }).catch((error) => log.warn('Sala de espera: aviso não enviado:', error?.message || error));
  }

  async function sweep() {
    const guild = client.guilds.cache.get(config.guildId);
    if (!guild) return { deleted: [] };
    const deleted = [];
    for (const row of rows()) {
      const channel = guild.channels.cache.get(row.channel_id) || await guild.channels.fetch(row.channel_id).catch(() => null);
      if (!channel) {
        const waitingChannel = row.waiting_id ? guild.channels.cache.get(row.waiting_id) : null;
        await waitingChannel?.delete('Call temporária removida').catch(() => {});
        dropRow(row.channel_id);
        continue;
      }
      const size = channel?.members?.size ?? 0;
      if (size > 0) {
        emptySince.delete(row.channel_id);
        if (!row.occupied) store.sql('UPDATE temp_voice SET occupied = 1 WHERE channel_id = ?').run(row.channel_id);
        continue;
      }
      const since = emptySince.get(row.channel_id) ?? (row.occupied ? now() : row.created_at);
      emptySince.set(row.channel_id, since);
      const limit = row.occupied ? GRACE_EMPTY_MS : GRACE_NEVER_JOINED_MS;
      if (now() - since >= limit) {
        await destroy(row, 'Call temporária vazia');
        deleted.push(row.channel_id);
      }
    }
    return { deleted };
  }

  function attach() {
    client.on(Events.InteractionCreate, (interaction) => {
      if (interaction.guildId !== config.guildId) return;
      const run = async () => {
        if (interaction.isChatInputCommand?.() && interaction.commandName === 'voice') return onCommand(interaction);
        const id = interaction.customId || '';
        if (!id.startsWith('tv:')) return undefined;
        if (interaction.isButton?.()) return onButton(interaction);
        if (interaction.isModalSubmit?.()) return onModal(interaction);
        if (interaction.isStringSelectMenu?.() || interaction.isUserSelectMenu?.()) return onSelect(interaction);
        return undefined;
      };
      run().catch((error) => {
        log.warn('Calls temporárias:', error);
        const payload = { content: 'Algo deu errado. Tente de novo. / Something went wrong.', flags: EPHEMERAL };
        if (interaction.deferred || interaction.replied) interaction.followUp?.(payload).catch(() => {});
        else interaction.reply?.(payload).catch(() => {});
      });
    });
    client.on(Events.VoiceStateUpdate, (before, after) => onVoice(before, after).catch((error) => log.warn('Calls temporárias (voz):', error)));
    client.on(Events.ChannelDelete, (channel) => {
      const row = rowOf(channel.id);
      if (row) {
        dropRow(row.channel_id);
        emptySince.delete(row.channel_id);
      }
    });
  }

  async function start() {
    await sweep().catch((error) => log.warn('Calls temporárias:', error));
    timer = setInterval(() => sweep().catch((error) => log.warn('Calls temporárias:', error)), SWEEP_MS);
    timer.unref?.();
    await publishAll();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { settings, save, create, run, sweep, publish, publishAll, attach, start, stop, onButton, onModal, onSelect, onCommand, onVoice, rowOf, rowByOwner, rows, panelPayload, guidePayload };
}

module.exports = { createTempVoice, panelPayload, guidePayload, normalize, REGIONS, BUTTONS, LEGEND };
