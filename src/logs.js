const { AuditLogEvent, ChannelType, EmbedBuilder, Events } = require('discord.js');
const { createMoreHandlers } = require('./logsMore');

const COLORS = { red: 0xE74C3C, green: 0x2ECC71, blue: 0x5B9BF5, gold: 0xD4AF37, purple: 0x9B59B6, grey: 0x95A5A6 };
const cut = (value, size = 1000) => {
  const text = String(value ?? '');
  return text.length > size ? `${text.slice(0, size - 1)}…` : text;
};
const stamp = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;

const EVENT_KEYS = {
  messageDelete: 'Mensagem apagada', messageEdit: 'Mensagem editada', memberJoin: 'Entrada de membro', memberLeave: 'Saída ou expulsão de membro', roleChange: 'Cargos alterados',
  nickname: 'Apelido alterado', timeout: 'Mute (castigo)', ban: 'Banimento', unban: 'Desbanimento', voice: 'Atividade em call',
  botAdd: 'Bot adicionado', channelChange: 'Canais criados, apagados ou alterados', automod: 'AutoMod do Discord', emojiChange: 'Emojis', scheduledEvent: 'Eventos agendados',
  inviteChange: 'Convites criados ou removidos', pollVote: 'Votos em enquetes', roleEdit: 'Cargos criados, apagados ou alterados', stage: 'Palcos', serverUpdate: 'Configurações do servidor',
  stickerChange: 'Figurinhas', soundboardChange: 'Sons do soundboard', threadChange: 'Tópicos (threads)', userUpdate: 'Perfil de usuário', webhookChange: 'Webhooks',
};
const CHANNEL_NAMES = {
  botAdd: 'bot-add-logs', channels: 'channels-logs', automod: 'discord-automod-logs', emoji: 'emoji-logs', events: 'events-logs', invites: 'invites-logs',
  messages: 'messages-logs', polls: 'polls-logs', roles: 'roles-logs', stage: 'stage-logs', server: 'server-logs', stickers: 'stickers-logs',
  soundboard: 'soundboard-logs', threads: 'threads-logs', users: 'users-logs', members: 'users-logs', voice: 'voice-logs', webhooks: 'webhooks-logs', moderation: 'moderation-logs',
};
const TYPE_META = 'log_types_v1';
const slug = (name) => String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const EVENT_ID = /^\d{5,25}$/;
const EVENTS_META = 'log_events_v1';

function parseEventLines(input) {
  const out = { defaultChannelId: '', events: {} };
  for (const raw of String(input || '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const match = line.match(/^(\S+)\s+(on|off)(?:\s+(\d{5,25}))?$/i);
    if (!match || !EVENT_KEYS[match[1]]) throw new Error(`Linha de evento inválida: "${line.slice(0, 60)}". Use: evento on|off [IDdoCanal]. Eventos: ${Object.keys(EVENT_KEYS).join(', ')}.`);
    out.events[match[1]] = { enabled: match[2].toLowerCase() === 'on', channelId: match[3] || '' };
  }
  return out;
}

const eventsToText = (settings) => Object.keys(EVENT_KEYS).map((key) => {
  const rule = settings.events?.[key] || {};
  return `${key} ${rule.enabled === false ? 'off' : 'on'}${rule.channelId ? ` ${rule.channelId}` : ''}`;
}).join('\n');

function createLogs({ client, config, log, store = null, skipChannel = () => false }) {
  const cache = new Map();
  const discovered = new Map();
  const report = {};

  function typeOverrides() {
    try {
      const saved = JSON.parse(store?.getMeta(TYPE_META) || '{}') || {};
      const out = {};
      for (const type of Object.keys(CHANNEL_NAMES)) if (EVENT_ID.test(String(saved.channels?.[type] || ''))) out[type] = String(saved.channels[type]);
      return out;
    } catch {
      return {};
    }
  }

  function saveTypeOverrides(channels = {}) {
    const clean = {};
    for (const [type, id] of Object.entries(channels)) {
      if (!CHANNEL_NAMES[type]) throw new Error(`Tipo de registro desconhecido: ${type}.`);
      const value = String(id || '').trim();
      if (value && !EVENT_ID.test(value)) throw new Error(`ID de canal inválido em ${type}.`);
      if (value) clean[type] = value;
    }
    store?.setMeta(TYPE_META, JSON.stringify({ channels: clean }));
    return clean;
  }

  function discover(guild) {
    discovered.clear();
    for (const key of Object.keys(report)) delete report[key];
    const textual = [...(guild?.channels?.cache?.values?.() || [])].filter((channel) => channel.isTextBased?.() && !channel.isThread?.());
    for (const [type, wanted] of Object.entries(CHANNEL_NAMES)) {
      const hits = textual.filter((channel) => { const name = slug(channel.name); return name === wanted || name.endsWith(`-${wanted}`); });
      if (hits.length === 1) {
        discovered.set(type, hits[0].id);
        report[type] = { status: 'found', id: hits[0].id, name: hits[0].name };
      } else {
        report[type] = { status: hits.length ? 'ambiguous' : 'missing', wanted, count: hits.length };
      }
    }
    return { ...report };
  }

  function eventSettings() {
    try {
      const saved = JSON.parse(store?.getMeta(EVENTS_META) || '{}') || {};
      const defaultChannelId = EVENT_ID.test(String(saved.defaultChannelId || '')) ? String(saved.defaultChannelId) : '';
      const events = {};
      for (const [key, rule] of Object.entries(saved.events || {})) {
        if (EVENT_KEYS[key]) events[key] = { enabled: rule?.enabled !== false, channelId: EVENT_ID.test(String(rule?.channelId || '')) ? String(rule.channelId) : '' };
      }
      return { defaultChannelId, events };
    } catch {
      return { defaultChannelId: '', events: {} };
    }
  }

  function saveEventSettings({ defaultChannelId = '', events = {} }) {
    const channel = String(defaultChannelId || '').trim();
    if (channel && !EVENT_ID.test(channel)) throw new Error('ID do canal padrão inválido.');
    const clean = {};
    for (const [key, rule] of Object.entries(events)) {
      if (!EVENT_KEYS[key]) throw new Error(`Evento desconhecido: ${key}.`);
      const target = String(rule.channelId || '').trim();
      if (target && !EVENT_ID.test(target)) throw new Error(`ID de canal inválido em ${key}.`);
      clean[key] = { enabled: rule.enabled !== false, channelId: target };
    }
    store?.setMeta(EVENTS_META, JSON.stringify({ defaultChannelId: channel, events: clean }));
    return { defaultChannelId: channel, events: clean };
  }

  const baseTarget = (type) => typeOverrides()[type] || config.logChannels?.[type] || (type === 'moderation' ? config.logChannelId : '') || discovered.get(type) || '';
  const targetId = (type, eventKey) => {
    const rules = eventSettings();
    const rule = eventKey ? rules.events[eventKey] : null;
    if (rule && rule.enabled === false) return null;
    return rule?.channelId || baseTarget(type) || (type === 'roles' ? baseTarget('moderation') : '') || rules.defaultChannelId || null;
  };
  const logIds = () => new Set([config.logChannelId, ...Object.values(config.logChannels || {}), ...discovered.values(), ...Object.values(typeOverrides())].filter(Boolean));

  async function send(type, embed, eventKey = null) {
    const id = targetId(type, eventKey);
    if (!id) return false;
    try {
      let channel = cache.get(id);
      if (!channel) {
        channel = await client.channels.fetch(id);
        cache.set(id, channel);
      }
      await channel.send({ embeds: [embed.setTimestamp()], allowedMentions: { parse: [] } });
      return true;
    } catch (error) {
      cache.delete(id);
      log.warn(`Log ${type} não enviado:`, error);
      return false;
    }
  }

  const embed = (color, title) => new EmbedBuilder().setColor(color).setTitle(title);
  const who = (user) => (user ? `<@${user.id}> (${user.tag || user.username || user.id})\n\`${user.id}\`` : '—');

  async function auditEntry(guild, type, targetUserId) {
    try {
      const logs = await guild.fetchAuditLogs({ type, limit: 5 });
      return logs.entries.find((entry) => entry.target?.id === targetUserId && Date.now() - entry.createdTimestamp < 15_000) || null;
    } catch {
      return null;
    }
  }

  const more = createMoreHandlers({ config, send, embed, who, auditEntry, cut, stamp, colors: COLORS, skipChannel });

  const handlers = {
    [Events.MessageDelete]: async (message) => {
      if (!message.guild || message.guildId !== config.guildId || message.author?.bot || logIds().has(message.channelId)) return;
      const e = embed(COLORS.red, '🗑️ Mensagem apagada')
        .addFields({ name: 'Autor', value: who(message.author), inline: true }, { name: 'Canal', value: `<#${message.channelId}>`, inline: true });
      e.setDescription(message.content ? cut(message.content, 3500) : '*conteúdo indisponível (mensagem antiga ou sem a permissão de ler conteúdo)*');
      if (message.attachments?.size) e.addFields({ name: 'Anexos', value: cut([...message.attachments.values()].map((item) => item.name).join(', '), 500) });
      await send('messages', e, 'messageDelete');
    },
    [Events.MessageBulkDelete]: async (messages, channel) => {
      if (channel.guildId !== config.guildId || logIds().has(channel.id)) return;
      await send('messages', embed(COLORS.red, '🗑️ Limpeza em massa').setDescription(`**${messages.size}** mensagens apagadas em <#${channel.id}>.`), 'messageDelete');
    },
    [Events.MessageUpdate]: async (before, after) => {
      if (!after.guild || after.guildId !== config.guildId || after.author?.bot || logIds().has(after.channelId)) return;
      if (before.content === after.content || (!before.content && !after.content)) return;
      const e = embed(COLORS.blue, '✏️ Mensagem editada')
        .addFields({ name: 'Autor', value: who(after.author), inline: true }, { name: 'Canal', value: `<#${after.channelId}>`, inline: true },
          { name: 'Antes', value: before.content ? cut(before.content) : '*indisponível*' }, { name: 'Depois', value: cut(after.content || '*vazio*') },
          { name: 'Ir para a mensagem', value: after.url || '—' });
      await send('messages', e, 'messageEdit');
    },
    [Events.GuildMemberAdd]: async (member) => {
      if (member.guild.id !== config.guildId) return;
      if (member.user?.bot) await more.onBotAdd(member).catch((error) => log.warn('Log de bot adicionado falhou:', error));
      await send('members', embed(COLORS.green, '📥 Membro entrou').setDescription(who(member.user))
        .addFields({ name: 'Conta criada', value: stamp(member.user.createdTimestamp), inline: true }, { name: 'Membros', value: String(member.guild.memberCount), inline: true }), 'memberJoin');
    },
    [Events.GuildMemberRemove]: async (member) => {
      if (member.guild.id !== config.guildId) return;
      const kick = await auditEntry(member.guild, AuditLogEvent.MemberKick, member.id);
      const roles = member.roles?.cache ? [...member.roles.cache.values()].filter((role) => role.id !== member.guild.id).map((role) => `<@&${role.id}>`).join(' ') : '';
      const e = embed(kick ? COLORS.red : COLORS.grey, kick ? '👢 Membro expulso' : '📤 Membro saiu').setDescription(who(member.user))
        .addFields({ name: 'Entrou', value: member.joinedTimestamp ? stamp(member.joinedTimestamp) : '—', inline: true });
      if (roles) e.addFields({ name: 'Cargos', value: cut(roles, 900) });
      if (kick) e.addFields({ name: 'Por', value: who(kick.executor), inline: true }, { name: 'Motivo', value: cut(kick.reason || 'Sem motivo', 500) });
      await send(kick ? 'moderation' : 'members', e, 'memberLeave');
    },
    [Events.GuildMemberUpdate]: async (before, after) => {
      if (after.guild.id !== config.guildId) return;
      const added = [...after.roles.cache.keys()].filter((id) => !before.roles.cache.has(id));
      const removed = [...before.roles.cache.keys()].filter((id) => !after.roles.cache.has(id));
      if (added.length || removed.length) {
        const e = embed(COLORS.purple, '🎭 Cargos alterados').setDescription(who(after.user));
        if (added.length) e.addFields({ name: 'Adicionados', value: added.map((id) => `<@&${id}>`).join(' ') });
        if (removed.length) e.addFields({ name: 'Removidos', value: removed.map((id) => `<@&${id}>`).join(' ') });
        await send('roles', e, 'roleChange');
      }
      if (before.nickname !== after.nickname) {
        await send('moderation', embed(COLORS.purple, '🏷️ Apelido alterado').setDescription(who(after.user))
          .addFields({ name: 'Antes', value: before.nickname || '*nenhum*', inline: true }, { name: 'Depois', value: after.nickname || '*nenhum*', inline: true }), 'nickname');
      }
      if (before.communicationDisabledUntilTimestamp !== after.communicationDisabledUntilTimestamp) {
        const until = after.communicationDisabledUntilTimestamp;
        await send('moderation', embed(until && until > Date.now() ? COLORS.red : COLORS.green, until && until > Date.now() ? '🔇 Membro mutado (castigo)' : '🔊 Mute removido')
          .setDescription(who(after.user)).addFields(...(until && until > Date.now() ? [{ name: 'Até', value: `<t:${Math.floor(until / 1000)}:F>` }] : [])), 'timeout');
      }
    },
    [Events.GuildBanAdd]: async (ban) => {
      if (ban.guild.id !== config.guildId) return;
      const entry = await auditEntry(ban.guild, AuditLogEvent.MemberBanAdd, ban.user.id);
      await send('moderation', embed(COLORS.red, '🔨 Membro banido').setDescription(who(ban.user))
        .addFields({ name: 'Por', value: entry ? who(entry.executor) : '—', inline: true }, { name: 'Motivo', value: cut(ban.reason || entry?.reason || 'Sem motivo', 500) }), 'ban');
    },
    [Events.GuildBanRemove]: async (ban) => {
      if (ban.guild.id !== config.guildId) return;
      await send('moderation', embed(COLORS.green, '♻️ Banimento removido').setDescription(who(ban.user)), 'unban');
    },
    [Events.VoiceStateUpdate]: async (before, after) => {
      if (after.guild.id !== config.guildId || after.member?.user?.bot) return;
      const user = after.member?.user;
      const lobby = config.randomCallId;
      if (before.channelId !== after.channelId) {
        if (after.channelId === lobby) return;
        const fromLobby = before.channelId === lobby;
        const text = !before.channelId || fromLobby ? `entrou em <#${after.channelId}>${fromLobby ? ' (Jazz Roulette 🎲)' : ''}`
          : !after.channelId ? `saiu de <#${before.channelId}>` : `foi de <#${before.channelId}> para <#${after.channelId}>`;
        await send('voice', embed(!after.channelId ? COLORS.grey : COLORS.green, '🎙️ Voz').setDescription(`${who(user)}\n${text}`), 'voice');
        return;
      }
      const changes = [];
      if (before.serverMute !== after.serverMute) changes.push(after.serverMute ? '🔇 silenciado pela Staff' : '🔊 liberado pela Staff');
      if (before.serverDeaf !== after.serverDeaf) changes.push(after.serverDeaf ? '🙉 ensurdecido pela Staff' : '👂 liberado de ensurdecer');
      if (before.streaming !== after.streaming) changes.push(after.streaming ? '📺 começou transmissão' : '📺 encerrou transmissão');
      if (after.channel?.type === ChannelType.GuildStageVoice && before.suppress !== after.suppress) changes.push(after.suppress ? '🎤 voltou para a plateia' : '🎤 subiu ao palco');
      if (changes.length) await send('voice', embed(COLORS.blue, '🎙️ Voz').setDescription(`${who(user)}\n${changes.join('\n')} em <#${after.channelId}>`), 'voice');
    },
  };

  Object.assign(handlers, more.handlers);

  const span = (ms) => {
    const minutes = Math.max(1, Math.round(ms / 60_000));
    const parts = [[Math.floor(minutes / 10080), 'sem'], [Math.floor((minutes % 10080) / 1440), 'd'], [Math.floor((minutes % 1440) / 60), 'h'], [minutes % 60, 'min']];
    return parts.filter(([value]) => value > 0).map(([value, unit]) => `${value}${unit}`).join(' ');
  };

  const VERB_COLORS = [[/^(prendeu|mutou|baniu|expulsou)/, COLORS.red], [/^(liberou|desmutou)/, COLORS.green], [/^avisou/, COLORS.blue]];

  async function moderation({ label, targetId: target, actorId, reason, detail = {}, verb, durationMs }) {
    const botId = client.user?.id;
    const system = actorId === 'sistema';
    const automatic = system || (botId && actorId === botId);
    const actor = system ? 'O sistema' : automatic ? 'O bot' : `Moderador <@${actorId}>`;
    const color = (VERB_COLORS.find(([pattern]) => verb && pattern.test(verb)) || [null, COLORS.gold])[1];
    const e = embed(color, label);
    const lines = [];
    const why = reason && String(reason).trim() ? cut(String(reason).trim(), 400) : '';
    if (verb) {
      const time = durationMs === undefined ? '' : durationMs ? ` por **${span(durationMs)}**` : ' por **tempo indeterminado**';
      lines.push(`${actor} **${verb}** <@${target}>${time}.`);
    } else {
      lines.push(`Membro: <@${target}>`);
      lines.push(automatic ? 'Registrado automaticamente pelo bot.' : `Por: <@${actorId}>`);
    }
    if (why) lines.push(`Motivo: ${why}`);
    e.setDescription(lines.join('\n'));
    if (detail.minutes) e.addFields({ name: 'Duração', value: `${detail.minutes} min`, inline: true });
    if (detail.channelId) e.addFields({ name: 'Destino', value: `<#${detail.channelId}>`, inline: true });
    e.setFooter({ text: `RUSS • Moderação • ID ${target}` });
    return send('moderation', e);
  }

  async function notice({ type = 'music', title, description }) {
    return send(type, embed(COLORS.blue, title).setDescription(cut(description, 3500)).setFooter({ text: 'RUSS • Painel' }));
  }

  function attach() {
    for (const [event, handler] of Object.entries(handlers)) {
      client.on(event, (...args) => handler(...args).catch((error) => log.warn(`Log ${event} falhou:`, error)));
    }
  }

  return { attach, moderation, notice, send, handlers, eventSettings, saveEventSettings, discover, report: () => ({ ...report }), typeOverrides, saveTypeOverrides, channelNames: CHANNEL_NAMES };
}

module.exports = { createLogs, EVENT_KEYS, CHANNEL_NAMES, parseEventLines, eventsToText };
