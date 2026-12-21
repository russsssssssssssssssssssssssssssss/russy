const test = require('node:test');
const assert = require('node:assert/strict');
const { parseYouTubeLink } = require('../src/platforms');

test('parseYouTubeLink reconhece vídeo, Short, live e post da comunidade', () => {
  assert.deepEqual(parseYouTubeLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3'), { type: 'video', id: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
  assert.deepEqual(parseYouTubeLink('https://youtu.be/dQw4w9WgXcQ?si=x'), { type: 'video', id: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
  assert.deepEqual(parseYouTubeLink('https://www.youtube.com/shorts/cdVoZklIk8o'), { type: 'short', id: 'cdVoZklIk8o', url: 'https://www.youtube.com/shorts/cdVoZklIk8o' });
  assert.equal(parseYouTubeLink('https://www.youtube.com/live/dQw4w9WgXcQ').type, 'video');
  assert.equal(parseYouTubeLink('https://www.youtube.com/post/UgkxABCDEFGHIJKLMN').type, 'post');
  assert.equal(parseYouTubeLink('https://www.youtube.com/@canal'), null);
  assert.equal(parseYouTubeLink('http://www.youtube.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(parseYouTubeLink('https://evil.example/watch?v=dQw4w9WgXcQ'), null);
});

test('botão Comentar mostra o total de comentários', () => {
  const { postButtons } = require('../src/discord/embeds');
  const labels = (comments) => postButtons('youtube', 0, { label: 'WATCH', emoji: '▶️', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, comments).toJSON().components.map((item) => item.label);
  assert.equal(labels(null)[1], 'Comentar · Comment');
  assert.equal(labels(0)[1], 'Comentar · Comment');
  assert.equal(labels(37)[1], 'Comentar · 37');
  assert.equal(labels(1250)[1], 'Comentar · 1.3k');
});
