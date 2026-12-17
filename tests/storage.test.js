const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openStore } = require('../src/storage');
const { TokenVault } = require('../src/lib/crypto');
const { makeEnv, seedCreator, silent, tempDir } = require('./helpers');

test('dados e tokens persistem após reinicialização e o token fica cifrado no disco', () => {
  const env = makeEnv();
  seedCreator(env.store, '10', 'instagram');
  env.store.saveTokens('10', 'instagram', { accessToken: 'IGQSEGREDO-ACCESS-123456', refreshToken: null, scopes: ['instagram_business_basic'], accessExpiresAt: 99 });
  env.store.addPublication('instagram', '10', { id: 'm1', url: 'https://x' }, 'sent');
  env.store.close();
  const raw = fs.readFileSync(env.config.databasePath);
  assert.equal(raw.includes('IGQSEGREDO-ACCESS-123456'), false);

  const reopened = openStore({ databasePath: env.config.databasePath, legacyPath: env.config.legacyPath, vault: env.vault, log: silent });
  assert.equal(reopened.getCreator('10', 'instagram').status, 'approved');
  assert.equal(reopened.getTokens('10', 'instagram').accessToken, 'IGQSEGREDO-ACCESS-123456');
  assert.ok(reopened.getPublication('instagram', 'm1'));
  reopened.close();
});

test('chave de criptografia errada não decifra e o contexto é amarrado à conta', () => {
  const env = makeEnv();
  seedCreator(env.store, '10', 'instagram');
  seedCreator(env.store, '11', 'instagram');
  env.store.saveTokens('10', 'instagram', { accessToken: 'tok-aaaaaaaaaaaa', scopes: [] });
  const wrong = new TokenVault(Buffer.alloc(32, 7));
  const payload = env.store.sql('SELECT payload FROM tokens WHERE user_id = ?').get('10').payload;
  assert.throws(() => wrong.decrypt(payload, 'instagram:10'));
  assert.throws(() => env.vault.decrypt(payload, 'instagram:11'));
});

test('migração da V10 importa cadastros, curtidas e painel sem apagar o original', () => {
  const dir = tempDir();
  const legacy = path.join(dir, 'russy.json');
  const original = JSON.stringify({
    applications: {
      'u1:youtube': { userId: 'u1', username: 'ana', platform: 'youtube', profileUrl: 'https://www.youtube.com/channel/UC1234567890123456789012', followers: 900, status: 'approved', reviewedBy: 'o1', reviewedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z', publishedChannelId: 'C', publishedMessageId: 'M' },
      'u2:instagram': { userId: 'u2', username: 'bia', platform: 'instagram', profileUrl: 'https://www.instagram.com/bia/', followers: 300, status: 'approved', createdAt: '2026-01-02T00:00:00Z' },
      'u3:tiktok': { userId: 'u3', username: 'caio', platform: 'tiktok', profileUrl: 'https://www.tiktok.com/@caio', followers: 250, status: 'rejected', rejectionReason: 'x', createdAt: '2026-01-02T00:00:00Z' },
    },
    likes: { 'u1:youtube': ['a', 'b'] },
    youtubeLastVideo: { UC1234567890123456789012: 'vid-antigo' },
    panelMessageId: 'P1', panelChannelId: 'PC',
  });
  fs.writeFileSync(legacy, original);
  const env = makeEnv({ env: { DATABASE_PATH: path.join(dir, 'novo.sqlite'), LEGACY_DATABASE_PATH: legacy } });
  const { store } = env;
  assert.equal(store.getCreator('u1', 'youtube').status, 'approved');
  assert.equal(store.getCreator('u1', 'youtube').latest_publication_id, 'vid-antigo');
  assert.ok(store.getPublication('youtube', 'vid-antigo'), 'vídeo antigo vira linha de base e não será anunciado');
  assert.equal(store.getCreator('u2', 'instagram').monitoring, 'needs_authorization', 'Instagram migrado precisa reconectar');
  assert.equal(store.getCreator('u3', 'tiktok').monitoring, 'inactive');
  assert.equal(store.countLikes('u1', 'youtube'), 2);
  assert.equal(store.getMeta('panel_message_id'), 'P1');
  assert.equal(fs.readFileSync(legacy, 'utf8'), original);
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some((name) => name.startsWith('russy-v10-')));
  store.close();
  const again = openStore({ databasePath: path.join(dir, 'novo.sqlite'), legacyPath: legacy, vault: env.vault, log: silent });
  assert.equal(again.sql('SELECT COUNT(*) n FROM creators').get().n, 3, 'segunda inicialização não duplica');
  again.close();
});

test('banco antigo ilegível interrompe a inicialização sem alterar nada', () => {
  const dir = tempDir();
  const legacy = path.join(dir, 'russy.json');
  fs.writeFileSync(legacy, '{quebrado');
  assert.throws(() => makeEnv({ env: { DATABASE_PATH: path.join(dir, 'n.sqlite'), LEGACY_DATABASE_PATH: legacy } }), /ilegível/);
  assert.equal(fs.readFileSync(legacy, 'utf8'), '{quebrado');
});

test('mesmo canal não pode ser ativo para dois membros', () => {
  const { store } = makeEnv();
  seedCreator(store, '1', 'tiktok', { external_id: 'same' });
  assert.throws(() => seedCreator(store, '2', 'tiktok', { external_id: 'same' }));
  assert.ok(store.findConflict('tiktok', '2', { externalId: 'same' }));
  store.changeStatus('1', 'tiktok', 'approved', 'revoked');
  assert.equal(store.findConflict('tiktok', '2', { externalId: 'same' }), null);
});

test('discardAllTokens apaga autorizações e marca contas para reconexão', () => {
  const { makeEnv, seedCreator } = require('./helpers');
  const ctx = makeEnv();
  seedCreator(ctx.store, 'u1', 'instagram', { auth_state: 'active' });
  ctx.store.saveTokens('u1', 'instagram', { accessToken: 'tok-aaaaaaaaaaaaaa', scopes: [] });
  seedCreator(ctx.store, 'u2', 'youtube', { auth_state: 'none' });
  assert.equal(ctx.store.discardAllTokens(), 1);
  assert.equal(ctx.store.getTokens('u1', 'instagram'), null);
  assert.equal(ctx.store.getCreator('u1', 'instagram').monitoring, 'needs_authorization');
  assert.equal(ctx.store.getCreator('u2', 'youtube').monitoring, 'active');
});
