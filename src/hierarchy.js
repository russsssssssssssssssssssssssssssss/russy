const { EmbedBuilder } = require('discord.js');
const { levelOf } = require('./xp');

const META_KEY = 'hierarchy_v1';
const MSGS_KEY = 'hierarchy_msgs_v1';
const ID = /^\d{5,25}$/;
const CHUNK = 3500;
const COLOR = 0xD4AF37;
const END_IMAGE = 'https://i.ibb.co/VprWb4cS/26ef681e-1345-45d5-a3c3-edfb18a7c011.png';
const STAFF_NAMES = ['/Creators', '/Owners', 'Secretariat', 'Fiscal de verficação/Verfication', "Moderador das Redes/Network's", 'Nash', 'Admin', 'Suporte/Support', 'Gerente/Manager', 'Mod Temporario/Mod Temporary'];

const norm = (text) => String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
const number = (value) => Number(value).toLocaleString('pt-BR');

function normalize(input = {}) {
  const channelId = String(input.channelId ?? '').trim();
  if (channelId && !ID.test(channelId)) throw new Error('ID do canal da hierarquia inválido.');
  const ids = (Array.isArray(input.staffRoleIds) ? input.staffRoleIds : String(input.staffRoleIds || '').split(/[\s,]+/)).map((item) => String(item).trim()).filter(Boolean);
  if (ids.some((id) => !ID.test(id))) throw new Error('ID de cargo da Staff inválido.');
  const names = (Array.isArray(input.staffRoleNames) ? input.staffRoleNames : String(input.staffRoleNames || '').split('\n')).map((item) => String(item).trim()).filter(Boolean);
  return { channelId, staffRoleIds: [...new Set(ids)], staffRoleNames: names };
}

function chunkLines(lines, size = CHUNK) {
  const out = [];
  let current = '';
  for (const line of lines) {
    if (current && current.length + line.length + 1 > size) {
      out.push(current);
      current = '';
    }
    current += `${current ? '\n' : ''}${line}`;
  }
  if (current) out.push(current);
  return out;
}

function createHierarchy({ client, config, store, access, xp, log }) {
  function settings() {
    let saved = {};
    try {
      saved = JSON.parse(store.getMeta(META_KEY) || '{}') || {};
    } catch {
      saved = {};
    }
    const base = { channelId: config.xp?.hierarchyChannelId || '', staffRoleIds: [...new Set([...(config.staffRoleIds || []), config.ownerRoleId, ...(access?.roles?.() || [])].filter((id) => ID.test(String(id))))], staffRoleNames: STAFF_NAMES };
    try {
      return normalize({ channelId: saved.channelId ?? base.channelId, staffRoleIds: saved.staffRoleIds ?? base.staffRoleIds, staffRoleNames: saved.staffRoleNames ?? base.staffRoleNames });
    } catch {
      return normalize(base);
    }
  }

  function save(patch) {
    const next = normalize({ ...settings(), ...patch });
    store.setMeta(META_KEY, JSON.stringify(next));
    return next;
  }

  const guildOf = () => client.guilds?.cache?.get?.(config.guildId) || null;

  function staffRoles(guild, s) {
    const roles = [...guild.roles.cache.values()].filter((role) => role.id !== guild.id && !role.managed);
    const found = new Map();
    for (const id of s.staffRoleIds) if (guild.roles.cache.has(id)) found.set(id, guild.roles.cache.get(id));
    const unmatched = [];
    for (const wanted of s.staffRoleNames) {
      const key = norm(wanted);
      const hits = roles.filter((role) => norm(role.name) === key || (key.length >= 8 && norm(role.name).startsWith(key)));
      if (hits.length === 1) found.set(hits[0].id, hits[0]);
      else unmatched.push(wanted);
    }
    return { list: [...found.values()].sort((a, b) => b.position - a.position), unmatched };
  }

  function build(guild) {
    const s = settings();
    const seen = new Set();
    const lines = [];
    let skipped = 0;
    for (const reward of [...xp.settings().rewards].sort((a, b) => a.xp - b.xp)) {
      if (seen.has(reward.roleId)) continue;
      seen.add(reward.roleId);
      if (!guild.roles.cache.has(reward.roleId)) {
        skipped += 1;
        continue;
      }
      lines.push(`**Nível ${number(levelOf(reward.xp))}** • ${number(reward.xp)} XP • <@&${reward.roleId}>`);
    }
    const staff = staffRoles(guild, s);
    const embeds = chunkLines(lines).map((text, index, all) => new EmbedBuilder().setColor(COLOR)
      .setTitle(index === 0 ? 'RUSS │ HIERARQUIA ● HIERARCHY' : 'RUSS │ HIERARQUIA (cont.)')
      .setDescription(`${index === 0 ? '🇧🇷 Cargos por nível de XP. Cada nível pede 1.000 XP.\n🇺🇸 Roles by XP level. Each level needs 1,000 XP.\n\n' : ''}${text}`)
      .setFooter({ text: `RUSS • Níveis ${index + 1}/${all.length}` }));
    const staffText = staff.list.length ? staff.list.map((role) => `<@&${role.id}>`).join('\n') : 'Nenhum cargo da Staff encontrado.';
    embeds.push(new EmbedBuilder().setColor(0x5B9BF5).setTitle('RUSS │ STAFF ● STAFF TEAM')
      .setDescription(`🇧🇷 Cargos da equipe, do mais alto ao mais baixo.\n🇺🇸 Staff roles, highest to lowest.\n\n${staffText}`).setImage(END_IMAGE).setFooter({ text: 'RUSS • Staff' }));
    return { embeds, skipped, rewardCount: lines.length, staffCount: staff.list.length, unmatched: staff.unmatched };
  }

  const stored = () => {
    try {
      return JSON.parse(store.getMeta(MSGS_KEY) || '{}') || {};
    } catch {
      return {};
    }
  };

  async function publish(channelId = settings().channelId) {
    if (!ID.test(String(channelId || ''))) throw new Error('Defina o canal da hierarquia.');
    const guild = guildOf();
    if (!guild) throw new Error('Servidor indisponível.');
    const channel = await client.channels.fetch(channelId);
    if (!channel?.send) throw new Error('Esse canal não aceita mensagens.');
    const built = build(guild);
    const data = stored();
    const previous = data.channelId === channelId ? data.messageIds || [] : [];
    const ids = [];
    for (let index = 0; index < built.embeds.length; index += 1) {
      const payload = { embeds: [built.embeds[index]], allowedMentions: { parse: [] } };
      const old = previous[index] ? await channel.messages.fetch(previous[index]).catch(() => null) : null;
      if (old) {
        await old.edit(payload);
        ids.push(old.id);
      } else {
        ids.push((await channel.send(payload)).id);
      }
    }
    for (const extra of previous.slice(built.embeds.length)) {
      const message = await channel.messages.fetch(extra).catch(() => null);
      await message?.delete().catch(() => {});
    }
    store.setMeta(MSGS_KEY, JSON.stringify({ channelId, messageIds: ids }));
    const notes = [`${built.rewardCount} cargos de nível`, `${built.staffCount} cargos da Staff`];
    if (built.skipped) notes.push(`${built.skipped} cargo(s) apagado(s) do Discord ignorado(s)`);
    if (built.unmatched.length) notes.push(`Staff sem correspondência única: ${built.unmatched.join(', ')}`);
    return `Hierarquia publicada em <#${channelId}>: ${notes.join('; ')}.`;
  }

  return { settings, save, build, publish };
}

module.exports = { createHierarchy, normalize, chunkLines, STAFF_NAMES };
