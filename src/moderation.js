const { ChannelType, Events, MessageFlags } = require('discord.js');

const EPHEMERAL = MessageFlags.Ephemeral;
const MAX_TIMEOUT_MINUTES = 40320;
const ACTIONS = ['ban', 'unban', 'kick', 'mute', 'unmute', 'move', 'disconnect', 'vmute', 'vunmute'];
const LABELS = {
  ban: 'Banimento', unban: 'Desbanimento', kick: 'Expulsão', mute: 'Mute (castigo)', unmute: 'Fim do mute', move: 'Movido de call',
  disconnect: 'Desconectado da call', vmute: 'Mute de voz', vunmute: 'Fim do mute de voz',
};

const SUBCOMMANDS = { move: 'mover', disconnect: 'desconectar', 'voice-mute': 'silenciar', 'voice-unmute': 'liberar' };

function createModeration({ client, config, store, isStaff, logs, log, reasons = null, notice = null }) {
  const guildOf = async () => client.guilds.cache.get(config.guildId) || client.guilds.fetch(config.guildId);

  async function memberOf(guild, userId) {
    return guild.members.cache.get(userId) || guild.members.fetch(userId).catch(() => null);
  }

  async function blocked(guild, actorId, target, check) {
    if (target.id === actorId) return 'Você não pode aplicar isso em si mesmo.';
    if (target.id === guild.ownerId) return 'Não dá para agir sobre o dono do servidor.';
    if (target.id === client.user?.id) return 'Não dá para agir sobre o bot.';
    const actor = await memberOf(guild, actorId);
    if (!actor) return 'Não encontrei você no servidor.';
    if (actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(target.roles.highest) <= 0) return 'Esse membro tem cargo igual ou maior que o seu.';
    if (check && target[check] === false) return 'O cargo do bot precisa estar acima do cargo desse membro e ter a permissão necessária.';
    return null;
  }

  function reasonOf(actorName, reason) {
    return `${String(reason || 'Sem motivo informado').slice(0, 400)} • por ${actorName}`;
  }

  async function run(actorId, action, params = {}) {
    if (!ACTIONS.includes(action)) return 'Ação inválida.';
    if (!(await isStaff(actorId))) return 'Somente a Staff pode usar isso.';
    const guild = await guildOf();
    const actor = await memberOf(guild, actorId);
    const actorName = actor?.user?.username || actorId;
    const userId = String(params.userId || '').replace(/[<@!>]/g, '').trim();
    if (!/^\d{5,25}$/.test(userId)) return 'Informe o ID do membro (só números) ou use a lista da call.';
    const resolved = reasons ? reasons.resolve(params.reason) : { text: String(params.reason || '').trim(), durationMs: null, deleteDays: 0 };
    const reason = resolved.text.slice(0, 400);
    const detail = {};
    let text;

    if (action === 'unban') {
      await guild.members.unban(userId, reasonOf(actorName, reason)).catch((error) => { throw new Error(error.code === 10026 ? 'Esse usuário não está banido.' : error.message); });
      await notice?.notify({ userId, action: 'unban', reason, actorId });
      text = `Usuário ${userId} desbanido.`;
    } else if (action === 'ban') {
      const target = await memberOf(guild, userId);
      if (target) {
        const problem = await blocked(guild, actorId, target, 'bannable');
        if (problem) return problem;
      } else if (userId === guild.ownerId || userId === actorId) {
        return 'Não dá para banir esse usuário.';
      }
      const days = Math.min(7, Math.max(0, Number(params.deleteDays ?? resolved.deleteDays) || 0));
      await notice?.notify({ userId, action: 'ban', reason, actorId });
      await guild.members.ban(userId, { reason: reasonOf(actorName, reason), deleteMessageSeconds: days * 86400 });
      detail.deleteDays = days;
      text = `Usuário ${target?.user?.username || userId} banido.`;
    } else {
      const target = await memberOf(guild, userId);
      if (!target) return 'Esse usuário não está no servidor.';
      if (action === 'kick') {
        const problem = await blocked(guild, actorId, target, 'kickable');
        if (problem) return problem;
        await notice?.notify({ userId, action: 'kick', reason, actorId });
        await target.kick(reasonOf(actorName, reason));
        text = `${target.user.username} expulso.`;
      } else if (action === 'mute') {
        const problem = await blocked(guild, actorId, target, 'moderatable');
        if (problem) return problem;
        const minutes = Math.floor(Number(params.minutes ?? (resolved.durationMs ? Math.round(resolved.durationMs / 60_000) : NaN)));
        if (!Number.isFinite(minutes) || minutes < 1 || minutes > MAX_TIMEOUT_MINUTES) return `Informe os minutos entre 1 e ${MAX_TIMEOUT_MINUTES} (28 dias).`;
        await target.timeout(minutes * 60_000, reasonOf(actorName, reason));
        await notice?.notify({ userId, action: 'mute', reason, durationMs: minutes * 60_000, actorId });
        detail.minutes = minutes;
        text = `${target.user.username} mutado por ${minutes} min.`;
      } else if (action === 'unmute') {
        const problem = await blocked(guild, actorId, target, 'moderatable');
        if (problem) return problem;
        await target.timeout(null, reasonOf(actorName, reason));
        text = `Mute de ${target.user.username} removido.`;
      } else {
        const problem = await blocked(guild, actorId, target, null);
        if (problem) return problem;
        if (!target.voice?.channelId) return `${target.user.username} não está em nenhuma call.`;
        if (action === 'move') {
          const channel = guild.channels.cache.get(String(params.channelId || ''));
          if (!channel || ![ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(channel.type)) return 'Escolha uma call ou um palco válido.';
          await target.voice.setChannel(channel, reasonOf(actorName, reason));
          detail.channelId = channel.id;
          text = `${target.user.username} movido para ${channel.name}.`;
        } else if (action === 'disconnect') {
          await target.voice.setChannel(null, reasonOf(actorName, reason));
          text = `${target.user.username} desconectado da call.`;
        } else {
          await target.voice.setMute(action === 'vmute', reasonOf(actorName, reason));
          text = action === 'vmute' ? `${target.user.username} silenciado na call.` : `${target.user.username} pode falar de novo.`;
        }
      }
    }
    store?.addModAction({ action, targetId: userId, actorId, reason: reason || null, detail: Object.keys(detail).length ? JSON.stringify(detail) : null });
    await logs?.moderation({ label: LABELS[action], targetId: userId, actorId, reason, detail }).catch((error) => log.warn('Log de moderação falhou:', error));
    return text;
  }

  async function voiceOverview() {
    const guild = await guildOf();
    const rows = [];
    for (const channel of guild.channels.cache.values()) {
      if (![ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(channel.type)) continue;
      rows.push({
        id: channel.id, name: channel.name, stage: channel.type === ChannelType.GuildStageVoice,
        members: [...channel.members.values()].map((member) => ({ id: member.id, name: member.displayName || member.user.username, muted: Boolean(member.voice?.serverMute) })),
      });
    }
    return rows.sort((a, b) => b.members.length - a.members.length || a.name.localeCompare(b.name));
  }

  async function onCommand(interaction) {
    if (!interaction.isChatInputCommand() || interaction.commandName !== 'russy-mod' || interaction.guildId !== config.guildId) return;
    await interaction.deferReply({ flags: EPHEMERAL });
    const action = SUBCOMMANDS[interaction.options.getSubcommand()] || interaction.options.getSubcommand();
    const user = interaction.options.getUser('member');
    const params = {
      userId: user?.id || interaction.options.getString('id'),
      reason: interaction.options.getString('reason'),
      minutes: interaction.options.getInteger('minutes'),
      deleteDays: interaction.options.getInteger('days'),
      channelId: interaction.options.getChannel('channel')?.id,
    };
    const map = { silenciar: 'vmute', liberar: 'vunmute', mover: 'move', desconectar: 'disconnect' };
    try {
      await interaction.editReply({ content: await run(interaction.user.id, map[action] || action, params) });
    } catch (error) {
      log.error('Moderação:', error);
      await interaction.editReply({ content: `Não consegui executar: ${String(error.message || error).slice(0, 200)}` });
    }
  }

  return { run, voiceOverview, onCommand, attach: () => client.on(Events.InteractionCreate, (interaction) => onCommand(interaction).catch((error) => log.error('Moderação:', error))) };
}

module.exports = { createModeration, ACTIONS, LABELS, MAX_TIMEOUT_MINUTES };
