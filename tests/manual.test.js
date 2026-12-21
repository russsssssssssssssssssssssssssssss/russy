const test = require('node:test');
const assert = require('node:assert/strict');
const { App } = require('../src/app');
const { Monitor } = require('../src/monitor');
const { makeEnv, seedCreator, silent } = require('./helpers');
const { makeClient, makeInteraction, makeMember } = require('./discord-fakes');

const TIKTOK_VIDEO = 'https://www.tiktok.com/@bia.music/video/7300000000000000001';

function build(routes = {}, env = {}) {
  const ctx = makeEnv({ routes, env: { AUTO_SOCIALS: '', ...env } });
  const members = new Map([
    ['owner1', makeMember('owner1', ['OWNER', 'CREATOR', 'VERIFIED'])],
    ['mod1', makeMember('mod1', ['MOD', 'VERIFIED'])],
    ['u1', makeMember('u1', ['VERIFIED'])],
    ['u2', makeMember('u2', ['VERIFIED', 'R_IG'])],
  ]);
  const discord = makeClient(members);
  const monitor = new Monitor({ ...ctx, log: silent, notifier: null });
  const app = new App({ ...ctx, client: discord.client, monitor, log: silent });
  monitor.notifier = app;
  return { ...ctx, ...discord, members, app, monitor };
}

function modal(userId, values) {
  return makeInteraction({ userId, extra: { fields: { getTextInputValue: (id) => { if (!(id in values)) throw new Error('campo'); return values[id]; } } } });
}

function command(userId, name, values) {
  return makeInteraction({ userId, extra: { commandName: name, options: { getString: (key) => values[key] ?? null } } });
}

const approved = (ctx, userId, platform, fields = {}) => seedCreator(ctx.store, userId, platform, {
  handle: 'bia.music', external_id: null, followers_verified: false, ownership_verified: false, auth_state: 'none', ...fields,
});

test('modo manual: botão do Instagram abre o formulário, sem link de conexão da Meta', async () => {
  const ctx = build();
  const interaction = makeInteraction({ userId: 'u1' });
  await ctx.app.startApplication(interaction, 'instagram');
  assert.equal(interaction.modals.length, 1);
  assert.equal(interaction.replies.length, 0);
});

test('modo manual: inscrição fica pendente, sem código, e o @ ignora maiúsculas', async () => {
  const ctx = build();
  const interaction = modal('u1', { profile_url: 'https://www.instagram.com/Bia.Music/', followers: '1.250' });
  await ctx.app.submitApplication(interaction, 'instagram');
  const creator = ctx.store.getCreator('u1', 'instagram');
  assert.equal(creator.status, 'pending');
  assert.equal(creator.handle, 'bia.music');
  const reply = interaction.edits.at(-1).content;
  assert.match(reply, /pendente/);
  assert.match(reply, /pending/);
  assert.doesNotMatch(reply, /RUSS-/);
  const review = ctx.channels.get('REVIEW').sent[0].payload;
  assert.ok(!review.embeds[0].data.fields.some((field) => /RUSS-/.test(field.value)));
  const other = modal('u2', { profile_url: '@BIA.MUSIC', followers: '10' });
  await ctx.app.submitApplication(other, 'instagram');
  assert.equal(ctx.store.getCreator('u2', 'instagram'), null);
});

test('modo manual: com SERVER_INVITE_URL a resposta pede o link do servidor na bio', async () => {
  const ctx = build();
  ctx.config.inviteUrl = 'https://discord.gg/russ';
  const interaction = modal('u1', { profile_url: '@bia.music', followers: '10' });
  await ctx.app.submitApplication(interaction, 'instagram');
  assert.match(interaction.edits.at(-1).content, /https:\/\/discord\.gg\/russ/);
});

test('divulgação mostra o nome do criador e o @ cadastrado', () => {
  const { publicationMessage } = require('../src/discord/embeds');
  const message = publicationMessage({ platform: 'instagram', user_id: 'u1', creator_name: 'Bia', handle: 'bia.music' }, { kind: 'post', id: 'p1', url: 'https://www.instagram.com/p/x/' });
  assert.match(message.embeds[0].data.description, /\*\*Bia\*\* • @bia\.music/);
});

test('modo manual: abaixo do mínimo configurado é recusado', async () => {
  const ctx = build();
  ctx.config.minimumFollowers = 200;
  const interaction = modal('u1', { profile_url: 'https://www.tiktok.com/@bia.music', followers: '150' });
  await ctx.app.submitApplication(interaction, 'tiktok');
  assert.equal(ctx.store.getCreator('u1', 'tiktok'), null);
  assert.match(interaction.edits.at(-1).content, /200/);
});

test('Mod aprova cadastro manual sem tokens; cargo já existente não é adicionado de novo', async () => {
  const ctx = build();
  approved(ctx, 'u2', 'instagram', { status: 'pending', monitoring: 'inactive' });
  const interaction = makeInteraction({ userId: 'mod1' });
  await ctx.app.handleReviewButton(interaction, 'approve', 'instagram', 'u2');
  assert.match(interaction.edits.at(-1), /aprovada/);
  assert.equal(ctx.store.getCreator('u2', 'instagram').status, 'approved');
  assert.deepEqual(ctx.members.get('u2').log, []);
  assert.match(ctx.dms.at(-1).payload.content, /\/share/);
});

test('membro comum não usa o painel da Staff', async () => {
  const ctx = build();
  const interaction = makeInteraction({ userId: 'u1' });
  await ctx.app.handleStaffButton(interaction, 'pending');
  assert.match(interaction.replies[0].content, /Owners e Mods/);
});

test('/div no Instagram publica no canal, bloqueia repetição e post de outro perfil', async () => {
  const ctx = build();
  approved(ctx, 'u2', 'instagram');
  const first = command('u2', 'share', { platform: 'instagram', link: 'https://www.instagram.com/reel/DAbc123xyz/?igsh=xx', text: 'Novo som!' });
  await ctx.app.handleCommand(first);
  assert.match(first.edits.at(-1), /Divulgado/);
  const sent = ctx.channels.get('C_IG').sent;
  assert.equal(sent.length, 1);
  assert.equal(sent[0].payload.embeds[0].data.url, 'https://www.instagram.com/reel/DAbc123xyz/');
  const again = command('u2', 'share', { platform: 'instagram', link: 'https://www.instagram.com/reel/DAbc123xyz/' });
  await ctx.app.handleCommand(again);
  assert.match(again.edits.at(-1), /já foi divulgado/);
  const other = command('u2', 'share', { platform: 'instagram', link: 'https://www.instagram.com/outra.pessoa/p/DXyz98765/' });
  await ctx.app.handleCommand(other);
  assert.match(other.edits.at(-1), /outra\.pessoa/);
  assert.equal(sent.length, 1);
});

test('/div exige cadastro aprovado e respeita o limite diário', async () => {
  const ctx = build({}, { DAILY_POST_LIMIT: '1' });
  const denied = command('u1', 'share', { platform: 'instagram', link: 'https://www.instagram.com/p/DAbc12345/' });
  await ctx.app.handleCommand(denied);
  assert.match(denied.edits.at(-1), /aprovados/);
  approved(ctx, 'u2', 'instagram');
  await ctx.app.handleCommand(command('u2', 'share', { platform: 'instagram', link: 'https://www.instagram.com/p/DAbc12345/' }));
  const limited = command('u2', 'share', { platform: 'instagram', link: 'https://www.instagram.com/p/DOther999/' });
  await ctx.app.handleCommand(limited);
  assert.match(limited.edits.at(-1), /Limite/);
});

test('/div no TikTok usa o oEmbed oficial e resolve link curto pelo endereço canônico', async () => {
  const oembed = {
    title: 'Ensaio de jazz', author_name: 'Bia', author_url: 'https://www.tiktok.com/@bia.music',
    html: `<blockquote class="tiktok-embed" cite="${TIKTOK_VIDEO}" data-video-id="7300000000000000001"></blockquote>`,
  };
  const ctx = build({ 'GET https://www.tiktok.com/oembed': { body: oembed } });
  ctx.members.get('u2').roles.add('R_TT');
  approved(ctx, 'u2', 'tiktok');
  const interaction = command('u2', 'share', { platform: 'tiktok', link: 'https://vm.tiktok.com/ZMabc123/' });
  await ctx.app.handleCommand(interaction);
  assert.match(interaction.edits.at(-1), /Divulgado/);
  const embed = ctx.channels.get('C_TT').sent[0].payload.embeds[0].data;
  assert.equal(embed.url, TIKTOK_VIDEO);
  assert.match(embed.description, /Ensaio de jazz/);
  assert.ok(ctx.store.getPublication('tiktok', '7300000000000000001'));
});

test('/div no TikTok: link curto sem resposta do oEmbed pede o link completo', async () => {
  const ctx = build({ 'GET https://www.tiktok.com/oembed': { status: 404, body: {} } });
  ctx.members.get('u2').roles.add('R_TT');
  approved(ctx, 'u2', 'tiktok');
  const interaction = command('u2', 'share', { platform: 'tiktok', link: 'https://vm.tiktok.com/ZMabc123/' });
  await ctx.app.handleCommand(interaction);
  assert.match(interaction.edits.at(-1), /link completo/);
  assert.equal(ctx.channels.get('C_TT')?.sent.length || 0, 0);
});

test('/div é recusado quando a plataforma está em modo automático', async () => {
  const ctx = build({}, { AUTO_SOCIALS: 'instagram' });
  const interaction = command('u2', 'share', { platform: 'instagram', link: 'https://www.instagram.com/p/DAbc12345/' });
  await ctx.app.handleCommand(interaction);
  assert.match(interaction.replies[0].content, /automaticamente/);
});

test('modo manual: monitoramento não consulta Instagram e TikTok', async () => {
  const ctx = build();
  approved(ctx, 'u2', 'instagram');
  await ctx.monitor.pollCreators('instagram');
  await ctx.monitor.pollCreators('tiktok');
  assert.equal(ctx.fetchImpl.calls.length, 0);
  assert.equal(ctx.dms.length, 0);
});

test('descrição breve do formulário vai para a análise e para o card do criador', async () => {
  const ctx = build();
  const interaction = modal('u1', { profile_url: 'https://www.tiktok.com/@bia.music', followers: '900', description: 'Jazz e piano toda semana' });
  await ctx.app.submitApplication(interaction, 'tiktok');
  assert.equal(ctx.store.getCreator('u1', 'tiktok').description, 'Jazz e piano toda semana');
  const review = ctx.channels.get('REVIEW').sent[0].payload.embeds[0].data.fields;
  assert.ok(review.some((field) => field.value === 'Jazz e piano toda semana'));
  const empty = modal('u2', { profile_url: 'https://www.tiktok.com/@outra.pessoa', followers: '900' });
  await ctx.app.submitApplication(empty, 'tiktok');
  assert.equal(ctx.store.getCreator('u2', 'tiktok').description, null);
});

test('descrição só em YouTube e Twitch; Instagram e TikTok pedem apenas usuário e seguidores', () => {
  const { applicationModal } = require('../src/discord/embeds');
  for (const platform of ['instagram', 'tiktok', 'youtube', 'twitch']) {
    const ids = JSON.stringify(applicationModal(platform).toJSON());
    assert.equal(/"custom_id":"description"/.test(ids), platform === 'youtube' || platform === 'twitch', platform);
  }
});

test('Staff = Creator, Secretariat ou Moderador de redes; cargo de Owner sozinho não aprova', async () => {
  const ctx = build();
  for (const [id, roles] of [['c', ['CREATOR']], ['s', ['SECRETARIAT']], ['m', ['MOD']], ['o', ['OWNER']], ['x', ['VERIFIED']]]) ctx.members.set(id, makeMember(id, roles));
  const results = [];
  for (const id of ['c', 's', 'm', 'o', 'x']) results.push(await ctx.app.isStaff(id));
  assert.deepEqual(results, [true, true, true, false, false]);
});

test('/div recusa qualquer rede que não seja Instagram ou TikTok', async () => {
  const ctx = build();
  for (const platform of ['youtube', 'twitch', 'x']) {
    const interaction = command('u2', 'share', { platform: platform, link: 'https://example.com/a' });
    await ctx.app.handleCommand(interaction);
    assert.match(interaction.replies.at(-1).content, /Instagram ou TikTok/);
  }
});

test('/div com imagem: o print do membro vira a imagem da divulgação; arquivo que não é imagem é recusado', async () => {
  const url = 'https://cdn.discordapp.com/attachments/1/2/frame.png';
  const ctx = build({ [`GET ${url}`]: { body: 'PNGDATA', headers: { 'content-type': 'image/png' } } });
  approved(ctx, 'u2', 'instagram');
  const withImage = command('u2', 'share', { platform: 'instagram', link: 'https://www.instagram.com/reel/DAbc123xyz/' });
  withImage.options.getAttachment = () => ({ url, contentType: 'image/png', size: 1000 });
  await ctx.app.handleCommand(withImage);
  assert.match(withImage.edits.at(-1), /Divulgado/);
  const sent = ctx.channels.get('C_IG').sent[0].payload;
  assert.equal(sent.files.length, 1);
  assert.match(sent.embeds[0].data.image.url, /^attachment:\/\/publicacao\.png$/);
  const bad = command('u2', 'share', { platform: 'instagram', link: 'https://www.instagram.com/reel/DAbc999xyz/' });
  bad.options.getAttachment = () => ({ url, contentType: 'application/pdf', size: 1000 });
  await ctx.app.handleCommand(bad);
  assert.match(bad.edits.at(-1), /PNG, JPG ou WEBP/);
});
