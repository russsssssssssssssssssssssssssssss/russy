const { randomUUID } = require('node:crypto');
const { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, Events, MessageFlags, PermissionFlagsBits, StringSelectMenuBuilder } = require('discord.js');

const EPHEMERAL = MessageFlags.Ephemeral;
const GOLD = 0xD4AF37;
const GREEN = 0x2ECC71;
const RED = 0xE74C3C;
const SWEEP_MS = 20_000;
const GRACE_MS = 10 * 60_000;
const COMMANDS = new Set(['shop-panel', 'shop-orders']);
const DANGEROUS = [
  ['Administrator', PermissionFlagsBits.Administrator], ['ManageGuild', PermissionFlagsBits.ManageGuild], ['ManageRoles', PermissionFlagsBits.ManageRoles],
  ['ManageChannels', PermissionFlagsBits.ManageChannels], ['KickMembers', PermissionFlagsBits.KickMembers], ['BanMembers', PermissionFlagsBits.BanMembers],
  ['ModerateMembers', PermissionFlagsBits.ModerateMembers], ['ManageMessages', PermissionFlagsBits.ManageMessages], ['ManageWebhooks', PermissionFlagsBits.ManageWebhooks],
  ['MentionEveryone', PermissionFlagsBits.MentionEveryone],
];
const STATES = { pending: 'aguardando pagamento', paid: 'pago, entregando', delivered: 'entregue', expired: 'expirado', cancelled: 'cancelado', rejected: 'recusado', failed: 'falhou', review: 'em revisão pela Staff' };

const clip = (value, size) => (String(value).length > size ? `${String(value).slice(0, size - 1)}…` : String(value));
const brl = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const usd = (value) => `US$ ${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const stamp = (ms, style = 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const priceLine = (item) => `**${brl(item.cents)}**${item.usd ? ` • ${usd(item.usd)}` : ''}`;

function createShop({ client, config, store, mp, isStaff, logs, log, now = Date.now, uuid = randomUUID }) {
  const settings = config.shop;
  const minutes = settings.pixMinutes === 0 ? 0 : Math.max(30, settings.pixMinutes);
  const warned = new Set();
  let timer = null;
  let sweeping = false;

  const ready = () => Boolean(mp.enabled && settings.payerEmail && settings.items.length);
  const guildOf = async () => client.guilds.cache.get(config.guildId) || client.guilds.fetch(config.guildId);
  const itemOf = (roleId) => settings.items.find((item) => item.roleId === roleId) || null;
  const payload = (data) => ({ ...data, allowedMentions: { parse: [] } });
  const record = (label, order, reason, detail = {}) => logs?.moderation({ label, targetId: order.user_id, actorId: client.user?.id || 'sistema', reason, detail: { pedido: order.id, ...detail } }).catch?.(() => {});

  function displayName(guild, item) {
    return guild?.roles?.cache?.get(item.roleId)?.name || item.name;
  }

  function panel(guild) {
    const open = ready();
    const embed = new EmbedBuilder().setColor(GOLD)
      .setTitle('🛒 RUSS │ LOJA DE CARGOS / ROLE SHOP')
      .setDescription([
        '🇧🇷 Cargos especiais para a comunidade. Escolha um abaixo e pague por **PIX**: o cargo é entregue automaticamente quando o pagamento for confirmado.',
        '🇺🇸 Special roles for the community. Pick one below and pay by **PIX**: the role is delivered automatically once payment is confirmed.',
        '',
        `**Estado da loja / Shop status:** ${open ? '🟢 Aberta / Open' : '🔴 Fechada / Closed'}`,
        '💳 Pagamento via Mercado Pago • valores em reais (US$ é só referência).',
      ].join('\n'));
    for (const item of settings.items) embed.addFields({ name: `🎖️ ${clip(displayName(guild, item), 240)}`, value: `<@&${item.roleId}>\n${priceLine(item)}` });
    const menu = new StringSelectMenuBuilder().setCustomId('shop:pick').setPlaceholder('Escolha um cargo / Pick a role').setDisabled(!open)
      .addOptions(settings.items.map((item) => ({ label: clip(displayName(guild, item), 100), description: clip(`${brl(item.cents)}${item.usd ? ` • ${usd(item.usd)}` : ''}`, 100), value: item.roleId })));
    const mine = new ButtonBuilder().setCustomId('shop:mine').setLabel('Meus pedidos').setEmoji('🧾').setStyle(ButtonStyle.Secondary);
    return payload({ embeds: [embed], components: [new ActionRowBuilder().addComponents(menu), new ActionRowBuilder().addComponents(mine)] });
  }

  function problemWith(guild, member, item) {
    if (!ready()) return 'A loja está fechada no momento. / The shop is closed right now.';
    const role = guild.roles.cache.get(item.roleId);
    if (!role) return 'Esse cargo não está disponível agora. Avise a Staff.';
    const top = guild.members.me?.roles?.highest?.position ?? -1;
    if (role.managed || role.position >= top) return 'Esse cargo não pode ser entregue pelo bot agora. Avise a Staff.';
    const risky = DANGEROUS.filter(([, flag]) => role.permissions?.has(flag)).map(([name]) => name);
    if (risky.length) return 'Esse cargo tem permissões administrativas e não pode ser vendido. Avise a Staff.';
    if (member.roles.cache.has(item.roleId)) return 'Você já tem esse cargo. / You already have this role.';
    if (store.activePunishment('jail', member.id)) return 'Compras ficam indisponíveis durante uma prisão ativa.';
    return null;
  }

  function orderMessage(order, { qr = null, note = null } = {}) {
    const embed = new EmbedBuilder().setColor(GOLD).setTitle(`💳 Pedido #${order.id} • PIX`)
      .setDescription([
        `🎖️ **${clip(order.item_name, 200)}**`,
        `💰 **${brl(order.amount_cents)}**`,
        order.expires_at ? `⏳ Expira ${stamp(order.expires_at)}` : '',
        '',
        '🇧🇷 Copie o código **PIX copia e cola** abaixo (ou leia o QR code) e pague no app do seu banco. Depois toque em **Já paguei**.',
        '🇺🇸 Copy the **PIX copy-and-paste** code below (or scan the QR code), pay in your bank app, then tap **Já paguei**.',
        '',
        order.pix_code ? `\`\`\`${order.pix_code}\`\`\`` : '',
        note ? `\n${note}` : '',
      ].filter((line) => line !== '').join('\n'));
    const buttons = [
      new ButtonBuilder().setCustomId(`shop:check:${order.id}`).setLabel('Já paguei').setEmoji('✅').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`shop:cancel:${order.id}`).setLabel('Cancelar').setEmoji('✖️').setStyle(ButtonStyle.Secondary),
    ];
    if (order.ticket_url) buttons.push(new ButtonBuilder().setLabel('Abrir no Mercado Pago').setURL(order.ticket_url).setStyle(ButtonStyle.Link));
    const files = [];
    if (qr) {
      files.push(new AttachmentBuilder(qr, { name: 'pix.png' }));
      embed.setImage('attachment://pix.png');
    }
    return payload({ embeds: [embed], components: [new ActionRowBuilder().addComponents(...buttons)], files, attachments: [] });
  }

  async function deliver(order) {
    const guild = await guildOf();
    const member = await guild.members.cache.get(order.user_id) || await guild.members.fetch(order.user_id).catch(() => null);
    if (!member) {
      if (!warned.has(`away${order.id}`)) {
        warned.add(`away${order.id}`);
        await record('Loja: pago, membro fora do servidor', order, 'O cargo será entregue quando ele voltar (ou resolva manualmente).');
      }
      return false;
    }
    if (!guild.roles.cache.get(order.role_id)) {
      store.flagOrder(order.id, 'cargo não existe mais');
      await record('Loja: pago, cargo inexistente', order, 'A Staff precisa resolver este pedido.');
      return false;
    }
    try {
      await member.roles.add(order.role_id, `Loja • pedido #${order.id}`);
    } catch (error) {
      log.warn(`Loja: entrega do pedido ${order.id} adiada:`, error);
      if (!warned.has(`fail${order.id}`)) {
        warned.add(`fail${order.id}`);
        await record('Loja: pago, entrega falhou', order, clip(error.message || error, 200));
      }
      return false;
    }
    store.markOrderDelivered(order.id);
    await record('Loja: cargo entregue', order, null, { cargo: order.role_id, valor: brl(order.amount_cents) });
    return true;
  }

  async function check(order) {
    if (order.state === 'paid') {
      await deliver(order);
      return store.orderById(order.id);
    }
    if (order.state !== 'pending' || !order.payment_id) return order;
    let payment;
    try {
      payment = await mp.getPayment(order.payment_id);
    } catch (error) {
      log.warn(`Loja: pedido ${order.id} não consultado:`, error);
      return order;
    }
    if (payment.reference !== order.reference || payment.id !== String(order.payment_id)) {
      store.flagOrder(order.id, 'dados do pagamento não conferem com o pedido');
      await record('Loja: pagamento não confere', order, 'Referência ou ID divergente.');
    } else if (payment.status === 'approved') {
      if (payment.amountCents !== order.amount_cents || (payment.currency && payment.currency !== 'BRL')) {
        store.flagOrder(order.id, `valor aprovado diferente do pedido (${payment.amountCents} ${payment.currency || ''})`);
        await record('Loja: valor não confere', order, 'Nenhum cargo foi entregue.');
      } else if (store.claimOrderPaid(order.id)) {
        await deliver(store.orderById(order.id));
      }
    } else if (['cancelled', 'rejected'].includes(payment.status)) {
      store.closeOrder(order.id, payment.statusDetail === 'expired' ? 'expired' : 'rejected', `Mercado Pago: ${payment.status}/${payment.statusDetail}`);
    } else if (['refunded', 'charged_back'].includes(payment.status)) {
      store.closeOrder(order.id, 'rejected', `Mercado Pago: ${payment.status}`);
    } else if (order.expires_at && now() > order.expires_at + GRACE_MS) {
      store.closeOrder(order.id, 'expired', 'Prazo do PIX terminou sem pagamento.');
    }
    return store.orderById(order.id);
  }

  async function sweep() {
    if (sweeping || !mp.enabled) return;
    sweeping = true;
    try {
      for (const order of store.pendingOrders()) await check(order);
      for (const order of store.paidOrders()) await deliver(order);
    } finally {
      sweeping = false;
    }
  }

  async function startPayment(interaction, item) {
    const guild = await guildOf();
    const member = interaction.member?.roles?.cache ? interaction.member : await guild.members.fetch(interaction.user.id);
    const problem = problemWith(guild, member, item);
    if (problem) return interaction.editReply(payload({ content: problem, embeds: [], components: [], files: [], attachments: [] }));
    const open = store.openOrder(interaction.user.id);
    if (open) return interaction.editReply(orderMessage(open, { note: '⚠️ Você já tem um pedido em aberto. Pague ou cancele esse antes de abrir outro.' }));
    const reference = uuid();
    const expiresAt = minutes ? now() + minutes * 60_000 : null;
    const order = store.createOrder({ reference, userId: interaction.user.id, roleId: item.roleId, itemName: displayName(guild, item), amountCents: item.cents, expiresAt });
    if (!order) return interaction.editReply(payload({ content: 'Você já tem um pedido em aberto.', embeds: [], components: [], files: [], attachments: [] }));
    let payment;
    try {
      payment = await mp.createPix({ cents: order.amount_cents, description: `Cargo ${order.item_name}`.slice(0, 200), email: settings.payerEmail, reference, expiresAt });
      if (!payment.id || !payment.pixCode || payment.amountCents !== order.amount_cents) throw new Error('resposta do Mercado Pago incompleta');
    } catch (error) {
      store.closeOrder(order.id, 'failed', clip(error.message || error, 200));
      log.error('Loja: PIX não gerado:', error);
      return interaction.editReply(payload({ content: 'Não consegui gerar o PIX agora. Tente de novo em instantes ou chame a Staff.', embeds: [], components: [], files: [], attachments: [] }));
    }
    store.attachPayment(order.id, { paymentId: payment.id, pixCode: payment.pixCode, ticketUrl: payment.ticketUrl, expiresAt: payment.expiresAt });
    const qr = payment.qrBase64 ? Buffer.from(payment.qrBase64, 'base64') : null;
    return interaction.editReply(orderMessage(store.orderById(order.id), { qr: qr?.length ? qr : null }));
  }

  function statusLine(order) {
    return `#${order.id} • ${clip(order.item_name, 50)} • ${brl(order.amount_cents)} • ${STATES[order.state] || order.state}`;
  }

  async function onSelect(interaction) {
    await interaction.deferReply({ flags: EPHEMERAL });
    const item = itemOf(interaction.values[0]);
    if (!item) return interaction.editReply({ content: 'Item inválido.' });
    const guild = await guildOf();
    const member = interaction.member?.roles?.cache ? interaction.member : await guild.members.fetch(interaction.user.id);
    const problem = problemWith(guild, member, item);
    if (problem) return interaction.editReply({ content: problem });
    const embed = new EmbedBuilder().setColor(GOLD).setTitle('🛒 Confirmar compra / Confirm purchase')
      .setDescription([
        `🎖️ **${clip(displayName(guild, item), 200)}**`,
        `💰 ${priceLine(item)}`,
        '',
        '🇧🇷 Ao continuar, será gerado um PIX de pagamento único. O cargo é entregue pelo bot após a confirmação do Mercado Pago. Compras são pessoais e não podem ser transferidas.',
        '🇺🇸 Continuing generates a one-time PIX payment. The bot delivers the role after Mercado Pago confirms it. Purchases are personal and non-transferable.',
      ].join('\n'));
    const pay = new ButtonBuilder().setCustomId(`shop:pay:${item.roleId}`).setLabel('Gerar PIX').setEmoji('💳').setStyle(ButtonStyle.Success);
    return interaction.editReply(payload({ embeds: [embed], components: [new ActionRowBuilder().addComponents(pay)] }));
  }

  async function onButton(interaction) {
    const [, action, arg] = interaction.customId.split(':');
    if (action === 'mine') {
      await interaction.deferReply({ flags: EPHEMERAL });
      const orders = store.recentOrders(interaction.user.id, 10);
      return interaction.editReply(payload({ content: orders.length ? orders.map(statusLine).join('\n') : 'Você ainda não tem pedidos.' }));
    }
    await interaction.deferUpdate();
    if (action === 'pay') {
      const item = itemOf(arg);
      if (!item) return interaction.editReply(payload({ content: 'Item inválido.', embeds: [], components: [] }));
      return startPayment(interaction, item);
    }
    const order = store.orderById(Number(arg));
    if (!order || order.user_id !== interaction.user.id) return interaction.editReply(payload({ content: 'Pedido não encontrado.', embeds: [], components: [], files: [], attachments: [] }));
    if (action === 'check') {
      const updated = await check(order);
      if (updated.state === 'pending') return interaction.editReply(orderMessage(updated, { note: '⏳ Pagamento ainda não confirmado. Pode levar alguns instantes depois de pagar.' }));
      const done = updated.state === 'delivered';
      const embed = new EmbedBuilder().setColor(done ? GREEN : updated.state === 'paid' ? GOLD : RED)
        .setTitle(done ? '✅ Cargo entregue!' : `Pedido #${updated.id}`)
        .setDescription(done ? `Você recebeu **${clip(updated.item_name, 200)}**. Obrigado!` : `Estado: **${STATES[updated.state] || updated.state}**${updated.state === 'paid' ? '. O pagamento foi confirmado e a entrega está sendo concluída.' : updated.state === 'review' ? '. A Staff vai conferir o pedido.' : '.'}`);
      return interaction.editReply(payload({ embeds: [embed], components: [], files: [], attachments: [] }));
    }
    if (action === 'cancel') {
      if (order.state !== 'pending') return interaction.editReply(payload({ content: `Esse pedido está: ${STATES[order.state] || order.state}.`, embeds: [], components: [], files: [], attachments: [] }));
      try {
        const result = order.payment_id ? await mp.cancelPayment(order.payment_id) : { status: 'cancelled' };
        if (!['cancelled', 'rejected'].includes(result.status)) throw new Error(`status ${result.status}`);
      } catch (error) {
        log.warn(`Loja: cancelamento do pedido ${order.id} recusado:`, error);
        return interaction.editReply(orderMessage(order, { note: '⚠️ Não consegui cancelar este PIX agora. Se você não for pagar, aguarde ele expirar. Se pagar, o cargo é entregue normalmente.' }));
      }
      store.closeOrder(order.id, 'cancelled', 'Cancelado pelo membro.');
      return interaction.editReply(payload({ content: 'Pedido cancelado. Nada foi cobrado.', embeds: [], components: [], files: [], attachments: [] }));
    }
    return null;
  }

  async function onCommand(interaction) {
    await interaction.deferReply({ flags: EPHEMERAL });
    if (!(await isStaff(interaction.user.id))) return interaction.editReply({ content: 'Somente a Staff pode usar isso.' });
    if (interaction.commandName === 'shop-orders') {
      const user = interaction.options.getUser('member');
      const orders = store.recentOrders(user?.id || null, 15);
      const lines = orders.map((order) => `${statusLine(order)} • <@${order.user_id}> • ${stamp(order.created_at)}${order.note ? ` • ${clip(order.note, 80)}` : ''}`);
      return interaction.editReply(payload({ content: clip(lines.length ? lines.join('\n') : 'Nenhum pedido.', 1950) }));
    }
    const guild = await guildOf();
    const target = interaction.options.getChannel('channel') || interaction.channel;
    const channel = target?.send ? target : await client.channels.fetch(target?.id).catch(() => null);
    if (!channel?.send || channel.guildId !== config.guildId) return interaction.editReply({ content: 'Canal inválido.' });
    const body = panel(guild);
    let message = null;
    if (store.getMeta('shop_panel_channel') === channel.id && store.getMeta('shop_panel_message')) message = await channel.messages.fetch(store.getMeta('shop_panel_message')).catch(() => null);
    if (message) await message.edit(body);
    else message = await channel.send(body);
    store.setMeta('shop_panel_channel', channel.id);
    store.setMeta('shop_panel_message', message.id);
    const warnings = [];
    if (!mp.enabled) warnings.push('MERCADOPAGO_ACCESS_TOKEN não configurado.');
    if (!settings.payerEmail) warnings.push('SHOP_PAYER_EMAIL não configurado.');
    for (const item of settings.items) {
      const problem = problemWith(guild, { id: '0', roles: { cache: new Map() } }, item);
      if (problem && !problem.startsWith('A loja está fechada')) warnings.push(`${displayName(guild, item)}: ${problem}`);
    }
    return interaction.editReply(payload({ content: `Painel publicado em <#${channel.id}>.${warnings.length ? `\n⚠️ ${warnings.join('\n⚠️ ')}` : ''}` }));
  }

  async function handle(interaction) {
    if (interaction.guildId !== config.guildId) return;
    if (interaction.isChatInputCommand?.() && COMMANDS.has(interaction.commandName)) return onCommand(interaction);
    if (interaction.isStringSelectMenu?.() && interaction.customId === 'shop:pick') return onSelect(interaction);
    if (interaction.isButton?.() && interaction.customId.startsWith('shop:')) return onButton(interaction);
    return null;
  }

  function attach() {
    client.on(Events.InteractionCreate, (interaction) => handle(interaction).catch((error) => {
      log.error('Loja:', error);
      const reply = { content: 'Algo deu errado. Tente de novo ou chame a Staff.', components: [], embeds: [], files: [], attachments: [] };
      (interaction.deferred || interaction.replied ? interaction.editReply(reply) : interaction.reply({ ...reply, flags: EPHEMERAL })).catch(() => {});
    }));
  }

  function start() {
    if (!mp.enabled) return;
    sweep().catch((error) => log.error('Loja:', error));
    timer = setInterval(() => sweep().catch((error) => log.error('Loja:', error)), SWEEP_MS);
    timer.unref?.();
  }

  return { handle, attach, start, stop: () => clearInterval(timer), sweep, check, panel, ready };
}

module.exports = { createShop, COMMANDS };
