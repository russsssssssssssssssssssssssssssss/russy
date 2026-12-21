const { ENV } = require('./helpers');

function makeMember(id, roles = []) {
  const set = new Set(roles);
  const member = {
    id, user: { id, bot: false }, log: [],
    roles: {
      cache: { has: (role) => set.has(role) },
      add: async (role) => { set.add(role); member.log.push(['add', role]); },
      remove: async (role) => { set.delete(role); member.log.push(['remove', role]); },
    },
  };
  return member;
}

function makeChannel(id) {
  const channel = { id, sent: [], isTextBased: () => true, messages: new Map() };
  let counter = 0;
  channel.send = async (payload) => {
    counter += 1;
    const message = { id: `${id}-m${counter}`, payload, edit: async (next) => { message.payload = next; }, delete: async () => { channel.messages.delete(message.id); } };
    channel.sent.push(message);
    channel.messages.set(message.id, message);
    return message;
  };
  channel.messages.fetch = async (messageId) => {
    const found = channel.sent.find((message) => message.id === messageId && channel.messages.has(message.id));
    if (!found) throw new Error('mensagem inexistente');
    return found;
  };
  return channel;
}

function makeClient(members) {
  const channels = new Map();
  const dms = [];
  const client = {
    channels: { fetch: async (id) => { if (!channels.has(id)) channels.set(id, makeChannel(id)); return channels.get(id); } },
    users: { fetch: async (id) => ({ send: async (payload) => { dms.push({ id, payload }); } }) },
    guilds: { cache: new Map([[ENV.GUILD_ID, { members: { fetch: async (id) => { const found = members.get(id); if (!found) throw new Error('membro ausente'); return found; } } }]]) },
  };
  return { client, channels, dms };
}

function makeInteraction({ userId, guildId = ENV.GUILD_ID, extra = {} }) {
  const interaction = {
    user: { id: userId }, guildId, replies: [], edits: [], modals: [],
    reply: async (payload) => { interaction.replies.push(payload); },
    deferReply: async () => {},
    editReply: async (payload) => { interaction.edits.push(payload); },
    showModal: async (modal) => { interaction.modals.push(modal); },
    ...extra,
  };
  return interaction;
}

module.exports = { makeChannel, makeClient, makeInteraction, makeMember };
