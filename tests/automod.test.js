const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PermissionFlagsBits } = require('discord.js');
const { createAutomod, parseLadder, validCpf } = require('../src/automod');
const { makeEnv, silent } = require('./helpers');

const DAY = 86_400_000;
const FAKE_CPF = '529.982.247-25';
const BAD_CPF = '529.982.247-26';

function build({ env = {}, staff = ['STAFFER'], dmClosed = false } = {}) {
  const clock = { now: 1_000_000_000_000 };
  const parts = makeEnv({ clock: () => clock.now, env: { AUTOMOD_WARNINGS: '0', ...env } });
  const punished = [];
  const punishments = {
    jail: async (actor, user, options) => { punished.push(['jail', actor, user, options]); return '🔒 preso'; },
    mute: async (actor, user, options) => { punished.push(['mute', actor, user, options]); return '🔇 mutado'; },
  };
  const logged = [];
  const logs = { moderation: async (entry) => { logged.push(entry); } };
  const dms = [];
  const client = { user: { id: 'BOTUSER' }, on() {}, users: { fetch: async (id) => ({ send: async (payload) => { if (dmClosed) throw new Error('Cannot send messages to this user'); dms.push({ id, ...payload }); } }) } };
  const automod = createAutomod({ client, config: parts.config, store: parts.store, punishments, isStaff: async (id) => staff.includes(id), logs, log: silent, now: () => clock.now });
  const guild = { id: parts.config.guildId, ownerId: 'OWNER', members: { fetch: async () => null } };
  let counter = 0;
  const post = (content, { userId = 'U1', roles = [], channel = {}, mentions = 0, canMentionAll = false, bot = false, channelId = 'CH' } = {}) => {
    counter += 1;
    const message = {
      id: `M${counter}`, guild, channelId, content, deleted: false, author: { id: userId, bot },
      channel: { id: channelId, nsfw: false, ...channel },
      member: { id: userId, user: { id: userId, bot }, roles: { cache: { has: (id) => roles.includes(id) } }, permissions: { has: (flag) => canMentionAll && flag === PermissionFlagsBits.MentionEveryone } },
      mentions: { users: { size: mentions } },
      delete: async () => { message.deleted = true; },
    };
    return message;
  };
  return { ...parts, automod, clock, punished, logged, post, dms };
}

test('mensagem normal não é tocada', async () => {
  const env = build();
  for (const text of ['bom dia pessoal', 'vou matar a aula hoje', 'vou te matar de rir', 'quem quer free nitro? kkk', 'olha https://discord.com/channels/1/2', 'meu id é 1578242031212560464', `cpf inválido ${BAD_CPF}`, 'https://youtube.com/watch?v=abc']) {
    const message = env.post(text);
    env.clock.now += 20_000;
    assert.equal(await env.automod.check(message), null, text);
    assert.equal(message.deleted, false);
  }
  assert.equal(env.punished.length, 0);
});

test('infração pesada apaga a mensagem e sobe a escada: mute 10m, mute 1h, prisão 6h, prisão 24h e fica em 24h', async () => {
  const env = build();
  const expected = [['mute', 10], ['mute', 60], ['jail', 360], ['jail', 1440], ['jail', 1440]];
  for (const [kind, minutes] of expected) {
    const message = env.post('seu n1gga imundo');
    const result = await env.automod.check(message);
    assert.equal(result.rule, 'hate');
    assert.equal(message.deleted, true);
    const last = env.punished.at(-1);
    assert.equal(last[0], kind);
    assert.equal(last[1], 'BOTUSER');
    assert.equal(last[2], 'U1');
    assert.equal(last[3].durationMs, minutes * 60_000);
    assert.equal(last[3].automated, true);
    assert.match(last[3].reason, /^AutoMod: discurso de ódio/);
  }
  assert.equal(env.punished.length, 5);
  assert.equal(env.store.listModActions(10).filter((item) => item.action === 'automod').length, 5);
  assert.equal(env.logged.length, 5);
  assert.match(env.logged[0].label, /AutoMod/);
});

test('infrações antigas saem da conta depois da janela de 30 dias', async () => {
  const env = build();
  await env.automod.check(env.post('seu nigger'));
  await env.automod.check(env.post('seu nigger'));
  env.clock.now += 31 * DAY;
  const result = await env.automod.check(env.post('seu nigger'));
  assert.equal(result.strikes, 1);
  assert.equal(env.punished.at(-1)[3].durationMs, 10 * 60_000);
});

test('regras: ameaça e incentivo ao suicídio começam em mute de 1h; golpe vai direto para prisão de 24h', async () => {
  const env = build();
  const cases = [
    ['vou te matar amanhã', 'threat', 'mute', 60],
    ['vai se matar seu lixo', 'selfharm', 'mute', 60, 'U2'],
    ['vou explodir a escola', 'threat', 'mute', 60, 'U3'],
    ['free nitro aqui https://discord-nitro-gift.xyz/abc', 'scam', 'jail', 1440, 'U4'],
    ['olha isso https://grabify.link/ABC123', 'scam', 'jail', 1440, 'U5'],
    ['steam https://steamcornmunity.com/gift', 'scam', 'jail', 1440, 'U6'],
    ['https://bestgore.com/video', 'gore', 'mute', 60, 'U7'],
  ];
  for (const [text, rule, kind, minutes, userId = 'U1'] of cases) {
    const message = env.post(text, { userId });
    const result = await env.automod.check(message);
    assert.equal(result.rule, rule, text);
    assert.equal(message.deleted, true, text);
    assert.equal(env.punished.at(-1)[0], kind, text);
    assert.equal(env.punished.at(-1)[3].durationMs, minutes * 60_000, text);
  }
});

test('dado pessoal: CPF válido e cartão válido são apagados e o log não mostra o conteúdo', async () => {
  const env = build();
  assert.equal(validCpf(FAKE_CPF.replace(/\D/g, '')), true);
  const cpf = env.post(`meu cpf ${FAKE_CPF}`);
  assert.equal((await env.automod.check(cpf)).rule, 'data');
  const card = env.post('cartão 4111 1111 1111 1111', { userId: 'U2' });
  assert.equal((await env.automod.check(card)).rule, 'data');
  assert.equal(cpf.deleted && card.deleted, true);
  for (const entry of env.logged) {
    assert.match(entry.reason, /oculto/);
    assert.doesNotMatch(entry.reason, /529|4111/);
  }
});

test('link adulto só vale fora de canal +18; conteúdo extremo vale em qualquer canal', async () => {
  const env = build();
  const normal = env.post('https://xvideos.com/video1');
  assert.equal((await env.automod.check(normal)).rule, 'nsfw');
  const adult = env.post('https://xvideos.com/video1', { userId: 'U2', channel: { nsfw: true } });
  assert.equal(await env.automod.check(adult), null);
  assert.equal(adult.deleted, false);
  const gore = env.post('https://kaotic.com/x', { userId: 'U3', channel: { nsfw: true } });
  assert.equal((await env.automod.check(gore)).rule, 'gore');
});

test('isentos: Staff, Owners/Creators, dono do servidor, bots e canais isentos', async () => {
  const env = build({ env: { PUNISH_IMMUNE_ROLE_IDS: 'IMMUNE', AUTOMOD_EXEMPT_CHANNEL_IDS: 'FREE' } });
  const cases = [
    env.post('seu nigger', { userId: 'OWNER' }),
    env.post('seu nigger', { bot: true }),
    env.post('seu nigger', { channelId: 'FREE' }),
  ];
  for (const message of cases) {
    assert.equal(await env.automod.check(message), null);
    assert.equal(message.deleted, false);
  }
  assert.equal(env.punished.length, 0);
});

test('Staff e Creators que escrevem ofensa têm a mensagem apagada e registrada, sem punição', async () => {
  const env = build({ env: { PUNISH_IMMUNE_ROLE_IDS: 'IMMUNE' } });
  for (const [text, options] of [['nojento preto', { userId: 'STAFFER' }], ['viado', { roles: ['IMMUNE'] }]]) {
    const message = env.post(text, options);
    const result = await env.automod.check(message);
    assert.equal(result.rule, 'hate');
    assert.equal(result.kind, 'bloqueio');
    assert.equal(message.deleted, true);
  }
  assert.equal(env.punished.length, 0);
});

test('flood: até 100 mensagens iguais passam; a 100ª apaga todas e pune uma vez só; mensagens diferentes nunca contam', async () => {
  const env = build();
  const run = [];
  for (let i = 0; i < 99; i += 1) {
    const message = env.post('compre agora');
    run.push(message);
    env.clock.now += 500;
    assert.equal(await env.automod.check(message), null);
  }
  assert.equal(run.some((message) => message.deleted), false);
  const last = env.post('compre agora');
  run.push(last);
  const result = await env.automod.check(last);
  assert.equal(result.rule, 'flood');
  assert.equal(run.every((message) => message.deleted), true);
  assert.equal(env.punished.length, 1);
  assert.equal(env.punished[0][0], 'mute');
  const different = [];
  for (let i = 0; i < 30; i += 1) {
    const message = env.post(`oi ${i}`, { userId: 'U3' });
    different.push(message);
    env.clock.now += 200;
    assert.equal(await env.automod.check(message), null);
  }
  assert.equal(different.some((message) => message.deleted), false);
});

test('flood: iguais fora da janela de 10 minutos não somam', async () => {
  const env = build({ env: { AUTOMOD_REPEAT_COUNT: '5', AUTOMOD_REPEAT_MINUTES: '10' } });
  for (let i = 0; i < 10; i += 1) {
    env.clock.now += 3 * 60_000;
    assert.equal(await env.automod.check(env.post('mesma coisa')), null);
  }
  assert.equal(env.punished.length, 0);
});

test('flood por rajada de mensagens diferentes só existe se AUTOMOD_FLOOD_MESSAGES for definido', async () => {
  const env = build({ env: { AUTOMOD_FLOOD_MESSAGES: '8', AUTOMOD_FLOOD_SECONDS: '8' } });
  const burst = [];
  for (let i = 0; i < 8; i += 1) {
    const message = env.post(`msg ${i}`);
    burst.push(message);
    env.clock.now += 500;
    await env.automod.check(message);
  }
  assert.equal(burst.every((message) => message.deleted), true);
  assert.equal(env.punished.length, 1);
});

test('menção em massa e @everyone sem permissão são apagados', async () => {
  const env = build();
  const many = env.post('olha', { mentions: 8 });
  assert.equal((await env.automod.check(many)).rule, 'mentions');
  const few = env.post('olha', { mentions: 2, userId: 'U2' });
  assert.equal(await env.automod.check(few), null);
  const all = env.post('@everyone sorteio', { userId: 'U3' });
  assert.equal((await env.automod.check(all)).rule, 'mentions');
  const allowed = env.post('@everyone aviso', { userId: 'U4', canMentionAll: true });
  assert.equal(await env.automod.check(allowed), null);
});

test('mensagem editada para algo grave também é apagada e punida', async () => {
  const env = build();
  const before = env.post('oi');
  const after = env.post('vou te matar');
  const result = await env.automod.onUpdate(before, after);
  assert.equal(result.rule, 'threat');
  assert.equal(after.deleted, true);
});

test('quem já está preso não recebe outra punição, mas a mensagem é apagada e a infração registrada', async () => {
  const env = build();
  env.store.startPunishment({ kind: 'jail', userId: 'U1', reason: 'x', moderatorId: 'STAFFER', expiresAt: null, savedRoles: [], unremovableRoles: [] });
  const message = env.post('seu nigger');
  const result = await env.automod.check(message);
  assert.equal(message.deleted, true);
  assert.match(result.outcome, /já estava punido/);
  assert.equal(env.punished.length, 0);
});

test('AUTOMOD_ENABLED=false desliga tudo', async () => {
  const env = build({ env: { AUTOMOD_ENABLED: 'false' } });
  const message = env.post('seu nigger');
  assert.equal(await env.automod.check(message), null);
  assert.equal(message.deleted, false);
});

test('palavras e domínios extras vêm de variáveis de ambiente', async () => {
  const env = build({ env: { AUTOMOD_BLOCKED_WORDS: 'palavra proibida', AUTOMOD_BLOCKED_DOMAINS: 'golpe.example' } });
  assert.equal((await env.automod.check(env.post('olha a palavra proibida aqui'))).rule, 'hate');
  assert.equal((await env.automod.check(env.post('https://golpe.example/x', { userId: 'U2' }))).rule, 'scam');
});

test('escada: só aceita mute e jail; ban e kick são recusados e o código nunca chama banir ou expulsar', () => {
  assert.deepEqual(parseLadder('mute:5m,jail:1h'), [{ kind: 'mute', ms: 300_000 }, { kind: 'jail', ms: 3_600_000 }]);
  assert.throws(() => parseLadder('mute:10m,ban:1h'), /nunca ban nem kick/);
  assert.throws(() => parseLadder('kick:5m'), /nunca ban nem kick/);
  assert.throws(() => parseLadder('mute'), /Informe a duração|inválida/);
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'automod.js'), 'utf8');
  assert.doesNotMatch(source, /\.ban\(|\.kick\(|\.timeout\(|bannable|kickable/);
});

test('os 5 primeiros avisos vão na DM sem punir; a 6ª infração aplica a escada', async () => {
  const env = build({ env: { AUTOMOD_WARNINGS: '5' } });
  for (let i = 1; i <= 5; i += 1) {
    const message = env.post('seu nigger');
    const result = await env.automod.check(message);
    assert.equal(message.deleted, true);
    assert.match(result.outcome, new RegExp(`aviso ${i}/5 enviado na DM`));
    assert.equal(env.punished.length, 0);
    const dm = env.dms.at(-1);
    assert.equal(dm.id, 'U1');
    assert.match(JSON.stringify(dm), new RegExp(`Aviso ${i}/5`));
  }
  assert.equal(env.dms.length, 5);
  assert.match(JSON.stringify(env.dms[4]), /último aviso/);
  const sixth = await env.automod.check(env.post('seu nigger'));
  assert.equal(sixth.strikes, 6);
  assert.equal(env.punished.length, 1);
  assert.equal(env.punished[0][0], 'mute');
  assert.equal(env.punished[0][3].durationMs, 10 * 60_000);
  const seventh = await env.automod.check(env.post('seu nigger'));
  assert.equal(env.punished.at(-1)[3].durationMs, 60 * 60_000);
  assert.equal(seventh.strikes, 7);
});

test('DM fechada não impede o aviso de contar nem a mensagem de ser apagada', async () => {
  const env = build({ env: { AUTOMOD_WARNINGS: '5' }, dmClosed: true });
  const message = env.post('seu nigger');
  const result = await env.automod.check(message);
  assert.equal(message.deleted, true);
  assert.equal(result.strikes, 1);
  assert.match(result.outcome, /DM fechada/);
  assert.equal(env.punished.length, 0);
});

test('cripto e conteúdo sexual são apagados; sexual passa em canal +18', async () => {
  const env = build();
  const cases = [['compre bitcoin agora', 'crypto'], ['invista em USDT e dobrar seu dinheiro', 'crypto'], ['vendo pack de nudes', 'sexual'], ['olha esse porno', 'sexual'], ['entra no meu onlyfans', 'sexual']];
  for (const [index, [text, rule]] of cases.entries()) {
    const message = env.post(text, { userId: `U${index + 1}` });
    const result = await env.automod.check(message);
    assert.equal(result.rule, rule, text);
    assert.equal(message.deleted, true, text);
  }
  const adult = env.post('olha esse porno', { userId: 'U9', channel: { nsfw: true } });
  assert.equal(await env.automod.check(adult), null);
  const fine = env.post('que som bom esse jazz');
  assert.equal(await env.automod.check(fine), null);
});

test('Creators e Staff também são bloqueados em ofensa, cripto, sexual e golpe, mas sem punição; Owners passam', async () => {
  const env = build({ env: { PUNISH_IMMUNE_ROLE_IDS: 'CREATOR', ADMIN_ROLE_ID: 'OWNERROLE' } });
  const creator = env.post('compre bitcoin', { userId: 'C1', roles: ['CREATOR'] });
  const result = await env.automod.check(creator);
  assert.equal(result.rule, 'crypto');
  assert.equal(creator.deleted, true);
  assert.equal(env.punished.length, 0);
  assert.equal(env.store.listModActions(10).filter((item) => item.action === 'automod').length, 0);
  const staff = env.post('olha https://grabify.link/AAA', { userId: 'STAFFER' });
  assert.equal((await env.automod.check(staff)).rule, 'scam');
  assert.equal(staff.deleted, true);
  assert.equal(env.punished.length, 0);
  const hate = env.post('seu nigger', { userId: 'C2', roles: ['CREATOR'] });
  assert.equal((await env.automod.check(hate)).rule, 'hate');
  assert.equal(hate.deleted, true);
  assert.equal(env.punished.length, 0);
  const owner = env.post('compre bitcoin', { userId: 'O1', roles: ['OWNERROLE'] });
  assert.equal(await env.automod.check(owner), null);
  assert.equal(owner.deleted, false);
});

function nativeGuild(env, { existing = [], fail = false } = {}) {
  const calls = [];
  const channels = new Map([['LOGMOD', { id: 'LOGMOD' }], ['ADULT', { id: 'ADULT', nsfw: true }], ['GERAL', { id: 'GERAL', nsfw: false }]]);
  const guild = {
    id: env.config.guildId, ownerId: 'OWNER', channels: { cache: channels },
    members: { cache: new Map(), fetch: async (id) => ({ id, user: { bot: false }, roles: { cache: { has: () => false } } }) },
    autoModerationRules: {
      fetch: async () => { if (fail) throw new Error('Missing Permissions'); return new Map(existing.map((rule) => [rule.id, rule])); },
      create: async (options) => { calls.push(['create', options]); },
      edit: async (rule, options) => { calls.push(['edit', rule.id, options]); },
    },
  };
  return { guild, calls };
}

test('regras nativas do Discord: cria as 5, isenta Owners e canais +18, é idempotente e não quebra sem permissão', async () => {
  const env = build({ env: { ADMIN_ROLE_ID: 'OWNERROLE', LOG_CHANNEL_ID: 'LOGMOD' } });
  const { guild, calls } = nativeGuild(env);
  const first = await env.automod.syncNative(guild);
  assert.equal(first.rules.length, 5);
  assert.deepEqual(calls.map((call) => call[0]), ['create', 'create', 'create', 'create', 'create']);
  const byName = Object.fromEntries(calls.map((call) => [call[1].name, call[1]]));
  assert.deepEqual(Object.keys(byName).sort(), ['RUSS • Adulto', 'RUSS • Cripto', 'RUSS • Links falsos', 'RUSS • Ofensas', 'RUSS • Sexual e ofensas']);
  for (const options of Object.values(byName)) {
    assert.deepEqual(options.exemptRoles, ['OWNERROLE']);
    assert.equal(options.enabled, true);
    assert.equal(options.actions[0].type, 1);
    assert.equal(options.actions[1].metadata.channel, 'LOGMOD');
  }
  assert.deepEqual(byName['RUSS • Adulto'].exemptChannels, ['ADULT']);
  assert.deepEqual(byName['RUSS • Cripto'].exemptChannels, []);
  assert.ok(byName['RUSS • Cripto'].triggerMetadata.keywordFilter.includes('bitcoin'));
  assert.ok(byName['RUSS • Links falsos'].triggerMetadata.regexPatterns.length <= 10);
  assert.ok(byName['RUSS • Links falsos'].triggerMetadata.regexPatterns.every((pattern) => pattern.length <= 260 && new RegExp(pattern.replace('(?i)', ''), 'i')));
  assert.equal(byName['RUSS • Sexual e ofensas'].triggerMetadata.presets.length, 2);
  assert.equal(JSON.stringify(byName).includes('Profanity'), false);
  const again = nativeGuild(env, { existing: Object.keys(byName).map((name, index) => ({ id: `R${index}`, name })) });
  await env.automod.syncNative(again.guild);
  assert.deepEqual(again.calls.map((call) => call[0]), ['edit', 'edit', 'edit', 'edit', 'edit']);
  const broken = nativeGuild(env, { fail: true });
  await assert.rejects(env.automod.syncNative(broken.guild), /Missing Permissions/);
});

test('AUTOMOD_NATIVE=false não mexe nas regras do Discord', async () => {
  const env = build({ env: { AUTOMOD_NATIVE: 'false' } });
  const { guild, calls } = nativeGuild(env);
  assert.deepEqual(await env.automod.syncNative(guild), { skipped: true });
  assert.equal(calls.length, 0);
});

test('bloqueio nativo do Discord alimenta os avisos e a escada; equipe só é registrada', async () => {
  const env = build({ env: { AUTOMOD_WARNINGS: '1' } });
  const guild = { id: env.config.guildId, ownerId: 'OWNER', members: { cache: new Map(), fetch: async (id) => ({ id, user: { bot: false }, roles: { cache: { has: () => false } } }) } };
  const block = (userId, name = 'RUSS • Cripto', type = 1) => ({ guild, userId, channelId: 'CH', content: 'x', action: { type }, autoModerationRule: { name } });
  const first = await env.automod.onNative(block('U1'));
  assert.match(first.outcome, /aviso 1\/1/);
  assert.equal(env.dms.length, 1);
  const second = await env.automod.onNative(block('U1', 'RUSS • Adulto'));
  assert.equal(second.rule, 'sexual');
  assert.equal(env.punished.at(-1)[0], 'mute');
  assert.equal(await env.automod.onNative(block('U1', 'RUSS • Cripto', 2)), null);
  assert.equal(await env.automod.onNative(block('U1', 'Outra regra')), null);
  const staffer = await env.automod.onNative(block('STAFFER'));
  assert.equal(staffer.outcome, 'equipe: sem punição');
  assert.equal(env.punished.length, 1);
});

test('ofensas soltas em português são apagadas, com aviso, e palavras comuns não', async () => {
  const env = build();
  const bad = ['Macaco', 'Lixo viado', 'seu macaco', 'viado', 'nojento preto', 'sapatao', 'macaco de merda'];
  for (const [index, text] of bad.entries()) {
    const message = env.post(text, { userId: `H${index}` });
    const result = await env.automod.check(message);
    assert.equal(result?.rule, 'hate', text);
    assert.equal(message.deleted, true, text);
  }
  const fine = ['o macaco comeu a banana', 'enviado com sucesso', 'preto e branco', 'meu amigo preto chegou', 'vi um macaco no zoologico', 'bicho legal'];
  for (const [index, text] of fine.entries()) {
    const message = env.post(text, { userId: `F${index}` });
    assert.equal(await env.automod.check(message), null, text);
  }
});

test('regra nativa Ofensas do Discord alimenta o aviso como discurso de ódio', async () => {
  const env = build({ env: { AUTOMOD_WARNINGS: '1' } });
  const guild = { id: env.config.guildId, ownerId: 'OWNER', members: { cache: new Map(), fetch: async (id) => ({ id, user: { bot: false }, roles: { cache: { has: () => false } } }) } };
  const result = await env.automod.onNative({ guild, userId: 'U1', channelId: 'CH', content: 'x', action: { type: 1 }, autoModerationRule: { name: 'RUSS • Ofensas' } });
  assert.equal(result.rule, 'hate');
});
