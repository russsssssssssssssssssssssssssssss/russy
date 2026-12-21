const test = require('node:test');
const assert = require('node:assert/strict');
const { App } = require('../src/app');
const { Monitor } = require('../src/monitor');
const { parseCount } = require('../src/counts');
const { publicationMessage, postButtons } = require('../src/discord/embeds');
const { autoCaption } = require('../src/captions');
const { makeEnv, silent } = require('./helpers');
const { makeClient, makeInteraction, makeMember } = require('./discord-fakes');

test('parseCount entende k, mil, mi, milhão, M, bi, bilhão e outros idiomas', () => {
  const cases = {
    '1250': 1250, '1.250': 1250, '1.250.000': 1250000, '1,250': 1250, '200': 200,
    '1,2k': 1200, '1.2K': 1200, '10k': 10000, '1,2 mil': 1200, '10 mil': 10000, '3 mi': 3e6, '3 mi.': 3e6,
    '3 milhões': 3e6, '1 milhão': 1e6, '1,5 milhão': 1.5e6, '2.5M': 2.5e6, '2M': 2e6, '1 bi': 1e9, '1,2 bilhão': 1.2e9, '2 bilhões': 2e9,
    '1 billion': 1e9, '1.5 million': 1.5e6, '3 millones': 3e6, '1 mil millones': 1e9, '1,5 Mio.': 1.5e6, '2 Mrd': 2e9, '2 млн': 2e6, '1,5 млрд': 1.5e9,
    '1万': 1e4, '1.5万': 15000, '1億': 1e8, '  500 K ': 500000,
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(parseCount(input), expected, input);
  for (const bad of ['', 'abc', '1,5', '1.5', 'mil', '3 xyz', '1.2.3k', '-5', '1e5']) assert.ok(Number.isNaN(parseCount(bad)), `"${bad}" deveria ser inválido`);
});

function build(routes = {}) {
  const ctx = makeEnv({ routes, env: { AUTO_SOCIALS: '' } });
  const members = new Map([['u1', makeMember('u1', ['VERIFIED'])], ['u2', makeMember('u2', ['VERIFIED'])]]);
  const discord = makeClient(members);
  const monitor = new Monitor({ ...ctx, log: silent, notifier: null });
  const app = new App({ ...ctx, client: discord.client, monitor, log: silent });
  monitor.notifier = app;
  return { ...ctx, ...discord, members, app, monitor };
}

const form = (userId, values) => makeInteraction({ userId, extra: { fields: { getTextInputValue: (id) => { if (!(id in values)) throw new Error('campo'); return values[id]; } } } });

test('seguidores escritos como "1,2 mil" ou "3 mi" são aceitos; texto ilegível pede de novo', async () => {
  const ctx = build();
  const ok = form('u1', { profile_url: 'https://www.tiktok.com/@bia.music', followers: '1,2 mil' });
  await ctx.app.submitApplication(ok, 'tiktok');
  assert.equal(ctx.store.getCreator('u1', 'tiktok').followers, 1200);
  const big = form('u2', { profile_url: 'https://www.instagram.com/outra.pessoa/', followers: '3 mi' });
  await ctx.app.submitApplication(big, 'instagram');
  assert.equal(ctx.store.getCreator('u2', 'instagram').followers, 3000000);
  const bad = form('u1', { profile_url: 'https://www.instagram.com/bia.music/', followers: 'muitos' });
  await ctx.app.submitApplication(bad, 'instagram');
  assert.match(bad.edits.at(-1).content, /Não entendi/);
  assert.equal(ctx.store.getCreator('u1', 'instagram'), null);
});

test('Twitch não pede vínculo de conta: abre o formulário como o YouTube e usa o canal da API', async () => {
  const ctx = build({
    'POST https://id.twitch.tv/oauth2/token': { body: { access_token: 'app-token-aaaaaaaa', expires_in: 3600 } },
    'GET https://api.twitch.tv/helix/users': { body: { data: [{ id: '777', login: 'russlive', display_name: 'RussLive', profile_image_url: 'https://img.example/a.png' }] } },
  });
  const click = makeInteraction({ userId: 'u1' });
  await ctx.app.startApplication(click, 'twitch');
  assert.equal(click.modals.length, 1);
  assert.equal(click.replies.length, 0);
  const submit = form('u1', { profile_url: 'https://www.twitch.tv/RussLive', followers: '2k', description: 'Lives de jazz' });
  await ctx.app.submitApplication(submit, 'twitch');
  const creator = ctx.store.getCreator('u1', 'twitch');
  assert.equal(creator.status, 'pending');
  assert.equal(creator.external_id, '777');
  assert.equal(creator.followers, 2000);
  assert.equal(creator.description, 'Lives de jazz');
});

test('embed de divulgação traz texto automático com emojis, em português e inglês, estável por post', () => {
  const creator = { platform: 'youtube', user_id: 'acct:1', creator_name: 'RUSS' };
  const make = (id, kind) => publicationMessage(creator, { kind, id, url: 'https://www.youtube.com/watch?v=x', title: 'Titulo' }).embeds[0].data.description;
  const [pt, en] = autoCaption('post', 'vid1');
  const text = make('vid1', 'post');
  assert.ok(text.includes(pt) && text.includes(en));
  assert.equal(make('vid1', 'post'), text);
  const [livePt] = autoCaption('live', 'live1');
  assert.ok(make('live1', 'live').includes(livePt));
  const [profilePt] = autoCaption('profile', 'p1');
  assert.ok(make('p1', 'profile').includes(profilePt));
  const custom = publicationMessage(creator, { kind: 'post', id: 'v2', url: 'https://www.youtube.com/watch?v=y', text: 'Minha nota' }).embeds[0].data.description;
  assert.match(custom, /Minha nota/);
});

function fakePost(ctx, platform = 'youtube') {
  const message = publicationMessage({ platform, user_id: 'acct:1', creator_name: 'RUSS' }, { kind: 'post', id: 'v1', url: 'https://www.youtube.com/watch?v=x', title: 'T' });
  const row = message.components[0].toJSON();
  const components = [{ components: row.components.map((item) => ({ ...item, label: item.label, emoji: item.emoji })) }];
  return { id: 'msg-1', components, embeds: [{ title: '🎷 RUSS │ NEW YOUTUBE VIDEO' }], thread: null, startThread: async (options) => { components.thread = options; return { id: 'thread-1' }; } };
}

test('curtir uma divulgação alterna o 💛, mostra a contagem e mantém comentar e abrir', async () => {
  const ctx = build();
  const message = fakePost(ctx);
  const updates = [];
  const click = (userId) => makeInteraction({ userId, extra: { message, update: async (payload) => { updates.push(payload); } } });
  await ctx.app.handlePostLike(click('u1'), 'youtube');
  await ctx.app.handlePostLike(click('u2'), 'youtube');
  const buttons = updates.at(-1).components[0].toJSON().components;
  assert.equal(buttons[0].label, '2');
  assert.equal(buttons[0].custom_id, 'plike:youtube');
  assert.equal(buttons[1].custom_id, 'pcomment:youtube');
  assert.equal(buttons[2].url, 'https://www.youtube.com/watch?v=x');
  await ctx.app.handlePostLike(click('u1'), 'youtube');
  assert.equal(updates.at(-1).components[0].toJSON().components[0].label, '1');
  await ctx.app.handlePostLike(click('u2'), 'youtube');
  assert.equal(updates.at(-1).components[0].toJSON().components[0].label, undefined);
});

test('comentar entrega um comentário pronto só para o membro, com o link, sem criar thread', async () => {
  const ctx = build();
  const message = fakePost(ctx);
  const replies = [];
  await ctx.app.handlePostComment(makeInteraction({ userId: 'u1', extra: { message, reply: async (payload) => { replies.push(payload); } } }), 'youtube');
  assert.equal(replies.length, 1);
  assert.match(replies[0].content, /Comentário pronto/);
  assert.match(replies[0].content, /https:\/\/www\.youtube\.com\/watch\?v=x/);
  assert.ok(replies[0].flags);
  const built = publicationMessage({ platform: 'youtube', user_id: 'acct:1', creator_name: 'RUSS' }, { kind: 'post', id: 'v1', url: 'https://www.youtube.com/watch?v=x', title: 'T' });
  const buttons = built.components[0].toJSON().components;
  assert.equal(buttons[1].custom_id, 'pcomment:youtube');
  assert.equal(buttons[1].url, undefined);
});

test('Instagram e TikTok aceitam só o nome de usuário; YouTube e Twitch seguem pedindo link', async () => {
  const ctx = build();
  await ctx.app.submitApplication(form('u1', { profile_url: '@bia.music', followers: '1,2 mil' }), 'tiktok');
  const tiktok = ctx.store.getCreator('u1', 'tiktok');
  assert.equal(tiktok.profile_url, 'https://www.tiktok.com/@bia.music');
  assert.equal(tiktok.followers, 1200);
  await ctx.app.submitApplication(form('u2', { profile_url: 'outra.pessoa', followers: '3 mi' }), 'instagram');
  assert.equal(ctx.store.getCreator('u2', 'instagram').profile_url, 'https://www.instagram.com/outra.pessoa/');
  const { applicationModal } = require('../src/discord/embeds');
  const fieldsOf = (platform) => applicationModal(platform).toJSON().components.map((item) => item.component.custom_id);
  assert.deepEqual(fieldsOf('instagram'), ['profile_url', 'followers']);
  assert.deepEqual(fieldsOf('youtube'), ['profile_url', 'followers', 'description']);
  assert.match(JSON.stringify(applicationModal('instagram').toJSON()), /Nome de usuário/);
  assert.match(JSON.stringify(applicationModal('youtube').toJSON()), /Link do canal/);
});

test('painel de influenciadores usa o banner empacotado como anexo', () => {
  const { buildInfluencerPanel } = require('../src/panel');
  const panel = buildInfluencerPanel({});
  assert.equal(panel.embeds[0].toJSON().image.url, 'attachment://influencer-banner.png');
  assert.equal(panel.files.length, 1);
  assert.ok(require('node:fs').existsSync(require('node:path').join(__dirname, '..', 'assets', 'influencer-banner.png')));
});

test('painel de influenciadores mostra contagem ao vivo e não cita mínimo de seguidores', () => {
  const { buildInfluencerPanel } = require('../src/panel');
  const panel = buildInfluencerPanel({ youtube: 'Y1' }, { counts: { youtube: 3, twitch: 1 }, updatedAt: 1 });
  const data = panel.embeds[0].toJSON();
  const text = JSON.stringify(data);
  assert.ok(!/200/.test(text));
  assert.ok(data.fields.some((field) => field.value.includes('**3** criadores') && field.value.includes('<#Y1>')));
  assert.match(data.footer.text, /4 criadores/);
  assert.equal(data.fields.length, 4);
});

test('contagem do painel soma aprovados e canais cadastrados pelos Owners', () => {
  const ctx = build();
  ctx.store.addAccount({ platform: 'youtube', handle: 'russ', externalId: 'UC1', name: 'RUSS', profileUrl: 'https://www.youtube.com/@russ', addedBy: 'o1' });
  assert.equal(ctx.app.panelStats().counts.youtube, 1);
});

function ytRoutes(id, handle, followers) {
  return { 'GET https://www.googleapis.com/youtube/v3/channels': { body: { items: [{ id, snippet: { title: handle, customUrl: `@${handle}`, thumbnails: {} }, statistics: { subscriberCount: String(followers) } }] } } };
}

test('membro com YouTube aprovado cadastra canal extra: fica pendente até a Staff aprovar, limite de 5', async () => {
  const ctx = build(ytRoutes('UCaaaaaaaaaaaaaaaaaaaaaa', 'segundo', 500));
  ctx.store.saveCreator('u1', 'youtube', { creator_name: 'Primeiro', handle: 'primeiro', external_id: 'UCzzzzzzzzzzzzzzzzzzzzzz', profile_url: 'https://www.youtube.com/@primeiro', status: 'approved', monitoring: 'active', followers: 300 });
  const click = makeInteraction({ userId: 'u1' });
  await ctx.app.startApplication(click, 'youtube');
  assert.equal(click.modals.length, 1);
  assert.match(JSON.stringify(click.modals[0].toJSON ? click.modals[0].toJSON() : click.modals[0]), /extra-modal:youtube/);
  const submit = form('u1', { profile_url: 'https://www.youtube.com/@segundo', followers: '500' });
  await ctx.app.submitExtraChannel(submit, 'youtube');
  assert.ok(ctx.store.listAccounts('youtube').length, submit.edits.at(-1).content);
  const pending = ctx.store.listAccounts('youtube').find((item) => item.handle === 'segundo');
  assert.equal(pending.status, 'pending');
  assert.equal(pending.added_by, 'u1');
  assert.equal(ctx.store.listMonitored('youtube').some((item) => item.account_id === pending.id), false);
  const sent = ctx.channels.get('REVIEW').sent.at(-1).payload;
  assert.equal(sent.components[0].toJSON().components[0].custom_id, `chan:approve:${pending.id}`);
});

test('Staff aprova canal extra: passa a ser monitorado; membro comum não decide; rejeição apaga', async () => {
  const ctx = build();
  const acct = ctx.store.addPendingAccount({ platform: 'youtube', handle: 'extra', externalId: 'UCbbbbbbbbbbbbbbbbbbbbbb', name: 'Extra', profileUrl: 'https://www.youtube.com/@extra', addedBy: 'u1', followers: 10 });
  const blocked = makeInteraction({ userId: 'u2', extra: { update: async () => {} } });
  await ctx.app.handleChannelReview(blocked, 'approve', String(acct.id));
  assert.equal(ctx.store.getAccount(acct.id).status, 'pending');
  const staff = makeInteraction({ userId: 'mod1', extra: { update: async () => {} } });
  ctx.members.set('mod1', makeMember('mod1', ['MOD']));
  await ctx.app.handleChannelReview(staff, 'approve', String(acct.id));
  assert.equal(ctx.store.getAccount(acct.id).status, 'approved');
  assert.equal(ctx.store.listMonitored('youtube').some((item) => item.account_id === acct.id), true);
  const other = ctx.store.addPendingAccount({ platform: 'youtube', handle: 'nao', externalId: 'UCcccccccccccccccccccccc', name: 'Nao', profileUrl: 'https://www.youtube.com/@nao', addedBy: 'u1', followers: 10 });
  await ctx.app.handleChannelReview(makeInteraction({ userId: 'mod1', extra: { update: async () => {} } }), 'reject', String(other.id));
  assert.equal(ctx.store.getAccount(other.id), null);
});

test('limite de 5 canais de YouTube por membro', async () => {
  const ctx = build();
  ctx.store.saveCreator('u1', 'youtube', { creator_name: 'P', handle: 'p', external_id: 'UCzzzzzzzzzzzzzzzzzzzzzz', profile_url: 'https://www.youtube.com/@p', status: 'approved', monitoring: 'active', followers: 300 });
  for (let i = 0; i < 4; i += 1) ctx.store.addPendingAccount({ platform: 'youtube', handle: `c${i}`, externalId: `UC${String(i).repeat(22)}`, name: `C${i}`, profileUrl: `https://www.youtube.com/@c${i}`, addedBy: 'u1', followers: 10 });
  assert.equal(ctx.store.countMemberChannels('u1', 'youtube'), 5);
  const click = makeInteraction({ userId: 'u1' });
  await ctx.app.startApplication(click, 'youtube');
  assert.equal(click.modals.length, 0);
  assert.match(click.replies[0].content, /limite de 5/);
});

test('decisão do canal extra pelo painel web aprova mesmo se a mensagem de análise sumiu', async () => {
  const ctx = build();
  const acct = ctx.store.addPendingAccount({ platform: 'youtube', handle: 'webx', externalId: 'UCdddddddddddddddddddddd', name: 'WebX', profileUrl: 'https://www.youtube.com/@webx', addedBy: 'u1', followers: 50 });
  ctx.store.setAccountReview(acct.id, 'REVIEW', 'inexistente');
  const text = await ctx.app.decideChannelFromWeb('mod1', 'approve', String(acct.id));
  assert.match(text, /aprovado/);
  assert.equal(ctx.store.getAccount(acct.id).status, 'approved');
  assert.match(await ctx.app.decideChannelFromWeb('mod1', 'approve', String(acct.id)), /já foi decidido/);
});

test('comentar entrega 4 comentários prontos diferentes, em pt e en, para qualquer rede, sem modal nem thread', async () => {
  const ctx = build();
  for (const platform of ['tiktok', 'instagram', 'youtube']) {
    const message = fakePost(ctx, platform);
    const interaction = makeInteraction({ userId: 'u1', extra: { message } });
    await ctx.app.handlePostComment(interaction, platform);
    assert.equal(interaction.modals.length, 0);
    const text = interaction.replies[0].content;
    assert.match(text, /Comentário pronto/);
    assert.match(text, /https:\/\/www\.youtube\.com\/watch\?v=x/);
    assert.equal((text.match(/^\*\*\d\*\*$/gm) || []).length, 4);
    const blocks = text.split('```').filter((_, index) => index % 2 === 1).map((item) => item.trim());
    assert.equal(blocks.length, 8);
    assert.equal(new Set(blocks).size, 8);
    assert.ok(interaction.replies[0].flags);
  }
  assert.equal(fakePost(ctx).components.thread, undefined);
});

test('botão Comentar mostra Comentar · Comment', () => {
  const built = publicationMessage({ platform: 'tiktok', user_id: 'acct:1', creator_name: 'RUSS' }, { kind: 'post', id: 'v1', url: 'https://www.tiktok.com/@a/video/1', title: 'T' });
  assert.equal(built.components[0].toJSON().components[1].label, 'Comentar · Comment');
});

test('card de inscrição aprovado vira um cartão verde compacto, sem campos', () => {
  const { reviewMessage } = require('../src/discord/embeds');
  const reviewEmbed = (creator) => reviewMessage(creator).embeds[0];
  const base = { platform: 'instagram', user_id: 'U1', creator_name: 'Nerezza', handle: 'n', reviewed_by: 'O1', created_at: 1 };
  const approved = reviewEmbed({ ...base, status: 'approved' }).toJSON();
  assert.equal(approved.color, 0x2ECC71);
  assert.equal(approved.fields, undefined);
  assert.match(approved.description, /<@U1>.*Nerezza.*<@O1>/);
  assert.ok(reviewEmbed({ ...base, status: 'pending', followers: 1, monitoring: 'inactive' }).toJSON().fields.length >= 5);
});
