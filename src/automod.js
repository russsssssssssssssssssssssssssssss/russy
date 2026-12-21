const { AutoModerationActionType, AutoModerationRuleEventType, AutoModerationRuleKeywordPresetType, AutoModerationRuleTriggerType, ChannelType, Events, PermissionFlagsBits } = require('discord.js');
const { parseDuration } = require('./punishments');
const { sendWithGif } = require('./gif');

const OFFICIAL_HOSTS = new Set(['discord.com', 'discord.gg', 'discord.gift', 'discord.new', 'discord.media', 'discordapp.com', 'discordapp.net', 'discord.dev', 'discordstatus.com', 'steamcommunity.com', 'steampowered.com']);
const LOGGER_HOSTS = ['grabify.link', 'iplogger.org', 'iplogger.com', 'iplogger.ru', '2no.co', 'yip.su', 'blasze.tk', 'leancoding.co', 'stopify.co', 'freegiftcards.co', 'joinmy.site', 'curiouscat.club', 'gyazo.nl', 'ps3cfw.com'];
const NSFW_HOSTS = ['pornhub.com', 'xvideos.com', 'xnxx.com', 'xhamster.com', 'redtube.com', 'youporn.com', 'spankbang.com', 'rule34.xxx', 'e621.net', 'nhentai.net', 'hanime.tv', 'erome.com', 'onlyfans.com', 'fansly.com', 'chaturbate.com', 'stripchat.com', 'brazzers.com'];
const GORE_HOSTS = ['bestgore.com', 'kaotic.com', 'theync.com', 'crazyshit.com', 'documentingreality.com', 'goregrish.com', 'liveleak.com'];

const HATE = [
  /\bn+[i]+gg+(?:er|a|ers|as)\b/,
  /\bfagg?[o]t+s?\b/,
  /\btrann(?:y|ies)\b/,
  /\b(?:chink|kike)s?\b/,
  /\bcrioul[oa]s?\b/,
  /\bmacacos?\s+(?:preto|imundo|sujo|fedido)/,
  /\b(?:preto|preta|negro|negra|judeu|judia|gay|viado|bicha|sapata|travesti|trans|nordestin[oa]|indi[oa]|japa|chines|chinesa|mulher|mulheres|cadeirante|autista)s?\s+(?:imund\w*|fedid\w*|nojent\w*|lixo|sujo|suja|inferior\w*|merecem?\s+morrer|tem\s+que\s+morrer|devem?\s+morrer)\b/,
  /\b(?:viad[oa]s?|viadinhos?|viadao|bichas?|sapata[oa]s?|sapatonas?|travecos?|traveco)\b/,
  /\b(?:lixo|nojent[oa]|imund[oa]|fedid[oa]|sujo|suja)\s+(?:preto|preta|negro|negra|viad\w+|bicha|sapata\w*|macaco|macaca|judeu|judia|nordestin[oa]|indi[oa])s?\b/,
  /^\s*(?:um\s+|seu\s+|sua\s+)?(?:macacos?|macacas?)\s*[.!?]*\s*$/,
  /\b(?:seu|sua|esse|essa|ô|vai|cala)\s+(?:macaco|macaca)\b|\b(?:macaco|macaca)\s+(?:de\s+merda|do\s+caralho|fdp|nojent\w*)\b/,
  /\bsieg\s+heil\b|\bheil\s+hitler\b|\bhitler\s+tinha\s+razao\b|\bviva\s+hitler\b/,
];
const NOT_LITERAL = '(?!\\s+(?:de\\s+(?:rir|tanto|saudade|fome|vergonha|amor|cocegas?|raiva|sono|calor|frio)|a\\s+aula|o\\s+tempo|a\\s+fome|a\\s+saudade|a\\s+sede))';
const THREAT = [
  new RegExp(`\\b(?:vou|vamos|irei|iremos)\\s+(?:te\\s+|lhe\\s+)?(?:matar|esfaquear|estuprar|espancar|queimar|enforcar|degolar|assassinar)${NOT_LITERAL}`),
  /\b(?:vou|vamos)\s+(?:te\s+)?dar\s+(?:um|uma)\s+(?:tiro|facada)\b/,
  /\b(?:vou|vamos|irei)\s+(?:explodir|atirar|metralhar)\s+(?:a\s+|na\s+|no\s+|em\s+|nessa\s+|nesse\s+)?(?:escola|colegio|faculdade|todo\s+mundo|todos|voces|shopping)\b/,
  /\b(?:bomba|atentado|massacre)\s+(?:na|no|em)\s+(?:escola|colegio|faculdade|shopping|show)\b/,
  /\bsei\s+onde\s+(?:voce\s+)?mora\b|\bvou\s+(?:achar|descobrir)\s+onde\s+(?:voce\s+)?mora\b/,
];
const SELF_HARM_BAIT = [
  /\b(?:vai|va)\s+(?:se\s+)?(?:matar|suicidar)\b/,
  /\bse\s+(?:mata|mate|suicida)\s+(?:logo|ai|porra|lixo|idiota|inutil|vagabundo)\b/,
  /\bmate-?se\b|\bkys\b|\bcomete\s+suicidio\b/,
];
const CRYPTO = /\b(?:bitcoin|btc|ethereum|usdt|cripto\w*|crypto\w*|nfts?|airdrops?|binance|forex)\b|dobrar\s+(?:seu|o)\s+dinheiro|investimento\s+garantido|lucro\s+garantido|ganhe\s+dinheiro\s+rapido|pump\s+and\s+dump|sinais\s+de\s+trade/;
const SEXUAL = /\b(?:porn[oa]?s?|hentai|nudes?|onlyfans|camgirls?|sexcam|pack\s+(?:de\s+)?(?:nudes?|fotos\s+intimas)|conteudo\s+adulto|videos?\s+adultos?)\b/;
const STRICT = new Set(['hate', 'crypto', 'sexual', 'scam', 'nsfw', 'gore']);
const NATIVE_PREFIX = 'RUSS • ';
const NATIVE_BLOCK_MESSAGE = 'Mensagem bloqueada pelo AutoMod do RUSS. / Message blocked by RUSS AutoMod.';
const NATIVE_HATE_WORDS = ['viado', 'viados', 'viadinho', 'viadinhos', 'viadao', 'bicha', 'bichas', 'sapatao', 'sapatoes', 'traveco', 'crioulo', 'crioula', 'macaco preto', 'macaca preta', 'macaco imundo', 'seu macaco', 'sua macaca', 'preto sujo', 'preta suja', 'negro sujo', 'lixo viado', 'lixo preto', 'nigger', 'nigga', 'faggot', 'tranny', 'chink', 'kike'];
const NATIVE_CRYPTO_WORDS = ['bitcoin', 'btc', 'ethereum', 'usdt', 'cripto', 'criptomoeda', 'criptomoedas', 'criptoativo', 'crypto', 'cryptocurrency', 'nft', 'nfts', 'airdrop', 'airdrops', 'binance', 'forex', 'pump and dump', 'dobrar seu dinheiro', 'investimento garantido', 'lucro garantido', 'ganhe dinheiro rapido', 'sinais de trade'];
const NATIVE_ADULT_WORDS = ['porn', 'porno', 'pornô', 'pornografia', 'hentai', 'nude', 'nudes', 'onlyfans', 'camgirl', 'sexcam', 'pack de nudes', 'conteudo adulto', '*pornhub*', '*xvideos*', '*xnxx*', '*xhamster*', '*redtube*', '*youporn*', '*spankbang*', '*chaturbate*', '*stripchat*', '*rule34*', '*nhentai*', '*e621.net*', '*erome*', '*fansly*'];
const NATIVE_SCAM_REGEX = [
  '(?i)(discord[-.]?nitro|nitro[-.]?discord|discordgift|discord-gift|dlscord|discorcl|dicsord|discrod)',
  '(?i)(steamcornmunity|steamcommunnity|steamcomunity|steamcommunlty|steam-?gift|steam-?nitro)',
  '(?i)(grabify\\.link|iplogger\\.(org|com|ru)|2no\\.co|yip\\.su|blasze\\.tk|leancoding\\.co|stopify\\.co)',
  '(?i)(free|gratis|gratuito)[ -]?nitro',
];
const NITRO_BAIT = /(?:free|gratis|gratuito)\s+nitro|nitro\s+(?:free|gratis|gratuito)|steam\s+gift|airdrop/;
const URL = /\b(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})(?::\d+)?(?:[\/?#]\S*)?/gi;

const pickOne = (items) => items[Math.floor(Math.random() * items.length)] || '';

const RULES = {
  hate: { label: 'discurso de ódio', minStep: 0 },
  threat: { label: 'ameaça', minStep: 1 },
  selfharm: { label: 'incentivo ao suicídio', minStep: 1 },
  data: { label: 'dado pessoal ou financeiro', minStep: 1, hide: true },
  scam: { label: 'golpe ou phishing', minStep: 3 },
  nsfw: { label: 'link adulto fora de canal +18', minStep: 0 },
  crypto: { label: 'cripto e golpe financeiro', minStep: 0 },
  sexual: { label: 'conteúdo sexual', minStep: 0 },
  gore: { label: 'link de conteúdo extremo', minStep: 1 },
  flood: { label: 'flood de mensagens', minStep: 0 },
  mentions: { label: 'menção em massa', minStep: 0 },
};

function normalize(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u200b-\u200f\u2060\ufeff]/g, '')
    .replace(/[0134@$5]/g, (char) => ({ 0: 'o', 1: 'i', 3: 'e', 4: 'a', '@': 'a', $: 's', 5: 's' })[char])
    .replace(/\s+/g, ' ');
}

function validCpf(digits) {
  if (!/^\d{11}$/.test(digits) || /^(\d)\1{10}$/.test(digits)) return false;
  const calc = (length) => {
    let sum = 0;
    for (let i = 0; i < length; i += 1) sum += Number(digits[i]) * (length + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return calc(9) === Number(digits[9]) && calc(10) === Number(digits[10]);
}

function luhn(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let value = Number(digits[i]);
    if (double) { value *= 2; if (value > 9) value -= 9; }
    sum += value;
    double = !double;
  }
  return sum % 10 === 0;
}

function hasPersonalData(raw) {
  for (const match of String(raw).matchAll(/(?<![\d.])\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?![\d])/g)) {
    if (validCpf(match[0].replace(/\D/g, ''))) return true;
  }
  for (const match of String(raw).matchAll(/(?<![\d])(?:\d{4}[ -]?){3}\d{4}(?![\d])/g)) {
    const digits = match[0].replace(/\D/g, '');
    if (/^[3-6]/.test(digits) && !/^(\d)\1+$/.test(digits) && luhn(digits)) return true;
  }
  return false;
}

const rootOf = (host) => host.split('.').slice(-2).join('.');
const hostMatches = (host, list) => list.some((item) => host === item || host.endsWith(`.${item}`));

function suspiciousHost(host, extra) {
  const root = rootOf(host);
  if (OFFICIAL_HOSTS.has(root)) return false;
  if (hostMatches(host, LOGGER_HOSTS) || hostMatches(host, extra)) return true;
  const label = normalize(root.split('.')[0]);
  return /(?:dis[ck]+o[rl]+[dcl]|discrod|dicsord|dlscord|discordd|nitro|steamcomm?un|steamcornmun|steamcomnun)/.test(label);
}

const COMMON_TLDS = new Set(['com', 'net', 'org', 'gg', 'gift', 'xyz', 'ru', 'tk', 'co', 'io', 'me', 'link', 'site', 'top', 'club', 'online', 'app', 'dev', 'info', 'br', 'tv', 'to', 'ly', 'cc', 'ws', 'click', 'live', 'store', 'shop', 'win', 'vip', 'xxx', 'fun', 'cloud', 'one', 'pw', 'ml', 'ga', 'cf', 'gq']);

function hostsIn(raw) {
  const found = [];
  for (const match of String(raw).matchAll(URL)) {
    const host = match[1].toLowerCase();
    if (/^(?:https?:\/\/|www\.)/i.test(match[0]) || COMMON_TLDS.has(host.split('.').pop())) found.push(host);
  }
  return found;
}

function parseLadder(text) {
  const steps = String(text).split(',').map((item) => item.trim()).filter(Boolean).map((item) => {
    const [kind, duration] = item.split(':');
    if (!['mute', 'jail'].includes(kind)) throw new Error(`AUTOMOD_LADDER inválido: "${item}". O AutoMod só aplica mute ou jail, nunca ban nem kick.`);
    const parsed = parseDuration(duration);
    if (parsed.error || !parsed.ms) throw new Error(`AUTOMOD_LADDER inválido: "${item}". ${parsed.error || 'Informe a duração.'}`);
    return { kind, ms: parsed.ms };
  });
  if (!steps.length) throw new Error('AUTOMOD_LADDER vazio.');
  return steps;
}

function createAutomod({ client, config, store, punishments, isStaff, logs, log, now = Date.now, notice = null, ephemeral = null }) {
  const settings = config.automod;
  const ladder = parseLadder(settings.ladder);
  const immune = new Set(config.punish.immuneRoleIds);
  const exempt = new Set(settings.exemptChannelIds);
  const extraWords = settings.blockedWords.map((word) => normalize(word)).filter(Boolean)
    .map((word) => new RegExp(`(?<![a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?![a-z0-9])`));
  const extraHosts = settings.blockedDomains.map((item) => item.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
  const bursts = new Map();
  const repeats = new Map();

  function contentRule(message, raw) {
    const text = normalize(raw);
    if (HATE.some((pattern) => pattern.test(text)) || extraWords.some((pattern) => pattern.test(text))) return 'hate';
    if (THREAT.some((pattern) => pattern.test(text))) return 'threat';
    if (SELF_HARM_BAIT.some((pattern) => pattern.test(text))) return 'selfharm';
    if (hasPersonalData(raw)) return 'data';
    if (CRYPTO.test(text)) return 'crypto';
    if (!message.channel?.nsfw && SEXUAL.test(text)) return 'sexual';
    const hosts = hostsIn(raw);
    if (hosts.length) {
      if (hosts.some((host) => suspiciousHost(host, extraHosts)) || NITRO_BAIT.test(text)) return 'scam';
      if (hosts.some((host) => hostMatches(host, GORE_HOSTS))) return 'gore';
      if (!message.channel?.nsfw && hosts.some((host) => hostMatches(host, NSFW_HOSTS))) return 'nsfw';
    }
    return null;
  }

  function mentionRule(message, member) {
    const users = message.mentions?.users?.size || 0;
    if (users >= settings.mentionLimit) return 'mentions';
    if (/@(?:everyone|here)\b/.test(String(message.content || '')) && !member.permissions?.has?.(PermissionFlagsBits.MentionEveryone)) return 'mentions';
    return null;
  }

  function floodRule(message) {
    const id = message.author.id;
    const at = now();
    const window = settings.floodSeconds * 1000;
    const list = (bursts.get(id) || []).filter((item) => at - item.at < window);
    list.push({ at, message });
    bursts.set(id, list);
    if (settings.floodMessages && list.length >= settings.floodMessages) return { rule: 'flood', trail: list.map((item) => item.message) };
    const key = normalize(message.content).trim();
    if (key.length >= 4) {
      const byText = repeats.get(id) || new Map();
      const same = (byText.get(key) || []).filter((item) => at - item.at < settings.repeatMinutes * 60_000);
      same.push({ at, message });
      byText.set(key, same);
      repeats.set(id, byText);
      if (same.length >= settings.repeatCount) return { rule: 'flood', trail: same.map((item) => item.message) };
    }
    if (bursts.size > 2000) for (const [userId, items] of bursts) if (!items.some((item) => at - item.at < window)) bursts.delete(userId);
    if (repeats.size > 2000) repeats.clear();
    return null;
  }

  async function strikesOf(userId) {
    const since = store.now() - settings.windowDays * 86_400_000;
    return Number(store.sql('SELECT COUNT(*) AS total FROM mod_actions WHERE action = ? AND target_id = ? AND created_at >= ?').get('automod', userId, since).total);
  }

  async function standing(message, member) {
    if (!member || member.user?.bot || member.id === message.guild.ownerId) return 'skip';
    if (config.ownerRoleId && member.roles?.cache?.has(config.ownerRoleId)) return 'skip';
    if (exempt.has(message.channelId) || exempt.has(message.channel?.parentId)) return 'skip';
    if ([...immune].some((id) => member.roles?.cache?.has(id)) || (await isStaff(member.id))) return 'privileged';
    return 'regular';
  }

  async function deleteAll(messages) {
    const unique = [...new Set(messages)];
    await Promise.all(unique.map((item) => Promise.resolve().then(() => item.delete()).catch((error) => log.warn('AutoMod: mensagem não apagada:', error))));
    return unique.length;
  }

  async function act(message, member, rule, trail, { punish = true, native = false } = {}) {
    const info = RULES[rule];
    const userId = member.id;
    const botId = client.user?.id || 'sistema';
    const deleted = native ? 0 : await deleteAll(trail || [message]);
    if (!punish) {
      const excerpt = info.hide ? '[oculto: dado pessoal]' : String(message.content || '').replace(/\s+/g, ' ').slice(0, 180);
      await logs?.moderation({ label: `AutoMod • ${info.label}`, targetId: userId, actorId: botId, verb: 'avisou', reason: `Canal <#${message.channelId}> • membro da equipe, só bloqueio, sem punição${excerpt ? ` • "${excerpt}"` : ''}` }).catch((error) => log.warn('AutoMod: log falhou:', error));
      return { rule, strikes: 0, step: 0, kind: 'bloqueio', outcome: 'equipe: sem punição', deleted };
    }
    const strikes = (await strikesOf(userId)) + 1;
    const warning = strikes <= settings.warnings;
    const step = warning ? -1 : Math.min(ladder.length - 1, Math.max(info.minStep, strikes - settings.warnings - 1));
    const { kind, ms } = warning ? { kind: 'aviso', ms: 0 } : ladder[step];
    store.addModAction({ action: 'automod', targetId: userId, actorId: botId, reason: rule, detail: JSON.stringify({ rule, channelId: message.channelId, strikes, step: step + 1, kind, minutes: Math.round(ms / 60_000), deleted }) });
    let outcome = 'sem punição';
    const alreadyJailed = Boolean(store.activePunishment('jail', userId));
    const alreadyMuted = Boolean(store.activePunishment('mute', userId));
    if (warning) {
      const left = settings.warnings - strikes;
      const text = `Aviso ${strikes}/${settings.warnings}: sua mensagem foi removida (${info.label}). ${left ? `Faltam ${left} aviso(s) antes de uma punição.` : 'Este foi o último aviso: a próxima infração será punida.'}\nWarning ${strikes}/${settings.warnings}: your message was removed. ${left ? `${left} warning(s) left before a punishment.` : 'This was the last warning: the next violation will be punished.'}`;
      let sent = false;
      if (notice) {
        const result = await notice.notify({ userId, action: 'filter', reason: info.label, actorId: botId, extra: `${strikes}/${settings.warnings}`, description: text, record: false }).catch(() => null);
        sent = Boolean(result?.dm);
      } else {
        const user = await client.users?.fetch?.(userId).catch(() => null);
        sent = user ? await sendWithGif(user, text, pickOne(config.announce?.warnGifs || [])).then((delivered) => { ephemeral?.track(delivered); return true; }).catch(() => false) : false;
      }
      outcome = `aviso ${strikes}/${settings.warnings}${sent ? ' enviado na DM' : ' (DM fechada)'}`;
    } else if (kind === 'jail' ? alreadyJailed : alreadyJailed || alreadyMuted) {
      outcome = 'já estava punido';
    } else {
      const reason = `AutoMod: ${info.label}`;
      const result = await (kind === 'jail' ? punishments.jail : punishments.mute)(botId, userId, { durationMs: ms, reason, automated: true }).catch((error) => String(error.message || error));
      outcome = /^[🔒🔇]/u.test(String(result)) ? `${kind === 'jail' ? 'prisão' : 'mute'} de ${Math.round(ms / 60_000)} min` : `falhou: ${String(result).split('\n')[0].slice(0, 160)}`;
      if (outcome.startsWith('falhou')) log.warn(`AutoMod: punição não aplicada a ${userId}: ${outcome}`);
    }
    const excerpt = info.hide ? '[oculto: dado pessoal]' : String(message.content || '').replace(/\s+/g, ' ').slice(0, 180);
    await logs?.moderation({
      label: `AutoMod • ${info.label}`, targetId: userId, actorId: botId, verb: 'avisou',
      reason: `Canal <#${message.channelId}> • infração ${strikes} • ${outcome}${excerpt ? ` • "${excerpt}"` : ''}`,
    }).catch((error) => log.warn('AutoMod: log falhou:', error));
    return { rule, strikes, step: step + 1, kind, outcome, deleted };
  }

  async function check(message, { edited = false } = {}) {
    if (!settings.enabled || !message.guild || message.guild.id !== config.guildId || !message.author || message.author.bot || message.system) return null;
    if (message.channel?.type === ChannelType.DM) return null;
    const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
    const level = await standing(message, member);
    if (level === 'skip') return null;
    const raw = String(message.content || '');
    let rule = raw ? contentRule(message, raw) : null;
    if (level === 'privileged') {
      if (!rule || !STRICT.has(rule)) return null;
      return act(message, member, rule, null, { punish: false });
    }
    if (!rule) rule = mentionRule(message, member);
    let trail = null;
    if (!rule && !edited) {
      const flood = floodRule(message);
      if (flood) { rule = flood.rule; trail = flood.trail; bursts.delete(message.author.id); repeats.delete(message.author.id); }
    }
    if (!rule) return null;
    return act(message, member, rule, trail);
  }

  const NATIVE_RULES = { Cripto: 'crypto', Adulto: 'sexual', 'Links falsos': 'scam', 'Sexual e ofensas': 'sexual', Ofensas: 'hate' };

  async function onNative(execution) {
    if (!settings.enabled || execution.guild?.id !== config.guildId || execution.action?.type !== AutoModerationActionType.BlockMessage) return null;
    const name = String(execution.autoModerationRule?.name || '');
    if (!name.startsWith(NATIVE_PREFIX)) return null;
    const rule = NATIVE_RULES[name.slice(NATIVE_PREFIX.length)];
    if (!rule) return null;
    const guild = execution.guild;
    const member = guild.members.cache.get(execution.userId) || await guild.members.fetch(execution.userId).catch(() => null);
    if (!member || member.user?.bot || member.id === guild.ownerId) return null;
    const privileged = [...immune].some((id) => member.roles?.cache?.has(id)) || (await isStaff(member.id));
    const message = { channelId: execution.channelId, content: execution.content || '' };
    return act(message, member, rule, null, { punish: !privileged, native: true });
  }

  async function syncNative(guild) {
    if (!settings.enabled || !settings.native) return { skipped: true };
    const manager = guild?.autoModerationRules;
    if (!manager?.fetch) return { skipped: true };
    const existing = await manager.fetch();
    const byName = new Map([...existing.values()].map((item) => [item.name, item]));
    const nsfwChannels = [...guild.channels.cache.values()].filter((channel) => channel.nsfw).map((channel) => channel.id).slice(0, 50);
    const alertId = config.logChannels?.moderation || config.logChannelId;
    const actions = [{ type: AutoModerationActionType.BlockMessage, metadata: { customMessage: NATIVE_BLOCK_MESSAGE } }];
    if (alertId && guild.channels.cache.has(alertId)) actions.push({ type: AutoModerationActionType.SendAlertMessage, metadata: { channel: alertId } });
    const exemptRoles = config.ownerRoleId ? [config.ownerRoleId] : [];
    const blueprint = [
      { name: 'Cripto', triggerType: AutoModerationRuleTriggerType.Keyword, triggerMetadata: { keywordFilter: NATIVE_CRYPTO_WORDS }, exemptChannels: [] },
      { name: 'Adulto', triggerType: AutoModerationRuleTriggerType.Keyword, triggerMetadata: { keywordFilter: NATIVE_ADULT_WORDS }, exemptChannels: nsfwChannels },
      { name: 'Ofensas', triggerType: AutoModerationRuleTriggerType.Keyword, triggerMetadata: { keywordFilter: NATIVE_HATE_WORDS }, exemptChannels: [] },
      { name: 'Links falsos', triggerType: AutoModerationRuleTriggerType.Keyword, triggerMetadata: { regexPatterns: NATIVE_SCAM_REGEX }, exemptChannels: [] },
      { name: 'Sexual e ofensas', triggerType: AutoModerationRuleTriggerType.KeywordPreset, triggerMetadata: { presets: [AutoModerationRuleKeywordPresetType.SexualContent, AutoModerationRuleKeywordPresetType.Slurs] }, exemptChannels: nsfwChannels },
    ];
    const done = [];
    for (const item of blueprint) {
      const name = `${NATIVE_PREFIX}${item.name}`;
      const options = { name, eventType: AutoModerationRuleEventType.MessageSend, triggerType: item.triggerType, triggerMetadata: item.triggerMetadata, actions, enabled: true, exemptRoles, exemptChannels: item.exemptChannels, reason: 'AutoMod do RUSS' };
      const found = byName.get(name);
      if (found) await manager.edit(found, options); else await manager.create(options);
      done.push(`${found ? 'atualizada' : 'criada'}: ${name}`);
    }
    return { rules: done };
  }

  async function onCommand(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.guildId !== config.guildId || interaction.commandName !== 'automod-sync') return;
    await interaction.deferReply({ flags: 64 });
    if (!(await isStaff(interaction.user.id))) return interaction.editReply({ content: 'Somente a Staff pode usar isso.' });
    try {
      const guild = client.guilds.cache.get(config.guildId) || await client.guilds.fetch(config.guildId);
      const result = await syncNative(guild);
      return interaction.editReply({ content: result.rules ? `Regras do Discord sincronizadas:\n${result.rules.map((item) => `• ${item}`).join('\n')}` : 'Sincronização desligada (AUTOMOD_NATIVE=false).' });
    } catch (error) {
      log.warn('AutoMod nativo não sincronizado:', error);
      return interaction.editReply({ content: `Não consegui sincronizar: ${String(error.message || error).slice(0, 200)}. O bot precisa da permissão Gerenciar Servidor.` });
    }
  }

  async function onUpdate(before, after) {
    if (after.partial || !after.content || before.content === after.content) return null;
    return check(after, { edited: true });
  }

  const safe = (name, handler) => (...args) => handler(...args).catch((error) => log.error(`${name}:`, error));
  function attach() {
    if (!settings.enabled) return;
    client.on(Events.MessageCreate, safe('AutoMod', (message) => check(message)));
    client.on(Events.MessageUpdate, safe('AutoMod (edição)', onUpdate));
    client.on(Events.AutoModerationActionExecution, safe('AutoMod (bloqueio nativo)', onNative));
    client.on(Events.InteractionCreate, safe('AutoMod (comando)', onCommand));
    log.info(`AutoMod ligado: ${settings.warnings} aviso(s) na DM e depois escada ${settings.ladder}.`);
    if (!config.logPrivileged) log.warn('AutoMod: sem LOG_PRIVILEGED=true o bot não lê o texto das mensagens; só flood e menção em massa funcionam.');
  }

  async function start() {
    const guild = client.guilds.cache.get(config.guildId) || await client.guilds.fetch(config.guildId).catch(() => null);
    try {
      const result = await syncNative(guild);
      if (result.rules) log.info(`AutoMod nativo do Discord sincronizado: ${result.rules.length} regra(s).`);
    } catch (error) {
      log.warn('AutoMod nativo não sincronizado (o bot precisa de Gerenciar Servidor); o AutoMod do bot continua valendo:', error);
    }
  }

  return { check, onUpdate, onNative, syncNative, start, attach, onCommand, ladder };
}

module.exports = { createAutomod, parseLadder, normalize, validCpf, luhn, RULES };
