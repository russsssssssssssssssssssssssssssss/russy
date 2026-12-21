const { parseDuration } = require('./punishments');

const META_KEY = 'reasons_v1';

const DEFAULT_REASONS = [
  { key: 'adulto/adult', description: 'Compartilhamento de conteúdo adulto ou sexual explícito. / Sharing adult or sexually explicit content.', durationMs: null, deleteDays: 0 },
  { key: 'ameaça/threat', description: 'Ameaças dirigidas a membros ou à comunidade. / Threats directed at members or the community.', durationMs: null, deleteDays: 0 },
  { key: 'assedio/harrassment', description: 'Assédio, perseguição, humilhação ou ataques pessoais. / Harassment, stalking, humiliation, or personal attacks.', durationMs: null, deleteDays: 0 },
  { key: 'barulho/noise', description: 'Gritos, ruídos intencionais ou uso inadequado do microfone em canal de voz. / Shouting, intentional noise, or inappropriate microphone use in a voice channel.', durationMs: null, deleteDays: 0 },
  { key: 'desrespeito/disrespect', description: 'Comportamento desrespeitoso após orientação da equipe. / Disrespectful behavior after a warning from staff.', durationMs: null, deleteDays: 0 },
  { key: 'divdm', description: 'Divulgação de convites, anúncios ou autopromoção sem autorização da equipe. / Sharing invites, advertisements, or self-promotion without staff approval.', durationMs: 3_600_000, deleteDays: 3 },
  { key: 'golpe/scam', description: 'Divulgação ou tentativa de golpes, phishing, sorteios falsos ou arquivos maliciosos. / Sharing or attempting scams, phishing, fake giveaways, or malicious files.', durationMs: null, deleteDays: 0 },
  { key: 'gravação/recording', description: 'Gravação ou retransmissão de uma conversa de voz sem a autorização de todos os participantes. / Recording or rebroadcasting a voice conversation without everyone’s permission.', durationMs: null, deleteDays: 0 },
  { key: 'privacidade/privacy', description: 'Compartilhamento de dados pessoais, imagens, gravações ou conversas privadas sem permissão. / Sharing personal information, images, recordings, or private conversations without permission.', durationMs: null, deleteDays: 0 },
  { key: 'spam', description: 'Envio de mensagens repetidas, spam ou flood. / Sending repeated messages, spam, or flooding.', durationMs: null, deleteDays: 1 },
];

const fold = (value) => String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
const clip = (value, size) => (String(value ?? '').length > size ? `${String(value).slice(0, size - 1)}…` : String(value ?? ''));
const durationLabel = (ms) => {
  if (!ms) return '';
  const minutes = Math.round(ms / 60_000);
  const parts = [[Math.floor(minutes / 10080), 'w'], [Math.floor((minutes % 10080) / 1440), 'd'], [Math.floor((minutes % 1440) / 60), 'h'], [minutes % 60, 'm']];
  return parts.filter(([value]) => value > 0).map(([value, unit]) => `${value}${unit}`).join('');
};

function clean(items) {
  if (!Array.isArray(items)) throw new Error('Lista de motivos inválida.');
  if (items.length > 100) throw new Error('No máximo 100 motivos.');
  const seen = new Set();
  return items.map((item) => {
    const key = String(item.key || '').trim();
    if (!key || key.length > 100) throw new Error('Cada motivo precisa de um nome de até 100 caracteres.');
    if (seen.has(fold(key))) throw new Error(`Motivo repetido: ${clip(key, 40)}.`);
    seen.add(fold(key));
    const description = String(item.description || '').trim();
    if (!description || description.length > 400) throw new Error(`O texto do motivo "${clip(key, 40)}" precisa ter de 1 a 400 caracteres.`);
    const deleteDays = Math.floor(Number(item.deleteDays || 0));
    if (!(deleteDays >= 0 && deleteDays <= 7)) throw new Error(`Dias de mensagens apagadas de "${clip(key, 40)}": de 0 a 7.`);
    const durationMs = item.durationMs ? Number(item.durationMs) : null;
    if (durationMs !== null && !(durationMs >= 60_000 && durationMs <= 365 * 86_400_000)) throw new Error(`Duração de "${clip(key, 40)}" fora do limite (1 minuto a 365 dias).`);
    return { key, description, durationMs, deleteDays };
  });
}

function parseText(input) {
  const rows = String(input || '').split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const parts = line.split('|').map((part) => part.trim());
    if (parts.length < 4) throw new Error(`Linha inválida: "${clip(line, 60)}". Use: nome | duração | dias de mensagens | texto.`);
    const [key, duration, days, ...rest] = parts;
    let durationMs = null;
    if (duration) {
      const parsed = parseDuration(duration);
      if (parsed.error) throw new Error(`${clip(key, 40)}: ${parsed.error}`);
      durationMs = parsed.ms;
    }
    return { key, durationMs, deleteDays: days === '' ? 0 : Number(days), description: rest.join('|') };
  });
  return clean(rows);
}

const toText = (items) => items.map((item) => `${item.key} | ${durationLabel(item.durationMs)} | ${item.deleteDays || ''} | ${item.description}`).join('\n');

function createReasons({ store }) {
  function list() {
    const saved = store.getMeta(META_KEY);
    if (saved === null) return DEFAULT_REASONS.map((item) => ({ ...item }));
    try {
      return clean(JSON.parse(saved));
    } catch {
      return DEFAULT_REASONS.map((item) => ({ ...item }));
    }
  }

  function save(items) {
    const done = clean(items);
    store.setMeta(META_KEY, JSON.stringify(done));
    return done;
  }

  function find(input) {
    const wanted = fold(input);
    if (!wanted) return null;
    return list().find((item) => {
      const key = fold(item.key);
      return key === wanted || key.split('/').some((half) => half.trim() === wanted);
    }) || null;
  }

  function resolve(input) {
    const found = find(input);
    if (!found) return { text: String(input || '').trim(), key: null, durationMs: null, deleteDays: 0 };
    return { text: found.description, key: found.key, durationMs: found.durationMs, deleteDays: found.deleteDays };
  }

  function suggestions(query) {
    const wanted = fold(query);
    return list().filter((item) => !wanted || fold(item.key).includes(wanted) || fold(item.description).includes(wanted)).slice(0, 25).map((item) => ({ name: clip(item.key, 100), value: clip(item.key, 100) }));
  }

  return { list, save, find, resolve, suggestions };
}

module.exports = { createReasons, parseText, toText, DEFAULT_REASONS };
