const { ApiError } = require('../lib/http');

const AUTH = 'https://id.twitch.tv/oauth2';
const HELIX = 'https://api.twitch.tv/helix';
const EVENT_TYPES = ['stream.online', 'stream.offline'];

function chunk(items, size) {
  const groups = [];
  for (let index = 0; index < items.length; index += size) groups.push(items.slice(index, index + size));
  return groups;
}

function createTwitch(config, http, { now = Date.now } = {}) {
  const { clientId, clientSecret } = config.twitch;
  const credentials = Boolean(clientId && clientSecret);
  let app = null;
  let pendingToken = null;

  async function appToken() {
    if (app && app.expiresAt - 60_000 > now()) return app.token;
    pendingToken ||= http.request('Twitch', `${AUTH}/token`, {
      method: 'POST', retry: true, body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
    }).then((data) => {
      app = { token: data.access_token, expiresAt: now() + data.expires_in * 1000 };
      return app.token;
    }).finally(() => { pendingToken = null; });
    return pendingToken;
  }

  async function helix(path, options = {}, userToken = null) {
    const send = async () => http.request('Twitch', `${HELIX}${path}`, {
      ...options,
      headers: { 'Client-Id': clientId, Authorization: `Bearer ${userToken || await appToken()}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    });
    try {
      return await send();
    } catch (error) {
      if (userToken || !(error instanceof ApiError) || error.status !== 401) throw error;
      app = null;
      return send();
    }
  }

  const toProfile = (user, followers = null) => ({
    externalId: user.id,
    externalAltId: null,
    handle: user.login.toLowerCase(),
    name: user.display_name || user.login,
    url: `https://www.twitch.tv/${user.login}`,
    avatarUrl: user.profile_image_url || null,
    followers,
  });

  return {
    platform: 'twitch',
    credentials,
    identityOnly: true,

    authorizeUrl({ state, redirectUri }) {
      const url = new URL(`${AUTH}/authorize`);
      for (const [key, value] of Object.entries({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: '', state, force_verify: 'true' })) url.searchParams.set(key, value);
      return url.toString();
    },

    async exchange({ code, redirectUri }) {
      const data = await http.request('Twitch', `${AUTH}/token`, {
        method: 'POST', body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, grant_type: 'authorization_code', redirect_uri: redirectUri }),
      });
      return { accessToken: data.access_token, refreshToken: data.refresh_token || null, scopes: [], accessExpiresAt: now() + data.expires_in * 1000, refreshExpiresAt: null };
    },

    async fetchProfile(tokens) {
      const users = await helix('/users', {}, tokens.accessToken);
      const user = users.data?.[0];
      if (!user) throw new ApiError('Twitch: perfil não encontrado', { kind: 'temporary' });
      const followers = await helix(`/channels/followers?broadcaster_id=${user.id}`, {}, tokens.accessToken).then((data) => data.total, () => null);
      return toProfile(user, Number.isSafeInteger(followers) ? followers : null);
    },

    async revoke(tokens) {
      await http.request('Twitch', `${AUTH}/revoke`, { method: 'POST', body: new URLSearchParams({ client_id: clientId, token: tokens.accessToken }) });
    },

    async findUsers(logins) {
      const found = new Map();
      for (const group of chunk(logins, 100)) {
        const query = new URLSearchParams(group.map((login) => ['login', login]));
        const data = await helix(`/users?${query}`);
        for (const user of data.data || []) found.set(user.login.toLowerCase(), toProfile(user));
      }
      return found;
    },

    async findStreams(userIds) {
      const live = new Map();
      for (const group of chunk(userIds, 100)) {
        const query = new URLSearchParams([['first', '100'], ...group.map((id) => ['user_id', id])]);
        const data = await helix(`/streams?${query}`);
        for (const stream of data.data || []) {
          const startedAt = Date.parse(stream.started_at) || now();
          live.set(stream.user_id, {
            id: String(stream.id),
            kind: 'live',
            label: stream.game_name ? `🎮 ${stream.game_name}` : null,
            text: stream.title || '',
            url: `https://www.twitch.tv/${stream.user_login}`,
            imageUrl: stream.thumbnail_url ? `${stream.thumbnail_url.replace('{width}', '1280').replace('{height}', '720')}?t=${stream.id}` : null,
            publishedAt: startedAt,
          });
        }
      }
      return live;
    },

    async syncEvents({ callback, secret, userIds }) {
      const wanted = new Set(userIds.flatMap((id) => EVENT_TYPES.map((type) => `${type}:${id}`)));
      let cursor = '';
      const removals = [];
      do {
        const page = await helix(`/eventsub/subscriptions${cursor ? `?after=${encodeURIComponent(cursor)}` : ''}`);
        for (const subscription of page.data || []) {
          if (subscription.transport?.callback !== callback) continue;
          const key = `${subscription.type}:${subscription.condition?.broadcaster_user_id}`;
          const healthy = ['enabled', 'webhook_callback_verification_pending'].includes(subscription.status);
          if (healthy && wanted.delete(key)) continue;
          removals.push(subscription.id);
        }
        cursor = page.pagination?.cursor || '';
      } while (cursor);
      for (const id of removals) await helix(`/eventsub/subscriptions?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      let failed = 0;
      for (const key of wanted) {
        const [type, id] = key.split(':');
        const created = helix('/eventsub/subscriptions', {
          method: 'POST', body: JSON.stringify({ type, version: '1', condition: { broadcaster_user_id: id }, transport: { method: 'webhook', callback, secret } }),
        });
        await created.catch((error) => {
          if (error.status !== 409) failed += 1;
        });
      }
      return { created: wanted.size - failed, removed: removals.length, failed };
    },
  };
}

module.exports = { createTwitch };
