const { createInstagram } = require('./instagram');
const { createTikTok } = require('./tiktok');
const { createTwitch } = require('./twitch');
const { createYouTube } = require('./youtube');

function createProviders(config, http, options) {
  return {
    instagram: createInstagram(config, http, options),
    tiktok: createTikTok(config, http, options),
    youtube: createYouTube(config, http, options),
    twitch: createTwitch(config, http, options),
  };
}

module.exports = { createProviders };
