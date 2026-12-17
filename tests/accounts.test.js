const test = require('node:test');
const assert = require('node:assert/strict');
const { App } = require('../src/app');
const { Monitor } = require('../src/monitor');
const { makeEnv, silent } = require('./helpers');
const { makeClient, makeInteraction, makeMember } = require('./discord-fakes');

const UC1 = 'UC1111111111111111111111';
const UC2 = 'UC2222222222222222222222';

function build(routes = {}) {
  const ctx = makeEnv({ routes, env: { AUTO_SOCIALS: '', YOUTUBE_API_KEY: '' } });
  const members = new Map([['owner1', makeMember('owner1', ['OWNER', 'VERIFIED'])], ['mod1', makeMember('mod1', ['MOD', 'VERIFIED'])]]);
  const discord = makeClient(members);
  const monitor = new Monitor({ ...ctx, log: silent, notifier: null });
  const app = new App({ ...ctx, client: discord.client, monitor, log: silent });
  monitor.notifier = app;
  return { ...ctx, ...discord, app, monitor };
}

function command(userId, name, values, sub = null, user = null) {
  return makeInteraction({ userId, extra: { commandName: name, options: { getString: (key) => values[key] ?? null, getSubcommand: () => sub, getUser: () => user } } });
}

test('Owner cadastra vários canais da mesma rede, sem limite; repetido é recusado; Mod não pode', async () => {
  const ctx = build();
  for (const id of [UC1, UC2]) {
    const interaction = command('owner1', 'russy-canal', { plataforma: 'youtube', link: `https://www.youtube.com/channel/${id}`, nome: `Canal ${id.slice(2, 3)}` }, 'adicionar');
    await ctx.app.handleCommand(interaction);
    assert.match(interaction.edits.at(-1), /cadastrado/);
  }
  assert.equal(ctx.store.listAccounts('youtube').length, 2);
  const again = command('owner1', 'russy-canal', { plataforma: 'youtube', link: `https://www.youtube.com/channel/${UC1}` }, 'adicionar');
  await ctx.app.handleCommand(again);
  assert.match(again.edits.at(-1), /já está cadastrado/);
  const mod = command('mod1', 'russy-canal', { plataforma: 'youtube', link: `https://www.youtube.com/channel/${UC1}` }, 'adicionar');
  await ctx.app.handleCommand(mod);
  assert.match(mod.replies[0].content, /Somente Owners/);
  const remove = command('owner1', 'russy-canal', { plataforma: 'youtube', link: `https://www.youtube.com/channel/${UC2}` }, 'remover');
  await ctx.app.handleCommand(remove);
  assert.equal(ctx.store.listAccounts('youtube').length, 1);
});

test('canal do YouTube cadastrado por Owner entra no monitoramento automático sem membro', async () => {
  const ctx = build();
  await ctx.app.handleCommand(command('owner1', 'russy-canal', { plataforma: 'youtube', link: `https://www.youtube.com/channel/${UC1}`, nome: 'RUSS Oficial' }, 'adicionar'));
  const monitored = ctx.store.listMonitored('youtube');
  assert.equal(monitored.length, 1);
  assert.equal(monitored[0].external_id, UC1);
  await ctx.monitor.process(monitored[0], [{ kind: 'post', id: 'vid1', url: 'https://www.youtube.com/watch?v=vid1', title: 'Novo', publishedAt: Date.now() }]);
  const sent = ctx.channels.get('C_YT').sent;
  assert.equal(sent.length, 1);
  assert.match(sent[0].payload.embeds[0].data.description, /\*\*RUSS Oficial\*\*/);
  assert.doesNotMatch(sent[0].payload.embeds[0].data.description, /<@acct/);
  assert.equal(ctx.store.listAccounts('youtube')[0].latest_publication_id, 'vid1');
  assert.equal(ctx.store.getCreator('acct:1', 'youtube'), null);
});

test('/russy-postar: Owner divulga post de qualquer perfil, uma vez só, usando o nome cadastrado', async () => {
  const ctx = build();
  await ctx.app.handleCommand(command('owner1', 'russy-canal', { plataforma: 'instagram', link: 'https://www.instagram.com/russ.oficial/', nome: 'RUSS' }, 'adicionar'));
  const post = command('owner1', 'russy-postar', { plataforma: 'instagram', link: 'https://www.instagram.com/russ.oficial/reel/DAbc123xyz/', texto: 'Hoje tem jazz' });
  await ctx.app.handleCommand(post);
  assert.match(post.edits.at(-1), /Divulgado/);
  const embed = ctx.channels.get('C_IG').sent[0].payload.embeds[0].data;
  assert.match(embed.description, /\*\*RUSS\*\*/);
  assert.match(embed.description, /Hoje tem jazz/);
  const again = command('owner1', 'russy-postar', { plataforma: 'instagram', link: 'https://www.instagram.com/reel/DAbc123xyz/' });
  await ctx.app.handleCommand(again);
  assert.match(again.edits.at(-1), /já foi divulgado/);
  const other = command('owner1', 'russy-postar', { plataforma: 'youtube', link: 'https://www.youtube.com/watch?v=abc123' }, null, { id: '333333333333333333' });
  await ctx.app.handleCommand(other);
  assert.doesNotMatch(ctx.channels.get('C_YT').sent[0].payload.embeds[0].data.description, /<@333333333333333333>/);
});

test('/russy-postar é só para Owners', async () => {
  const ctx = build();
  const interaction = command('mod1', 'russy-postar', { plataforma: 'instagram', link: 'https://www.instagram.com/p/DAbc12345/' });
  await ctx.app.handleCommand(interaction);
  assert.match(interaction.replies[0].content, /Somente Owners/);
});

test('/russy-postar aceita link de perfil e publica divulgação de perfil', async () => {
  const ctx = build();
  const interaction = command('owner1', 'russy-postar', { plataforma: 'instagram', link: 'https://www.instagram.com/russ.oficial/' });
  await ctx.app.handleCommand(interaction);
  assert.match(interaction.edits.at(-1), /Divulgado/);
  const embed = ctx.channels.get('C_IG').sent[0].payload.embeds[0].data;
  assert.match(embed.title, /INSTAGRAM PROFILE/);
  assert.equal(embed.url, 'https://www.instagram.com/russ.oficial/');
  const twitch = command('owner1', 'russy-postar', { plataforma: 'twitch', link: 'https://www.twitch.tv/russlive' });
  await ctx.app.handleCommand(twitch);
  assert.match(ctx.channels.get('C_TW').sent[0].payload.embeds[0].data.title, /TWITCH CHANNEL/);
  const bad = command('owner1', 'russy-postar', { plataforma: 'instagram', link: 'https://example.com/x' });
  await ctx.app.handleCommand(bad);
  assert.match(bad.edits.at(-1), /Link inválido/);
});

test('/russy-postar no YouTube separa canal de vídeo', async () => {
  const ctx = build();
  await ctx.app.handleCommand(command('owner1', 'russy-postar', { plataforma: 'youtube', link: 'https://www.youtube.com/@russjazz' }));
  await ctx.app.handleCommand(command('owner1', 'russy-postar', { plataforma: 'youtube', link: 'https://www.youtube.com/watch?v=abc123' }));
  const sent = ctx.channels.get('C_YT').sent;
  assert.match(sent[0].payload.embeds[0].data.title, /YOUTUBE CHANNEL/);
  assert.match(sent[1].payload.embeds[0].data.title, /NEW YOUTUBE VIDEO/);
});

test('Owner clica no botão da plataforma e cadastra canais quantas vezes quiser; membro comum segue o fluxo normal', async () => {
  const ctx = build();
  const first = makeInteraction({ userId: 'owner1' });
  await ctx.app.startApplication(first, 'youtube');
  assert.equal(first.modals.length, 1);
  assert.match(first.modals[0].data.custom_id, /^owner-modal:youtube$/);
  for (const [id, name] of [[UC1, 'Canal A'], [UC2, 'Canal B']]) {
    const submit = makeInteraction({ userId: 'owner1', extra: { fields: { getTextInputValue: (key) => ({ profile_url: `https://www.youtube.com/channel/${id}`, name })[key] } } });
    await ctx.app.submitOwnerAccount(submit, 'youtube');
    assert.match(submit.edits.at(-1), /cadastrado/);
  }
  assert.equal(ctx.store.listAccounts('youtube').length, 2);
  const mod = makeInteraction({ userId: 'mod1' });
  await ctx.app.startApplication(mod, 'youtube');
  assert.doesNotMatch(mod.modals[0]?.data?.custom_id || '', /owner-modal/);
  const intruder = makeInteraction({ userId: 'mod1', extra: { fields: { getTextInputValue: () => 'x' } } });
  await ctx.app.submitOwnerAccount(intruder, 'youtube');
  assert.match(intruder.replies[0].content, /Somente Owners/);
});
