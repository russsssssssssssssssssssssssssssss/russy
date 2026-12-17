const { ApiError } = require('../lib/http');

const API = 'https://www.googleapis.com/youtube/v3';
const MINUTE = 60_000;

function classify(status, data) {
  const reason = data?.error?.errors?.[0]?.reason;
  if (!reason) return null;
  if (['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded'].includes(reason)) return { code: reason, kind: 'rate' };
  return { code: reason, kind: status >= 500 ? 'temporary' : 'permanent' };
}

function decodeXml(value = '') {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity) => {
    if (!entity.startsWith('#')) return named[entity.toLowerCase()];
    const code = /^#x/i.test(entity) ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

function parseFeed(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, entry]) => {
    const read = (tag) => decodeXml(entry.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1] || '');
    const href = entry.match(/<link[^>]*rel="alternate"[^>]*href="([^"]+)"/)?.[1] || '';
    return { id: read('yt:videoId'), title: read('title'), description: read('media:description'), publishedAt: Date.parse(read('published')), short: /\/shorts\//.test(href) };
  }).filter((video) => video.id && Number.isFinite(video.publishedAt));
}

const toItem = (video, extra = {}) => ({
  id: video.id,
  kind: video.short ? 'short' : 'post',
  label: null,
  title: video.title,
  text: video.description || '',
  url: video.short ? `https://www.youtube.com/shorts/${video.id}` : `https://www.youtube.com/watch?v=${video.id}`,
  imageUrl: `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`,
  publishedAt: video.publishedAt,
  ...extra,
});

function createYouTube(config, http, { now = Date.now } = {}) {
  const { apiKey } = config.youtube;
  const scheduled = new Map();
  const fallbackAt = new Map();
  let pausedUntil = 0;

  async function api(resource, params) {
    if (pausedUntil > now()) throw new ApiError('YouTube: limite de consultas em pausa', { kind: 'rate', retryAfterMs: pausedUntil - now() });
    const url = new URL(`${API}/${resource}`);
    for (const [key, value] of Object.entries({ ...params, key: apiKey })) url.searchParams.set(key, value);
    try {
      return await http.request('YouTube', url, { classify });
    } catch (error) {
      if (error.kind === 'rate') pausedUntil = now() + Math.max(error.retryAfterMs, 60 * MINUTE);
      throw error;
    }
  }

  async function uploads(channelId) {
    if ((fallbackAt.get(channelId) || 0) > now()) return [];
    fallbackAt.set(channelId, now() + 15 * MINUTE);
    const data = await api('playlistItems', { part: 'snippet,contentDetails', playlistId: `UU${channelId.slice(2)}`, maxResults: '15' });
    return (data.items || []).map((item) => ({
      id: item.contentDetails.videoId, title: item.snippet.title, description: item.snippet.description,
      publishedAt: Date.parse(item.contentDetails.videoPublishedAt || item.snippet.publishedAt),
    })).filter((video) => Number.isFinite(video.publishedAt));
  }

  async function recentVideos(channelId) {
    try {
      return parseFeed(await http.request('YouTube', `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`, { raw: true }));
    } catch (error) {
      if (!apiKey) throw error;
      return uploads(channelId);
    }
  }

  function scheduleNextCheck(id, startsAt) {
    const remaining = Number.isFinite(startsAt) ? startsAt - now() : 30 * MINUTE;
    scheduled.set(id, now() + Math.min(30 * MINUTE, Math.max(3 * MINUTE, remaining / 2)));
  }

  return {
    platform: 'youtube',
    credentials: true,
    hasKey: Boolean(apiKey),

    async resolveChannel(profile) {
      if (!apiKey) {
        return profile.externalId ? { externalId: profile.externalId, handle: null, name: null, url: profile.url, followers: null } : null;
      }
      const filter = profile.externalId ? { id: profile.externalId } : profile.handle ? { forHandle: profile.handle } : { forUsername: profile.legacyUser };
      const data = await api('channels', { part: 'snippet,statistics', ...filter });
      const channel = data.items?.[0];
      if (!channel) return null;
      const count = Number(channel.statistics?.subscriberCount);
      return {
        externalId: channel.id,
        handle: channel.snippet.customUrl?.replace(/^@/, '').toLowerCase() || null,
        name: channel.snippet.title,
        url: `https://www.youtube.com/channel/${channel.id}`,
        avatarUrl: channel.snippet.thumbnails?.medium?.url || null,
        followers: channel.statistics?.hiddenSubscriberCount || !Number.isSafeInteger(count) ? null : count,
      };
    },

    async commentCounts(ids) {
      const counts = new Map();
      if (!apiKey) return counts;
      for (let index = 0; index < ids.length; index += 50) {
        const data = await api('videos', { part: 'statistics', id: ids.slice(index, index + 50).join(',') });
        for (const item of data.items || []) {
          if (item.statistics?.commentCount !== undefined) counts.set(item.id, Number(item.statistics.commentCount));
        }
      }
      return counts;
    },

    async videoDetails(id, url) {
      if (apiKey) {
        const data = await api('videos', { part: 'snippet,liveStreamingDetails', id });
        const item = data.items?.[0];
        if (!item) return null;
        const thumbnails = item.snippet.thumbnails || {};
        return {
          title: item.snippet.title, channelName: item.snippet.channelTitle, channelId: item.snippet.channelId,
          imageUrl: (thumbnails.maxres || thumbnails.standard || thumbnails.high || thumbnails.medium)?.url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          live: item.snippet.liveBroadcastContent === 'live',
        };
      }
      const data = await http.request('YouTube', `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`);
      return data?.title ? { title: data.title, channelName: data.author_name, channelId: null, imageUrl: data.thumbnail_url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, live: false } : null;
    },

    async listPublications(channelId, isKnown) {
      for (const [id, at] of scheduled) if (at < now() - 86_400_000) scheduled.delete(id);
      const fresh = (await recentVideos(channelId)).filter((video) => !isKnown(video.id) && (scheduled.get(video.id) || 0) <= now());
      if (!fresh.length) return [];
      if (!apiKey) return fresh.map((video) => toItem(video));
      const data = await api('videos', { part: 'snippet,liveStreamingDetails', id: fresh.map((video) => video.id).join(','), maxResults: '50' });
      const details = new Map((data.items || []).map((item) => [item.id, item]));
      return fresh.flatMap((video) => {
        const item = details.get(video.id);
        if (!item) return [];
        const status = item.snippet.liveBroadcastContent;
        const live = item.liveStreamingDetails || {};
        if (status === 'upcoming') {
          scheduleNextCheck(video.id, Date.parse(live.scheduledStartTime));
          return [];
        }
        scheduled.delete(video.id);
        const thumbnails = item.snippet.thumbnails || {};
        const imageUrl = (thumbnails.maxres || thumbnails.standard || thumbnails.high || thumbnails.medium)?.url || toItem(video).imageUrl;
        const startedAt = Date.parse(live.actualStartTime);
        const publishedAt = Math.max(video.publishedAt, Number.isFinite(startedAt) ? startedAt : 0);
        return [toItem({ ...video, title: item.snippet.title || video.title, publishedAt }, { kind: status === 'live' ? 'live' : video.short ? 'short' : 'post', imageUrl })];
      });
    },
  };
}

module.exports = { createYouTube, parseFeed };
