const { EmbedBuilder } = require('discord.js');

const META_KEY = 'punish_notice_v1';
const ID = /^\d{5,25}$/;
const IMAGE_KEYS = ['warn', 'ban', 'kick', 'mute', 'jail', 'unban', 'filter'];
const LABELS = {
  ban: 'Banimento / Ban', kick: 'Expulsão / Kick', mute: 'Mute / Mute', jail: 'Prisão / Jail', warn: 'Aviso / Warning', unban: 'Desbanimento / Unban', filter: 'Filtro de chat / Chat filter',
};
const COLORS = { ban: 0xE74C3C, kick: 0xE67E22, mute: 0xD68910, jail: 0xB03A2E, warn: 0xF1C40F, unban: 0x2ECC71, filter: 0x95A5A6 };

const DEFAULTS = {
  dm: true,
  showDetails: true,
  channelId: '',
  title: '⚠️ RUSS │ MODERAÇÃO ● MODERATION',
  description: [
    '🇧🇷 **AÇÃO DE MODERAÇÃO**',
    '',
    'Uma medida de moderação foi aplicada no RUSS. Nossa equipe trabalha para manter a comunidade segura e respeitosa.',
    '',
    'Se você tiver dúvidas sobre a decisão, entre em contato com a equipe pelos meios disponíveis.',
    '',
    '🇺🇸 **MODERATION ACTION**',
    '',
    'A moderation action has been taken in RUSS. Our team works to keep the community safe and respectful.',
    '',
    'If you have questions about the decision, contact the team through the available channels.',
  ].join('\n'),
  image: 'https://i.ibb.co/3mQN1wYH/TUPAC.png',
  images: {
    warn: 'https://i.ibb.co/3mQN1wYH/TUPAC.png',
    ban: 'https://i.ibb.co/nMRNv2Y4/29a4fdbd-a898-4e50-942d-1d3c117e5066.png',
    kick: 'https://i.ibb.co/7d4qtHBd/fe2ed389-f6bf-4b6a-aaaf-2b0782bf8b4f.png',
    mute: 'https://i.ibb.co/931br7xV/38829f0c-c0e7-48d8-bb58-ec5a1d444491.png',
    jail: '',
    unban: 'https://i.ibb.co/d4JTj1J1/17f08914-1b90-423e-b33c-ab8e61f08d98.png',
    filter: 'https://i.ibb.co/hJBq93St/POLK.png',
  },
  color: 0xF1C40F,
};

const clip = (value, size) => (String(value ?? '').length > size ? `${String(value).slice(0, size - 1)}…` : String(value ?? ''));
const span = (ms) => {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const parts = [[Math.floor(minutes / 10080), 'sem/w'], [Math.floor((minutes % 10080) / 1440), 'd'], [Math.floor((minutes % 1440) / 60), 'h'], [minutes % 60, 'min']];
  return parts.filter(([value]) => value > 0).map(([value, unit]) => `${value}${unit}`).join(' ');
};

function normalize(input = {}) {
  const out = { ...DEFAULTS, ...input };
  out.dm = Boolean(out.dm);
  out.showDetails = Boolean(out.showDetails);
  out.channelId = String(out.channelId || '').trim();
  if (out.channelId && !ID.test(out.channelId)) throw new Error('ID do canal de punições inválido.');
  out.title = String(out.title || '').trim();
  if (!out.title || out.title.length > 256) throw new Error('O título da mensagem de punição precisa ter de 1 a 256 caracteres.');
  out.description = String(out.description || '').trim();
  if (!out.description || out.description.length > 3500) throw new Error('O texto da mensagem de punição precisa ter de 1 a 3500 caracteres.');
  out.image = String(out.image || '').trim();
  if (out.image && !/^https:\/\/[^\s]+$/.test(out.image)) throw new Error('A imagem da mensagem de punição precisa ser um link https.');
  const images = {};
  for (const key of IMAGE_KEYS) {
    const value = String((input.images && key in input.images ? input.images[key] : DEFAULTS.images[key]) || '').trim();
    if (value && !/^https:\/\/[^\s]+$/.test(value)) throw new Error(`A imagem de ${key} precisa ser um link https.`);
    images[key] = value;
  }
  out.images = images;
  const color = typeof out.color === 'string' ? parseInt(out.color.replace('#', ''), 16) : Number(out.color);
  if (!Number.isInteger(color) || color < 0 || color > 0xFFFFFF) throw new Error('Cor inválida.');
  out.color = color;
  return out;
}

function createPunishNotice({ client, config, store, log, ephemeral = null }) {
  let cache = null;

  function settings() {
    if (cache) return cache;
    let saved = {};
    try {
      saved = JSON.parse(store.getMeta(META_KEY) || '{}') || {};
    } catch {
      saved = {};
    }
    if (!saved.channelId && config.punishNoticeChannelId) saved.channelId = config.punishNoticeChannelId;
    try {
      cache = normalize(saved);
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

  function fill(text, vars) {
    return Object.entries(vars).reduce((out, [name, value]) => out.replaceAll(`{${name}}`, value), String(text));
  }

  function userEmbed({ action, reason, durationMs, actorName, userName, extra, description }) {
    const rules = settings();
    const vars = { user: userName, username: userName, reason: reason || '—', action: LABELS[action] || action, duration: durationMs ? span(durationMs) : '—', staff: actorName || '—', guild: 'RUSS' };
    const embed = new EmbedBuilder().setColor(rules.color).setTitle(clip(fill(rules.title, vars), 256)).setDescription(clip(fill(description || rules.description, vars), 4000));
    const picture = rules.images[action] || rules.image;
    if (picture) embed.setImage(picture);
    if (rules.showDetails) {
      embed.addFields({ name: 'Ação / Action', value: LABELS[action] || action, inline: true });
      if (durationMs) embed.addFields({ name: 'Duração / Duration', value: span(durationMs), inline: true });
      if (reason) embed.addFields({ name: 'Motivo / Reason', value: clip(reason, 1000) });
      if (extra) embed.addFields({ name: 'Avisos / Warnings', value: clip(extra, 200), inline: true });
    }
    return embed;
  }

  async function notify({ userId, action, reason = '', durationMs = null, actorId = null, dm = true, extra = '', description = '', record = true }) {
    const rules = settings();
    const result = { dm: false, channel: false };
    const actorName = actorId && actorId !== 'sistema' ? `<@${actorId}>` : 'RUSS';
    if (dm && rules.dm) {
      try {
        const user = await client.users.fetch(userId);
        const sent = await user.send({ embeds: [userEmbed({ action, reason, durationMs, actorName, userName: `<@${userId}>`, extra, description })] });
        ephemeral?.track(sent);
        result.dm = true;
      } catch (error) {
        log.warn(`Aviso de punição não entregue a ${userId} (DM fechada?):`, error?.message || error);
      }
    }
    if (rules.channelId && record) {
      try {
        const channel = await client.channels.fetch(rules.channelId);
        const embed = new EmbedBuilder().setColor(COLORS[action] || rules.color).setTitle(LABELS[action] || action)
          .setDescription([`Membro: <@${userId}> (\`${userId}\`)`, `Por: ${actorName}`, durationMs ? `Duração: ${span(durationMs)}` : '', reason ? `Motivo: ${clip(reason, 800)}` : '', extra ? `Avisos: ${extra}` : ''].filter(Boolean).join('\n'))
          .setFooter({ text: `RUSS • Punições${result.dm ? '' : rules.dm && dm ? ' • DM não entregue' : ''}` }).setTimestamp();
        await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
        result.channel = true;
      } catch (error) {
        log.warn('Canal de punições indisponível:', error?.message || error);
      }
    }
    return result;
  }

  return { settings, save, notify, userEmbed };
}

module.exports = { createPunishNotice, normalize, DEFAULTS, LABELS };
