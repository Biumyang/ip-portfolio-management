import { chmodSync, existsSync, lstatSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export function openDatabase(root, file) {
  let location = file
  if (file !== ':memory:') {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.sqlite$/.test(file)) throw new Error('DATA_FILE must be a SQLite filename.')
    const directory = join(root, 'data')
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    if (lstatSync(directory).isSymbolicLink() || !lstatSync(directory).isDirectory()) throw new Error('Invalid data directory.')
    chmodSync(directory, 0o700)
    location = join(directory, file)
    for (const path of [location, location + '-wal', location + '-shm', location + '-journal']) {
      if (!existsSync(path)) {
        // lstat also rejects a dangling link.
        try { lstatSync(path) } catch (error) { if (error.code === 'ENOENT') continue; throw error }
        throw new Error('Invalid SQLite file.')
      }
      const info = lstatSync(path)
      if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1) throw new Error('Invalid SQLite file.')
    }
  }
  const db = new DatabaseSync(location)
  if (location !== ':memory:') chmodSync(location, 0o600)
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA trusted_schema=OFF;')
  return db
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function migrate(db, schema) {
  transaction(db, () => {
    const { user_version: version } = db.prepare('PRAGMA user_version').get()
    if (version === 0) db.exec(schema + '\nPRAGMA user_version=1;')
    if (version > 1) throw new Error('Database schema is newer than this application.')
  })
}

export function pinDataMode(db, demo) {
  // An explicit DATA_FILE must never grant passwordless access to private records.
  transaction(db, () => {
    db.exec("CREATE TABLE IF NOT EXISTS data_mode (id INTEGER PRIMARY KEY CHECK(id=1), mode TEXT NOT NULL CHECK(mode IN ('demo','private')))")
    const configured = demo ? 'demo' : 'private'
    const stored = db.prepare('SELECT mode FROM data_mode WHERE id=1').get()?.mode
    const existing = db.prepare('SELECT COUNT(*) AS accounts,COUNT(*) FILTER(WHERE password_hash IS NULL) AS guest_accounts FROM account').get()
    const inferred = existing.accounts ? (existing.guest_accounts ? 'demo' : 'private') : configured
    if ((stored ?? inferred) !== configured) throw new Error('DATA_FILE belongs to the other workspace mode.')
    if (!stored) db.prepare('INSERT INTO data_mode VALUES (1,?)').run(configured)
  })
}
