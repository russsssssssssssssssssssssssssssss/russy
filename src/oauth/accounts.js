const { ApiError } = require('../lib/http');

class AuthorizationLostError extends Error {
  constructor(state) {
    super('Autorização indisponível');
    this.name = 'AuthorizationLostError';
    this.state = state;
  }
}

class AccountTokens {
  constructor({ store, providers, log }) {
    this.store = store;
    this.providers = providers;
    this.log = log;
    this.refreshing = new Map();
  }

  async refresh(userId, platform, tokens) {
    const key = `${platform}:${userId}`;
    if (!this.refreshing.has(key)) {
      const work = this.providers[platform].refresh(tokens).then((fresh) => {
        const stored = this.store.getTokens(userId, platform);
        if (!stored) throw new AuthorizationLostError('revoked');
        if (stored.accessToken !== tokens.accessToken) return stored;
        this.store.saveTokens(userId, platform, fresh);
        return this.store.getTokens(userId, platform);
      }).finally(() => this.refreshing.delete(key));
      this.refreshing.set(key, work);
    }
    return this.refreshing.get(key);
  }

  async valid(userId, platform) {
    const provider = this.providers[platform];
    const tokens = this.store.getTokens(userId, platform);
    if (!tokens) throw new AuthorizationLostError('revoked');
    if (provider.isExpired(tokens)) throw new AuthorizationLostError('expired');
    if (!provider.needsRefresh(tokens)) return tokens;
    try {
      return await this.refresh(userId, platform, tokens);
    } catch (error) {
      if (error instanceof ApiError && error.kind === 'auth') throw new AuthorizationLostError('revoked');
      if (error instanceof AuthorizationLostError || tokens.accessExpiresAt <= Date.now()) throw error;
      this.log.warn(`Renovação adiada (${platform}):`, error);
      return tokens;
    }
  }

  async use(userId, platform, work) {
    const provider = this.providers[platform];
    const tokens = await this.valid(userId, platform);
    try {
      return await work(tokens);
    } catch (error) {
      if (!(error instanceof ApiError) || error.kind !== 'auth') throw error;
      if (!provider.canRecover(tokens) || error.code === 'scope_not_authorized') throw new AuthorizationLostError('revoked');
      try {
        return await work(await this.refresh(userId, platform, tokens));
      } catch (second) {
        if (second instanceof ApiError && second.kind === 'auth') throw new AuthorizationLostError('revoked');
        throw second;
      }
    }
  }

  async discard(userId, platform) {
    let tokens = null;
    try {
      tokens = this.store.getTokens(userId, platform);
    } catch (error) {
      this.log.warn(`Autorização ilegível descartada (${platform}):`, error);
    }
    this.store.deleteTokens(userId, platform);
    if (tokens) await this.providers[platform].revoke(tokens).catch((error) => this.log.warn(`Revogação remota não confirmada (${platform}):`, error));
  }
}

module.exports = { AccountTokens, AuthorizationLostError };
