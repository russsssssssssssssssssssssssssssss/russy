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
  {
    version: 6,
    name: 'prisão, mute e recomendações musicais',
    sql: `
      CREATE TABLE punishments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        user_id TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'active',
        reason TEXT,
        moderator_id TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        expires_at INTEGER,
        ended_at INTEGER,
        ended_by TEXT,
        end_note TEXT,
        saved_roles TEXT,
        unremovable_roles TEXT,
        apply_note TEXT
      );
      CREATE UNIQUE INDEX punishments_active ON punishments (kind, user_id) WHERE state IN ('active', 'ending');
      CREATE INDEX punishments_due ON punishments (state, expires_at);
      CREATE INDEX punishments_user ON punishments (user_id, kind, id);
      CREATE TABLE music_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id TEXT NOT NULL,
        genre TEXT NOT NULL,
        track_key TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        source TEXT,
        posted_at INTEGER NOT NULL,
        message_id TEXT,
        UNIQUE (channel_id, track_key)
      );
      CREATE INDEX music_channel_time ON music_history (channel_id, posted_at);
    `,
  },
  {
    version: 7,
    name: 'loja de cargos com PIX',
    sql: `
      CREATE TABLE shop_orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reference TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL,
        role_id TEXT NOT NULL,
        item_name TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        state TEXT NOT NULL,
        payment_id TEXT,
        pix_code TEXT,
        ticket_url TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER,
        paid_at INTEGER,
        delivered_at INTEGER,
        note TEXT
      );
      CREATE UNIQUE INDEX shop_open_order ON shop_orders (user_id) WHERE state = 'pending';
      CREATE INDEX shop_orders_state ON shop_orders (state, created_at);
      CREATE INDEX shop_orders_user ON shop_orders (user_id, id);
    `,
  },
  {
    version: 8,
    name: 'cargo Muted aplicado junto com a prisão',
    sql: `
      ALTER TABLE punishments ADD COLUMN muted_by_jail INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 9,
    name: 'curtidas e notificações das recomendações musicais',
    sql: `
      CREATE TABLE music_likes (
        history_id INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (history_id, user_id)
      );
      CREATE TABLE music_subs (
        user_id TEXT NOT NULL,
        channel_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, channel_id)
      );
    `,
  },
  {
    version: 10,
    name: 'comentários nas divulgações do TikTok e Instagram',
    sql: `
      CREATE TABLE post_comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        message_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX post_comments_message ON post_comments (message_id, user_id);
    `,
  },
  {
    version: 11,
    name: 'agenda de eventos',
    sql: `
      CREATE TABLE events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        description TEXT,
        starts_at INTEGER NOT NULL,
        ends_at INTEGER NOT NULL,
        voice_channel_id TEXT,
        image_url TEXT,
        created_by TEXT NOT NULL,
        message_id TEXT,
        state TEXT NOT NULL DEFAULT 'scheduled',
        reminded INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX events_state_time ON events (state, starts_at);
      CREATE TABLE event_rsvps (
        event_id INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        status TEXT,
        remind INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (event_id, user_id)
      );
    `,
  },
  {
    version: 12,
    name: 'XP, atividade diária e avisos de moderação',
    sql: `
      CREATE TABLE xp_users (
        user_id TEXT PRIMARY KEY,
        xp INTEGER NOT NULL DEFAULT 0,
        messages INTEGER NOT NULL DEFAULT 0,
        voice_seconds INTEGER NOT NULL DEFAULT 0,
        last_message_at INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX xp_users_xp ON xp_users (xp DESC);
      CREATE TABLE xp_daily (
        day TEXT NOT NULL,
        user_id TEXT NOT NULL,
        xp INTEGER NOT NULL DEFAULT 0,
        messages INTEGER NOT NULL DEFAULT 0,
        voice_seconds INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, user_id)
      );
      CREATE INDEX xp_daily_user ON xp_daily (user_id);
      CREATE TABLE warnings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        moderator_id TEXT NOT NULL,
        reason TEXT,
        created_at INTEGER NOT NULL,
        removed_at INTEGER,
        removed_by TEXT
      );
      CREATE INDEX warnings_user ON warnings (user_id, removed_at);
    `,
  },
  {
    version: 13,
    name: 'Calls temporárias',
    sql: `
      CREATE TABLE temp_voice (
        channel_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        waiting_id TEXT,
        occupied INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX temp_voice_owner ON temp_voice (owner_id);
    `,
  },
  {
    version: 14,
    name: 'Mensagens de moderação temporárias e ações agendadas',
    sql: `
      CREATE TABLE ephemeral_messages (
        channel_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        due_at INTEGER NOT NULL,
        PRIMARY KEY (channel_id, message_id)
      );
      CREATE INDEX ephemeral_due ON ephemeral_messages (due_at);
      CREATE TABLE scheduled_actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        user_id TEXT NOT NULL,
        due_at INTEGER NOT NULL,
        done_at INTEGER
      );
      CREATE INDEX scheduled_due ON scheduled_actions (done_at, due_at);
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
