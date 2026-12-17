const { ApiError } = require('./lib/http');
const { AuthorizationLostError } = require('./oauth/accounts');
const { PLATFORMS } = require('./platforms');

class Monitor {
  constructor({ config, store, providers, accounts, http, log, notifier, now = Date.now }) {
    Object.assign(this, { config, store, providers, accounts, http, log, notifier, now });
    this.busy = new Set();
    this.timers = [];
    this.paused = new Map();
    this.stats = {};
  }

  track(platform, patch) {
    const current = this.stats[platform] || { announced: 0, errors: 0, lastError: null };
    this.stats[platform] = { ...current, ...patch };
    return this.stats[platform];
  }

  start() {
    const jobs = [
      ['instagram', this.config.instagram.pollMs], ['tiktok', this.config.tiktok.pollMs],
      ['youtube', this.config.youtube.pollMs], ['twitch', this.config.twitch.pollMs],
    ];
    for (const [platform, interval] of jobs) {
      this.runPlatform(platform);
      const timer = setInterval(() => this.runPlatform(platform), interval);
      timer.unref?.();
      this.timers.push(timer);
    }
  }

  stop() {
    for (const timer of this.timers) clearInterval(timer);
    this.timers = [];
  }

  async runPlatform(platform) {
    if (this.busy.has(platform) || (this.paused.get(platform) || 0) > this.now()) return;
    this.busy.add(platform);
    try {
      await (platform === 'twitch' ? this.pollTwitch() : this.pollCreators(platform));
    } catch (error) {
      this.log.error(`Monitoramento ${platform}:`, error);
    } finally {
      this.busy.delete(platform);
    }
  }

  async pollCreators(platform) {
    const provider = this.providers[platform];
    if (platform === 'youtube' && !provider) return;
    if ((platform === 'instagram' || platform === 'tiktok') && !this.config.autoPlatforms.includes(platform)) return;
    const creatorsToPoll = this.store.listMonitored(platform);
    this.track(platform, { at: this.now(), watching: creatorsToPoll.length });
    for (const creator of creatorsToPoll) {
      try {
        const items = platform === 'youtube'
          ? creator.external_id ? await provider.listPublications(creator.external_id, (id) => Boolean(this.store.getPublication('youtube', id))) : []
          : await this.accounts.use(creator.user_id, platform, (tokens) => provider.listPublications(tokens));
        await this.process(creator, items);
      } catch (error) {
        if (error instanceof AuthorizationLostError) {
          await this.notifier.authorizationLost(creator, error.state);
        } else if (error instanceof ApiError && error.kind === 'rate') {
          this.paused.set(platform, this.now() + Math.max(error.retryAfterMs, 10 * 60_000));
          this.log.warn(`${platform}: limite de requisições, pausa temporária.`);
          return;
        } else {
          const current = this.track(platform, {});
          this.track(platform, { errors: current.errors + 1, lastError: String(error?.message || error).slice(0, 120) });
          this.log.warn(`${platform}: falha temporária para ${creator.user_id}:`, error);
        }
      }
    }
  }

  async process(creator, items) {
    const fresh = [...items].sort((a, b) => (a.publishedAt || 0) - (b.publishedAt || 0));
    const firstRun = this.store.countPublications(creator.platform, creator.user_id) === 0;
    for (const item of fresh) {
      if (this.store.getPublication(creator.platform, item.id)) continue;
      const undated = !Number.isFinite(item.publishedAt);
      const old = undated ? firstRun : item.publishedAt < creator.monitor_since || this.now() - item.publishedAt > this.config.maxPublicationAgeMs;
      if (old) {
        this.store.addPublication(creator.platform, creator.user_id, item, 'baseline');
        continue;
      }
      await this.announce(creator, item);
    }
    const latest = fresh.at(-1);
    if (latest && latest.id !== creator.latest_publication_id) {
      if (creator.account_id) this.store.setAccountLatest(creator.account_id, latest.id);
      else this.store.saveCreator(creator.user_id, creator.platform, { latest_publication_id: latest.id });
    }
  }

  async announce(creator, item) {
    if (!this.store.addPublication(creator.platform, creator.user_id, item, 'claimed')) return false;
    try {
      const messageId = await this.notifier.publish(creator, item);
      this.store.confirmPublication(creator.platform, item.id, messageId);
      this.track(creator.platform, { announced: this.track(creator.platform, {}).announced + 1, lastAnnouncedAt: this.now() });
      return true;
    } catch (error) {
      this.store.releasePublication(creator.platform, item.id);
      this.log.warn(`Anúncio ${creator.platform} adiado:`, error);
      return false;
    }
  }

  async pollTwitch() {
    const provider = this.providers.twitch;
    if (!provider.credentials) return;
    const creators = this.store.listMonitored('twitch').filter((creator) => creator.external_id);
    for (const creator of this.store.sql("SELECT * FROM live_sessions WHERE platform = 'twitch' AND ended_at IS NULL").all()) {
      if (!creators.some((item) => item.user_id === creator.user_id)) this.store.endLive(creator.user_id, 'twitch');
    }
    this.track('twitch', { at: this.now(), watching: creators.length });
    if (!creators.length) return;
    const live = await provider.findStreams(creators.map((creator) => creator.external_id));
    for (const creator of creators) {
      const stream = live.get(creator.external_id);
      const session = this.store.getLive(creator.user_id, 'twitch');
      if (!stream) {
        if (session && !session.ended_at) this.store.endLive(creator.user_id, 'twitch');
        continue;
      }
      if (session && !session.ended_at) {
        if (session.stream_id !== stream.id) this.store.startLive(creator.user_id, 'twitch', stream.id, stream.publishedAt);
        continue;
      }
      const resumed = session?.ended_at && this.now() - session.ended_at < this.config.twitch.reconnectGraceMs;
      const before = stream.publishedAt < creator.monitor_since;
      if (resumed || before) {
        this.store.addPublication('twitch', creator.user_id, stream, 'baseline');
        this.store.startLive(creator.user_id, 'twitch', stream.id, stream.publishedAt);
        continue;
      }
      if (this.store.getPublication('twitch', stream.id)) {
        this.store.startLive(creator.user_id, 'twitch', stream.id, stream.publishedAt);
        continue;
      }
      if (await this.announce(creator, stream)) this.store.startLive(creator.user_id, 'twitch', stream.id, stream.publishedAt);
    }
  }

  async syncTwitchEvents() {
    const { publicUrl, twitchSecret } = this.config;
    const provider = this.providers.twitch;
    if (!publicUrl || !twitchSecret || !provider.credentials) return null;
    const userIds = this.store.listMonitored('twitch').map((creator) => creator.external_id).filter(Boolean);
    try {
      return await provider.syncEvents({ callback: `${publicUrl}/webhooks/twitch`, secret: twitchSecret, userIds });
    } catch (error) {
      this.log.warn('Eventos da Twitch não sincronizados (a consulta periódica continua ativa):', error);
      return null;
    }
  }

  async onTwitchEvent() {
    await this.runPlatform('twitch');
  }

  label(platform) {
    return PLATFORMS[platform].label;
  }
}

module.exports = { Monitor };
