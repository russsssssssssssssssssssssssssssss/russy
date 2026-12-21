const { EmbedBuilder } = require('discord.js');

const cache = new Map();
const GIPHY = /^https:\/\/giphy\.com\/gifs\/(?:[^/?#]*-)?([A-Za-z0-9]+)\/?(?:[?#].*)?$/;
const TENOR = /^https:\/\/tenor\.com\/view\//;
const CONTENT_URL = /itemprop="contentUrl"\s+content="(https:\/\/[^"]+\.gif)"/i;

async function directUrl(url, fetchImpl = globalThis.fetch) {
  const giphy = GIPHY.exec(url);
  if (giphy) return `https://media.giphy.com/media/${giphy[1]}/giphy.gif`;
  if (!TENOR.test(url) || typeof fetchImpl !== 'function') return null;
  if (cache.has(url)) return cache.get(url);
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(4000), headers: { 'user-agent': 'Mozilla/5.0' } });
    const html = response.ok ? await response.text() : '';
    const found = CONTENT_URL.exec(html)?.[1] || null;
    if (found) cache.set(url, found);
    return found;
  } catch {
    return null;
  }
}

async function gifPayload(url, fetchImpl) {
  if (!url) return null;
  const direct = await directUrl(url, fetchImpl);
  if (direct) return { embeds: [new EmbedBuilder().setImage(direct)] };
  return { content: url };
}

async function sendWithGif(target, text, url, options = {}, fetchImpl) {
  const direct = url ? await directUrl(url, fetchImpl) : null;
  if (!direct) return target.send({ content: [options.content, text].filter(Boolean).join('\n'), ...omitContent(options) });
  const embed = new EmbedBuilder().setColor(0x2b2d31).setDescription(text).setImage(direct);
  return target.send({ ...options, embeds: [embed] });
}

function omitContent({ content, ...rest }) {
  return rest;
}

module.exports = { gifPayload, directUrl, sendWithGif };
