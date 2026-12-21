const test = require('node:test');
const assert = require('node:assert/strict');
const { PermissionFlagsBits } = require('discord.js');
const { createShop } = require('../src/shop');
const { createMercadoPago, brasiliaTime } = require('../src/integrations/mercadopago');
const { makeEnv, silent } = require('./helpers');

const ROLE = '1576761466059755631';
const ROLE2 = '1576761478848192672';

function build({ env = {}, mpOverrides = {}, roleExtra = {}, hasRole = false } = {}) {
  const clock = { now: 3_000_000_000 };
  const parts = makeEnv({ clock: () => clock.now, env: { MERCADOPAGO_ACCESS_TOKEN: 'APP_USR-token-secret-123456', SHOP_PAYER_EMAIL: 'loja@russ.example', ...env } });
  const roles = new Map([
    [ROLE, { id: ROLE, name: 'O Jazigo', position: 10, managed: false, permissions: { has: () => false }, ...roleExtra }],
    [ROLE2, { id: ROLE2, name: 'Sinfonia', position: 11, managed: false, permissions: { has: () => false } }],
  ]);
  const gives = [];
  const logsSent = [];
  const makeMember = (id, ids = []) => {
    const member = {
      id, roles: {
        cache: new Map(ids.map((role) => [role, roles.get(role)])),
        add: async (role, reason) => { if (member.failAdd) throw new Error('Missing Permissions'); gives.push([id, role, reason]); member.roles.cache.set(role, roles.get(role)); },
      },
    };
    return member;
  };
  const members = new Map([['U1', makeMember('U1', hasRole ? [ROLE] : [])], ['U2', makeMember('U2')]]);
  const guild = {
    id: 'G', roles: { cache: roles },
    members: { cache: members, me: { roles: { highest: { position: 50 } } }, fetch: async (id) => { if (!members.has(id)) throw new Error('Unknown'); return members.get(id); } },
  };
  const handlers = [];
  const client = { user: { id: 'BOT' }, guilds: { cache: new Map([['G', guild]]) }, channels: { fetch: async (id) => channels.get(id) || null }, on: (event, handler) => handlers.push(handler) };
  const sentPanels = [];
  const channels = new Map([['SHOPCH', {
    id: 'SHOPCH', guildId: 'G',
    send: async (body) => { const message = { id: `P${sentPanels.length + 1}`, edit: async (next) => sentPanels.push(['edit', next]) }; sentPanels.push(['send', body]); channels.get('SHOPCH').msgs.set(message.id, message); return message; },
    msgs: new Map(),
    messages: { fetch: async (id) => { const found = channels.get('SHOPCH').msgs.get(id); if (!found) throw new Error('Unknown Message'); return found; } },
  }]]);
  const payments = new Map();
  const created = [];
  let counter = 0;
  const mp = {
    enabled: Boolean(parts.config.shop.accessToken),
    createPix: async (args) => {
      if (mp.failCreate) throw new Error('MP fora do ar');
      counter += 1;
      created.push(args);
      const payment = { id: `PAY${counter}`, status: 'pending', statusDetail: 'pending_waiting_transfer', amountCents: args.cents, currency: 'BRL', reference: args.reference, pixCode: `00020126PIXCODE${counter}`, qrBase64: Buffer.from('png').toString('base64'), ticketUrl: 'https://www.mercadopago.com.br/ticket/1', expiresAt: args.expiresAt };
      payments.set(payment.id, payment);
      return payment;
    },
    getPayment: async (id) => { if (mp.failGet) throw new Error('rede'); return payments.get(id); },
    cancelPayment: async (id) => { if (mp.failCancel) throw new Error('recusado'); payments.get(id).status = 'cancelled'; return payments.get(id); },
    ...mpOverrides,
  };
  const staff = new Set(['STAFFER']);
  const shop = createShop({
    client, config: parts.config, store: parts.store, mp, isStaff: async (id) => staff.has(id),
    logs: { moderation: async (entry) => { logsSent.push(entry); } }, log: silent, now: () => clock.now, uuid: (() => { let n = 0; return () => `ref-${n += 1}`; })(),
  });
  const interactionBase = (userId, extra) => {
    const replies = [];
    return {
      guildId: 'G', user: { id: userId }, member: members.get(userId), replies,
      deferReply: async (options) => replies.push(['defer', options]), deferUpdate: async () => replies.push(['deferUpdate']),
      editReply: async (body) => { replies.push(['edit', body]); return body; }, reply: async (body) => replies.push(['reply', body]),
      isChatInputCommand: () => false, isStringSelectMenu: () => false, isButton: () => false, ...extra,
    };
  };
  const select = (userId, roleId) => interactionBase(userId, { isStringSelectMenu: () => true, customId: 'shop:pick', values: [roleId] });
  const press = (userId, customId) => interactionBase(userId, { isButton: () => true, customId });
  const command = (userId, name, options = {}) => interactionBase(userId, { isChatInputCommand: () => true, commandName: name, channel: channels.get('SHOPCH'), options: { getChannel: () => options.channel || null, getUser: () => options.user || null } });
  const last = (interaction) => interaction.replies.filter((entry) => entry[0] === 'edit').at(-1)[1];
  return { ...parts, shop, mp, guild, members, roles, gives, logsSent, clock, created, payments, select, press, command, last, sentPanels, channels, handlers };
}

const embedText = (body) => body.embeds?.[0]?.data?.description || '';

async function buy(env, userId = 'U1', roleId = ROLE) {
  await env.shop.handle(env.select(userId, roleId));
  const pay = env.press(userId, `shop:pay:${roleId}`);
  await env.shop.handle(pay);
  return pay;
}

test('config: cinco cargos padrão com preço em centavos e US$ de referência', () => {
  const env = build();
  assert.deepEqual(env.config.shop.items.map((item) => [item.roleId, item.cents, item.usd]), [
    ['1576761534183383050', 100000, 176.13], ['1576761513891602563', 50000, 88.7], ['1576761491305009272', 35000, 61.65], ['1576761478848192672', 20000, 35.23], ['1576761466059755631', 15000, 26.42],
  ]);
});

test('config: SHOP_ITEMS substitui os padrões e descarta itens inválidos', () => {
  const env = build({ env: { SHOP_ITEMS: JSON.stringify([{ roleId: '12345678', name: 'Teste', brl: 9.9 }, { roleId: 'x', brl: 5 }, { roleId: '87654321', brl: -1 }]) } });
  assert.deepEqual(env.config.shop.items.map((item) => [item.roleId, item.cents]), [['12345678', 990]]);
});

test('painel: mostra os cargos com preços e fica fechado sem token ou sem e-mail do pagador', () => {
  const open = build();
  const body = open.shop.panel(open.guild);
  assert.match(body.embeds[0].data.description, /🟢 Aberta/);
  assert.equal(body.embeds[0].data.fields.length, 5);
  assert.match(body.embeds[0].data.fields[0].value, /R\$\s?1\.000,00/);
  assert.match(body.embeds[0].data.fields[0].value, /US\$ 176\.13/);
  assert.equal(body.components[0].components[0].data.disabled, false);
  assert.deepEqual(body.allowedMentions, { parse: [] });
  for (const env of [build({ env: { MERCADOPAGO_ACCESS_TOKEN: '' } }), build({ env: { SHOP_PAYER_EMAIL: '' } })]) {
    const closed = env.shop.panel(env.guild);
    assert.match(closed.embeds[0].data.description, /🔴 Fechada/);
    assert.equal(closed.components[0].components[0].data.disabled, true);
  }
});

test('compra: selecionar mostra confirmação e Gerar PIX cria pedido, cobra o valor certo e entrega o código e o QR', async () => {
  const env = build();
  const selected = env.select('U1', ROLE);
  await env.shop.handle(selected);
  assert.equal(env.created.length, 0);
  assert.match(embedText(env.last(selected)), /R\$\s?150,00/);
  const pay = env.press('U1', `shop:pay:${ROLE}`);
  await env.shop.handle(pay);
  assert.equal(env.created.length, 1);
  assert.equal(env.created[0].cents, 15000);
  assert.equal(env.created[0].email, 'loja@russy.example'.replace('russy', 'russ'));
  assert.equal(env.created[0].reference, 'ref-1');
  const order = env.store.openOrder('U1');
  assert.equal(order.payment_id, 'PAY1');
  assert.equal(order.amount_cents, 15000);
  assert.equal(order.role_id, ROLE);
  const body = env.last(pay);
  assert.match(embedText(body), /00020126PIXCODE1/);
  assert.equal(body.files.length, 1);
  assert.ok(body.components[0].components.some((button) => button.data.url === 'https://www.mercadopago.com.br/ticket/1'));
  assert.deepEqual(body.allowedMentions, { parse: [] });
  assert.equal(env.gives.length, 0);
});

test('compra: PIX expira em 30 minutos por padrão e SHOP_PIX_MINUTES=0 omite o prazo', async () => {
  const env = build();
  await buy(env);
  assert.equal(env.created[0].expiresAt, env.clock.now + 30 * 60_000);
  const none = build({ env: { SHOP_PIX_MINUTES: '0' } });
  await buy(none);
  assert.equal(none.created[0].expiresAt, null);
  const short = build({ env: { SHOP_PIX_MINUTES: '5' } });
  await buy(short);
  assert.equal(short.created[0].expiresAt, short.clock.now + 30 * 60_000);
});

test('entrega: pagamento aprovado com valor e referência corretos entrega o cargo uma única vez', async () => {
  const env = build();
  await buy(env);
  env.payments.get('PAY1').status = 'approved';
  const check = env.press('U1', 'shop:check:1');
  await env.shop.handle(check);
  assert.deepEqual(env.gives, [['U1', ROLE, 'Loja • pedido #1']]);
  assert.equal(env.store.orderById(1).state, 'delivered');
  assert.match(embedText(env.last(check)), /Você recebeu/);
  await env.shop.handle(env.press('U1', 'shop:check:1'));
  await env.shop.sweep();
  assert.equal(env.gives.length, 1);
  assert.ok(env.logsSent.some((entry) => entry.label === 'Loja: cargo entregue'));
});

test('entrega: duas verificações simultâneas entregam uma vez só', async () => {
  const env = build();
  await buy(env);
  env.payments.get('PAY1').status = 'approved';
  await Promise.all([env.shop.handle(env.press('U1', 'shop:check:1')), env.shop.handle(env.press('U1', 'shop:check:1')), env.shop.sweep()]);
  assert.equal(env.gives.length, 1);
});

test('pagamento pendente não entrega e informa que ainda não foi confirmado', async () => {
  const env = build();
  await buy(env);
  const check = env.press('U1', 'shop:check:1');
  await env.shop.handle(check);
  assert.match(embedText(env.last(check)), /ainda não confirmado/);
  assert.equal(env.gives.length, 0);
  assert.equal(env.store.orderById(1).state, 'pending');
});

test('segurança: aprovado com valor diferente, moeda diferente ou referência diferente vai para revisão e não entrega', async () => {
  for (const change of [{ amountCents: 100 }, { currency: 'USD' }, { reference: 'outra' }]) {
    const env = build();
    await buy(env);
    Object.assign(env.payments.get('PAY1'), { status: 'approved', ...change });
    await env.shop.handle(env.press('U1', 'shop:check:1'));
    assert.equal(env.gives.length, 0);
    assert.equal(env.store.orderById(1).state, 'review');
    assert.ok(env.logsSent.some((entry) => /Loja: (valor|pagamento) não confere/.test(entry.label)));
  }
});

test('segurança: ninguém consulta nem cancela o pedido de outra pessoa', async () => {
  const env = build();
  await buy(env);
  env.payments.get('PAY1').status = 'approved';
  const intruder = env.press('U2', 'shop:check:1');
  await env.shop.handle(intruder);
  assert.match(env.last(intruder).content, /não encontrado/);
  await env.shop.handle(env.press('U2', 'shop:cancel:1'));
  assert.equal(env.store.orderById(1).state, 'pending');
  assert.equal(env.gives.length, 0);
});

test('bloqueios: já tem o cargo, cargo com permissão administrativa, gerenciado, acima do bot, preso e loja fechada não geram pedido', async () => {
  const cases = [
    build({ hasRole: true }),
    build({ roleExtra: { permissions: { has: (flag) => flag === PermissionFlagsBits.Administrator } } }),
    build({ roleExtra: { managed: true } }),
    build({ roleExtra: { position: 80 } }),
    build({ env: { MERCADOPAGO_ACCESS_TOKEN: '' } }),
  ];
  for (const env of cases) {
    const select = env.select('U1', ROLE);
    await env.shop.handle(select);
    assert.ok(env.last(select).content, 'deveria recusar com mensagem');
    const pay = env.press('U1', `shop:pay:${ROLE}`);
    await env.shop.handle(pay);
    assert.equal(env.created.length, 0);
    assert.equal(env.store.openOrder('U1'), null);
  }
  const jailed = build();
  jailed.store.startPunishment({ kind: 'jail', userId: 'U1', reason: 'x', moderatorId: 'S' });
  const pay = jailed.press('U1', `shop:pay:${ROLE}`);
  await jailed.shop.handle(pay);
  assert.match(jailed.last(pay).content, /prisão ativa/);
  assert.equal(jailed.created.length, 0);
});

test('um pedido em aberto por pessoa: segundo Gerar PIX reapresenta o mesmo e não cobra de novo', async () => {
  const env = build();
  await buy(env);
  const second = env.press('U1', `shop:pay:${ROLE2}`);
  await env.shop.handle(second);
  assert.equal(env.created.length, 1);
  assert.match(embedText(env.last(second)), /pedido em aberto/);
  assert.match(embedText(env.last(second)), /PIXCODE1/);
});

test('falha ao gerar o PIX fecha o pedido como falho e permite tentar de novo', async () => {
  const env = build();
  env.mp.failCreate = true;
  const pay = await buy(env);
  assert.match(env.last(pay).content, /Não consegui gerar o PIX/);
  assert.equal(env.store.openOrder('U1'), null);
  assert.equal(env.store.orderById(1).state, 'failed');
  env.mp.failCreate = false;
  await env.shop.handle(env.press('U1', `shop:pay:${ROLE}`));
  assert.equal(env.store.openOrder('U1').payment_id, 'PAY1');
});

test('resposta incompleta do Mercado Pago (valor diferente) não deixa pedido aberto', async () => {
  const env = build();
  env.mp.createPix = async (args) => ({ id: 'X', status: 'pending', amountCents: args.cents + 1, pixCode: 'abc', reference: args.reference });
  await buy(env);
  assert.equal(env.store.openOrder('U1'), null);
  assert.equal(env.store.orderById(1).state, 'failed');
});

test('cancelar: só fecha o pedido se o Mercado Pago confirmar o cancelamento do PIX', async () => {
  const env = build();
  await buy(env);
  env.mp.failCancel = true;
  const refused = env.press('U1', 'shop:cancel:1');
  await env.shop.handle(refused);
  assert.match(embedText(env.last(refused)), /Não consegui cancelar/);
  assert.equal(env.store.orderById(1).state, 'pending');
  env.mp.failCancel = false;
  const ok = env.press('U1', 'shop:cancel:1');
  await env.shop.handle(ok);
  assert.match(env.last(ok).content, /cancelado/);
  assert.equal(env.store.orderById(1).state, 'cancelled');
  await env.shop.handle(env.press('U1', `shop:pay:${ROLE2}`));
  assert.equal(env.created.length, 2);
});

test('sweep: entrega sozinho quando o pagamento é aprovado sem o membro tocar em nada', async () => {
  const env = build();
  await buy(env);
  env.payments.get('PAY1').status = 'approved';
  await env.shop.sweep();
  assert.equal(env.gives.length, 1);
  assert.equal(env.store.orderById(1).state, 'delivered');
});

test('sweep: membro fora do servidor mantém o pedido pago e entrega quando ele voltar; falha de permissão é repetida', async () => {
  const env = build();
  await buy(env);
  env.payments.get('PAY1').status = 'approved';
  const member = env.members.get('U1');
  env.members.delete('U1');
  await env.shop.sweep();
  assert.equal(env.store.orderById(1).state, 'paid');
  assert.equal(env.gives.length, 0);
  assert.ok(env.logsSent.some((entry) => entry.label === 'Loja: pago, membro fora do servidor'));
  env.members.set('U1', member);
  member.failAdd = true;
  await env.shop.sweep();
  assert.equal(env.store.orderById(1).state, 'paid');
  assert.ok(env.logsSent.some((entry) => entry.label === 'Loja: pago, entrega falhou'));
  member.failAdd = false;
  await env.shop.sweep();
  assert.equal(env.store.orderById(1).state, 'delivered');
  assert.equal(env.gives.length, 1);
});

test('sweep: cargo apagado depois do pagamento vai para revisão com aviso à Staff', async () => {
  const env = build();
  await buy(env);
  env.payments.get('PAY1').status = 'approved';
  env.roles.delete(ROLE);
  await env.shop.sweep();
  assert.equal(env.store.orderById(1).state, 'review');
  assert.ok(env.logsSent.some((entry) => entry.label === 'Loja: pago, cargo inexistente'));
});

test('expiração: PIX vencido sem pagamento fecha como expirado depois da tolerância; cancelado ou recusado pelo MP também fecha', async () => {
  const env = build();
  await buy(env);
  env.clock.now += 35 * 60_000;
  await env.shop.sweep();
  assert.equal(env.store.orderById(1).state, 'pending');
  env.clock.now += 10 * 60_000;
  await env.shop.sweep();
  assert.equal(env.store.orderById(1).state, 'expired');
  await env.shop.handle(env.press('U1', `shop:pay:${ROLE}`));
  env.payments.get('PAY2').status = 'cancelled';
  env.payments.get('PAY2').statusDetail = 'expired';
  await env.shop.sweep();
  assert.equal(env.store.orderById(2).state, 'expired');
});

test('Mercado Pago fora do ar na consulta não perde o pedido', async () => {
  const env = build();
  await buy(env);
  env.mp.failGet = true;
  await env.shop.sweep();
  assert.equal(env.store.orderById(1).state, 'pending');
  env.mp.failGet = false;
  env.payments.get('PAY1').status = 'approved';
  await env.shop.sweep();
  assert.equal(env.store.orderById(1).state, 'delivered');
});

test('reinício: pedido pago e não entregue é entregue por uma nova instância', async () => {
  const env = build();
  await buy(env);
  env.payments.get('PAY1').status = 'approved';
  env.members.get('U1').failAdd = true;
  await env.shop.sweep();
  assert.equal(env.store.orderById(1).state, 'paid');
  env.members.get('U1').failAdd = false;
  const second = createShop({ client: { user: { id: 'BOT' }, guilds: { cache: new Map([['G', env.guild]]) }, on() {} }, config: env.config, store: env.store, mp: env.mp, isStaff: async () => true, logs: null, log: silent, now: () => env.clock.now });
  await second.sweep();
  assert.equal(env.store.orderById(1).state, 'delivered');
});

test('Meus pedidos lista só os do próprio membro', async () => {
  const env = build();
  await buy(env);
  const mine = env.press('U1', 'shop:mine');
  await env.shop.handle(mine);
  assert.match(env.last(mine).content, /#1/);
  const other = env.press('U2', 'shop:mine');
  await env.shop.handle(other);
  assert.match(env.last(other).content, /ainda não tem pedidos/);
});

test('comandos: só Staff; painel publica uma vez, edita nas próximas e avisa configuração faltando', async () => {
  const env = build({ env: { MERCADOPAGO_ACCESS_TOKEN: '', SHOP_PAYER_EMAIL: '' } });
  const denied = env.command('U2', 'shop-panel');
  await env.shop.handle(denied);
  assert.match(env.last(denied).content, /Somente a Staff/);
  assert.equal(env.sentPanels.length, 0);
  const first = env.command('STAFFER', 'shop-panel');
  await env.shop.handle(first);
  assert.equal(env.sentPanels[0][0], 'send');
  assert.match(env.last(first).content, /MERCADOPAGO_ACCESS_TOKEN/);
  assert.match(env.last(first).content, /SHOP_PAYER_EMAIL/);
  await env.shop.handle(env.command('STAFFER', 'shop-panel'));
  assert.equal(env.sentPanels[1][0], 'edit');
  assert.equal(env.store.getMeta('shop_panel_message'), 'P1');
});

test('loja-pedidos: Staff vê pedidos de todos e o filtro por membro funciona', async () => {
  const env = build();
  await buy(env, 'U1', ROLE);
  await buy(env, 'U2', ROLE2);
  const all = env.command('STAFFER', 'shop-orders');
  await env.shop.handle(all);
  assert.match(env.last(all).content, /<@U1>/);
  assert.match(env.last(all).content, /<@U2>/);
  const one = env.command('STAFFER', 'shop-orders', { user: { id: 'U2' } });
  await env.shop.handle(one);
  assert.doesNotMatch(env.last(one).content, /<@U1>/);
});

test('interação de outro servidor é ignorada', async () => {
  const env = build();
  const interaction = env.select('U1', ROLE);
  interaction.guildId = 'OUTRO';
  await env.shop.handle(interaction);
  assert.equal(interaction.replies.length, 0);
});

test('Mercado Pago: criar PIX envia valor, método pix, referência, e-mail, chave de idempotência e prazo com fuso -03:00', async () => {
  const sent = [];
  const routes = {
    'POST https://api.mercadopago.com/v1/payments': ({ options }) => {
      sent.push(options);
      return { status: 201, body: { id: 987, status: 'pending', status_detail: 'pending_waiting_transfer', transaction_amount: 150, currency_id: 'BRL', external_reference: 'ref-9', date_of_expiration: '2026-12-20T16:00:00.000-03:00', point_of_interaction: { transaction_data: { qr_code: '0002PIX', qr_code_base64: 'AAAA', ticket_url: 'https://www.mercadopago.com.br/payments/987/ticket' } } } };
    },
    'GET https://api.mercadopago.com/v1/payments/987': { body: { id: 987, status: 'approved', transaction_amount: 150, currency_id: 'BRL', external_reference: 'ref-9' } },
    'PUT https://api.mercadopago.com/v1/payments/987': { body: { id: 987, status: 'cancelled' } },
  };
  const env = makeEnv({ routes, env: { MERCADOPAGO_ACCESS_TOKEN: 'APP_USR-token-secret-123456' } });
  const mp = createMercadoPago(env.config, env.http);
  const at = Date.UTC(2026, 11, 20, 18, 30, 0);
  const pix = await mp.createPix({ cents: 15000, description: 'Cargo X', email: 'a@b.c', reference: 'ref-9', expiresAt: at });
  const body = JSON.parse(sent[0].body);
  assert.equal(body.transaction_amount, 150);
  assert.equal(body.payment_method_id, 'pix');
  assert.equal(body.external_reference, 'ref-9');
  assert.equal(body.payer.email, 'a@b.c');
  assert.equal(body.date_of_expiration, '2026-12-20T15:30:00.000-03:00');
  assert.equal(sent[0].headers['X-Idempotency-Key'], 'ref-9');
  assert.equal(sent[0].headers.Authorization, 'Bearer APP_USR-token-secret-123456');
  assert.deepEqual([pix.id, pix.status, pix.amountCents, pix.pixCode, pix.qrBase64], ['987', 'pending', 15000, '0002PIX', 'AAAA']);
  assert.equal(pix.ticketUrl, 'https://www.mercadopago.com.br/payments/987/ticket');
  assert.equal((await mp.getPayment('987')).status, 'approved');
  assert.equal((await mp.cancelPayment('987')).status, 'cancelled');
});

test('Mercado Pago: sem token fica desligado, URL de ticket não https é descartada e erro HTTP vira falha tratada', async () => {
  const off = makeEnv({ env: { MERCADOPAGO_ACCESS_TOKEN: '' } });
  assert.equal(createMercadoPago(off.config, off.http).enabled, false);
  const routes = {
    'POST https://api.mercadopago.com/v1/payments': { status: 400, body: { message: 'invalid email', cause: [{ code: 1 }] } },
    'GET https://api.mercadopago.com/v1/payments/5': { body: { id: 5, status: 'pending', point_of_interaction: { transaction_data: { ticket_url: 'http://inseguro' } } } },
  };
  const env = makeEnv({ routes, env: { MERCADOPAGO_ACCESS_TOKEN: 'APP_USR-token-secret-123456' } });
  const mp = createMercadoPago(env.config, env.http);
  await assert.rejects(mp.createPix({ cents: 100, description: 'x', email: 'bad', reference: 'r' }), (error) => error.name === 'ApiError');
  assert.equal((await mp.getPayment('5')).ticketUrl, null);
});

test('brasiliaTime converte para UTC-3 com milissegundos', () => {
  assert.equal(brasiliaTime(Date.UTC(2026, 0, 1, 2, 0, 0)), '2025-12-31T23:00:00.000-03:00');
});
