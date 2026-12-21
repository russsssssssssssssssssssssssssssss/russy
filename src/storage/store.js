const { sha256 } = require('../lib/crypto');

const LIVE_STATUSES = ['awaiting_details', 'pending', 'processing', 'approved', 'changes_requested'];
const LIVE_SQL = LIVE_STATUSES.map((status) => `'${status}'`).join(',');

const CREATOR_COLUMNS = new Set([
  'username', 'external_id', 'external_alt_id', 'creator_name', 'handle', 'profile_url', 'avatar_url', 'image_url', 'description',
  'proof_url', 'followers', 'followers_verified', 'ownership_verified', 'status', 'monitoring', 'monitor_since',
  'latest_publication_id', 'auth_state', 'reviewed_by', 'reviewed_at', 'review_reason', 'review_channel_id', 'review_message_id',
  'card_channel_id', 'card_message_id', 'created_at',
]);

const bind = (value) => (value === undefined ? null : typeof value === 'boolean' ? Number(value) : value);

class Store {
  constructor(db, { vault = null, now = Date.now } = {}) {
    this.db = db;
    this.vault = vault;
    this.now = now;
    this.statements = new Map();
    this.depth = 0;
  }

  sql(query) {
    if (!this.statements.has(query)) this.statements.set(query, this.db.prepare(query));
    return this.statements.get(query);
  }

  transaction(work) {
    if (this.depth) return work();
    this.db.exec('BEGIN IMMEDIATE');
    this.depth += 1;
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    } finally {
      this.depth -= 1;
    }
  }

  getMeta(key) {
    return this.sql('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
  }

  setMeta(key, value) {
    this.sql('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, value === null ? null : String(value));
  }

  getCreator(userId, platform) {
    return this.sql('SELECT * FROM creators WHERE user_id = ? AND platform = ?').get(userId, platform) || null;
  }

  saveCreator(userId, platform, fields) {
    const entries = Object.entries(fields);
    for (const [column] of entries) {
      if (!CREATOR_COLUMNS.has(column)) throw new Error(`Coluna desconhecida: ${column}`);
    }
    const now = this.now();
    return this.transaction(() => {
      if (this.getCreator(userId, platform)) {
        const assignments = [...entries.map(([column]) => `${column} = ?`), 'updated_at = ?'].join(', ');
        this.sql(`UPDATE creators SET ${assignments} WHERE user_id = ? AND platform = ?`).run(...entries.map(([, value]) => bind(value)), now, userId, platform);
      } else {
        const complete = { created_at: now, ...fields, updated_at: now };
        const columns = ['user_id', 'platform', ...Object.keys(complete)];
        this.sql(`INSERT INTO creators (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(userId, platform, ...Object.values(complete).map(bind));
      }
      return this.getCreator(userId, platform);
    });
  }

  changeStatus(userId, platform, from, to) {
    const allowed = Array.isArray(from) ? from : [from];
    const result = this.sql(`UPDATE creators SET status = ?, updated_at = ? WHERE user_id = ? AND platform = ? AND status IN (${allowed.map(() => '?').join(',')})`)
      .run(to, this.now(), userId, platform, ...allowed);
    return Number(result.changes) === 1;
  }

  deleteCreator(userId, platform) {
    this.transaction(() => {
      this.sql('DELETE FROM likes WHERE creator_id = ? AND platform = ?').run(userId, platform);
      this.sql('DELETE FROM publications WHERE user_id = ? AND platform = ?').run(userId, platform);
      this.sql('DELETE FROM live_sessions WHERE user_id = ? AND platform = ?').run(userId, platform);
      this.sql('DELETE FROM oauth_sessions WHERE user_id = ? AND platform = ?').run(userId, platform);
      this.sql('DELETE FROM creators WHERE user_id = ? AND platform = ?').run(userId, platform);
    });
  }

  findConflict(platform, userId, { externalId = null, handle = null }) {
    return this.sql(`SELECT * FROM creators WHERE platform = ? AND user_id <> ? AND status IN (${LIVE_SQL})
      AND ((? IS NOT NULL AND external_id = ?) OR (? IS NOT NULL AND handle = ? AND (external_id IS NULL OR ? IS NULL))) LIMIT 1`)
      .get(platform, userId, externalId, externalId, handle, handle, externalId) || null;
  }

  findByExternal(platform, externalId) {
    return this.sql('SELECT * FROM creators WHERE platform = ? AND (external_id = ? OR external_alt_id = ?)').all(platform, externalId, externalId);
  }

  listMonitored(platform) {
    const creators = this.sql("SELECT * FROM creators WHERE platform = ? AND status = 'approved' AND monitoring = 'active' ORDER BY user_id").all(platform);
    if (platform !== 'youtube' && platform !== 'twitch') return creators;
    return [...creators, ...this.listAccounts(platform).filter((account) => account.external_id && account.status === 'approved').map((account) => this.accountAsCreator(account))];
  }

  accountAsCreator(account) {
    return {
      user_id: `acct:${account.id}`, account_id: account.id, platform: account.platform, creator_name: account.name, handle: account.handle,
      external_id: account.external_id, profile_url: account.profile_url, avatar_url: account.avatar_url, status: 'approved', monitoring: 'active',
      monitor_since: account.monitor_since, latest_publication_id: account.latest_publication_id,
    };
  }

  addAccount(fields) {
    const result = this.sql(`INSERT OR IGNORE INTO accounts (platform, handle, external_id, name, profile_url, avatar_url, added_by, monitor_since, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(fields.platform, fields.handle ?? null, fields.externalId ?? null, fields.name, fields.profileUrl,
      fields.avatarUrl ?? null, fields.addedBy, this.now(), this.now());
    return Number(result.changes) === 1 ? this.sql('SELECT * FROM accounts WHERE id = ?').get(Number(result.lastInsertRowid)) : null;
  }

  addPendingAccount(fields) {
    const result = this.sql(`INSERT OR IGNORE INTO accounts (platform, handle, external_id, name, profile_url, avatar_url, added_by, followers, description, status, monitor_since, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`).run(fields.platform, fields.handle ?? null, fields.externalId ?? null, fields.name, fields.profileUrl,
      fields.avatarUrl ?? null, fields.addedBy, fields.followers ?? null, fields.description ?? null, this.now(), this.now());
    return Number(result.changes) === 1 ? this.getAccount(Number(result.lastInsertRowid)) : null;
  }

  listPendingAccounts() {
    return this.sql("SELECT * FROM accounts WHERE status = 'pending' ORDER BY created_at").all();
  }

  getAccount(id) {
    return this.sql('SELECT * FROM accounts WHERE id = ?').get(id) || null;
  }

  approveAccount(id) {
    this.sql("UPDATE accounts SET status = 'approved', monitor_since = ? WHERE id = ? AND status = 'pending'").run(this.now(), id);
    return this.getAccount(id);
  }

  setAccountReview(id, channelId, messageId) {
    this.sql('UPDATE accounts SET review_channel_id = ?, review_message_id = ? WHERE id = ?').run(channelId, messageId, id);
  }

  countMemberChannels(userId, platform) {
    const own = this.sql("SELECT COUNT(*) AS total FROM creators WHERE user_id = ? AND platform = ? AND status IN ('awaiting_details','pending','processing','approved','changes_requested')").get(userId, platform).total;
    const extra = this.sql("SELECT COUNT(*) AS total FROM accounts WHERE added_by = ? AND platform = ? AND status IN ('pending','approved')").get(userId, platform).total;
    return Number(own) + Number(extra);
  }

  listAccounts(platform = null) {
    return this.sql('SELECT * FROM accounts WHERE (? IS NULL OR platform = ?) ORDER BY platform, name').all(platform, platform);
  }

  findAccount(platform, { handle = null, externalId = null }) {
    return this.sql(`SELECT * FROM accounts WHERE platform = ? AND ((? IS NOT NULL AND handle = ?) OR (? IS NOT NULL AND external_id = ?)) LIMIT 1`)
      .get(platform, handle, handle, externalId, externalId) || null;
  }

  removeAccount(id) {
    this.transaction(() => {
      this.sql('DELETE FROM live_sessions WHERE user_id = ?').run(`acct:${id}`);
      this.sql('DELETE FROM accounts WHERE id = ?').run(id);
    });
  }

  setAccountLatest(id, publicationId) {
    this.sql('UPDATE accounts SET latest_publication_id = ? WHERE id = ?').run(publicationId, id);
  }

  panelMetrics(days = 14) {
    const DAY = 86_400_000;
    const offset = 3 * 3_600_000;
    const now = this.now();
    const todayStart = Math.floor((now - offset) / DAY) * DAY + offset;
    const since = todayStart - (days - 1) * DAY;
    const perDay = Array.from({ length: days }, (_, index) => ({ start: since + index * DAY, total: 0 }));
    for (const row of this.sql("SELECT created_at FROM publications WHERE state = 'sent' AND created_at >= ?").all(since)) {
      const slot = Math.floor((row.created_at - since) / DAY);
      if (perDay[slot]) perDay[slot].total += 1;
    }
    const statusTotals = {};
    for (const row of this.sql('SELECT status, COUNT(*) AS total FROM creators GROUP BY status').all()) statusTotals[row.status] = Number(row.total);
    const platformTotals = {};
    for (const row of this.sql("SELECT platform, COUNT(*) AS total FROM creators WHERE status = 'approved' GROUP BY platform").all()) platformTotals[row.platform] = Number(row.total);
    const channelTotals = {};
    for (const row of this.sql("SELECT platform, COUNT(*) AS total FROM accounts WHERE status = 'approved' GROUP BY platform").all()) channelTotals[row.platform] = Number(row.total);
    const publicationsByPlatform = {};
    for (const row of this.sql("SELECT platform, COUNT(*) AS total FROM publications WHERE state = 'sent' GROUP BY platform").all()) publicationsByPlatform[row.platform] = Number(row.total);
    const name = (platform, userId) => {
      if (String(userId).startsWith('acct:')) return this.getAccount(Number(String(userId).slice(5)))?.name || userId;
      if (String(userId).startsWith('owner:')) return 'Owner';
      return this.getCreator(userId, platform)?.creator_name || userId;
    };
    const top = this.sql("SELECT platform, user_id, COUNT(*) AS total FROM publications WHERE state = 'sent' GROUP BY platform, user_id ORDER BY total DESC LIMIT 5").all()
      .map((row) => ({ platform: row.platform, name: name(row.platform, row.user_id), total: Number(row.total) }));
    const recentPublications = this.sql("SELECT platform, user_id, url, created_at FROM publications WHERE state = 'sent' ORDER BY created_at DESC LIMIT 10").all()
      .map((row) => ({ platform: row.platform, name: name(row.platform, row.user_id), url: row.url, at: row.created_at }));
    const recentDecisions = this.sql('SELECT user_id, platform, action, actor_id, reason, created_at FROM decisions ORDER BY id DESC LIMIT 12').all();
    return {
      perDay, statusTotals, platformTotals, channelTotals, publicationsByPlatform, top, recentPublications, recentDecisions,
      likes: Number(this.sql('SELECT COUNT(*) AS total FROM post_likes').get().total),
      publicationsTotal: Number(this.sql("SELECT COUNT(*) AS total FROM publications WHERE state = 'sent'").get().total),
      publicationsWeek: perDay.slice(-7).reduce((sum, item) => sum + item.total, 0),
    };
  }

  addModAction({ action, targetId, actorId, reason = null, detail = null }) {
    this.sql('INSERT INTO mod_actions (action, target_id, actor_id, reason, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(action, targetId, actorId, reason, detail, this.now());
  }

  listModActions(limit = 30) {
    return this.sql('SELECT * FROM mod_actions ORDER BY id DESC LIMIT ?').all(limit);
  }

  countByStatus() {
    return this.sql('SELECT platform, status, monitoring, COUNT(*) total FROM creators GROUP BY platform, status, monitoring').all();
  }

  recoverInterruptedReviews() {
    return Number(this.sql("UPDATE creators SET status = 'pending' WHERE status = 'processing'").run().changes);
  }

  staleDetails(before) {
    return this.sql("SELECT * FROM creators WHERE status = 'awaiting_details' AND updated_at < ?").all(before);
  }

  saveTokens(userId, platform, tokens) {
    if (!this.vault) throw new Error('Armazenamento de autorizações indisponível.');
    const { accessToken, refreshToken = null, accountId = null, scopes = [], accessExpiresAt = null, refreshExpiresAt = null } = tokens;
    const payload = this.vault.encrypt({ accessToken, refreshToken, accountId }, `${platform}:${userId}`);
    this.sql(`INSERT INTO tokens (user_id, platform, payload, scopes, issued_at, access_expires_at, refresh_expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, platform) DO UPDATE SET payload = excluded.payload, scopes = excluded.scopes, issued_at = excluded.issued_at,
      access_expires_at = excluded.access_expires_at, refresh_expires_at = excluded.refresh_expires_at`)
      .run(userId, platform, payload, scopes.join(','), this.now(), accessExpiresAt, refreshExpiresAt);
  }

  getTokens(userId, platform) {
    const row = this.sql('SELECT * FROM tokens WHERE user_id = ? AND platform = ?').get(userId, platform);
    if (!row || !this.vault) return null;
    return {
      ...this.vault.decrypt(row.payload, `${platform}:${userId}`),
      scopes: (row.scopes || '').split(',').filter(Boolean),
      issuedAt: row.issued_at,
      accessExpiresAt: row.access_expires_at,
      refreshExpiresAt: row.refresh_expires_at,
    };
  }

  getTokenExpiry(userId, platform) {
    return this.sql('SELECT access_expires_at, refresh_expires_at FROM tokens WHERE user_id = ? AND platform = ?').get(userId, platform) || null;
  }

  discardAllTokens() {
    return this.transaction(() => {
      const removed = Number(this.sql('DELETE FROM tokens').run().changes);
      this.sql("UPDATE creators SET auth_state = 'expired', monitoring = 'needs_authorization' WHERE auth_state = 'active'").run();
      return removed;
    });
  }

  deleteTokens(userId, platform) {
    this.sql('DELETE FROM tokens WHERE user_id = ? AND platform = ?').run(userId, platform);
  }

  getPublication(platform, publicationId) {
    return this.sql('SELECT * FROM publications WHERE platform = ? AND publication_id = ?').get(platform, publicationId) || null;
  }

  countPublications(platform, userId) {
    return Number(this.sql('SELECT COUNT(*) total FROM publications WHERE platform = ? AND user_id = ?').get(platform, userId).total);
  }

  countRecentPublications(platform, userId, since) {
    return Number(this.sql('SELECT COUNT(*) total FROM publications WHERE platform = ? AND user_id = ? AND created_at >= ?').get(platform, userId, since).total);
  }

  listCreators({ status = null, platform = null } = {}) {
    return this.sql(`SELECT * FROM creators WHERE (? IS NULL OR status = ?) AND (? IS NULL OR platform = ?) ORDER BY updated_at DESC LIMIT 200`)
      .all(status, status, platform, platform);
  }

  listCreatorsOf(userId) {
    return this.sql('SELECT * FROM creators WHERE user_id = ? ORDER BY platform').all(userId);
  }

  addPublication(platform, userId, item, state) {
    const result = this.sql('INSERT OR IGNORE INTO publications (platform, publication_id, user_id, state, url, published_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(platform, item.id, userId, state, item.url || null, item.publishedAt || null, this.now());
    return Number(result.changes) === 1;
  }

  confirmPublication(platform, publicationId, messageId) {
    this.sql("UPDATE publications SET state = 'sent', message_id = ? WHERE platform = ? AND publication_id = ?").run(messageId, platform, publicationId);
  }

  releasePublication(platform, publicationId) {
    this.sql("DELETE FROM publications WHERE platform = ? AND publication_id = ? AND state = 'claimed'").run(platform, publicationId);
  }

  listClaimed() {
    return this.sql("SELECT * FROM publications WHERE state = 'claimed'").all();
  }

  getLive(userId, platform) {
    return this.sql('SELECT * FROM live_sessions WHERE user_id = ? AND platform = ?').get(userId, platform) || null;
  }

  startLive(userId, platform, streamId, startedAt) {
    this.sql(`INSERT INTO live_sessions (user_id, platform, stream_id, started_at, ended_at) VALUES (?, ?, ?, ?, NULL)
      ON CONFLICT (user_id, platform) DO UPDATE SET stream_id = excluded.stream_id, started_at = excluded.started_at, ended_at = NULL`)
      .run(userId, platform, streamId, startedAt);
  }

  endLive(userId, platform) {
    this.sql('UPDATE live_sessions SET ended_at = ? WHERE user_id = ? AND platform = ? AND ended_at IS NULL').run(this.now(), userId, platform);
  }

  addDecision(userId, platform, action, actorId, reason = null) {
    this.sql('INSERT INTO decisions (user_id, platform, action, actor_id, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(userId, platform, action, actorId, reason, this.now());
  }

  listDecisions(userId, platform, limit = 5) {
    return this.sql('SELECT * FROM decisions WHERE user_id = ? AND platform = ? ORDER BY id DESC LIMIT ?').all(userId, platform, limit);
  }

  countLikes(creatorId, platform) {
    return Number(this.sql('SELECT COUNT(*) total FROM likes WHERE creator_id = ? AND platform = ?').get(creatorId, platform).total);
  }

  toggleLike(creatorId, platform, userId) {
    const removed = this.sql('DELETE FROM likes WHERE creator_id = ? AND platform = ? AND user_id = ?').run(creatorId, platform, userId);
    if (!Number(removed.changes)) this.sql('INSERT OR IGNORE INTO likes (creator_id, platform, user_id) VALUES (?, ?, ?)').run(creatorId, platform, userId);
  }

  countPostLikes(messageId) {
    return Number(this.sql('SELECT COUNT(*) total FROM post_likes WHERE message_id = ?').get(messageId).total);
  }

  togglePostLike(messageId, userId) {
    const removed = this.sql('DELETE FROM post_likes WHERE message_id = ? AND user_id = ?').run(messageId, userId);
    if (!Number(removed.changes)) this.sql('INSERT OR IGNORE INTO post_likes (message_id, user_id) VALUES (?, ?)').run(messageId, userId);
  }

  createOAuthSession({ ticket, userId, username, platform, expiresAt }) {
    this.transaction(() => {
      this.sql("DELETE FROM oauth_sessions WHERE user_id = ? AND platform = ? AND stage <> 'used'").run(userId, platform);
      this.sql("INSERT INTO oauth_sessions (ticket_hash, user_id, username, platform, stage, expires_at) VALUES (?, ?, ?, ?, 'created', ?)")
        .run(sha256(ticket), userId, username, platform, expiresAt);
    });
  }

  getOAuthTicket(ticket) {
    return this.sql("SELECT * FROM oauth_sessions WHERE ticket_hash = ? AND stage = 'created' AND expires_at > ?").get(sha256(ticket), this.now()) || null;
  }

  redirectOAuthSession(ticket, { state, browser, verifier }) {
    const result = this.sql("UPDATE oauth_sessions SET stage = 'redirected', state_hash = ?, browser_hash = ?, verifier = ? WHERE ticket_hash = ? AND stage = 'created' AND expires_at > ?")
      .run(sha256(state), sha256(browser), verifier || null, sha256(ticket), this.now());
    return Number(result.changes) === 1;
  }

  getOAuthState(state, platform) {
    return this.sql("SELECT * FROM oauth_sessions WHERE state_hash = ? AND platform = ? AND stage = 'redirected' AND expires_at > ?").get(sha256(state), platform, this.now()) || null;
  }

  consumeOAuthSession(ticketHash) {
    const result = this.sql("UPDATE oauth_sessions SET stage = 'used', verifier = NULL WHERE ticket_hash = ? AND stage = 'redirected'").run(ticketHash);
    return Number(result.changes) === 1;
  }

  registerWebhookMessage(messageId) {
    return Number(this.sql('INSERT OR IGNORE INTO webhook_messages (message_id, received_at) VALUES (?, ?)').run(messageId, this.now()).changes) === 1;
  }

  addDeletionRequest(code, platform) {
    this.sql('INSERT INTO deletion_requests (code_hash, platform, completed_at) VALUES (?, ?, ?)').run(sha256(code), platform, this.now());
  }

  getDeletionRequest(code) {
    return this.sql('SELECT * FROM deletion_requests WHERE code_hash = ?').get(sha256(code)) || null;
  }

  startPunishment({ kind, userId, reason, moderatorId, expiresAt, savedRoles = [], unremovableRoles = [], applyNote = null }) {
    const result = this.sql(`INSERT OR IGNORE INTO punishments (kind, user_id, state, reason, moderator_id, started_at, expires_at, saved_roles, unremovable_roles, apply_note)
      VALUES (?, ?, 'active', ?, ?, ?, ?, ?, ?, ?)`).run(kind, userId, reason || null, moderatorId, this.now(), expiresAt ?? null,
      JSON.stringify(savedRoles), JSON.stringify(unremovableRoles), applyNote);
    return Number(result.changes) === 1 ? this.sql('SELECT * FROM punishments WHERE id = ?').get(Number(result.lastInsertRowid)) : null;
  }

  activePunishment(kind, userId) {
    return this.sql("SELECT * FROM punishments WHERE kind = ? AND user_id = ? AND state IN ('active', 'ending')").get(kind, userId) || null;
  }

  lastPunishment(kind, userId) {
    return this.sql('SELECT * FROM punishments WHERE kind = ? AND user_id = ? ORDER BY id DESC LIMIT 1').get(kind, userId) || null;
  }

  listActivePunishments(kind = null) {
    return kind
      ? this.sql("SELECT * FROM punishments WHERE kind = ? AND state IN ('active', 'ending') ORDER BY id").all(kind)
      : this.sql("SELECT * FROM punishments WHERE state IN ('active', 'ending') ORDER BY id").all();
  }

  duePunishments() {
    return this.sql("SELECT * FROM punishments WHERE state = 'active' AND expires_at IS NOT NULL AND expires_at <= ? ORDER BY id").all(this.now());
  }

  claimPunishmentEnd(id) {
    return Number(this.sql("UPDATE punishments SET state = 'ending' WHERE id = ? AND state = 'active'").run(id).changes) === 1;
  }

  reopenPunishment(id) {
    this.sql("UPDATE punishments SET state = 'active' WHERE id = ? AND state = 'ending'").run(id);
  }

  finishPunishment(id, { endedBy, note = null, state = 'ended' }) {
    this.sql('UPDATE punishments SET state = ?, ended_at = ?, ended_by = ?, end_note = ? WHERE id = ?').run(state, this.now(), endedBy, note, id);
  }

  musicSeen(channelId, trackKey) {
    return Boolean(this.sql('SELECT 1 FROM music_history WHERE channel_id = ? AND track_key = ?').get(channelId, trackKey));
  }

  musicRecentArtists(channelId, limit = 20) {
    return this.sql('SELECT artist FROM music_history WHERE channel_id = ? ORDER BY id DESC LIMIT ?').all(channelId, limit).map((row) => row.artist.toLowerCase());
  }

  musicLast(channelId) {
    return this.sql('SELECT * FROM music_history WHERE channel_id = ? ORDER BY id DESC LIMIT 1').get(channelId) || null;
  }

  musicCount(channelId) {
    return Number(this.sql('SELECT COUNT(*) total FROM music_history WHERE channel_id = ?').get(channelId).total);
  }

  addMusic({ channelId, genre, trackKey, title, artist, source, messageId }) {
    return Number(this.sql(`INSERT OR IGNORE INTO music_history (channel_id, genre, track_key, title, artist, source, posted_at, message_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(channelId, genre, trackKey, title, artist, source || null, this.now(), messageId || null).changes) === 1;
  }

  musicId(channelId, trackKey) {
    return this.sql('SELECT id FROM music_history WHERE channel_id = ? AND track_key = ?').get(channelId, trackKey)?.id ?? null;
  }

  setMusicMessage(ids, messageId) {
    for (const id of ids) this.sql('UPDATE music_history SET message_id = ? WHERE id = ?').run(messageId, id);
  }

  deleteMusic(ids) {
    for (const id of ids) {
      this.sql('DELETE FROM music_likes WHERE history_id = ?').run(id);
      this.sql('DELETE FROM music_history WHERE id = ?').run(id);
    }
  }

  musicLikeCount(historyId) {
    return Number(this.sql('SELECT COUNT(*) total FROM music_likes WHERE history_id = ?').get(historyId).total);
  }

  musicToggleLike(historyId, userId) {
    if (!this.sql('SELECT 1 FROM music_history WHERE id = ?').get(historyId)) return null;
    const had = this.sql('SELECT 1 FROM music_likes WHERE history_id = ? AND user_id = ?').get(historyId, userId);
    if (had) this.sql('DELETE FROM music_likes WHERE history_id = ? AND user_id = ?').run(historyId, userId);
    else this.sql('INSERT INTO music_likes (history_id, user_id, created_at) VALUES (?, ?, ?)').run(historyId, userId, this.now());
    return { liked: !had, count: this.musicLikeCount(historyId) };
  }

  musicBatchIds(historyId) {
    const row = this.sql('SELECT message_id FROM music_history WHERE id = ?').get(historyId);
    if (!row) return [];
    if (!row.message_id) return [historyId];
    return this.sql('SELECT id FROM music_history WHERE message_id = ? ORDER BY id').all(row.message_id).map((item) => item.id);
  }

  musicToggleBatchLike(historyId, userId) {
    const ids = this.musicBatchIds(historyId);
    if (!ids.length) return null;
    const had = Boolean(this.sql('SELECT 1 FROM music_likes WHERE history_id = ? AND user_id = ?').get(ids[0], userId));
    for (const id of ids) {
      if (had) this.sql('DELETE FROM music_likes WHERE history_id = ? AND user_id = ?').run(id, userId);
      else this.sql('INSERT OR IGNORE INTO music_likes (history_id, user_id, created_at) VALUES (?, ?, ?)').run(id, userId, this.now());
    }
    return { liked: !had, count: this.musicLikeCount(ids[0]) };
  }

  musicSubs(channelId) {
    return this.sql('SELECT user_id FROM music_subs WHERE channel_id = ? ORDER BY created_at, user_id').all(channelId).map((row) => row.user_id);
  }

  musicSubsOf(userId) {
    return this.sql('SELECT channel_id FROM music_subs WHERE user_id = ?').all(userId).map((row) => row.channel_id);
  }

  musicSetSubs(userId, channelIds, scopeIds) {
    for (const id of scopeIds) this.sql('DELETE FROM music_subs WHERE user_id = ? AND channel_id = ?').run(userId, id);
    for (const id of channelIds) this.sql('INSERT OR IGNORE INTO music_subs (user_id, channel_id, created_at) VALUES (?, ?, ?)').run(userId, id, this.now());
  }

  createEvent({ title, description = null, startsAt, endsAt, voiceChannelId = null, imageUrl = null, createdBy }) {
    const result = this.sql('INSERT INTO events (title, description, starts_at, ends_at, voice_channel_id, image_url, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(title, description, startsAt, endsAt, voiceChannelId, imageUrl, createdBy, this.now());
    return this.eventById(Number(result.lastInsertRowid));
  }

  eventById(id) {
    return this.sql('SELECT * FROM events WHERE id = ?').get(id) || null;
  }

  updateEvent(id, fields) {
    const map = { title: 'title', description: 'description', startsAt: 'starts_at', endsAt: 'ends_at', voiceChannelId: 'voice_channel_id', imageUrl: 'image_url', messageId: 'message_id', state: 'state', reminded: 'reminded' };
    const keys = Object.keys(fields).filter((key) => map[key]);
    if (!keys.length) return this.eventById(id);
    this.sql(`UPDATE events SET ${keys.map((key) => `${map[key]} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((key) => fields[key] ?? null), id);
    return this.eventById(id);
  }

  upcomingEvents(limit = 10) {
    return this.sql("SELECT * FROM events WHERE state = 'scheduled' AND ends_at >= ? ORDER BY starts_at ASC LIMIT ?").all(this.now(), limit);
  }

  eventsBetween(fromMs, toMs) {
    return this.sql("SELECT * FROM events WHERE state IN ('scheduled', 'done') AND starts_at >= ? AND starts_at < ? ORDER BY starts_at ASC").all(fromMs, toMs);
  }

  finishedEvents() {
    return this.sql("SELECT * FROM events WHERE state = 'scheduled' AND ends_at < ?").all(this.now());
  }

  eventsToRemind(leadMs) {
    const now = this.now();
    return this.sql("SELECT * FROM events WHERE state = 'scheduled' AND reminded = 0 AND starts_at > ? AND starts_at - ? <= ?").all(now, now, leadMs);
  }

  setEventRsvp(eventId, userId, status) {
    this.sql('INSERT INTO event_rsvps (event_id, user_id, status, remind, updated_at) VALUES (?, ?, ?, 0, ?) ON CONFLICT (event_id, user_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at')
      .run(eventId, userId, status, this.now());
  }

  setEventRemind(eventId, userId, on) {
    this.sql('INSERT INTO event_rsvps (event_id, user_id, status, remind, updated_at) VALUES (?, ?, NULL, ?, ?) ON CONFLICT (event_id, user_id) DO UPDATE SET remind = excluded.remind, updated_at = excluded.updated_at')
      .run(eventId, userId, on ? 1 : 0, this.now());
  }

  eventRsvp(eventId, userId) {
    return this.sql('SELECT status, remind FROM event_rsvps WHERE event_id = ? AND user_id = ?').get(eventId, userId) || { status: null, remind: 0 };
  }

  eventCounts(eventId) {
    const counts = { going: 0, maybe: 0, no: 0 };
    for (const row of this.sql('SELECT status, COUNT(*) AS total FROM event_rsvps WHERE event_id = ? AND status IS NOT NULL GROUP BY status').all(eventId)) counts[row.status] = Number(row.total);
    return counts;
  }

  eventPeople(eventId, status) {
    return this.sql('SELECT user_id FROM event_rsvps WHERE event_id = ? AND status = ? ORDER BY updated_at').all(eventId, status).map((row) => row.user_id);
  }

  eventReminderTargets(eventId) {
    return this.sql("SELECT user_id FROM event_rsvps WHERE event_id = ? AND (remind = 1 OR status = 'going') AND (status IS NULL OR status != 'no')").all(eventId).map((row) => row.user_id);
  }

  eventsOfUser(userId) {
    return this.sql("SELECT e.*, r.status, r.remind FROM events e JOIN event_rsvps r ON r.event_id = e.id WHERE r.user_id = ? AND e.state = 'scheduled' AND e.ends_at >= ? AND (r.status IN ('going', 'maybe') OR r.remind = 1) ORDER BY e.starts_at").all(userId, this.now());
  }

  createOrder({ reference, userId, roleId, itemName, amountCents, expiresAt }) {
    const result = this.sql(`INSERT OR IGNORE INTO shop_orders (reference, user_id, role_id, item_name, amount_cents, state, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`).run(reference, userId, roleId, itemName, amountCents, this.now(), expiresAt ?? null);
    return Number(result.changes) === 1 ? this.orderById(Number(result.lastInsertRowid)) : null;
  }

  orderById(id) {
    return this.sql('SELECT * FROM shop_orders WHERE id = ?').get(id) || null;
  }

  openOrder(userId) {
    return this.sql("SELECT * FROM shop_orders WHERE user_id = ? AND state = 'pending'").get(userId) || null;
  }

  attachPayment(id, { paymentId, pixCode, ticketUrl, expiresAt }) {
    this.sql('UPDATE shop_orders SET payment_id = ?, pix_code = ?, ticket_url = ?, expires_at = COALESCE(?, expires_at) WHERE id = ?').run(String(paymentId), pixCode || null, ticketUrl || null, expiresAt ?? null, id);
  }

  pendingOrders() {
    return this.sql("SELECT * FROM shop_orders WHERE state = 'pending' AND payment_id IS NOT NULL ORDER BY id").all();
  }

  paidOrders() {
    return this.sql("SELECT * FROM shop_orders WHERE state = 'paid' AND delivered_at IS NULL ORDER BY id").all();
  }

  claimOrderPaid(id) {
    return Number(this.sql("UPDATE shop_orders SET state = 'paid', paid_at = ? WHERE id = ? AND state = 'pending'").run(this.now(), id).changes) === 1;
  }

  closeOrder(id, state, note = null) {
    return Number(this.sql("UPDATE shop_orders SET state = ?, note = ? WHERE id = ? AND state = 'pending'").run(state, note, id).changes) === 1;
  }

  markOrderDelivered(id, note = null) {
    this.sql("UPDATE shop_orders SET state = 'delivered', delivered_at = ?, note = COALESCE(?, note) WHERE id = ? AND state = 'paid'").run(this.now(), note, id);
  }

  flagOrder(id, note) {
    this.sql("UPDATE shop_orders SET state = 'review', note = ? WHERE id = ? AND state IN ('pending', 'paid')").run(note, id);
  }

  recentOrders(userId = null, limit = 15) {
    return userId
      ? this.sql('SELECT * FROM shop_orders WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(userId, limit)
      : this.sql('SELECT * FROM shop_orders ORDER BY id DESC LIMIT ?').all(limit);
  }

  prune() {
    const now = this.now();
    this.sql('DELETE FROM oauth_sessions WHERE expires_at < ?').run(now - 3_600_000);
    this.sql('DELETE FROM webhook_messages WHERE received_at < ?').run(now - 86_400_000);
  }

  close() {
    this.statements.clear();
    this.db.close();
  }
}

module.exports = { Store, LIVE_STATUSES };
