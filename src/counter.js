const path = require('node:path');
const { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, Events, MessageFlags, PermissionFlagsBits } = require('discord.js');

const TAG = 'RUSS-COUNTER';
const GOLD = 0xD4AF37;
const BANNER = { name: 'russ-contador.jpg', path: path.join(__dirname, '..', 'assets', 'banner-counter.jpg') };
const REFRESH_COOLDOWN_MS = 20_000;
const ALL = ['members', 'online', 'idle', 'dnd', 'offline', 'voice_humans'];
const LABELS = {
  members: 'Membros · Members',
  online: 'Online',
  idle: 'Ausentes · Idle',
  dnd: 'Ocupados · Busy',
  offline: 'Offline',
  voice_humans: 'Em chamadas · In voice',
};
const SQUARES = { online: '🟩', idle: '🟨', dnd: '🟥', offline: '⬛' };
const VOICE = new Set([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);
const MEMBER_FETCH_GAP_MS = 10 * 60_000;

function createCounter({ client, config, store, log, hasMembersIntent = false, now = Date.now }) {
  const settings = config.counter;
  const wanted = settings.indicators.filter((item) => ALL.includes(item));
  let lastEdit = 0;
  let lastMemberFetch = 0;
  let pending = null;
  let running = false;
  let rerun = false;
  let visibilityChecked = false;
  let timer = null;

  const bannerFile = () => new AttachmentBuilder(BANNER.path, { name: BANNER.name });
  const lastClick = new Map();

  const guildOf = async () => client.guilds.cache.get(config.guildId) || client.guilds.fetch(config.guildId);

  function includeVoice(guild, channel) {
    if (!channel || !VOICE.has(channel.type)) return false;
    if (settings.excludedChannelIds.includes(channel.id) || (channel.parentId && settings.excludedCategoryIds.includes(channel.parentId))) return false;
    if (settings.includePrivateVoice) return true;
    return Boolean(channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel));
  }

  async function loadMembers(guild) {
    if (!hasMembersIntent || guild.members.cache.size >= guild.memberCount || now() - lastMemberFetch < MEMBER_FETCH_GAP_MS) return;
    lastMemberFetch = now();
    await guild.members.fetch().catch((error) => log.warn('Contador: lista de membros indisponível:', error));
  }

  function compute(guild) {
    const total = Number.isFinite(guild.memberCount) ? guild.memberCount : null;
    const complete = hasMembersIntent && total !== null && guild.members.cache.size >= total;
    const values = { members: total, humans: null, bots: null, online: null, idle: null, dnd: null, offline: null, voice_humans: null, voice_bots: null };
    if (complete) {
      let bots = 0;
      const status = { online: 0, idle: 0, dnd: 0, offline: 0 };
      for (const member of guild.members.cache.values()) {
        if (member.user?.bot) bots += 1;
        const current = member.presence?.status;
        status[['online', 'idle', 'dnd'].includes(current) ? current : 'offline'] += 1;
      }
      values.bots = bots;
      values.humans = total - bots;
      if (settings.presences) Object.assign(values, status);
    }
    const people = new Set();
    const robots = new Set();
    let unknown = 0;
    for (const state of guild.voiceStates.cache.values()) {
      if (!state.channelId || !includeVoice(guild, state.channel || guild.channels.cache.get(state.channelId))) continue;
      const bot = state.member?.user?.bot;
      if (bot === undefined) unknown += 1;
      else (bot ? robots : people).add(state.id || state.member.id);
    }
    if (!unknown) {
      values.voice_humans = people.size;
      values.voice_bots = robots.size;
    }
    return { values, approximate: Boolean(guild.large) };
  }

  function payload(guild) {
    const { values, approximate } = compute(guild);
    const shown = (key) => {
      const value = key === 'members' && values.humans !== null && values.humans !== undefined ? values.humans : values[key];
      if (value === null || value === undefined) return '—';
      const presence = ['online', 'idle', 'dnd', 'offline'].includes(key);
      return `${presence && approximate ? '≈ ' : ''}${value.toLocaleString('pt-BR')}`;
    };
    const fields = wanted.map((key) => {
      const label = key === 'voice_humans' && settings.includePrivateVoice ? 'Em chamadas (todas) · In voice (all)' : LABELS[key];
      return { name: label, value: `**${shown(key)}**`, inline: true };
    });
    const notes = ['Ao vivo · Live'];
    if (approximate && wanted.some((key) => ['online', 'idle', 'dnd', 'offline'].includes(key))) notes.push('≈ estimado');
    if (fields.some((field) => field.value === '**—**')) notes.push('— indisponível');
    const embed = new EmbedBuilder().setColor(GOLD)
      .setAuthor({ name: 'RUSS · Estatísticas ao vivo / Live stats' })
      .addFields(fields)
      .setImage(`attachment://${BANNER.name}`)
      .setFooter({ text: notes.join(' · ') })
      .setTimestamp(new Date(now()));
    const members = values.humans ?? values.members;
    const live = ['online', 'idle', 'dnd'].map((key) => values[key]);
    if (members > 0 && live.every((value) => typeof value === 'number')) {
      const active = live.reduce((sum, value) => sum + value, 0);
      const percent = Math.min(100, Math.round((active / members) * 100));
      const keys = ['online', 'idle', 'dnd', 'offline'];
      const total = keys.reduce((sum, key) => sum + (values[key] || 0), 0) || 1;
      const cells = keys.map((key) => Math.round(((values[key] || 0) / total) * 16));
      while (cells.reduce((a, b) => a + b, 0) > 16) cells[cells.indexOf(Math.max(...cells))] -= 1;
      while (cells.reduce((a, b) => a + b, 0) < 16) cells[cells.indexOf(Math.max(...cells))] += 1;
      const bar = keys.map((key, index) => SQUARES[key].repeat(cells[index])).join('');
      embed.setDescription(`## ${approximate ? '≈ ' : ''}${active.toLocaleString('pt-BR')} ativos agora · active now\n\n${bar}\n-# **${percent}%** do servidor está ativo · of the server is active\n\u200b`);
    }
    const icon = guild.iconURL?.({ size: 128 });
    if (icon) embed.setThumbnail(icon);
    const buttons = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('counter:refresh').setStyle(ButtonStyle.Secondary).setLabel('Atualizar / Refresh'),
      new ButtonBuilder().setCustomId('counter:voice').setStyle(ButtonStyle.Primary).setLabel('Quem está em call / In voice'),
    );
    return { embeds: [embed], components: [buttons], allowedMentions: { parse: [] } };
  }

  async function findMessage(channel) {
    const id = store.getMeta('counter_message_id');
    if (id && store.getMeta('counter_channel_id') === channel.id) {
      try {
        return await channel.messages.fetch(id);
      } catch (error) {
        if (error?.code !== 10008 && !/inexistente|Unknown/i.test(String(error?.message))) throw error;
      }
    }
    try {
      const recent = await channel.messages.fetch({ limit: 50 });
      return [...recent.values()].find((message) => message.author?.id === client.user?.id && (message.embeds?.[0]?.footer?.text?.startsWith(TAG) || /Estat[ií]sticas/.test(message.embeds?.[0]?.title || ''))) || null;
    } catch {
      return null;
    }
  }

  async function ensureVisible(channel) {
    if (!settings.viewRoleId || !channel.permissionOverwrites?.edit) return;
    const role = channel.guild?.roles?.cache?.get(settings.viewRoleId);
    if (!role) return log.warn('Contador: cargo que deve ver o canal não encontrado (COUNTER_VIEW_ROLE_ID).');
    const everyone = channel.guild.roles.everyone;
    const hidden = channel.permissionOverwrites.cache?.get(everyone.id)?.deny?.has(PermissionFlagsBits.ViewChannel);
    if (!hidden) await channel.permissionOverwrites.edit(everyone, { ViewChannel: false }, { reason: 'Contador: só quem já se verificou vê o canal' }).catch((error) => log.warn('Contador: não consegui esconder o canal de quem não se verificou:', error));
    const current = channel.permissionOverwrites.cache?.get(role.id);
    const met = current?.allow?.has(PermissionFlagsBits.ViewChannel) && current?.allow?.has(PermissionFlagsBits.ReadMessageHistory) && current?.deny?.has(PermissionFlagsBits.SendMessages);
    if (met) return;
    await channel.permissionOverwrites.edit(role, { ViewChannel: true, ReadMessageHistory: true, SendMessages: false }, { reason: 'Contador: todos os membros podem ver o canal' })
      .catch((error) => log.warn('Contador: não consegui liberar o canal para o cargo de membros:', error));
  }

  async function pinOnce(message) {
    if (!settings.pin || store.getMeta('counter_pinned') === message.id) return;
    try {
      if (!message.pinned) await message.pin('Contador de estatísticas');
      store.setMeta('counter_pinned', message.id);
    } catch (error) {
      log.warn('Contador: não consegui fixar a mensagem (o bot precisa da permissão Fixar Mensagens ou Gerenciar Mensagens):', error);
    }
  }

  async function refreshNow() {
    if (!settings.channelId) return false;
    if (running) {
      rerun = true;
      return false;
    }
    running = true;
    try {
      const guild = await guildOf();
      const channel = await client.channels.fetch(settings.channelId).catch(() => null);
      if (!channel?.send || channel.guildId !== config.guildId) {
        log.warn('Contador: canal não encontrado ou fora do servidor configurado.');
        return false;
      }
      await loadMembers(guild);
      if (!visibilityChecked) {
        visibilityChecked = true;
        await ensureVisible(channel);
      }
      const body = payload(guild);
      const existing = await findMessage(channel);
      if (existing) {
        const hasBanner = existing.attachments?.some?.((item) => item.name === BANNER.name);
        await existing.edit(hasBanner ? body : { ...body, files: [bannerFile()], attachments: [] });
        store.setMeta('counter_channel_id', channel.id);
        store.setMeta('counter_message_id', existing.id);
        await pinOnce(existing);
      } else {
        const sent = await channel.send({ ...body, files: [bannerFile()] });
        store.setMeta('counter_channel_id', channel.id);
        store.setMeta('counter_message_id', sent.id);
        await pinOnce(sent);
      }
      lastEdit = now();
      return true;
    } catch (error) {
      log.warn('Contador não atualizado:', error);
      return false;
    } finally {
      running = false;
      if (rerun) {
        rerun = false;
        request();
      }
    }
  }

  function request() {
    if (pending || !settings.channelId) return;
    const wait = Math.max(5000, lastEdit + settings.minGapMs - now());
    pending = setTimeout(() => {
      pending = null;
      refreshNow();
    }, wait);
    pending.unref?.();
  }

  function attach() {
    const watch = (event) => client.on(event, (...args) => {
      const subject = args.at(-1);
      const guildId = subject?.guild?.id ?? subject?.guildId;
      if (!guildId || guildId === config.guildId) request();
    });
    for (const event of [Events.GuildMemberAdd, Events.GuildMemberRemove, Events.VoiceStateUpdate]) watch(event);
    if (settings.presences) watch(Events.PresenceUpdate);
    client.on(Events.InteractionCreate, (interaction) => { onInteraction(interaction).catch((error) => log.warn('Contador: botão falhou:', error)); });
  }

  async function voiceList(guild) {
    const rows = [];
    for (const channel of guild.channels?.cache?.values?.() || []) {
      if (!includeVoice(guild, channel)) continue;
      const people = [...(channel.members?.values?.() || [])].filter((member) => !member.user?.bot);
      if (people.length) rows.push(`**${channel.name}** · ${people.length}\n${people.slice(0, 15).map((member) => `<@${member.id}>`).join(' ')}${people.length > 15 ? ` +${people.length - 15}` : ''}`);
    }
    return rows.length ? rows.join('\n\n').slice(0, 1900) : 'Ninguém em call agora. / Nobody in voice right now.';
  }

  async function onInteraction(interaction) {
    if (!interaction.isButton?.() || !String(interaction.customId).startsWith('counter:') || interaction.guildId !== config.guildId) return;
    const guild = await guildOf();
    if (interaction.customId === 'counter:voice') {
      return interaction.reply({ content: await voiceList(guild), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
    }
    if (interaction.customId !== 'counter:refresh') return;
    const last = lastClick.get(interaction.user.id) || 0;
    if (now() - last < REFRESH_COOLDOWN_MS) {
      return interaction.reply({ content: 'Aguarde alguns segundos. / Wait a few seconds.', flags: MessageFlags.Ephemeral });
    }
    lastClick.set(interaction.user.id, now());
    await interaction.deferUpdate();
    await loadMembers(guild);
    await interaction.message.edit(payload(guild)).catch((error) => log.warn('Contador: atualização pelo botão falhou:', error));
  }

  async function start() {
    await refreshNow();
    timer = setInterval(request, settings.intervalMs);
    timer.unref?.();
  }

  function stop() {
    clearInterval(timer);
    clearTimeout(pending);
    pending = null;
  }

  return { compute, payload, refreshNow, request, attach, start, stop, onInteraction };
}

module.exports = { createCounter, ALL, TAG };
