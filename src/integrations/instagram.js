const { ApiError } = require('../lib/http');

const DIALOG = 'https://www.facebook.com';
const GRAPH = 'https://graph.facebook.com';
const MEDIA_FIELDS = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp';

function classify(status, data) {
  const error = data?.error;
  if (!error) return null;
  const code = error.code ?? null;
  if (code === 190 || code === 102) return { code, kind: 'auth' };
  if ([4, 17, 32, 613].includes(code)) return { code, kind: 'rate' };
  if (error.is_transient || [1, 2].includes(code) || status >= 500) return { code, kind: 'temporary' };
  return { code, kind: code === 10 || (code >= 200 && code < 300) ? 'auth' : 'permanent' };
}

const KIND = { IMAGE: '📷 Foto / Photo', VIDEO: '🎬 Vídeo ou Reel / Video or Reel', CAROUSEL_ALBUM: '🖼️ Carrossel / Carousel' };

function createInstagram(config, http, { now = Date.now } = {}) {
  const { clientId, clientSecret, configId, apiVersion } = config.instagram;
  const base = `${GRAPH}/${apiVersion}`;
  const call = (url, options) => http.request('Instagram', url, { classify, ...options });

  function withParams(url, params) {
    const target = new URL(url);
    for (const [key, value] of Object.entries(params)) target.searchParams.set(key, value);
    return target;
  }

  return {
    platform: 'instagram',
    credentials: Boolean(clientId && clientSecret && configId),

    authorizeUrl({ state, redirectUri }) {
      return withParams(`${DIALOG}/${apiVersion}/dialog/oauth`, {
        client_id: clientId, redirect_uri: redirectUri, response_type: 'code', override_default_response_type: 'true', config_id: configId, state,
      }).toString();
    },

    async exchange({ code, redirectUri }) {
      const grant = await call(withParams(`${base}/oauth/access_token`, {
        client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code,
      }));
      if (!grant?.access_token) throw new ApiError('Instagram: autorização sem token');
      const shared = await call(withParams(`${base}/me/assigned_instagram_accounts`, { access_token: grant.access_token }));
      const accounts = (shared?.data || []).filter((account) => account?.id);
      if (!accounts.length) throw new ApiError('Instagram: nenhuma conta compartilhada', { code: 'not_professional' });
      if (accounts.length > 1) throw new ApiError('Instagram: mais de uma conta compartilhada', { code: 'multiple_accounts' });
      const lifetime = Number(grant.expires_in);
      return {
        accessToken: grant.access_token,
        refreshToken: null,
        accountId: String(accounts[0].id),
        scopes: [],
        accessExpiresAt: lifetime > 0 ? now() + lifetime * 1000 : null,
        refreshExpiresAt: null,
      };
    },

    needsRefresh: () => false,
    isExpired: (tokens) => tokens.accessExpiresAt != null && tokens.accessExpiresAt <= now(),
    canRecover: () => false,
    refresh: async (tokens) => tokens,

    async fetchProfile(tokens) {
      const account = (fields) => call(withParams(`${base}/${tokens.accountId}`, { fields, access_token: tokens.accessToken }));
      const data = await account('id,username');
      if (!data.id || !data.username) throw new ApiError('Instagram: perfil incompleto', { kind: 'temporary' });
      const stats = await account('followers_count').catch(() => null);
      return {
        externalId: String(data.id),
        externalAltId: null,
        handle: data.username.toLowerCase(),
        name: data.username,
        url: `https://www.instagram.com/${data.username}/`,
        followers: Number.isSafeInteger(stats?.followers_count) ? stats.followers_count : null,
      };
    },

    async listPublications(tokens) {
      const data = await call(withParams(`${base}/${tokens.accountId}/media`, { fields: MEDIA_FIELDS, limit: '25', access_token: tokens.accessToken }));
      return (data.data || []).filter((media) => media.id && media.permalink).map((media) => ({
        id: String(media.id),
        kind: 'post',
        label: KIND[media.media_type] || null,
        text: media.caption || '',
        url: media.permalink,
        imageUrl: media.media_type === 'VIDEO' ? media.thumbnail_url || null : media.media_url || media.thumbnail_url || null,
        attachImage: true,
        publishedAt: Date.parse(media.timestamp),
      }));
    },

    async revoke() {},
  };
}

module.exports = { createInstagram };
