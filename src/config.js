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

const SHOP_DEFAULTS = [
  { roleId: '1576761534183383050', name: 'Maguns Opus-Infindável / Opus Ω — Eternum', brl: 1000, usd: 176.13 },
  { roleId: '1576761513891602563', name: 'O Devaneio Noturno / Nocturne of Oblivion', brl: 500, usd: 88.70 },
  { roleId: '1576761491305009272', name: 'Soberano da Dissonância / Dissonant Sovereign', brl: 350, usd: 61.65 },
  { roleId: '1576761478848192672', name: 'Sinfonia do Cataclisma / Symphonic Cataclysm', brl: 200, usd: 35.23 },
  { roleId: '1576761466059755631', name: 'O Jazigo dos Deuses da Música / Godless Musical Requiem', brl: 150, usd: 26.42 },
];

function shopItems(raw) {
  let source = SHOP_DEFAULTS;
  if (raw && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) source = parsed;
    } catch {
      source = SHOP_DEFAULTS;
    }
  }
  return source.filter((item) => /^\d{5,25}$/.test(String(item?.roleId || '')) && Number(item.brl) > 0 && Number(item.brl) <= 100000)
    .slice(0, 25)
    .map((item) => ({ roleId: String(item.roleId), name: String(item.name || item.roleId).slice(0, 100), cents: Math.round(Number(item.brl) * 100), usd: Number(item.usd) > 0 ? Number(item.usd) : null }));
}

const flag = (value, fallback = false) => (value === undefined || value === '' ? fallback : String(value).trim().toLowerCase() === 'true');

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
    logChannels: { messages: text(env.LOG_MESSAGES_ID), members: text(env.LOG_MEMBERS_ID), voice: text(env.LOG_VOICE_ID), moderation: text(env.LOG_MOD_ID), music: text(env.LOG_MUSIC_ID), social: text(env.LOG_SOCIAL_ID) },
    punishNoticeChannelId: text(env.PUNISH_LOG_CHANNEL_ID),
    logPrivileged: env.LOG_PRIVILEGED === 'true',
    verifiedRoleId: text(env.VERIFIED_ROLE_ID),
    ownerRoleId: text(env.ADMIN_ROLE_ID),
    staffRoleIds: list(env.STAFF_ROLE_IDS || '1583916581761851473,1583916359987892377,1582964274697994361'),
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
    punish: {
      jailRoleId: text(env.JAIL_ROLE_ID ?? '1580009103336546396'),
      jailChannelId: text(env.JAIL_CHANNEL_ID ?? '1580336764034355221'),
      mutedRoleId: text(env.MUTED_ROLE_ID ?? '1572667434878505061'),
      allowChannelIds: list(env.JAIL_ALLOW_CHANNEL_IDS),
      muteAllowChannelIds: list(env.MUTE_ALLOW_CHANNEL_IDS ?? '1582517755033161758,1582863275505353176,1582863302738972712,1582863325652590602'),
      roleIds: list(env.PUNISH_ROLE_IDS || '1578242031212560464,1583916581761851473,1583916359987892377,1581529122792800428,1582964274697994361,1579852404268998797,1578241282789343303,1578241171224797184,1578241408601554995'),
      immuneRoleIds: list(env.PUNISH_IMMUNE_ROLE_IDS || '1578242031212560464,1583916581761851473'),
      jailCanWrite: flag(env.JAIL_CAN_WRITE, true),
      muteGifs: list(env.MUTE_GIF_URLS || 'https://tenor.com/view/youre-muted-gill-engvid-cant-hear-you-silent-gif-25084333,https://tenor.com/view/mute-muted-silence-silenced-benjammins-gif-11847582809122232343,https://giphy.com/gifs/redbrick-on-mute-leadpages-youre-zPMtQaNN6YZU3Oh5JQ,https://giphy.com/gifs/houndstoothmg-audio-sound-off-no-LX8sm3UPwCpjxleARL,https://giphy.com/gifs/byoddi-shut-up-mute-button-hLlzIfYyHZhYTtKe3G,https://giphy.com/gifs/mute-muted-aahsocute-A9FvmJdp3F8hNZK9Ra'),
      countdownGifs: list(env.JAIL_COUNTDOWN_GIF_URLS || 'https://tenor.com/view/i%27m-trapped-frank-reynolds-iasip-gif-7350915915879336401,https://giphy.com/gifs/yevbel-escape-room-alcatraz-jail-cell-eSxUiIYRt9BTmtbiyC,https://giphy.com/gifs/yevbel-prison-jail-alcatraz-4a7aPa84G4UiK7OvB6,https://giphy.com/gifs/muppetwiki-muppets-jail-miss-piggy-we6jAl9vmbDa0ybaRn,https://giphy.com/gifs/Ovationtv-murdoch-mysteries-ovation-tv-murdochovation-qYgjIO6Zrnleeo3O3J,https://giphy.com/gifs/jail-119-adam-ruins-everything-l3vRc1zy8NBqe342I'),
      freedomGifs: list(env.JAIL_FREEDOM_GIF_URLS || 'https://tenor.com/view/freedom-gif-14887144685173519659,https://giphy.com/gifs/genashowalter-freedom-im-out-jail-7R7sWDzTg2leYbXFvo,https://giphy.com/gifs/freedom-break-chain-off-the-leash-ddcH2dq8FuMlIo20cq,https://giphy.com/gifs/latenightseth-seth-meyers-lnsm-TIPuG3hq1lu5wurzfd,https://giphy.com/gifs/abcnetwork-santi-mixedish-free-at-last-Vgm9LfL4l3IoLVE2av,https://giphy.com/gifs/freedom-WGn4nSkX7rKta'),
      countdownWindowMs: Math.max(0, Number(env.JAIL_COUNTDOWN_WINDOW_MINUTES ?? 60)) * 60_000,
      jailMentionRoleIds: list(env.JAIL_MENTION_ROLE_IDS ?? '1579852404268998797,1583916359987892377'),
      keepRoleIds: list(env.JAIL_KEEP_ROLE_IDS),
      ageRoleIds: list(env.AGE_ROLE_IDS),
      muteVoice: flag(env.MUTE_VOICE, true),
      removeRegained: flag(env.JAIL_REMOVE_REGAINED_ROLES),
    },
    events: {
      channelId: text(env.EVENTS_CHANNEL_ID ?? '1583819660565028964'),
      remindMinutes: Math.max(1, Number(env.EVENTS_REMIND_MINUTES) || 30),
      utcOffsetMinutes: Number.isFinite(Number(env.EVENTS_UTC_OFFSET_MINUTES)) && env.EVENTS_UTC_OFFSET_MINUTES !== undefined && env.EVENTS_UTC_OFFSET_MINUTES !== '' ? Number(env.EVENTS_UTC_OFFSET_MINUTES) : -180,
      durationMinutes: Math.max(15, Number(env.EVENTS_DURATION_MINUTES) || 120),
    },
    automod: {
      enabled: flag(env.AUTOMOD_ENABLED, true),
      native: flag(env.AUTOMOD_NATIVE, true),
      ladder: text(env.AUTOMOD_LADDER) || 'mute:10m,mute:1h,jail:6h,jail:24h',
      windowDays: Math.max(1, Number(env.AUTOMOD_WINDOW_DAYS) || 30),
      warnings: Math.max(0, Number.isFinite(Number(env.AUTOMOD_WARNINGS)) && env.AUTOMOD_WARNINGS !== undefined && env.AUTOMOD_WARNINGS !== '' ? Number(env.AUTOMOD_WARNINGS) : 5),
      blockedWords: list(env.AUTOMOD_BLOCKED_WORDS),
      blockedDomains: list(env.AUTOMOD_BLOCKED_DOMAINS),
      exemptChannelIds: list(env.AUTOMOD_EXEMPT_CHANNEL_IDS),
      floodMessages: Math.max(0, Number(env.AUTOMOD_FLOOD_MESSAGES) || 0),
      floodSeconds: Math.max(2, Number(env.AUTOMOD_FLOOD_SECONDS) || 8),
      repeatCount: Math.max(3, Number(env.AUTOMOD_REPEAT_COUNT) || 100),
      repeatMinutes: Math.max(1, Number(env.AUTOMOD_REPEAT_MINUTES) || 10),
      mentionLimit: Math.max(3, Number(env.AUTOMOD_MENTION_LIMIT) || 8),
    },
    access: {
      managerRoleIds: list(env.MANAGER_ROLE_IDS ?? '1583916581761851473,1583916359987892377'),
    },
    apply: {
      panelChannelId: text(env.APPLY_PANEL_CHANNEL_ID ?? '1583820253622833152'),
      pendingChannelId: text(env.APPLY_PENDING_CHANNEL_ID),
      acceptedChannelId: text(env.APPLY_ACCEPTED_CHANNEL_ID),
      deniedChannelId: text(env.APPLY_DENIED_CHANNEL_ID),
      restrictedRoleIds: list(env.APPLY_RESTRICTED_ROLE_IDS),
      requiredRoleIds: list(env.APPLY_REQUIRED_ROLE_IDS ?? '1581528118122782790'),
      acceptedRoleIds: list(env.APPLY_ACCEPTED_ROLE_IDS),
      deniedRoleIds: list(env.APPLY_DENIED_ROLE_IDS),
      pingRoleIds: list(env.APPLY_PING_ROLE_IDS ?? '1578242031212560464'),
      removalRoleIds: list(env.APPLY_REMOVAL_ROLE_IDS ?? '1576437682911977633'),
      linkMinutes: interval(env.APPLY_LINK_MINUTES, 60, 5),
    },
    panels: {
      functionsChannelId: text(env.PANEL_FUNCTIONS_CHANNEL_ID),
    },
    verify: {
      enabled: flag(env.VERIFY_ENABLED, true),
      adultRoleId: text(env.VERIFY_ADULT_ROLE_ID ?? '1581528118122782790'),
      minorRoleId: text(env.VERIFY_MINOR_ROLE_ID ?? '1581528823143338094'),
      memberRoleId: text(env.VERIFY_MEMBER_ROLE_ID ?? '1576437682911977633'),
      pendingRoleId: text(env.VERIFY_PENDING_ROLE_ID ?? '1581861422827053227'),
      reactedRoleId: text(env.VERIFY_REACTED_ROLE_ID ?? '1581801283394871306'),
      verifyChatChannelId: text(env.VERIFY_CHAT_CHANNEL_ID ?? '1581526720643866705'),
      lobbyChannelId: text(env.VERIFY_LOBBY_CHANNEL_ID ?? '1581526962323857559'),
      fiscalRoleId: text(env.VERIFY_FISCAL_ROLE_ID ?? '1581529122792800428'),
      interviewChannelId: text(env.VERIFY_INTERVIEW_CHANNEL_ID ?? '1581681711841017967'),
      approvedChannelId: text(env.VERIFY_APPROVED_CHANNEL_ID ?? '1581543957891121312'),
      reminderMs: interval(env.VERIFY_REMINDER_MINUTES, 5, 1) * 60_000,
      maxReminders: Math.max(1, Math.floor(Number(env.VERIFY_MAX_REMINDERS) || 24)),
      gifUrl: text(env.VERIFY_GIF_URL ?? 'https://tenor.com/view/heman-verify-gif-9488688'),
    },
    greetings: {
      channelId: text(env.GREETINGS_CHANNEL_ID ?? '1579853576769896499'),
      dm: flag(env.GREETINGS_DM, true),
      boostRoleId: text(env.BOOST_ROLE_ID ?? '1575324033392836729'),
    },
    goodday: { channelId: text(env.GOODDAY_CHANNEL_ID) },
    xp: { firstRoleId: text(env.XP_FIRST_ROLE_ID ?? '1576347443606462464'), rankingChannelId: text(env.XP_RANKING_CHANNEL_ID ?? ''), activeChannelId: text(env.XP_ACTIVE_CHANNEL_ID ?? '1584642220160454676'), hierarchyChannelId: text(env.HIERARCHY_CHANNEL_ID ?? '1579853586722988144') },
    counter: {
      channelId: text(env.COUNTER_CHANNEL_ID ?? '1584218444499517630'),
      intervalMs: interval(env.COUNTER_INTERVAL_MINUTES, 5, 1) * 60_000,
      minGapMs: interval(env.COUNTER_MIN_GAP_SECONDS, 15, 15) * 1000,
      pin: flag(env.COUNTER_PIN, true),
      viewRoleId: text(env.COUNTER_VIEW_ROLE_ID ?? '1576437682911977633'),
      indicators: list(env.COUNTER_INDICATORS || 'members,online,idle,dnd,offline,voice_humans'),
      presences: flag(env.COUNTER_PRESENCES),
      excludedChannelIds: list(env.COUNTER_EXCLUDE_CHANNEL_IDS),
      excludedCategoryIds: list(env.COUNTER_EXCLUDE_CATEGORY_IDS),
      includePrivateVoice: flag(env.COUNTER_INCLUDE_PRIVATE_VOICE),
    },
    tempVoice: {
      panelChannelId: text(env.TEMPVOICE_CHANNEL_ID ?? '1582157601225969846'),
      guideChannelId: text(env.TEMPVOICE_GUIDE_CHANNEL_ID ?? '1582157604778676276'),
      categoryId: text(env.TEMPVOICE_CATEGORY_ID ?? '1582157597279129631'),
    },
    afk: {
      enabled: flag(env.AFK_ENABLED, true),
      channelId: text(env.AFK_CHANNEL_ID ?? '1582076141156573225'),
      minutes: interval(env.AFK_MINUTES, 10, 1),
      exemptChannelIds: list(env.AFK_EXEMPT_CHANNEL_IDS),
      gifUrls: list(env.AFK_GIF_URLS || 'https://tenor.com/view/gudnaitinis-gif-17703749535812827607,https://tenor.com/view/afk-away-from-keyboard-currently-in-between-matches-please-stay-tuned-gif-16028202,https://tenor.com/view/afk-im-afk-away-from-keyboard-gamer-gaming-gif-20031921,https://tenor.com/view/afk-away-from-keyboard-game-afk-gif-11982246,https://tenor.com/view/afk-away-from-keyboard-huco-hutter-hutter-consult-gif-16738257'),
    },
    admin: {
      enabled: flag(env.ADMIN_PANEL_ENABLED, true),
      user: text(env.ADMIN_PANEL_USER ?? 'admin') || 'admin',
      password: text(env.ADMIN_PANEL_PASSWORD ?? '1234') || '1234',
    },
    announce: {
      channelId: text(env.ANNOUNCE_CHANNEL_ID ?? '1579853582038077570'),
      warnGifs: list(env.WARN_GIF_URLS || 'https://tenor.com/view/warn-incoming-gif-12197752532945805290,https://tenor.com/view/the-joker-gif-13304940288150274302,https://tenor.com/view/warning-warning-emoji-warning-emoji-spam-funny-meme-gif-12245895564748991914,https://tenor.com/view/i%27m-warning-you-hey-watch-it-jeff-daniels-careful-now-charlie-croker-gif-3154461670692304382,https://giphy.com/gifs/wahssidelines-tape-caution-sqaures-lMm1GKkThcWM5dvI28,https://giphy.com/gifs/Bounce-TV-reaction-warning-warned-T9yKzSP0NPmnceAnmw,https://giphy.com/gifs/warning-danger-caution-R89AAH0TjHxVr8sdIB,https://giphy.com/gifs/warning-sign-light-nYfyzKMTUzQY0z1MkU,https://giphy.com/gifs/red-neon-warning-Zsx8ZwmX3ajny'),
    },
    music: {
      enabled: flag(env.MUSIC_ENABLED, true),
      channelIds: [...new Set([...list(env.MUSIC_CHANNEL_IDS || '1581272734212821142,1581273012999684218,1581273594292469901,1581273523102425240,1583810006925574296,1583808786194239499,1581273821548257361,1581273737829814272,1583564783053967535,1583564758182011161,1581272893105508483'), '1584398617123233855', '1584395128976441437'])],
      overrides: [...list(env.MUSIC_GENRE_OVERRIDES), '1584398617123233855:gospel', '1584395128976441437:country'],
      intervalMs: interval(env.MUSIC_INTERVAL_MINUTES, 10, 5) * 60_000,
      memberRoleId: text(env.MUSIC_MEMBER_ROLE_ID ?? '1576437682911977633'),
      panelChannelId: text(env.MUSIC_PANEL_CHANNEL_ID ?? '1584326292222779442'),
      cleanOnStart: flag(env.MUSIC_CLEAN_ON_START, true),
      panelVerifiedRoleIds: list(env.MUSIC_PANEL_VERIFIED_ROLE_IDS ?? '1581528118122782790,1581528823143338094'),
      pingRoleId: text(env.MUSIC_PING_ROLE_ID),
      shareRoleIds: list(env.MUSIC_SHARE_ROLE_IDS || '1583916581761851473,1583916359987892377,1579852404268998797'),
      perChannel: Math.min(100, Math.floor(interval(env.MUSIC_PER_CHANNEL, 40, 1))),
      market: (text(env.SPOTIFY_MARKET) || 'BR').toUpperCase(),
      allowExplicit: flag(env.MUSIC_ALLOW_EXPLICIT),
      lastfmKey: text(env.LASTFM_API_KEY),
      spotifyId: text(env.SPOTIFY_CLIENT_ID),
      spotifySecret: text(env.SPOTIFY_CLIENT_SECRET),
    },
    shop: {
      accessToken: text(env.MERCADOPAGO_ACCESS_TOKEN),
      payerEmail: text(env.SHOP_PAYER_EMAIL),
      pixMinutes: Math.max(0, Number(env.SHOP_PIX_MINUTES ?? 30) || 0),
      items: shopItems(env.SHOP_ITEMS),
    },
    ...resolveDatabase(env),
    port: Number(env.PORT) || 3000,
    publicUrl: resolvePublicUrl(env),
    inviteUrl: /^https:\/\/[^\s]+$/.test(text(env.SERVER_INVITE_URL)) ? text(env.SERVER_INVITE_URL) : '',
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
  for (const secret of [config.token, config.panel.clientSecret, config.instagram.clientSecret, config.instagram.metaAppSecret, config.tiktok.clientSecret, config.youtube.apiKey, config.twitch.clientSecret, config.music.lastfmKey, config.music.spotifySecret, config.shop.accessToken, text(env.TOKEN_ENCRYPTION_KEY)]) {
    registerSecret(secret);
  }
  return config;
}

module.exports = { loadConfig };
