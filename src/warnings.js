const { EmbedBuilder, Events, MessageFlags } = require('discord.js');
const { parseDuration } = require('./punishments');

const EPHEMERAL = MessageFlags.Ephemeral;
const META_KEY = 'warnings_v1';
const DEFAULT_RULES_TEXT = '3 mute 1d\n5 jail 1d\n6 kick\n7 ban 3d';
const DEFAULT_REINVITE_MINUTES = 60;
const MAX_BAN_DELETE_MS = 7 * 86_400_000;
const ID = /^\d{5,25}$/;
const COMMANDS = new Set(['warning-add', 'warning-list', 'warning-remove', 'warning-clear']);
const ACTIONS = ['mute', 'jail', 'kick', 'ban'];
const DENIED = 'Somente a Staff pode usar isso.';
const clip = (value, size) => (String(value ?? '').length > size ? `${String(value).slice(0, size - 1)}…` : String(value ?? ''));
const stamp = (ms) => `<t:${Math.floor(ms / 1000)}:d>`;

function parseRules(input) {
  const rows = Array.isArray(input) ? input : String(input || '').split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const match = line.match(/^(\d{1,3})\s+(mute|jail|kick|ban)(?:\s+(\S+))?$/i);
    if (!match) throw new Error(`Regra inválida: "${clip(line, 60)}". Use: quantidade ação [duração] (ex.: 3 mute 1d, 5 kick, 7 ban 3d).`);
    let durationMs = null;
    if (match[3]) {
      const parsed = parseDuration(match[3]);
      if (parsed.error) throw new Error(parsed.error);
      durationMs = parsed.ms;
    }
    return { count: Number(match[1]), action: match[2].toLowerCase(), durationMs };
  });
  if (rows.length > 20) throw new Error('No máximo 20 regras.');
  const seen = new Set();
  for (const row of rows) {
    if (!(row.count >= 1 && row.count <= 100) || !ACTIONS.includes(row.action)) throw new Error('Regra de aviso inválida.');
    if (seen.has(row.count)) throw new Error(`Há duas regras para ${row.count} aviso(s).`);
    seen.add(row.count);
    if (row.durationMs && !['mute', 'jail', 'ban'].includes(row.action)) throw new Error('Só mute, jail e ban aceitam duração (no ban, é quantos dias de mensagens apagar, até 7d).');
    if (row.action === 'ban' && row.durationMs && row.durationMs > MAX_BAN_DELETE_MS) throw new Error('No ban, a duração é o período de mensagens apagadas: no máximo 7d.');
  }
  return rows.map((row) => ({ count: row.count, action: row.action, durationMs: row.durationMs ? Number(row.durationMs) : null })).sort((a, b) => a.count - b.count);
}

const durationText = (ms) => {
  if (!ms) return '';
  const minutes = Math.round(ms / 60_000);
  const parts = [[Math.floor(minutes / 10080), 'w'], [Math.floor((minutes % 10080) / 1440), 'd'], [Math.floor((minutes % 1440) / 60), 'h'], [minutes % 60, 'm']];
  return parts.filter(([value]) => value > 0).map(([value, unit]) => `${value}${unit}`).join('');
};
const rulesToText = (rules) => rules.map((rule) => `${rule.count} ${rule.action}${rule.durationMs ? ` ${durationText(rule.durationMs)}` : ''}`).join('\n');

function createWarnings({ client, config, store, access, isStaff, reasons, notice, punishments, logs, log, now = Date.now }) {
  function settings() {
    let saved = {};
    try {
      saved = JSON.parse(store.getMeta(META_KEY) || '{}') || {};
    } catch {
      saved = {};
    }
    let rules;
    try {
      rules = Array.isArray(saved.rules) ? parseRules(saved.rules) : parseRules(DEFAULT_RULES_TEXT);
    } catch {
      rules = parseRules(DEFAULT_RULES_TEXT);
    }
    const minutes = Math.floor(Number(saved.reinviteMinutes));
    return {
      rules,
      reinviteMinutes: Number.isFinite(minutes) && minutes >= 0 && minutes <= 10080 ? minutes : DEFAULT_REINVITE_MINUTES,
      inviteChannelId: ID.test(String(saved.inviteChannelId || '')) ? String(saved.inviteChannelId) : (config.greetings?.channelId || '1579853576769896499'),
    };
  }

  function saveRules(input, extra = {}) {
    const rules = parseRules(input);
    const current = settings();
    const minutes = extra.reinviteMinutes === undefined ? current.reinviteMinutes : Math.floor(Number(extra.reinviteMinutes));
    if (!(minutes >= 0 && minutes <= 10080)) throw new Error('Minutos para reenviar o convite: de 0 a 10080 (0 = não reenviar).');
    const channelId = extra.inviteChannelId === undefined ? current.inviteChannelId : String(extra.inviteChannelId || '').trim();
    if (channelId && !ID.test(channelId)) throw new Error('ID do canal do convite inválido.');
    store.setMeta(META_KEY, JSON.stringify({ rules, reinviteMinutes: minutes, inviteChannelId: channelId }));
    return rules;
  }

  const active = (userId) => store.sql('SELECT * FROM warnings WHERE user_id = ? AND removed_at IS NULL ORDER BY id').all(userId);
  const count = (userId) => store.sql('SELECT COUNT(*) AS n FROM warnings WHERE user_id = ? AND removed_at IS NULL').get(userId).n;
  const find = (id) => store.sql('SELECT * FROM warnings WHERE id = ?').get(id) || null;

  async function guildOf() {
    return client.guilds.cache.get(config.guildId) || client.guilds.fetch(config.guildId);
  }

  async function memberOf(guild, userId) {
    return guild.members.cache.get(userId) || guild.members.fetch(userId).catch(() => null);
  }

  async function execute(rule, userId, reason) {
    const botId = client.user?.id || 'sistema';
    const why = `Aviso ${rule.count}: ${clip(reason || 'sem motivo', 300)}`;
    if (rule.action === 'mute' || rule.action === 'jail') {
      const run = rule.action === 'jail' ? punishments?.jail : punishments?.mute;
      if (!run) return `${rule.action} indisponível`;
      const result = await run(botId, userId, { durationMs: rule.durationMs, reason: why, automated: true }).catch((error) => String(error.message || error));
      return /^[🔒🔇]/u.test(String(result)) ? `${rule.action === 'jail' ? 'prisão' : 'mute'}${rule.durationMs ? ` de ${durationText(rule.durationMs)}` : ''}` : `falhou: ${clip(String(result).split('\n')[0], 120)}`;
    }
    const guild = await guildOf();
    const member = await memberOf(guild, userId);
    if (rule.action === 'kick') {
      if (!member) return 'falhou: membro fora do servidor';
      if (member.kickable === false) return 'falhou: o cargo do bot não alcança esse membro';
      await notice?.notify({ userId, action: 'kick', reason, actorId: botId });
      await member.kick(why).catch((error) => { throw new Error(`falhou: ${clip(error.message, 100)}`); });
      scheduleReinvite(userId);
    } else {
      if (member && member.bannable === false) return 'falhou: o cargo do bot não alcança esse membro';
      await notice?.notify({ userId, action: 'ban', reason, actorId: botId });
      const deleteMessageSeconds = rule.durationMs ? Math.floor(rule.durationMs / 1000) : 0;
      await guild.members.ban(userId, { reason: why, deleteMessageSeconds }).catch((error) => { throw new Error(`falhou: ${clip(error.message, 100)}`); });
    }
    store.addModAction({ action: rule.action, targetId: userId, actorId: botId, reason: why, detail: null });
    await logs?.moderation({ label: rule.action === 'kick' ? 'Expulsão' : 'Banimento', targetId: userId, actorId: botId, reason: why, verb: rule.action === 'kick' ? 'expulsou' : 'baniu' }).catch(() => {});
    return rule.action === 'kick' ? 'expulsão' : 'banimento';
  }

  function scheduleReinvite(userId) {
    const { reinviteMinutes } = settings();
    if (!reinviteMinutes) return false;
    store.sql('INSERT INTO scheduled_actions (kind, user_id, due_at) VALUES (?, ?, ?)').run('reinvite', userId, now() + reinviteMinutes * 60_000);
    return true;
  }

  async function sendReinvite(userId) {
    const guild = await guildOf();
    if (!guild) return 'sem servidor';
    if (await memberOf(guild, userId)) return 'já está no servidor';
    if (await guild.bans?.fetch?.(userId).catch(() => null)) return 'está banido';
    const channelId = settings().inviteChannelId;
    const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
    if (!channel?.createInvite) return 'canal do convite indisponível';
    const invite = await channel.createInvite({ maxAge: 7 * 86400, maxUses: 1, unique: true, reason: 'Reconvite automático após expulsão por avisos' });
    const user = await client.users.fetch(userId).catch(() => null);
    if (!user) return 'usuário não encontrado';
    const embed = new EmbedBuilder().setColor(0x5865F2).setTitle('RUSS │ CONVITE ● INVITE')
      .setDescription(`🇧🇷 Você pode voltar ao RUSS. Siga as regras para não receber novas punições.\n${invite.url}\n\n🇺🇸 You can come back to RUSS. Please follow the rules to avoid further punishments.\n${invite.url}`)
      .setFooter({ text: 'RUSS • Convite de uso único, válido por 7 dias / Single-use invite, valid for 7 days' });
    await user.send({ embeds: [embed] });
    return 'enviado';
  }

  async function sweep() {
    const due = store.sql('SELECT id, kind, user_id FROM scheduled_actions WHERE done_at IS NULL AND due_at <= ? ORDER BY due_at LIMIT 20').all(now());
    let sent = 0;
    for (const row of due) {
      let result = 'falhou';
      try {
        result = row.kind === 'reinvite' ? await sendReinvite(row.user_id) : 'tipo desconhecido';
      } catch (error) {
        result = `falhou: ${clip(error.message || error, 100)}`;
      }
      store.sql('UPDATE scheduled_actions SET done_at = ? WHERE id = ?').run(now(), row.id);
      if (result === 'enviado') sent += 1;
      else log.info?.(`Reconvite de ${row.user_id}: ${result}`);
    }
    return sent;
  }

  let timer = null;
  function start() {
    timer = setInterval(() => sweep().catch((error) => log.warn('Reconvite:', error)), 60_000);
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  async function add({ userId, moderatorId, reason = '', quiet = false }) {
    const text = reasons ? reasons.resolve(reason).text : String(reason || '').trim();
    const final = clip(text || 'Sem motivo informado', 400);
    const info = store.sql('INSERT INTO warnings (user_id, moderator_id, reason, created_at) VALUES (?, ?, ?, ?)').run(userId, moderatorId, final, now());
    const id = Number(info.lastInsertRowid);
    const total = count(userId);
    const rule = settings().rules.find((item) => item.count === total) || null;
    const botId = client.user?.id || 'sistema';
    store.addModAction({ action: 'warn', targetId: userId, actorId: moderatorId, reason: final, detail: JSON.stringify({ id, total }) });
    let outcome = null;
    if (!quiet && !(rule && ['kick', 'ban'].includes(rule.action))) await notice?.notify({ userId, action: 'warn', reason: final, actorId: moderatorId, extra: `${total}` });
    if (rule) outcome = await execute(rule, userId, final).catch((error) => String(error.message || error));
    await logs?.moderation({ label: 'Aviso', targetId: userId, actorId: moderatorId, verb: 'avisou', reason: `${final}${outcome ? ` • aviso ${total}: ${outcome}` : ` • aviso ${total}`}` }).catch((error) => log.warn('Log de aviso falhou:', error));
    return { id, total, rule, outcome, botId };
  }

  async function authorized(interaction) {
    return access.canManage(interaction.member) || (await isStaff(interaction.user.id));
  }

  async function onCommand(interaction) {
    const name = interaction.commandName;
    if (!COMMANDS.has(name)) return false;
    if (!(await authorized(interaction))) {
      await interaction.reply({ content: DENIED, flags: EPHEMERAL });
      return true;
    }
    await interaction.deferReply({ flags: EPHEMERAL });
    try {
      if (name === 'warning-add') {
        const user = interaction.options.getUser('member', true);
        const guild = await guildOf();
        if (user.bot || user.id === interaction.user.id || user.id === guild.ownerId) {
          await interaction.editReply({ content: 'Não dá para avisar bots, você mesmo ou o dono do servidor.' });
          return true;
        }
        const target = await memberOf(guild, user.id);
        const actor = interaction.member;
        if (target && actor?.roles?.highest && target.roles?.highest && actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(target.roles.highest) <= 0) {
          await interaction.editReply({ content: 'Esse membro tem cargo igual ou maior que o seu.' });
          return true;
        }
        const result = await add({ userId: user.id, moderatorId: interaction.user.id, reason: interaction.options.getString('reason') || '' });
        await interaction.editReply({ content: `Aviso #${result.id} registrado para <@${user.id}>. Avisos ativos: ${result.total}.${result.outcome ? ` Punição automática: ${result.outcome}.` : ''}`, allowedMentions: { parse: [] } });
      } else if (name === 'warning-list') {
        const user = interaction.options.getUser('member', true);
        const rows = active(user.id);
        const embed = new EmbedBuilder().setColor(0xF1C40F).setTitle(`Avisos de ${clip(user.username || user.id, 80)}`)
          .setDescription(rows.length ? rows.slice(-15).map((row) => `**#${row.id}** ${stamp(row.created_at)} por <@${row.moderator_id}>\n${clip(row.reason, 200)}`).join('\n\n') : 'Nenhum aviso ativo.')
          .setFooter({ text: `${rows.length} ativo(s) • RUSS` });
        await interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
      } else if (name === 'warning-remove') {
        const id = interaction.options.getInteger('id', true);
        const row = find(id);
        if (!row || row.removed_at) {
          await interaction.editReply({ content: 'Aviso não encontrado ou já removido.' });
        } else {
          store.sql('UPDATE warnings SET removed_at = ?, removed_by = ? WHERE id = ?').run(now(), interaction.user.id, id);
          await interaction.editReply({ content: `Aviso #${id} de <@${row.user_id}> removido. Avisos ativos: ${count(row.user_id)}.`, allowedMentions: { parse: [] } });
        }
      } else {
        const user = interaction.options.getUser('member', true);
        const info = store.sql('UPDATE warnings SET removed_at = ?, removed_by = ? WHERE user_id = ? AND removed_at IS NULL').run(now(), interaction.user.id, user.id);
        await interaction.editReply({ content: `${info.changes} aviso(s) de <@${user.id}> removido(s).`, allowedMentions: { parse: [] } });
      }
    } catch (error) {
      log.warn('Avisos:', error);
      await interaction.editReply({ content: `Não consegui executar: ${clip(error.message || error, 200)}` });
    }
    return true;
  }

  function attach() {
    client.on(Events.InteractionCreate, (interaction) => {
      if (interaction.guildId !== config.guildId || !interaction.isChatInputCommand?.() || !COMMANDS.has(interaction.commandName)) return;
      onCommand(interaction).catch((error) => log.warn('Avisos:', error));
    });
  }

  return { settings, saveRules, add, active, count, find, onCommand, attach, sweep, scheduleReinvite, start, stop };
}

module.exports = { createWarnings, parseRules, rulesToText, COMMANDS, DEFAULT_RULES_TEXT };
