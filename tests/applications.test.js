const test = require('node:test');
const assert = require('node:assert/strict');
const { createAccess } = require('../src/access');
const { createApplications, parseQuestions, questionsToText, parseQuickQuestions } = require('../src/applications');
const { makeClient, makeInteraction, makeMember } = require('./discord-fakes');
const { makeEnv, silent } = require('./helpers');

const MANAGER = '1583916581761851473';
const ADULT = '1581528118122782790';
const OWNERS = '1578242031212560464';
const MEMBER_ROLE = '1576437682911977633';
const MOD_ROLE = '1590000000000000001';
const DENIED_ROLE = '1590000000000000002';
const PENDING = '1590000000000000011';
const ACCEPTED = '1590000000000000012';
const DENIEDCH = '1590000000000000013';
const PANELCH = '1590000000000000014';

function build({ env: extraEnv = {} } = {}) {
  const env = makeEnv({ env: extraEnv });
  const members = new Map();
  const base = makeClient(members);
  const original = base.client.channels.fetch;
  base.client.channels.fetch = async (id) => {
    const channel = await original(id);
    channel.guildId = env.config.guildId;
    return channel;
  };
  const dms = {};
  const people = new Map();
  base.client.users.fetch = async (id) => people.get(id)?.user || null;
  let clock = 5_000_000;
  const access = createAccess({ config: env.config, store: env.store });
  const apps = createApplications({ client: base.client, config: env.config, store: env.store, access, isStaff: async () => false, log: silent, now: () => clock });
  const person = (id, roles = []) => {
    const member = makeMember(id, roles);
    dms[id] = [];
    member.user.send = async (payload) => { dms[id].push(payload); };
    member.user.tag = `user${id}`;
    members.set(id, member);
    people.set(id, member);
    return member;
  };
  const configure = (extra = {}) => apps.upsertForm({ key: 'staff', pendingChannelId: PENDING, acceptedChannelId: ACCEPTED, deniedChannelId: DENIEDCH, acceptedRoleIds: [MOD_ROLE], deniedRoleIds: [DENIED_ROLE], type: 'dm', ...extra });
  return { ...env, ...base, members, access, apps, person, dms, configure, tick: (ms) => { clock += ms; } };
}

const click = (member, customId, extra = {}) => makeInteraction({ userId: member.id, extra: { member, user: member.user, customId, ...extra } });
const dmFrom = (member, content) => ({ guild: null, author: member.user, content });
const textOf = (payload) => (payload?.embeds?.[0]?.toJSON?.().description || payload?.content || String(payload));

test('candidaturas: padrões trazem os textos do usuário, 5 perguntas, cargos conhecidos e nenhum cargo inventado', () => {
  const env = build();
  const form = env.apps.findForm('staff');
  assert.equal(form.questions.length, 5);
  assert.equal(form.type, 'both');
  assert.deepEqual(form.requiredRoleIds, [ADULT]);
  assert.deepEqual(form.pingRoleIds, [OWNERS]);
  assert.deepEqual(form.removalRoleIds, [MEMBER_ROLE]);
  assert.deepEqual(form.acceptedRoleIds, []);
  assert.deepEqual(form.deniedRoleIds, []);
  assert.deepEqual(form.restrictedRoleIds, []);
  assert.match(form.acceptedMessage.description, /\{applicationName\}.*\{user\}/s);
  const payload = env.apps.panelPayload(env.apps.findPanel('staff'));
  assert.match(payload.embeds[0].toJSON().title, /APPLY HERE • CANDIDATE-SE AQUI/);
  const button = payload.components[0].toJSON().components[0];
  assert.equal(button.custom_id, 'app:start:staff');
  assert.equal(button.label, 'Apply • Candidatar-se');
});

test('candidaturas: elegibilidade por cargos restritos, exigidos, modo qualquer, fechada e sem canal', () => {
  const env = build();
  const adult = env.person('U1', [ADULT]);
  const plain = env.person('U2');
  const form = env.configure();
  assert.equal(env.apps.eligibility(form, adult, 'U1'), null);
  assert.match(env.apps.eligibility(form, plain, 'U2'), /precisa ter/);
  const restricted = env.apps.upsertForm({ key: 'staff', restrictedRoleIds: [MOD_ROLE, DENIED_ROLE], restrictedMatch: 'all', requiredRoleIds: [] });
  const both = env.person('U3', [MOD_ROLE, DENIED_ROLE]);
  const one = env.person('U4', [MOD_ROLE]);
  assert.match(env.apps.eligibility(restricted, both, 'U3'), /não pode se candidatar/);
  assert.equal(env.apps.eligibility(restricted, one, 'U4'), null);
  const any = env.apps.upsertForm({ key: 'staff', restrictedMatch: 'any' });
  assert.match(env.apps.eligibility(any, one, 'U4'), /não pode se candidatar/);
  const either = env.apps.upsertForm({ key: 'staff', restrictedRoleIds: [], requiredRoleIds: [MOD_ROLE, DENIED_ROLE], requiredMatch: 'any' });
  assert.equal(env.apps.eligibility(either, one, 'U4'), null);
  assert.match(env.apps.eligibility({ ...either, enabled: false }, one, 'U4'), /fechadas/);
  assert.match(env.apps.eligibility({ ...either, pendingChannelId: '' }, one, 'U4'), /não foi configurada/);
});

test('candidaturas: fluxo por DM com texto e múltipla escolha, envia ao canal pendente com botões e marca cargo', async () => {
  const env = build();
  const form = env.configure({ requiredRoleIds: [], questions: [{ type: 'text', text: 'Tempo?' }, { type: 'choice', text: 'Turno?', options: ['Manhã', 'Noite'] }, { type: 'text', text: 'Por quê?' }] });
  const user = env.person('U1');
  const start = click(user, `app:start:${form.key}`);
  await env.apps.onStart(start);
  assert.match(start.replies[0].content, /DM/);
  assert.equal(env.dms.U1.length, 2);
  assert.match(textOf(env.dms.U1[1]), /1 \/ 3/);

  await env.apps.onDirectMessage(dmFrom(user, 'x'.repeat(1001)));
  assert.match(env.dms.U1.at(-1), /longa demais/);
  await env.apps.onDirectMessage(dmFrom(user, 'Dez horas'));
  const menu = env.dms.U1.at(-1).components[0].toJSON().components[0];
  assert.equal(menu.custom_id, 'app:ch:staff:1');
  await env.apps.onDirectMessage(dmFrom(user, 'digitei em vez de escolher'));
  assert.equal(env.dms.U1.at(-1).components[0].toJSON().components[0].custom_id, 'app:ch:staff:1');
  const choice = click(user, 'app:ch:staff:1', { values: ['1'], update: async () => {}, channel: { send: async () => {} } });
  await env.apps.onChoice(choice);
  await env.apps.onDirectMessage(dmFrom(user, 'Quero ajudar'));

  const pending = env.channels.get(PENDING).sent;
  assert.equal(pending.length, 1);
  const embed = pending[0].payload.embeds[0].toJSON();
  assert.deepEqual(embed.fields.map((field) => field.value), ['Dez horas', 'Noite', 'Quero ajudar']);
  assert.match(embed.description, /Direct message/);
  assert.equal(pending[0].payload.content, `<@&${OWNERS}>`);
  assert.deepEqual(pending[0].payload.components[0].toJSON().components.map((button) => button.custom_id), ['app:acc:1', 'app:den:1']);
  assert.match(textOf(env.dms.U1.at(-1)), /Recebemos suas respostas/);
  assert.equal(env.store.getMeta('app_dm:U1'), null);

  const again = click(user, 'app:start:staff');
  await env.apps.onStart(again);
  assert.match(again.replies[0].content, /já tem uma candidatura/);
});

test('candidaturas: cancelar, DM fechada e sessão expirada', async () => {
  const env = build();
  const form = env.configure({ requiredRoleIds: [] });
  const user = env.person('U1');
  await env.apps.onStart(click(user, `app:start:${form.key}`));
  await env.apps.onDirectMessage(dmFrom(user, 'cancel'));
  assert.equal(env.store.getMeta('app_dm:U1'), null);
  assert.match(env.dms.U1.at(-1), /cancelada/);

  const closed = env.person('U2');
  closed.user.send = async () => { throw new Error('closed'); };
  const attempt = click(closed, 'app:start:staff');
  await env.apps.onStart(attempt);
  assert.match(attempt.replies[0].content, /DM/);
  assert.equal(env.store.getMeta('app_dm:U2'), null);

  const late = env.person('U3');
  await env.apps.onStart(click(late, 'app:start:staff'));
  env.tick(25 * 3_600_000);
  await env.apps.onDirectMessage(dmFrom(late, 'tarde'));
  assert.match(env.dms.U3.at(-1), /expirou/);
  assert.equal(env.channels.get(PENDING)?.sent.length || 0, 0);
});

async function submitOne(env, user, answers = ['a', 'b', 'c', 'd', 'e']) {
  await env.apps.onStart(click(user, 'app:start:staff'));
  for (const answer of answers) await env.apps.onDirectMessage(dmFrom(user, answer));
}

test('candidaturas: aprovar dá o cargo, remove os de remoção, avisa na DM com variáveis, move para o canal e trava segunda decisão', async () => {
  const env = build();
  env.configure({ requiredRoleIds: [], removalRoleIds: [MEMBER_ROLE] });
  const user = env.person('U1', [MEMBER_ROLE]);
  await submitOne(env, user);
  const reviewer = env.person('R1', [MANAGER]);
  const denied = click(env.person('X1'), 'app:acc:1');
  await env.apps.decide(denied, 'accept');
  assert.match(denied.replies[0].content, /Só a Staff/);

  const accept = click(reviewer, 'app:acc:1');
  await env.apps.decide(accept, 'accept');
  assert.match(accept.edits[0].content, /aprovada/);
  assert.deepEqual(user.log, [['add', [MOD_ROLE]], ['remove', [MEMBER_ROLE]]]);
  const dm = env.dms.U1.at(-1).embeds[0].toJSON();
  assert.match(dm.description, new RegExp(`foi aprovada por <@R1>`));
  assert.match(dm.description, /Staff Application/);
  assert.doesNotMatch(dm.description, /\{user\}|\{applicationName\}/);
  const original = env.channels.get(PENDING).sent[0].payload;
  assert.deepEqual(original.components, []);
  assert.match(original.embeds[0].toJSON().description, /Aprovada/);
  assert.equal(env.channels.get(ACCEPTED).sent.length, 1);
  assert.equal(env.store.getMeta('app_pending:U1:staff'), null);

  const second = click(reviewer, 'app:den:1');
  await env.apps.decide(second, 'deny');
  assert.match(second.replies[0].content, /já foi decidida/);
});

test('candidaturas: sem cargo de aprovado configurado não remove cargos; negar dá cargo de negado e vai ao canal de negadas', async () => {
  const env = build();
  env.configure({ requiredRoleIds: [], acceptedRoleIds: [], removalRoleIds: [MEMBER_ROLE] });
  const user = env.person('U1', [MEMBER_ROLE]);
  await submitOne(env, user);
  const reviewer = env.person('R1', [MANAGER]);
  const accept = click(reviewer, 'app:acc:1');
  await env.apps.decide(accept, 'accept');
  assert.match(accept.edits[0].content, /não removi os cargos/);
  assert.deepEqual(user.log, []);

  const other = env.person('U2', [MEMBER_ROLE]);
  await submitOne(env, other);
  const deny = click(reviewer, 'app:den:2');
  await env.apps.decide(deny, 'deny');
  assert.deepEqual(other.log, [['add', [DENIED_ROLE]]]);
  assert.match(env.dms.U2.at(-1).embeds[0].toJSON().description, /não foi aprovada/);
  assert.equal(env.channels.get(DENIEDCH).sent.length, 1);
});

test('candidaturas: falha de cargo e DM fechada são avisadas ao revisor sem travar a decisão', async () => {
  const env = build();
  env.configure({ requiredRoleIds: [] });
  const user = env.person('U1');
  await submitOne(env, user);
  user.roles.add = async () => { throw new Error('Missing Permissions'); };
  user.user.send = async () => { throw new Error('closed'); };
  const reviewer = env.person('R1', [MANAGER]);
  const accept = click(reviewer, 'app:acc:1');
  await env.apps.decide(accept, 'accept');
  assert.match(accept.edits[0].content, /Não consegui mudar os cargos/);
  assert.match(accept.edits[0].content, /DM fechada/);
  assert.equal(env.apps.submissions(5)[0].status, 'accepted');
});

test('candidaturas: respostas longas viram várias mensagens e só a primeira tem botões', async () => {
  const env = build();
  const questions = Array.from({ length: 15 }, (_, index) => ({ type: 'text', text: `Pergunta ${index + 1} ${'?'.repeat(200)}` }));
  env.configure({ requiredRoleIds: [], questions });
  const user = env.person('U1');
  await submitOne(env, user, Array.from({ length: 15 }, () => 'r'.repeat(1000)));
  const sent = env.channels.get(PENDING).sent;
  assert.ok(sent.length >= 3);
  assert.ok(sent[0].payload.components);
  assert.equal(sent[1].payload.components, undefined);
  for (const message of sent) {
    const total = message.payload.embeds.reduce((sum, embed) => { const json = embed.toJSON(); return sum + (json.title || '').length + (json.description || '').length + json.fields.reduce((acc, field) => acc + field.name.length + field.value.length, 0); }, 0);
    assert.ok(total <= 6000, `mensagem com ${total} caracteres`);
  }
});

function exchange(apps, { method = 'GET', path, body = {}, ip = '1.1.1.1' }) {
  const request = { method, headers: { 'x-forwarded-for': ip }, socket: {} };
  const out = { status: 0, headers: {}, body: '' };
  const response = { writeHead: (status, headers) => { out.status = status; out.headers = headers; }, end: (text) => { out.body = text; } };
  return apps.web.handle(request, response, new URL(`http://x${path}`), async () => Buffer.from(new URLSearchParams(body).toString())).then(() => out);
}

test('candidaturas: formulário na web por link pessoal, valida, envia, consome o link e respeita expiração', async () => {
  const env = build();
  const form = env.configure({ requiredRoleIds: [], type: 'web', questions: [{ type: 'text', text: 'Tempo?' }, { type: 'choice', text: 'Turno?', options: ['Manhã', 'Noite'] }] });
  const user = env.person('U1');
  const start = click(user, 'app:start:staff');
  await env.apps.onStart(start);
  const link = start.replies[0].components[0].toJSON().components[0];
  assert.match(link.url, /^https:\/\/russy\.example\.com\/apply\//);
  const path = new URL(link.url).pathname;

  const page = await exchange(env.apps, { path });
  assert.equal(page.status, 200);
  assert.match(page.body, /Tempo\?/);
  assert.match(page.headers['Content-Security-Policy'], /form-action 'self'/);
  assert.match(page.body, /<option>Noite<\/option>/);

  const bad = await exchange(env.apps, { method: 'POST', path, body: { q0: 'oi', q1: 'Madrugada' } });
  assert.equal(bad.status, 400);
  assert.match(bad.body, /Opção inválida/);
  const empty = await exchange(env.apps, { method: 'POST', path, body: { q0: '', q1: 'Noite' } });
  assert.equal(empty.status, 400);

  const ok = await exchange(env.apps, { method: 'POST', path, body: { q0: 'Dez horas', q1: 'Noite' } });
  assert.equal(ok.status, 200);
  assert.match(ok.body, /Candidatura enviada/);
  const sent = env.channels.get(PENDING).sent;
  assert.equal(sent.length, 1);
  assert.match(sent[0].payload.embeds[0].toJSON().description, /Website/);
  const gone = await exchange(env.apps, { path });
  assert.equal(gone.status, 410);
  assert.equal((await exchange(env.apps, { path: '/apply/curto' })).status, 404);

  const second = env.person('U2');
  const token = env.apps.createToken('U2', form.key);
  env.tick(61 * 60_000);
  assert.equal((await exchange(env.apps, { path: `/apply/${token}` })).status, 410);
  assert.ok(second);
});

test('candidaturas: web bloqueia quem já tem candidatura pendente e quem saiu do servidor', async () => {
  const env = build();
  env.configure({ requiredRoleIds: [], type: 'both' });
  const user = env.person('U1');
  const token = env.apps.createToken('U1', 'staff');
  env.store.setMeta('app_pending:U1:staff', '9');
  const blocked = await exchange(env.apps, { method: 'POST', path: `/apply/${token}`, body: { q0: 'a', q1: 'b', q2: 'c', q3: 'd', q4: 'e' } });
  assert.equal(blocked.status, 403);
  assert.match(blocked.body, /já tem uma candidatura/);
  env.store.setMeta('app_pending:U1:staff', null);
  env.members.delete('U1');
  const left = await exchange(env.apps, { method: 'POST', path: `/apply/${token}`, body: { q0: 'a', q1: 'b', q2: 'c', q3: 'd', q4: 'e' } });
  assert.equal(left.status, 403);
  assert.ok(user);
});

test('candidaturas: tipo "both" mostra DM e link; sem URL pública cai para DM; tipo web sem URL avisa', async () => {
  const env = build();
  env.configure({ requiredRoleIds: [], type: 'both' });
  const user = env.person('U1');
  const start = click(user, 'app:start:staff');
  await env.apps.onStart(start);
  const buttons = start.replies[0].components[0].toJSON().components;
  assert.equal(buttons[0].custom_id, 'app:dm:staff');
  assert.equal(buttons[1].style, 5);
  const viaDm = click(user, 'app:dm:staff');
  await env.apps.onDmButton(viaDm);
  assert.match(viaDm.replies[0].content, /DM/);

  env.config.publicUrl = null;
  const other = env.person('U2');
  const fallback = click(other, 'app:start:staff');
  await env.apps.onStart(fallback);
  assert.match(fallback.replies[0].content, /DM/);
  env.apps.upsertForm({ key: 'staff', type: 'web' });
  const third = env.person('U3');
  const none = click(third, 'app:start:staff');
  await env.apps.onStart(none);
  assert.match(none.replies[0].content, /PUBLIC_BASE_URL/);
});

function options(map) {
  const get = (name) => (name in map ? map[name] : null);
  return { getString: (name, required) => { const value = get(name); if (required && value === null) throw new Error(`falta ${name}`); return value; }, getBoolean: (name) => get(name), getChannel: (name, required) => { const value = get(name); if (required && !value) throw new Error(`falta ${name}`); return value; }, getRole: get };
}

test('candidaturas: comandos criam formulário e painel, fecham, listam e respeitam permissão', async () => {
  const env = build();
  const host = env.person('H1', [MANAGER]);
  const guest = env.person('G1');
  const denied = makeInteraction({ userId: 'G1', extra: { member: guest, commandName: 'apply-list', options: options({}) } });
  await env.apps.onCommand(denied);
  assert.match(denied.replies[0].content, /cargos autorizados/);

  const create = makeInteraction({ userId: 'H1', extra: { member: host, commandName: 'apply-create', options: options({
    key: 'dj', name: 'Candidatura DJ', questions: 'Qual seu estilo? | Tem equipamento? [Sim;Não]', pending_channel: { id: PENDING }, panel_channel: { id: PANELCH }, accepted_role: { id: MOD_ROLE }, title: 'Seja DJ',
  }) } });
  await env.apps.onCommand(create);
  assert.match(create.edits[0].content, /publicado em/);
  const form = env.apps.findForm('dj');
  assert.deepEqual(form.questions.map((question) => question.type), ['text', 'choice']);
  assert.deepEqual(form.acceptedRoleIds, [MOD_ROLE]);
  assert.equal(env.channels.get(PANELCH).sent.length, 1);
  assert.equal(env.channels.get(PANELCH).sent[0].payload.components[0].toJSON().components[0].custom_id, 'app:start:dj');

  const toggle = makeInteraction({ userId: 'H1', extra: { member: host, commandName: 'apply-toggle', options: options({ form: 'dj', open: false }) } });
  await env.apps.onCommand(toggle);
  assert.equal(env.apps.findForm('dj').enabled, false);
  const list = makeInteraction({ userId: 'H1', extra: { member: host, commandName: 'apply-list', options: options({}) } });
  await env.apps.onCommand(list);
  assert.match(list.edits[0].content, /dj/);
});

test('candidaturas: perguntas em texto, validação e apagar bloqueado com pendentes', async () => {
  const text = '[text]\nTempo?\n---\n[choice: A | B]\nTurno?\n---\nSem cabeçalho';
  const parsed = parseQuestions(text);
  assert.deepEqual(parsed.map((question) => question.type), ['text', 'choice', 'text']);
  assert.deepEqual(parsed[1].options, ['A', 'B']);
  assert.deepEqual(parseQuestions(questionsToText(parsed)), parsed);
  assert.deepEqual(parseQuickQuestions('Oi? | Pick [x;y]').map((question) => question.type), ['text', 'choice']);

  const env = build();
  assert.throws(() => env.apps.upsertForm({ key: 'xy', name: 'n', questions: [] }), /pelo menos 1 pergunta/);
  assert.throws(() => env.apps.upsertForm({ key: 'xy', name: 'n', questions: [{ type: 'choice', text: 'q', options: ['só'] }] }), /2 a 25 opções/);
  assert.throws(() => env.apps.upsertForm({ key: 'xy', name: 'n', questions: [{ type: 'text', text: 'q' }], acceptedRoleIds: ['abc'] }), /inválido/);
  assert.throws(() => env.apps.upsertPanel({ key: 'p1', formKeys: 'aa,bb,cc,dd,ee,ff' }), /até 5/);
  env.configure({ requiredRoleIds: [] });
  const user = env.person('U1');
  await submitOne(env, user);
  assert.match(env.apps.removeForm('staff'), /pendente/);
});

test('candidaturas: rota /apply/ pelo servidor HTTP real envia o formulário', async () => {
  const { createWebServer } = require('../src/web/server');
  const env = build();
  env.configure({ requiredRoleIds: [], type: 'web', questions: [{ type: 'text', text: 'Tempo?' }] });
  env.person('U1');
  env.config.port = 0;
  const web = createWebServer({ apply: env.apps.web, config: env.config, oauth: env.oauth, store: env.store, providers: env.providers, log: silent, onDeauthorized: async () => {} });
  await web.listen();
  try {
    const base = `http://127.0.0.1:${web.server.address().port}`;
    const token = env.apps.createToken('U1', 'staff');
    const page = await fetch(`${base}/apply/${token}`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /form-action 'self'/);
    assert.match(await page.text(), /Tempo\?/);
    const sent = await fetch(`${base}/apply/${token}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'q0=Dez+horas' });
    assert.equal(sent.status, 200);
    assert.equal(env.channels.get(PENDING).sent.length, 1);
    assert.equal((await fetch(`${base}/apply/${token}`)).status, 410);
  } finally { await web.close(); }
});
