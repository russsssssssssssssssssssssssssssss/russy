const { ApiError } = require('../lib/http');

const LASTFM = 'https://ws.audioscrobbler.com/2.0/';
const DEEZER = 'https://api.deezer.com';
const SPOTIFY_API = 'https://api.spotify.com/v1';
const SPOTIFY_TOKEN = 'https://accounts.spotify.com/api/token';

const text = (value, size = 200) => String(value ?? '').trim().slice(0, size);
const httpsOnly = (value) => (typeof value === 'string' && value.startsWith('https://') ? value : null);

function createMusicProviders(config, http, { now = Date.now } = {}) {
  const { lastfmKey, spotifyId, spotifySecret, market } = config.music;
  let spotifyToken = null;
  let spotifyExpires = 0;
  let spotifyPausedUntil = 0;

  const lastfm = {
    enabled: Boolean(lastfmKey),
    async topTracks(tag, page = 1) {
      const url = new URL(LASTFM);
      for (const [key, value] of Object.entries({ method: 'tag.gettoptracks', tag, api_key: lastfmKey, format: 'json', limit: 50, page })) url.searchParams.set(key, value);
      const data = await http.request('Last.fm', url);
      if (data?.error) throw new ApiError(`Last.fm: erro ${data.error}`, { code: data.error, kind: data.error === 29 ? 'rate' : 'permanent' });
      return (data?.tracks?.track || []).filter((item) => item?.name && item?.artist?.name).map((item) => ({
        title: text(item.name), artist: text(item.artist.name), links: { lastfm: httpsOnly(item.url) }, source: 'Last.fm',
      }));
    },
  };

  function deezerTrack(item) {
    return {
      title: text(item.title_short || item.title), artist: text(item.artist?.name), album: text(item.album?.title) || null,
      image: httpsOnly(item.album?.cover_big || item.album?.cover_medium) || null, explicit: item.explicit_lyrics === undefined ? null : Boolean(item.explicit_lyrics),
      links: { deezer: httpsOnly(item.link) }, source: 'Deezer',
    };
  }

  async function deezerGet(path, params = {}) {
    const url = new URL(`${DEEZER}${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const data = await http.request('Deezer', url);
    if (data?.error) throw new ApiError(`Deezer: ${data.error.type || 'erro'}`, { code: data.error.code, kind: data.error.code === 4 ? 'rate' : 'permanent' });
    return data;
  }

  const deezer = {
    enabled: true,
    async playlistTracks(term, rand = Math.random) {
      const found = await deezerGet('/search/playlist', { q: term, limit: 10 });
      const lists = (found?.data || []).filter((item) => item?.id && Number(item.nb_tracks) >= 10).slice(0, 6);
      if (!lists.length) return [];
      const list = lists[Math.floor(rand() * lists.length)];
      const index = Math.floor(rand() * Math.max(1, Number(list.nb_tracks) - 50));
      const data = await deezerGet(`/playlist/${encodeURIComponent(list.id)}/tracks`, { limit: 50, index });
      return (data?.data || []).filter((item) => item?.title && item?.artist?.name).map(deezerTrack);
    },
    async findTrack(title, artist) {
      const data = await deezerGet('/search', { q: `artist:"${artist.replace(/"/g, '')}" track:"${title.replace(/"/g, '')}"`, limit: 5 });
      const item = (data?.data || []).find((entry) => entry?.title && entry?.artist?.name);
      return item ? deezerTrack(item) : null;
    },
  };

  async function spotifyAccess() {
    if (spotifyToken && spotifyExpires > now() + 30_000) return spotifyToken;
    const credentials = Buffer.from(`${spotifyId}:${spotifySecret}`).toString('base64');
    const data = await http.request('Spotify', SPOTIFY_TOKEN, {
      method: 'POST', retry: false, body: 'grant_type=client_credentials',
      headers: { Authorization: `Basic ${credentials}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    if (!data?.access_token) throw new ApiError('Spotify: token ausente', { kind: 'permanent' });
    spotifyToken = data.access_token;
    spotifyExpires = now() + Math.max(60, Number(data.expires_in) || 3600) * 1000;
    return spotifyToken;
  }

  function spotifyTrack(item) {
    return {
      title: text(item.name), artist: text((item.artists || []).map((artist) => artist.name).join(', ')), album: text(item.album?.name) || null,
      image: httpsOnly(item.album?.images?.[0]?.url) || null, explicit: item.explicit === undefined ? null : Boolean(item.explicit),
      links: { spotify: httpsOnly(item.external_urls?.spotify) }, source: 'Spotify',
    };
  }

  async function spotifySearch(query, { limit = 10, offset = 0 } = {}) {
    if (spotifyPausedUntil > now()) throw new ApiError('Spotify: pausa por limite de requisições', { kind: 'rate', retryAfterMs: spotifyPausedUntil - now() });
    const token = await spotifyAccess();
    const url = new URL(`${SPOTIFY_API}/search`);
    for (const [key, value] of Object.entries({ q: query, type: 'track', limit, offset, market })) url.searchParams.set(key, value);
    try {
      const data = await http.request('Spotify', url, { headers: { Authorization: `Bearer ${token}` } });
      return (data?.tracks?.items || []).filter((item) => item?.name && item?.artists?.length).map(spotifyTrack);
    } catch (error) {
      if (error.kind === 'auth') spotifyToken = null;
      if (error.kind === 'rate') spotifyPausedUntil = now() + Math.max(error.retryAfterMs || 0, 10 * 60_000);
      throw error;
    }
  }

  const spotify = {
    enabled: Boolean(spotifyId && spotifySecret),
    async byGenre(genre, offset = 0) {
      return spotifySearch(`genre:"${genre.replace(/"/g, '')}"`, { limit: 10, offset });
    },
    async findTrack(title, artist) {
      const first = artist.split(',')[0];
      const items = await spotifySearch(`track:"${title.replace(/"/g, '')}" artist:"${first.replace(/"/g, '')}"`, { limit: 5 });
      return items[0] || null;
    },
  };

  async function describeLink(rawUrl) {
    let url;
    try {
      url = new URL(String(rawUrl).trim());
    } catch {
      return null;
    }
    if (url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase().replace(/^(www|m)\./, '');
    if (host === 'deezer.com') {
      const match = url.pathname.match(/\/track\/(\d+)/);
      if (!match) return null;
      const item = await deezerGet(`/track/${match[1]}`);
      return item?.title && item?.artist?.name ? { ...deezerTrack(item), links: { deezer: `https://www.deezer.com/track/${match[1]}` } } : null;
    }
    if (host === 'open.spotify.com') {
      const match = url.pathname.match(/\/track\/([A-Za-z0-9]+)/);
      if (!match) return null;
      const clean = `https://open.spotify.com/track/${match[1]}`;
      const data = await http.request('Spotify', new URL(`https://open.spotify.com/oembed?url=${encodeURIComponent(clean)}`));
      return data?.title ? { title: text(data.title), artist: null, image: httpsOnly(data.thumbnail_url), links: { spotify: clean }, source: 'Spotify' } : null;
    }
    const youtubeId = host === 'youtu.be' ? url.pathname.slice(1).split('/')[0] : (['youtube.com', 'music.youtube.com'].includes(host) && url.pathname === '/watch' ? url.searchParams.get('v') : null);
    if (youtubeId && /^[\w-]{6,20}$/.test(youtubeId)) {
      const clean = `https://www.youtube.com/watch?v=${youtubeId}`;
      const data = await http.request('YouTube', new URL(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(clean)}`));
      return data?.title ? { title: text(data.title), artist: text(data.author_name) || null, image: httpsOnly(data.thumbnail_url), links: { youtube: clean }, source: 'YouTube' } : null;
    }
    return null;
  }

  return { lastfm, deezer, spotify, describeLink };
}

module.exports = { createMusicProviders };
