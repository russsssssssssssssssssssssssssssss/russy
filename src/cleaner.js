const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, Events, MessageFlags } = require('discord.js');

const EPHEMERAL = MessageFlags.Ephemeral;
const BUTTON = 'clean:bot:';
const MAX_PURGE = 1000;
const BULK_LIMIT_MS = 13 * 86_400_000;
const TEXT_TYPES = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread]);

function createCleaner({ client, config, isStaff, logs, log, now = Date.now }) {
  async function guildOf() {
    return client.guilds.fetch(config.guildId);
  }

  async function isOwner(userId) {
    if (!config.ownerRoleId) return false;
    const guild = await guildOf();
    const member = await guild.members.fetch(userId).catch(() => null);
    return Boolean(member?.roles?.cache?.has(config.ownerRoleId));
  }

  async function sweep(channel, { limit, match }) {
    let removed = 0;
    let scanned = 0;
    let before;
    while (scanned < limit) {
      const batch = await channel.messages.fetch({ limit: Math.min(100, limit - scanned), ...(before ? { before } : {}) });
      if (!batch.size) break;
      scanned += batch.size;
      before = batch.last().id;
      const picked = [...batch.values()].filter((message) => !message.pinned && match(message));
      const recent = picked.filter((message) => now() - message.createdTimestamp < BULK_LIMIT_MS);
      const old = picked.filter((message) => !recent.includes(message));
      if (recent.length > 1) removed += (await channel.bulkDelete(recent, true).catch(() => new Map())).size;
      else for (const message of recent) removed += await message.delete().then(() => 1).catch(() => 0);
      for (const message of old) removed += await message.delete().then(() => 1).catch(() => 0);
      if (batch.size < 100) break;
    }
    return { removed, scanned };
  }

  async function purge(interaction) {
    await interaction.deferReply({ flags: EPHEMERAL });
    if (!(await isStaff(interaction.user.id))) return interaction.editReply({ content: 'Somente a Staff pode usar isso.' });
    const amount = Math.floor(interaction.options.getInteger('amount'));
    if (!(amount >= 1 && amount <= MAX_PURGE)) return interaction.editReply({ content: `Escolha de 1 a ${MAX_PURGE} mensagens.` });
    const channel = interaction.channel || await client.channels.fetch(interaction.channelId).catch(() => null);
    if (!channel?.messages?.fetch || channel.guildId !== config.guildId) return interaction.editReply({ content: 'Use em um canal de texto do servidor.' });
    const target = interaction.options.getUser?.('membro') || null;
    const match = target ? (message) => message.author?.id === target.id : () => true;
    const { removed } = await sweep(channel, { limit: amount, match });
    await logs?.moderation({ label: 'Limpeza de mensagens', targetId: target?.id || interaction.user.id, actorId: interaction.user.id, reason: `${removed} mensagens apagadas em <#${channel.id}>`, verb: 'limpou', detail: {} }).catch((error) => log.warn('Log da limpeza falhou:', error));
    return interaction.editReply({ content: removed ? `${removed} mensagens apagadas${target ? ` de <@${target.id}>` : ''}. Mensagens fixadas ficam.` : 'Nada para apagar nesse intervalo.', allowedMentions: { parse: [] } });
  }

  async function askCleanBot(interaction) {
    await interaction.deferReply({ flags: EPHEMERAL });
    if (!(await isOwner(interaction.user.id))) return interaction.editReply({ content: 'Somente Owners podem usar isso.' });
    const keep = interaction.options.getBoolean?.('keep_panels') ? '1' : '0';
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${BUTTON}apply:${interaction.user.id}:${keep}`).setLabel('Apagar tudo do bot').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`${BUTTON}cancel:${interaction.user.id}:${keep}`).setLabel('Cancelar').setStyle(ButtonStyle.Secondary),
    );
    const scope = keep === '1' ? 'Mensagens com botões (painéis, cards de aprovação, posts com curtir) ficam.' : 'Inclui painéis, cards de aprovação e posts com botão de curtir. Isso não pode ser desfeito.';
    return interaction.editReply({ content: `Apagar as mensagens do bot em todos os canais de texto do servidor (até 1000 mais recentes por canal)?\n${scope}`, components: [row] });
  }

  async function onButton(interaction) {
    if (!interaction.isButton() || !interaction.customId.startsWith(BUTTON) || interaction.guildId !== config.guildId) return;
    const [, , action, actorId, keep] = interaction.customId.split(':');
    if (interaction.user.id !== actorId || !(await isOwner(interaction.user.id))) {
      return interaction.reply({ content: 'Somente quem abriu este pedido, sendo Owner, pode usar estes botões.', flags: EPHEMERAL });
    }
    if (action === 'cancel') return interaction.update({ content: 'Cancelado. Nada foi apagado.', components: [] });
    await interaction.update({ content: 'Limpando. Pode levar alguns minutos.', components: [] });
    const guild = await guildOf();
    const channels = await guild.channels.fetch();
    const botId = client.user?.id;
    const match = (message) => message.author?.id === botId && !(keep === '1' && message.components?.length);
    let removed = 0;
    let touched = 0;
    for (const channel of channels.values()) {
      if (!channel || !TEXT_TYPES.has(channel.type) || !channel.messages?.fetch) continue;
      try {
        const result = await sweep(channel, { limit: MAX_PURGE, match });
        if (result.removed) touched += 1;
        removed += result.removed;
      } catch (error) {
        log.warn(`Limpeza do bot: #${channel.name} ignorado:`, error);
      }
    }
    await logs?.moderation({ label: 'Limpeza geral do bot', targetId: botId || actorId, actorId, reason: `${removed} mensagens em ${touched} canais`, verb: 'limpou', detail: {} }).catch(() => {});
    return interaction.editReply({ content: `${removed} mensagens do bot apagadas em ${touched} canais.`, components: [] });
  }

  async function onInteraction(interaction) {
    if (interaction.isButton?.()) return onButton(interaction);
    if (!interaction.isChatInputCommand?.() || interaction.guildId !== config.guildId) return undefined;
    if (interaction.commandName === 'purge') return purge(interaction);
    if (interaction.commandName === 'clean-bot') return askCleanBot(interaction);
    return undefined;
  }

  return {
    purge, askCleanBot, onButton, onInteraction,
    attach: () => client.on(Events.InteractionCreate, (interaction) => onInteraction(interaction).catch((error) => log.error('Limpeza:', error))),
  };
}

module.exports = { createCleaner };
