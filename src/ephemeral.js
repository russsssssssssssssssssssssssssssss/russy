const { Routes } = require('discord.js');

const META_KEY = 'ephemeral_v1';
const SWEEP_MS = 30_000;
const DEFAULTS = { dmMinutes: 10 };

function normalize(input = {}) {
  const out = { ...DEFAULTS, ...input };
  out.dmMinutes = Math.floor(Number(out.dmMinutes));
  if (!(out.dmMinutes >= 0 && out.dmMinutes <= 10080)) throw new Error('Minutos até apagar a DM de moderação: de 0 a 10080 (0 = nunca apagar).');
  return out;
}

function createEphemeral({ client, store, log, now = Date.now }) {
  let timer = null;
  let cache = null;
  let sweeping = false;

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

  function track(message, delayMs = settings().dmMinutes * 60_000) {
    if (!message?.id || !message.channelId || !(delayMs > 0)) return false;
    store.sql('INSERT OR REPLACE INTO ephemeral_messages (channel_id, message_id, due_at) VALUES (?, ?, ?)').run(message.channelId, message.id, now() + delayMs);
    return true;
  }

  async function sweep() {
    if (sweeping) return 0;
    sweeping = true;
    let removed = 0;
    try {
      const due = store.sql('SELECT channel_id, message_id FROM ephemeral_messages WHERE due_at <= ? ORDER BY due_at LIMIT 100').all(now());
      for (const row of due) {
        try {
          await client.rest.delete(Routes.channelMessage(row.channel_id, row.message_id));
          removed += 1;
        } catch (error) {
          if (![10003, 10008, 50001, 50007].includes(error?.code)) log.warn('Mensagem de moderação não apagada:', error?.message || error);
        }
        store.sql('DELETE FROM ephemeral_messages WHERE channel_id = ? AND message_id = ?').run(row.channel_id, row.message_id);
      }
    } finally {
      sweeping = false;
    }
    return removed;
  }

  function start() {
    timer = setInterval(() => sweep().catch((error) => log.warn('Mensagens temporárias:', error)), SWEEP_MS);
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  const pending = () => store.sql('SELECT COUNT(*) AS n FROM ephemeral_messages').get().n;

  return { settings, save, track, sweep, start, stop, pending };
}

module.exports = { createEphemeral, normalize };
