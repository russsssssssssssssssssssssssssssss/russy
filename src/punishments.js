const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, Events, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { sendWithGif } = require('./gif');

const EPHEMERAL = MessageFlags.Ephemeral;
const COMMANDS = new Set(['jail', 'unjail', 'jail-status', 'jail-diagnostic', 'mute', 'unmute', 'mute-status', 'jail-setup']);
const MUTE_DENY = ['SendMessages', 'SendMessagesInThreads', 'CreatePublicThreads', 'CreatePrivateThreads', 'AddReactions'];
const CONFIG_BUTTON = 'jail:cfg:';
const SWEEP_MS = 10_000;
const RETRY_MS = 10 * 60_000;
const MIN_DURATION_MS = 60_000;
const MAX_DURATION_MS = 365 * 86_400_000;
const UNIT_NAMES = {
  m: ['m', 'min', 'mins', 'minuto', 'minutos', 'minute', 'minutes'],
  h: ['h', 'hr', 'hrs', 'hora', 'horas', 'hour', 'hours'],
  d: ['d', 'dia', 'dias', 'day', 'days'],
  w: ['w', 'wk', 'wks', 'wee', 'week', 'weeks', 'sem', 'semana', 'semanas'],
};
const UNIT_MS = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };
const UNITS = Object.fromEntries(Object.entries(UNIT_NAMES).flatMap(([key, list]) => list.map((name) => [name, UNIT_MS[key]])));
const THREADS = new Set([ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread]);
const TEXTUAL = new Set([ChannelType.GuildText, ChannelType.GuildAnnouncement]);
const FORUMS = new Set([ChannelType.GuildForum, ChannelType.GuildMedia]);
const VOICE = new Set([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);

function parseDuration(input) {
  const raw = String(input || '').trim().toLowerCase().replace(/\s+/g, '');
  if (!raw) return { ms: null };
  const parts = [...raw.matchAll(/(\d+)([a-z]+)/g)].filter((part) => UNITS[part[2]]);
  const unitsOk = [...raw.matchAll(/(\d+)([a-z]+)/g)].length === parts.length;
  if (!parts.length || !unitsOk || parts.map((part) => part[0]).join('') !== raw) return { error: 'Duração inválida. Use por exemplo 10m, 2h, 7d, 1w ou 1h30m (também min, hora, dia, semana, hours, days, week).' };
  const ms = parts.reduce((total, [, amount, unit]) => total + Number(amount) * UNITS[unit], 0);
  if (ms < MIN_DURATION_MS) return { error: 'A duração mínima é 1 minuto (1m).' };
  if (ms > MAX_DURATION_MS) return { error: 'A duração máxima é 365 dias (365d).' };
  return { ms };
}

const noEmoji = (value) => String(value ?? '').replace(/\p{Extended_Pictographic}\uFE0F?\s*/gu, '').trim();
const durationText = (ms) => {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const parts = [[Math.floor(minutes / 10080), 'sem'], [Math.floor((minutes % 10080) / 1440), 'd'], [Math.floor((minutes % 1440) / 60), 'h'], [minutes % 60, 'min']];
  return parts.filter(([value]) => value > 0).map(([value, unit]) => `${value}${unit}`).join(' ');
};
const COLORS = { jail: 0xB03A2E, mute: 0xD68910, free: 0x2E8B57, info: 0x5D6D7E };
const stamp = (ms, style = 'F') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const clip = (value, size) => (String(value).length > size ? `${String(value).slice(0, size - 1)}…` : String(value));
const parse = (value) => { try { return JSON.parse(value || '[]'); } catch { return []; } };

function createPunishments({ client, config, store, logs, log, now = Date.now, reasons = null, notice = null, ephemeral = null }) {
  const settings = config.punish;
  const failed = new Map();
  const allowed = new Set([settings.jailChannelId, ...settings.allowChannelIds].filter(Boolean));
  const muteAllowed = new Set(settings.muteAllowChannelIds);
  let timer = null;

  const guildOf = async () => client.guilds.cache.get(config.guildId) || client.guilds.fetch(config.guildId);
  const memberOf = async (guild, userId) => guild.members.cache.get(userId) || guild.members.fetch(userId).catch(() => null);
  const refresh = async (guild, userId) => guild.members.fetch({ user: userId, force: true }).catch(() => null);
  const roleIds = (member) => [...member.roles.cache.values()].map((role) => role.id);
  const reasonOf = (text, actorName) => `${clip(text || 'Sem motivo informado', 380)} • por ${actorName}`;

  function botTop(guild) {
    return guild.members.me?.roles?.highest?.position ?? -1;
  }

  function setup(guild, kind) {
    const problems = [];
    const me = guild.members.me;
    if (!me?.permissions?.has(PermissionFlagsBits.ManageRoles)) problems.push('O bot precisa da permissão Gerenciar Cargos.');
    if (kind === 'jail') {
      if (!settings.jailRoleId || !guild.roles.cache.get(settings.jailRoleId)) problems.push('Cargo Prisão não encontrado (JAIL_ROLE_ID).');
      if (!settings.jailChannelId || !guild.channels.cache.get(settings.jailChannelId)) problems.push('Canal da prisão não encontrado (JAIL_CHANNEL_ID).');
      const role = guild.roles.cache.get(settings.jailRoleId);
      if (role && role.position >= botTop(guild)) problems.push('O cargo Prisão precisa ficar abaixo do cargo do bot.');
    } else {
      const role = guild.roles.cache.get(settings.mutedRoleId);
      if (!settings.mutedRoleId || !role) problems.push('Cargo Muted não encontrado (MUTED_ROLE_ID).');
      if (role && role.position >= botTop(guild)) problems.push('O cargo Muted precisa ficar abaixo do cargo do bot.');
    }
    return problems;
  }

  async function canPunish(actorId) {
    const guild = await guildOf();
    const actor = await memberOf(guild, actorId);
    return Boolean(actor && settings.roleIds.some((id) => actor.roles.cache.has(id)));
  }

  async function blocked(guild, actorId, target, automated = false) {
    if (target.id === actorId) return 'Você não pode aplicar isso em si mesmo.';
    if (target.id === guild.ownerId) return 'Não dá para punir o dono do servidor.';
    if (target.id === client.user?.id) return 'Não dá para punir o bot.';
    if (settings.immuneRoleIds.some((id) => target.roles.cache.has(id))) return 'Owners e Creators não podem ser punidos.';
    if (automated) return target.manageable === false ? 'O cargo do bot precisa estar acima do cargo mais alto desse membro.' : null;
    const actor = await memberOf(guild, actorId);
    if (!actor) return 'Não encontrei você no servidor.';
    if (actor.id !== guild.ownerId && actor.roles.highest.comparePositionTo(target.roles.highest) <= 0) return 'Esse membro tem cargo igual ou maior que o seu.';
    if (target.manageable === false) return 'O cargo do bot precisa estar acima do cargo mais alto desse membro.';
    return null;
  }

  function plan(guild, member) {
    const top = botTop(guild);
    const protectedIds = new Set([guild.id, settings.jailRoleId, settings.mutedRoleId, ...settings.keepRoleIds]);
    const remove = [];
    const unremovable = [];
    for (const role of member.roles.cache.values()) {
      if (protectedIds.has(role.id)) continue;
      if (role.managed) unremovable.push({ id: role.id, name: role.name, why: 'cargo de integração' });
      else if (role.position >= top) unremovable.push({ id: role.id, name: role.name, why: 'acima do cargo do bot' });
      else remove.push(role.id);
    }
    return { remove, unremovable };
  }

  function visibleChannels(guild, member) {
    const found = [];
    for (const channel of guild.channels.cache.values()) {
      if (THREADS.has(channel.type) || channel.type === ChannelType.GuildCategory || allowed.has(channel.id)) continue;
      if (channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel)) found.push(channel);
    }
    return found;
  }

  function writableChannels(guild, member) {
    const found = [];
    for (const channel of guild.channels.cache.values()) {
      if (THREADS.has(channel.type) || allowed.has(channel.id)) continue;
      const perms = channel.permissionsFor(member);
      if (!perms?.has(PermissionFlagsBits.ViewChannel)) continue;
      const send = TEXTUAL.has(channel.type) && (perms.has(PermissionFlagsBits.SendMessages) || perms.has(PermissionFlagsBits.SendMessagesInThreads) || perms.has(PermissionFlagsBits.CreatePublicThreads));
      const forum = FORUMS.has(channel.type) && (perms.has(PermissionFlagsBits.SendMessages) || perms.has(PermissionFlagsBits.SendMessagesInThreads) || perms.has(PermissionFlagsBits.CreatePublicThreads));
      if (send || forum) found.push(channel);
    }
    return found;
  }

  function mutedVisible(guild, member) {
    const found = [];
    for (const channel of guild.channels.cache.values()) {
      if (THREADS.has(channel.type) || channel.type === ChannelType.GuildCategory || channel.id === settings.jailChannelId || muteAllowed.has(channel.id)) continue;
      if (channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel)) found.push(channel);
    }
    return found;
  }

  async function inBatches(items, size, task) {
    const results = [];
    for (let index = 0; index < items.length; index += size) results.push(...(await Promise.all(items.slice(index, index + size).map(task))));
    return results;
  }

  async function unlockMember(guild, member, reason) {
    let ids = [];
    try { ids = JSON.parse(store.getMeta(`mute_lock:${member.id}`) || '[]'); } catch { ids = []; }
    await inBatches(ids, 10, async (id) => {
      const channel = guild.channels.cache.get(id);
      if (!channel?.permissionOverwrites?.edit) return;
      const wants = VOICE.has(channel.type) ? { ViewChannel: null, Connect: null } : { ViewChannel: null };
      await channel.permissionOverwrites.edit(member, wants, { reason: clip(reason, 400) }).catch((error) => log.warn(`Mute: não consegui liberar #${channel.name}:`, error));
    });
    store.setMeta(`mute_lock:${member.id}`, '[]');
  }

  const pickOne = (items) => items[Math.floor(Math.random() * items.length)] || '';

  const names = (channels, max = 12) => {
    const shown = channels.slice(0, max).map((channel) => `#${channel.name}`).join(', ');
    return channels.length > max ? `${shown} e mais ${channels.length - max}` : shown;
  };

  async function notifyUser(action, userId, until) {
    const when = until ? `Libera <t:${Math.floor(until / 1000)}:R> (<t:${Math.floor(until / 1000)}:T>).` : 'Sem prazo definido; a equipe decide quando liberar. / No end date; staff decides when to release.';
    const messages = {
      jail: [`Você foi preso no servidor RUSS. ${when}`, settings.countdownGifs],
      'mute-role': [`Você foi mutado no servidor RUSS. / You were muted in the RUSS server. ${when}`, settings.muteGifs],
      unjail: ['Você foi liberado da prisão! / You were released from jail!', settings.freedomGifs],
      'unmute-role': ['Você foi desmutado! / You were unmuted!', settings.freedomGifs],
    };
    const entry = messages[action];
    if (!entry) return;
    const user = await client.users?.fetch?.(userId).catch(() => null);
    if (user) {
      const sent = await sendWithGif(user, entry[0], pickOne(entry[1])).catch(() => null);
      ephemeral?.track(sent);
    }
  }

  async function cleanJailChannel(userId) {
    const channel = await client.channels.fetch(settings.jailChannelId).catch(() => null);
    if (!channel?.messages?.fetch) return 0;
    const botId = client.user?.id;
    const nobodyLeft = !store.listActivePunishments('jail').some((row) => row.state === 'active' && row.user_id !== userId);
    let removed = 0;
    let before;
    for (let page = 0; page < 5; page += 1) {
      const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
      if (!batch?.size) break;
      before = batch.last().id;
      const mine = [...batch.values()].filter((message) => message.author?.id === botId && (nobodyLeft || String(message.content || '').includes(`<@${userId}>`)));
      const recent = mine.filter((message) => now() - message.createdTimestamp < 13 * 86_400_000);
      if (recent.length > 1) removed += (await channel.bulkDelete(recent, true).catch(() => new Map())).size;
      else for (const message of recent) removed += (await message.delete().then(() => 1).catch(() => 0));
      for (const message of mine.filter((item) => !recent.includes(item))) removed += (await message.delete().then(() => 1).catch(() => 0));
      if (batch.size < 100) break;
    }
    return removed;
  }

  async function onMemberRemove(member) {
    if (member.guild?.id !== config.guildId) return;
    await cleanJailChannel(member.id).catch((error) => log.warn('Prisão: limpeza do canal falhou:', error));
  }

  async function record(action, { userId, actorId, reason, detail, label, verb, durationMs }) {
    store.addModAction({ action, targetId: userId, actorId, reason: reason || null, detail: detail ? JSON.stringify(detail) : null });
    await notifyUser(action, userId, detail?.until);
    if (action === 'jail' || action === 'mute-role') await notice?.notify({ userId, action: action === 'jail' ? 'jail' : 'mute', reason, durationMs: durationMs || null, actorId, dm: false }).catch((error) => log.warn('Registro de punições falhou:', error));
    if (action === 'unjail') await cleanJailChannel(userId).catch((error) => log.warn('Prisão: limpeza do canal falhou:', error));
    await logs?.moderation({ label, targetId: userId, actorId, reason, detail, verb, durationMs }).catch((error) => log.warn('Log de punição falhou:', error));
  }

  async function isolate(guild, member, reason) {
    const { remove, unremovable } = plan(guild, member);
    const ids = roleIds(member).filter((id) => !remove.includes(id));
    if (!ids.includes(settings.jailRoleId)) ids.push(settings.jailRoleId);
    await member.roles.set(ids, reason);
    if (member.voice?.channelId && !allowed.has(member.voice.channelId)) {
      await member.voice.setChannel(null, reason).catch((error) => log.warn('Prisão: não consegui tirar da call:', error));
    }
    return { remove, unremovable, mutedAdded: false };
  }

  async function jail(actorId, userId, { durationMs = null, reason = '', automated = false } = {}) {
    if (!automated && !(await canPunish(actorId))) return 'Somente a Staff pode usar isso.';
    const guild = await guildOf();
    const problems = setup(guild, 'jail');
    if (problems.length) return `Prisão não configurada:\n${problems.map((item) => `• ${item}`).join('\n')}`;
    const target = await memberOf(guild, userId);
    if (!target) return 'Esse usuário não está no servidor.';
    const problem = await blocked(guild, actorId, target, automated);
    if (problem) return problem;
    if (store.activePunishment('jail', userId)) return 'Esse membro já está preso. Use /unjail para liberar.';
    const actor = automated ? null : await memberOf(guild, actorId);
    const actorName = automated ? 'AutoMod' : actor?.user?.username || actorId;
    const { remove, unremovable } = plan(guild, target);
    const row = store.startPunishment({
      kind: 'jail', userId, reason, moderatorId: actorId, expiresAt: durationMs ? now() + durationMs : null, savedRoles: remove, unremovableRoles: unremovable,
    });
    if (!row) return 'Esse membro já está preso. Use /unjail para liberar.';
    try {
      const isolated = await isolate(guild, target, reasonOf(reason, actorName));
      if (isolated.mutedAdded) store.sql('UPDATE punishments SET muted_by_jail = 1 WHERE id = ?').run(row.id);
    } catch (error) {
      store.finishPunishment(row.id, { endedBy: actorId, state: 'failed', note: `Falha ao aplicar: ${String(error.message || error).slice(0, 200)}` });
      log.error('Prisão falhou:', error);
      return `Não consegui aplicar a prisão: ${clip(error.message || error, 200)}. Nenhum registro ficou ativo.`;
    }
    const fresh = (await refresh(guild, userId)) || target;
    const leaks = visibleChannels(guild, fresh);
    const jailChannel = guild.channels.cache.get(settings.jailChannelId);
    const seesJail = Boolean(jailChannel?.permissionsFor(fresh)?.has(PermissionFlagsBits.ViewChannel));
    const lines = [`🔒 **${target.user.username}** preso${durationMs ? ` até ${stamp(now() + durationMs)} (${stamp(now() + durationMs, 'R')})` : ' sem prazo de término'}.`];
    lines.push(`Cargos salvos para restaurar: ${remove.length}.`);
    if (fresh.roles.cache.has(settings.mutedRoleId)) lines.push('🔇 Cargo Muted aplicado junto com a prisão (sai no /unjail).');
    if (unremovable.length) lines.push(`⚠️ Não removi ${unremovable.length} cargo(s): ${unremovable.map((item) => `${item.name} (${item.why})`).join(', ')}.`);
    lines.push(seesJail ? '✅ O membro vê o canal da prisão.' : '⚠️ O membro NÃO vê o canal da prisão: ajuste as permissões do canal para o cargo Prisão.');
    lines.push(leaks.length
      ? `⚠️ Isolamento NÃO garantido: o membro ainda vê ${leaks.length} canal(is): ${names(leaks)}. Use /jail-diagnostic.`
      : '✅ Verificado: nenhum outro canal visível para ele agora.');
    lines.push(settings.jailCanWrite ? 'Configuração: o preso pode escrever no canal da prisão (permissão do canal, não do bot).' : 'Configuração: o preso só deve visualizar o canal da prisão (permissão do canal, não do bot).');
    const note = lines.slice(1).join(' | ');
    store.sql('UPDATE punishments SET apply_note = ? WHERE id = ?').run(clip(note, 1500), row.id);
    await record('jail', { userId, actorId, reason, label: 'Prisão', verb: 'prendeu', durationMs: row.expires_at ? row.expires_at - row.started_at : null, detail: { until: row.expires_at, savedRoles: remove.length, unremovable: unremovable.length, visibleOutside: leaks.length } });
    return lines.join('\n');
  }

  async function restorePlan(guild, member, saved, restore) {
    const top = botTop(guild);
    const have = new Set(roleIds(member));
    const ok = [];
    const problems = [];
    for (const id of saved) {
      const role = guild.roles.cache.get(id);
      if (!restore) problems.push({ id, name: role?.name || id, why: 'restauração desativada pela Staff' });
      else if (!role) problems.push({ id, name: id, why: 'cargo não existe mais' });
      else if (have.has(id)) continue;
      else if (role.managed) problems.push({ id, name: role.name, why: 'cargo de integração' });
      else if (role.position >= top) problems.push({ id, name: role.name, why: 'agora está acima do cargo do bot' });
      else ok.push(id);
    }
    return { ok, problems };
  }

  async function endJail(row, { endedBy, note = null, restore = true }) {
    const guild = await guildOf();
    const member = await memberOf(guild, row.user_id);
    if (!member) {
      store.finishPunishment(row.id, { endedBy, note: clip(`Membro fora do servidor na liberação. ${note || ''}`.trim(), 500) });
      return { text: 'Membro não está no servidor; a prisão foi encerrada no registro.', problems: [] };
    }
    const muteRow = store.activePunishment('mute', row.user_id);
    const jailSaved = parse(row.saved_roles);
    if (muteRow && jailSaved.length) {
      const merged = [...new Set([...parse(muteRow.saved_roles), ...jailSaved])];
      store.sql('UPDATE punishments SET saved_roles = ? WHERE id = ?').run(JSON.stringify(merged), muteRow.id);
      const keepIds = roleIds(member).filter((id) => id !== settings.jailRoleId);
      await member.roles.set(keepIds, clip(`Liberação da prisão • ${note || 'sem motivo'}`, 400));
      store.finishPunishment(row.id, { endedBy, note: clip(`${note || ''} Cargos guardados no mute ativo.`.trim(), 800) });
      return { text: `Os ${jailSaved.length} cargo(s) salvos voltam quando o mute acabar.`, problems: [], ok: [] };
    }
    const { ok, problems } = await restorePlan(guild, member, jailSaved, restore);
    const dropMuted = Boolean(row.muted_by_jail) && !store.activePunishment('mute', row.user_id);
    const ids = roleIds(member).filter((id) => id !== settings.jailRoleId && !(dropMuted && id === settings.mutedRoleId));
    for (const id of ok) if (!ids.includes(id)) ids.push(id);
    await member.roles.set(ids, clip(`Liberação da prisão • ${note || 'sem motivo'}`, 400));
    const protectedLost = problems.filter((item) => item.id === config.verifiedRoleId || settings.ageRoleIds.includes(item.id));
    const summary = [`Restaurados: ${ok.length}.`];
    if (problems.length) summary.push(`Não restaurados: ${problems.map((item) => `${item.name} (${item.why})`).join(', ')}.`);
    if (protectedLost.length) summary.push(`🚨 Verificação ou faixa etária NÃO restaurada: ${protectedLost.map((item) => item.name).join(', ')}. A Staff precisa conferir antes de dar acesso.`);
    store.finishPunishment(row.id, { endedBy, note: clip(`${note || ''} ${summary.join(' ')}`.trim(), 1500) });
    return { text: summary.join(' '), problems, ok };
  }

  async function unjail(actorId, userId, { reason = '', restore = true } = {}) {
    if (!(await canPunish(actorId))) return 'Somente a Staff pode usar isso.';
    const row = store.activePunishment('jail', userId);
    if (!row) return 'Esse membro não tem prisão ativa no registro.';
    if (!store.claimPunishmentEnd(row.id)) return 'Essa prisão já está sendo encerrada.';
    try {
      const result = await endJail(row, { endedBy: actorId, note: reason, restore });
      await record('unjail', { userId, actorId, reason, label: 'Liberação da prisão', verb: 'liberou da prisão', detail: { restored: result.ok?.length ?? 0, notRestored: result.problems.length } });
      return `🔓 Prisão encerrada. ${result.text}`;
    } catch (error) {
      store.reopenPunishment(row.id);
      log.error('Liberação falhou:', error);
      return `Não consegui liberar: ${clip(error.message || error, 200)}. A prisão continua ativa no registro.`;
    }
  }

  async function ensureSupportAccess(guild) {
    const todo = overwritePlan(guild).todo.filter((item) => item.kind === 'mute' && muteAllowed.has(item.channel.id));
    await Promise.all(todo.map((item) => Promise.resolve().then(() => item.channel.permissionOverwrites.edit(item.role, item.wants, { reason: 'Mute: acesso às calls de suporte' })).catch((error) => log.warn(`Mute: suporte #${item.channel.name} não liberado:`, error))));
  }

  async function mute(actorId, userId, { durationMs = null, reason = '', automated = false } = {}) {
    if (!automated && !(await canPunish(actorId))) return 'Somente a Staff pode usar isso.';
    const guild = await guildOf();
    const problems = setup(guild, 'mute');
    if (problems.length) return `Mute não configurado:\n${problems.map((item) => `• ${item}`).join('\n')}`;
    const target = await memberOf(guild, userId);
    if (!target) return 'Esse usuário não está no servidor.';
    const problem = await blocked(guild, actorId, target, automated);
    if (problem) return problem;
    if (store.activePunishment('mute', userId)) return 'Esse membro já está mutado. Use /unmute para liberar.';
    const actor = automated ? null : await memberOf(guild, actorId);
    const actorName = automated ? 'AutoMod' : actor?.user?.username || actorId;
    const { remove, unremovable } = store.activePunishment('jail', userId) ? { remove: [], unremovable: [] } : plan(guild, target);
    const row = store.startPunishment({ kind: 'mute', userId, reason, moderatorId: actorId, expiresAt: durationMs ? now() + durationMs : null, savedRoles: remove, unremovableRoles: unremovable });
    if (!row) return 'Esse membro já está mutado. Use /unmute para liberar.';
    try {
      await ensureSupportAccess(guild);
      const ids = roleIds(target).filter((id) => !remove.includes(id));
      if (!ids.includes(settings.mutedRoleId)) ids.push(settings.mutedRoleId);
      await target.roles.set(ids, reasonOf(reason, actorName));
      if (target.voice?.channelId && !muteAllowed.has(target.voice.channelId)) await target.voice.setChannel(null, reasonOf(reason, actorName)).catch((error) => log.warn('Mute: não consegui tirar da call:', error));
      if (settings.muteVoice && target.voice?.channelId) await target.voice.setMute(true, reasonOf(reason, actorName));
    } catch (error) {
      store.finishPunishment(row.id, { endedBy: actorId, state: 'failed', note: `Falha ao aplicar: ${String(error.message || error).slice(0, 200)}` });
      log.error('Mute falhou:', error);
      return `Não consegui aplicar o mute: ${clip(error.message || error, 200)}. Nenhum registro ficou ativo.`;
    }
    const fresh = (await refresh(guild, userId)) || target;
    const leaks = mutedVisible(guild, fresh);
    const lines = [`🔇 **${target.user.username}** mutado${durationMs ? ` até ${stamp(now() + durationMs)} (${stamp(now() + durationMs, 'R')})` : ' sem prazo de término'}.`];
    if (remove.length) lines.push(`Cargos salvos para restaurar: ${remove.length}.`);
    if (unremovable.length) lines.push(`⚠️ Não removi ${unremovable.length} cargo(s): ${unremovable.map((item) => `${item.name} (${item.why})`).join(', ')}.`);
    lines.push(leaks.length
      ? `⚠️ Bloqueio NÃO garantido em ${leaks.length} canal(is): ${names(leaks)}. O membro ainda os vê (cargo com Administrador ou dono do servidor ignoram o bloqueio). Use /jail-diagnostic.`
      : '✅ Verificado: o membro não vê nenhum canal nem call, só o suporte liberado.');
    lines.push(settings.muteVoice ? 'Voz: mute de servidor ativo (MUTE_VOICE=true).' : 'Voz: não alterada (MUTE_VOICE=false).');
    store.sql('UPDATE punishments SET apply_note = ? WHERE id = ?').run(clip(lines.slice(1).join(' | '), 1500), row.id);
    await record('mute-role', { userId, actorId, reason, label: 'Mute (cargo)', verb: 'mutou', durationMs: row.expires_at ? row.expires_at - row.started_at : null, detail: { until: row.expires_at, notBlocked: leaks.length } });
    return lines.join('\n');
  }

  async function endMute(row, { endedBy, note = null }) {
    const guild = await guildOf();
    const member = await memberOf(guild, row.user_id);
    if (!member) {
      store.finishPunishment(row.id, { endedBy, note: clip(`Membro fora do servidor. ${note || ''}`.trim(), 500) });
      return 'Membro não está no servidor; o mute foi encerrado no registro.';
    }
    const parts = [];
    await unlockMember(guild, member, clip(`Fim do mute • ${note || 'sem motivo'}`, 400));
    const saved = parse(row.saved_roles);
    const jailRow = store.activePunishment('jail', row.user_id);
    const reasonText = clip(`Fim do mute • ${note || 'sem motivo'}`, 400);
    if (jailRow && saved.length) {
      const merged = [...new Set([...parse(jailRow.saved_roles), ...saved])];
      store.sql('UPDATE punishments SET saved_roles = ? WHERE id = ?').run(JSON.stringify(merged), jailRow.id);
      parts.push(`${saved.length} cargo(s) seguem guardados porque o membro está preso.`);
    }
    if (saved.length && !jailRow) {
      const { ok, problems } = await restorePlan(guild, member, saved, true);
      const ids = roleIds(member).filter((id) => id !== settings.mutedRoleId);
      for (const id of ok) if (!ids.includes(id)) ids.push(id);
      await member.roles.set(ids, reasonText);
      parts.push(`Cargo Muted removido. Restaurados: ${ok.length}.`);
      if (problems.length) parts.push(`Não restaurados: ${problems.map((item) => `${item.name} (${item.why})`).join(', ')}.`);
    } else if (member.roles.cache.has(settings.mutedRoleId)) {
      await member.roles.remove(settings.mutedRoleId, reasonText);
      parts.push('Cargo Muted removido.');
    } else {
      parts.push('O membro já estava sem o cargo Muted.');
    }
    if (settings.muteVoice && member.voice?.channelId && member.voice.serverMute) {
      await member.voice.setMute(false, 'Fim do mute').catch((error) => log.warn('Mute de voz não removido:', error));
    }
    store.finishPunishment(row.id, { endedBy, note: clip(`${note || ''} ${parts.join(' ')}`.trim(), 800) });
    return parts.join(' ');
  }

  async function unmute(actorId, userId, { reason = '' } = {}) {
    if (!(await canPunish(actorId))) return 'Somente a Staff pode usar isso.';
    const row = store.activePunishment('mute', userId);
    const guild = await guildOf();
    if (!row) {
      const member = await memberOf(guild, userId);
      if (!member?.roles.cache.has(settings.mutedRoleId)) return 'Esse membro não está mutado.';
      await member.roles.remove(settings.mutedRoleId, clip(`Remoção manual • ${reason || 'sem motivo'}`, 400));
      await record('unmute-role', { userId, actorId, reason, label: 'Fim do mute (sem registro)', verb: 'desmutou', detail: {} });
      return 'O membro tinha o cargo Muted sem registro do bot; o cargo foi removido.';
    }
    if (!store.claimPunishmentEnd(row.id)) return 'Esse mute já está sendo encerrado.';
    try {
      const text = await endMute(row, { endedBy: actorId, note: reason });
      await record('unmute-role', { userId, actorId, reason, label: 'Fim do mute', verb: 'desmutou', detail: {} });
      return `🔊 ${text}${store.activePunishment('jail', userId) ? ' A prisão continua ativa.' : ''}`;
    } catch (error) {
      store.reopenPunishment(row.id);
      log.error('Unmute falhou:', error);
      return `Não consegui remover o cargo: ${clip(error.message || error, 200)}. O mute continua ativo no registro.`;
    }
  }

  function statusText(kind, userId) {
    const label = kind === 'jail' ? 'prisão' : 'mute';
    const row = store.activePunishment(kind, userId);
    if (!row) {
      const last = store.lastPunishment(kind, userId);
      return last
        ? `Sem ${label} ativa. Última: ${stamp(last.started_at)} por <@${last.moderator_id}>, estado ${last.state}${last.ended_at ? `, encerrada ${stamp(last.ended_at, 'R')}` : ''}.`
        : `Sem ${label} ativa e sem histórico.`;
    }
    const lines = [
      `${kind === 'jail' ? '🔒' : '🔇'} **${label} ativa** para <@${userId}>`,
      `Início: ${stamp(row.started_at)} (${stamp(row.started_at, 'R')})`,
      row.expires_at ? `Término previsto: ${stamp(row.expires_at)} (${stamp(row.expires_at, 'R')})` : 'Término: sem prazo definido',
      `Moderador: <@${row.moderator_id}>`,
      `Motivo: ${clip(row.reason || 'não informado', 300)}`,
    ];
    if (kind === 'jail') {
      lines.push(`Cargos salvos: ${parse(row.saved_roles).map((id) => `<@&${id}>`).join(' ') || 'nenhum'}`);
      const kept = parse(row.unremovable_roles);
      if (kept.length) lines.push(`Não removidos: ${kept.map((item) => `${item.name} (${item.why})`).join(', ')}`);
    }
    if (row.apply_note) lines.push(`Verificação ao aplicar: ${clip(row.apply_note, 600)}`);
    return lines.join('\n');
  }

  function statusEmbed(kind, userId) {
    const label = kind === 'jail' ? 'Prisão' : 'Mute';
    const row = store.activePunishment(kind, userId);
    const embed = new EmbedBuilder().setColor(row ? COLORS[kind] : COLORS.info).setFooter({ text: 'RUSS • Moderação' });
    if (!row) {
      const last = store.lastPunishment(kind, userId);
      embed.setTitle(`${label}: sem registro ativo`).setDescription(last
        ? `Último registro: ${stamp(last.started_at)} por <@${last.moderator_id}>${last.ended_at ? `, encerrado ${stamp(last.ended_at, 'R')}` : ''}.`
        : 'Este membro não tem histórico.');
      embed.addFields({ name: 'Membro', value: `<@${userId}>`, inline: true });
      return embed;
    }
    embed.setTitle(`${label} ativo`).addFields(
      { name: 'Membro', value: `<@${userId}>`, inline: true },
      { name: 'Moderador', value: `<@${row.moderator_id}>`, inline: true },
      { name: 'Término', value: row.expires_at ? `${stamp(row.expires_at, 'R')}\n${stamp(row.expires_at)}` : 'Sem prazo', inline: true },
      { name: 'Início', value: stamp(row.started_at), inline: true },
      { name: 'Motivo', value: clip(row.reason || 'Não informado', 300), inline: true },
    );
    if (kind === 'jail') {
      const saved = parse(row.saved_roles).map((id) => `<@&${id}>`).join(' ');
      embed.addFields({ name: 'Cargos guardados', value: clip(saved || 'Nenhum', 1000) });
      const kept = parse(row.unremovable_roles);
      if (kept.length) embed.addFields({ name: 'Não removidos', value: clip(kept.map((item) => `${item.name} (${item.why})`).join(', '), 1000) });
    }
    if (row.apply_note) embed.addFields({ name: 'Verificação ao aplicar', value: clip(noEmoji(row.apply_note), 1000) });
    return embed;
  }

  function resultEmbed(name, userId, actorId, reason, durationMs, text) {
    const titles = { jail: 'Prisão aplicada', mute: 'Mute aplicado', unjail: 'Prisão encerrada', unmute: 'Mute encerrado' };
    const embed = new EmbedBuilder().setColor(name === 'jail' ? COLORS.jail : name === 'mute' ? COLORS.mute : COLORS.free)
      .setTitle(titles[name]).setFooter({ text: 'RUSS • Moderação' })
      .addFields({ name: 'Membro', value: `<@${userId}>`, inline: true }, { name: 'Moderador', value: `<@${actorId}>`, inline: true });
    if (name === 'jail' || name === 'mute') embed.addFields({ name: 'Duração', value: durationMs ? `${durationText(durationMs)}` : 'Sem prazo', inline: true });
    if (reason) embed.addFields({ name: 'Motivo', value: clip(reason, 500) });
    const details = String(text).split('\n').slice(1).map(noEmoji).filter(Boolean).join('\n');
    if (details) embed.addFields({ name: name === 'jail' || name === 'mute' ? 'Verificação' : 'Detalhes', value: clip(details, 1000) });
    return embed;
  }

  async function diagnose(actorId) {
    if (!(await canPunish(actorId))) return 'Somente a Staff pode usar isso.';
    const guild = await guildOf();
    const lines = ['**Diagnóstico de prisão e mute**'];
    const me = guild.members.me;
    lines.push(me?.permissions?.has(PermissionFlagsBits.ManageRoles) ? '✅ Bot tem Gerenciar Cargos.' : '❌ Bot sem Gerenciar Cargos.');
    for (const kind of ['jail', 'mute']) {
      const problems = setup(guild, kind);
      lines.push(...(problems.length ? problems.map((item) => `❌ ${item}`) : [`✅ Configuração de ${kind === 'jail' ? 'prisão' : 'mute'} encontrada e abaixo do bot.`]));
    }
    const jailRole = guild.roles.cache.get(settings.jailRoleId);
    const mutedRole = guild.roles.cache.get(settings.mutedRoleId);
    if (jailRole) {
      const jailChannel = guild.channels.cache.get(settings.jailChannelId);
      const outside = [];
      for (const channel of guild.channels.cache.values()) {
        if (THREADS.has(channel.type) || channel.type === ChannelType.GuildCategory || allowed.has(channel.id)) continue;
        if (channel.permissionsFor(jailRole)?.has(PermissionFlagsBits.ViewChannel)) outside.push(channel);
      }
      const perms = jailChannel?.permissionsFor(jailRole);
      lines.push(perms?.has(PermissionFlagsBits.ViewChannel) ? '✅ O cargo Prisão vê o canal da prisão.' : '❌ O cargo Prisão NÃO vê o canal da prisão: libere Ver Canal para ele.');
      const canWrite = Boolean(perms?.has(PermissionFlagsBits.SendMessages));
      lines.push(canWrite === settings.jailCanWrite ? `✅ Escrita no canal da prisão confere com JAIL_CAN_WRITE=${settings.jailCanWrite}.` : `⚠️ JAIL_CAN_WRITE=${settings.jailCanWrite}, mas o cargo Prisão ${canWrite ? 'PODE' : 'NÃO pode'} escrever no canal. Ajuste a permissão do canal.`);
      lines.push(outside.length ? `⚠️ Canais que o cargo Prisão ainda vê (negar Ver Canal para o cargo Prisão): ${names(outside, 20)}` : '✅ Só com o cargo Prisão e @everyone, nenhum outro canal fica visível.');
      lines.push('Aviso: o diagnóstico olha cargo + @everyone. Cargos de integração não removíveis e permissões individuais só aparecem na verificação feita a cada /jail.');
    }
    if (mutedRole) {
      const open = [];
      for (const channel of guild.channels.cache.values()) {
        if (THREADS.has(channel.type) || channel.id === settings.jailChannelId || muteAllowed.has(channel.id)) continue;
        if (channel.permissionsFor(mutedRole)?.has(PermissionFlagsBits.ViewChannel)) open.push(channel);
      }
      lines.push(open.length ? `⚠️ Canais que o cargo Muted ainda vê (rode /jail-setup): ${names(open, 20)}` : '✅ O cargo Muted só vê as calls de suporte liberadas, nos canais verificados.');
    }
    lines.push('Intents: sem Server Members Intent (LOG_PRIVILEGED=true), o bot não restaura prisão/mute quando o membro volta ao servidor.');
    lines.push('Sapphire/Loritta: se algum deles devolve cargos ou verificação, a prisão perde efeito. Veja o README.');
    return clip(lines.join('\n'), 1950);
  }

  async function release(row, { endedBy, note }) {
    if (!store.claimPunishmentEnd(row.id)) return;
    try {
      const result = row.kind === 'jail' ? await endJail(row, { endedBy, note }) : await endMute(row, { endedBy, note });
      failed.delete(row.id);
      await record(row.kind === 'jail' ? 'unjail' : 'unmute-role', {
        userId: row.user_id, actorId: endedBy, reason: note, label: row.kind === 'jail' ? 'Prisão expirou' : 'Mute expirou', verb: row.kind === 'jail' ? 'liberou da prisão' : 'desmutou', detail: { automatic: true, result: clip(typeof result === 'string' ? result : result.text, 400) },
      });
    } catch (error) {
      store.reopenPunishment(row.id);
      failed.set(row.id, now() + RETRY_MS);
      log.warn(`Liberação automática (${row.kind} ${row.user_id}) adiada:`, error);
    }
  }

  const TRAPPED = [
    ['Ainda preso, mas falta pouco.', 'Still locked up, but not for long.'],
    ['A cela está silenciosa. O relógio, não.', 'The cell is quiet. The clock is not.'],
    ['Paciência: a pena está acabando.', 'Hang in there: the sentence is running out.'],
    ['Contando os minutos para a liberdade.', 'Counting the minutes to freedom.'],
  ];
  const FREE = [
    ['Uhul! Falta menos de 1 minuto para você ser solto!', 'Woohoo! Less than 1 minute until you are free!'],
    ['É agora! Menos de 1 minuto de cela!', 'Almost there! Less than 1 minute left!'],
  ];

  async function countdown() {
    const step = 5 * 60_000;
    for (const row of store.listActivePunishments('jail')) {
      if (row.state !== 'active' || !row.expires_at) continue;
      const remaining = row.expires_at - now();
      if (remaining <= 0 || remaining > settings.countdownWindowMs) continue;
      const key = `jail_countdown:${row.id}`;
      const last = Number(store.getMeta(key) ?? Infinity);
      const total = row.expires_at - row.started_at;
      let milestone = null;
      if (remaining <= 60_000) milestone = 1;
      else {
        const eligible = Math.ceil(remaining / step);
        if (eligible * step < total && eligible * step <= settings.countdownWindowMs) milestone = eligible * 5;
      }
      if (milestone === null || milestone >= last) continue;
      store.setMeta(key, String(milestone));
      const final = milestone === 1;
      const minutes = Math.max(1, Math.ceil(remaining / 60_000));
      const [pt, en] = pickOne(final ? FREE : TRAPPED);
      const gif = pickOne(final ? settings.freedomGifs : settings.countdownGifs);
      const stamp = Math.floor(row.expires_at / 1000);
      const body = [
        final ? pt : `${pt} Faltam cerca de **${minutes} min**.`,
        final ? en : `${en} About **${minutes} min** left.`,
        `Libera <t:${stamp}:R> (<t:${stamp}:T>).`,
      ].filter(Boolean).join('\n');
      const channel = await client.channels.fetch(settings.jailChannelId).catch(() => null);
      if (channel?.send) {
        const posted = await sendWithGif(channel, body, gif, { content: `<@${row.user_id}>`, allowedMentions: { users: [row.user_id] } }).catch((error) => { log.warn('Prisão: aviso de tempo no canal falhou:', error); return null; });
        ephemeral?.track(posted, 120_000);
      }
      const user = await client.users?.fetch?.(row.user_id).catch(() => null);
      if (user?.send) {
        const direct = await sendWithGif(user, body, gif).catch(() => null);
        ephemeral?.track(direct);
      }
    }
  }

  async function sweep() {
    await countdown().catch((error) => log.warn('Prisão: contagem regressiva falhou:', error));
    for (const row of store.duePunishments()) {
      if ((failed.get(row.id) || 0) > now()) continue;
      await release(row, { endedBy: 'sistema', note: 'Duração terminou' });
    }
  }

  async function onMemberAdd(member) {
    if (member.guild?.id !== config.guildId) return;
    const jailRow = store.activePunishment('jail', member.id);
    const muteRow = store.activePunishment('mute', member.id);
    if (!jailRow && !muteRow) return;
    try {
      if (jailRow && !setup(member.guild, 'jail').length) {
        const { remove, mutedAdded } = await isolate(member.guild, member, 'Prisão ativa: membro voltou ao servidor');
        if (mutedAdded) store.sql('UPDATE punishments SET muted_by_jail = 1 WHERE id = ?').run(jailRow.id);
        const saved = [...new Set([...parse(jailRow.saved_roles), ...remove])];
        store.sql('UPDATE punishments SET saved_roles = ? WHERE id = ?').run(JSON.stringify(saved), jailRow.id);
        await logs?.moderation({ label: 'Prisão reaplicada ao voltar', targetId: member.id, actorId: client.user?.id || 'sistema', reason: jailRow.reason, detail: {} });
      }
      if (muteRow && !setup(member.guild, 'mute').length) await member.roles.add(settings.mutedRoleId, 'Mute ativo: membro voltou ao servidor');
    } catch (error) {
      log.warn('Punição não restaurada ao voltar:', error);
    }
  }

  async function onMemberUpdate(before, after) {
    if (after.guild?.id !== config.guildId || before.partial) return;
    const jailRow = store.activePunishment('jail', after.id);
    const muteRow = store.activePunishment('mute', after.id);
    const was = new Set(roleIds(before));
    const is = new Set(roleIds(after));
    const added = [...is].filter((id) => !was.has(id));
    const removed = [...was].filter((id) => !is.has(id));
    if (!muteRow && !jailRow && settings.mutedRoleId && added.includes(settings.mutedRoleId)) {
      const { remove, unremovable } = plan(after.guild, after);
      const manual = store.startPunishment({ kind: 'mute', userId: after.id, reason: 'Cargo Muted aplicado manualmente', moderatorId: client.user?.id || 'sistema', expiresAt: null, savedRoles: remove, unremovableRoles: unremovable });
      if (manual) {
        await ensureSupportAccess(after.guild);
        if (remove.length) await after.roles.set(roleIds(after).filter((id) => !remove.includes(id)), 'Cargo Muted aplicado manualmente').catch((error) => log.warn('Mute manual: cargos não removidos:', error));
        await logs?.moderation({ label: 'Cargo Muted aplicado manualmente', targetId: after.id, actorId: client.user?.id || 'sistema', reason: null, detail: {} }).catch(() => {});
      }
      return;
    }
    if (!jailRow && !muteRow) return;
    const report = (label, detail) => logs?.moderation({ label, targetId: after.id, actorId: client.user?.id || 'sistema', reason: null, detail }).catch(() => {});
    if (jailRow) {
      if (removed.includes(settings.jailRoleId)) await report('Cargo Prisão removido fora do bot', { aviso: 'a prisão segue ativa no registro; use /unjail' });
      const regained = added.filter((id) => id !== settings.jailRoleId && id !== settings.mutedRoleId && !settings.keepRoleIds.includes(id));
      if (regained.length) {
        await report('Cargo recebido durante a prisão', { cargos: regained.join(','), removidos: settings.removeRegained });
        if (settings.removeRegained) await after.roles.remove(regained, 'Prisão ativa: cargo reaplicado').catch((error) => log.warn('Cargo reaplicado não removido:', error));
      }
    }
    if (muteRow && removed.includes(settings.mutedRoleId)) await report('Cargo Muted removido fora do bot', { aviso: 'o mute segue ativo no registro; use /unmute' });
  }

  async function onJailMessage(message) {
    if (!message.guild || message.guild.id !== config.guildId || message.author?.bot) return;
    if (message.channelId !== settings.jailChannelId || !store.activePunishment('jail', message.author.id)) return;
    const okRoles = new Set(settings.jailMentionRoleIds);
    const users = [...(message.mentions?.users?.values?.() || [])].filter((user) => user.id !== message.author.id);
    const roles = [...(message.mentions?.roles?.values?.() || [])];
    const badRole = roles.some((role) => !okRoles.has(role.id));
    if (!users.length && !badRole && !message.mentions?.everyone) return;
    await message.delete().catch((error) => log.warn('Prisão: não consegui apagar menção proibida:', error));
    const notice = await message.channel.send({ content: `<@${message.author.id}> aqui você só pode mencionar os cargos da equipe liberados. / Here you can only mention the allowed staff roles.`, allowedMentions: { users: [message.author.id] } }).catch(() => null);
    if (notice) setTimeout(() => notice.delete().catch(() => {}), 8000).unref?.();
  }

  async function onVoice(before, after) {
    if (after.guild?.id === config.guildId && after.channelId && after.member && !allowed.has(after.channelId) && store.activePunishment('jail', after.id)) {
      await after.disconnect('Prisão ativa: sem acesso a canais de voz').catch((error) => log.warn('Prisão: não consegui tirar da call:', error));
      return;
    }
    if (after.guild?.id === config.guildId && after.channelId && after.member && !muteAllowed.has(after.channelId) && store.activePunishment('mute', after.id)) {
      await after.disconnect('Mute ativo: só as calls de suporte são permitidas').catch((error) => log.warn('Mute: não consegui tirar da call:', error));
      return;
    }
    if (!settings.muteVoice || after.guild?.id !== config.guildId || !after.channelId || after.serverMute || !after.member) return;
    if (store.activePunishment('mute', after.id)) await after.setMute(true, 'Mute ativo').catch((error) => log.warn('Mute de voz não aplicado:', error));
  }

  async function isOwnerActor(actorId) {
    const guild = await guildOf();
    if (actorId === guild.ownerId) return true;
    const actor = await memberOf(guild, actorId);
    return Boolean(actor && config.ownerRoleId && actor.roles.cache.has(config.ownerRoleId));
  }

  function overwriteMet(channel, role, wants) {
    const current = channel.permissionOverwrites?.cache?.get(role.id);
    return Object.entries(wants).every(([name, value]) => {
      const bit = PermissionFlagsBits[name];
      if (value === null) return !current?.allow?.has(bit) && !current?.deny?.has(bit);
      return Boolean(current?.[value ? 'allow' : 'deny']?.has(bit));
    });
  }

  function overwritePlan(guild, only) {
    const jailRole = guild.roles.cache.get(settings.jailRoleId);
    const mutedRole = guild.roles.cache.get(settings.mutedRoleId);
    const problems = [];
    if (!jailRole) problems.push('Cargo Prisão não encontrado.');
    if (!mutedRole) problems.push('Cargo Muted não encontrado.');
    if (!guild.channels.cache.get(settings.jailChannelId)) problems.push('Canal da prisão não encontrado.');
    const todo = [];
    let jailDone = 0;
    let muteDone = 0;
    for (const channel of only ? [only] : guild.channels.cache.values()) {
      if (THREADS.has(channel.type)) continue;
      if (jailRole) {
        let wants = VOICE.has(channel.type) ? { ViewChannel: false, Connect: false } : { ViewChannel: false };
        if (channel.id === settings.jailChannelId) wants = { ViewChannel: true, ReadMessageHistory: true, SendMessages: settings.jailCanWrite };
        else if (allowed.has(channel.id)) wants = VOICE.has(channel.type) ? { ViewChannel: true, Connect: true, Speak: true } : { ViewChannel: true, ReadMessageHistory: true, SendMessages: true };
        if (overwriteMet(channel, jailRole, wants)) jailDone += 1;
        else todo.push({ channel, role: jailRole, wants, kind: 'prisão' });
      }
      if (mutedRole && channel.id !== settings.jailChannelId) {
        let wants;
        const noSend = Object.fromEntries(MUTE_DENY.map((name) => [name, false]));
        if (muteAllowed.has(channel.id)) wants = VOICE.has(channel.type) ? { ViewChannel: true, Connect: true, Speak: true } : { ViewChannel: true, ReadMessageHistory: true, SendMessages: true };
        else if (VOICE.has(channel.type)) wants = { ViewChannel: false, Connect: false, ...noSend };
        else wants = { ViewChannel: false, ...noSend };
        if (overwriteMet(channel, mutedRole, wants)) muteDone += 1;
        else todo.push({ channel, role: mutedRole, wants, kind: 'mute' });
      }
    }
    return { problems, todo, jailDone, muteDone };
  }

  function overwriteSummary(plan) {
    const jail = plan.todo.filter((item) => item.kind === 'prisão');
    const mute = plan.todo.filter((item) => item.kind === 'mute');
    const lines = ['**Permissões de prisão e mute nos canais**'];
    lines.push(`🔒 Prisão: ${jail.length} canal(is)/categoria(s) a alterar, ${plan.jailDone} já corretos. Nega Ver Canal em tudo, menos no canal da prisão.`);
    if (jail.length) lines.push(`   ${names(jail.map((item) => item.channel), 10)}`);
    lines.push(`🔇 Mute: ${mute.length} a alterar, ${plan.muteDone} já corretos. Esconde todos os canais e calls do Muted, menos as calls de suporte liberadas (o canal da prisão fica de fora).`);
    if (mute.length) lines.push(`   ${names(mute.map((item) => item.channel), 10)}`);
    lines.push('Isso só mexe nas permissões desses dois cargos. Canais criados depois são configurados automaticamente pelo bot.');
    return lines.join('\n');
  }

  async function configure(interaction) {
    await interaction.deferReply({ flags: EPHEMERAL });
    if (!(await isOwnerActor(interaction.user.id))) return interaction.editReply({ content: 'Somente Owners podem usar isso.' });
    const guild = await guildOf();
    const plan = overwritePlan(guild);
    if (plan.problems.length) return interaction.editReply({ content: `Não dá para configurar:\n${plan.problems.map((item) => `• ${item}`).join('\n')}` });
    if (!guild.members.me?.permissions?.has(PermissionFlagsBits.ManageRoles)) return interaction.editReply({ content: 'O bot precisa da permissão Gerenciar Cargos.' });
    if (!plan.todo.length) return interaction.editReply({ content: clip(`${overwriteSummary(plan)}\n✅ Nada a alterar.`, 1990) });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`${CONFIG_BUTTON}apply:${interaction.user.id}`).setLabel(`Aplicar em ${plan.todo.length} alteração(ões)`).setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`${CONFIG_BUTTON}cancel:${interaction.user.id}`).setLabel('Cancelar').setStyle(ButtonStyle.Secondary),
    );
    return interaction.editReply({ content: clip(`${overwriteSummary(plan)}\nNada foi alterado ainda. Confirme para aplicar.`, 1990), components: [row] });
  }

  async function onConfigButton(interaction) {
    if (!interaction.isButton() || !interaction.customId.startsWith(CONFIG_BUTTON) || interaction.guildId !== config.guildId) return;
    const [, , action, actorId] = interaction.customId.split(':');
    if (interaction.user.id !== actorId || !(await isOwnerActor(interaction.user.id))) {
      return interaction.reply({ content: 'Somente quem abriu este painel, sendo Owner, pode usar estes botões.', flags: EPHEMERAL });
    }
    if (action === 'cancel') return interaction.update({ content: 'Cancelado. Nada foi alterado.', components: [] });
    await interaction.update({ content: 'Aplicando as permissões. Pode levar alguns minutos.', components: [] });
    const guild = await guildOf();
    const plan = overwritePlan(guild);
    const actorName = interaction.user.username || actorId;
    let changed = 0;
    const failures = [];
    for (const item of plan.todo) {
      try {
        await item.channel.permissionOverwrites.edit(item.role, item.wants, { reason: `Configuração de ${item.kind} • por ${actorName}` });
        changed += 1;
      } catch (error) {
        failures.push(`#${item.channel.name} (${item.kind}): ${clip(error.message || error, 60)}`);
      }
    }
    const lines = [`✅ ${changed} de ${plan.todo.length} alteração(ões) aplicadas.`];
    if (failures.length) lines.push(`⚠️ ${failures.length} falharam. O bot precisa de Gerenciar Cargos e Ver Canal nesses canais:\n${failures.slice(0, 8).map((item) => `• ${item}`).join('\n')}`);
    lines.push('Rode `/jail-diagnostic` para conferir o resultado.');
    log.info(`Permissões de prisão/mute: ${changed} aplicadas por ${actorId}, ${failures.length} falhas.`);
    return interaction.editReply({ content: clip(lines.join('\n'), 1990), components: [] });
  }

  async function onCommand(interaction) {
    if (!interaction.isChatInputCommand() || !COMMANDS.has(interaction.commandName) || interaction.guildId !== config.guildId) return;
    if (interaction.commandName === 'jail-setup') return configure(interaction);
    await interaction.deferReply({ flags: EPHEMERAL });
    const name = interaction.commandName;
    const user = interaction.options.getUser('member');
    const resolved = reasons ? reasons.resolve(interaction.options.getString('reason') || '') : { text: interaction.options.getString('reason') || '', durationMs: null };
    const reason = resolved.text;
    try {
      let text;
      let payload = null;
      const wasActive = (kind) => Boolean(user && store.activePunishment(kind, user.id));
      const before = { jail: wasActive('jail'), mute: wasActive('mute') };
      if (name === 'jail-diagnostic') {
        text = await diagnose(interaction.user.id);
      } else if (!(await canPunish(interaction.user.id))) {
        text = 'Somente a Staff pode usar isso.';
      } else if (name === 'jail-status' || name === 'mute-status') {
        payload = { embeds: [statusEmbed(name === 'jail-status' ? 'jail' : 'mute', user.id)], allowedMentions: { parse: [] } };
      } else if (name === 'unjail') {
        text = await unjail(interaction.user.id, user.id, { reason, restore: interaction.options.getBoolean('restore') ?? true });
      } else if (name === 'unmute') {
        text = await unmute(interaction.user.id, user.id, { reason });
      } else {
        const duration = parseDuration(interaction.options.getString('duration'));
        if (!duration.error && !duration.ms && resolved.durationMs) duration.ms = resolved.durationMs;
        text = duration.error || await (name === 'jail' ? jail : mute)(interaction.user.id, user.id, { durationMs: duration.ms, reason });
        if (!duration.error && !before[name] && wasActive(name)) payload = { embeds: [resultEmbed(name, user.id, interaction.user.id, reason, duration.ms, text)], allowedMentions: { parse: [] } };
      }
      if (!payload && (name === 'unjail' || name === 'unmute') && before[name === 'unjail' ? 'jail' : 'mute'] && !wasActive(name === 'unjail' ? 'jail' : 'mute')) {
        payload = { embeds: [resultEmbed(name, user.id, interaction.user.id, reason, null, text)], allowedMentions: { parse: [] } };
      }
      await interaction.editReply(payload ?? { content: clip(text, 1990), allowedMentions: { parse: [] } });
    } catch (error) {
      log.error('Punições:', error);
      await interaction.editReply({ content: `Não consegui executar: ${clip(error.message || error, 200)}` });
    }
  }

  async function start() {
    await sweep().catch((error) => log.error('Punições vencidas:', error));
    timer = setInterval(() => sweep().catch((error) => log.error('Punições vencidas:', error)), SWEEP_MS);
    timer.unref?.();
  }

  const safe = (name, handler) => (...args) => handler(...args).catch((error) => log.error(`${name}:`, error));
  async function onChannelCreate(channel) {
    if (!channel?.guild || channel.guild.id !== config.guildId || THREADS.has(channel.type)) return;
    const plan = overwritePlan(channel.guild, channel);
    if (plan.problems.length || !plan.todo.length) return;
    for (const item of plan.todo) {
      try {
        await item.channel.permissionOverwrites.edit(item.role, item.wants, { reason: `Canal novo: configuração automática de ${item.kind}` });
      } catch (error) {
        log.warn?.(`Canal novo #${channel.name} (${item.kind}): ${clip(error.message || error, 80)}`);
      }
    }
  }

  function attach() {
    client.on(Events.ChannelCreate, safe('Punições (canal novo)', onChannelCreate));
    client.on(Events.InteractionCreate, safe('Punições', onCommand));
    client.on(Events.InteractionCreate, safe('Punições (permissões)', onConfigButton));
    client.on(Events.GuildMemberAdd, safe('Punições (entrada)', onMemberAdd));
    client.on(Events.GuildMemberRemove, safe('Punições (saída)', onMemberRemove));
    client.on(Events.GuildMemberUpdate, safe('Punições (cargos)', onMemberUpdate));
    client.on(Events.VoiceStateUpdate, safe('Punições (voz)', onVoice));
    client.on(Events.MessageCreate, safe('Prisão (menções)', onJailMessage));
  }

  return { jail, unjail, mute, unmute, statusText, diagnose, sweep, start, stop: () => clearInterval(timer), attach, countdown, onChannelCreate, onJailMessage, onCommand, onMemberAdd, onMemberRemove, cleanJailChannel, onMemberUpdate, onVoice, parseDuration };
}

module.exports = { createPunishments, parseDuration, COMMANDS };
