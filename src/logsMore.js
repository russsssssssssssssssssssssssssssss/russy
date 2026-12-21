const { AuditLogEvent, ChannelType, Events } = require('discord.js');

const KIND_NAMES = new Map([
  [ChannelType.GuildText, 'texto'], [ChannelType.GuildVoice, 'voz'], [ChannelType.GuildCategory, 'categoria'], [ChannelType.GuildAnnouncement, 'avisos'],
  [ChannelType.GuildStageVoice, 'palco'], [ChannelType.GuildForum, 'fórum'], [ChannelType.GuildMedia, 'mídia'],
]);

function createMoreHandlers({ config, send, embed, who, auditEntry, cut, stamp, colors, skipChannel = () => false }) {
  const guildOk = (guild) => Boolean(guild) && guild.id === config.guildId;
  const by = (entry) => (entry?.executor ? `<@${entry.executor.id}>` : '—');
  const value = (item) => (item === null || item === undefined || item === '' ? '*nenhum*' : String(item));

  function changes(pairs) {
    return pairs.filter(([, before, after]) => before !== after).map(([name, before, after]) => `**${name}:** ${cut(value(before), 120)} → ${cut(value(after), 120)}`);
  }

  async function guildEntry(guild, type, targetId) {
    return auditEntry(guild, type, targetId);
  }

  const handlers = {
    [Events.ChannelCreate]: async (channel) => {
      if (!guildOk(channel.guild) || channel.isThread?.() || skipChannel(channel)) return;
      const entry = await guildEntry(channel.guild, AuditLogEvent.ChannelCreate, channel.id);
      await send('channels', embed(colors.green, 'Canal criado').setDescription(`<#${channel.id}> (${cut(channel.name, 100)})`)
        .addFields({ name: 'Tipo', value: KIND_NAMES.get(channel.type) || String(channel.type), inline: true }, { name: 'Por', value: by(entry), inline: true }), 'channelChange');
    },
    [Events.ChannelDelete]: async (channel) => {
      if (!guildOk(channel.guild) || channel.isThread?.() || skipChannel(channel)) return;
      const entry = await guildEntry(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
      await send('channels', embed(colors.red, 'Canal apagado').setDescription(`**${cut(channel.name, 100)}** (\`${channel.id}\`)`)
        .addFields({ name: 'Tipo', value: KIND_NAMES.get(channel.type) || String(channel.type), inline: true }, { name: 'Por', value: by(entry), inline: true }), 'channelChange');
    },
    [Events.ChannelUpdate]: async (before, after) => {
      if (!guildOk(after.guild) || after.isThread?.() || skipChannel(after)) return;
      const list = changes([
        ['Nome', before.name, after.name], ['Tópico', before.topic, after.topic], ['NSFW', before.nsfw, after.nsfw],
        ['Modo lento (s)', before.rateLimitPerUser, after.rateLimitPerUser], ['Categoria', before.parentId, after.parentId],
        ['Limite de usuários', before.userLimit, after.userLimit], ['Bitrate', before.bitrate, after.bitrate],
      ]);
      const beforePerms = before.permissionOverwrites?.cache?.size;
      const afterPerms = after.permissionOverwrites?.cache?.size;
      if (beforePerms !== undefined && beforePerms !== afterPerms) list.push(`**Permissões específicas:** ${beforePerms} → ${afterPerms}`);
      if (!list.length) return;
      const entry = await guildEntry(after.guild, AuditLogEvent.ChannelUpdate, after.id);
      await send('channels', embed(colors.blue, 'Canal alterado').setDescription(`<#${after.id}>\n${list.join('\n')}`).addFields({ name: 'Por', value: by(entry), inline: true }), 'channelChange');
    },
    [Events.GuildRoleCreate]: async (role) => {
      if (!guildOk(role.guild)) return;
      const entry = await guildEntry(role.guild, AuditLogEvent.RoleCreate, role.id);
      await send('roles', embed(colors.green, 'Cargo criado').setDescription(`<@&${role.id}> (${cut(role.name, 100)})`).addFields({ name: 'Por', value: by(entry), inline: true }), 'roleEdit');
    },
    [Events.GuildRoleDelete]: async (role) => {
      if (!guildOk(role.guild)) return;
      const entry = await guildEntry(role.guild, AuditLogEvent.RoleDelete, role.id);
      await send('roles', embed(colors.red, 'Cargo apagado').setDescription(`**${cut(role.name, 100)}** (\`${role.id}\`)`).addFields({ name: 'Por', value: by(entry), inline: true }), 'roleEdit');
    },
    [Events.GuildRoleUpdate]: async (before, after) => {
      if (!guildOk(after.guild)) return;
      const list = changes([
        ['Nome', before.name, after.name], ['Cor', before.hexColor, after.hexColor], ['Separado na lista', before.hoist, after.hoist],
        ['Mencionável', before.mentionable, after.mentionable], ['Permissões', before.permissions?.bitfield, after.permissions?.bitfield],
      ]);
      if (!list.length) return;
      const entry = await guildEntry(after.guild, AuditLogEvent.RoleUpdate, after.id);
      await send('roles', embed(colors.blue, 'Cargo alterado').setDescription(`<@&${after.id}>\n${list.join('\n')}`).addFields({ name: 'Por', value: by(entry), inline: true }), 'roleEdit');
    },
    [Events.GuildEmojiCreate]: async (emoji) => {
      if (!guildOk(emoji.guild)) return;
      const entry = await guildEntry(emoji.guild, AuditLogEvent.EmojiCreate, emoji.id);
      await send('emoji', embed(colors.green, 'Emoji criado').setDescription(`${emoji.toString?.() || ''} \`${cut(emoji.name, 60)}\``).addFields({ name: 'Por', value: by(entry), inline: true }), 'emojiChange');
    },
    [Events.GuildEmojiDelete]: async (emoji) => {
      if (!guildOk(emoji.guild)) return;
      const entry = await guildEntry(emoji.guild, AuditLogEvent.EmojiDelete, emoji.id);
      await send('emoji', embed(colors.red, 'Emoji apagado').setDescription(`\`${cut(emoji.name, 60)}\` (\`${emoji.id}\`)`).addFields({ name: 'Por', value: by(entry), inline: true }), 'emojiChange');
    },
    [Events.GuildEmojiUpdate]: async (before, after) => {
      if (!guildOk(after.guild) || before.name === after.name) return;
      const entry = await guildEntry(after.guild, AuditLogEvent.EmojiUpdate, after.id);
      await send('emoji', embed(colors.blue, 'Emoji renomeado').setDescription(`${after.toString?.() || ''} \`${cut(before.name, 60)}\` → \`${cut(after.name, 60)}\``).addFields({ name: 'Por', value: by(entry), inline: true }), 'emojiChange');
    },
    [Events.GuildStickerCreate]: async (sticker) => {
      if (!guildOk(sticker.guild)) return;
      const entry = await guildEntry(sticker.guild, AuditLogEvent.StickerCreate, sticker.id);
      await send('stickers', embed(colors.green, 'Figurinha criada').setDescription(`**${cut(sticker.name, 80)}**`).addFields({ name: 'Por', value: by(entry), inline: true }), 'stickerChange');
    },
    [Events.GuildStickerDelete]: async (sticker) => {
      if (!guildOk(sticker.guild)) return;
      const entry = await guildEntry(sticker.guild, AuditLogEvent.StickerDelete, sticker.id);
      await send('stickers', embed(colors.red, 'Figurinha apagada').setDescription(`**${cut(sticker.name, 80)}** (\`${sticker.id}\`)`).addFields({ name: 'Por', value: by(entry), inline: true }), 'stickerChange');
    },
    [Events.GuildStickerUpdate]: async (before, after) => {
      if (!guildOk(after.guild)) return;
      const list = changes([['Nome', before.name, after.name], ['Descrição', before.description, after.description], ['Tags', before.tags, after.tags]]);
      if (!list.length) return;
      const entry = await guildEntry(after.guild, AuditLogEvent.StickerUpdate, after.id);
      await send('stickers', embed(colors.blue, 'Figurinha alterada').setDescription(list.join('\n')).addFields({ name: 'Por', value: by(entry), inline: true }), 'stickerChange');
    },
    [Events.GuildSoundboardSoundCreate]: async (sound) => {
      if (!guildOk(sound.guild)) return;
      const entry = await guildEntry(sound.guild, AuditLogEvent.SoundboardSoundCreate, sound.soundId);
      await send('soundboard', embed(colors.green, 'Som criado').setDescription(`**${cut(sound.name, 80)}**`).addFields({ name: 'Por', value: by(entry), inline: true }), 'soundboardChange');
    },
    [Events.GuildSoundboardSoundDelete]: async (sound) => {
      if (!guildOk(sound.guild)) return;
      const entry = await guildEntry(sound.guild, AuditLogEvent.SoundboardSoundDelete, sound.soundId);
      await send('soundboard', embed(colors.red, 'Som apagado').setDescription(`**${cut(sound.name, 80)}**`).addFields({ name: 'Por', value: by(entry), inline: true }), 'soundboardChange');
    },
    [Events.GuildSoundboardSoundUpdate]: async (before, after) => {
      if (!guildOk(after.guild)) return;
      const list = changes([['Nome', before.name, after.name], ['Volume', before.volume, after.volume], ['Emoji', before.emoji?.name, after.emoji?.name]]);
      if (!list.length) return;
      const entry = await guildEntry(after.guild, AuditLogEvent.SoundboardSoundUpdate, after.soundId);
      await send('soundboard', embed(colors.blue, 'Som alterado').setDescription(list.join('\n')).addFields({ name: 'Por', value: by(entry), inline: true }), 'soundboardChange');
    },
    [Events.GuildScheduledEventCreate]: async (event) => {
      if (!guildOk(event.guild)) return;
      await send('events', embed(colors.green, 'Evento criado').setDescription(`**${cut(event.name, 100)}**\nInício: ${event.scheduledStartTimestamp ? `<t:${Math.floor(event.scheduledStartTimestamp / 1000)}:F>` : '—'}`)
        .addFields({ name: 'Criado por', value: event.creatorId ? `<@${event.creatorId}>` : '—', inline: true }), 'scheduledEvent');
    },
    [Events.GuildScheduledEventUpdate]: async (before, after) => {
      if (!guildOk(after.guild)) return;
      const list = changes([['Nome', before?.name, after.name], ['Descrição', before?.description, after.description], ['Situação', before?.status, after.status], ['Início', before?.scheduledStartTimestamp, after.scheduledStartTimestamp]]);
      if (!list.length) return;
      await send('events', embed(colors.blue, 'Evento alterado').setDescription(`**${cut(after.name, 100)}**\n${list.join('\n')}`), 'scheduledEvent');
    },
    [Events.GuildScheduledEventDelete]: async (event) => {
      if (!guildOk(event.guild)) return;
      await send('events', embed(colors.red, 'Evento apagado ou encerrado').setDescription(`**${cut(event.name, 100)}**`), 'scheduledEvent');
    },
    [Events.InviteCreate]: async (invite) => {
      if (!guildOk(invite.guild)) return;
      await send('invites', embed(colors.green, 'Convite criado').setDescription(`Código \`${invite.code}\` para <#${invite.channelId || invite.channel?.id}>`)
        .addFields({ name: 'Por', value: invite.inviter ? `<@${invite.inviter.id}>` : '—', inline: true }, { name: 'Usos máx.', value: invite.maxUses ? String(invite.maxUses) : 'ilimitado', inline: true },
          { name: 'Expira', value: invite.expiresTimestamp ? stamp(invite.expiresTimestamp) : 'nunca', inline: true }), 'inviteChange');
    },
    [Events.InviteDelete]: async (invite) => {
      if (!guildOk(invite.guild)) return;
      await send('invites', embed(colors.red, 'Convite removido').setDescription(`Código \`${invite.code}\``), 'inviteChange');
    },
    [Events.MessagePollVoteAdd]: async (answer, userId) => {
      const message = answer.poll?.message;
      if (message?.guildId && message.guildId !== config.guildId) return;
      await send('polls', embed(colors.blue, 'Voto em enquete').setDescription(`<@${userId}> votou em **${cut(answer.text, 100)}**\nEnquete: **${cut(answer.poll?.question?.text, 150)}**\n${message?.url || ''}`), 'pollVote');
    },
    [Events.MessagePollVoteRemove]: async (answer, userId) => {
      const message = answer.poll?.message;
      if (message?.guildId && message.guildId !== config.guildId) return;
      await send('polls', embed(colors.grey, 'Voto removido de enquete').setDescription(`<@${userId}> tirou o voto de **${cut(answer.text, 100)}**\nEnquete: **${cut(answer.poll?.question?.text, 150)}**\n${message?.url || ''}`), 'pollVote');
    },
    [Events.StageInstanceCreate]: async (stage) => {
      if (!guildOk(stage.guild)) return;
      await send('stage', embed(colors.green, 'Palco iniciado').setDescription(`<#${stage.channelId}>\nTópico: **${cut(stage.topic, 150)}**`), 'stage');
    },
    [Events.StageInstanceUpdate]: async (before, after) => {
      if (!guildOk(after.guild) || before?.topic === after.topic) return;
      await send('stage', embed(colors.blue, 'Palco alterado').setDescription(`<#${after.channelId}>\nTópico: ${cut(value(before?.topic), 100)} → ${cut(after.topic, 100)}`), 'stage');
    },
    [Events.StageInstanceDelete]: async (stage) => {
      if (!guildOk(stage.guild)) return;
      await send('stage', embed(colors.red, 'Palco encerrado').setDescription(`<#${stage.channelId}>\nTópico: **${cut(stage.topic, 150)}**`), 'stage');
    },
    [Events.GuildUpdate]: async (before, after) => {
      if (!guildOk(after)) return;
      const list = changes([
        ['Nome', before.name, after.name], ['Ícone', before.icon, after.icon], ['Banner', before.banner, after.banner],
        ['Canal AFK', before.afkChannelId, after.afkChannelId], ['Tempo AFK (s)', before.afkTimeout, after.afkTimeout],
        ['Verificação', before.verificationLevel, after.verificationLevel], ['Filtro de conteúdo', before.explicitContentFilter, after.explicitContentFilter],
        ['Canal de regras', before.rulesChannelId, after.rulesChannelId], ['Descrição', before.description, after.description], ['Dono', before.ownerId, after.ownerId],
      ]);
      if (!list.length) return;
      const entry = await guildEntry(after, AuditLogEvent.GuildUpdate, after.id);
      await send('server', embed(colors.gold, 'Servidor alterado').setDescription(list.join('\n')).addFields({ name: 'Por', value: by(entry), inline: true }), 'serverUpdate');
    },
    [Events.ThreadCreate]: async (thread) => {
      if (!guildOk(thread.guild)) return;
      await send('threads', embed(colors.green, 'Tópico criado').setDescription(`<#${thread.id}> em <#${thread.parentId}>`).addFields({ name: 'Por', value: thread.ownerId ? `<@${thread.ownerId}>` : '—', inline: true }), 'threadChange');
    },
    [Events.ThreadDelete]: async (thread) => {
      if (!guildOk(thread.guild)) return;
      await send('threads', embed(colors.red, 'Tópico apagado').setDescription(`**${cut(thread.name, 100)}** em <#${thread.parentId}>`), 'threadChange');
    },
    [Events.ThreadUpdate]: async (before, after) => {
      if (!guildOk(after.guild)) return;
      const list = changes([['Nome', before.name, after.name], ['Arquivado', before.archived, after.archived], ['Trancado', before.locked, after.locked], ['Modo lento (s)', before.rateLimitPerUser, after.rateLimitPerUser]]);
      if (!list.length) return;
      await send('threads', embed(colors.blue, 'Tópico alterado').setDescription(`<#${after.id}>\n${list.join('\n')}`), 'threadChange');
    },
    [Events.WebhooksUpdate]: async (channel) => {
      if (!guildOk(channel.guild)) return;
      let entry = null;
      for (const type of [AuditLogEvent.WebhookCreate, AuditLogEvent.WebhookUpdate, AuditLogEvent.WebhookDelete]) {
        try {
          const logs = await channel.guild.fetchAuditLogs({ type, limit: 3 });
          entry = logs.entries.find((item) => Date.now() - item.createdTimestamp < 15_000) || null;
        } catch {
          entry = null;
        }
        if (entry) {
          const label = type === AuditLogEvent.WebhookCreate ? 'criado' : type === AuditLogEvent.WebhookUpdate ? 'alterado' : 'removido';
          await send('webhooks', embed(colors.blue, `Webhook ${label}`).setDescription(`<#${channel.id}>`).addFields({ name: 'Por', value: by(entry), inline: true }), 'webhookChange');
          return;
        }
      }
      await send('webhooks', embed(colors.blue, 'Webhooks alterados').setDescription(`<#${channel.id}>`), 'webhookChange');
    },
    [Events.AutoModerationActionExecution]: async (execution) => {
      if (!guildOk(execution.guild)) return;
      const e = embed(colors.red, 'AutoMod do Discord agiu').setDescription(`<@${execution.userId}> em ${execution.channelId ? `<#${execution.channelId}>` : '—'}`)
        .addFields({ name: 'Regra', value: cut(execution.ruleName || String(execution.ruleId || '—'), 100), inline: true }, { name: 'Ação', value: String(execution.action?.type ?? '—'), inline: true });
      if (execution.matchedKeyword) e.addFields({ name: 'Palavra', value: cut(execution.matchedKeyword, 100), inline: true });
      if (execution.content) e.addFields({ name: 'Mensagem', value: cut(execution.content, 500) });
      await send('automod', e, 'automod');
    },
    [Events.UserUpdate]: async (before, after) => {
      const list = changes([['Usuário', before.username, after.username], ['Nome de exibição', before.globalName, after.globalName], ['Avatar', before.avatar, after.avatar]]);
      if (!list.length) return;
      await send('users', embed(colors.purple, 'Perfil alterado').setDescription(`${who(after)}\n${list.join('\n')}`), 'userUpdate');
    },
  };

  async function onBotAdd(member) {
    const entry = await guildEntry(member.guild, AuditLogEvent.BotAdd, member.id);
    await send('botAdd', embed(colors.gold, 'Bot adicionado').setDescription(who(member.user)).addFields({ name: 'Adicionado por', value: by(entry), inline: true }), 'botAdd');
  }

  return { handlers, onBotAdd };
}

module.exports = { createMoreHandlers };
