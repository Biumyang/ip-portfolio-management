import { authSchema } from './core/auth.mjs'
import { transaction } from './core/db.mjs'
import { AppError, escapeLike, positiveId, requireValue } from './core/errors.mjs'
import { deadlineState, deriveDeadlines, localDate, plusDays } from './services/calendar.mjs'
import { key, revision, taskInput } from './services/validation.mjs'

const now = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"
export const schema = authSchema + `
CREATE TABLE asset (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('trademark','domain')),
  name TEXT NOT NULL, name_key TEXT NOT NULL,
  owner TEXT NOT NULL, owner_key TEXT NOT NULL,
  brand TEXT NOT NULL, applicant TEXT NOT NULL, jurisdiction TEXT NOT NULL,
  nice_classes TEXT NOT NULL,
  application_number TEXT NOT NULL, registration_number TEXT NOT NULL,
  filing_date TEXT NOT NULL, registration_date TEXT NOT NULL, expiry_date TEXT NOT NULL,
  registrar TEXT NOT NULL, renewal_status TEXT NOT NULL, technical_notes TEXT NOT NULL, status TEXT NOT NULL,
  synthetic INTEGER NOT NULL CHECK(synthetic IN (0,1)), revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (` + now + `), updated_at TEXT NOT NULL DEFAULT (` + now + `),
  deleted_at TEXT
);
CREATE UNIQUE INDEX active_domain ON asset(name_key) WHERE kind='domain' AND deleted_at IS NULL;
CREATE UNIQUE INDEX active_application ON asset(jurisdiction,application_number) WHERE kind='trademark' AND application_number<>'' AND deleted_at IS NULL;
CREATE UNIQUE INDEX active_registration ON asset(jurisdiction,registration_number) WHERE kind='trademark' AND registration_number<>'' AND deleted_at IS NULL;
CREATE INDEX asset_kind ON asset(kind,status,expiry_date) WHERE deleted_at IS NULL;
CREATE TABLE task (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL, kind TEXT NOT NULL, due TEXT NOT NULL, note TEXT NOT NULL,
  asset_id INTEGER REFERENCES asset(id),
  synthetic INTEGER NOT NULL CHECK(synthetic IN (0,1)), done INTEGER NOT NULL DEFAULT 0 CHECK(done IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (` + now + `), updated_at TEXT NOT NULL DEFAULT (` + now + `)
);
CREATE TABLE reminder_done (
  id TEXT PRIMARY KEY,
  asset_id INTEGER NOT NULL REFERENCES asset(id),
  done INTEGER NOT NULL CHECK(done IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT (` + now + `)
);
CREATE TABLE rule (
  id INTEGER PRIMARY KEY CHECK(id=1),
  mark_lead INTEGER NOT NULL, mark_urgent INTEGER NOT NULL, domain_lead INTEGER NOT NULL, domain_urgent INTEGER NOT NULL,
  zone TEXT NOT NULL, basis TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0
);
INSERT INTO rule(id,mark_lead,mark_urgent,domain_lead,domain_urgent,zone,basis) VALUES
  (1,120,45,60,14,'UTC','Internal planning offsets. Verify registry and registrar dates.');
CREATE TABLE audit (
  id INTEGER PRIMARY KEY,
  actor_id INTEGER NOT NULL REFERENCES account(id),
  entity TEXT NOT NULL, entity_id INTEGER,
  action TEXT NOT NULL,
  title TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (` + now + `)
);
CREATE INDEX audit_entity ON audit(entity,entity_id,id);
`

const columns = [
  'kind', 'name', 'name_key', 'owner', 'owner_key', 'brand', 'applicant', 'jurisdiction', 'nice_classes',
  'application_number', 'registration_number', 'filing_date', 'registration_date', 'expiry_date',
  'registrar', 'renewal_status', 'technical_notes', 'status',
]
const statusesInProcess = ['Filed', 'Examination', 'Published', 'Opposition']
const active = 'deleted_at IS NULL'

function toAsset(row) {
  if (!row) return null
  const { name_key, owner_key, nice_classes, ...publicFields } = row
  return { ...publicFields, nice_classes: JSON.parse(nice_classes) }
}

function toAudit(row) {
  const { before_json, after_json, ...fields } = row
  return { ...fields, before: before_json ? JSON.parse(before_json) : null, after: after_json ? JSON.parse(after_json) : null }
}

function exists(row, label) {
  if (!row) throw new AppError(404, 'not_found', label + ' was not found.')
  return row
}

function stale(record, expected) {
  if (record.revision !== revision(expected)) {
    throw new AppError(409, 'stale_record', 'The record changed since you opened it. Refresh and try again.')
  }
}

function encoded(item) {
  const fields = { ...item, name_key: key(item.name), owner_key: key(item.owner), nice_classes: JSON.stringify(item.nice_classes) }
  return columns.map((column) => fields[column])
}

export function assetsConflict(a, b) {
  if (a.kind !== b.kind) return false
  if (a.kind === 'domain') return a.name === b.name
  if (a.jurisdiction !== b.jurisdiction) return false
  if ((a.application_number && a.application_number === b.application_number) ||
      (a.registration_number && a.registration_number === b.registration_number)) return true
  return (!a.application_number && !a.registration_number || !b.application_number && !b.registration_number) &&
    key(a.name) === key(b.name) && key(a.owner) === key(b.owner) &&
    JSON.stringify(a.nice_classes) === JSON.stringify(b.nice_classes)
}

export function createStore(db, getNow = () => new Date()) {
  const byId = db.prepare('SELECT * FROM asset WHERE ' + active + ' AND id=?')
  const currentRules = db.prepare('SELECT * FROM rule WHERE id=1')
  const allAssets = db.prepare('SELECT * FROM asset WHERE ' + active + ' ORDER BY name COLLATE NOCASE,id')
  const insertAsset = db.prepare('INSERT INTO asset (' + columns.join(',') + ',synthetic) VALUES (' + columns.map(() => '?').join(',') + ',?)')
  const editAsset = db.prepare('UPDATE asset SET ' + columns.map((column) => column + '=?').join(',') +
    ',updated_at=' + now + ',revision=revision+1 WHERE id=?')
  const addEvent = db.prepare(`
    INSERT INTO audit(actor_id,entity,entity_id,action,title,before_json,after_json,note) VALUES (?,?,?,?,?,?,?,?)
  `)
  const getAudit = 'SELECT au.*,ac.display_name AS actor,' +
    " (SELECT revision FROM asset WHERE id=au.entity_id AND deleted_at IS NOT NULL AND au.entity='asset') AS archived_revision" +
    ' FROM audit au JOIN account ac ON ac.id=au.actor_id '
  const getTask = db.prepare(`
    SELECT t.*,a.name AS asset_name FROM task t LEFT JOIN asset a ON a.id=t.asset_id
    WHERE a.deleted_at IS NULL AND t.id=?
  `)

  function asset(id) { return exists(toAsset(byId.get(id)), 'Asset') }
  function findRules() { return currentRules.get() }
  function activeAssets() { return allAssets.all().map(toAsset) }

  function audit(actor, entity, id, action, title, before, after, note = '') {
    addEvent.run(actor, entity, id, action, title, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, note)
  }

  function duplicate(item, ignore = 0) {
    const fields = db.prepare('SELECT * FROM asset WHERE ' + active + ' AND kind=? AND id<>? AND ' +
      (item.kind === 'domain' ? 'name_key=?' : 'jurisdiction=?')).all(item.kind, ignore,
    item.kind === 'domain' ? key(item.name) : item.jurisdiction)
    return fields.map(toAsset).find((row) => assetsConflict(item, row))
  }

  function insert(item, actor, synthetic = false) {
    if (duplicate(item)) throw new AppError(409, 'duplicate_asset', 'A matching active asset already exists.')
    const id = insertAsset.run(...encoded(item), Number(synthetic)).lastInsertRowid
    const record = asset(id)
    audit(actor, 'asset', id, 'create', record.name, null, record)
    return record
  }

  function task(id) { return exists(getTask.get(id), 'Deadline task') }

  function addTask(body, actor, synthetic = false) {
    const item = taskInput(body)
    const assetId = body.asset_id ? positiveId(body.asset_id) : null
    if (assetId) asset(assetId)
    const id = db.prepare('INSERT INTO task(title,kind,due,note,asset_id,synthetic) VALUES (?,?,?,?,?,?)')
      .run(item.title, item.kind, item.due, item.note, assetId, Number(synthetic)).lastInsertRowid
    const newTask = task(id)
    audit(actor, 'task', id, 'create', newTask.title, null, newTask)
    return newTask
  }

  function deadlines() {
    const settings = findRules()
    const today = localDate(settings.zone, getNow())
    const flags = new Map(db.prepare('SELECT id,done FROM reminder_done').all().map((item) => [item.id, Boolean(item.done)]))
    const auto = deriveDeadlines(activeAssets(), settings).map((item) => ({ ...item,
      done: flags.get(item.id) ?? false, state: deadlineState(item.due, today, flags.get(item.id)) }))
    const manual = db.prepare(`
      SELECT t.*,a.name AS asset_name,a.kind AS asset_kind FROM task t LEFT JOIN asset a ON a.id=t.asset_id
      WHERE a.deleted_at IS NULL
    `).all().map((item) => ({ ...item, task_id: item.id, id: 'task:' + item.id, state: deadlineState(item.due, today, item.done) }))
    return { today, items: [...auto, ...manual].sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id)) }
  }

  return {
    asset,
    duplicate,
    findRules,
    activeAssets,
    list({ kind, status, jur, nice, query, size, offset }) {
      const where = [active, 'kind=?']
      const values = [kind]
      if (status) { where.push('status=?'); values.push(status) }
      if (jur) { where.push('jurisdiction=?'); values.push(jur) }
      if (nice) { where.push('EXISTS(SELECT 1 FROM json_each(nice_classes) WHERE value=?)'); values.push(nice) }
      if (query) {
        where.push("(name LIKE ? ESCAPE '\\' OR owner LIKE ? ESCAPE '\\' OR brand LIKE ? ESCAPE '\\' OR " +
          "application_number LIKE ? ESCAPE '\\' OR registration_number LIKE ? ESCAPE '\\' OR registrar LIKE ? ESCAPE '\\')")
        values.push(...Array(6).fill('%' + escapeLike(query) + '%'))
      }
      const clause = ' WHERE ' + where.join(' AND ')
      const total = db.prepare('SELECT COUNT(*) AS total FROM asset' + clause).get(...values).total
      const items = db.prepare('SELECT * FROM asset' + clause +
        ' ORDER BY updated_at DESC,id DESC LIMIT ? OFFSET ?').all(...values, size, offset).map(toAsset)
      return { total, items }
    },
    create(item, actor) { return transaction(db, () => insert(item, actor)) },
    update(id, item, expected, actor, note) {
      return transaction(db, () => {
        const before = asset(id)
        stale(before, expected)
        if (duplicate(item, id)) throw new AppError(409, 'duplicate_asset', 'A matching active asset already exists.')
        editAsset.run(...encoded(item), id)
        const after = asset(id)
        const statusChanged = before.status !== after.status
        if (columns.some((name) => !['status', 'name_key', 'owner_key'].includes(name) &&
            JSON.stringify(before[name]) !== JSON.stringify(after[name]))) {
          audit(actor, 'asset', id, 'update', after.name, before, after, note)
        }
        if (statusChanged) audit(actor, 'asset', id, 'status', after.name, before, after, note)
        return after
      })
    },
    status(id, status, expected, actor, note) {
      return transaction(db, () => {
        const before = asset(id)
        stale(before, expected)
        if (before.status === status) return before
        db.prepare('UPDATE asset SET status=?,revision=revision+1,updated_at=' + now + ' WHERE id=?').run(status, id)
        const after = asset(id)
        audit(actor, 'asset', id, 'status', after.name, before, after, note)
        return after
      })
    },
    archive(id, expected, actor, note) {
      return transaction(db, () => {
        const before = asset(id)
        stale(before, expected)
        db.prepare('UPDATE asset SET deleted_at=' + now + ',updated_at=' + now + ',revision=revision+1 WHERE id=?').run(id)
        const after = toAsset(db.prepare('SELECT * FROM asset WHERE id=?').get(id))
        audit(actor, 'asset', id, 'delete', before.name, before, after, note)
        return { id }
      })
    },
    restore(id, expected, actor) {
      return transaction(db, () => {
        const before = exists(toAsset(db.prepare('SELECT * FROM asset WHERE id=? AND deleted_at IS NOT NULL').get(id)), 'Archived asset')
        stale(before, expected)
        if (duplicate(before, id)) throw new AppError(409, 'duplicate_asset', 'A matching active asset already exists.')
        db.prepare('UPDATE asset SET deleted_at=NULL,updated_at=' + now + ',revision=revision+1 WHERE id=?').run(id)
        const after = asset(id)
        audit(actor, 'asset', id, 'restored', after.name, before, after)
        return after
      })
    },
    assetHistory(id) {
      asset(id)
      return db.prepare(getAudit + "WHERE au.entity='asset' AND au.entity_id=? ORDER BY au.id DESC LIMIT 150").all(id).map(toAudit)
    },
    auditList({ action, size, offset }) {
      const args = action ? [action] : []
      const condition = action ? 'WHERE au.action=? ' : ''
      const total = db.prepare('SELECT COUNT(*) AS total FROM audit au ' + condition).get(...args).total
      const items = db.prepare(getAudit + condition + 'ORDER BY au.id DESC LIMIT ? OFFSET ?').all(...args, size, offset).map(toAudit)
      return { total, items }
    },
    addTask(body, actor) { return transaction(db, () => addTask(body, actor)) },
    updateTask(id, body, actor) {
      return transaction(db, () => {
        const before = task(id)
        stale(before, body.revision)
        const item = taskInput(body)
        const assetId = body.asset_id ? positiveId(body.asset_id) : null
        if (assetId) asset(assetId)
        db.prepare('UPDATE task SET title=?,kind=?,due=?,note=?,asset_id=?,revision=revision+1,updated_at=' + now + ' WHERE id=?')
          .run(item.title, item.kind, item.due, item.note, assetId, id)
        const after = task(id)
        audit(actor, 'task', id, 'update', item.title, before, after)
        return after
      })
    },
    completeTask(id, done, expected, actor) {
      return transaction(db, () => {
        const before = task(id)
        stale(before, expected)
        if (Boolean(before.done) === done) return before
        db.prepare('UPDATE task SET done=?,revision=revision+1,updated_at=' + now + ' WHERE id=?').run(Number(done), id)
        const after = task(id)
        audit(actor, 'task', id, done ? 'complete' : 'reopen', after.title, before, after)
        return after
      })
    },
    completeDerived(id, done, actor) {
      const match = /^asset:([1-9][0-9]{0,14}):\d{4}-\d{2}-\d{2}:(?:lead|urgent|expiry)$/.exec(id)
      requireValue(match, 'Invalid deadline identifier.')
      return transaction(db, () => {
        const item = exists(deriveDeadlines([asset(Number(match[1]))], findRules()).find((entry) => entry.id === id), 'Deadline')
        const previous = Boolean(db.prepare('SELECT done FROM reminder_done WHERE id=?').get(id)?.done)
        if (previous === done) return { ...item, done }
        db.prepare('INSERT INTO reminder_done(id,asset_id,done) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET done=excluded.done,updated_at=' + now)
          .run(id, item.asset_id, Number(done))
        audit(actor, 'reminder', item.asset_id, done ? 'complete' : 'reopen', item.title,
          { ...item, done: previous }, { ...item, done })
        return { ...item, done }
      })
    },
    dueList({ month, day, filter, size, offset }) {
      const data = deadlines()
      const selectedMonth = month || data.today.slice(0, 7)
      const calendar = data.items.filter((item) => item.due.startsWith(selectedMonth + '-'))
      const cutoff = plusDays(data.today, 180)
      const filtered = data.items.filter((item) => {
        if (day) return item.due === day
        if (filter === 'actionable') return item.state !== 'done' && item.due <= cutoff
        if (filter === 'all') return true
        return item.state === filter
      })
      return { today: data.today, month: selectedMonth, calendar, total: filtered.length, items: filtered.slice(offset, offset + size) }
    },
    saveRules(item, expected, actor) {
      return transaction(db, () => {
        const before = findRules()
        stale(before, expected)
        db.prepare('UPDATE rule SET mark_lead=?,mark_urgent=?,domain_lead=?,domain_urgent=?,zone=?,basis=?,revision=revision+1 WHERE id=1')
          .run(item.mark_lead, item.mark_urgent, item.domain_lead, item.domain_urgent, item.zone, item.basis)
        const after = findRules()
        audit(actor, 'rule', 1, 'configure', 'Planning rules', before, after)
        return after
      })
    },
    importRows(kind, items, actor) {
      return transaction(db, () => {
        const records = items.map((item) => insert(item, actor))
        audit(actor, 'import', null, 'import', kind, null, { count: records.length, ids: records.map(({ id }) => id) })
        return records
      })
    },
    seed({ assets, tasks, actor }) {
      return transaction(db, () => {
        if (db.prepare("SELECT 1 FROM audit WHERE action='seed'").get()) return
        const created = assets.map((item) => insert(item, actor, true))
        for (const item of tasks) {
          const linked = created.find((asset) => asset.name === item.asset)
          addTask({ ...item, asset_id: linked?.id }, actor, true)
        }
        audit(actor, 'demo', null, 'seed', 'Synthetic Demo Data', null, { count: assets.length })
      })
    },
    dashboard() {
      const records = activeAssets()
      const marks = records.filter(({ kind }) => kind === 'trademark')
      const domainCount = records.length - marks.length
      const { today, items } = deadlines()
      const horizon = plusDays(today, 120)
      const expiring = records.filter((item) => item.expiry_date >= today && item.expiry_date <= horizon && item.status !== 'Rejected')
        .sort((a, b) => a.expiry_date.localeCompare(b.expiry_date))
      const group = (entries) => Object.entries(entries.reduce((out, item) => {
        out[item] = (out[item] ?? 0) + 1
        return out
      }, Object.create(null))).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      const disputes = items.filter((item) => item.kind === 'dispute' && item.state !== 'done')
      return {
        today, counts: { trademarks: marks.length, registered: marks.filter(({ status }) => ['Registered', 'Renewed'].includes(status)).length,
          filings: marks.filter(({ status }) => statusesInProcess.includes(status)).length, domains: domainCount, expiring: expiring.length,
          overdue: items.filter(({ state }) => state === 'overdue').length },
        locations: group(marks.map(({ jurisdiction }) => jurisdiction)),
        classes: group(marks.flatMap(({ nice_classes }) => nice_classes)),
        statuses: group(records.map(({ status }) => status)),
        expiring: expiring.slice(0, 8), opposition: marks.filter(({ status }) => status === 'Opposition').slice(0, 8),
        disputes: disputes.slice(0, 8),
      }
    },
  }
}
