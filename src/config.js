const path = require('node:path');
const { parseKey } = require('./lib/crypto');
const { registerSecret } = require('./lib/logger');
const { PLATFORM_KEYS } = require('./platforms');

const list = (value) => (value || '').split(',').map((item) => item.trim()).filter(Boolean);
const text = (value) => (value || '').trim() || null;

function interval(value, fallback, minimum) {
  return Math.max(minimum, Number(value) || fallback);
}

function resolvePublicUrl(env) {
  const raw = text(env.PUBLIC_BASE_URL) || (text(env.RAILWAY_PUBLIC_DOMAIN) ? `https://${text(env.RAILWAY_PUBLIC_DOMAIN)}` : null);
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('PUBLIC_BASE_URL inválida. Exemplo: https://seu-servico.up.railway.app');
  }
  if (url.protocol !== 'https:') throw new Error('PUBLIC_BASE_URL precisa usar https://');
  return url.origin;
}

function resolveDatabase(env) {
  const configured = text(env.DATABASE_PATH) || '/data/russy.json';
  if (configured.toLowerCase().endsWith('.json')) {
    return { databasePath: path.join(path.dirname(configured), 'russy-v11.sqlite'), legacyPath: configured };
  }
  return { databasePath: configured, legacyPath: text(env.LEGACY_DATABASE_PATH) || path.join(path.dirname(configured), 'russy.json') };
}

function loadConfig(env = process.env) {
  const required = ['DISCORD_TOKEN', 'CLIENT_ID', 'GUILD_ID', 'VERIFIED_ROLE_ID', 'ADMIN_ROLE_ID', 'SOCIALS_INFO_ID', 'APPROVAL_CHANNEL_ID', 'RANDOM_CALL_ID'];
  const missing = required.filter((key) => !text(env[key]));
  const roleIds = {};
  const channelIds = {};
  for (const platform of PLATFORM_KEYS) {
    const prefix = platform.toUpperCase();
    roleIds[platform] = text(env[`${prefix}_ROLE_ID`]);
    channelIds[platform] = text(env[`${prefix}_ID`]);
    if (!roleIds[platform]) missing.push(`${prefix}_ROLE_ID`);
    if (!channelIds[platform]) missing.push(`${prefix}_ID`);
  }
  if (missing.length) throw new Error(`Variáveis ausentes no Railway: ${missing.join(', ')}`);

  const config = {
    token: text(env.DISCORD_TOKEN),
    clientId: text(env.CLIENT_ID),
    guildId: text(env.GUILD_ID),
    applicationChannelId: text(env.SOCIALS_INFO_ID),
    reviewChannelId: text(env.APPROVAL_CHANNEL_ID),
    logChannelId: text(env.LOG_CHANNEL_ID),
    logChannels: { messages: text(env.LOG_MESSAGES_ID), members: text(env.LOG_MEMBERS_ID), voice: text(env.LOG_VOICE_ID), moderation: text(env.LOG_MOD_ID) },
    logPrivileged: env.LOG_PRIVILEGED === 'true',
    verifiedRoleId: text(env.VERIFIED_ROLE_ID),
    ownerRoleId: text(env.ADMIN_ROLE_ID),
    modRoleId: text(env.MOD_ROLE_ID),
    autoPlatforms: list(env.AUTO_SOCIALS).map((item) => item.toLowerCase()).filter((item) => ['instagram', 'tiktok'].includes(item)),
    dailyPostLimit: interval(env.DAILY_POST_LIMIT, 5, 1),
    panel: {
      clientSecret: text(env.DISCORD_CLIENT_SECRET),
      sessionHours: interval(env.PANEL_SESSION_HOURS, 8, 1),
    },
    roleIds,
    channelIds,
    randomCallId: text(env.RANDOM_CALL_ID),
    excludedChannelIds: list(env.EXCLUDED_CHANNEL_IDS),
    excludedCategoryIds: list(env.EXCLUDED_CATEGORY_IDS),
    excludedNameWords: (env.EXCLUDED_NAME_WORDS === undefined ? 'owner,owners,staff,suporte,support,crianca,criancas,kids,kid,infantil' : env.EXCLUDED_NAME_WORDS).split(',').map((word) => word.trim().toLowerCase()).filter(Boolean),
    ...resolveDatabase(env),
    port: Number(env.PORT) || 3000,
    publicUrl: resolvePublicUrl(env),
    encryptionKey: parseKey(env.TOKEN_ENCRYPTION_KEY),
    privacyContact: text(env.PRIVACY_CONTACT),
    minimumFollowers: Math.max(0, Number(process.env.MIN_FOLLOWERS || 0) || 0),
    maxPublicationAgeMs: interval(env.MAX_PUBLICATION_AGE_HOURS, 72, 1) * 3_600_000,
    instagram: {
      clientId: text(env.INSTAGRAM_APP_ID),
      clientSecret: text(env.INSTAGRAM_APP_SECRET),
      configId: text(env.INSTAGRAM_CONFIG_ID),
      metaAppSecret: text(env.META_APP_SECRET),
      apiVersion: text(env.INSTAGRAM_API_VERSION) || 'v27.0',
      pollMs: interval(env.INSTAGRAM_POLL_INTERVAL_MS, 300_000, 120_000),
    },
    tiktok: {
      clientKey: text(env.TIKTOK_CLIENT_KEY),
      clientSecret: text(env.TIKTOK_CLIENT_SECRET),
      scopes: list(env.TIKTOK_SCOPES || 'user.info.basic,video.list'),
      usePkce: env.TIKTOK_USE_PKCE === 'true',
      pollMs: interval(env.TIKTOK_POLL_INTERVAL_MS, 300_000, 120_000),
      verificationFile: text(env.TIKTOK_VERIFICATION_FILE),
      verificationContent: text(env.TIKTOK_VERIFICATION_CONTENT),
    },
    youtube: {
      apiKey: text(env.YOUTUBE_API_KEY),
      pollMs: interval(env.YOUTUBE_POLL_INTERVAL_MS, 180_000, 180_000),
    },
    twitch: {
      clientId: text(env.TWITCH_CLIENT_ID),
      clientSecret: text(env.TWITCH_CLIENT_SECRET),
      pollMs: interval(env.TWITCH_POLL_INTERVAL_MS, 60_000, 60_000),
      reconnectGraceMs: Math.max(0, Number(env.TWITCH_RECONNECT_GRACE_MS ?? 300_000) || 0),
    },
  };
  for (const secret of [config.token, config.panel.clientSecret, config.instagram.clientSecret, config.instagram.metaAppSecret, config.tiktok.clientSecret, config.youtube.apiKey, config.twitch.clientSecret, text(env.TOKEN_ENCRYPTION_KEY)]) {
    registerSecret(secret);
  }
  return config;
}

module.exports = { loadConfig };
