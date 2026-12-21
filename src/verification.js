const { ChannelType, EmbedBuilder, Events, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { directUrl } = require('./gif');

const TRACK_KEY = 'verify_track';
const WAIT_PREFIX = 'verify_wait:';
const TICK_MS = 60_000;
const EPHEMERAL = MessageFlags.Ephemeral;
const GOLD = 13938487;
const DM_CLOSED = 50007;

function createVerification({ client, config, store, panels, isStaff, log, now = Date.now, fetchImpl = globalThis.fetch }) {
  const settings = config.verify;
  let tracked = null;
  let timer = null;
  let dispatching = false;
  let dispatchAgain = false;

  const guildOf = async () => client.guilds.cache.get(config.guildId) || client.guilds.fetch(config.guildId);

  function loadTrack() {
    if (tracked) return tracked;
    try {
      tracked = JSON.parse(store.getMeta(TRACK_KEY) || '{}');
    } catch {
      tracked = {};
    }
    return tracked;
  }

  function saveTrack() {
    store.setMeta(TRACK_KEY, JSON.stringify(loadTrack()));
  }

  const isVerified = (member) => Boolean((settings.adultRoleId && member.roles.cache.has(settings.adultRoleId)) || (settings.minorRoleId && member.roles.cache.has(settings.minorRoleId)));
  const waitingOf = (userId) => store.getMeta(`${WAIT_PREFIX}${userId}`);
  const clearWaiting = (userId) => store.setMeta(`${WAIT_PREFIX}${userId}`, null);

  async function dm(user, embed) {
    try {
      await user.send({ embeds: [embed] });
      return true;
    } catch (error) {
      if (error?.code !== DM_CLOSED) log.warn('Verificação: DM não enviada:', error);
      return error?.code === DM_CLOSED ? 'closed' : false;
    }
  }

  async function sendWithOptionalGif(user, embed) {
    const direct = settings.gifUrl ? await directUrl(settings.gifUrl, fetchImpl) : null;
    if (direct) embed.setImage(direct);
    try {
      await user.send({ embeds: [embed] });
      if (!direct && settings.gifUrl) await user.send({ content: settings.gifUrl }).catch(() => null);
      return true;
    } catch (error) {
      if (error?.code !== DM_CLOSED) log.warn('Verificação: DM não enviada:', error);
      return error?.code === DM_CLOSED ? 'closed' : false;
    }
  }

  function panelChannels() {
    return {
      adult: panels.byMode('verify-adult')?.channelId,
      minor: panels.byMode('verify-minor')?.channelId,
    };
  }

  function reminderEmbed() {
    const { adult, minor } = panelChannels();
    const lines = [
      '🇧🇷 **Sua verificação ainda está pendente.**',
      adult ? `Tenho 18 anos ou mais: siga os passos em <#${adult}>.` : 'Tenho 18 anos ou mais: siga os passos do canal de verificação +18.',
      minor ? `Tenho de 15 a 17 anos: siga os passos em <#${minor}>.` : 'Tenho de 15 a 17 anos: siga os passos do canal de verificação juvenil.',
      '',
      '🇺🇸 **Your verification is still pending.**',
      adult ? `I am 18 or older: follow the steps in <#${adult}>.` : 'I am 18 or older: follow the steps in the +18 verification channel.',
      minor ? `I am 15 to 17: follow the steps in <#${minor}>.` : 'I am 15 to 17: follow the steps in the youth verification channel.',
      '',
      '-# Vou avisar de novo até você se verificar · I will keep reminding you until you are verified.',
    ];
    return new EmbedBuilder().setColor(GOLD).setTitle('🎷 RUSS │ VERIFICAÇÃO PENDENTE • VERIFICATION PENDING').setDescription(lines.join('\n'));
  }

  function doneEmbed() {
    return new EmbedBuilder().setColor(5763719).setTitle('🎷 RUSS │ VERIFICADO • VERIFIED')
      .setDescription('🇧🇷 **Tudo certo!** Sua verificação foi concluída. Aproveite o RUSS!\n\n🇺🇸 **All set!** Your verification is complete. Enjoy RUSS!');
  }

  function track(userId) {
    const data = loadTrack();
    if (data[userId]) return;
    data[userId] = { since: now(), last: now(), count: 0 };
    saveTrack();
  }

  async function checkReminders() {
    const data = loadTrack();
    const ids = Object.keys(data);
    if (!ids.length) return;
    const guild = await guildOf();
    let changed = false;
    for (const userId of ids) {
      const entry = data[userId];
      const member = guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null);
      if (!member) {
        delete data[userId];
        changed = true;
        continue;
      }
      if (isVerified(member)) {
        await dm(member.user, doneEmbed());
        delete data[userId];
        changed = true;
        continue;
      }
      if (now() - entry.last < settings.reminderMs) continue;
      if (entry.count >= settings.maxReminders) {
        delete data[userId];
        changed = true;
        continue;
      }
      entry.last = now();
      entry.count += 1;
      changed = true;
      const result = await sendWithOptionalGif(member.user, reminderEmbed());
      if (result === 'closed') delete data[userId];
    }
    if (changed) saveTrack();
  }

  const waitingRoles = () => [settings.pendingRoleId, settings.reactedRoleId].filter(Boolean);

  async function dropWaitingRoles(member, reason) {
    const held = waitingRoles().filter((id) => member.roles.cache.has(id));
    if (held.length) await member.roles.remove(held, reason);
  }

  async function addVerified(member, roleId, reason) {
    const add = [roleId, settings.memberRoleId, config.xp?.firstRoleId].filter((id) => id && !member.roles.cache.has(id));
    if (add.length) await member.roles.add(add, reason);
    await dropWaitingRoles(member, reason);
  }

  async function onVerifyReaction(reaction, user, adding) {
    if (user.bot) return;
    try {
      if (reaction.partial) await reaction.fetch();
      if (reaction.message.partial) await reaction.message.fetch();
    } catch {
      return;
    }
    const panel = panels.byMessage(reaction.message.id);
    if (!panel || !['verify-adult', 'verify-minor'].includes(panel.mode)) return;
    if (reaction.emoji.name?.replace(/\uFE0F/g, '') !== '✅') {
      if (adding) await reaction.users.remove(user.id).catch(() => null);
      return;
    }
    const member = await reaction.message.guild.members.fetch(user.id).catch(() => null);
    if (!member) return;
    try {
      if (panel.mode === 'verify-adult') {
        if (!adding) return;
        if (member.roles.cache.has(settings.minorRoleId)) {
          await reaction.users.remove(user.id).catch(() => null);
          return;
        }
        await addVerified(member, settings.adultRoleId, 'Verificação +18 (reação)');
        return;
      }
      if (!adding) {
        if (!member.roles.cache.has(settings.minorRoleId) && settings.pendingRoleId && member.roles.cache.has(settings.pendingRoleId)) {
          await dropWaitingRoles(member, 'Verificação juvenil cancelada');
          await removeWaiting(member.id);
        }
        return;
      }
      if (member.roles.cache.has(settings.adultRoleId) || member.roles.cache.has(settings.minorRoleId)) {
        await reaction.users.remove(user.id).catch(() => null);
        return;
      }
      const toAdd = waitingRoles().filter((id) => !member.roles.cache.has(id));
      if (toAdd.length) await member.roles.add(toAdd, 'Verificação juvenil iniciada');
      const embed = new EmbedBuilder().setColor(5763719).setTitle('🛡️ RUSS │ VERIFICAÇÃO JUVENIL • YOUTH VERIFICATION')
        .setDescription(`🇧🇷 Entre no canal de voz <#${settings.lobbyChannelId}> e aguarde a equipe de verificação.\n\n🇺🇸 Join the <#${settings.lobbyChannelId}> voice channel and wait for the verification staff.`);
      await member.user.send({ embeds: [embed] }).catch(() => null);
    } catch (error) {
      log.warn('Verificação: reação falhou (Gerenciar Cargos e posição do cargo do bot):', error);
    }
  }

  async function createWaiting(member, lobby) {
    const existing = waitingOf(member.id);
    const known = existing ? await client.channels.fetch(existing).catch(() => null) : null;
    if (known) return known;
    const everyone = member.guild.roles.everyone.id;
    const staffRoles = [...new Set([...(config.staffRoleIds || []), settings.fiscalRoleId].filter(Boolean))];
    const allow = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak];
    const listen = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect];
    const channel = await member.guild.channels.create({
      name: `${member.displayName} ・ aguardando`.slice(0, 100),
      type: ChannelType.GuildVoice,
      parent: lobby.parentId || undefined,
      reason: 'Verificação: sala de espera individual',
      permissionOverwrites: [
        { id: everyone, deny: [PermissionFlagsBits.ViewChannel] },
        { id: member.id, allow: listen, deny: [PermissionFlagsBits.Speak] },
        { id: client.user.id, allow: [...allow, PermissionFlagsBits.MoveMembers, PermissionFlagsBits.ManageChannels] },
        ...staffRoles.filter((id) => member.guild.roles.cache.has(id)).map((id) => ({ id, allow: [...allow, PermissionFlagsBits.MoveMembers] })),
      ],
    });
    store.setMeta(`${WAIT_PREFIX}${member.id}`, channel.id);
    return channel;
  }

  async function removeWaiting(userId) {
    const id = waitingOf(userId);
    if (!id) return;
    clearWaiting(userId);
    const channel = await client.channels.fetch(id).catch(() => null);
    await channel?.delete('Verificação: sala de espera encerrada').catch((error) => log.warn('Verificação: não apaguei a sala de espera:', error));
  }

  async function waitingMembers(guild) {
    const rows = [];
    for (const state of guild.voiceStates.cache.values()) {
      if (!state.channelId || !state.member) continue;
      if (waitingOf(state.member.id) === state.channelId) rows.push(state.member);
    }
    return rows;
  }

  async function dispatch() {
    if (dispatching) {
      dispatchAgain = true;
      return;
    }
    dispatching = true;
    try {
      const guild = await guildOf();
      const waiting = await waitingMembers(guild);
      if (!waiting.length || !settings.interviewChannelId || !settings.fiscalRoleId) return;
      const interview = await client.channels.fetch(settings.interviewChannelId).catch(() => null);
      if (!interview?.members) return;
      const fiscals = [...guild.voiceStates.cache.values()]
        .map((state) => state.member)
        .filter((member) => member && !member.user.bot && member.roles.cache.has(settings.fiscalRoleId) && member.voice.channelId);
      if (!fiscals.length) return;
      for (const fiscal of fiscals) {
        if (fiscal.voice.channelId !== interview.id) await fiscal.voice.setChannel(interview, 'Verificação: fiscal chamado para atender').catch((error) => log.warn('Verificação: não movi o fiscal:', error));
      }
      for (const member of waiting) {
        await member.voice.setChannel(interview, 'Verificação: atendimento').catch((error) => log.warn('Verificação: não movi o membro para o atendimento:', error));
      }
    } finally {
      dispatching = false;
      if (dispatchAgain) {
        dispatchAgain = false;
        dispatch().catch((error) => log.warn('Verificação:', error));
      }
    }
  }

  async function onVoice(oldState, newState) {
    const guildId = newState.guild?.id || oldState.guild?.id;
    if (guildId !== config.guildId) return;
    const member = newState.member || oldState.member;
    if (!member || member.user.bot) return;
    if (newState.channelId && newState.channelId !== oldState.channelId) {
      if (newState.channelId === settings.lobbyChannelId && settings.pendingRoleId && member.roles.cache.has(settings.pendingRoleId)) {
        const channel = await createWaiting(member, newState.channel);
        await member.voice.setChannel(channel, 'Verificação: sala de espera individual');
        await member.voice.setMute(true, 'Verificação: só ouve').catch((error) => log.warn('Verificação: não mutei no servidor:', error));
      }
      if (member.roles.cache.has(settings.fiscalRoleId) || waitingOf(member.id) === newState.channelId) await dispatch();
    }
    const left = oldState.channelId;
    if (left && left !== newState.channelId) {
      const mine = waitingOf(member.id);
      if (mine && mine === left) {
        const channel = await client.channels.fetch(left).catch(() => null);
        if (channel && channel.members.size === 0) await removeWaiting(member.id);
      }
    }
  }

  async function onApproved(member) {
    await dropWaitingRoles(member, 'Verificação juvenil aprovada').catch((error) => log.warn('Verificação: não tirei os cargos pendentes:', error));
    if (member.voice?.serverMute) await member.voice.setMute(false, 'Verificação juvenil aprovada').catch(() => null);
    const firstRoleId = config.xp?.firstRoleId;
    if (firstRoleId && !member.roles.cache.has(firstRoleId)) await member.roles.add(firstRoleId, 'Primeiro cargo: verificado').catch((error) => log.warn('Verificação: primeiro cargo não concedido:', error));
    const waitingId = waitingOf(member.id);
    if (member.voice?.channelId && settings.approvedChannelId) {
      const target = await client.channels.fetch(settings.approvedChannelId).catch(() => null);
      if (target?.members && member.voice.channelId !== target.id) {
        await member.voice.setChannel(target, 'Verificação juvenil aprovada').catch((error) => log.warn('Verificação: não movi o membro aprovado:', error));
      }
    }
    if (waitingId) await removeWaiting(member.id);
    const data = loadTrack();
    if (data[member.id]) {
      await dm(member.user, doneEmbed());
      delete data[member.id];
      saveTrack();
    }
  }

  async function onMemberUpdate(oldMember, newMember) {
    if (newMember.guild?.id !== config.guildId || !settings.minorRoleId) return;
    const had = oldMember.roles?.cache?.has(settings.minorRoleId);
    if (!had && newMember.roles.cache.has(settings.minorRoleId)) await onApproved(newMember);
  }

  async function setupLobby(guild) {
    const lobby = await client.channels.fetch(settings.lobbyChannelId).catch(() => null);
    if (!lobby?.permissionOverwrites || lobby.guildId !== config.guildId) throw new Error('Canal do lobby não encontrado.');
    const view = PermissionFlagsBits.ViewChannel;
    const join = [view, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak];
    const known = (id) => id && guild.roles.cache.has(id);
    const staffRoles = [...new Set([...(config.staffRoleIds || []), settings.fiscalRoleId].filter(known))];
    const edits = [[guild.roles.everyone.id, { ViewChannel: false }]];
    if (known(settings.pendingRoleId)) edits.push([settings.pendingRoleId, { ViewChannel: true, Connect: true, Speak: true }]);
    for (const id of [settings.minorRoleId, settings.adultRoleId].filter(known)) edits.push([id, { ViewChannel: false }]);
    for (const id of staffRoles) edits.push([id, { ViewChannel: true, Connect: true, Speak: true, MoveMembers: true }]);
    const hide = [settings.verifyChatChannelId].filter(Boolean);
    const hidden = [];
    for (const channelId of hide) {
      const verifyChat = await client.channels.fetch(channelId).catch(() => null);
      if (!verifyChat?.permissionOverwrites || verifyChat.guildId !== config.guildId) continue;
      for (const roleId of [settings.pendingRoleId, settings.reactedRoleId].filter(known)) await verifyChat.permissionOverwrites.edit(roleId, { ViewChannel: false }, { reason: 'Verificação: some do chat de verificação depois da reação' });
      hidden.push(channelId);
    }
    edits.push([client.user.id, { ViewChannel: true, Connect: true, Speak: true, MoveMembers: true, ManageChannels: true }]);
    for (const [id, options] of edits) await lobby.permissionOverwrites.edit(id, options, { reason: 'Verificação: permissões do lobby' });
    return { channelId: lobby.id, changed: edits.length, join: join.length, hidden };
  }

  async function onCommand(interaction) {
    const name = interaction.commandName;
    if (name === 'verify-setup') {
      if (!(await isStaff(interaction.user.id))) {
        await interaction.reply({ content: 'Só a Staff pode usar este comando. / Staff only.', flags: EPHEMERAL });
        return true;
      }
      await interaction.deferReply({ flags: EPHEMERAL });
      try {
        const result = await setupLobby(interaction.guild);
        await interaction.editReply({ content: `Lobby <#${result.channelId}> ajustado (${result.changed} permissões): só a Staff, o bot e quem tem o cargo pendente veem e entram; -18 e +18 verificados não veem mais.`, allowedMentions: { parse: [] } });
      } catch (error) {
        log.warn('Verificação: /verify-setup falhou:', error);
        await interaction.editReply(`Falhou: ${String(error.message || error).slice(0, 180)}. O bot precisa de Gerenciar Canais e de Gerenciar Permissões no lobby.`).catch(() => null);
      }
      return true;
    }
    if (name !== 'verify-approve' && name !== 'verify-reject') return false;
    const member = interaction.member;
    const allowed = (await isStaff(interaction.user.id)) || (settings.fiscalRoleId && member?.roles?.cache?.has(settings.fiscalRoleId));
    if (!allowed) {
      await interaction.reply({ content: 'Só a Staff pode usar este comando. / Staff only.', flags: EPHEMERAL });
      return true;
    }
    await interaction.deferReply({ flags: EPHEMERAL });
    const target = await interaction.guild.members.fetch(interaction.options.getUser('member', true).id).catch(() => null);
    if (!target) {
      await interaction.editReply('Membro não encontrado.');
      return true;
    }
    try {
      if (name === 'verify-approve') {
        if (target.roles.cache.has(settings.adultRoleId)) {
          await interaction.editReply('Este membro já é verificado +18.');
          return true;
        }
        await addVerified(target, settings.minorRoleId, `Verificação juvenil aprovada por ${interaction.user.tag}`);
        await onApproved(target);
        await interaction.editReply({ content: `Aprovado: <@${target.id}> recebeu os cargos de verificado.`, allowedMentions: { parse: [] } });
      } else {
        if (settings.pendingRoleId) await dropWaitingRoles(target, `Verificação recusada por ${interaction.user.tag}`).catch(() => null);
        await removeWaiting(target.id);
        const reason = interaction.options.getString('reason');
        await target.user.send({ embeds: [new EmbedBuilder().setColor(0xED4245).setTitle('🎷 RUSS │ VERIFICAÇÃO NÃO APROVADA • NOT APPROVED')
          .setDescription(`🇧🇷 Sua verificação não foi aprovada.${reason ? `\nMotivo: ${reason}` : ''}\n\n🇺🇸 Your verification was not approved.${reason ? `\nReason: ${reason}` : ''}`)] }).catch(() => null);
        await interaction.editReply({ content: `Recusado: <@${target.id}> perdeu o acesso à fila de espera.`, allowedMentions: { parse: [] } });
      }
    } catch (error) {
      log.warn('Verificação: comando falhou:', error);
      await interaction.editReply(`Falhou: ${String(error.message || error).slice(0, 180)}`).catch(() => null);
    }
    return true;
  }

  function status() {
    return { tracked: Object.keys(loadTrack()).length, enabled: settings.enabled };
  }

  function attach() {
    if (!settings.enabled) return;
    client.on(Events.GuildMemberAdd, (member) => {
      if (member.guild?.id === config.guildId && !member.user.bot) track(member.id);
    });
    client.on(Events.GuildMemberRemove, (member) => {
      const data = loadTrack();
      if (data[member.id]) {
        delete data[member.id];
        saveTrack();
      }
      removeWaiting(member.id).catch(() => null);
    });
    client.on(Events.MessageReactionAdd, (reaction, user) => onVerifyReaction(reaction, user, true));
    client.on(Events.MessageReactionRemove, (reaction, user) => onVerifyReaction(reaction, user, false));
    client.on(Events.VoiceStateUpdate, (oldState, newState) => onVoice(oldState, newState).catch((error) => log.warn('Verificação (voz):', error)));
    client.on(Events.GuildMemberUpdate, (oldMember, newMember) => onMemberUpdate(oldMember, newMember).catch((error) => log.warn('Verificação (cargos):', error)));
    client.on(Events.InteractionCreate, (interaction) => {
      if (interaction.isChatInputCommand?.()) onCommand(interaction).catch((error) => log.warn('Verificação (comando):', error));
    });
  }

  function start() {
    if (!settings.enabled) return;
    timer = setInterval(() => checkReminders().catch((error) => log.warn('Verificação (lembretes):', error)), TICK_MS);
    timer.unref?.();
  }

  const stop = () => clearInterval(timer);

  return { attach, start, stop, status, checkReminders, onVerifyReaction, onVoice, onMemberUpdate, onApproved, onCommand, dispatch, track, reminderEmbed, setupLobby };
}

module.exports = { createVerification };
