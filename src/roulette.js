const { ChannelType, Events, PermissionFlagsBits } = require('discord.js');

const plain = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function createRoulette({ client, config, log, random = Math.random, now = Date.now }) {
  const lastDestination = new Map();
  const moving = new Set();
  const required = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect];

  function blockedByName(channel) {
    const words = (config.excludedNameWords || []).map(plain);
    if (!words.length) return false;
    const names = [plain(channel.name), plain(channel.parent?.name)];
    return words.some((word) => names.some((name) => name.includes(word)));
  }

  function eligibleChannels(guild, member, me) {
    const excluded = new Set([config.randomCallId, guild.afkChannelId, ...config.excludedChannelIds].filter(Boolean));
    return [...guild.channels.cache.values()].filter((channel) => channel.type === ChannelType.GuildVoice
      && !excluded.has(channel.id)
      && !config.excludedCategoryIds.includes(channel.parentId)
      && !blockedByName(channel)
      && (channel.userLimit === 0 || channel.members.size < channel.userLimit)
      && channel.permissionsFor(member)?.has(required)
      && channel.permissionsFor(me)?.has([...required, PermissionFlagsBits.MoveMembers]));
  }

  async function onVoice(oldState, newState) {
    if (newState.channelId !== config.randomCallId || oldState.channelId === config.randomCallId) return;
    const { member } = newState;
    if (!member || member.user.bot || moving.has(member.id)) return;
    if (!member.roles.cache.has(config.verifiedRoleId)) return;
    const me = newState.guild.members.me || await newState.guild.members.fetchMe();
    const options = eligibleChannels(newState.guild, member, me);
    if (!options.length) {
      log.info('Jazz Roulette: sem chamadas elegíveis.');
      return;
    }
    const fresh = options.filter((channel) => channel.id !== lastDestination.get(member.id));
    const pool = [...(fresh.length ? fresh : options)];
    moving.add(member.id);
    try {
      for (let attempt = 0; attempt < 3 && pool.length; attempt += 1) {
        const selected = pool.splice(Math.floor(random() * pool.length), 1)[0];
        try {
          await newState.setChannel(selected, 'RUSS Jazz Roulette');
          lastDestination.set(member.id, selected.id);
          return;
        } catch (error) {
          log.warn(`Jazz Roulette: não consegui mover para ${selected.id}:`, error);
        }
      }
    } finally {
      moving.delete(member.id);
    }
  }

  async function sweep(guild) {
    const lobby = guild?.channels.cache.get(config.randomCallId);
    if (!lobby?.members) return 0;
    let moved = 0;
    for (const member of lobby.members.values()) {
      await onVoice({ channelId: null }, member.voice).catch((error) => log.error('Jazz Roulette:', error));
      moved += 1;
    }
    return moved;
  }

  return { onVoice, sweep, eligibleChannels, attach: () => client.on(Events.VoiceStateUpdate, (a, b) => onVoice(a, b).catch((error) => log.error('Jazz Roulette:', error))) };
}

module.exports = { createRoulette };
