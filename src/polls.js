const { Events, MessageFlags } = require('discord.js');

const EPHEMERAL = MessageFlags.Ephemeral;
const COMMANDS = new Set(['poll-create', 'poll-end']);
const DENIED = 'Só quem tem os cargos autorizados pode fazer isso. / Authorized roles only.';
const clip = (value, size) => (String(value ?? '').length > size ? `${String(value).slice(0, size - 1)}…` : String(value ?? ''));

function parseOptions(input) {
  const raw = Array.isArray(input) ? input : String(input || '').split(/\r?\n|\|/);
  const options = raw.map((item) => String(item).trim()).filter(Boolean);
  if (options.length < 2) throw new Error('A enquete precisa de pelo menos 2 opções (separe com | ou uma por linha).');
  if (options.length > 10) throw new Error('A enquete aceita no máximo 10 opções.');
  const long = options.find((item) => item.length > 55);
  if (long) throw new Error(`Cada opção aceita até 55 caracteres: "${clip(long, 30)}".`);
  return options;
}

function createPolls({ client, config, access, log }) {
  async function create({ channelId, question, options, hours = 24, multiple = false }) {
    const text = String(question || '').trim();
    if (!text || text.length > 300) throw new Error('A pergunta precisa ter de 1 a 300 caracteres.');
    const answers = parseOptions(options);
    const duration = Math.floor(Number(hours));
    if (!(duration >= 1 && duration <= 768)) throw new Error('A duração vai de 1 a 768 horas.');
    const channel = await client.channels.fetch(String(channelId || '')).catch(() => null);
    if (!channel?.send || channel.guildId !== config.guildId) throw new Error('Canal não encontrado neste servidor.');
    const message = await channel.send({ poll: { question: { text }, answers: answers.map((answer) => ({ text: answer })), duration, allowMultiselect: Boolean(multiple) } });
    return { channelId: channel.id, messageId: message.id };
  }

  async function end(channelId, messageId) {
    const channel = await client.channels.fetch(String(channelId || '')).catch(() => null);
    const message = await channel?.messages?.fetch(String(messageId || '')).catch(() => null);
    if (!message) throw new Error('Mensagem não encontrada.');
    if (!message.poll) throw new Error('Essa mensagem não é uma enquete.');
    await message.poll.end();
    return message.id;
  }

  async function onCommand(interaction) {
    if (!COMMANDS.has(interaction.commandName)) return false;
    if (!access.canManage(interaction.member)) {
      await interaction.reply({ content: DENIED, flags: EPHEMERAL });
      return true;
    }
    await interaction.deferReply({ flags: EPHEMERAL });
    try {
      const options = interaction.options;
      if (interaction.commandName === 'poll-create') {
        const target = options.getChannel('channel')?.id || interaction.channelId;
        await create({ channelId: target, question: options.getString('question', true), options: options.getString('options', true), hours: options.getInteger('hours') ?? 24, multiple: options.getBoolean('multiple') || false });
        await interaction.editReply({ content: `Enquete publicada em <#${target}>.`, allowedMentions: { parse: [] } });
      } else {
        const ref = String(options.getString('message', true));
        const found = /channels\/[^/\s]+\/([^/\s]+)\/([^/\s?#]+)/.exec(ref);
        const channelId = found ? found[1] : (options.getChannel('channel')?.id || interaction.channelId);
        const messageId = found ? found[2] : (/\d{5,25}/.exec(ref) || [])[0];
        await end(channelId, messageId);
        await interaction.editReply('Enquete encerrada.');
      }
    } catch (error) {
      await interaction.editReply(`Não deu certo: ${clip(error.message, 200)}`).catch(() => null);
    }
    return true;
  }

  function attach() {
    client.on(Events.InteractionCreate, (interaction) => {
      if (interaction.guildId !== config.guildId || !interaction.isChatInputCommand?.() || !COMMANDS.has(interaction.commandName)) return;
      onCommand(interaction).catch((error) => log.warn('Enquetes:', error));
    });
  }

  return { attach, create, end, onCommand };
}

module.exports = { createPolls, parseOptions, COMMANDS };
