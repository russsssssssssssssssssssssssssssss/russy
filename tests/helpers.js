const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig } = require('../src/config');
const { openStore } = require('../src/storage');
const { TokenVault } = require('../src/lib/crypto');
const { createHttp } = require('../src/lib/http');
const { createProviders } = require('../src/integrations');
const { AccountTokens } = require('../src/oauth/accounts');
const { OAuthService } = require('../src/oauth/service');

const silent = { info() {}, warn() {}, error() {} };
const KEY = '11'.repeat(32);

const ENV = {
  DISCORD_TOKEN: 'discord-token-aaaaaaaa', CLIENT_ID: '1', GUILD_ID: 'G', ADMIN_ROLE_ID: 'OWNER', VERIFIED_ROLE_ID: 'VERIFIED',
  SOCIALS_INFO_ID: 'SOC', APPROVAL_CHANNEL_ID: 'REVIEW', LOG_CHANNEL_ID: 'LOG', LOG_SOCIAL_ID: 'LOGSOC', RANDOM_CALL_ID: 'RANDOM',
  INSTAGRAM_ROLE_ID: 'R_IG', TIKTOK_ROLE_ID: 'R_TT', YOUTUBE_ROLE_ID: 'R_YT', TWITCH_ROLE_ID: 'R_TW',
  INSTAGRAM_ID: 'C_IG', TIKTOK_ID: 'C_TT', YOUTUBE_ID: 'C_YT', TWITCH_ID: 'C_TW',
  PUBLIC_BASE_URL: 'https://russy.example.com', AUTO_SOCIALS: 'instagram,tiktok', STAFF_ROLE_IDS: 'MOD,CREATOR,SECRETARIAT', DISCORD_CLIENT_SECRET: 'discord-secret-xxxxxxxx', TOKEN_ENCRYPTION_KEY: KEY,
  INSTAGRAM_APP_ID: 'igid', INSTAGRAM_APP_SECRET: 'ig-secret-xxxxxxxx', INSTAGRAM_CONFIG_ID: 'cfg123', TIKTOK_CLIENT_KEY: 'ttkey', TIKTOK_CLIENT_SECRET: 'tt-secret-xxxxxxxx',
  TWITCH_CLIENT_ID: 'twid', TWITCH_CLIENT_SECRET: 'tw-secret-xxxxxxxx', YOUTUBE_API_KEY: 'yt-key-xxxxxxxx',
};

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'russy-'));
}

function makeConfig(dir, extra = {}) {
  const config = loadConfig({ ...ENV, DATABASE_PATH: path.join(dir, 'russy-v11.sqlite'), LEGACY_DATABASE_PATH: path.join(dir, 'russy.json'), ...extra });
  config.twitchSecret = 'twitch-secret-123';
  return config;
}

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, options = {}) => {
    const target = new URL(url);
    const key = `${options.method || 'GET'} ${target.origin}${target.pathname}`;
    calls.push({ key, url: target, options });
    const route = routes[key];
    if (!route) throw new Error(`rota não simulada: ${key}`);
    const result = typeof route === 'function' ? await route({ url: target, options, calls }) : route;
    const { status = 200, body = {}, headers = {} } = result;
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return new Response(text, { status, headers });
  };
  impl.calls = calls;
  return impl;
}

function makeEnv({ routes = {}, env = {}, now = Date.now, clock } = {}) {
  const dir = tempDir();
  const config = makeConfig(dir, env);
  const vault = new TokenVault(config.encryptionKey);
  const clockFn = clock || now;
  const store = openStore({ databasePath: config.databasePath, legacyPath: config.legacyPath, vault, log: silent, now: clockFn });
  const fetchImpl = fakeFetch(routes);
  const http = createHttp({ fetchImpl, retryDelayMs: 1 });
  const providers = createProviders(config, http, { now: clockFn });
  const accounts = new AccountTokens({ store, providers, log: silent });
  const oauth = new OAuthService({ config, store, vault, providers, log: silent, now: clockFn });
  return { dir, config, vault, store, fetchImpl, http, providers, accounts, oauth };
}

function seedCreator(store, userId, platform, fields = {}) {
  return store.saveCreator(userId, platform, {
    username: `user${userId}`, external_id: `ext-${userId}-${platform}`, creator_name: `Nome ${userId}`, handle: `handle${userId}`,
    profile_url: `https://example.com/${userId}`, followers: 500, followers_verified: true, ownership_verified: true,
    status: 'approved', monitoring: 'active', monitor_since: 1000, auth_state: 'active', ...fields,
  });
}

module.exports = { ENV, KEY, fakeFetch, makeConfig, makeEnv, seedCreator, silent, tempDir };

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, ...rest) => {
  if (String(url).startsWith('https://tenor.com/view/')) {
    const html = '<meta itemprop="contentUrl" content="https://c.tenor.com/test/tenor.gif">';
    return { ok: true, text: async () => html };
  }
  return realFetch(url, ...rest);
};
