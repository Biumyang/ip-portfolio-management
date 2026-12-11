import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { AppError, choices, plainText, requireValue } from './errors.mjs'

export const authSchema = `
CREATE TABLE account (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL,
  password_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE session (
  digest TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES account(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX session_expiry ON session(expires_at);
`

const lifetime = 8 * 60 * 60
const hashOptions = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
const digest = (token) => createHash('sha256').update(token).digest('hex')

function checkUsername(value) {
  const name = plainText(value, 'Username', { min: 3, max: 40 }).toLowerCase()
  requireValue(/^[a-z0-9][a-z0-9._-]+$/.test(name), 'Use letters, numbers, dots, hyphens or underscores in usernames.')
  return name
}

function derive(password, salt) {
  return scryptSync(password, salt, 64, hashOptions)
}

function hashPassword(password) {
  requireValue(typeof password === 'string' && password.length >= 12 && password.length <= 128,
    'Password must contain 12–128 characters.')
  const salt = randomBytes(16).toString('hex')
  return salt + ':' + derive(password, salt).toString('hex')
}

function publicAccount(row) {
  return { id: row.id, username: row.username, name: row.display_name, role: row.role }
}

export function createAuth(db, { demo, demoRoles, cookieName, bootstrapUser, bootstrapPassword }) {
  const roles = Object.keys(demoRoles)
  const find = db.prepare('SELECT * FROM account WHERE username = ?')
  const insert = db.prepare('INSERT INTO account (username,display_name,role,password_hash) VALUES (?,?,?,?)')
  const limit = { count: 0, until: 0 }
  const fallbackSalt = randomBytes(16).toString('hex')
  const fallbackDigest = randomBytes(64)
  const suffix = '; Path=/; HttpOnly; SameSite=Strict; Max-Age='

  if (demo) {
    for (const role of roles) {
      const username = 'demo-' + role
      if (!find.get(username)) insert.run(username, demoRoles[role], role, null)
    }
  } else if (!db.prepare("SELECT 1 FROM account WHERE role = 'admin' AND password_hash IS NOT NULL").get()) {
    if (!bootstrapPassword) throw new Error('Set BOOTSTRAP_PASSWORD before starting a fresh private database.')
    insert.run(checkUsername(bootstrapUser ?? 'admin'), 'Local administrator', 'admin', hashPassword(bootstrapPassword))
  }

  function setSession(row, request) {
    revoke(request)
    const token = randomBytes(32).toString('base64url')
    const now = Math.floor(Date.now() / 1000)
    db.prepare('DELETE FROM session WHERE expires_at <= ?').run(now)
    db.prepare('INSERT INTO session VALUES (?,?,?)').run(digest(token), row.id, now + lifetime)
    return { user: publicAccount(row), cookie: cookieName + '=' + token + suffix + lifetime }
  }

  function tokenFrom(request) {
    const header = request.headers.get('cookie') ?? ''
    const token = header.split(';').map((value) => value.trim()).find((value) => value.startsWith(cookieName + '='))?.split('=')[1]
    return /^[A-Za-z0-9_-]{43}$/.test(token ?? '') ? token : null
  }

  function revoke(request) {
    const token = tokenFrom(request)
    if (token) db.prepare('DELETE FROM session WHERE digest = ?').run(digest(token))
    return cookieName + '=' + suffix + '0'
  }

  return {
    demo,
    roles,
    revoke,
    active(request) {
      const token = tokenFrom(request)
      if (!token) return null
      const row = db.prepare(`
        SELECT account.* FROM session JOIN account ON account.id=session.user_id
        WHERE session.digest=? AND session.expires_at>?
      `).get(digest(token), Math.floor(Date.now() / 1000))
      if (!row || (!demo && row.password_hash === null)) return null
      return publicAccount(row)
    },
    enterDemo(body, request) {
      if (!demo) throw new AppError(404, 'not_found', 'This endpoint is unavailable.')
      const role = choices(body.role, roles, 'demo role')
      return setSession(find.get('demo-' + role), request)
    },
    login(body, request) {
      if (Date.now() > limit.until) {
        limit.count = 0
        limit.until = Date.now() + 60000
      }
      if (limit.count >= 8) throw new AppError(429, 'rate_limited', 'Try signing in again in a minute.')
      const username = checkUsername(body.username)
      requireValue(typeof body.password === 'string' && body.password.length <= 128, 'Invalid password.')
      const row = find.get(username)
      const [salt, stored] = row?.password_hash?.split(':') ?? [fallbackSalt, fallbackDigest.toString('hex')]
      const match = timingSafeEqual(derive(body.password, salt), Buffer.from(stored, 'hex'))
      if (!row?.password_hash || !match) {
        limit.count++
        throw new AppError(401, 'invalid_login', 'The username or password is incorrect.')
      }
      limit.count = 0
      return setSession(row, request)
    },
    accounts() {
      return db.prepare('SELECT id,username,display_name,role FROM account ORDER BY id').all().map(publicAccount)
    },
    addAccount(body) {
      const username = checkUsername(body.username)
      const display = plainText(body.name, 'Display name', { min: 1, max: 60 })
      const role = choices(body.role, roles, 'role')
      requireValue(!username.startsWith('demo-'), 'The demo- prefix is reserved.')
      if (find.get(username)) throw new AppError(409, 'duplicate_account', 'The username already exists.')
      insert.run(username, display, role, hashPassword(body.password))
      return publicAccount(find.get(username))
    },
  }
}
