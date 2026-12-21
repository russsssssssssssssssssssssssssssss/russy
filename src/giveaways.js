const crypto = require('node:crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, Events, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const { parseDuration } = require('./punishments');

const EPHEMERAL = MessageFlags.Ephemeral;
const COLOR = 13938487;
const ENDED_COLOR = 0x7F8C8D;
const SEQ_KEY = 'gw_seq';
const INDEX_KEY = 'gw_index';
const KEEP_ENDED = 40;
const COMMANDS = new Set(['giveaway-create', 'giveaway-panel', 'giveaway-end', 'giveaway-reroll', 'giveaway-cancel', 'giveaway-list']);
const keyOf = (id) => `gw:${id}`;
const clip = (value, size) => (String(value ?? '').length > size ? `${String(value).slice(0, size - 1)}…` : String(value ?? ''));
const stamp = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;
const DENIED = 'Só quem tem os cargos autorizados pode fazer isso. / Authorized roles only.';

function clean(input) {
  const prize = String(input.prize || '').trim();
  if (!prize || prize.length > 200) throw new Error('O prêmio precisa ter de 1 a 200 caracteres.');
  const winners = Math.floor(Number(input.winners ?? 1));
  if (!(winners >= 1 && winners <= 20)) throw new Error('Ganhadores: de 1 a 20.');
  const parsed = input.durationMs ? { ms: Number(input.durationMs) } : parseDuration(input.duration);
  if (parsed.error) throw new Error(parsed.error);
  if (!parsed.ms) throw new Error('Informe a duração, por exemplo 1h30m, 2d ou 1w.');
  const requiredRoleId = String(input.requiredRoleId || '').trim();
  if (requiredRoleId && !/^\d{5,25}$/.test(requiredRoleId)) throw new Error('ID de cargo exigido inválido.');
  const image = String(input.image || '').trim();
  if (image && !/^https:\/\/[^\s]+$/.test(image)) throw new Error('A imagem precisa ser um link https.');
  const description = String(input.description || '').trim();
  if (description.length > 1000) throw new Error('A descrição passou de 1000 caracteres.');
  return { prize, winners, ms: parsed.ms, requiredRoleId, image, description };
}

function createGiveaways({ client, config, store, access, log, now = Date.now, random = (max) => crypto.randomInt(max) }) {
  const timers = new Map();
  let ticker = null;

  const load = (id) => {
    try {
      return JSON.parse(store.getMeta(keyOf(id)) || 'null');
    } catch {
      return null;
    }
  };
  const save = (gw) => store.setMeta(keyOf(gw.id), JSON.stringify(gw));
  const ids = () => {
    try {
      const value = JSON.parse(store.getMeta(INDEX_KEY) || '[]');
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  };
  const list = () => ids().map(load).filter(Boolean);
  const active = () => list().filter((gw) => gw.status === 'active');

  function remember(id) {
    const all = [...ids(), id];
    const done = all.filter((item) => load(item)?.status !== 'active');
    const drop = done.slice(0, Math.max(0, done.length - KEEP_ENDED));
    for (const item of drop) store.setMeta(keyOf(item), null);
    store.setMeta(INDEX_KEY, JSON.stringify(all.filter((item) => !drop.includes(item))));
  }

  function embedOf(gw) {
    const live = gw.status === 'active';
    const title = gw.status === 'cancelled' ? 'GIVEAWAY CANCELLED • SORTEIO CANCELADO' : live ? 'GIVEAWAY • SORTEIO' : 'GIVEAWAY ENDED • SORTEIO ENCERRADO';
    const embed = new EmbedBuilder().setColor(live ? COLOR : ENDED_COLOR).setTitle(title)
      .setDescription([`**${gw.prize}**`, gw.description ? `\n${gw.description}` : ''].join(''));
    embed.addFields(
      { name: 'Winners • Ganhadores', value: String(gw.winners), inline: true },
      { name: live ? 'Ends • Termina' : 'Ended • Encerrou', value: live ? `${stamp(gw.endsAt, 'R')}\n${stamp(gw.endsAt, 'f')}` : stamp(gw.endedAt || gw.endsAt, 'f'), inline: true },
      { name: 'Hosted by • Organizado por', value: gw.hostId ? `<@${gw.hostId}>` : 'RUSS', inline: true },
      { name: 'Requirement • Requisito', value: gw.requiredRoleId ? `<@&${gw.requiredRoleId}>` : 'None • Nenhum', inline: true },
      { name: 'Entries • Participantes', value: String(gw.entries.length), inline: true },
    );
    if (gw.status === 'ended') embed.addFields({ name: 'Winners • Vencedores', value: gw.winnerIds.length ? gw.winnerIds.map((id) => `<@${id}>`).join(' ') : 'No valid entries • Sem participantes válidos' });
    if (gw.image) embed.setImage(gw.image);
    return embed;
  }

  function rowOf(gw) {
    const live = gw.status === 'active';
    return new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`gw:join:${gw.id}`).setStyle(ButtonStyle.Primary)
      .setLabel(live ? 'Enter • Participar' : 'Closed • Encerrado').setDisabled(!live));
  }

  async function refresh(gw) {
    const channel = await client.channels.fetch(gw.channelId).catch(() => null);
    const message = await channel?.messages?.fetch(gw.messageId).catch(() => null);
    await message?.edit({ embeds: [embedOf(gw)], components: [rowOf(gw)], allowedMentions: { parse: [] } });
  }

  function scheduleRefresh(id) {
    if (timers.has(id)) return;
    const timer = setTimeout(() => {
      timers.delete(id);
      const gw = load(id);
      if (gw) refresh(gw).catch((error) => log.warn('Sorteio: não consegui atualizar a mensagem:', error));
    }, 3000);
    timer.unref?.();
    timers.set(id, timer);
  }

  async function create(input) {
    const data = clean(input);
    const channel = await client.channels.fetch(String(input.channelId || '')).catch(() => null);
    if (!channel?.send || channel.guildId !== config.guildId) throw new Error('Canal não encontrado neste servidor.');
    const id = Number(store.getMeta(SEQ_KEY) || 0) + 1;
    const gw = {
      id, channelId: channel.id, messageId: '', prize: data.prize, description: data.description, image: data.image, winners: data.winners,
      endsAt: now() + data.ms, hostId: String(input.hostId || ''), requiredRoleId: data.requiredRoleId, entries: [], status: 'active', winnerIds: [], createdAt: now(),
    };
    const message = await channel.send({ embeds: [embedOf(gw)], components: [rowOf(gw)], allowedMentions: { parse: [] } });
    gw.messageId = message.id;
    store.setMeta(SEQ_KEY, id);
    save(gw);
    remember(id);
    return gw;
  }

  async function pick(gw, count, exclude = []) {
    const guild = client.guilds.cache.get(config.guildId) || await client.guilds.fetch(config.guildId).catch(() => null);
    const pool = gw.entries.filter((id) => !exclude.includes(id));
    for (let index = pool.length - 1; index > 0; index -= 1) {
      const swap = random(index + 1);
      [pool[index], pool[swap]] = [pool[swap], pool[index]];
    }
    const winners = [];
    for (const userId of pool) {
      if (winners.length >= count) break;
      const member = await guild?.members.fetch(userId).catch(() => null);
      if (!member) continue;
      if (gw.requiredRoleId && !member.roles.cache.has(gw.requiredRoleId)) continue;
      winners.push(userId);
    }
    return winners;
  }

  async function announce(gw, winners, again) {
    const channel = await client.channels.fetch(gw.channelId).catch(() => null);
    if (!channel?.send) return;
    const tags = winners.map((id) => `<@${id}>`).join(' ');
    const content = winners.length
      ? `${again ? 'New winner(s) • Novo(s) vencedor(es)' : 'Congratulations • Parabéns'} ${tags}! **${gw.prize}**`
      : `No valid entries for **${gw.prize}**. • Sem participantes válidos para **${gw.prize}**.`;
    await channel.send({ content, allowedMentions: { users: winners }, reply: { messageReference: gw.messageId, failIfNotExists: false } })
      .catch((error) => log.warn('Sorteio: anúncio não enviado:', error));
  }

  async function end(id, { cancel = false } = {}) {
    const gw = load(id);
    if (!gw) throw new Error('Sorteio não encontrado.');
    if (gw.status !== 'active') throw new Error('Este sorteio já foi encerrado.');
    if (cancel) {
      gw.status = 'cancelled';
      gw.endedAt = now();
      save(gw);
      await refresh(gw).catch((error) => log.warn('Sorteio: mensagem não atualizada:', error));
      return gw;
    }
    gw.winnerIds = await pick(gw, gw.winners);
    gw.status = 'ended';
    gw.endedAt = now();
    save(gw);
    await refresh(gw).catch((error) => log.warn('Sorteio: mensagem não atualizada:', error));
    await announce(gw, gw.winnerIds, false);
    return gw;
  }

  async function reroll(id, count = 1) {
    const gw = load(id);
    if (!gw) throw new Error('Sorteio não encontrado.');
    if (gw.status !== 'ended') throw new Error('Só dá para sortear de novo um sorteio encerrado.');
    const winners = await pick(gw, Math.min(20, Math.max(1, Math.floor(count))), gw.winnerIds);
    gw.winnerIds = [...gw.winnerIds, ...winners];
    save(gw);
    await refresh(gw).catch(() => null);
    await announce(gw, winners, true);
    return winners;
  }

  async function sweep() {
    for (const gw of active()) {
      if (gw.endsAt > now()) continue;
      await end(gw.id).catch((error) => log.warn(`Sorteio ${gw.id}: não consegui encerrar:`, error));
    }
  }

  async function onJoin(interaction) {
    const gw = load(Number(String(interaction.customId).split(':')[2]));
    if (!gw || gw.status !== 'active' || gw.endsAt <= now()) {
      return interaction.reply({ content: 'Este sorteio já terminou. / This giveaway has ended.', flags: EPHEMERAL });
    }
    if (gw.requiredRoleId && !interaction.member?.roles?.cache?.has(gw.requiredRoleId)) {
      return interaction.reply({ content: `Você precisa do cargo <@&${gw.requiredRoleId}> para participar. / You need the role <@&${gw.requiredRoleId}> to enter.`, flags: EPHEMERAL, allowedMentions: { parse: [] } });
    }
    const at = gw.entries.indexOf(interaction.user.id);
    if (at >= 0) gw.entries.splice(at, 1);
    else gw.entries.push(interaction.user.id);
    save(gw);
    scheduleRefresh(gw.id);
    return interaction.reply({ content: at >= 0 ? 'Participação removida. / Entry removed.' : 'Você está participando! Boa sorte. / You are in! Good luck.', flags: EPHEMERAL });
  }

  function modalFor(target) {
    const field = (id, label, style, extra = {}) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(extra.required ?? true)
      .setPlaceholder(extra.placeholder || '').setMaxLength(extra.max || 200).setValue(extra.value || ''));
    return new ModalBuilder().setCustomId(`gw:modal:${target}`).setTitle('Create giveaway • Criar sorteio').addComponents(
      field('prize', 'Prize • Prêmio', TextInputStyle.Short, { max: 200 }),
      field('duration', 'Duration • Duração', TextInputStyle.Short, { placeholder: '30m, 2h, 1d, 1w', max: 20 }),
      field('winners', 'Winners • Ganhadores (1-20)', TextInputStyle.Short, { value: '1', max: 2 }),
      field('description', 'Description • Descrição', TextInputStyle.Paragraph, { required: false, max: 1000 }),
      field('image', 'Image link (https) • Imagem', TextInputStyle.Short, { required: false, max: 300 }),
    );
  }

  async function onButton(interaction) {
    const id = String(interaction.customId);
    if (id.startsWith('gw:join:')) return onJoin(interaction);
    if (!access.canManage(interaction.member)) return interaction.reply({ content: DENIED, flags: EPHEMERAL });
    if (id.startsWith('gw:new:')) return interaction.showModal(modalFor(id.split(':')[2] || interaction.channelId));
    if (id === 'gw:list') return interaction.reply({ content: listText(), flags: EPHEMERAL, allowedMentions: { parse: [] } });
    return null;
  }

  async function onModal(interaction) {
    if (!access.canManage(interaction.member)) return interaction.reply({ content: DENIED, flags: EPHEMERAL });
    const get = (name) => interaction.fields.getTextInputValue(name);
    await interaction.deferReply({ flags: EPHEMERAL });
    try {
      const gw = await create({ channelId: String(interaction.customId).split(':')[2] || interaction.channelId, prize: get('prize'), duration: get('duration'), winners: get('winners'), description: get('description'), image: get('image'), hostId: interaction.user.id });
      return interaction.editReply({ content: `Sorteio #${gw.id} criado em <#${gw.channelId}>.`, allowedMentions: { parse: [] } });
    } catch (error) {
      return interaction.editReply(`Não deu certo: ${clip(error.message, 200)}`);
    }
  }

  function listText() {
    const rows = active().map((gw) => `#${gw.id} · ${clip(gw.prize, 60)} · <#${gw.channelId}> · termina ${stamp(gw.endsAt, 'R')} · ${gw.entries.length} participante(s)`);
    return rows.length ? clip(rows.join('\n'), 1900) : 'Nenhum sorteio ativo.';
  }

  function panelPayload(target) {
    const embed = new EmbedBuilder().setColor(COLOR).setTitle('GIVEAWAYS • SORTEIOS')
      .setDescription(['🇧🇷 Painel da equipe para criar sorteios. Clique em **Criar sorteio**, preencha o formulário e o sorteio é publicado automaticamente.', '',
        '🇺🇸 Staff panel to create giveaways. Click **Create giveaway**, fill in the form and the giveaway is posted automatically.', '',
        `Canal do sorteio • Giveaway channel: <#${target}>`].join('\n'))
      .setFooter({ text: 'Somente cargos autorizados • Authorized roles only' });
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`gw:new:${target}`).setStyle(ButtonStyle.Success).setLabel('Create giveaway • Criar sorteio'),
      new ButtonBuilder().setCustomId('gw:list').setStyle(ButtonStyle.Secondary).setLabel('Active giveaways • Ativos'),
    );
    return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
  }

  async function onCommand(interaction) {
    const name = interaction.commandName;
    if (!COMMANDS.has(name)) return false;
    if (!access.canManage(interaction.member)) {
      await interaction.reply({ content: DENIED, flags: EPHEMERAL });
      return true;
    }
    await interaction.deferReply({ flags: EPHEMERAL });
    try {
      const options = interaction.options;
      if (name === 'giveaway-create') {
        const gw = await create({
          channelId: options.getChannel('channel')?.id || interaction.channelId, prize: options.getString('prize', true), duration: options.getString('duration', true),
          winners: options.getInteger('winners') ?? 1, requiredRoleId: options.getRole('role')?.id || '', description: String(options.getString('description') || '').replace(/\\n/g, '\n'),
          image: options.getString('image') || '', hostId: interaction.user.id,
        });
        await interaction.editReply({ content: `Sorteio #${gw.id} criado em <#${gw.channelId}>, termina ${stamp(gw.endsAt, 'R')}.`, allowedMentions: { parse: [] } });
      } else if (name === 'giveaway-panel') {
        const target = options.getChannel('channel')?.id || interaction.channelId;
        await interaction.channel.send(panelPayload(target));
        await interaction.editReply({ content: `Painel publicado. Os sorteios criados nele vão para <#${target}>.`, allowedMentions: { parse: [] } });
      } else if (name === 'giveaway-end') {
        const gw = await end(options.getInteger('id', true));
        await interaction.editReply(`Sorteio #${gw.id} encerrado: ${gw.winnerIds.length} vencedor(es).`);
      } else if (name === 'giveaway-cancel') {
        const gw = await end(options.getInteger('id', true), { cancel: true });
        await interaction.editReply(`Sorteio #${gw.id} cancelado, sem vencedores.`);
      } else if (name === 'giveaway-reroll') {
        const winners = await reroll(options.getInteger('id', true), options.getInteger('count') ?? 1);
        await interaction.editReply(winners.length ? `${winners.length} novo(s) vencedor(es) sorteado(s).` : 'Não sobrou ninguém elegível para sortear.');
      } else {
        await interaction.editReply({ content: listText(), allowedMentions: { parse: [] } });
      }
    } catch (error) {
      await interaction.editReply(`Não deu certo: ${clip(error.message, 200)}`).catch(() => null);
    }
    return true;
  }

  function attach() {
    client.on(Events.InteractionCreate, (interaction) => {
      if (interaction.guildId !== config.guildId) return;
      const run = (task) => task.catch((error) => log.warn('Sorteios:', error));
      if (interaction.isChatInputCommand?.() && COMMANDS.has(interaction.commandName)) run(onCommand(interaction));
      else if (interaction.isButton?.() && /^gw:(join|new|list)/.test(String(interaction.customId))) run(onButton(interaction));
      else if (interaction.isModalSubmit?.() && String(interaction.customId).startsWith('gw:modal:')) run(onModal(interaction));
    });
  }

  function start() {
    sweep().catch((error) => log.warn('Sorteios:', error));
    ticker = setInterval(() => sweep().catch((error) => log.warn('Sorteios:', error)), 30_000);
    ticker.unref?.();
  }

  function stop() {
    clearInterval(ticker);
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  }

  return { attach, start, stop, create, end, reroll, sweep, list, active, onCommand, onButton, onModal, panelPayload, embedOf, load };
}

module.exports = { createGiveaways, COMMANDS };
