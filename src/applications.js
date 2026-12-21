const crypto = require('node:crypto');
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, Events, MessageFlags, StringSelectMenuBuilder } = require('discord.js');
const { RateLimiter } = require('./lib/rateLimiter');
const { parseRoleIds } = require('./access');
const { defaultForm, defaultPanel } = require('./applicationDefaults');

const META = 'apps_v1';
const SEQ = 'app_seq';
const INDEX = 'app_index';
const KEY_RE = /^[a-z0-9-]{2,32}$/;
const CHANNEL_RE = /^\d{0,25}$/;
const TYPES = ['dm', 'web', 'both'];
const MATCHES = ['all', 'any'];
const MAX_QUESTIONS = 15;
const MAX_ANSWER = 1000;
const MAX_INDEX = 500;
const SESSION_MS = 24 * 3_600_000;
const EPHEMERAL = MessageFlags.Ephemeral;
const COMMANDS = new Set(['apply-create', 'apply-list', 'apply-publish', 'apply-toggle']);
const DENIED = 'Só quem tem os cargos autorizados pode fazer isso. / Authorized roles only.';
const WEB_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Robots-Tag': 'noindex',
};

const clip = (value, size) => (String(value ?? '').length > size ? `${String(value).slice(0, size - 1)}…` : String(value ?? ''));
const flat = (value) => String(value ?? '').replace(/\s*\n\s*/g, ' · ');
const noEmoji = (value) => String(value ?? '').replace(/\p{Extended_Pictographic}\uFE0F?\s*/gu, '').trim();
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const stamp = (ms, style = 'f') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const fill = (text, vars) => Object.entries(vars).reduce((out, [name, value]) => out.split(`{${name}}`).join(value), String(text));
const parseJson = (value, fallback) => {
  try {
    return JSON.parse(value ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
};

function parseQuestions(text) {
  const blocks = String(text || '').split(/\r?\n-{3,}\r?\n/).map((block) => block.trim()).filter(Boolean);
  return blocks.map((block) => {
    const [head, ...rest] = block.split(/\r?\n/);
    const header = /^\[(text|choice)(?::\s*([^\]]*))?\]$/i.exec(head.trim());
    if (!header) return { type: 'text', text: block, options: [] };
    const type = header[1].toLowerCase();
    const options = type === 'choice' ? String(header[2] || '').split('|').map((item) => item.trim()).filter(Boolean) : [];
    return { type, text: rest.join('\n').trim(), options };
  });
}

function questionsToText(questions) {
  return questions.map((question) => `${question.type === 'choice' ? `[choice: ${question.options.join(' | ')}]` : '[text]'}\n${question.text}`).join('\n---\n');
}

function parseQuickQuestions(text) {
  return String(text || '').split('|').map((part) => part.trim()).filter(Boolean).map((part) => {
    const choice = /\[([^\]]+)\]\s*$/.exec(part);
    if (!choice) return { type: 'text', text: part.replace(/\\n/g, '\n'), options: [] };
    return { type: 'choice', text: part.slice(0, choice.index).trim().replace(/\\n/g, '\n'), options: choice[1].split(';').map((item) => item.trim()).filter(Boolean) };
  });
}

function channelId(value) {
  const id = String(value || '').trim();
  if (!CHANNEL_RE.test(id)) throw new Error('ID de canal inválido.');
  return id;
}

function messageOf(input, fallback) {
  const title = clip(input?.title ?? '', 256).trim();
  const description = clip(input?.description ?? '', 4000).trim();
  return { title: title || fallback.title, description: description || fallback.description };
}

function normalizeForm(input) {
  const key = String(input.key || '').trim().toLowerCase();
  if (!KEY_RE.test(key)) throw new Error('A chave deve ter 2 a 32 caracteres: letras minúsculas, números e hífen.');
  const name = clip(input.name, 100).trim();
  if (!name) throw new Error('Dê um nome à candidatura.');
  const type = TYPES.includes(input.type) ? input.type : 'both';
  const questions = (Array.isArray(input.questions) ? input.questions : []).map((question) => ({
    type: question.type === 'choice' ? 'choice' : 'text',
    text: clip(question.text, 1000).trim(),
    options: question.type === 'choice' ? (question.options || []).map((option) => clip(option, 100).trim()).filter(Boolean) : [],
  }));
  if (!questions.length) throw new Error('A candidatura precisa de pelo menos 1 pergunta.');
  if (questions.length > MAX_QUESTIONS) throw new Error(`A candidatura aceita até ${MAX_QUESTIONS} perguntas.`);
  questions.forEach((question, index) => {
    if (!question.text) throw new Error(`A pergunta ${index + 1} está vazia.`);
    if (question.type === 'choice' && (question.options.length < 2 || question.options.length > 25)) throw new Error(`A pergunta ${index + 1} (escolha) precisa de 2 a 25 opções.`);
  });
  const defaults = defaultForm({ apply: {} });
  return {
    key,
    name,
    enabled: input.enabled !== false,
    type,
    buttonLabel: clip(input.buttonLabel, 80).trim() || 'Apply • Candidatar-se',
    pendingChannelId: channelId(input.pendingChannelId),
    acceptedChannelId: channelId(input.acceptedChannelId),
    deniedChannelId: channelId(input.deniedChannelId),
    restrictedRoleIds: parseRoleIds(input.restrictedRoleIds || []),
    restrictedMatch: MATCHES.includes(input.restrictedMatch) ? input.restrictedMatch : 'all',
    requiredRoleIds: parseRoleIds(input.requiredRoleIds || []),
    requiredMatch: MATCHES.includes(input.requiredMatch) ? input.requiredMatch : 'all',
    acceptedRoleIds: parseRoleIds(input.acceptedRoleIds || []),
    deniedRoleIds: parseRoleIds(input.deniedRoleIds || []),
    pingRoleIds: parseRoleIds(input.pingRoleIds || []),
    removalRoleIds: parseRoleIds(input.removalRoleIds || []),
    acceptedMessage: messageOf(input.acceptedMessage, defaults.acceptedMessage),
    deniedMessage: messageOf(input.deniedMessage, defaults.deniedMessage),
    questions,
  };
}

function normalizePanel(input) {
  const key = String(input.key || '').trim().toLowerCase();
  if (!KEY_RE.test(key)) throw new Error('A chave do painel deve ter 2 a 32 caracteres: letras minúsculas, números e hífen.');
  const formKeys = [...new Set((Array.isArray(input.formKeys) ? input.formKeys : String(input.formKeys || '').split(/[\s,;]+/)).map((item) => String(item).trim().toLowerCase()).filter(Boolean))];
  if (formKeys.some((item) => !KEY_RE.test(item))) throw new Error('Chave de candidatura inválida na lista do painel.');
  if (formKeys.length > 5) throw new Error('Um painel aceita até 5 candidaturas.');
  const image = clip(input.image, 500).trim();
  if (image && !/^https:\/\/[^\s]+$/.test(image)) throw new Error('A imagem precisa ser um link https.');
  const color = Number.isFinite(Number(input.color)) ? Math.min(0xFFFFFF, Math.max(0, Math.floor(Number(input.color)))) : 0x5DADE2;
  return {
    key, channelId: channelId(input.channelId), title: clip(input.title, 256).trim(), description: clip(input.description, 4000).trim(),
    image, footer: clip(input.footer, 2048).trim(), color, formKeys,
    messageId: String(input.messageId || ''), messageChannelId: String(input.messageChannelId || ''),
  };
}

const SUBMISSION_NAMES = { pending: 'pending', accepted: 'accepted', denied: 'denied' };
const slugName = (name) => String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function createApplications({ client, config, store, access, isStaff, log, now = Date.now }) {
  function defaultChannel(kind) {
    const guild = client.guilds?.cache?.get?.(config.guildId);
    const wanted = SUBMISSION_NAMES[kind];
    if (!guild?.channels?.cache || !wanted) return '';
    const categories = [...guild.channels.cache.values()].filter((channel) => channel.type === 4 && slugName(channel.name).includes('submissions'));
    if (categories.length !== 1) return '';
    const hits = [...guild.channels.cache.values()].filter((channel) => channel.parentId === categories[0].id && slugName(channel.name).endsWith(wanted) && channel.isTextBased?.());
    return hits.length === 1 ? hits[0].id : '';
  }
  const pendingOf = (form) => form.pendingChannelId || defaultChannel('pending');
  const decisionOf = (form, action) => (action === 'accept' ? form.acceptedChannelId || defaultChannel('accepted') : form.deniedChannelId || defaultChannel('denied'));

  let forms = [];
  let panels = [];
  let timer = null;
  const webLimiter = new RateLimiter({ limit: 60, windowMs: 60_000, now });

  function load() {
    const saved = parseJson(store.getMeta(META), null);
    if (!saved) {
      forms = [normalizeForm(defaultForm(config))];
      panels = [normalizePanel(defaultPanel(config))];
      persist();
      return;
    }
    forms = [];
    panels = [];
    for (const item of saved.forms || []) {
      try {
        forms.push(normalizeForm(item));
      } catch (error) {
        log.warn(`Candidaturas: formulário salvo ignorado (${item?.key}):`, error);
      }
    }
    for (const item of saved.panels || []) {
      try {
        panels.push(normalizePanel(item));
      } catch (error) {
        log.warn(`Candidaturas: painel salvo ignorado (${item?.key}):`, error);
      }
    }
  }

  function persist() {
    store.setMeta(META, JSON.stringify({ forms, panels }));
  }

  const listForms = () => forms.map((form) => JSON.parse(JSON.stringify(form)));
  const findForm = (key) => forms.find((form) => form.key === key) || null;
  const listPanels = () => panels.map((panel) => ({ ...panel, formKeys: [...panel.formKeys] }));
  const findPanel = (key) => panels.find((panel) => panel.key === key) || null;

  const subKey = (id) => `app_sub:${id}`;
  const loadSub = (id) => parseJson(store.getMeta(subKey(id)), null);
  const saveSub = (sub) => store.setMeta(subKey(sub.id), JSON.stringify(sub));
  const indexIds = () => {
    const value = parseJson(store.getMeta(INDEX), []);
    return Array.isArray(value) ? value : [];
  };
  const lockKey = (userId, formKey) => `app_pending:${userId}:${formKey}`;

  function remember(id) {
    const all = [...indexIds(), id];
    if (all.length <= MAX_INDEX) {
      store.setMeta(INDEX, JSON.stringify(all));
      return;
    }
    const keep = [];
    let excess = all.length - MAX_INDEX;
    for (const item of all) {
      if (excess > 0 && loadSub(item)?.status !== 'pending') {
        store.setMeta(subKey(item), null);
        excess -= 1;
      } else keep.push(item);
    }
    store.setMeta(INDEX, JSON.stringify(keep));
  }

  const submissions = (limit = 30) => indexIds().slice(-limit).reverse().map(loadSub).filter(Boolean);
  const pendingCount = (formKey) => indexIds().map(loadSub).filter((sub) => sub?.status === 'pending' && (!formKey || sub.formKey === formKey)).length;

  function upsertForm(input) {
    const previous = findForm(String(input.key || '').trim().toLowerCase());
    const next = normalizeForm({ ...previous, ...input });
    if (previous) forms[forms.indexOf(previous)] = next;
    else forms.push(next);
    persist();
    return next;
  }

  function removeForm(key) {
    const form = findForm(key);
    if (!form) return 'Candidatura não encontrada.';
    const waiting = pendingCount(key);
    if (waiting) return `Há ${waiting} candidatura(s) pendente(s) neste formulário. Decida todas antes de apagar.`;
    forms = forms.filter((item) => item.key !== key);
    for (const panel of panels) panel.formKeys = panel.formKeys.filter((item) => item !== key);
    persist();
    return `Candidatura "${key}" apagada.`;
  }

  function upsertPanel(input) {
    const previous = findPanel(String(input.key || '').trim().toLowerCase());
    const next = normalizePanel({ ...previous, ...input, messageId: previous?.messageId, messageChannelId: previous?.messageChannelId });
    if (previous) panels[panels.indexOf(previous)] = next;
    else panels.push(next);
    persist();
    return next;
  }

  async function removePanel(key) {
    const panel = findPanel(key);
    if (!panel) return 'Painel não encontrado.';
    if (panel.messageId && panel.messageChannelId) {
      const channel = await client.channels.fetch(panel.messageChannelId).catch(() => null);
      const message = await channel?.messages?.fetch(panel.messageId).catch(() => null);
      await message?.delete().catch(() => null);
    }
    panels = panels.filter((item) => item.key !== key);
    persist();
    return `Painel "${key}" apagado.`;
  }

  function panelPayload(panel) {
    const embed = new EmbedBuilder().setColor(panel.color).setDescription(panel.description || '\u200b');
    if (panel.title) embed.setTitle(panel.title);
    if (panel.footer) embed.setFooter({ text: panel.footer });
    if (panel.image) embed.setImage(panel.image);
    const linked = panel.formKeys.map(findForm).filter(Boolean).slice(0, 5);
    const body = { embeds: [embed], components: [], allowedMentions: { parse: [] } };
    if (linked.length) {
      body.components = [new ActionRowBuilder().addComponents(linked.map((form) => new ButtonBuilder().setCustomId(`app:start:${form.key}`).setStyle(ButtonStyle.Primary)
        .setLabel(linked.length === 1 ? noEmoji(form.buttonLabel) || 'Apply' : clip(noEmoji(form.name) || form.key, 80))))];
    }
    return body;
  }

  async function publishPanel(key) {
    const panel = findPanel(key);
    if (!panel) return `Painel "${key}" não encontrado.`;
    if (!panel.channelId) return `Painel "${key}" ainda não tem canal definido.`;
    if (!panel.formKeys.map(findForm).some(Boolean)) return `Painel "${key}" não tem nenhuma candidatura ligada.`;
    const channel = await client.channels.fetch(panel.channelId).catch(() => null);
    if (!channel?.send || channel.guildId !== config.guildId) return `Painel "${key}": canal não encontrado neste servidor.`;
    const body = panelPayload(panel);
    let message = null;
    if (panel.messageId && panel.messageChannelId === channel.id) message = await channel.messages.fetch(panel.messageId).catch(() => null);
    if (message) await message.edit(body);
    else {
      message = await channel.send(body);
      panel.messageId = message.id;
      panel.messageChannelId = channel.id;
      persist();
    }
    return `Painel "${key}" publicado em <#${channel.id}>.`;
  }

  function eligibility(form, member, userId) {
    if (!form.enabled) return 'As candidaturas estão fechadas no momento. / Applications are currently closed.';
    if (!pendingOf(form)) return 'Esta candidatura ainda não foi configurada pela equipe. / This application has not been set up yet.';
    const has = (id) => Boolean(member?.roles?.cache?.has(id));
    if (form.restrictedRoleIds.length) {
      const blocked = form.restrictedMatch === 'any' ? form.restrictedRoleIds.some(has) : form.restrictedRoleIds.every(has);
      if (blocked) return 'Você não pode se candidatar com os seus cargos atuais. / You cannot apply with your current roles.';
    }
    if (form.requiredRoleIds.length) {
      const allowed = form.requiredMatch === 'any' ? form.requiredRoleIds.some(has) : form.requiredRoleIds.every(has);
      if (!allowed) return `Você precisa ter ${form.requiredRoleIds.map((id) => `<@&${id}>`).join(form.requiredMatch === 'any' ? ' ou ' : ' e ')} para se candidatar. / You need the required role(s) to apply.`;
    }
    if (store.getMeta(lockKey(userId, form.key))) return 'Você já tem uma candidatura em análise. Aguarde a resposta. / You already have an application under review.';
    return null;
  }

  function modeOf(form) {
    if (form.type === 'dm') return 'dm';
    if (!config.publicUrl) return form.type === 'both' ? 'dm' : null;
    return form.type;
  }

  const sessionKey = (userId) => `app_dm:${userId}`;
  const loadSession = (userId) => parseJson(store.getMeta(sessionKey(userId)), null);
  const saveSession = (userId, session) => store.setMeta(sessionKey(userId), JSON.stringify({ ...session, updatedAt: now() }));
  const clearSession = (userId) => store.setMeta(sessionKey(userId), null);

  function questionPayload(form, index) {
    const question = form.questions[index];
    const embed = new EmbedBuilder().setColor(0x5DADE2).setTitle(clip(form.name, 256))
      .setDescription(`**${index + 1} / ${form.questions.length}**\n\n${question.text}`)
      .setFooter({ text: 'Responda aqui • Reply here  |  cancel = parar • stop' });
    const body = { embeds: [embed], components: [] };
    if (question.type === 'choice') {
      body.components = [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(`app:ch:${form.key}:${index}`).setPlaceholder('Escolha • Choose')
        .addOptions(question.options.map((option, position) => ({ label: clip(option, 100), value: String(position) }))))];
    }
    return body;
  }

  async function sendFirst(user, form) {
    const intro = new EmbedBuilder().setColor(0x5DADE2).setTitle(clip(form.name, 256))
      .setDescription(`🇧🇷 Vamos começar! São **${form.questions.length}** perguntas. Responda uma por mensagem aqui nesta conversa. Escreva **cancel** para parar.\n\n🇺🇸 Let's begin! There are **${form.questions.length}** questions. Answer one per message in this chat. Type **cancel** to stop.`);
    await user.send({ embeds: [intro] });
    await user.send(questionPayload(form, 0));
  }

  async function startDm(interaction, form) {
    saveSession(interaction.user.id, { formKey: form.key, index: 0, answers: [] });
    try {
      await sendFirst(interaction.user, form);
    } catch {
      clearSession(interaction.user.id);
      return interaction.reply({ content: 'Não consegui te chamar na DM. Abra suas mensagens privadas deste servidor e tente de novo. / I could not DM you. Please enable DMs from this server and try again.', flags: EPHEMERAL });
    }
    return interaction.reply({ content: 'Te chamei na DM! / Check your DMs!', flags: EPHEMERAL });
  }

  function createToken(userId, formKey) {
    const token = crypto.randomBytes(24).toString('base64url');
    store.setMeta(`app_tok:${token}`, JSON.stringify({ userId, formKey, expires: now() + config.apply.linkMinutes * 60_000 }));
    return token;
  }

  const linkOf = (token) => `${config.publicUrl}/apply/${token}`;

  async function onStart(interaction) {
    const form = findForm(String(interaction.customId).split(':')[2]);
    if (!form) return interaction.reply({ content: 'Candidatura não encontrada. / Application not found.', flags: EPHEMERAL });
    const problem = eligibility(form, interaction.member, interaction.user.id);
    if (problem) return interaction.reply({ content: problem, flags: EPHEMERAL, allowedMentions: { parse: [] } });
    const mode = modeOf(form);
    if (!mode) return interaction.reply({ content: 'O formulário na web não está disponível (falta PUBLIC_BASE_URL). Avise a equipe. / The web form is unavailable. Please tell the staff.', flags: EPHEMERAL });
    if (mode === 'dm') return startDm(interaction, form);
    const link = new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Open web form • Abrir formulário').setURL(linkOf(createToken(interaction.user.id, form.key)));
    const row = new ActionRowBuilder().addComponents(mode === 'both' ? [new ButtonBuilder().setCustomId(`app:dm:${form.key}`).setStyle(ButtonStyle.Primary).setLabel('Answer by DM • Responder por DM'), link] : [link]);
    return interaction.reply({ content: `Escolha como responder. O link é pessoal e vale ${config.apply.linkMinutes} minutos. / Choose how to answer. The link is personal and valid for ${config.apply.linkMinutes} minutes.`, components: [row], flags: EPHEMERAL });
  }

  async function onDmButton(interaction) {
    const form = findForm(String(interaction.customId).split(':')[2]);
    if (!form) return interaction.reply({ content: 'Candidatura não encontrada. / Application not found.', flags: EPHEMERAL });
    const problem = eligibility(form, interaction.member, interaction.user.id);
    if (problem) return interaction.reply({ content: problem, flags: EPHEMERAL, allowedMentions: { parse: [] } });
    return startDm(interaction, form);
  }

  function renderSubmission(sub, { buttons = false, ping = [] } = {}) {
    const color = sub.status === 'accepted' ? 0x2ECC71 : sub.status === 'denied' ? 0xE74C3C : 0x5DADE2;
    const status = sub.status === 'pending' ? 'Pendente • Pending'
      : `${sub.status === 'accepted' ? 'Aprovada • Accepted' : 'Negada • Denied'} por/by <@${sub.decidedBy}> ${stamp(sub.decidedAt)}`;
    const head = [`Candidato(a) • Applicant: <@${sub.userId}> (\`${sub.userId}\`)`, `Via: ${sub.via === 'web' ? 'Website' : 'Direct message'}`, `Enviada • Submitted: ${stamp(sub.createdAt)}`, `Status: ${status}`].join('\n');
    const messages = [];
    let embed = null;
    let used = 0;
    const open = (title) => {
      embed = new EmbedBuilder().setColor(color).setTitle(clip(title, 256));
      used = title.length;
      messages.push({ embeds: [embed], allowedMentions: { parse: [] } });
    };
    open(`Application #${sub.id} • ${sub.formName}`);
    embed.setDescription(head);
    used += head.length;
    sub.answers.forEach((entry, index) => {
      const name = clip(`${index + 1}. ${flat(entry.question)}`, 256);
      const value = clip(entry.answer || '—', 1024);
      if (used + name.length + value.length > 5200 || (embed.data.fields || []).length >= 25) open(`Application #${sub.id} (cont.)`);
      embed.addFields({ name, value });
      used += name.length + value.length;
    });
    if (buttons) {
      messages[0].components = [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`app:acc:${sub.id}`).setStyle(ButtonStyle.Success).setLabel('Accept • Aprovar'),
        new ButtonBuilder().setCustomId(`app:den:${sub.id}`).setStyle(ButtonStyle.Danger).setLabel('Deny • Negar'),
      )];
      if (ping.length) {
        messages[0].content = ping.map((id) => `<@&${id}>`).join(' ');
        messages[0].allowedMentions = { roles: ping };
      }
    }
    return messages;
  }

  async function submit({ form, userId, answers, via }) {
    const channel = await client.channels.fetch(pendingOf(form)).catch(() => null);
    if (!channel?.send || channel.guildId !== config.guildId) throw new Error('Canal de candidaturas pendentes indisponível.');
    const id = Number(store.getMeta(SEQ) || 0) + 1;
    const sub = {
      id, formKey: form.key, formName: form.name, userId, via, status: 'pending', createdAt: now(),
      answers: form.questions.map((question, index) => ({ question: question.text, answer: String(answers[index] ?? '') })),
      pendingChannelId: channel.id, pendingMessageId: '',
    };
    let first = null;
    for (const payload of renderSubmission(sub, { buttons: true, ping: form.pingRoleIds })) {
      const sent = await channel.send(payload);
      first = first || sent;
    }
    sub.pendingMessageId = first.id;
    store.setMeta(SEQ, id);
    saveSub(sub);
    remember(id);
    store.setMeta(lockKey(userId, form.key), String(id));
    return sub;
  }

  const receipt = () => new EmbedBuilder().setColor(0x2ECC71).setTitle('Candidatura recebida • Application received')
    .setDescription('🇧🇷 Recebemos suas respostas! A equipe vai avaliar e você será avisado(a) aqui na DM.\n\n🇺🇸 We received your answers! The team will review them and you will be notified here in DM.');

  async function advance(user, session, form, answer) {
    session.answers.push(answer);
    session.index += 1;
    if (session.index < form.questions.length) {
      saveSession(user.id, session);
      await user.send(questionPayload(form, session.index));
      return;
    }
    clearSession(user.id);
    try {
      await submit({ form, userId: user.id, answers: session.answers, via: 'dm' });
      await user.send({ embeds: [receipt()] }).catch(() => null);
    } catch (error) {
      log.warn('Candidaturas: envio falhou:', error);
      await user.send('Não consegui entregar sua candidatura à equipe agora. Avise um membro da Staff. / I could not deliver your application right now. Please contact a staff member.').catch(() => null);
    }
  }

  async function onDirectMessage(message) {
    if (message.guild || message.author?.bot) return;
    const user = message.author;
    const session = loadSession(user.id);
    if (!session) return;
    const form = findForm(session.formKey);
    if (!form || now() - Number(session.updatedAt || 0) > SESSION_MS) {
      clearSession(user.id);
      await user.send('Esta candidatura expirou. Clique no botão do painel para começar de novo. / This application expired. Use the panel button to start again.').catch(() => null);
      return;
    }
    const text = String(message.content || '').trim();
    if (/^(cancel|cancelar)$/i.test(text)) {
      clearSession(user.id);
      await user.send('Candidatura cancelada. / Application cancelled.').catch(() => null);
      return;
    }
    if (form.questions[session.index].type === 'choice') {
      await user.send(questionPayload(form, session.index)).catch(() => null);
      return;
    }
    if (!text) {
      await user.send('Responda com texto, por favor. / Please answer with text.').catch(() => null);
      return;
    }
    if (text.length > MAX_ANSWER) {
      await user.send(`Resposta longa demais (${text.length}). O limite é ${MAX_ANSWER} caracteres. / Too long: the limit is ${MAX_ANSWER} characters.`).catch(() => null);
      return;
    }
    await advance(user, session, form, text);
  }

  async function onChoice(interaction) {
    const [, , formKey, rawIndex] = String(interaction.customId).split(':');
    const session = loadSession(interaction.user.id);
    const form = findForm(formKey);
    if (!session || !form || session.formKey !== formKey || session.index !== Number(rawIndex)) {
      return interaction.reply({ content: 'Esta pergunta não está mais ativa. / This question is no longer active.' });
    }
    const option = form.questions[session.index].options[Number(interaction.values?.[0])];
    if (option === undefined) return interaction.reply({ content: 'Opção inválida. / Invalid option.' });
    await interaction.update({ components: [] });
    await interaction.channel?.send?.(`Escolhido • Selected: **${option}**`).catch(() => null);
    return advance(interaction.user, session, form, option);
  }

  function renderDecision(sub, form, action, reviewerId) {
    const message = action === 'accept' ? form.acceptedMessage : form.deniedMessage;
    const vars = { applicationName: form.name, user: `<@${reviewerId}>`, applicant: `<@${sub.userId}>` };
    return new EmbedBuilder().setColor(action === 'accept' ? 0x2ECC71 : 0xE74C3C).setTitle(clip(fill(message.title, vars), 256)).setDescription(clip(fill(message.description, vars), 4096));
  }

  async function decide(interaction, action) {
    const id = Number(String(interaction.customId).split(':')[2]);
    const allowed = access.canManage(interaction.member) || await isStaff(interaction.user.id);
    if (!allowed) return interaction.reply({ content: 'Só a Staff pode decidir. / Staff only.', flags: EPHEMERAL });
    const sub = loadSub(id);
    if (!sub) return interaction.reply({ content: 'Candidatura não encontrada. / Application not found.', flags: EPHEMERAL });
    if (sub.status !== 'pending') return interaction.reply({ content: `Esta candidatura já foi decidida por <@${sub.decidedBy}>.`, flags: EPHEMERAL, allowedMentions: { parse: [] } });
    const form = findForm(sub.formKey);
    if (!form) return interaction.reply({ content: 'O formulário desta candidatura foi apagado. Recrie-o com a mesma chave para decidir. / The form was deleted.', flags: EPHEMERAL });
    await interaction.deferReply({ flags: EPHEMERAL });
    const notes = [];
    const guild = interaction.guild || client.guilds.cache.get(config.guildId);
    const member = await guild?.members?.fetch(sub.userId).catch(() => null);
    if (!member) notes.push('O membro não está mais no servidor.');
    else {
      const grant = action === 'accept' ? form.acceptedRoleIds : form.deniedRoleIds;
      const reason = `Candidatura #${sub.id} ${action === 'accept' ? 'aprovada' : 'negada'} por ${interaction.user.tag || interaction.user.id}`;
      try {
        const add = grant.filter((role) => !member.roles.cache.has(role));
        if (add.length) await member.roles.add(add, reason);
        if (action === 'accept' && form.removalRoleIds.length) {
          if (!form.acceptedRoleIds.length) notes.push('Não há cargo de aprovado configurado: não removi os cargos de remoção, para ninguém ficar sem acesso.');
          else {
            const drop = form.removalRoleIds.filter((role) => member.roles.cache.has(role));
            if (drop.length) await member.roles.remove(drop, reason);
          }
        }
      } catch (error) {
        log.warn('Candidaturas: cargos não alterados:', error);
        notes.push(`Não consegui mudar os cargos (Gerenciar Cargos e posição do cargo do bot): ${clip(error.message, 100)}`);
      }
    }
    const user = member?.user || await client.users.fetch(sub.userId).catch(() => null);
    const sent = await user?.send({ embeds: [renderDecision(sub, form, action, interaction.user.id)] }).then(() => true).catch(() => false);
    if (!sent) notes.push('Não consegui avisar o candidato na DM (DM fechada).');
    sub.status = action === 'accept' ? 'accepted' : 'denied';
    sub.decidedBy = interaction.user.id;
    sub.decidedAt = now();
    saveSub(sub);
    store.setMeta(lockKey(sub.userId, sub.formKey), null);
    const pending = await client.channels.fetch(sub.pendingChannelId).catch(() => null);
    const original = await pending?.messages?.fetch(sub.pendingMessageId).catch(() => null);
    const [firstView] = renderSubmission(sub);
    await original?.edit({ embeds: firstView.embeds, components: [], content: '', allowedMentions: { parse: [] } }).catch((error) => notes.push(`Mensagem original não atualizada: ${clip(error.message, 80)}`));
    const targetId = decisionOf(form, action);
    if (targetId) {
      const target = await client.channels.fetch(targetId).catch(() => null);
      if (!target?.send) notes.push('Canal de destino da decisão indisponível.');
      else for (const payload of renderSubmission(sub)) await target.send(payload).catch((error) => notes.push(`Não consegui postar no canal de destino: ${clip(error.message, 80)}`));
    }
    return interaction.editReply({ content: `Candidatura #${sub.id} ${action === 'accept' ? 'aprovada' : 'negada'}.${notes.length ? `\n${notes.join('\n')}` : ''}`, allowedMentions: { parse: [] } });
  }

  function webPage(title, body, status = 200) {
    return { status, html: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>*{box-sizing:border-box}body{margin:0;background:#0d1117;color:#e6edf3;font:16px/1.55 system-ui,Segoe UI,sans-serif}main{max-width:720px;margin:0 auto;padding:28px 18px}h1{font-size:1.25rem;color:#d4af37}label{display:block;margin:18px 0 6px;white-space:pre-wrap}textarea,select{width:100%;padding:10px;border-radius:8px;border:1px solid #30363d;background:#161b22;color:#e6edf3;font:inherit}textarea{min-height:110px}button{margin-top:22px;padding:11px 22px;border-radius:8px;border:0;background:#d4af37;color:#111;font-weight:700;cursor:pointer;font-size:1rem}.muted{color:#9da7b3;font-size:.9rem}.err{background:#2d1517;border:1px solid #f85149;color:#ffb4ae;padding:10px 14px;border-radius:8px}</style></head><body><main>${body}</main></body></html>` };
  }

  function formPage(form, token, answers = [], error = '') {
    const fields = form.questions.map((question, index) => {
      const value = answers[index] ?? '';
      const input = question.type === 'choice'
        ? `<select name="q${index}" required><option value="">—</option>${question.options.map((option) => `<option${option === value ? ' selected' : ''}>${esc(option)}</option>`).join('')}</select>`
        : `<textarea name="q${index}" maxlength="${MAX_ANSWER}" required>${esc(value)}</textarea>`;
      return `<label for="q${index}"><strong>${index + 1}.</strong> ${esc(question.text)}</label>${input}`;
    }).join('');
    return webPage(form.name, `<h1>${esc(form.name)}</h1><p class="muted">Link pessoal: não compartilhe. • Personal link: do not share.</p>${error ? `<div class="err">${esc(error)}</div>` : ''}<form method="post" action="/apply/${esc(token)}">${fields}<button type="submit">Enviar • Submit</button></form>`);
  }

  const messagePage = (title, text, status = 200) => webPage(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p>`, status);

  function readToken(token) {
    const data = parseJson(store.getMeta(`app_tok:${token}`), null);
    if (!data) return null;
    if (data.expires < now()) {
      store.setMeta(`app_tok:${token}`, null);
      return null;
    }
    return data;
  }

  async function webHandle(request, response, url, readBody) {
    const reply = ({ status, html }) => {
      response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...WEB_HEADERS });
      response.end(html);
    };
    const ip = String(request.headers['x-forwarded-for'] || request.socket?.remoteAddress || '').split(',').pop().trim();
    if (!webLimiter.allow(`apply:${ip}`)) return reply(messagePage('Muitas tentativas • Too many requests', 'Aguarde um minuto. • Wait a minute.', 429));
    const token = url.pathname.replace(/^\/apply\//, '').replace(/\/+$/, '');
    if (!/^[\w-]{20,64}$/.test(token)) return reply(messagePage('Link inválido • Invalid link', 'Peça um novo link no painel do servidor. • Ask for a new link in the server panel.', 404));
    const data = readToken(token);
    const form = data ? findForm(data.formKey) : null;
    if (!data || !form) return reply(messagePage('Link expirado • Link expired', 'Peça um novo link no painel do servidor. • Ask for a new link in the server panel.', 410));
    if (request.method === 'GET') return reply(formPage(form, token));
    if (request.method !== 'POST') return reply(messagePage('Método inválido', 'Use o formulário.', 405));
    const body = new URLSearchParams((await readBody(request, 65_536)).toString('utf8'));
    const answers = form.questions.map((question, index) => String(body.get(`q${index}`) || '').trim());
    const problem = form.questions.map((question, index) => {
      if (!answers[index]) return `Responda a pergunta ${index + 1}. • Answer question ${index + 1}.`;
      if (answers[index].length > MAX_ANSWER) return `A resposta ${index + 1} passou de ${MAX_ANSWER} caracteres.`;
      if (question.type === 'choice' && !question.options.includes(answers[index])) return `Opção inválida na pergunta ${index + 1}.`;
      return null;
    }).find(Boolean);
    if (problem) return reply({ ...formPage(form, token, answers, problem), status: 400 });
    const guild = client.guilds.cache.get(config.guildId);
    const member = await guild?.members?.fetch(data.userId).catch(() => null);
    if (!member) return reply(messagePage('Entre no servidor • Join the server', 'Não encontramos você no servidor RUSS. • We could not find you in the RUSS server.', 403));
    const blocked = eligibility(form, member, data.userId);
    if (blocked) return reply(messagePage('Não foi possível enviar • Cannot submit', blocked.replace(/<@&\d+>/g, 'cargo exigido'), 403));
    try {
      await submit({ form, userId: data.userId, answers, via: 'web' });
    } catch (error) {
      log.warn('Candidaturas: envio pela web falhou:', error);
      return reply(messagePage('Erro • Error', 'Não conseguimos entregar sua candidatura agora. Avise a Staff. • We could not deliver your application. Please tell the staff.', 500));
    }
    store.setMeta(`app_tok:${token}`, null);
    const user = member.user || await client.users.fetch(data.userId).catch(() => null);
    await user?.send?.({ embeds: [receipt()] }).catch(() => null);
    return reply(messagePage('Candidatura enviada • Application submitted', 'Recebemos suas respostas. A equipe vai avaliar e avisar você na DM. • We received your answers. The team will review them and notify you in DM.'));
  }

  function cleanup() {
    const limit = now();
    for (const row of store.sql("SELECT key, value FROM meta WHERE key LIKE 'app\\_tok:%' ESCAPE '\\' OR key LIKE 'app\\_dm:%' ESCAPE '\\'").all()) {
      const data = parseJson(row.value, null);
      const expired = row.key.startsWith('app_tok:') ? !data || data.expires < limit : !data || limit - Number(data.updatedAt || 0) > SESSION_MS;
      if (expired) store.setMeta(row.key, null);
    }
  }

  function listText() {
    const lines = [
      ...forms.map((form) => `Candidatura \`${form.key}\` · ${form.enabled ? 'aberta' : 'fechada'} · ${form.type} · ${form.questions.length} pergunta(s) · pendentes ${pendingCount(form.key)}`),
      ...panels.map((panel) => `Painel \`${panel.key}\` · ${panel.channelId ? `<#${panel.channelId}>` : 'sem canal'} · ${panel.messageId ? 'publicado' : 'não publicado'} · liga ${panel.formKeys.join(', ') || 'nada'}`),
    ];
    return lines.join('\n') || 'Nada configurado.';
  }

  async function onCommand(interaction) {
    if (!COMMANDS.has(interaction.commandName)) return false;
    if (!access.canManage(interaction.member)) {
      await interaction.reply({ content: DENIED, flags: EPHEMERAL });
      return true;
    }
    await interaction.deferReply({ flags: EPHEMERAL });
    try {
      const options = interaction.options;
      if (interaction.commandName === 'apply-list') {
        await interaction.editReply({ content: clip(listText(), 1900), allowedMentions: { parse: [] } });
      } else if (interaction.commandName === 'apply-publish') {
        await interaction.editReply({ content: await publishPanel(options.getString('key', true)), allowedMentions: { parse: [] } });
      } else if (interaction.commandName === 'apply-toggle') {
        const form = upsertForm({ key: options.getString('form', true), enabled: options.getBoolean('open', true) });
        await interaction.editReply(`Candidatura "${form.key}" agora está ${form.enabled ? 'aberta' : 'fechada'}.`);
      } else {
        const key = options.getString('key', true);
        const ids = (name) => options.getRole(name)?.id || '';
        const form = upsertForm({
          key, name: options.getString('name', true), questions: parseQuickQuestions(options.getString('questions', true)), type: options.getString('type') || 'both',
          pendingChannelId: options.getChannel('pending_channel', true).id, acceptedChannelId: options.getChannel('accepted_channel')?.id || '', deniedChannelId: options.getChannel('denied_channel')?.id || '',
          acceptedRoleIds: ids('accepted_role') ? [ids('accepted_role')] : [], deniedRoleIds: ids('denied_role') ? [ids('denied_role')] : [], requiredRoleIds: ids('required_role') ? [ids('required_role')] : [],
          pingRoleIds: ids('ping_role') ? [ids('ping_role')] : [], removalRoleIds: ids('removal_role') ? [ids('removal_role')] : [], restrictedRoleIds: ids('restricted_role') ? [ids('restricted_role')] : [],
        });
        upsertPanel({
          key: form.key, channelId: options.getChannel('panel_channel', true).id, title: options.getString('title') || form.name,
          description: String(options.getString('description') || 'Clique no botão para se candidatar. • Click the button to apply.').replace(/\\n/g, '\n'),
          image: options.getString('image') || '', formKeys: [form.key],
        });
        await interaction.editReply({ content: await publishPanel(form.key), allowedMentions: { parse: [] } });
      }
    } catch (error) {
      await interaction.editReply(`Não deu certo: ${clip(error.message, 200)}`).catch(() => null);
    }
    return true;
  }

  function attach() {
    client.on(Events.InteractionCreate, (interaction) => {
      if (interaction.guildId && interaction.guildId !== config.guildId) return;
      const id = String(interaction.customId || '');
      const run = (task) => task.catch((error) => log.warn('Candidaturas:', error));
      if (interaction.isChatInputCommand?.() && COMMANDS.has(interaction.commandName)) run(onCommand(interaction));
      else if (interaction.isButton?.() && id.startsWith('app:start:')) run(onStart(interaction));
      else if (interaction.isButton?.() && id.startsWith('app:dm:')) run(onDmButton(interaction));
      else if (interaction.isButton?.() && id.startsWith('app:acc:')) run(decide(interaction, 'accept'));
      else if (interaction.isButton?.() && id.startsWith('app:den:')) run(decide(interaction, 'deny'));
      else if (interaction.isStringSelectMenu?.() && id.startsWith('app:ch:')) run(onChoice(interaction));
    });
    client.on(Events.MessageCreate, (message) => {
      if (!message.guild) onDirectMessage(message).catch((error) => log.warn('Candidaturas (DM):', error));
    });
  }

  function start() {
    cleanup();
    timer = setInterval(cleanup, 3_600_000);
    timer.unref?.();
  }

  load();
  return {
    attach, start, stop: () => clearInterval(timer), listForms, findForm, upsertForm, removeForm, listPanels, findPanel, upsertPanel, removePanel, publishPanel, panelPayload,
    submissions, pendingCount, onStart, onDmButton, onDirectMessage, onChoice, decide, onCommand, web: { handle: webHandle }, createToken, eligibility, cleanup, renderSubmission,
  };
}

module.exports = { createApplications, normalizeForm, normalizePanel, parseQuestions, questionsToText, parseQuickQuestions, COMMANDS };
