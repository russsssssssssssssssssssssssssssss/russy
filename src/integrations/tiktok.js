const { ApiError } = require('../lib/http');

const AUTHORIZE = 'https://www.tiktok.com/v2/auth/authorize/';
const API = 'https://open.tiktokapis.com/v2';
const OEMBED = 'https://www.tiktok.com/oembed';
const HOUR = 3_600_000;

const AUTH_CODES = ['access_token_invalid', 'scope_not_authorized'];

function classify(status, data) {
  const code = typeof data?.error === 'string' ? data.error : data?.error?.code;
  if (!code || code === 'ok') return null;
  if (AUTH_CODES.includes(code)) return { code, kind: 'auth' };
  if (code === 'rate_limit_exceeded') return { code, kind: 'rate' };
  if (code === 'internal_error' || status >= 500) return { code, kind: 'temporary' };
  return { code, kind: 'permanent' };
}

function handleFromUrl(url) {
  return /^https:\/\/(?:www\.|m\.)?tiktok\.com\/@([A-Za-z0-9._]{2,24})(?:[/?]|$)/.exec(url || '')?.[1]?.toLowerCase() || null;
}

function createTikTok(config, http, { now = Date.now } = {}) {
  const { clientKey, clientSecret, scopes, usePkce } = config.tiktok;
  const call = (path, options) => http.request('TikTok', `${API}${path}`, { classify, ...options });
  const bearer = (tokens) => ({ Authorization: `Bearer ${tokens.accessToken}` });

  const toTokens = (data) => ({
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    scopes: String(data.scope || '').split(',').map((scope) => scope.trim()).filter(Boolean),
    accessExpiresAt: now() + data.expires_in * 1000,
    refreshExpiresAt: now() + data.refresh_expires_in * 1000,
  });

  async function listPublications(tokens) {
    const data = await call('/video/list/?fields=id,create_time,title,video_description,cover_image_url,share_url', {
      method: 'POST', retry: true, headers: { ...bearer(tokens), 'Content-Type': 'application/json' }, body: JSON.stringify({ max_count: 20 }),
    });
    return (data?.data?.videos || []).filter((video) => video.id && video.share_url).map((video) => ({
      id: String(video.id),
      kind: 'post',
      label: null,
      text: video.title || video.video_description || '',
      url: video.share_url,
      imageUrl: video.cover_image_url || null,
      attachImage: true,
      publishedAt: Number(video.create_time) ? Number(video.create_time) * 1000 : NaN,
    }));
  }

  return {
    platform: 'tiktok',
    credentials: Boolean(clientKey && clientSecret),
    pkce: usePkce ? 'hex' : null,

    authorizeUrl({ state, redirectUri, challenge }) {
      const url = new URL(AUTHORIZE);
      const params = { client_key: clientKey, scope: scopes.join(','), response_type: 'code', redirect_uri: redirectUri, state, disable_auto_auth: '1' };
      if (challenge) Object.assign(params, { code_challenge: challenge, code_challenge_method: 'S256' });
      for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
      return url.toString();
    },

    async exchange({ code, redirectUri, verifier }) {
      const body = new URLSearchParams({ client_key: clientKey, client_secret: clientSecret, code, grant_type: 'authorization_code', redirect_uri: redirectUri });
      if (verifier) body.set('code_verifier', verifier);
      const data = await call('/oauth/token/', { method: 'POST', body });
      if (!data?.access_token) throw new ApiError('TikTok: autorização sem token');
      const tokens = toTokens(data);
      if (!tokens.scopes.includes('video.list')) throw new ApiError('TikTok: permissão não concedida', { code: 'scope_missing', kind: 'auth' });
      return tokens;
    },

    needsRefresh: (tokens) => tokens.accessExpiresAt - now() < 2 * HOUR,
    isExpired: (tokens) => tokens.refreshExpiresAt <= now(),
    canRecover: (tokens) => Boolean(tokens.refreshToken),

    async refresh(tokens) {
      const data = await call('/oauth/token/', {
        method: 'POST',
        body: new URLSearchParams({ client_key: clientKey, client_secret: clientSecret, grant_type: 'refresh_token', refresh_token: tokens.refreshToken }),
      }).catch((error) => {
        if (error instanceof ApiError && [400, 401].includes(error.status)) error.kind = 'auth';
        throw error;
      });
      if (!data?.access_token) throw new ApiError('TikTok: renovação sem token', { kind: 'temporary' });
      return toTokens(data);
    },

    async fetchProfile(tokens) {
      const fields = ['open_id', 'union_id', 'display_name'];
      if (tokens.scopes.includes('user.info.profile')) fields.push('username');
      if (tokens.scopes.includes('user.info.stats')) fields.push('follower_count');
      const data = await call(`/user/info/?fields=${fields.join(',')}`, { headers: bearer(tokens) });
      const user = data?.data?.user;
      if (!user?.open_id) throw new ApiError('TikTok: perfil incompleto', { kind: 'temporary' });
      let handle = user.username?.toLowerCase() || null;
      if (!handle) {
        const videos = await listPublications(tokens);
        handle = videos.map((video) => handleFromUrl(video.url)).find(Boolean) || null;
      }
      return {
        externalId: user.open_id,
        externalAltId: user.union_id || null,
        handle,
        name: user.display_name || handle || 'TikTok',
        url: handle ? `https://www.tiktok.com/@${handle}` : null,
        followers: Number.isSafeInteger(user.follower_count) ? user.follower_count : null,
      };
    },

    listPublications,

    async oembed(url) {
      const data = await http.request('TikTok', `${OEMBED}?url=${encodeURIComponent(url)}`);
      const cite = /cite="(https:\/\/www\.tiktok\.com\/@[A-Za-z0-9._]{2,24}\/(?:video|photo)\/\d{5,25})"/.exec(data?.html || '')?.[1] || null;
      return {
        title: typeof data?.title === 'string' ? data.title : null,
        authorName: typeof data?.author_name === 'string' ? data.author_name : null,
        handle: handleFromUrl(data?.author_url),
        canonicalUrl: cite,
        thumbnailUrl: typeof data?.thumbnail_url === 'string' && data.thumbnail_url.startsWith('https://') ? data.thumbnail_url : null,
      };
    },

    async revoke(tokens) {
      await call('/oauth/revoke/', { method: 'POST', body: new URLSearchParams({ client_key: clientKey, client_secret: clientSecret, token: tokens.accessToken }) });
    },
  };
}

module.exports = { createTikTok };
