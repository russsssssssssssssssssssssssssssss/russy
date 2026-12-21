const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, Events, MessageFlags, ModalBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');

const EPHEMERAL = MessageFlags.Ephemeral;
const GOLD = 0xD4AF37;
const GREY = 0x5D6D7E;
const SWEEP_MS = 60_000;
const COMMANDS = new Set(['event-create', 'event-edit', 'event-cancel', 'event-calendar']);
const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const ANSI = { reset: '\u001b[0m', head: '\u001b[1;37m', today: '\u001b[1;33m', busy: '\u001b[1;32m' };
const pad = (value) => String(value).padStart(2, '0');
const monthKey = (year, month) => `${year}-${pad(month + 1)}`;
const parseMonthKey = (key) => {
  const match = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) return null;
  return { year: Number(match[1]), month: Number(match[2]) - 1 };
};
const shiftMonth = ({ year, month }, delta) => {
  const total = year * 12 + month + delta;
  return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 };
};
const STATUS = { go: 'going', maybe: 'maybe', no: 'no' };
const clip = (value, size) => (String(value).length > size ? `${String(value).slice(0, size - 1)}…` : String(value));
const stamp = (ms, style = 'F') => `<t:${Math.floor(ms / 1000)}:${style}>`;

function parseWhen(input, { now, offsetMinutes }) {
  const match = /^\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s+(\d{1,2})[:h](\d{2})\s*$/.exec(String(input || ''));
  if (!match) return null;
  const local = new Date(now + offsetMinutes * 60_000);
  let year = match[3] ? Number(match[3]) : local.getUTCFullYear();
  if (year < 100) year += 2000;
  const [day, month, hour, minute] = [Number(match[1]), Number(match[2]), Number(match[4]), Number(match[5])];
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  let ms = Date.UTC(year, month - 1, day, hour, minute) - offsetMinutes * 60_000;
  if (!match[3] && ms < now) ms = Date.UTC(year + 1, month - 1, day, hour, minute) - offsetMinutes * 60_000;
  const check = new Date(ms + offsetMinutes * 60_000);
  if (check.getUTCDate() !== day || check.getUTCMonth() !== month - 1) return null;
  return ms;
}

function createEvents({ client, config, store, isStaff, log, now = Date.now }) {
  const settings = config.events;
  let timer = null;

  const guildOf = async () => client.guilds.cache.get(config.guildId) || client.guilds.fetch(config.guildId);
  const channelOf = async () => (settings.channelId ? client.channels.fetch(settings.channelId).catch(() => null) : null);
  const jump = (event) => (event.message_id ? `https://discord.com/channels/${config.guildId}/${settings.channelId}/${event.message_id}` : null);

  function cardPayload(event) {
    const counts = store.eventCounts(event.id);
    const open = event.state === 'scheduled' && event.ends_at >= now();
    const embed = new EmbedBuilder().setColor(open ? GOLD : GREY).setTitle(clip(`${event.state === 'cancelled' ? 'Cancelado / Cancelled: ' : !open ? 'Encerrado / Ended: ' : ''}${event.title}`, 250));
    if (event.description) embed.setDescription(clip(event.description, 3000));
    embed.addFields(
      { name: 'Quando / When', value: `${stamp(event.starts_at)}\n${stamp(event.starts_at, 'R')}`, inline: true },
      { name: 'Onde / Where', value: event.voice_channel_id ? `<#${event.voice_channel_id}>` : 'A definir / To be announced', inline: true },
      { name: 'Presença / RSVP', value: `Vou / Going: **${counts.going}**\nTalvez / Maybe: **${counts.maybe}**\nNão vou / Not going: **${counts.no}**`, inline: true },
    );
    if (event.image_url) embed.setImage(event.image_url);
    embed.setFooter({ text: `RUSS Eventos • #${event.id}` });
    const components = open ? [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`ev:go:${event.id}`).setStyle(ButtonStyle.Success).setLabel('Vou / Going'),
      new ButtonBuilder().setCustomId(`ev:maybe:${event.id}`).setStyle(ButtonStyle.Secondary).setLabel('Talvez / Maybe'),
      new ButtonBuilder().setCustomId(`ev:no:${event.id}`).setStyle(ButtonStyle.Secondary).setLabel('Não vou / Not going'),
      new ButtonBuilder().setCustomId(`ev:remind:${event.id}`).setStyle(ButtonStyle.Primary).setLabel('Lembrete na DM / DM reminder'),
      new ButtonBuilder().setCustomId(`ev:who:${event.id}`).setStyle(ButtonStyle.Secondary).setLabel('Quem vai / Who is going'),
    )] : [];
    return { embeds: [embed], components, allowedMentions: { parse: [] } };
  }

  const localParts = (ms) => {
    const date = new Date(ms + settings.utcOffsetMinutes * 60_000);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate() };
  };
  const monthRange = ({ year, month }) => [Date.UTC(year, month, 1) - settings.utcOffsetMinutes * 60_000, Date.UTC(year, month + 1, 1) - settings.utcOffsetMinutes * 60_000];

  function gridFor(view, events) {
    const today = localParts(now());
    const busy = new Set(events.filter((event) => event.state === 'scheduled').map((event) => localParts(event.starts_at).day));
    const first = (new Date(Date.UTC(view.year, view.month, 1)).getUTCDay() + 6) % 7;
    const total = new Date(Date.UTC(view.year, view.month + 1, 0)).getUTCDate();
    const isToday = (day) => today.year === view.year && today.month === view.month && today.day === day;
    const lines = [`${ANSI.head} Seg  Ter  Qua  Qui  Sex  Sáb  Dom${ANSI.reset}`];
    let row = '    '.repeat(0) + ' '.repeat(first * 5);
    for (let day = 1; day <= total; day += 1) {
      const mark = isToday(day) && busy.has(day) ? ['<', '>'] : isToday(day) ? ['(', ')'] : busy.has(day) ? ['[', ']'] : [' ', ' '];
      const cell = `${mark[0]}${pad(day)}${mark[1]}`;
      const tone = isToday(day) ? ANSI.today : busy.has(day) ? ANSI.busy : '';
      row += `${tone}${cell}${tone ? ANSI.reset : ''} `;
      if ((first + day) % 7 === 0 || day === total) {
        lines.push(row.trimEnd());
        row = '';
      }
    }
    return lines.join('\n');
  }

  function calendarPayload(view = localParts(now())) {
    const [from, to] = monthRange(view);
    const monthEvents = store.eventsBetween(from, to);
    const upcoming = monthEvents.filter((event) => event.state === 'scheduled' && event.ends_at >= now());
    const lines = upcoming.slice(0, 10).map((event) => {
      const counts = store.eventCounts(event.id);
      const link = jump(event);
      return `**${pad(localParts(event.starts_at).day)}** • ${link ? `[${clip(event.title, 70)}](${link})` : clip(event.title, 70)} • ${stamp(event.starts_at, 't')} • ${counts.going} vão / going`;
    });
    const description = [
      `\`\`\`ansi\n${gridFor(view, monthEvents)}\n\`\`\``,
      '-# `[ ]` dia com evento · `( )` hoje · `< >` hoje com evento / event day · today · today with event',
      '',
      lines.length ? lines.join('\n') : '**Nenhum evento neste mês. Fique de olho!**\n**No events this month. Stay tuned!**',
      upcoming.length > 10 ? `\n+${upcoming.length - 10} mais / more` : '',
    ].join('\n');
    const embed = new EmbedBuilder().setColor(GOLD).setTitle(`Agenda · ${MONTHS[view.month]} ${view.year}`)
      .setDescription(clip(description, 4000))
      .setFooter({ text: 'RUSS Eventos • Horário de Brasília / Brasília time' });
    const prev = shiftMonth(view, -1);
    const next = shiftMonth(view, 1);
    const key = monthKey(view.year, view.month);
    const rows = [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`ev:cal:${monthKey(prev.year, prev.month)}`).setStyle(ButtonStyle.Secondary).setLabel(`◀ ${MONTHS[prev.month]}`),
      new ButtonBuilder().setCustomId(`ev:cal:${monthKey(next.year, next.month)}`).setStyle(ButtonStyle.Secondary).setLabel(`${MONTHS[next.month]} ▶`),
      new ButtonBuilder().setCustomId('ev:mine').setStyle(ButtonStyle.Secondary).setLabel('Meus eventos / My events'),
      new ButtonBuilder().setCustomId('ev:remindall').setStyle(ButtonStyle.Primary).setLabel('Lembrar de todos / Remind me of all'),
      new ButtonBuilder().setCustomId(`ev:create:${key}`).setStyle(ButtonStyle.Success).setLabel('Criar evento (Staff)'),
    )];
    const days = [...new Set(upcoming.map((event) => localParts(event.starts_at).day))].slice(0, 25);
    if (days.length) {
      rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('ev:day').setPlaceholder('Ver eventos de um dia / See events of a day')
        .addOptions(days.map((day) => {
          const count = upcoming.filter((event) => localParts(event.starts_at).day === day).length;
          return { label: `Dia ${pad(day)} · ${count} evento${count > 1 ? 's' : ''} / event${count > 1 ? 's' : ''}`, value: `${key}-${pad(day)}` };
        }))));
    }
    return { embeds: [embed], components: rows, allowedMentions: { parse: [] } };
  }

  const agendaPayload = () => calendarPayload();

  function pickDayPayload(view) {
    const today = localParts(now());
    const total = new Date(Date.UTC(view.year, view.month + 1, 0)).getUTCDate();
    const key = monthKey(view.year, view.month);
    const days = [];
    for (let day = 1; day <= total; day += 1) {
      const past = view.year < today.year || (view.year === today.year && (view.month < today.month || (view.month === today.month && day < today.day)));
      if (!past) days.push(day);
    }
    const menu = (id, list, label) => new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(label)
      .addOptions(list.map((day) => ({ label: `Dia ${pad(day)} de ${MONTHS[view.month]}`, value: `${key}-${pad(day)}` }))));
    const rows = [];
    if (days.length) rows.push(menu('ev:pick:a', days.slice(0, 16), `Escolha o dia (${pad(days[0])}–${pad(days[Math.min(15, days.length - 1)])})`));
    if (days.length > 16) rows.push(menu('ev:pick:b', days.slice(16), `Escolha o dia (${pad(days[16])}–${pad(days.at(-1))})`));
    const prev = shiftMonth(view, -1);
    const next = shiftMonth(view, 1);
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`ev:pickmonth:${monthKey(prev.year, prev.month)}`).setStyle(ButtonStyle.Secondary).setLabel(`◀ ${MONTHS[prev.month]}`),
      new ButtonBuilder().setCustomId(`ev:pickmonth:${monthKey(next.year, next.month)}`).setStyle(ButtonStyle.Secondary).setLabel(`${MONTHS[next.month]} ▶`),
    ));
    return {
      content: `**Declarar evento em ${MONTHS[view.month]} ${view.year}**\nEscolha o dia. Em seguida abre um formulário para hora, título e descrição.${days.length ? '' : '\nNão há mais dias neste mês; use as setas.'}`,
      components: rows, flags: EPHEMERAL,
    };
  }

  function modalFor(isoDay) {
    const [year, month, day] = isoDay.split('-').map(Number);
    const field = (id, label, style, required, extra = {}) => new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required).setMaxLength(extra.max || 200).setPlaceholder(extra.placeholder || ''));
    return new ModalBuilder().setCustomId(`ev:new:${isoDay}`).setTitle(clip(`Evento em ${pad(day)}/${pad(month)}/${year}`, 45)).addComponents(
      field('hora', 'Horário (Brasília), ex.: 21:00', TextInputStyle.Short, true, { max: 5, placeholder: '21:00' }),
      field('titulo', 'Título do evento', TextInputStyle.Short, true, { max: 100 }),
      field('descricao', 'Descrição (opcional)', TextInputStyle.Paragraph, false, { max: 1000 }),
      field('canal', 'Nome do canal de voz (opcional)', TextInputStyle.Short, false, { max: 100 }),
      field('imagem', 'Link https de uma imagem (opcional)', TextInputStyle.Short, false, { max: 300 }),
    );
  }

  async function refreshAgenda() {
    const channel = await channelOf();
    if (!channel?.send) return 'Canal da agenda não encontrado.';
    const payload = agendaPayload();
    const knownId = store.getMeta('events_agenda_message');
    const known = knownId && channel.messages?.fetch ? await channel.messages.fetch(knownId).catch(() => null) : null;
    if (known) {
      await known.edit(payload);
      return `Agenda atualizada em <#${channel.id}>.`;
    }
    const sent = await channel.send(payload);
    store.setMeta('events_agenda_message', sent.id);
    await sent.pin?.().catch((error) => log.warn('Agenda: não consegui fixar a mensagem:', error));
    return `Agenda publicada em <#${channel.id}>.`;
  }

  async function refreshCard(event) {
    const channel = await channelOf();
    if (!event.message_id || !channel?.messages?.fetch) return;
    const message = await channel.messages.fetch(event.message_id).catch(() => null);
    if (message) await message.edit(cardPayload(event)).catch((error) => log.warn('Agenda: card não atualizado:', error));
  }

  async function create(actorId, { title, when, description, voiceChannelId, imageUrl }) {
    if (!(await isStaff(actorId))) return 'Somente a Staff pode usar isso.';
    const startsAt = parseWhen(when, { now: now(), offsetMinutes: settings.utcOffsetMinutes });
    if (!startsAt) return 'Data inválida. Use DD/MM/AAAA HH:MM (horário de Brasília), por exemplo 25/12/2026 21:00.';
    if (startsAt <= now()) return 'Essa data já passou. Informe uma data futura.';
    if (imageUrl && !/^https:\/\/\S+$/i.test(imageUrl)) return 'A imagem precisa ser um link https.';
    const channel = await channelOf();
    if (!channel?.send) return 'Canal da agenda não encontrado.';
    const event = store.createEvent({ title: clip(title, 200), description: description ? clip(description, 3000) : null, startsAt, endsAt: startsAt + settings.durationMinutes * 60_000, voiceChannelId: voiceChannelId || null, imageUrl: imageUrl || null, createdBy: actorId });
    const sent = await channel.send(cardPayload(event));
    const saved = store.updateEvent(event.id, { messageId: sent.id });
    await refreshAgenda().catch((error) => log.warn('Agenda: não atualizou:', error));
    return `Evento #${saved.id} criado em <#${channel.id}>: ${stamp(saved.starts_at)} (${stamp(saved.starts_at, 'R')}).`;
  }

  async function edit(actorId, id, fields) {
    if (!(await isStaff(actorId))) return 'Somente a Staff pode usar isso.';
    const event = store.eventById(id);
    if (!event || event.state !== 'scheduled') return 'Evento não encontrado ou já encerrado.';
    const changes = {};
    if (fields.title) changes.title = clip(fields.title, 200);
    if (fields.description !== null && fields.description !== undefined) changes.description = clip(fields.description, 3000);
    if (fields.voiceChannelId) changes.voiceChannelId = fields.voiceChannelId;
    if (fields.imageUrl) {
      if (!/^https:\/\/\S+$/i.test(fields.imageUrl)) return 'A imagem precisa ser um link https.';
      changes.imageUrl = fields.imageUrl;
    }
    if (fields.when) {
      const startsAt = parseWhen(fields.when, { now: now(), offsetMinutes: settings.utcOffsetMinutes });
      if (!startsAt) return 'Data inválida. Use DD/MM/AAAA HH:MM (horário de Brasília).';
      if (startsAt <= now()) return 'Essa data já passou. Informe uma data futura.';
      changes.startsAt = startsAt;
      changes.endsAt = startsAt + settings.durationMinutes * 60_000;
      changes.reminded = 0;
    }
    if (!Object.keys(changes).length) return 'Nada para mudar. Informe pelo menos um campo.';
    const updated = store.updateEvent(id, changes);
    await refreshCard(updated);
    await refreshAgenda().catch((error) => log.warn('Agenda: não atualizou:', error));
    return `Evento #${id} atualizado.`;
  }

  async function cancel(actorId, id) {
    if (!(await isStaff(actorId))) return 'Somente a Staff pode usar isso.';
    const event = store.eventById(id);
    if (!event || event.state !== 'scheduled') return 'Evento não encontrado ou já encerrado.';
    const updated = store.updateEvent(id, { state: 'cancelled' });
    await refreshCard(updated);
    for (const userId of store.eventReminderTargets(id)) {
      const user = await client.users?.fetch?.(userId).catch(() => null);
      await user?.send?.({ content: `O evento "${clip(event.title, 120)}" foi cancelado. / The event "${clip(event.title, 120)}" was cancelled.` }).catch(() => {});
    }
    await refreshAgenda().catch((error) => log.warn('Agenda: não atualizou:', error));
    return `Evento #${id} cancelado.`;
  }

  async function onCommand(interaction) {
    if (!interaction.isChatInputCommand?.() || interaction.guildId !== config.guildId || !COMMANDS.has(interaction.commandName)) return;
    await interaction.deferReply({ flags: EPHEMERAL });
    const get = (name) => interaction.options.getString(name);
    try {
      let text;
      if (interaction.commandName === 'event-create') {
        text = await create(interaction.user.id, { title: get('title'), when: get('when'), description: get('description'), voiceChannelId: interaction.options.getChannel('voice_channel')?.id, imageUrl: get('image') });
      } else if (interaction.commandName === 'event-edit') {
        text = await edit(interaction.user.id, interaction.options.getInteger('id'), { title: get('title'), when: get('when'), description: get('description'), voiceChannelId: interaction.options.getChannel('voice_channel')?.id, imageUrl: get('image') });
      } else if (interaction.commandName === 'event-cancel') {
        text = await cancel(interaction.user.id, interaction.options.getInteger('id'));
      } else {
        text = (await isStaff(interaction.user.id)) ? await refreshAgenda() : 'Somente a Staff pode usar isso.';
      }
      await interaction.editReply({ content: text, allowedMentions: { parse: [] } });
    } catch (error) {
      log.error('Eventos:', error);
      await interaction.editReply({ content: `Não consegui executar: ${clip(error.message || error, 200)}` });
    }
  }

  const isEphemeral = (interaction) => Boolean(interaction.message?.flags?.has?.(EPHEMERAL));
  const peopleLine = (ids) => (ids.length ? ids.slice(0, 40).map((id) => `<@${id}>`).join(' ') + (ids.length > 40 ? ` +${ids.length - 40}` : '') : '—');

  async function onButton(interaction) {
    if (!interaction.isButton?.() || interaction.guildId !== config.guildId || !String(interaction.customId).startsWith('ev:')) return;
    const [, action, rawId] = interaction.customId.split(':');
    const userId = interaction.user.id;
    if (action === 'cal') {
      const view = parseMonthKey(rawId);
      if (!view) return undefined;
      const payload = calendarPayload(view);
      return isEphemeral(interaction) ? interaction.update(payload) : interaction.reply({ ...payload, flags: EPHEMERAL });
    }
    if (action === 'create' || action === 'pickmonth') {
      if (!(await isStaff(userId))) return interaction.reply({ content: 'Somente a Staff pode declarar eventos. / Staff only.', flags: EPHEMERAL });
      const view = parseMonthKey(rawId);
      if (!view) return undefined;
      const payload = pickDayPayload(view);
      return action === 'pickmonth' ? interaction.update(payload) : interaction.reply(payload);
    }
    if (action === 'mine') {
      const mine = store.eventsOfUser(userId);
      const text = mine.length ? mine.map((event) => `• ${clip(event.title, 80)} — ${stamp(event.starts_at)} (${event.status === 'going' ? 'vou / going' : event.status === 'maybe' ? 'talvez / maybe' : 'só lembrete / reminder only'}${event.remind ? ', lembrete / reminder' : ''})`).join('\n') : 'Você ainda não marcou nenhum evento. / You have not picked any event yet.';
      return interaction.reply({ content: text, flags: EPHEMERAL, allowedMentions: { parse: [] } });
    }
    if (action === 'remindall') {
      if (!(await isStaff(userId))) return interaction.reply({ content: 'Só a Staff pode usar este botão. / Staff only.', flags: EPHEMERAL });
      const upcoming = store.upcomingEvents(25);
      for (const event of upcoming) store.setEventRemind(event.id, userId, true);
      return interaction.reply({ content: upcoming.length ? `Lembrete na DM ligado para ${upcoming.length} evento(s). / DM reminder on for ${upcoming.length} event(s).` : 'Não há eventos marcados. / No events scheduled.', flags: EPHEMERAL });
    }
    const event = store.eventById(Number(rawId));
    if (!event || event.state !== 'scheduled' || event.ends_at < now()) return interaction.reply({ content: 'Esse evento já terminou ou foi cancelado. / This event has ended or was cancelled.', flags: EPHEMERAL });
    if (action === 'who') {
      const text = ['going', 'maybe', 'no'].map((status) => `${{ going: 'Vou / Going', maybe: 'Talvez / Maybe', no: 'Não vou / Not going' }[status]}: ${peopleLine(store.eventPeople(event.id, status))}`).join('\n');
      return interaction.reply({ content: text, flags: EPHEMERAL, allowedMentions: { parse: [] } });
    }
    if (action === 'remind') {
      const on = !store.eventRsvp(event.id, userId).remind;
      store.setEventRemind(event.id, userId, on);
      return interaction.reply({ content: on ? `Vou te avisar na DM ${settings.remindMinutes} min antes. Deixe as DMs abertas. / I will DM you ${settings.remindMinutes} min before. Keep your DMs open.` : 'Lembrete desligado. / Reminder off.', flags: EPHEMERAL });
    }
    if (!STATUS[action]) return undefined;
    const current = store.eventRsvp(event.id, userId).status;
    store.setEventRsvp(event.id, userId, current === STATUS[action] ? null : STATUS[action]);
    await interaction.update(cardPayload(event));
    return refreshAgenda().catch((error) => log.warn('Agenda: não atualizou:', error));
  }

  async function onSelect(interaction) {
    if (!interaction.isStringSelectMenu?.() || interaction.guildId !== config.guildId || !String(interaction.customId).startsWith('ev:')) return;
    const value = String(interaction.values?.[0] || '');
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return;
    if (interaction.customId === 'ev:day') {
      const from = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - settings.utcOffsetMinutes * 60_000;
      const list = store.eventsBetween(from, from + 86_400_000).filter((event) => event.state === 'scheduled' && event.ends_at >= now()).slice(0, 4);
      if (!list.length) return interaction.reply({ content: 'Nenhum evento neste dia. / No events on this day.', flags: EPHEMERAL });
      const cards = list.map((event) => cardPayload(event));
      return interaction.reply({ embeds: cards.flatMap((card) => card.embeds), components: cards.flatMap((card) => card.components), flags: EPHEMERAL, allowedMentions: { parse: [] } });
    }
    if (interaction.customId === 'ev:pick:a' || interaction.customId === 'ev:pick:b') {
      if (!(await isStaff(interaction.user.id))) return interaction.reply({ content: 'Somente a Staff pode declarar eventos. / Staff only.', flags: EPHEMERAL });
      return interaction.showModal(modalFor(value));
    }
    return undefined;
  }

  async function voiceByName(name) {
    const wanted = String(name || '').trim().toLowerCase();
    if (!wanted) return { id: null };
    const guild = await guildOf().catch(() => null);
    const voice = [...(guild?.channels?.cache?.values?.() || [])].filter((channel) => [ChannelType.GuildVoice, ChannelType.GuildStageVoice].includes(channel.type));
    const found = voice.find((channel) => channel.name.toLowerCase() === wanted) || voice.find((channel) => channel.name.toLowerCase().includes(wanted));
    return found ? { id: found.id } : { id: null, missing: true };
  }

  async function onModal(interaction) {
    if (!interaction.isModalSubmit?.() || interaction.guildId !== config.guildId || !String(interaction.customId).startsWith('ev:new:')) return;
    const match = /^ev:new:(\d{4})-(\d{2})-(\d{2})$/.exec(interaction.customId);
    await interaction.deferReply({ flags: EPHEMERAL });
    if (!match) return interaction.editReply({ content: 'Dia inválido.' });
    const read = (id) => String(interaction.fields.getTextInputValue(id) || '').trim();
    try {
      const voice = await voiceByName(read('canal'));
      let text = await create(interaction.user.id, {
        title: read('titulo'), when: `${match[3]}/${match[2]}/${match[1]} ${read('hora')}`, description: read('descricao') || null,
        voiceChannelId: voice.id, imageUrl: read('imagem') || null,
      });
      if (voice.missing) text += '\nNão achei o canal de voz informado; o evento ficou sem local.';
      return interaction.editReply({ content: text, allowedMentions: { parse: [] } });
    } catch (error) {
      log.error('Eventos (formulário):', error);
      return interaction.editReply({ content: `Não consegui criar: ${clip(error.message || error, 200)}` });
    }
  }

  async function sweep() {
    for (const event of store.eventsToRemind(settings.remindMinutes * 60_000)) {
      store.updateEvent(event.id, { reminded: 1 });
      for (const userId of store.eventReminderTargets(event.id)) {
        const user = await client.users?.fetch?.(userId).catch(() => null);
        await user?.send?.({ content: `Lembrete: "${clip(event.title, 120)}" começa ${stamp(event.starts_at, 'R')} (${stamp(event.starts_at)}).${event.voice_channel_id ? ` Local: <#${event.voice_channel_id}>.` : ''}\nReminder: "${clip(event.title, 120)}" starts ${stamp(event.starts_at, 'R')}.`, allowedMentions: { parse: [] } }).catch(() => {});
      }
    }
    const dayKey = (() => { const today = localParts(now()); return `${today.year}-${today.month}-${today.day}`; })();
    if (store.getMeta('events_agenda_day') !== dayKey && store.getMeta('events_agenda_message')) {
      store.setMeta('events_agenda_day', dayKey);
      await refreshAgenda().catch((error) => log.warn('Agenda: não atualizou:', error));
    }
    const done = store.finishedEvents();
    for (const event of done) await refreshCard(store.updateEvent(event.id, { state: 'done' }));
    if (done.length) await refreshAgenda().catch((error) => log.warn('Agenda: não atualizou:', error));
  }

  const safe = (name, handler) => (...args) => handler(...args).catch((error) => log.error(`${name}:`, error));
  function attach() {
    client.on(Events.InteractionCreate, safe('Eventos', onCommand));
    client.on(Events.InteractionCreate, safe('Eventos (botões)', onButton));
    client.on(Events.InteractionCreate, safe('Eventos (menus)', onSelect));
    client.on(Events.InteractionCreate, safe('Eventos (formulário)', onModal));
  }
  function start() {
    timer = setInterval(() => sweep().catch((error) => log.warn('Eventos: varredura falhou:', error)), SWEEP_MS);
    timer.unref?.();
    return sweep().catch((error) => log.warn('Eventos: varredura falhou:', error));
  }

  return { create, edit, cancel, refreshAgenda, sweep, onCommand, onButton, onSelect, onModal, calendarPayload, pickDayPayload, attach, start, stop: () => clearInterval(timer), cardPayload, agendaPayload };
}

module.exports = { createEvents, parseWhen, COMMANDS };
