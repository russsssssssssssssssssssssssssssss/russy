const test = require('node:test');
const assert = require('node:assert/strict');
const { gifPayload, directUrl } = require('../src/gif');

test('gif: Giphy vira a mídia direta e vai só como imagem de embed, sem texto nem link', async () => {
  const payload = await gifPayload('https://giphy.com/gifs/latenightseth-seth-meyers-lnsm-TIPuG3hq1lu5wurzfd');
  assert.equal(payload.content, undefined);
  assert.equal(payload.embeds[0].data.image.url, 'https://media.giphy.com/media/TIPuG3hq1lu5wurzfd/giphy.gif');
  assert.equal(payload.embeds[0].data.title, undefined);
  assert.equal(payload.embeds[0].data.description, undefined);
});

test('gif: Tenor lê o endereço do gif na página e guarda; se a página falhar, cai para o link sozinho', async () => {
  let calls = 0;
  const page = '<meta itemprop="contentUrl" content="https://c.tenor.com/abc/tenor.gif">';
  const fetchOk = async () => { calls += 1; return { ok: true, text: async () => page }; };
  const url = 'https://tenor.com/view/free-gif-1';
  assert.equal(await directUrl(url, fetchOk), 'https://c.tenor.com/abc/tenor.gif');
  await directUrl(url, fetchOk);
  assert.equal(calls, 1);
  const failing = await gifPayload('https://tenor.com/view/outro-gif-2', async () => { throw new Error('rede'); });
  assert.deepEqual(failing, { content: 'https://tenor.com/view/outro-gif-2' });
  assert.equal(await gifPayload(''), null);
});
