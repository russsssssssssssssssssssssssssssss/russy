const test = require('node:test');
const assert = require('node:assert/strict');
const { parseProfile } = require('../src/platforms');

test('YouTube aceita URL de canal, @handle e URL com handle', () => {
  assert.equal(parseProfile('youtube', 'https://www.youtube.com/channel/UC1234567890123456789012').externalId, 'UC1234567890123456789012');
  assert.equal(parseProfile('youtube', '@meucanal').handle, 'meucanal');
  assert.equal(parseProfile('youtube', 'https://www.youtube.com/@meucanal').handle, 'meucanal');
});

test('Twitch aceita URL do canal; login solto e domínio falso são recusados', () => {
  assert.equal(parseProfile('twitch', 'https://www.twitch.tv/Ana_Live').handle, 'ana_live');
  assert.equal(parseProfile('twitch', 'ana_live').ok, false);
  assert.equal(parseProfile('twitch', 'https://twitch.tv.evil.com/ana').ok, false);
});

test('URLs com protocolo inseguro ou domínio de outra plataforma são recusadas', () => {
  for (const [platform, value] of [['instagram', 'javascript:alert(1)'], ['instagram', 'http://www.instagram.com/a'], ['instagram', 'https://www.instagram.com.evil.io/a'], ['tiktok', 'https://example.com/@a'], ['youtube', 'file:///etc/passwd']]) {
    assert.equal(parseProfile(platform, value).ok, false, `${platform} ${value}`);
  }
});

test('Instagram e TikTok: link de publicação no lugar do perfil é recusado', () => {
  assert.equal(parseProfile('instagram', 'https://www.instagram.com/p/ABC123/').ok, false);
  assert.equal(parseProfile('tiktok', 'https://www.tiktok.com/@a/video/123').ok, false);
  assert.equal(parseProfile('instagram', 'https://www.instagram.com/bia.music/').handle, 'bia.music');
});
