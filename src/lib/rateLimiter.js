class RateLimiter {
  constructor({ limit, windowMs, now = Date.now }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
    this.hits = new Map();
  }

  allow(key) {
    const now = this.now();
    if (this.hits.size > 5000) this.prune(now);
    const recent = (this.hits.get(key) || []).filter((time) => now - time < this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }

  prune(now = this.now()) {
    for (const [key, times] of this.hits) {
      if (!times.some((time) => now - time < this.windowMs)) this.hits.delete(key);
    }
  }
}

module.exports = { RateLimiter };
