const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, Events, MessageFlags, StringSelectMenuBuilder } = require('discord.js');
const { REWARDS } = require('./xpDefaults');

const EPHEMERAL = MessageFlags.Ephemeral;
const META_KEY = 'xp_v1';
const PANELS_KEY = 'xp_panels_v1';
const XP_PER_LEVEL = 1000;
const DAY_OFFSET_MS = -3 * 3_600_000;
const PAGE = 10;
const REFRESH_MS = 5 * 60_000;
const COLOR = 0xD4AF37;
const COMMANDS = new Set(['rank', 'leaderboard', 'xp-panel', 'xp-set', 'xp-add', 'xp-reset', 'xp-reset-all', 'xp-sync']);
const DENIED = 'Só quem tem os cargos autorizados pode fazer isso. / Authorized roles only.';
const ID = /^\d{5,25}$/;
const METRICS = { xp: ['xp', 'XP'], messages: ['messages', 'Mensagens'], voice: ['voice_seconds', 'Tempo em call'] };
const PERIODS = { today: [1, 'Hoje'], week: [7, '7 dias'], month: [30, '30 dias'], all: [0, 'Total'] };
const KEEP_DAYS = 400;

const DEFAULTS = {
  enabled: true,
  message: { min: 10, max: 15, cooldownSeconds: 60 },
  voice: { enabled: true, perMinute: 5, requireCompany: true },
  rewardMode: 'replace',
  rewards: REWARDS.map(([xp, roleId, name]) => ({ xp, roleId, name })),
  blockedChannelIds: [],
  blockedRoleIds: [],
  blockedVoiceChannelIds: [],
  bonuses: [],
  levelUp: { enabled: true, mode: 'channel', channelId: '1580004897338826825', onlyRewards: false, imageUrl: 'https://i.ibb.co/xKckJCZV/3d2f9945-df2c-4cbb-b1ab-4b288a0daa99.png', message: '{user} chegou ao nível {level} e ganhou o cargo {role}.\n{user} reached level {level} and got the role {role}.', messageNoRole: '{user} chegou ao nível {level}!\n{user} reached level {level}!' },
};

const number = (value) => Number(value || 0).toLocaleString('pt-BR');
const clip = (value, size) => (String(value ?? '').length > size ? `${String(value).slice(0, size - 1)}…` : String(value ?? ''));
const levelOf = (xp) => Math.floor(Math.max(0, xp) / XP_PER_LEVEL);
const spanOf = (seconds) => {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return '0min';
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  return [days && `${days}d`, hours && `${hours}h`, rest && `${rest}min`].filter(Boolean).join(' ');
};

function ids(input, label) {
  const raw = Array.isArray(input) ? input : String(input || '').split(/[\s,;]+/);
  const list = [...new Set(raw.map((item) => String(item).trim()).filter(Boolean))];
  const bad = list.find((item) => !ID.test(item));
  if (bad) throw new Error(`${label}: ID inválido (${clip(bad, 30)}).`);
  return list;
}

function parseRewards(input) {
  const rows = Array.isArray(input) ? input : String(input || '').split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const match = line.match(/^(\d+)\s+(\d{5,25})(?:\s+(.*))?$/);
    if (!match) throw new Error(`Recompensa inválida: "${clip(line, 60)}". Use: XP IDdoCargo Nome.`);
    return { xp: Number(match[1]), roleId: match[2], name: (match[3] || '').trim() };
  });
  if (rows.length > 300) throw new Error('No máximo 300 recompensas.');
  for (const row of rows) {
    if (!Number.isSafeInteger(row.xp) || row.xp < 0) throw new Error('XP da recompensa inválido.');
    if (!ID.test(String(row.roleId))) throw new Error(`ID de cargo inválido: ${clip(row.roleId, 30)}.`);
  }
  return rows.map((row) => ({ xp: row.xp, roleId: String(row.roleId), name: clip(row.name || '', 100) })).sort((a, b) => a.xp - b.xp);
}

const rewardsToText = (rewards) => rewards.map((item) => `${item.xp} ${item.roleId} ${item.name}`.trim()).join('\n');

function parseBonuses(input) {
  const rows = Array.isArray(input) ? input : String(input || '').split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const match = line.match(/^(role|channel)\s+(\d{5,25})\s+(\d+(?:[.,]\d+)?)$/i);
    if (!match) throw new Error(`Bônus inválido: "${clip(line, 60)}". Use: role|channel ID multiplicador (ex.: role 123456789 1.5).`);
    return { kind: match[1].toLowerCase(), id: match[2], multiplier: Number(match[3].replace(',', '.')) };
  });
  if (rows.length > 100) throw new Error('No máximo 100 bônus.');
  for (const row of rows) {
    if (!['role', 'channel'].includes(row.kind) || !ID.test(String(row.id))) throw new Error('Bônus com tipo ou ID inválido.');
    if (!(row.multiplier >= 0.1 && row.multiplier <= 20)) throw new Error('O multiplicador do bônus vai de 0.1 a 20.');
  }
  return rows.map((row) => ({ kind: row.kind, id: String(row.id), multiplier: Number(row.multiplier) }));
}

const bonusesToText = (bonuses) => bonuses.map((item) => `${item.kind} ${item.id} ${item.multiplier}`).join('\n');

function normalize(input = {}) {
  const base = structuredClone(DEFAULTS);
  const out = { ...base, ...input };
  out.message = { ...base.message, ...(input.message || {}) };
  out.voice = { ...base.voice, ...(input.voice || {}) };
  out.levelUp = { ...base.levelUp, ...(input.levelUp || {}) };
  out.enabled = input.enabled === undefined ? base.enabled : Boolean(input.enabled);
  out.voice.enabled = Boolean(out.voice.enabled);
  out.voice.requireCompany = Boolean(out.voice.requireCompany);
  out.levelUp.enabled = Boolean(out.levelUp.enabled);
  out.levelUp.onlyRewards = Boolean(out.levelUp.onlyRewards);
  out.message.min = Math.floor(Number(out.message.min));
  out.message.max = Math.floor(Number(out.message.max));
  out.message.cooldownSeconds = Math.floor(Number(out.message.cooldownSeconds));
  if (!(out.message.min >= 0 && out.message.max >= out.message.min && out.message.max <= 1000)) throw new Error('XP por mensagem: mínimo e máximo de 0 a 1000, com o mínimo não maior que o máximo.');
  if (!(out.message.cooldownSeconds >= 0 && out.message.cooldownSeconds <= 3600)) throw new Error('Intervalo entre mensagens: de 0 a 3600 segundos.');
  out.voice.perMinute = Math.floor(Number(out.voice.perMinute));
  if (!(out.voice.perMinute >= 0 && out.voice.perMinute <= 1000)) throw new Error('XP por minuto em call: de 0 a 1000.');
  if (!['replace', 'stack'].includes(out.rewardMode)) throw new Error('Estilo de recompensa inválido.');
  out.rewards = parseRewards(out.rewards);
  out.bonuses = parseBonuses(out.bonuses);
  out.blockedChannelIds = ids(out.blockedChannelIds, 'Canais bloqueados');
  out.blockedRoleIds = ids(out.blockedRoleIds, 'Cargos bloqueados');
  out.blockedVoiceChannelIds = ids(out.blockedVoiceChannelIds, 'Calls bloqueadas');
  if (!['same', 'channel', 'dm'].includes(out.levelUp.mode)) throw new Error('Destino da mensagem de nível inválido.');
  out.levelUp.channelId = String(out.levelUp.channelId || '').trim();
  if (out.levelUp.channelId && !ID.test(out.levelUp.channelId)) throw new Error('ID do canal da mensagem de nível inválido.');
  if (out.levelUp.mode === 'channel' && !out.levelUp.channelId) throw new Error('Informe o canal da mensagem de nível.');
  out.levelUp.message = String(out.levelUp.message || '').trim().slice(0, 1000) || base.levelUp.message;
  return out;
}

function planRewards(settings, xp, held) {
  const eligible = settings.rewards.filter((item) => item.xp <= xp);
  const all = new Set(settings.rewards.map((item) => item.roleId));
  let wanted = eligible.map((item) => item.roleId);
  if (settings.rewardMode === 'replace' && eligible.length) {
    const top = Math.max(...eligible.map((item) => item.xp));
    wanted = eligible.filter((item) => item.xp === top).map((item) => item.roleId);
  }
  const want = new Set(wanted);
  const add = [...want].filter((id) => !held(id));
  const remove = settings.rewardMode === 'replace' ? [...all].filter((id) => !want.has(id) && held(id)) : [];
  return { add, remove, wanted: [...want] };
}

function createXp({ client, config, store, access, isStaff = async () => false, log, now = Date.now, random = Math.random }) {
  let cache = null;
  const lastMessage = new Map();
  let voiceTimer = null;
  let panelTimer = null;
  let cleanedAt = 0;

  function settings() {
    if (cache) return cache;
    let saved = {};
    try {
      saved = JSON.parse(store.getMeta(META_KEY) || '{}') || {};
    } catch {
      saved = {};
    }
    try {
      cache = normalize(saved);
    } catch {
      cache = normalize({});
    }
    return cache;
  }

  function save(patch) {
    const next = normalize({ ...settings(), ...patch, message: { ...settings().message, ...(patch.message || {}) }, voice: { ...settings().voice, ...(patch.voice || {}) }, levelUp: { ...settings().levelUp, ...(patch.levelUp || {}) } });
    store.setMeta(META_KEY, JSON.stringify(next));
    cache = next;
    return next;
  }

  const dayKey = (ms = now()) => new Date(ms + DAY_OFFSET_MS).toISOString().slice(0, 10);
  const sinceKey = (days) => dayKey(now() - (days - 1) * 86_400_000);

  const getUser = (userId) => store.sql('SELECT * FROM xp_users WHERE user_id = ?').get(userId) || null;

  function addXp(userId, { xp = 0, messages = 0, voiceSeconds = 0, stamp = false }) {
    return store.transaction(() => {
      const before = getUser(userId);
      const at = now();
      store.sql(`INSERT INTO xp_users (user_id, xp, messages, voice_seconds, last_message_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id) DO UPDATE SET xp = MAX(0, xp + excluded.xp), messages = messages + excluded.messages, voice_seconds = voice_seconds + excluded.voice_seconds,
        last_message_at = CASE WHEN excluded.last_message_at > 0 THEN excluded.last_message_at ELSE last_message_at END, updated_at = excluded.updated_at`)
        .run(userId, Math.max(0, xp), messages, voiceSeconds, stamp ? at : 0, at);
      if (xp > 0 || messages || voiceSeconds) {
        store.sql(`INSERT INTO xp_daily (day, user_id, xp, messages, voice_seconds) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT (day, user_id) DO UPDATE SET xp = xp + excluded.xp, messages = messages + excluded.messages, voice_seconds = voice_seconds + excluded.voice_seconds`)
          .run(dayKey(at), userId, Math.max(0, xp), messages, voiceSeconds);
      }
      return { before, after: getUser(userId) };
    });
  }

  function setXp(userId, value) {
    const amount = Math.max(0, Math.floor(Number(value)));
    if (!Number.isFinite(amount)) throw new Error('Valor de XP inválido.');
    return store.transaction(() => {
      const before = getUser(userId);
      store.sql(`INSERT INTO xp_users (user_id, xp, updated_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET xp = excluded.xp, updated_at = excluded.updated_at`).run(userId, amount, now());
      return { before, after: getUser(userId) };
    });
  }

  function resetUser(userId) {
    store.transaction(() => {
      store.sql('DELETE FROM xp_users WHERE user_id = ?').run(userId);
      store.sql('DELETE FROM xp_daily WHERE user_id = ?').run(userId);
    });
    lastMessage.delete(userId);
  }

  function resetAll() {
    store.transaction(() => {
      store.sql('DELETE FROM xp_users').run();
      store.sql('DELETE FROM xp_daily').run();
    });
    lastMessage.clear();
  }

  function resetActivity() {
    store.transaction(() => {
      store.sql('UPDATE xp_users SET messages = 0, voice_seconds = 0').run();
      store.sql('DELETE FROM xp_daily').run();
    });
  }

  const homeGuild = () => client.guilds?.cache?.get?.(config.guildId) || null;

  async function resetUserSynced(userId) {
    const guild = homeGuild();
    resetUser(userId);
    const member = guild ? (guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null)) : null;
    if (member) await applyRewards(member, 0);
    return Boolean(member);
  }

  async function resetAllSynced() {
    const guild = homeGuild();
    const ids = store.sql('SELECT user_id FROM xp_users').all().map((row) => row.user_id);
    resetAll();
    let stripped = 0;
    for (const userId of ids) {
      const member = guild ? (guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null)) : null;
      if (!member) continue;
      const plan = await applyRewards(member, 0).catch(() => null);
      if (plan && (plan.add.length || plan.remove.length)) stripped += 1;
    }
    return { members: ids.length, stripped };
  }

  function multiplier(member, channel) {
    const found = [];
    for (const bonus of settings().bonuses) {
      if (bonus.kind === 'role' && member?.roles?.cache?.has?.(bonus.id)) found.push(bonus.multiplier);
      if (bonus.kind === 'channel' && channel && (channel.id === bonus.id || channel.parentId === bonus.id)) found.push(bonus.multiplier);
    }
    return found.length ? Math.max(...found) : 1;
  }

  const roleBlocked = (member) => settings().blockedRoleIds.some((id) => member?.roles?.cache?.has?.(id));
  const channelBlocked = (channel, list) => Boolean(channel) && list.some((id) => channel.id === id || channel.parentId === id);

  async function applyRewards(member, xp) {
    const plan = planRewards(settings(), xp, (id) => Boolean(member.roles?.cache?.has?.(id)));
    if (plan.add.length) await member.roles.add(plan.add, 'XP: recompensa de nível').catch((error) => log.warn(`XP: cargo não concedido a ${member.id}:`, error));
    if (plan.remove.length) await member.roles.remove(plan.remove, 'XP: recompensa anterior removida').catch((error) => log.warn(`XP: cargo não removido de ${member.id}:`, error));
    return plan;
  }

  async function announce(member, channel, before, after, plan) {
    const rules = settings().levelUp;
    if (!rules.enabled) return;
    if (levelOf(after) <= levelOf(before)) return;
    if (rules.onlyRewards && !plan.add.length) return;
    const template = plan.add.length ? rules.message : (rules.messageNoRole || DEFAULTS.levelUp.messageNoRole);
    const text = template
      .replaceAll('{user}', `<@${member.id}>`).replaceAll('{name}', member.user?.username || member.displayName || '').replaceAll('{level}', String(levelOf(after)))
      .replaceAll('{xp}', number(after)).replaceAll('{role}', plan.add.length ? plan.add.map((id) => `<@&${id}>`).join(' ') : '');
    const embed = new EmbedBuilder().setColor(COLOR).setDescription(clip(text, 3500));
    if (rules.imageUrl) embed.setImage(rules.imageUrl);
    const payload = { content: `<@${member.id}>`, embeds: [embed], allowedMentions: { users: [member.id], roles: [] } };
    try {
      if (rules.mode === 'dm') await (member.user || member).send(payload);
      else if (rules.mode === 'channel') await (await client.channels.fetch(rules.channelId))?.send(payload);
      else if (channel?.send) await channel.send(payload);
    } catch (error) {
      log.warn('XP: mensagem de nível não enviada:', error);
    }
  }

  async function award(member, { xp, messages = 0, voiceSeconds = 0, channel = null, stamp = false }) {
    const { before, after } = addXp(member.id, { xp, messages, voiceSeconds, stamp });
    const previous = before?.xp ?? 0;
    const created = !before;
    if (created || levelOf(after.xp) !== levelOf(previous)) {
      const plan = await applyRewards(member, after.xp);
      await announce(member, channel, previous, after.xp, plan);
    }
    return after;
  }

  async function onMessage(message) {
    const rules = settings();
    if (!rules.enabled || message.guildId !== config.guildId || !message.author || message.author.bot || message.system || message.webhookId) return null;
    if (!message.content && !message.attachments?.size && !message.stickers?.size) return null;
    if (channelBlocked(message.channel, rules.blockedChannelIds)) return null;
    const member = message.member || await message.guild?.members?.fetch?.(message.author.id).catch(() => null);
    if (!member || roleBlocked(member) || await isStaff(member.id)) return null;
    const at = now();
    const last = lastMessage.get(message.author.id) ?? getUser(message.author.id)?.last_message_at ?? 0;
    if (at - last < rules.message.cooldownSeconds * 1000) return null;
    lastMessage.set(message.author.id, at);
    const base = rules.message.min + Math.floor(random() * (rules.message.max - rules.message.min + 1));
    const xp = Math.round(base * multiplier(member, message.channel));
    return award(member, { xp, messages: 1, channel: message.channel, stamp: true });
  }

  async function voiceTick() {
    const rules = settings();
    if (!rules.enabled || !rules.voice.enabled) return 0;
    const guild = client.guilds?.cache?.get(config.guildId);
    if (!guild) return 0;
    let granted = 0;
    for (const channel of guild.channels.cache.values()) {
      if (![ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(channel.type) || channel.id === guild.afkChannelId) continue;
      if (channelBlocked(channel, [...rules.blockedChannelIds, ...rules.blockedVoiceChannelIds])) continue;
      const people = [...channel.members.values()].filter((member) => !member.user?.bot);
      if (rules.voice.requireCompany && people.length < 2) continue;
      for (const member of people) {
        if (member.voice?.selfDeaf || member.voice?.serverDeaf || roleBlocked(member) || await isStaff(member.id)) continue;
        const xp = Math.round(rules.voice.perMinute * multiplier(member, channel));
        await award(member, { xp, voiceSeconds: 60, channel }).catch((error) => log.warn('XP em call:', error));
        granted += 1;
      }
    }
    return granted;
  }

  function prune() {
    if (now() - cleanedAt < 86_400_000) return;
    cleanedAt = now();
    store.sql('DELETE FROM xp_daily WHERE day < ?').run(dayKey(now() - KEEP_DAYS * 86_400_000));
  }

  function rankOf(userId) {
    const row = getUser(userId);
    if (!row) return null;
    return store.sql('SELECT COUNT(*) AS n FROM xp_users WHERE xp > ?').get(row.xp).n + 1;
  }

  function board({ metric = 'xp', period = 'all', page = 0 }) {
    const column = (METRICS[metric] || METRICS.xp)[0];
    const days = (PERIODS[period] || PERIODS.all)[0];
    const offset = Math.max(0, page) * PAGE;
    if (!days) {
      const total = store.sql('SELECT COUNT(*) AS n FROM xp_users WHERE xp > 0').get().n;
      const rows = store.sql(`SELECT user_id, xp, messages, voice_seconds FROM xp_users WHERE ${column} > 0 ORDER BY ${column} DESC, user_id LIMIT ? OFFSET ?`).all(PAGE, offset);
      return { rows, total, offset };
    }
    const since = sinceKey(days);
    const total = store.sql('SELECT COUNT(DISTINCT user_id) AS n FROM xp_daily WHERE day >= ?').get(since).n;
    const rows = store.sql(`SELECT user_id, SUM(xp) AS xp, SUM(messages) AS messages, SUM(voice_seconds) AS voice_seconds FROM xp_daily WHERE day >= ? GROUP BY user_id HAVING SUM(${column}) > 0 ORDER BY SUM(${column}) DESC, user_id LIMIT ? OFFSET ?`).all(since, PAGE, offset);
    return { rows, total, offset };
  }

  function totals(period) {
    const days = (PERIODS[period] || PERIODS.week)[0];
    if (!days) {
      const row = store.sql('SELECT COUNT(*) AS members, COALESCE(SUM(messages), 0) AS messages, COALESCE(SUM(voice_seconds), 0) AS voice FROM xp_users WHERE xp > 0').get();
      return row;
    }
    return store.sql('SELECT COUNT(DISTINCT user_id) AS members, COALESCE(SUM(messages), 0) AS messages, COALESCE(SUM(voice_seconds), 0) AS voice FROM xp_daily WHERE day >= ?').get(sinceKey(days));
  }

  function lineOf(row, index, metric, period) {
    const stats = [];
    if (metric === 'xp') stats.push(`**${number(row.xp)}** XP`);
    if (metric === 'messages') stats.push(`**${number(row.messages)}** msgs`);
    if (metric === 'voice') stats.push(`**${spanOf(row.voice_seconds)}** em call`);
    if (metric !== 'messages') stats.push(`${number(row.messages)} msgs`);
    if (metric !== 'voice') stats.push(spanOf(row.voice_seconds));
    const level = period === 'all' && metric === 'xp' ? ` · nível ${levelOf(row.xp)}` : '';
    return `\`${String(index).padStart(2, '0')}\` <@${row.user_id}>${level}\n${stats.join(' · ')}`;
  }

  function boardEmbed({ metric = 'xp', period = 'all', page = 0, title }) {
    const { rows, total, offset } = board({ metric, period, page });
    const label = `${(METRICS[metric] || METRICS.xp)[1]} • ${(PERIODS[period] || PERIODS.all)[1]}`;
    const embed = new EmbedBuilder().setColor(COLOR).setTitle(title || 'Ranking').setFooter({ text: `${label} • RUSS` });
    embed.setDescription(rows.length ? rows.map((row, i) => lineOf(row, offset + i + 1, metric, period)).join('\n\n') : 'Ainda não há atividade registrada neste período. / No activity recorded for this period yet.');
    return { embed, total, offset, rows };
  }

  function navRow({ metric, period, page, total }) {
    const last = Math.max(0, Math.ceil(total / PAGE) - 1);
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`xp:pg:${metric}:${period}:${Math.max(0, page - 1)}`).setLabel('Anterior').setStyle(ButtonStyle.Secondary).setDisabled(page <= 0),
      new ButtonBuilder().setCustomId(`xp:pg:${metric}:${period}:${Math.min(last, page + 1)}`).setLabel('Próxima').setStyle(ButtonStyle.Secondary).setDisabled(page >= last),
    );
  }

  function boardPayload({ metric = 'xp', period = 'all', page = 0, title = 'Ranking' }) {
    const built = boardEmbed({ metric, period, page, title });
    return { embeds: [built.embed], components: [navRow({ metric, period, page, total: built.total })], allowedMentions: { parse: [] } };
  }

  const barOf = (fraction) => `${'█'.repeat(Math.round(fraction * 12))}${'░'.repeat(12 - Math.round(fraction * 12))}`;

  function profileEmbed(user, member) {
    const row = getUser(user.id) || { xp: 0, messages: 0, voice_seconds: 0 };
    const level = levelOf(row.xp);
    const fraction = (row.xp % XP_PER_LEVEL) / XP_PER_LEVEL;
    const rank = rankOf(user.id);
    const next = settings().rewards.find((item) => item.xp > row.xp);
    const embed = new EmbedBuilder().setColor(COLOR).setTitle(clip(member?.displayName || user.username || 'Perfil', 80))
      .setDescription(`Nível **${number(level)}**\n\`${barOf(fraction)}\` ${Math.floor(fraction * 100)}%\n${number(row.xp % XP_PER_LEVEL)} / ${number(XP_PER_LEVEL)} XP para o nível ${number(level + 1)}`)
      .addFields(
        { name: 'XP total', value: number(row.xp), inline: true },
        { name: 'Posição', value: rank ? `#${number(rank)}` : '—', inline: true },
        { name: 'Mensagens', value: number(row.messages), inline: true },
        { name: 'Tempo em call', value: spanOf(row.voice_seconds), inline: true },
      ).setFooter({ text: 'RUSS • XP' });
    if (next) embed.addFields({ name: 'Próximo cargo', value: `<@&${next.roleId}> em ${number(next.xp - row.xp)} XP`, inline: false });
    const avatar = user.displayAvatarURL?.({ size: 256 });
    if (avatar) embed.setThumbnail(avatar);
    return embed;
  }

  function rankingPanelPayload() {
    const built = boardEmbed({ metric: 'xp', period: 'all', page: 0, title: 'Ranking de XP' });
    const total = totals('all');
    built.embed.setDescription(`${built.embed.data.description}\n\n${number(total.members)} membros com XP`);
    built.embed.setTimestamp();
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('xp:me').setLabel('Meu perfil').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('xp:pg:xp:all:1').setLabel('Ver mais').setStyle(ButtonStyle.Secondary),
    );
    return { embeds: [built.embed], components: [row], allowedMentions: { parse: [] } };
  }

  function activePanelPayload() {
    const built = boardEmbed({ metric: 'xp', period: 'week', page: 0, title: 'Membros mais ativos' });
    const total = totals('week');
    built.embed.setDescription(`Últimos 7 dias • ${number(total.members)} membros ativos • ${number(total.messages)} mensagens • ${spanOf(total.voice)} em call\n\n${built.embed.data.description}`);
    built.embed.setTimestamp();
    const options = [];
    for (const [metricKey, [, metricLabel]] of Object.entries(METRICS)) {
      for (const [periodKey, [, periodLabel]] of Object.entries(PERIODS)) options.push({ label: `${metricLabel} • ${periodLabel}`, value: `${metricKey}:${periodKey}` });
    }
    const menu = new StringSelectMenuBuilder().setCustomId('xp:pick').setPlaceholder('Ver outro ranking').addOptions(options);
    const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('xp:me').setLabel('Meu perfil').setStyle(ButtonStyle.Primary));
    return { embeds: [built.embed], components: [new ActionRowBuilder().addComponents(menu), row], allowedMentions: { parse: [] } };
  }

  const panelData = () => {
    try {
      return JSON.parse(store.getMeta(PANELS_KEY) || '{}') || {};
    } catch {
      return {};
    }
  };

  const payloadFor = (kind) => (kind === 'active' ? activePanelPayload() : rankingPanelPayload());

  async function publishPanel(kind, channelId) {
    if (!['ranking', 'active'].includes(kind)) throw new Error('Painel inválido.');
    if (!ID.test(String(channelId || ''))) throw new Error('Informe o canal do painel.');
    const channel = await client.channels.fetch(channelId);
    if (!channel?.send) throw new Error('Esse canal não aceita mensagens.');
    const data = panelData();
    const old = data[kind];
    if (old?.channelId === channelId && old.messageId) {
      const message = await channel.messages.fetch(old.messageId).catch(() => null);
      if (message) {
        await message.edit(payloadFor(kind));
        return `Painel atualizado em <#${channelId}>.`;
      }
    }
    const sent = await channel.send(payloadFor(kind));
    data[kind] = { channelId, messageId: sent.id };
    store.setMeta(PANELS_KEY, JSON.stringify(data));
    return `Painel publicado em <#${channelId}>.`;
  }

  async function refreshPanels() {
    const data = panelData();
    for (const kind of ['ranking', 'active']) {
      const entry = data[kind];
      if (!entry?.messageId) continue;
      try {
        const channel = await client.channels.fetch(entry.channelId);
        const message = await channel.messages.fetch(entry.messageId);
        await message.edit(payloadFor(kind));
      } catch (error) {
        log.warn(`Painel de XP (${kind}) não atualizado:`, error);
      }
    }
  }

  async function syncRoles(guild) {
    let done = 0;
    const rows = store.sql('SELECT user_id, xp FROM xp_users').all();
    for (const row of rows) {
      const member = guild.members.cache.get(row.user_id) || await guild.members.fetch(row.user_id).catch(() => null);
      if (!member) continue;
      const plan = await applyRewards(member, row.xp);
      if (plan.add.length || plan.remove.length) done += 1;
    }
    return { checked: rows.length, changed: done };
  }

  async function memberOf(guild, userId) {
    return guild.members.cache.get(userId) || guild.members.fetch(userId).catch(() => null);
  }

  async function onCommand(interaction) {
    const name = interaction.commandName;
    if (!COMMANDS.has(name)) return false;
    if (name === 'rank') {
      const user = interaction.options.getUser('member') || interaction.user;
      const member = await memberOf(interaction.guild, user.id);
      await interaction.reply({ embeds: [profileEmbed(user, member)], allowedMentions: { parse: [] } });
      return true;
    }
    if (name === 'leaderboard') {
      const metric = interaction.options.getString('type') || 'xp';
      const period = interaction.options.getString('period') || 'all';
      await interaction.reply(boardPayload({ metric, period, page: 0, title: 'Ranking' }));
      return true;
    }
    if (!access.canManage(interaction.member)) {
      await interaction.reply({ content: DENIED, flags: EPHEMERAL });
      return true;
    }
    await interaction.deferReply({ flags: EPHEMERAL });
    try {
      let text;
      if (name === 'xp-panel') {
        text = await publishPanel(interaction.options.getString('kind', true), interaction.options.getChannel('channel')?.id || interaction.channelId);
      } else if (name === 'xp-sync') {
        const guild = interaction.guild || client.guilds.cache.get(config.guildId);
        const result = await syncRoles(guild);
        text = `Cargos conferidos para ${result.checked} membro(s) com XP; ${result.changed} mudaram.`;
      } else if (name === 'xp-reset-all') {
        if (interaction.options.getString('confirm', true) !== 'RESET') {
          text = 'Para apagar o XP de todos digite exatamente RESET no campo de confirmação. Isso não pode ser desfeito.';
        } else {
          resetAll();
          text = 'XP de todos os membros apagado.';
        }
      } else {
        const user = interaction.options.getUser('member', true);
        const member = await memberOf(interaction.guild, user.id);
        if (name === 'xp-reset') {
          resetUser(user.id);
          if (member) await applyRewards(member, 0);
          text = `XP de <@${user.id}> apagado.`;
        } else {
          const amount = interaction.options.getInteger('amount', true);
          const current = getUser(user.id)?.xp ?? 0;
          const { after } = name === 'xp-set' ? setXp(user.id, amount) : setXp(user.id, current + amount);
          if (member) await applyRewards(member, after.xp);
          text = `<@${user.id}> agora tem ${number(after.xp)} XP (nível ${number(levelOf(after.xp))}).`;
        }
      }
      await interaction.editReply({ content: clip(text, 1900), allowedMentions: { parse: [] } });
    } catch (error) {
      log.warn('XP (comando):', error);
      await interaction.editReply({ content: `Não consegui executar: ${clip(error.message || error, 200)}` });
    }
    return true;
  }

  async function onButton(interaction) {
    const id = String(interaction.customId);
    if (id === 'xp:me') {
      const member = await memberOf(interaction.guild, interaction.user.id);
      await interaction.reply({ embeds: [profileEmbed(interaction.user, member)], flags: EPHEMERAL, allowedMentions: { parse: [] } });
      return true;
    }
    const match = id.match(/^xp:pg:(xp|messages|voice):(today|week|month|all):(\d{1,4})$/);
    if (!match) return false;
    const payload = boardPayload({ metric: match[1], period: match[2], page: Number(match[3]), title: 'Ranking' });
    if (interaction.message?.flags?.has?.(EPHEMERAL)) await interaction.update(payload);
    else await interaction.reply({ ...payload, flags: EPHEMERAL });
    return true;
  }

  async function onSelect(interaction) {
    if (interaction.customId !== 'xp:pick') return false;
    const [metric, period] = String(interaction.values?.[0] || '').split(':');
    if (!METRICS[metric] || !PERIODS[period]) {
      await interaction.reply({ content: 'Opção inválida.', flags: EPHEMERAL });
      return true;
    }
    await interaction.reply({ ...boardPayload({ metric, period, page: 0, title: 'Membros mais ativos' }), flags: EPHEMERAL });
    return true;
  }

  function attach() {
    client.on(Events.MessageCreate, (message) => onMessage(message).catch((error) => log.warn('XP (mensagem):', error)));
    client.on(Events.InteractionCreate, (interaction) => {
      if (interaction.guildId !== config.guildId) return;
      const run = (task) => task.catch((error) => log.warn('XP:', error));
      if (interaction.isChatInputCommand?.() && COMMANDS.has(interaction.commandName)) run(onCommand(interaction));
      else if (interaction.isButton?.() && String(interaction.customId).startsWith('xp:')) run(onButton(interaction));
      else if (interaction.isStringSelectMenu?.() && String(interaction.customId) === 'xp:pick') run(onSelect(interaction));
    });
  }

  function start() {
    voiceTimer = setInterval(() => { voiceTick().then(prune).catch((error) => log.warn('XP em call:', error)); }, 60_000);
    panelTimer = setInterval(() => refreshPanels().catch((error) => log.warn('Painéis de XP:', error)), REFRESH_MS);
    voiceTimer.unref?.();
    panelTimer.unref?.();
  }

  function stop() {
    clearInterval(voiceTimer);
    clearInterval(panelTimer);
  }

  return {
    attach, start, stop, settings, save, onMessage, voiceTick, onCommand, onButton, onSelect, addXp, setXp, resetUser, resetAll, resetActivity, resetUserSynced, resetAllSynced, getUser, rankOf, board, totals,
    publishPanel, refreshPanels, syncRoles, applyRewards, rankingPanelPayload, activePanelPayload, profileEmbed, boardPayload, panelData,
  };
}

module.exports = { createXp, normalize, parseRewards, rewardsToText, parseBonuses, bonusesToText, planRewards, levelOf, spanOf, COMMANDS, DEFAULTS, XP_PER_LEVEL };
