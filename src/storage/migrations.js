const MIGRATIONS = [
  {
    version: 1,
    name: 'estrutura inicial da V11',
    sql: `
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);

      CREATE TABLE creators (
        user_id TEXT NOT NULL,
        platform TEXT NOT NULL CHECK (platform IN ('instagram','tiktok','youtube','twitch')),
        username TEXT,
        external_id TEXT,
        external_alt_id TEXT,
        creator_name TEXT,
        handle TEXT,
        profile_url TEXT,
        avatar_url TEXT,
        image_url TEXT,
        description TEXT,
        proof_url TEXT,
        followers INTEGER,
        followers_verified INTEGER NOT NULL DEFAULT 0,
        ownership_verified INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL CHECK (status IN ('awaiting_details','pending','processing','approved','rejected','changes_requested','revoked','disconnected')),
        monitoring TEXT NOT NULL DEFAULT 'inactive' CHECK (monitoring IN ('inactive','active','needs_authorization','member_left','conflict')),
        monitor_since INTEGER,
        latest_publication_id TEXT,
        auth_state TEXT NOT NULL DEFAULT 'none' CHECK (auth_state IN ('none','active','expired','revoked')),
        reviewed_by TEXT,
        reviewed_at INTEGER,
        review_reason TEXT,
        review_channel_id TEXT,
        review_message_id TEXT,
        card_channel_id TEXT,
        card_message_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, platform)
      );
      CREATE UNIQUE INDEX creators_external ON creators (platform, external_id)
        WHERE external_id IS NOT NULL AND status IN ('awaiting_details','pending','processing','approved','changes_requested');
      CREATE INDEX creators_status ON creators (platform, status);

      CREATE TABLE tokens (
        user_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        payload TEXT NOT NULL,
        scopes TEXT,
        issued_at INTEGER NOT NULL,
        access_expires_at INTEGER,
        refresh_expires_at INTEGER,
        PRIMARY KEY (user_id, platform),
        FOREIGN KEY (user_id, platform) REFERENCES creators (user_id, platform) ON DELETE CASCADE
      );

      CREATE TABLE publications (
        platform TEXT NOT NULL,
        publication_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('baseline','claimed','sent')),
        url TEXT,
        message_id TEXT,
        published_at INTEGER,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (platform, publication_id)
      );
      CREATE INDEX publications_user ON publications (user_id, platform);

      CREATE TABLE live_sessions (
        user_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        stream_id TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        PRIMARY KEY (user_id, platform)
      );

      CREATE TABLE decisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        action TEXT NOT NULL,
        actor_id TEXT,
        reason TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX decisions_user ON decisions (user_id, platform);

      CREATE TABLE likes (
        creator_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        user_id TEXT NOT NULL,
        PRIMARY KEY (creator_id, platform, user_id)
      );

      CREATE TABLE oauth_sessions (
        ticket_hash TEXT PRIMARY KEY,
        state_hash TEXT UNIQUE,
        browser_hash TEXT,
        user_id TEXT NOT NULL,
        username TEXT NOT NULL,
        platform TEXT NOT NULL,
        verifier TEXT,
        stage TEXT NOT NULL CHECK (stage IN ('created','redirected','used')),
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE webhook_messages (message_id TEXT PRIMARY KEY, received_at INTEGER NOT NULL);

      CREATE TABLE deletion_requests (
        code_hash TEXT PRIMARY KEY,
        platform TEXT NOT NULL,
        completed_at INTEGER NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: 'contas cadastradas pelos Owners',
    sql: `
      CREATE TABLE accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        platform TEXT NOT NULL CHECK (platform IN ('instagram','tiktok','youtube','twitch')),
        handle TEXT,
        external_id TEXT,
        name TEXT NOT NULL,
        profile_url TEXT NOT NULL,
        avatar_url TEXT,
        added_by TEXT NOT NULL,
        monitor_since INTEGER NOT NULL,
        latest_publication_id TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX accounts_external ON accounts (platform, external_id) WHERE external_id IS NOT NULL;
      CREATE UNIQUE INDEX accounts_handle ON accounts (platform, handle) WHERE handle IS NOT NULL;
    `,
  },
  {
    version: 3,
    name: 'curtidas nas divulgações',
    sql: `
      CREATE TABLE post_likes (
        message_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        PRIMARY KEY (message_id, user_id)
      );
    `,
  },
  {
    version: 4,
    name: 'canais extras de YouTube com aprovação',
    sql: `
      ALTER TABLE accounts ADD COLUMN status TEXT NOT NULL DEFAULT 'approved';
      ALTER TABLE accounts ADD COLUMN followers INTEGER;
      ALTER TABLE accounts ADD COLUMN description TEXT;
      ALTER TABLE accounts ADD COLUMN review_channel_id TEXT;
      ALTER TABLE accounts ADD COLUMN review_message_id TEXT;
    `,
  },
  {
    version: 5,
    name: 'histórico de moderação',
    sql: `
      CREATE TABLE mod_actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action TEXT NOT NULL,
        target_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        reason TEXT,
        detail TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX mod_actions_time ON mod_actions (created_at);
    `,
  },
];

function migrate(db, beforeUpgrade = () => {}) {
  const current = db.prepare('PRAGMA user_version').get().user_version;
  const latest = MIGRATIONS.at(-1).version;
  if (current > latest) throw new Error(`Banco na versão ${current}, mais nova que este código (${latest}).`);
  const pending = MIGRATIONS.filter((migration) => migration.version > current);
  if (!pending.length) return [];
  if (current > 0) beforeUpgrade(current);
  for (const migration of pending) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(migration.sql);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return pending.map((migration) => migration.name);
}

module.exports = { MIGRATIONS, migrate };
