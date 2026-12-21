const { ChannelType, Events } = require('discord.js');

const META_KEY = 'invites_v1';
const ID = /^\d{5,25}$/;
const INVITE = /(?:discord(?:app)?\.com\/invite|discord\.gg|dsc\.gg|discord\.me|discord\.io|invite\.gg|invs\.gg)\/+([a-z0-9-]{2,32})/gi;
const DEFAULTS = {
  enabled: true,
  allowOwnServer: true,
  warn: true,
  exemptRoleIds: [],
  exemptChannelIds: [],
  message: '{user}, convites para outros servidores não são permitidos aqui. / {user}, invites to other servers are not allowed here.',
  warnReason: 'divdm',
};

const clip = (value, size) => (String(value ?? '').length > size ? `${String(value).slice(0, size - 1)}…` : String(value ?? ''));

function ids(input, label) {
  const raw = Array.isArray(input) ? input : String(input || '').split(/[\s,;]+/);
  const list = [...new Set(raw.map((item) => String(item).trim()).filter(Boolean))];
  const bad = list.find((item) => !ID.test(item));
  if (bad) throw new Error(`${label}: ID inválido (${clip(bad, 30)}).`);
  return list;
}

function normalize(input = {}) {
  const out = { ...DEFAULTS, ...input };
  out.enabled = Boolean(out.enabled);
  out.allowOwnServer = Boolean(out.allowOwnServer);
  out.warn = Boolean(out.warn);
  out.exemptRoleIds = ids(out.exemptRoleIds, 'Cargos liberados');
  out.exemptChannelIds = ids(out.exemptChannelIds, 'Canais liberados');
  out.message = String(out.message ?? '').trim().slice(0, 500);
  out.warnReason = String(out.warnReason || '').trim().slice(0, 100);
  return out;
}

const codesIn = (text) => [...new Set([...String(text || '').matchAll(INVITE)].map((match) => match[1].toLowerCase()))];

function createInvites({ client, config, store, access, isStaff, warnings, logs, log }) {
  let cache = null;

  function settings() {
    if (cache) return cache;
    try {
      cache = normalize(JSON.parse(store.getMeta(META_KEY) || '{}') || {});
    } catch {
      cache = normalize({});
    }
    return cache;
  }

  function save(patch) {
    const next = normalize({ ...settings(), ...patch });
    store.setMeta(META_KEY, JSON.stringify(next));
    cache = next;
    return next;
  }

  async function foreign(codes) {
    const bad = [];
    for (const code of codes) {
      if (settings().allowOwnServer) {
        const invite = await client.fetchInvite?.(code).catch(() => null);
        if (invite?.guild?.id === config.guildId) continue;
      }
      bad.push(code);
    }
    return bad;
  }

  async function check(message) {
    const rules = settings();
    if (!rules.enabled || message.guildId !== config.guildId || !message.author || message.author.bot || message.system || message.webhookId) return null;
    if (message.channel?.type === ChannelType.DM || !message.content) return null;
    const codes = codesIn(message.content);
    if (!codes.length) return null;
    const channel = message.channel;
    if (channel && rules.exemptChannelIds.some((id) => channel.id === id || channel.parentId === id)) return null;
    const member = message.member || await message.guild?.members?.fetch?.(message.author.id).catch(() => null);
    if (!member) return null;
    if (rules.exemptRoleIds.some((id) => member.roles?.cache?.has?.(id)) || access.canManage(member) || (await isStaff(member.id))) return null;
    const bad = await foreign(codes);
    if (!bad.length) return null;
    await message.delete().catch((error) => log.warn('Convites: mensagem não apagada:', error));
    const botId = client.user?.id || 'sistema';
    store.addModAction({ action: 'invite-block', targetId: member.id, actorId: botId, reason: bad.join(','), detail: JSON.stringify({ channelId: message.channelId }) });
    if (rules.message && channel?.send) {
      const notice = await channel.send({ content: rules.message.replaceAll('{user}', `<@${member.id}>`), allowedMentions: { users: [member.id] } }).catch(() => null);
      if (notice?.delete) setTimeout(() => notice.delete().catch(() => {}), 10_000).unref?.();
    }
    let warned = null;
    if (rules.warn && warnings) warned = await warnings.add({ userId: member.id, moderatorId: botId, reason: rules.warnReason || 'Convite bloqueado' }).catch((error) => { log.warn('Convites: aviso não registrado:', error); return null; });
    await logs?.moderation({ label: 'Convite bloqueado', targetId: member.id, actorId: botId, verb: 'avisou', reason: `Canal <#${message.channelId}> • convite(s): ${bad.join(', ')}${warned ? ` • aviso ${warned.total}${warned.outcome ? `: ${warned.outcome}` : ''}` : ''}` }).catch(() => {});
    return { codes: bad, warned };
  }

  function attach() {
    client.on(Events.MessageCreate, (message) => check(message).catch((error) => log.warn('Convites:', error)));
    client.on(Events.MessageUpdate, (before, after) => {
      if (after.partial || !after.content || before.content === after.content) return;
      check(after).catch((error) => log.warn('Convites:', error));
    });
    if (settings().enabled && !config.logPrivileged) log.warn('Bloqueador de convites: sem LOG_PRIVILEGED=true o bot não lê o texto das mensagens e o bloqueio não funciona.');
  }

  return { settings, save, check, attach, codesIn };
}

module.exports = { createInvites, codesIn, normalize, DEFAULTS };
