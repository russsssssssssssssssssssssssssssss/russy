const { EmbedBuilder, Events, MessageFlags } = require('discord.js');
const { sendWithGif } = require('./gif');

const EPHEMERAL = MessageFlags.Ephemeral;
const GOLD = 0xD4AF37;
const MAX_DM_TARGETS = 20;
const COMMANDS = ['warn', 'pin', 'unpin', 'warn-dm'];

const clip = (value, size) => {
  const text = String(value ?? '');
  return text.length > size ? `${text.slice(0, size - 1)}…` : text;
};

function parseMessageRef(raw, guildId, fallbackChannelId) {
  const value = String(raw || '').trim();
  const link = value.match(/^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/channels\/([^/\s]+)\/(\d+)\/(\d+)\/?(?:\?.*)?$/);
  if (link) return link[1] === guildId ? { channelId: link[2], messageId: link[3] } : null;
  if (/^\d{5,25}$/.test(value) && fallbackChannelId) return { channelId: fallbackChannelId, messageId: value };
  return null;
}

function createAnnounce({ client, config, isStaff, logs, log, ephemeral = null }) {
  const settings = config.announce;

  async function channelOf(id) {
    const channel = await client.channels.fetch(id).catch(() => null);
    return channel && channel.guildId === config.guildId ? channel : null;
  }

  async function postNotice({ title, text, pin: shouldPin = false, roleId = null }) {
    const channel = await channelOf(settings.channelId);
    if (!channel?.send) return 'Canal de avisos não encontrado. Confira ANNOUNCE_CHANNEL_ID.';
    const embed = new EmbedBuilder().setColor(GOLD)
      .setTitle(clip(title, 250))
      .setDescription(clip(String(text).replace(/\\n/g, '\n'), 4000))
      .setFooter({ text: 'RUSS • Aviso / Notice' });
    const payload = { embeds: [embed], allowedMentions: roleId ? { roles: [roleId] } : { parse: [] } };
    if (roleId) payload.content = `<@&${roleId}>`;
    const sent = await channel.send(payload);
    let pinned = '';
    if (shouldPin) {
      try {
        await sent.pin();
        pinned = ' e fixado';
      } catch (error) {
        log.warn('Aviso: não consegui fixar:', error);
        pinned = ' (não consegui fixar: o bot precisa de Fixar Mensagens ou Gerenciar Mensagens)';
      }
    }
    return `Aviso postado${pinned} em <#${channel.id}>.`;
  }

  async function post(interaction) {
    return postNotice({
      title: interaction.options.getString('title', true),
      text: interaction.options.getString('text', true),
      pin: Boolean(interaction.options.getBoolean('pin')),
      roleId: interaction.options.getRole('mention')?.id || null,
    });
  }

  async function pin(interaction, shouldPin) {
    const fallback = interaction.options.getChannel('channel')?.id || interaction.channelId;
    const ref = parseMessageRef(interaction.options.getString('message', true), config.guildId, fallback);
    if (!ref) return 'Envie o link da mensagem (discord.com/channels/…) ou o ID dela.';
    const channel = await channelOf(ref.channelId);
    if (!channel?.messages) return 'Canal não encontrado neste servidor.';
    const message = await channel.messages.fetch(ref.messageId).catch(() => null);
    if (!message) return 'Mensagem não encontrada.';
    try {
      if (shouldPin) await message.pin();
      else await message.unpin();
    } catch (error) {
      log.warn('Aviso: fixar/desafixar falhou:', error);
      return `Não consegui ${shouldPin ? 'fixar' : 'desafixar'}: o bot precisa de Fixar Mensagens ou Gerenciar Mensagens em <#${channel.id}> (${clip(error.message || error, 80)}).`;
    }
    return `Mensagem ${shouldPin ? 'fixada' : 'desafixada'} em <#${channel.id}>.`;
  }

  const gifFor = (type) => {
    const list = { aviso: settings.warnGifs, mute: config.punish?.muteGifs, prisao: config.punish?.countdownGifs, liberdade: config.punish?.freedomGifs }[type] || [];
    return list[Math.floor(Math.random() * list.length)] || '';
  };

  async function sendDm(interaction) {
    const targets = new Map();
    for (let index = 1; index <= MAX_DM_TARGETS; index += 1) {
      const user = interaction.options.getUser(index === 1 ? 'member' : `member${index}`, index === 1);
      if (user) targets.set(user.id, user);
    }
    const type = interaction.options.getString('type') || 'aviso';
    const text = clip(String(interaction.options.getString('text', true)).replace(/\\n/g, '\n'), 1500);
    const body = ['**Mensagem da equipe RUSS / Message from the RUSS staff**', text].filter(Boolean).join('\n');
    const sent = [];
    const failed = [];
    for (const target of targets.values()) {
      if (target.bot) { failed.push(`<@${target.id}> (bot)`); continue; }
      try {
        const delivered = await sendWithGif(target, body, gifFor(type), { allowedMentions: { parse: [] } });
        ephemeral?.track(delivered);
        sent.push(`<@${target.id}>`);
      } catch (error) {
        log.warn('Aviso por DM falhou:', error);
        failed.push(`<@${target.id}> (DM fechada)`);
        continue;
      }
      await logs?.moderation({ label: 'Aviso por DM', targetId: target.id, actorId: interaction.user.id, reason: text, verb: 'avisou na DM', detail: { type } }).catch((error) => log.warn('Log do aviso por DM falhou:', error));
    }
    const lines = [];
    if (sent.length) lines.push(`Aviso enviado na DM de ${sent.length}: ${sent.join(' ')}`);
    if (failed.length) lines.push(`Não enviado para ${failed.length}: ${failed.join(' ')}`);
    return lines.join('\n') || 'Nenhum destinatário.';
  }

  async function onCommand(interaction) {
    if (!interaction.isChatInputCommand() || !COMMANDS.includes(interaction.commandName) || interaction.guildId !== config.guildId) return;
    await interaction.deferReply({ flags: EPHEMERAL });
    if (!(await isStaff(interaction.user.id))) return interaction.editReply({ content: 'Somente a Staff pode usar isso.' });
    try {
      const content = interaction.commandName === 'warn' ? await post(interaction) : interaction.commandName === 'warn-dm' ? await sendDm(interaction) : await pin(interaction, interaction.commandName === 'pin');
      return await interaction.editReply({ content, allowedMentions: { parse: [] } });
    } catch (error) {
      log.error('Aviso:', error);
      return interaction.editReply({ content: `Não consegui executar: ${clip(error.message || error, 200)}` });
    }
  }

  return {
    postNotice,
    onCommand,
    attach: () => client.on(Events.InteractionCreate, (interaction) => onCommand(interaction).catch((error) => log.error('Aviso:', error))),
  };
}

module.exports = { createAnnounce, parseMessageRef };
