const { ChannelType, EmbedBuilder, Events } = require('discord.js');
const { directUrl } = require('./gif');

const META_KEY = 'afk_v1';
const SWEEP_MS = 30_000;
const ID = /^\d{5,25}$/;
const COLOR = 0x95A5A6;
const DM_CLOSED = 50007;

const clip = (value, size) => (String(value ?? '').length > size ? `${String(value).slice(0, size - 1)}…` : String(value ?? ''));

function ids(input, label) {
  const raw = Array.isArray(input) ? input : String(input || '').split(/[\s,;]+/);
  const list = [...new Set(raw.map((item) => String(item).trim()).filter(Boolean))];
  const bad = list.find((item) => !ID.test(item));
  if (bad) throw new Error(`${label}: ID inválido (${clip(bad, 30)}).`);
  return list;
}

function urls(input) {
  const raw = Array.isArray(input) ? input : String(input || '').split(/[\s,]+/);
  const list = [...new Set(raw.map((item) => String(item).trim()).filter(Boolean))];
  const bad = list.find((item) => !/^https:\/\/[^\s]+$/.test(item));
  if (bad) throw new Error(`Link de gif inválido: ${clip(bad, 60)}. Use links https do Tenor ou do Giphy.`);
  if (list.length > 30) throw new Error('No máximo 30 gifs.');
  return list;
}

function normalize(input, defaults) {
  const out = { ...defaults, ...input };
  out.enabled = Boolean(out.enabled);
  out.channelId = String(out.channelId || '').trim();
  if (out.channelId && !ID.test(out.channelId)) throw new Error('ID da call AFK inválido.');
  out.minutes = Math.floor(Number(out.minutes));
  if (!(out.minutes >= 1 && out.minutes <= 720)) throw new Error('Minutos de inatividade: de 1 a 720.');
  out.exemptChannelIds = ids(out.exemptChannelIds, 'Calls liberadas');
  out.gifUrls = urls(out.gifUrls);
  if (!out.gifUrls.length) out.gifUrls = urls(defaults.gifUrls);
  return out;
}

const isIdle = (state) => Boolean((state.selfMute || state.selfDeaf) && !state.streaming && !state.selfVideo);

function createAfk({ client, config, store, log, now = Date.now, fetchImpl = globalThis.fetch, random = Math.random }) {
  const defaults = { enabled: config.afk.enabled, channelId: config.afk.channelId || '', minutes: config.afk.minutes, exemptChannelIds: config.afk.exemptChannelIds, gifUrls: config.afk.gifUrls };
  const tracked = new Map();
  let timer = null;
  let sweeping = false;
  let cache = null;

  function settings() {
    if (cache) return cache;
    try {
      cache = normalize(JSON.parse(store.getMeta(META_KEY) || '{}') || {}, defaults);
    } catch {
      cache = normalize({}, defaults);
    }
    return cache;
  }

  function save(patch) {
    const next = normalize({ ...settings(), ...patch }, defaults);
    store.setMeta(META_KEY, JSON.stringify(next));
    cache = next;
    return next;
  }

  const eligible = (state) => {
    const rules = settings();
    const channel = state.channel;
    if (!rules.enabled || !rules.channelId || !state.channelId || state.channelId === rules.channelId) return false;
    if (state.member?.user?.bot) return false;
    if (channel && channel.type === ChannelType.GuildStageVoice) return false;
    if (rules.exemptChannelIds.includes(state.channelId) || (channel?.parentId && rules.exemptChannelIds.includes(channel.parentId))) return false;
    return true;
  };

  function observe(state) {
    const userId = state.id || state.member?.id;
    if (!userId) return;
    if (!eligible(state) || !isIdle(state)) {
      tracked.delete(userId);
      return;
    }
    if (!tracked.has(userId)) tracked.set(userId, now());
  }

  function onVoice(before, after) {
    observe(after);
  }

  async function dm(user, minutes) {
    const rules = settings();
    const embed = new EmbedBuilder().setColor(COLOR).setTitle('RUSS │ AFK')
      .setDescription([
        `Você ficou ${minutes} minutos com o microfone ou o áudio desligado e foi movido para a call AFK. Entre em outra call quando voltar.`,
        `You stayed muted or deafened for ${minutes} minutes and were moved to the AFK call. Join another call when you are back.`,
      ].join('\n\n'));
    let fallback = null;
    if (rules.gifUrls.length) {
      const pick = rules.gifUrls[Math.min(rules.gifUrls.length - 1, Math.floor(random() * rules.gifUrls.length))];
      const direct = await directUrl(pick, fetchImpl);
      if (direct) embed.setImage(direct);
      fallback = direct ? null : pick;
    }
    try {
      await user.send({ embeds: [embed] });
      if (fallback) await user.send({ content: fallback }).catch(() => null);
      return true;
    } catch (error) {
      if (error?.code !== DM_CLOSED) log.warn('AFK: DM não enviada:', error);
      return false;
    }
  }

  async function sweep() {
    if (sweeping) return { moved: [], failed: [] };
    sweeping = true;
    const moved = [];
    const failed = [];
    try {
      const rules = settings();
      const guild = client.guilds.cache.get(config.guildId);
      if (!rules.enabled || !rules.channelId || !guild) return { moved, failed };
      const limit = rules.minutes * 60_000;
      for (const [userId, since] of [...tracked]) {
        if (now() - since < limit) continue;
        const state = guild.voiceStates?.cache?.get(userId);
        if (!state || !eligible(state) || !isIdle(state)) {
          tracked.delete(userId);
          continue;
        }
        tracked.delete(userId);
        try {
          await state.member.voice.setChannel(rules.channelId, `Inativo por ${rules.minutes} minutos (microfone ou áudio desligado)`);
          moved.push(userId);
          await dm(state.member.user, rules.minutes);
        } catch (error) {
          failed.push(userId);
          tracked.set(userId, now());
          log.warn(`AFK: não consegui mover ${userId}:`, error?.message || error);
        }
      }
    } finally {
      sweeping = false;
    }
    return { moved, failed };
  }

  function seed() {
    const guild = client.guilds.cache.get(config.guildId);
    if (!guild?.voiceStates?.cache) return;
    for (const state of guild.voiceStates.cache.values()) observe(state);
  }

  function attach() {
    client.on(Events.VoiceStateUpdate, (before, after) => {
      try {
        onVoice(before, after);
      } catch (error) {
        log.warn('AFK:', error);
      }
    });
  }

  function start() {
    seed();
    const rules = settings();
    if (rules.enabled && !rules.channelId) log.warn('AFK: defina AFK_CHANNEL_ID ou a call em /admin; sem isso ninguém é movido.');
    timer = setInterval(() => sweep().catch((error) => log.warn('AFK:', error)), SWEEP_MS);
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { dm, settings, save, observe, onVoice, sweep, seed, attach, start, stop, tracked };
}

module.exports = { createAfk, normalize, isIdle };
