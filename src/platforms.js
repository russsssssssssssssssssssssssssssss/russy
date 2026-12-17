const PLATFORMS = {
  instagram: {
    label: 'Instagram',
    emoji: '📸',
    hosts: ['instagram.com', 'www.instagram.com'],
    needsAuthorization: true,
    post: { title: 'NEW INSTAGRAM POST', pt: 'publicou uma novidade no Instagram!', en: 'has shared a new Instagram post!', button: 'VIEW ON INSTAGRAM' },
    profile: { title: 'INSTAGRAM PROFILE', pt: 'tem um perfil no Instagram que vale seguir!', en: 'has an Instagram profile worth following!', button: 'OPEN INSTAGRAM' },
  },
  tiktok: {
    label: 'TikTok',
    emoji: '🎵',
    hosts: ['tiktok.com', 'www.tiktok.com', 'm.tiktok.com'],
    needsAuthorization: true,
    post: { title: 'NEW TIKTOK VIDEO', pt: 'publicou um novo vídeo no TikTok!', en: 'has shared a new TikTok video!', button: 'WATCH ON TIKTOK' },
    profile: { title: 'TIKTOK PROFILE', pt: 'tem um perfil no TikTok que vale seguir!', en: 'has a TikTok profile worth following!', button: 'OPEN TIKTOK' },
  },
  youtube: {
    label: 'YouTube',
    emoji: '▶️',
    hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'],
    needsAuthorization: false,
    post: { title: 'NEW YOUTUBE VIDEO', pt: 'publicou um novo vídeo no YouTube!', en: 'has uploaded a new YouTube video!', button: 'WATCH ON YOUTUBE' },
    short: { title: 'NEW YOUTUBE SHORT', pt: 'publicou um novo Short no YouTube!', en: 'has uploaded a new YouTube Short!', button: 'WATCH SHORT' },
    communityPost: { title: 'NEW YOUTUBE POST', pt: 'publicou uma novidade na aba Posts do YouTube!', en: 'has shared a new post on YouTube!', button: 'VIEW POST' },
    live: { title: 'LIVE ON YOUTUBE', pt: 'está AO VIVO no YouTube!', en: 'is LIVE on YouTube!', button: 'WATCH LIVE ON YOUTUBE' },
    profile: { title: 'YOUTUBE CHANNEL', pt: 'tem um canal no YouTube que vale seguir!', en: 'has a YouTube channel worth following!', button: 'OPEN YOUTUBE' },
  },
  twitch: {
    label: 'Twitch',
    emoji: '🟣',
    hosts: ['twitch.tv', 'www.twitch.tv', 'm.twitch.tv'],
    needsAuthorization: false,
    live: { title: 'LIVE ON TWITCH', pt: 'está AO VIVO na Twitch!', en: 'is LIVE on Twitch!', button: 'WATCH ON TWITCH' },
    profile: { title: 'TWITCH CHANNEL', pt: 'tem um canal na Twitch que vale seguir!', en: 'has a Twitch channel worth following!', button: 'OPEN TWITCH' },
  },
};

const PLATFORM_KEYS = Object.keys(PLATFORMS);

const RESERVED = {
  instagram: ['p', 'reel', 'reels', 'stories', 'explore', 'accounts', 'direct', 'tv', 'about', 'legal'],
  twitch: ['directory', 'videos', 'downloads', 'settings', 'subscriptions', 'p', 'jobs', 'turbo', 'search', 'wallet', 'drops'],
};

const invalid = (message) => ({ ok: false, message });

function validateProfileUrl(platform, value) {
  const definition = PLATFORMS[platform];
  if (!definition) return invalid('Plataforma inválida.');
  let url;
  try {
    url = new URL(value);
  } catch {
    return invalid('Coloque um link válido começado por https://.');
  }
  if (url.protocol !== 'https:') return invalid('O link precisa começar por https://.');
  if (url.username || url.password || url.port) return invalid('O link contém dados que não são permitidos.');
  if (!definition.hosts.includes(url.hostname.toLowerCase())) return invalid(`Esse link não parece ser de ${definition.label}.`);
  if (url.pathname === '/' || url.pathname.length < 2) return invalid('Coloque o link direto do seu perfil/canal.');
  return { ok: true, url: url.toString() };
}

function segments(value) {
  try {
    return new URL(value).pathname.split('/').filter(Boolean).map((part) => decodeURIComponent(part));
  } catch {
    return [];
  }
}

function parseProfile(platform, input) {
  let value = String(input || '').trim();
  if (platform === 'youtube') {
    if (/^UC[\w-]{22}$/.test(value)) value = `https://www.youtube.com/channel/${value}`;
    else if (/^@[^\s/?#]{3,60}$/u.test(value)) value = `https://www.youtube.com/${encodeURIComponent(value).replace('%40', '@')}`;
  }
  const check = validateProfileUrl(platform, value);
  if (!check.ok) return check;
  const parts = segments(check.url);
  const first = parts[0] || '';

  if (platform === 'instagram') {
    if (!/^[A-Za-z0-9._]{1,30}$/.test(first) || RESERVED.instagram.includes(first.toLowerCase())) {
      return invalid('Coloque o link do perfil do Instagram, não de uma publicação.');
    }
    return { ok: true, url: `https://www.instagram.com/${first}/`, handle: first.toLowerCase(), externalId: null };
  }
  if (platform === 'tiktok') {
    if (!/^@[A-Za-z0-9._]{2,24}$/.test(first) || parts.length > 1) return invalid('Use o formato https://www.tiktok.com/@seuperfil.');
    return { ok: true, url: `https://www.tiktok.com/${first}`, handle: first.slice(1).toLowerCase(), externalId: null };
  }
  if (platform === 'twitch') {
    if (!/^[A-Za-z0-9_]{3,25}$/.test(first) || RESERVED.twitch.includes(first.toLowerCase())) return invalid('Use o link do canal: https://www.twitch.tv/seucanal.');
    return { ok: true, url: `https://www.twitch.tv/${first.toLowerCase()}`, handle: first.toLowerCase(), externalId: null };
  }
  if (first === 'channel' && /^UC[\w-]{22}$/.test(parts[1] || '')) {
    return { ok: true, url: `https://www.youtube.com/channel/${parts[1]}`, handle: null, externalId: parts[1] };
  }
  if (/^@[^\s/?#]{3,60}$/u.test(first)) {
    return { ok: true, url: `https://www.youtube.com/${encodeURIComponent(first).replace('%40', '@')}`, handle: first.slice(1).toLowerCase(), externalId: null };
  }
  if (first === 'user' && /^[\w-]{1,60}$/.test(parts[1] || '')) {
    return { ok: true, url: `https://www.youtube.com/user/${parts[1]}`, handle: null, legacyUser: parts[1], externalId: null };
  }
  return invalid('Use o link https://www.youtube.com/@seucanal ou https://www.youtube.com/channel/UC...');
}

function parseYouTubeLink(input) {
  let url;
  try {
    url = new URL(String(input || '').trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !PLATFORMS.youtube.hosts.includes(host)) return null;
  const parts = segments(url.toString());
  const videoId = /^[A-Za-z0-9_-]{11}$/;
  if (host === 'youtu.be') return videoId.test(parts[0] || '') ? { type: 'video', id: parts[0], url: `https://www.youtube.com/watch?v=${parts[0]}` } : null;
  if (parts[0] === 'watch') {
    const id = url.searchParams.get('v') || '';
    return videoId.test(id) ? { type: 'video', id, url: `https://www.youtube.com/watch?v=${id}` } : null;
  }
  if (['shorts', 'live', 'embed'].includes(parts[0]) && videoId.test(parts[1] || '')) {
    return parts[0] === 'shorts'
      ? { type: 'short', id: parts[1], url: `https://www.youtube.com/shorts/${parts[1]}` }
      : { type: 'video', id: parts[1], url: `https://www.youtube.com/watch?v=${parts[1]}` };
  }
  if (parts[0] === 'post' && /^Ug[A-Za-z0-9_-]{10,}$/.test(parts[1] || '')) return { type: 'post', id: `post:${parts[1]}`, url: `https://www.youtube.com/post/${parts[1]}` };
  const community = url.searchParams.get('lb') || '';
  if (parts[1] === 'community' && /^Ug[A-Za-z0-9_-]{10,}$/.test(community)) return { type: 'post', id: `post:${community}`, url: `https://www.youtube.com/post/${community}` };
  return null;
}

const SHORT_TIKTOK = ['vm.tiktok.com', 'vt.tiktok.com'];
const INSTAGRAM_KINDS = { p: 'p', reel: 'reel', reels: 'reel', tv: 'tv' };

function parsePostUrl(platform, input) {
  let url;
  try {
    url = new URL(String(input || '').trim());
  } catch {
    return invalid('Cole o link completo da publicação, começando por https://.');
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return invalid('O link precisa começar por https:// e não pode ter dados extras.');
  const parts = segments(url.toString());

  if (platform === 'instagram') {
    if (!PLATFORMS.instagram.hosts.includes(host)) return invalid('Esse link não é do Instagram.');
    const offset = INSTAGRAM_KINDS[parts[0]?.toLowerCase()] ? 0 : 1;
    const kind = INSTAGRAM_KINDS[parts[offset]?.toLowerCase()];
    const code = parts[offset + 1];
    if (!kind || !/^[A-Za-z0-9_-]{5,64}$/.test(code || '')) return invalid('Use o link de um post ou reel: https://www.instagram.com/p/... ou /reel/...');
    const handle = offset === 1 && /^[A-Za-z0-9._]{1,30}$/.test(parts[0]) ? parts[0].toLowerCase() : null;
    return { ok: true, id: code, url: `https://www.instagram.com/${kind}/${code}/`, handle, short: false };
  }
  if (platform === 'tiktok') {
    if (SHORT_TIKTOK.includes(host)) {
      if (!/^[A-Za-z0-9]{5,20}$/.test(parts[0] || '')) return invalid('Link curto do TikTok inválido.');
      return { ok: true, id: null, url: `https://${host}/${parts[0]}/`, handle: null, short: true };
    }
    if (!PLATFORMS.tiktok.hosts.includes(host)) return invalid('Esse link não é do TikTok.');
    if (!/^@[A-Za-z0-9._]{2,24}$/.test(parts[0] || '') || !['video', 'photo'].includes(parts[1]) || !/^\d{5,25}$/.test(parts[2] || '')) {
      return invalid('Use o link do vídeo: https://www.tiktok.com/@seuperfil/video/123...');
    }
    return { ok: true, id: parts[2], url: `https://www.tiktok.com/${parts[0]}/${parts[1]}/${parts[2]}`, handle: parts[0].slice(1).toLowerCase(), short: false };
  }
  return invalid('Esta plataforma é divulgada automaticamente.');
}

function extractTwitchLogin(profileUrl) {
  const first = segments(profileUrl)[0];
  return first ? first.toLowerCase() : null;
}

function extractYoutubeChannelId(profileUrl) {
  const parts = segments(profileUrl);
  const index = parts.findIndex((part) => part.toLowerCase() === 'channel');
  return index !== -1 && parts[index + 1]?.startsWith('UC') ? parts[index + 1] : null;
}

function isHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

module.exports = {
  parseYouTubeLink,
  PLATFORMS, PLATFORM_KEYS, validateProfileUrl, parseProfile, parsePostUrl, extractTwitchLogin, extractYoutubeChannelId, isHttpsUrl,
};
