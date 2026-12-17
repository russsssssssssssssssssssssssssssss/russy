const fs = require('node:fs');
const path = require('node:path');
const { PLATFORM_KEYS, parseProfile, extractTwitchLogin } = require('../platforms');

const STATUS = { pending: 'pending', processing: 'pending', approved: 'approved', rejected: 'rejected' };

const time = (value) => {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};

function readLegacy(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    return { raw, data: JSON.parse(raw) };
  } catch {
    throw new Error(`O banco antigo ${file} está ilegível. Nada foi alterado; restaure um backup antes de iniciar.`);
  }
}

function backupLegacy(file, raw, now) {
  const folder = path.join(path.dirname(file), 'backups');
  fs.mkdirSync(folder, { recursive: true });
  const target = path.join(folder, `russy-v10-${new Date(now).toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(target, raw, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  return target;
}

function toCreator(application, data, now) {
  const { platform, userId } = application;
  const parsed = parseProfile(platform, application.profileUrl);
  const key = `${userId}:${platform}`;
  let externalId = parsed.ok ? parsed.externalId : null;
  if (platform === 'youtube') externalId ||= data.youtubeChannelCache?.[key] || data.youtubeChannelCache?.[userId] || null;
  const status = STATUS[application.status] || 'rejected';
  const needsAuthorization = platform === 'instagram' || platform === 'tiktok';
  const lastVideo = platform === 'youtube' && externalId ? data.youtubeLastVideo?.[externalId] || null : null;
  return {
    username: application.username || null,
    external_id: externalId,
    creator_name: parsed.handle || application.username || null,
    handle: parsed.ok ? parsed.handle : null,
    profile_url: application.profileUrl || null,
    image_url: application.imageUrl || null,
    description: application.description || null,
    proof_url: application.proofUrl || null,
    followers: Number.isSafeInteger(application.followers) ? application.followers : null,
    followers_verified: 0,
    status,
    monitoring: status !== 'approved' ? 'inactive' : needsAuthorization ? 'needs_authorization' : 'active',
    monitor_since: status === 'approved' && !lastVideo ? now : null,
    latest_publication_id: lastVideo,
    reviewed_by: application.reviewedBy || null,
    reviewed_at: time(application.reviewedAt),
    review_reason: application.rejectionReason || null,
    review_channel_id: application.reviewChannelId || null,
    review_message_id: application.reviewMessageId || null,
    card_channel_id: application.publishedChannelId || null,
    card_message_id: application.publishedMessageId || null,
    created_at: time(application.createdAt) || now,
  };
}

function importLegacy(store, file, { log, now = Date.now() }) {
  if (store.getMeta('legacy_import')) return { imported: 0, skipped: true };
  const legacy = readLegacy(file);
  if (!legacy) return { imported: 0, missing: true };
  const backup = backupLegacy(file, legacy.raw, now);
  const { data } = legacy;
  let imported = 0;
  let ignored = 0;

  store.transaction(() => {
    for (const application of Object.values(data.applications || {})) {
      const { userId, platform } = application || {};
      if (!userId || !PLATFORM_KEYS.includes(platform)) {
        ignored += 1;
        continue;
      }
      if (store.getCreator(userId, platform)) continue;
      const creator = toCreator(application, data, now);
      if (creator.external_id && store.findConflict(platform, userId, { externalId: creator.external_id })) {
        log.warn(`Cadastro ${platform} de ${userId} repete um canal já importado; o monitoramento dele fica parado até revisão.`);
        Object.assign(creator, { external_id: null, monitoring: creator.status === 'approved' ? 'conflict' : 'inactive' });
      }
      store.saveCreator(userId, platform, creator);
      imported += 1;
      if (creator.latest_publication_id) store.addPublication(platform, userId, { id: creator.latest_publication_id }, 'baseline');
      if (platform === 'twitch') {
        const streamId = data.twitchState?.[extractTwitchLogin(application.profileUrl)];
        if (streamId) {
          store.addPublication(platform, userId, { id: streamId }, 'sent');
          store.startLive(userId, platform, streamId, now);
        }
      }
      if (creator.reviewed_by) {
        store.sql('INSERT INTO decisions (user_id, platform, action, actor_id, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(userId, platform, creator.status, creator.reviewed_by, creator.review_reason, creator.reviewed_at || now);
      }
    }
    for (const [key, voters] of Object.entries(data.likes || {})) {
      const [creatorId, platform] = key.split(':');
      if (!PLATFORM_KEYS.includes(platform) || !Array.isArray(voters)) continue;
      for (const voter of voters) {
        store.sql('INSERT OR IGNORE INTO likes (creator_id, platform, user_id) VALUES (?, ?, ?)').run(creatorId, platform, String(voter));
      }
    }
    if (data.panelMessageId) store.setMeta('panel_message_id', data.panelMessageId);
    if (data.panelChannelId) store.setMeta('panel_channel_id', data.panelChannelId);
    store.setMeta('legacy_import', new Date(now).toISOString());
  });
  return { imported, ignored, backup };
}

module.exports = { importLegacy };
