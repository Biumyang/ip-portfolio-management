import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { createApp } from '../backend/app/app.mjs'
import { httpServer } from '../backend/app/core/http.mjs'
import { readImport } from '../backend/app/services/exchange.mjs'
import { assetInput, dateValue } from '../backend/app/services/validation.mjs'
import { exchange } from './http-wire.mjs'

const origin = 'http://127.0.0.1:4312'
const getNow = () => new Date('2026-12-10T12:00:00Z')

function fixture(t, options = {}) {
  const app = createApp({ demo: true, file: ':memory:', getNow, ...options })
  t.after(() => app.close())
  function send(path, { method = 'GET', body, cookie, fields = {} } = {}) {
    const headers = new Headers(fields)
    if (method !== 'GET' && !headers.has('x-local-request')) headers.set('x-local-request', '1')
    if (cookie) headers.set('Cookie', cookie)
    if (body !== undefined && !Buffer.isBuffer(body)) {
      headers.set('content-type', 'application/json')
      body = JSON.stringify(body)
    } else if (body) headers.set('content-type', 'application/octet-stream')
    return app.router.dispatch(new Request(origin + path, { headers, method, body }))
  }
  async function role(role = 'editor') {
    const response = await send('/api/auth/demo', { method: 'POST', body: { role } })
    assert.equal(response.status, 200)
    return response.headers.get('set-cookie').split(';')[0]
  }
  async function write(path, cookie, body, method = 'POST', status = 201) {
    const response = await send(path, { method, cookie, body })
    assert.equal(response.status, status, path)
    return response.json()
  }
  const read = async (path, cookie) => {
    const response = await send(path, { cookie })
    assert.equal(response.status, 200, path)
    return response.json()
  }
  return { ...app, send, role, write, read }
}

const mark = (extra = {}) => ({
  kind: 'trademark', name: 'SYNTHETIC QUILL TEST', brand: 'Synthetic Demo Data', applicant: 'Synthetic Loom Studio',
  owner: 'Synthetic Loom Studio', jurisdiction: 'HK', nice_classes: '42, 9', application_number: 'SYN-QA-42',
  filing_date: '2025-06-01', registration_date: '2026-01-01', expiry_date: '2027-02-01', status: 'Registered', ...extra,
})

const domain = (extra = {}) => ({
  kind: 'domain', name: 'synthetic-quill.test', registrar: 'Synthetic Registrar Lab', owner: 'Synthetic Loom Studio',
  registration_date: '2025-01-01', expiry_date: '2027-01-10', renewal_status: 'Manual', technical_notes: 'Synthetic Demo Data',
  ...extra,
})
const previewPath = (kind, name) => '/api/import/preview?' + new URLSearchParams({ kind, name })
const assetPath = (id) => '/api/assets/' + id

test('validates Unicode domains, calendar dates, multi-jurisdiction assets and Nice classes', (t) => {
  const { store, db } = fixture(t, { seed: false })
  const id = db.prepare("SELECT id FROM account WHERE username='demo-editor'").get().id
  const first = store.create(assetInput('trademark', mark()), id)
  assert.deepEqual(first.nice_classes, [9, 42])
  assert.throws(() => store.create(assetInput('trademark', mark({ name: 'SYNTHETIC TEST DUPLICATE' })), id), { code: 'duplicate_asset' })
  assert.ok(store.create(assetInput('trademark', mark({ jurisdiction: 'EU' })), id).id)
  assert.ok(store.create(assetInput('trademark', mark({ application_number: 'SYN-QA-43' })), id).id)
  const registered = store.create(assetInput('domain', domain({ name: 'synthétic-quill.test.' })), id)
  assert.match(registered.name, /^xn--/)
  assert.throws(() => store.create(assetInput('domain', domain({ name: registered.name })), id), { code: 'duplicate_asset' })
  assert.throws(() => assetInput('domain', domain({ name: 'https://synthetic-quill.test/path' })), { code: 'invalid_input' })
  assert.throws(() => assetInput('trademark', mark({ nice_classes: '9, 46' })), { code: 'invalid_input' })
  assert.throws(() => assetInput('trademark', mark({ expiry_date: '2024-01-01' })), { code: 'invalid_input' })
  assert.throws(() => dateValue('2026-02-29', 'Due date'), { code: 'invalid_input' })
})

test('tracks manual state, CRUD, optimistic updates, archive and recoverable restore', async (t) => {
  const { role, write, read, send } = fixture(t, { seed: false })
  const editor = await role(), admin = await role('admin')
  const { asset } = await write('/api/assets', editor, mark())
  const path = assetPath(asset.id)
  const changed = await write(path + '/status', editor, { revision: 0, status: 'Opposition', note: 'Synthetic status change.' }, 'POST', 200)
  assert.equal(changed.asset.status, 'Opposition')
  const stale = await send(path, { method: 'PUT', cookie: editor, body: mark({ revision: 0, brand: 'Synthetic revision' }) })
  assert.equal(stale.status, 409)
  const updated = await write(path, editor, mark({ revision: 1, status: 'Opposition', brand: 'Synthetic revision' }), 'PUT', 200)
  assert.equal(updated.asset.brand, 'Synthetic revision')
  const history = await read(path + '/history', editor)
  assert.deepEqual(history.history.map((row) => row.action), ['update', 'status', 'create'])
  assert.equal(history.history[1].before.status, 'Registered')
  assert.equal(history.history[1].note, 'Synthetic status change.')
  assert.equal((await send(path, { method: 'DELETE', cookie: editor, body: { revision: 2 } })).status, 403)
  await write(path, admin, { revision: 2, note: 'Synthetic archive.' }, 'DELETE', 200)
  assert.equal((await send(path, { cookie: admin })).status, 404)
  const record = (await read('/api/audit?action=delete', admin)).items[0]
  assert.equal(record.after.revision, 3)
  assert.equal(record.archived_revision, 3)
  const restored = await write(path + '/restore', admin, { revision: 3 }, 'POST', 200)
  assert.equal(restored.asset.deleted_at, null)
  assert.equal(restored.asset.status, 'Opposition')
})

test('calculates dashboard groups, search filters, pagination and opposition from SQLite', async (t) => {
  const { role, read } = fixture(t)
  const cookie = await role('viewer')
  const dash = await read('/api/dashboard', cookie)
  assert.deepEqual([dash.counts.trademarks, dash.counts.domains], [14, 7])
  assert.ok(dash.counts.registered && dash.counts.filings && dash.counts.expiring)
  assert.ok(dash.locations.some(({ label }) => label === 'HK'))
  assert.ok(dash.classes.some(({ label }) => label === '42'))
  assert.ok(dash.statuses.some(({ label }) => label === 'Opposition'))
  assert.ok(dash.opposition.length && dash.disputes.length)
  const page1 = await read('/api/assets?kind=trademark&size=2&page=1', cookie)
  const page2 = await read('/api/assets?kind=trademark&size=2&page=2', cookie)
  assert.notEqual(page1.items[0].id, page2.items[0].id)
  const results = await read('/api/assets?kind=trademark&q=veylo&jur=HK&nice=42&status=Registered', cookie)
  assert.equal(results.total, 1)
  assert.equal(results.items[0].name, 'VEYLO QUORUM')
})

test('stores rules, calculates dates, filters due days and completes or reopens manual and derived reminders', async (t) => {
  const { role, write, read, send } = fixture(t, { seed: false })
  const editor = await role(), admin = await role('admin')
  const { asset } = await write('/api/assets', editor, domain())
  const manual = await write('/api/tasks', editor, {
    title: 'Synthetic contact action', kind: 'dispute', due: '2026-12-09', asset_id: asset.id,
  })
  const queue = await read('/api/deadlines?filter=overdue&month=2026-12', editor)
  assert.ok(queue.items.some((item) => item.task_id === manual.task.id))
  assert.ok(queue.items.some((item) => item.phase === 'lead' && item.due === '2026-11-11'))
  const day = await read('/api/deadlines?day=2026-12-27', editor)
  const urgent = day.items.find((item) => item.phase === 'urgent')
  assert.equal(urgent.asset_id, asset.id)
  await write('/api/reminders/done', editor, { id: urgent.id, done: true }, 'POST', 200)
  assert.equal((await read('/api/deadlines?filter=done', editor)).items[0].state, 'done')
  await write('/api/reminders/done', editor, { id: urgent.id, done: false }, 'POST', 200)
  const updated = await write('/api/tasks/' + manual.task.id, editor, {
    title: 'Synthetic revised contact action', kind: 'reminder', due: '2026-12-12', asset_id: asset.id, revision: 0,
  }, 'PUT', 200)
  await write('/api/tasks/' + manual.task.id + '/done', editor, { revision: updated.task.revision, done: true }, 'POST', 200)
  const rules = { ...(await read('/api/rules', admin)).rules, domain_lead: 75, zone: 'Asia/Hong_Kong' }
  assert.equal((await send('/api/rules', { method: 'PUT', cookie: editor, body: rules })).status, 403)
  assert.equal((await send('/api/rules', { method: 'PUT', cookie: admin, body: { ...rules, domain_urgent: 76 } })).status, 400)
  await write('/api/rules', admin, rules, 'PUT', 200)
  const moved = await read('/api/deadlines?day=2026-10-27', editor)
  assert.equal(moved.items[0].phase, 'lead')
  assert.equal((await read('/api/audit?action=configure', admin)).total, 1)
})

test('CSV preview handles validation, duplicate records, BOM, and committed row selection', async (t) => {
  const { role, write, read, send } = fixture(t)
  const cookie = await role(), other = await role('admin')
  const csv = Buffer.from('\uFEFFTrademark Name,Owner,Jurisdiction,Nice Classification,Status,data_origin\r\n' +
    '"SYNTHETIC ""HUSH"" MARK","Avelune, Trial Studio",HK,"9, 42",Draft,Synthetic Demo Data\r\n' +
    '"SYNTHETIC ""HUSH"" MARK","Avelune, Trial Studio",HK,"42;9",Draft,Synthetic Demo Data\r\n' +
    'Synthetic Invalid,,HK,46,Draft,Synthetic Demo Data\r\n' +
    'VEYLO QUORUM,Ovelune Signal Studio,HK,"9, 42",Registered,Synthetic Demo Data\r\n')
  const preview = await write(previewPath('trademark', 'synthetic-trademarks.csv'), cookie, csv, 'POST', 200)
  assert.deepEqual(preview.rows.map(({ state }) => state), ['ready', 'duplicate', 'invalid', 'duplicate'])
  assert.equal((await read('/api/assets?kind=trademark&q=HUSH', cookie)).total, 0)
  assert.equal((await send('/api/import/commit', { method: 'POST', cookie: other, body: { token: preview.token } })).status, 404)
  const committed = await write('/api/import/commit', cookie, { token: preview.token })
  assert.equal(committed.count, 1)
  assert.equal(committed.items[0].owner, 'Avelune, Trial Studio')
  assert.equal((await send('/api/import/commit', { method: 'POST', cookie, body: { token: preview.token } })).status, 404)
  assert.equal((await read('/api/audit?action=import', other)).items[0].after.count, 1)
})

test('a stale import rolls back all rows accepted in the preview', async (t) => {
  const { role, write, read, send } = fixture(t, { seed: false })
  const cookie = await role()
  const file = Buffer.from('name,owner,registrar\nsynthetic-one.test,Synthetic Demo Data,Synthetic Registrar\n' +
    'synthetic-two.test,Synthetic Demo Data,Synthetic Registrar\n')
  const plan = await write(previewPath('domain', 'synthetic-file.csv'), cookie, file, 'POST', 200)
  assert.equal(plan.ready, 2)
  await write('/api/assets', cookie, domain({ name: 'synthetic-two.test' }))
  assert.equal((await send('/api/import/commit', { method: 'POST', cookie, body: { token: plan.token } })).status, 409)
  const result = await read('/api/assets?kind=domain', cookie)
  assert.deepEqual(result.items.map(({ name }) => name), ['synthetic-two.test'])
})

function adjustWorkbook(bytes, mode) {
  const source = `
import io,sys,zipfile
incoming=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
data=io.BytesIO()
with zipfile.ZipFile(data,"w",zipfile.ZIP_DEFLATED) as out:
  for name in incoming.namelist():
    content=incoming.read(name)
    if sys.argv[1]=="entity" and name.endswith("sheet1.xml"): content=b'<!DOCTYPE worksheet [<!ENTITY invalid "blocked">]>'+content.split(b"?>",1)[1]
    if sys.argv[1]=="formula" and name.endswith("sheet1.xml"): content=content.replace(b"<row r=\\"2\\">", b"<row r=\\"2\\"><c r=\\"M2\\"><f>1+1</f><v>2</v></c>")
    if sys.argv[1]=="date1904" and name=="xl/workbook.xml": content=content.replace(b"<sheets>", b"<workbookPr date1904=\\"1\\"/><sheets>")
    if sys.argv[1]=="date1904" and name.endswith("sheet1.xml"): content=content.replace(b'<c r="D2" t="inlineStr"><is><t xml:space="preserve">2025-01-01</t></is></c>', b'<c r="D2"><v>44000</v></c>')
    out.writestr(name,content)
  if sys.argv[1]=="traversal": out.writestr("../escape.xml","invalid")
  if sys.argv[1]=="macros": out.writestr("xl/vbaProject.bin","invalid")
  if sys.argv[1]=="links": out.writestr("xl/externalLinks/externalLink1.xml","invalid")
sys.stdout.buffer.write(data.getvalue())
`
  const result = spawnSync('python3', ['-I', '-c', source, mode], { input: bytes })
  assert.equal(result.status, 0)
  return result.stdout
}

test('real OOXML export round-trips text and dates, while CSV protects spreadsheet-leading values', async (t) => {
  const { role, write, send } = fixture(t, { seed: false })
  const cookie = await role()
  await write('/api/assets', cookie, domain({ technical_notes: '@Synthetic text\nLine 2' }))
  const csvReply = await send('/api/export?kind=domain&format=csv', { cookie })
  assert.match(await csvReply.text(), /'@Synthetic text\nLine 2/)
  const xlsxReply = await send('/api/export?kind=domain&format=xlsx', { cookie })
  assert.equal(xlsxReply.status, 200)
  assert.match(xlsxReply.headers.get('content-disposition'), /domain-portfolio\.xlsx/)
  const workbook = Buffer.from(await xlsxReply.arrayBuffer())
  const imported = await readImport(workbook, 'synthetic-export.xlsx', 'domain')
  assert.equal(imported[0].item.technical_notes, '@Synthetic text\nLine 2')
  assert.equal(imported[0].item.registration_date, '2025-01-01')
  const converted = await readImport(adjustWorkbook(workbook, 'date1904'), 'synthetic-dates.xlsx', 'domain')
  assert.equal(converted[0].item.registration_date, new Date(Date.UTC(1904, 0, 1 + 44000)).toISOString().slice(0, 10))
  const response = await write(previewPath('domain', 'synthetic-export.xlsx'), cookie, workbook, 'POST', 200)
  assert.equal(response.rows[0].state, 'duplicate')
})

test('blocks unsupported, oversized, unsafe filename and active OOXML uploads', async (t) => {
  const { role, send } = fixture(t)
  const cookie = await role()
  const exported = await send('/api/export?kind=trademark&format=xlsx', { cookie })
  const workbook = Buffer.from(await exported.arrayBuffer())
  for (const mode of ['entity', 'formula', 'traversal', 'macros', 'links']) {
    const reply = await send(previewPath('trademark', 'synthetic-unsafe.xlsx'), { cookie, method: 'POST', body: adjustWorkbook(workbook, mode) })
    assert.equal(reply.status, 422, mode)
  }
  for (const [name, body, status] of [
    ['synthetic.xls', workbook, 415], ['../escape.xlsx', workbook, 400], ['synthetic.txt', workbook, 415],
    ['synthetic.csv', Buffer.alloc(8 * 1024 * 1024 + 1), 413], ['synthetic.xlsx', Buffer.from('wrong'), 422],
    ['synthetic.csv', Buffer.from('name,owner,registrar\n"not,closed'), 422],
  ]) assert.equal((await send(previewPath('domain', name), { cookie, method: 'POST', body })).status, status)
})

test('enforces private roles and rejects cross-origin, missing CSRF headers and inaccessible paths', async (t) => {
  const { router, role, send } = fixture(t)
  assert.equal((await send('/api/assets')).status, 401)
  assert.equal((await send('/.env')).status, 404)
  const viewer = await role('viewer')
  assert.equal((await send('/api/assets', { cookie: viewer })).status, 200)
  assert.equal((await send('/api/assets', { cookie: viewer, method: 'POST', body: mark() })).status, 403)
  assert.equal((await send('/api/audit', { cookie: viewer })).status, 403)
  assert.equal((await send('/api/import/preview', { method: 'POST', cookie: viewer })).status, 403)
  assert.equal((await send('/api/accounts', { cookie: viewer })).status, 403)
  const admin = await role('admin')
  assert.equal((await send('/api/auth/logout', { cookie: admin, method: 'POST', fields: { Origin: 'http://synthetic.invalid' } })).status, 403)
  assert.equal((await send('/api/auth/logout', { cookie: admin, method: 'POST', fields: { 'x-local-request': '0' } })).status, 403)
  assert.equal((await router.dispatch(new Request('http://synthetic.invalid/api/meta'))).status, 403)
  assert.equal((await send('/api/auth/logout', { cookie: admin, method: 'POST' })).status, 200)
  assert.equal((await send('/api/audit', { cookie: admin })).status, 401)
  const password = randomUUID()
  const privateApp = fixture(t, { demo: false, bootstrapPassword: password })
  assert.equal((await privateApp.send('/api/auth/demo', { method: 'POST', body: { role: 'admin' } })).status, 404)
  const login = await privateApp.send('/api/auth/login', { method: 'POST', body: { username: 'admin', password } })
  assert.equal(login.status, 200)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  assert.equal((await privateApp.read('/api/assets', cookie)).total, 0)
})

test('persists data, rejects switching a private database to demo, and sets local DB permissions', (t) => {
  const file = 'test-' + randomUUID() + '.sqlite'
  const first = createApp({ file, demo: false, bootstrapPassword: randomUUID() })
  const path = join(first.config.root, 'data', file)
  t.after(() => { for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true }) })
  const actor = first.db.prepare("SELECT id FROM account WHERE role='admin'").get().id
  const item = first.store.create(assetInput('domain', domain()), actor)
  first.close()
  assert.throws(() => createApp({ file, demo: true }), /other workspace mode/)
  const second = createApp({ file, demo: false })
  try {
    assert.equal(statSync(path).mode & 0o777, 0o600)
    assert.equal(second.store.asset(item.id).name, 'synthetic-quill.test')
  } finally { second.close() }
})

test('Node HTTP parsing and same-origin response controls work over the duplex adapter', async (t) => {
  const { router } = fixture(t)
  const server = httpServer(router)
  const response = await exchange(server, 'GET /api/meta HTTP/1.1\r\nHost: 127.0.0.1:4312\r\nConnection: close\r\n\r\n')
  assert.match(response, /^HTTP\/1\.1 200/)
  assert.match(response, /"demo":true/)
  assert.match(response, /content-security-policy:/i)
  const blocked = await exchange(server, 'GET /api/meta HTTP/1.1\r\nHost: synthetic.invalid\r\nConnection: close\r\n\r\n')
  assert.match(blocked, /^HTTP\/1\.1 403/)
})
