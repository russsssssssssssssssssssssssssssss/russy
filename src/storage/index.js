const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { migrate } = require('./migrations');
const { importLegacy } = require('./legacy');
const { Store } = require('./store');

const BACKUPS_KEPT = 7;

function backupDatabase(db, file, label, now = Date.now()) {
  const folder = path.join(path.dirname(file), 'backups');
  fs.mkdirSync(folder, { recursive: true });
  const target = path.join(folder, `russy-v11-${label}-${new Date(now).toISOString().replace(/[:.]/g, '-')}.sqlite`);
  db.prepare('VACUUM INTO ?').run(target);
  fs.chmodSync(target, 0o600);
  const previous = fs.readdirSync(folder).filter((name) => name.startsWith(`russy-v11-${label}-`)).sort();
  for (const name of previous.slice(0, -BACKUPS_KEPT)) fs.unlinkSync(path.join(folder, name));
  return target;
}

function openStore({ databasePath, legacyPath, vault, log, now = Date.now }) {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const db = new DatabaseSync(databasePath);
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    fs.chmodSync(databasePath, 0o600);
    const applied = migrate(db, (version) => backupDatabase(db, databasePath, `schema${version}`, now()));
    if (applied.length) log.info(`Migrações aplicadas: ${applied.join(', ')}.`);
    const store = new Store(db, { vault, now });
    const legacy = importLegacy(store, legacyPath, { log, now: now() });
    if (legacy.backup) log.info(`Cadastros da V10 importados: ${legacy.imported}. Ignorados: ${legacy.ignored}. Cópia de segurança: ${legacy.backup}.`);
    if (legacy.missing) log.warn(`Nenhum banco da V10 encontrado em ${legacyPath}.`);
    const recovered = store.recoverInterruptedReviews();
    if (recovered) log.warn(`Análises interrompidas devolvidas para a fila: ${recovered}.`);
    return store;
  } catch (error) {
    db.close();
    throw error;
  }
}

module.exports = { openStore, backupDatabase };
