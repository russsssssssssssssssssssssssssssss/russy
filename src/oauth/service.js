const { pkcePair, randomToken, safeEqual, sha256 } = require('../lib/crypto');
const { ApiError } = require('../lib/http');

const SESSION_MS = 10 * 60_000;

class OAuthError extends Error {
  constructor(code) {
    super(code);
    this.name = 'OAuthError';
    this.code = code;
  }
}

class OAuthService {
  constructor({ config, store, vault, providers, log, now = Date.now }) {
    Object.assign(this, { config, store, vault, providers, log, now });
    this.onLinked = null;
  }

  available(platform) {
    const provider = this.providers[platform];
    return Boolean(this.config.publicUrl && this.vault && provider?.authorizeUrl && provider.credentials);
  }

  redirectUri(platform) {
    return `${this.config.publicUrl}/oauth/callback/${platform}`;
  }

  createLink({ userId, username, platform }) {
    if (!this.available(platform)) throw new OAuthError('unavailable');
    const ticket = randomToken();
    this.store.createOAuthSession({ ticket, userId, username, platform, expiresAt: this.now() + SESSION_MS });
    return `${this.config.publicUrl}/oauth/start?ticket=${ticket}`;
  }

  describe(ticket) {
    const session = /^[\w-]{43}$/.test(ticket || '') ? this.store.getOAuthTicket(ticket) : null;
    if (!session) throw new OAuthError('expired');
    return session;
  }

  begin(ticket) {
    const session = this.describe(ticket);
    const provider = this.providers[session.platform];
    const state = randomToken();
    const browser = randomToken();
    const pkce = provider.pkce ? pkcePair(provider.pkce) : null;
    const verifier = pkce ? this.vault.encrypt(pkce.verifier, `pkce:${session.ticket_hash}`) : null;
    if (!this.store.redirectOAuthSession(ticket, { state, browser, verifier })) throw new OAuthError('expired');
    const url = provider.authorizeUrl({ state, redirectUri: this.redirectUri(session.platform), challenge: pkce?.challenge });
    return { url, browser };
  }

  async complete(platform, query, browser) {
    const state = query.get('state') || '';
    const session = /^[\w-]{43}$/.test(state) ? this.store.getOAuthState(state, platform) : null;
    if (!session) throw new OAuthError('expired');
    if (!browser || !safeEqual(sha256(browser), session.browser_hash)) throw new OAuthError('browser');
    if (!this.store.consumeOAuthSession(session.ticket_hash)) throw new OAuthError('expired');
    if (query.has('error')) throw new OAuthError('denied');
    const code = query.get('code') || '';
    if (!code || code.length > 2048 || /[\s<>"]/.test(code)) throw new OAuthError('invalid');

    const provider = this.providers[platform];
    const verifier = session.verifier ? this.vault.decrypt(session.verifier, `pkce:${session.ticket_hash}`) : null;
    let tokens = null;
    try {
      tokens = await provider.exchange({ code, redirectUri: this.redirectUri(platform), verifier });
      const profile = await provider.fetchProfile(tokens);
      return await this.onLinked({ session, profile, tokens });
    } catch (error) {
      if (tokens) await provider.revoke(tokens).catch((failure) => this.log.warn(`Revogação não confirmada (${platform}):`, failure));
      if (error instanceof OAuthError) throw error;
      this.log.error(`Vínculo ${platform} não concluído:`, error);
      if (error instanceof ApiError && ['scope_missing', 'not_professional', 'multiple_accounts'].includes(error.code)) throw new OAuthError(error.code);
      throw new OAuthError(platform === 'instagram' && error.kind === 'permanent' ? 'not_professional' : 'temporary');
    }
  }
}

module.exports = { OAuthError, OAuthService };
