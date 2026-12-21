const { EmbedBuilder } = require('discord.js');

const META_KEY = 'goodday_v1';
const META_LAST = 'goodday_last_v1';
const OFFSET_MS = -3 * 3_600_000;
const WINDOW_MINUTES = 15;
const TICK_MS = 60_000;
const ID = /^\d{5,25}$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

const SLOTS = {
  morning: {
    label: 'Bom dia', color: 0xF5B041, title: 'RUSS │ BOM DIA ● GOOD MORNING',
    pt: ['Bom dia, RUSS! Que o dia comece com boa música e boas conversas.', 'Café na mão, fone no ouvido e energia lá em cima. Tenha um ótimo dia!'],
    en: ['Good morning, RUSS! May the day start with good music and good conversations.', 'Coffee in hand, headphones on, spirits high. Have a great day!'],
  },
  afternoon: {
    label: 'Boa tarde', color: 0xE67E22, title: 'RUSS │ BOA TARDE ● GOOD AFTERNOON',
    pt: ['Boa tarde, RUSS! Faça uma pausa, respire e aproveite o som.', 'A tarde é longa e a playlist também. Bora aproveitar!'],
    en: ['Good afternoon, RUSS! Take a break, breathe and enjoy the sound.', 'The afternoon is long and so is the playlist. Enjoy it!'],
  },
  night: {
    label: 'Boa noite', color: 0x2E4053, title: 'RUSS │ BOA NOITE ● GOOD NIGHT',
    pt: ['Boa noite, RUSS! Que a noite seja tranquila e cheia de jazz.', 'Descanse bem e recarregue as energias. Amanhã tem mais.'],
    en: ['Good night, RUSS! May the night be calm and full of jazz.', 'Rest well and recharge. There is more tomorrow.'],
  },
};

const DEFAULTS = {
  enabled: true,
  channelId: '',
  slots: {
    morning: { enabled: true, time: '08:00' },
    afternoon: { enabled: false, time: '14:00' },
    night: { enabled: true, time: '21:00' },
  },
};

function normalize(input = {}) {
  const out = { enabled: input.enabled === undefined ? DEFAULTS.enabled : Boolean(input.enabled), channelId: String(input.channelId ?? '').trim(), slots: {} };
  if (out.channelId && !ID.test(out.channelId)) throw new Error('ID do canal dos cumprimentos inválido.');
  for (const key of Object.keys(SLOTS)) {
    const base = DEFAULTS.slots[key];
    const given = input.slots?.[key] || {};
    const time = String(given.time ?? base.time).trim();
    if (!TIME.test(time)) throw new Error(`Horário de "${SLOTS[key].label}" inválido. Use HH:MM (horário de Brasília), ex.: 08:00.`);
    out.slots[key] = { enabled: given.enabled === undefined ? base.enabled : Boolean(given.enabled), time };
  }
  return out;
}

const brasilia = (ms) => new Date(ms + OFFSET_MS);
const dayKey = (ms) => brasilia(ms).toISOString().slice(0, 10);
const minutesOfDay = (ms) => { const d = brasilia(ms); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const minutesOf = (time) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };

function buildEmbed(slot, pick = (list) => list[Math.floor(Math.random() * list.length)]) {
  const info = SLOTS[slot];
  return new EmbedBuilder().setColor(info.color).setTitle(info.title)
    .setDescription(`🇧🇷 ${pick(info.pt)}\n\n🇺🇸 ${pick(info.en)}`)
    .setFooter({ text: 'RUSS • Horário de Brasília / Brasília time' });
}

function createGoodday({ client, config, store, log, now = Date.now, random = Math.random }) {
  let cache = null;
  let timer = null;

  function settings() {
    if (cache) return cache;
    let saved = {};
    try {
      saved = JSON.parse(store.getMeta(META_KEY) || '{}') || {};
    } catch {
      saved = {};
    }
    if (!saved.channelId && config.goodday?.channelId) saved.channelId = config.goodday.channelId;
    try {
      cache = normalize(saved);
    } catch {
      cache = normalize({});
    }
    return cache;
  }

  function save(patch) {
    const current = settings();
    const next = normalize({ ...current, ...patch, slots: { ...current.slots, ...(patch.slots || {}) } });
    store.setMeta(META_KEY, JSON.stringify(next));
    cache = next;
    return next;
  }

  function lastPosted() {
    try {
      return JSON.parse(store.getMeta(META_LAST) || '{}') || {};
    } catch {
      return {};
    }
  }

  const pick = (list) => list[Math.floor(random() * list.length)];

  async function post(slot, channelId = settings().channelId) {
    if (!channelId) throw new Error('Defina o canal dos cumprimentos no painel antes de publicar.');
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel?.send) throw new Error('Canal dos cumprimentos não encontrado ou sem permissão de envio.');
    await channel.send({ embeds: [buildEmbed(slot, pick)], allowedMentions: { parse: [] } });
    return true;
  }

  async function tick() {
    const s = settings();
    if (!s.enabled || !s.channelId) return [];
    const today = dayKey(now());
    const minutes = minutesOfDay(now());
    const last = lastPosted();
    const done = [];
    for (const [slot, conf] of Object.entries(s.slots)) {
      if (!conf.enabled || last[slot] === today) continue;
      const delta = minutes - minutesOf(conf.time);
      if (delta < 0 || delta >= WINDOW_MINUTES) continue;
      last[slot] = today;
      store.setMeta(META_LAST, JSON.stringify(last));
      try {
        await post(slot, s.channelId);
        done.push(slot);
      } catch (error) {
        log.warn(`Cumprimento "${slot}" não enviado:`, error?.message || error);
      }
    }
    return done;
  }

  function start() {
    timer = setInterval(() => tick().catch((error) => log.warn('Cumprimentos:', error)), TICK_MS);
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return { settings, save, tick, post, start, stop };
}

module.exports = { createGoodday, normalize, buildEmbed, SLOTS, DEFAULTS };
