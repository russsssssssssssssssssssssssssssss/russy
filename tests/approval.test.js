const test = require('node:test');
const assert = require('node:assert/strict');
const { App } = require('../src/app');
const { Monitor } = require('../src/monitor');
const { makeEnv, seedCreator, silent } = require('./helpers');
const { makeClient, makeInteraction, makeMember } = require('./discord-fakes');

function build(options = {}) {
  const env = makeEnv(options);
  const members = new Map([
    ['owner1', makeMember('owner1', ['OWNER', 'CREATOR', 'VERIFIED'])],
    ['u1', makeMember('u1', ['VERIFIED'])],
    ['nonverified', makeMember('nonverified', [])],
  ]);
  const discord = makeClient(members);
  const monitor = new Monitor({ ...env, log: silent, notifier: null });
  const app = new App({ ...env, client: discord.client, monitor, log: silent });
  monitor.notifier = app;
  return { ...env, ...discord, members, app, monitor };
}

function pending(ctx, userId = 'u1', platform = 'instagram', fields = {}) {
  seedCreator(ctx.store, userId, platform, { status: 'pending', monitoring: 'inactive', auth_state: 'active', ...fields });
  if (platform !== 'youtube' && platform !== 'twitch') ctx.store.saveTokens(userId, platform, { accessToken: 'tok-aaaaaaaaaaaaaa', scopes: [], accessExpiresAt: Date.now() + 86_400_000 });
}

test('Owner aprova: cargo da plataforma, card público, monitoramento ativo e decisão registrada', async () => {
  const ctx = build();
  pending(ctx);
  const interaction = makeInteraction({ userId: 'owner1' });
  await ctx.app.handleReviewButton(interaction, 'approve', 'instagram', 'u1');
  const creator = ctx.store.getCreator('u1', 'instagram');
  assert.equal(creator.status, 'approved');
  assert.equal(creator.monitoring, 'active');
  assert.equal(creator.reviewed_by, 'owner1');
  assert.ok(creator.monitor_since > 0);
  assert.deepEqual(ctx.members.get('u1').log, [['add', 'R_IG']]);
  assert.equal(ctx.channels.get('C_IG').sent.length, 1);
  const decisions = ctx.store.listDecisions('u1', 'instagram');
  assert.ok(decisions.some((entry) => entry.action === 'approved' && entry.actor_id === 'owner1'));
  assert.ok(ctx.channels.get('LOGSOC').sent.length >= 1);
});

test('somente Owners usam o painel: membro comum é recusado e nada muda', async () => {
  const ctx = build();
  pending(ctx);
  for (const action of ['approve', 'reject', 'changes', 'revoke', 'disconnect', 'profile']) {
    const interaction = makeInteraction({ userId: 'u1' });
    await ctx.app.handleReviewButton(interaction, action, 'instagram', 'u1');
    assert.match(interaction.replies[0].content, /Owners/, action);
  }
  const intruder = makeInteraction({ userId: 'owner1', guildId: 'OUTRO_SERVIDOR' });
  await ctx.app.handleReviewButton(intruder, 'approve', 'instagram', 'u1');
  assert.match(intruder.replies[0].content, /Owners/);
  assert.equal(ctx.store.getCreator('u1', 'instagram').status, 'pending');
  assert.equal(ctx.members.get('u1').log.length, 0);
});

test('rejeição: sem cargo, sem monitoramento, tokens descartados, motivo e autor registrados', async () => {
  const ctx = build();
  pending(ctx);
  const interaction = makeInteraction({ userId: 'owner1' });
  await ctx.app.decide(interaction, 'reject', 'instagram', 'u1', 'Perfil sem 200 seguidores');
  const creator = ctx.store.getCreator('u1', 'instagram');
  assert.equal(creator.status, 'rejected');
  assert.equal(creator.monitoring, 'inactive');
  assert.equal(ctx.store.getTokens('u1', 'instagram'), null);
  assert.equal(ctx.members.get('u1').log.some(([kind]) => kind === 'add'), false);
  assert.deepEqual(ctx.store.listMonitored('instagram'), []);
  assert.ok(ctx.store.listDecisions('u1', 'instagram').some((entry) => entry.action === 'rejected' && entry.actor_id === 'owner1' && entry.reason === 'Perfil sem 200 seguidores'));
  assert.match(ctx.dms.at(-1).payload.content, /Perfil sem 200 seguidores/);
});

test('revogar remove só o cargo da plataforma revogada e para o monitoramento dela', async () => {
  const ctx = build();
  ctx.members.set('u1', makeMember('u1', ['VERIFIED', 'R_IG', 'R_TT']));
  seedCreator(ctx.store, 'u1', 'instagram');
  seedCreator(ctx.store, 'u1', 'tiktok');
  await ctx.app.decide(makeInteraction({ userId: 'owner1' }), 'revoke', 'instagram', 'u1', 'violou regras');
  assert.deepEqual(ctx.members.get('u1').log, [['remove', 'R_IG']]);
  assert.equal(ctx.store.getCreator('u1', 'instagram').monitoring, 'inactive');
  assert.equal(ctx.store.getCreator('u1', 'tiktok').status, 'approved');
  assert.equal(ctx.store.getCreator('u1', 'tiktok').monitoring, 'active');
});

test('um membro pode ter as 4 plataformas aprovadas, cada uma individual', async () => {
  const ctx = build();
  for (const platform of ['instagram', 'tiktok', 'youtube', 'twitch']) pending(ctx, 'u1', platform, { external_id: `ext-${platform}` });
  for (const platform of ['instagram', 'tiktok', 'youtube', 'twitch']) await ctx.app.approve(makeInteraction({ userId: 'owner1' }), platform, 'u1');
  assert.deepEqual(ctx.members.get('u1').log.map((entry) => entry[1]).sort(), ['R_IG', 'R_TT', 'R_TW', 'R_YT']);
  assert.equal(ctx.store.listMonitored('instagram').length + ctx.store.listMonitored('tiktok').length + ctx.store.listMonitored('youtube').length + ctx.store.listMonitored('twitch').length, 4);
});

test('aprovação dupla simultânea só executa uma vez', async () => {
  const ctx = build();
  pending(ctx);
  await Promise.all([
    ctx.app.approve(makeInteraction({ userId: 'owner1' }), 'instagram', 'u1'),
    ctx.app.approve(makeInteraction({ userId: 'owner1' }), 'instagram', 'u1'),
  ]);
  assert.equal(ctx.members.get('u1').log.filter(([kind]) => kind === 'add').length, 1);
  assert.equal(ctx.channels.get('C_IG').sent.length, 1);
});

test('aprovação falha sem Verificado +18 e sem autorização: cargo não é entregue e o status volta a pendente', async () => {
  const ctx = build();
  ctx.members.set('u1', makeMember('u1', []));
  pending(ctx);
  const interaction = makeInteraction({ userId: 'owner1' });
  await ctx.app.approve(interaction, 'instagram', 'u1');
  assert.match(interaction.edits[0], /Verificado/);
  assert.equal(ctx.store.getCreator('u1', 'instagram').status, 'pending');
  assert.equal(ctx.members.get('u1').log.length, 0);

  const ctx2 = build();
  seedCreator(ctx2.store, 'u1', 'tiktok', { status: 'pending', monitoring: 'inactive' });
  const second = makeInteraction({ userId: 'owner1' });
  await ctx2.app.approve(second, 'tiktok', 'u1');
  assert.match(second.edits[0], /autorização/);
  assert.equal(ctx2.members.get('u1').log.length, 0);
});

test('perda de autorização pausa o monitoramento, apaga tokens e avisa o membro, sem remover o cargo', async () => {
  const ctx = build();
  seedCreator(ctx.store, 'u1', 'tiktok');
  ctx.store.saveTokens('u1', 'tiktok', { accessToken: 'act.AAAAAAAAAAAA', scopes: [] });
  await ctx.app.authorizationLost(ctx.store.getCreator('u1', 'tiktok'), 'revoked');
  const creator = ctx.store.getCreator('u1', 'tiktok');
  assert.equal(creator.monitoring, 'needs_authorization');
  assert.equal(creator.status, 'approved');
  assert.equal(ctx.store.getTokens('u1', 'tiktok'), null);
  assert.equal(ctx.dms.length, 1);
  assert.equal(ctx.members.get('u1').log.length, 0);
});

test('botões do painel e de curtir são botões de interação, que não dependem de permissão de envio do membro', async () => {
  const { reviewMessage, profileCard } = require('../src/discord/embeds');
  const { buildInfluencerPanel } = require('../src/panel');
  const { store } = makeEnv();
  const creator = seedCreator(store, 'u1', 'instagram', { status: 'pending', monitoring: 'inactive', profile_url: 'https://www.instagram.com/a/', followers_verified: false });
  const rows = [...reviewMessage(creator).components, ...profileCard(creator, 0).components, ...buildInfluencerPanel().components].map((row) => row.toJSON());
  const buttons = rows.flatMap((row) => row.components);
  const interactive = buttons.filter((button) => button.custom_id);
  assert.ok(interactive.length >= 10);
  assert.ok(buttons.every((button) => button.custom_id || button.url));
  const labels = reviewMessage(creator).components.flatMap((row) => row.toJSON().components.map((button) => button.label)).join('|');
  for (const text of ['Aprovar', 'Rejeitar', 'Solicitar alterações', 'Revogar aprovação', 'Desvincular conta', 'Consultar perfil']) assert.ok(labels.includes(text), text);
});

test('o bot publica anúncios no canal da plataforma e sem menções em massa', async () => {
  const ctx = build();
  seedCreator(ctx.store, 'u1', 'instagram');
  const id = await ctx.app.publish(ctx.store.getCreator('u1', 'instagram'), { id: 'p1', url: 'https://www.instagram.com/p/x/', title: 'oi', publishedAt: Date.now() });
  const sent = ctx.channels.get('C_IG').sent[0];
  assert.equal(id, sent.id);
  const json = JSON.stringify(sent.payload.embeds.map((embed) => embed.toJSON()));
  assert.match(json, /RUSS/);
  assert.doesNotMatch(json, /access_token|API|token/i);
  assert.equal(sent.payload.allowedMentions?.parse?.includes('everyone') ?? false, false);
});
