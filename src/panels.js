const { ActionRowBuilder, EmbedBuilder, Events, MessageFlags, StringSelectMenuBuilder } = require('discord.js');
const { DEFAULT_PANELS } = require('./panelDefaults');

const META_KEY = 'panels_v1';
const KEY_RE = /^[a-z0-9-]{2,32}$/;
const ROLE_RE = /^\d{5,25}$/;
const CHANNEL_RE = /^\d{0,25}$/;
const MODES = ['select', 'reaction', 'verify-adult', 'verify-minor'];
const EPHEMERAL = MessageFlags.Ephemeral;

const clip = (value, size) => String(value ?? '').slice(0, size);
const bare = (emoji) => String(emoji || '').replace(/\uFE0F/g, '');

function normalize(input) {
  const key = String(input.key || '').trim().toLowerCase();
  if (!KEY_RE.test(key)) throw new Error('A chave do painel deve ter 2 a 32 caracteres: letras minúsculas, números e hífen.');
  const mode = MODES.includes(input.mode) ? input.mode : 'select';
  const entries = (Array.isArray(input.entries) ? input.entries : [])
    .map((entry) => ({ emoji: clip(entry.emoji, 64).trim(), label: clip(entry.label, 100).trim(), roleId: String(entry.roleId || '').trim() }))
    .filter((entry) => entry.emoji || entry.roleId);
  for (const entry of entries) {
    if (!ROLE_RE.test(entry.roleId)) throw new Error(`ID de cargo inválido: ${clip(entry.roleId, 30) || '(vazio)'}.`);
    if (!entry.emoji) throw new Error('Toda linha precisa de um emoji.');
  }
  if (mode === 'select' && entries.length > 25) throw new Error('Menu de seleção aceita até 25 opções.');
  if ((mode === 'reaction') && entries.length > 20) throw new Error('Painel por reação aceita até 20 emojis.');
  const channelId = String(input.channelId || '').trim();
  const requireRoleId = String(input.requireRoleId || '').trim();
  if (!CHANNEL_RE.test(channelId) || (requireRoleId && !ROLE_RE.test(requireRoleId))) throw new Error('ID de canal ou de cargo inválido.');
  const color = Number.isFinite(Number(input.color)) ? Math.min(0xFFFFFF, Math.max(0, Math.floor(Number(input.color)))) : 13938487;
  const image = clip(input.image, 500).trim();
  if (image && !/^https:\/\//.test(image)) throw new Error('A imagem precisa ser um link https.');
  return {
    key,
    mode,
    single: Boolean(input.single),
    channelId,
    requireRoleId,
    mentionNewMembers: Boolean(input.mentionNewMembers),
    title: clip(input.title, 256).trim(),
    description: clip(input.description, 4000).trim(),
    color,
    footer: clip(input.footer, 2048).trim(),
    image,
    placeholder: clip(input.placeholder, 150).trim(),
    entries,
    messageId: String(input.messageId || ''),
    messageChannelId: String(input.messageChannelId || ''),
  };
}

function parseEntryLines(text) {
  return String(text || '').split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const [emoji = '', label = '', roleId = ''] = line.split('|').map((part) => part.trim());
    return { emoji, label, roleId };
  });
}

function entriesToLines(entries) {
  return entries.map((entry) => `${entry.emoji}|${entry.label}|${entry.roleId}`).join('\n');
}

function parseRolesOption(text, guild) {
  const entries = [];
  const pattern = /(<a?:\w+:\d+>|[^\s<>]+)\s*<@&(\d+)>/gu;
  let match = pattern.exec(String(text || ''));
  while (match) {
    entries.push({ emoji: match[1], label: guild?.roles?.cache?.get(match[2])?.name || match[2], roleId: match[2] });
    match = pattern.exec(String(text || ''));
  }
  return entries;
}

function createPanels({ client, config, store, isStaff, log }) {
  let panels = [];

  function load() {
    let saved = [];
    try {
      saved = JSON.parse(store.getMeta(META_KEY) || '[]');
    } catch {
      saved = [];
    }
    panels = [];
    for (const item of saved) {
      try {
        panels.push(normalize(item));
      } catch (error) {
        log.warn(`Painéis: painel salvo ignorado (${item?.key}):`, error);
      }
    }
    let added = false;
    const youth = panels.find((panel) => panel.key === 'verify-minor');
    const youthDefault = DEFAULT_PANELS.find((panel) => panel.key === 'verify-minor');
    if (youth && !youth.image && youthDefault?.image) {
      youth.image = youthDefault.image;
      added = true;
    }
    for (const panel of panels) {
      if (!['status', 'ages'].includes(panel.key) || panel.mode !== 'reaction') continue;
      panel.mode = 'select';
      panel.placeholder = panel.placeholder || 'Escolha uma opção · Choose one option';
      panel.description = panel.description.replace('reagindo com o emoji correspondente ao seu status de relacionamento.', 'escolhendo no menu abaixo o seu status de relacionamento.').replace('by reacting with the emoji corresponding to your relationship status.', 'by choosing your relationship status in the menu below.').replace('Selecione o emoji correspondente à sua faixa etária para personalizar', 'Escolha no menu abaixo a sua faixa etária para personalizar').replace('Select the emoji corresponding to your age range to personalize', 'Choose your age range in the menu below to personalize');
      added = true;
    }
    for (const base of DEFAULT_PANELS) {
      if (panels.some((panel) => panel.key === base.key)) continue;
      const seed = { ...base };
      if (seed.key === 'functions' && !seed.channelId) seed.channelId = config.panels.functionsChannelId;
      panels.push(normalize(seed));
      added = true;
    }
    if (added) save();
  }

  function save() {
    store.setMeta(META_KEY, JSON.stringify(panels));
  }

  const list = () => panels.map((panel) => ({ ...panel, entries: panel.entries.map((entry) => ({ ...entry })) }));
  const find = (key) => panels.find((panel) => panel.key === key) || null;
  const byMessage = (messageId) => panels.find((panel) => panel.messageId && panel.messageId === messageId) || null;
  const byMode = (mode) => panels.find((panel) => panel.mode === mode) || null;

  function upsert(input) {
    const previous = find(String(input.key || '').trim().toLowerCase());
    const next = normalize({ ...previous, ...input, messageId: previous?.messageId, messageChannelId: previous?.messageChannelId });
    if (previous) panels[panels.indexOf(previous)] = next;
    else panels.push(next);
    save();
    return next;
  }

  async function remove(key) {
    const panel = find(key);
    if (!panel) return 'Painel não encontrado.';
    if (panel.messageId && panel.messageChannelId) {
      const channel = await client.channels.fetch(panel.messageChannelId).catch(() => null);
      const message = await channel?.messages?.fetch(panel.messageId).catch(() => null);
      await message?.delete().catch(() => null);
    }
    panels = panels.filter((item) => item.key !== key);
    save();
    return `Painel "${key}" apagado.`;
  }

  function embedOf(panel) {
    const embed = new EmbedBuilder().setColor(panel.color).setDescription(panel.description || '\u200b');
    if (panel.title) embed.setTitle(panel.title);
    if (panel.footer) embed.setFooter({ text: panel.footer });
    if (panel.image) embed.setImage(panel.image);
    return embed;
  }

  function payload(panel, guild) {
    const body = { embeds: [embedOf(panel)], components: [], allowedMentions: { parse: [] } };
    if (panel.mode === 'select' && panel.entries.length) {
      const menu = new StringSelectMenuBuilder()
        .setCustomId(`pnl:sel:${panel.key}`)
        .setPlaceholder(panel.placeholder || 'Escolha · Choose')
        .setMinValues(0)
        .setMaxValues(panel.single ? 1 : panel.entries.length)
        .addOptions(panel.entries.map((entry, index) => {
          const option = { label: entry.label || guild?.roles?.cache?.get(entry.roleId)?.name || entry.roleId, value: String(index) };
          const custom = /^<a?:(\w+):(\d+)>$/.exec(entry.emoji);
          option.emoji = custom ? { name: custom[1], id: custom[2] } : { name: entry.emoji };
          return option;
        }));
      body.components = [new ActionRowBuilder().addComponents(menu)];
    }
    return body;
  }

  async function seedReactions(message, panel) {
    if (!['reaction', 'verify-adult', 'verify-minor'].includes(panel.mode)) return;
    for (const entry of panel.entries) {
      const emoji = /^<a?:(\w+):(\d+)>$/.exec(entry.emoji)?.slice(1).reverse().join(':') || entry.emoji;
      await message.react(emoji).catch((error) => log.warn(`Painéis: não consegui reagir com ${entry.emoji}:`, error));
    }
  }

  async function publish(key) {
    const panel = find(key);
    if (!panel) return `Painel "${key}" não encontrado.`;
    if (!panel.channelId) return `Painel "${key}" ainda não tem canal definido.`;
    const channel = await client.channels.fetch(panel.channelId).catch(() => null);
    if (!channel?.send || channel.guildId !== config.guildId) return `Painel "${key}": canal não encontrado neste servidor.`;
    const body = payload(panel, channel.guild);
    let message = null;
    if (panel.messageId && panel.messageChannelId === channel.id) message = await channel.messages.fetch(panel.messageId).catch(() => null);
    if (message) {
      await message.edit(body);
    } else {
      message = await channel.send(body);
      panel.messageId = message.id;
      panel.messageChannelId = channel.id;
      save();
    }
    await seedReactions(message, panel);
    return `Painel "${key}" publicado em <#${channel.id}>.`;
  }

  async function publishAll() {
    const results = [];
    for (const panel of panels) {
      if (!panel.channelId) {
        results.push(`Painel "${panel.key}" sem canal definido: pulado.`);
        continue;
      }
      try {
        results.push(await publish(panel.key));
      } catch (error) {
        log.warn(`Painéis: falha ao publicar ${panel.key}:`, error);
        results.push(`Painel "${panel.key}" falhou: ${clip(error.message, 120)}`);
      }
    }
    return results;
  }

  const mentionKey = (panelKey, userId) => `pnl_mention:${panelKey}:${userId}`;

  async function clearMention(panel, userId) {
    const stored = store.getMeta(mentionKey(panel.key, userId));
    if (!stored) return;
    store.setMeta(mentionKey(panel.key, userId), null);
    const channel = await client.channels.fetch(panel.channelId).catch(() => null);
    const message = await channel?.messages?.fetch(stored).catch(() => null);
    await message?.delete().catch(() => null);
  }

  async function onMemberAdd(member) {
    if (member.guild?.id !== config.guildId || member.user?.bot) return;
    for (const panel of panels.filter((item) => item.mentionNewMembers && item.channelId)) {
      const channel = await client.channels.fetch(panel.channelId).catch(() => null);
      if (!channel?.send) continue;
      const sent = await channel.send({ content: `<@${member.id}>`, allowedMentions: { users: [member.id] } }).catch((error) => {
        log.warn(`Painéis: menção de ${panel.key} não enviada:`, error);
        return null;
      });
      if (sent) store.setMeta(mentionKey(panel.key, member.id), sent.id);
    }
  }

  async function onMemberRemove(member) {
    if (member.guild?.id !== config.guildId) return;
    for (const panel of panels.filter((item) => item.mentionNewMembers)) await clearMention(panel, member.id);
  }

  function applyRoles(panel, member, chosenIds) {
    const scope = [...new Set(panel.entries.map((entry) => entry.roleId))];
    const wanted = new Set(chosenIds);
    const add = scope.filter((id) => wanted.has(id) && !member.roles.cache.has(id));
    const drop = scope.filter((id) => !wanted.has(id) && member.roles.cache.has(id));
    return { add, drop };
  }

  async function changeRoles(member, add, drop, reason) {
    if (add.length) await member.roles.add(add, reason);
    if (drop.length) await member.roles.remove(drop, reason);
  }

  async function onSelect(interaction) {
    const key = interaction.customId.split(':')[2];
    const panel = find(key);
    if (!panel) return interaction.reply({ content: 'Painel não encontrado. / Panel not found.', flags: EPHEMERAL });
    const member = interaction.member;
    if (panel.requireRoleId && !member.roles.cache.has(panel.requireRoleId)) {
      return interaction.reply({ content: 'Este painel é só para membros verificados. / This panel is for verified members only.', flags: EPHEMERAL });
    }
    const chosen = (interaction.values || []).map((value) => panel.entries[Number(value)]?.roleId).filter(Boolean);
    const { add, drop } = applyRoles(panel, member, chosen);
    try {
      await changeRoles(member, add, drop, `Painel ${panel.key}`);
    } catch (error) {
      log.warn(`Painéis: não consegui mudar cargos em ${panel.key} (Gerenciar Cargos e posição do cargo do bot):`, error);
      return interaction.reply({ content: 'Não consegui atualizar seus cargos agora. Avise a equipe. / Could not update your roles. Please tell the staff.', flags: EPHEMERAL });
    }
    clearMention(panel, interaction.user.id).catch(() => null);
    const now = chosen.length ? chosen.map((id) => `<@&${id}>`).join(' ') : 'nenhum · none';
    return interaction.reply({ content: `Pronto! Seus cargos neste painel: ${now}\nDone! Your roles in this panel: ${now}`, flags: EPHEMERAL, allowedMentions: { parse: [] } });
  }

  async function onReaction(reaction, user, adding) {
    if (user.bot) return;
    try {
      if (reaction.partial) await reaction.fetch();
      if (reaction.message.partial) await reaction.message.fetch();
    } catch {
      return;
    }
    const panel = byMessage(reaction.message.id);
    if (!panel || panel.mode !== 'reaction') return;
    const name = reaction.emoji.id ? `<${reaction.emoji.animated ? 'a' : ''}:${reaction.emoji.name}:${reaction.emoji.id}>` : bare(reaction.emoji.name);
    const entry = panel.entries.find((item) => bare(item.emoji) === name);
    if (!entry) {
      if (adding) await reaction.users.remove(user.id).catch(() => null);
      return;
    }
    const guild = reaction.message.guild;
    const member = await guild.members.fetch(user.id).catch(() => null);
    if (!member) return;
    try {
      if (!adding) {
        const others = panel.entries.filter((item) => item !== entry && item.roleId === entry.roleId);
        if (!others.length && member.roles.cache.has(entry.roleId)) await member.roles.remove(entry.roleId, `Painel ${panel.key}`);
        return;
      }
      if (panel.requireRoleId && !member.roles.cache.has(panel.requireRoleId)) {
        await reaction.users.remove(user.id).catch(() => null);
        return;
      }
      if (panel.single) {
        for (const other of reaction.message.reactions.cache.values()) {
          if (other.emoji.name !== reaction.emoji.name || other.emoji.id !== reaction.emoji.id) await other.users.remove(user.id).catch(() => null);
        }
        const drop = [...new Set(panel.entries.map((item) => item.roleId))].filter((id) => id !== entry.roleId && member.roles.cache.has(id));
        if (drop.length) await member.roles.remove(drop, `Painel ${panel.key}`);
      }
      if (!member.roles.cache.has(entry.roleId)) await member.roles.add(entry.roleId, `Painel ${panel.key}`);
      clearMention(panel, user.id).catch(() => null);
    } catch (error) {
      log.warn(`Painéis: reação em ${panel.key} falhou:`, error);
    }
  }

  async function onCommand(interaction) {
    const name = interaction.commandName;
    if (!String(name).startsWith('panel-')) return false;
    if (!(await isStaff(interaction.user.id))) {
      await interaction.reply({ content: 'Só a Staff pode usar este comando. / Staff only.', flags: EPHEMERAL });
      return true;
    }
    await interaction.deferReply({ flags: EPHEMERAL });
    try {
      if (name === 'panel-list') {
        const lines = panels.map((panel) => `\`${panel.key}\` · ${panel.mode}${panel.single ? ' (1 escolha)' : ''} · ${panel.channelId ? `<#${panel.channelId}>` : 'sem canal'} · ${panel.messageId ? 'publicado' : 'não publicado'}`);
        await interaction.editReply({ content: lines.join('\n') || 'Nenhum painel.', allowedMentions: { parse: [] } });
      } else if (name === 'panel-publish') {
        const key = interaction.options.getString('key');
        await interaction.editReply({ content: key === 'all' ? (await publishAll()).join('\n') : await publish(key), allowedMentions: { parse: [] } });
      } else if (name === 'panel-delete') {
        await interaction.editReply(await remove(interaction.options.getString('key', true)));
      } else if (name === 'panel-create') {
        const channel = interaction.options.getChannel('channel', true);
        const mode = interaction.options.getString('mode') || 'select';
        const entries = parseRolesOption(interaction.options.getString('roles'), interaction.guild);
        const colorText = (interaction.options.getString('color') || '').replace('#', '');
        const saved = upsert({
          key: interaction.options.getString('key', true),
          channelId: channel.id,
          mode,
          single: interaction.options.getBoolean('single') || false,
          title: interaction.options.getString('title', true),
          description: String(interaction.options.getString('description', true)).replace(/\\n/g, '\n'),
          footer: interaction.options.getString('footer') || '',
          image: interaction.options.getString('image') || '',
          color: /^[0-9a-f]{6}$/i.test(colorText) ? parseInt(colorText, 16) : 13938487,
          entries,
        });
        const text = await publish(saved.key);
        await interaction.editReply({ content: `${text}${entries.length ? '' : '\nNenhum cargo reconhecido em "roles": use o formato `🎷 @Cargo 🎸 @Outro`.'}`, allowedMentions: { parse: [] } });
      }
    } catch (error) {
      log.warn('Painéis: comando falhou:', error);
      await interaction.editReply(`Falhou: ${clip(error.message, 200)}`).catch(() => null);
    }
    return true;
  }

  function attach() {
    client.on(Events.GuildMemberAdd, (member) => onMemberAdd(member).catch((error) => log.warn('Painéis (entrada):', error)));
    client.on(Events.GuildMemberRemove, (member) => onMemberRemove(member).catch((error) => log.warn('Painéis (saída):', error)));
    client.on(Events.MessageReactionAdd, (reaction, user) => onReaction(reaction, user, true));
    client.on(Events.MessageReactionRemove, (reaction, user) => onReaction(reaction, user, false));
    client.on(Events.InteractionCreate, (interaction) => {
      if (interaction.isStringSelectMenu?.() && String(interaction.customId).startsWith('pnl:sel:')) {
        onSelect(interaction).catch((error) => log.warn('Painéis (menu):', error));
      } else if (interaction.isChatInputCommand?.()) {
        onCommand(interaction).catch((error) => log.warn('Painéis (comando):', error));
      }
    });
  }

  async function start() {
    const results = await publishAll();
    for (const line of results.filter((text) => !/publicado em/.test(text))) log.warn(line);
  }

  load();
  return { attach, start, list, find, byMode, byMessage, upsert, remove, publish, publishAll, onSelect, onReaction, onCommand, onMemberAdd, onMemberRemove, payload, clearMention };
}

module.exports = { createPanels, normalize, parseEntryLines, entriesToLines, parseRolesOption, MODES };
