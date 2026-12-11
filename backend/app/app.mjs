import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { createAuth } from './core/auth.mjs'
import { migrate, openDatabase, pinDataMode } from './core/db.mjs'
import { choices, fileName, pagination, plainText, positiveId, requireValue } from './core/errors.mjs'
import { configFrom, createRouter, download, fileBody, json, jsonBody } from './core/http.mjs'
import { createStore, schema } from './store.mjs'
import { assetInput, dateValue, kinds, ruleInput, statuses } from './services/validation.mjs'
import { createImports, exportData } from './services/exchange.mjs'
import { localDate } from './services/calendar.mjs'
import { demoRecords } from './demo.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const writers = ['editor', 'admin']
const roles = { editor: 'Demo editor', viewer: 'Demo viewer', admin: 'Demo administrator' }
const auditActions = ['create', 'update', 'status', 'delete', 'restored', 'import', 'complete', 'reopen', 'configure', 'seed']

const assetKind = (value) => choices(value, kinds, 'asset type')
const auditNote = (value) => plainText(value ?? '', 'Activity note', { max: 1000 })
const getId = ({ id }) => positiveId(id)

export function createApp(options = {}) {
  const config = configFrom(root, { port: 4312, demoFile: 'portfolio-demo.sqlite', privateFile: 'portfolio-private.sqlite' }, options)
  const db = openDatabase(root, config.file)
  try {
    migrate(db, schema)
    pinDataMode(db, config.demo)
    const auth = createAuth(db, { ...config, demoRoles: roles, cookieName: 'portfolio_session' })
    const store = createStore(db, options.getNow)
    if (config.demo && options.seed !== false) {
      const actor = db.prepare("SELECT id FROM account WHERE username='demo-admin'").get().id
      const date = localDate(store.findRules().zone, options.getNow?.())
      store.seed({ ...demoRecords(date), actor })
    }
    const imports = createImports(store)
    const router = createRouter({ port: config.port, auth, webRoot: join(root, 'frontend') })
    const { route } = router

    route('GET', '/api/dashboard', [], () => json(store.dashboard()))
    route('GET', '/api/assets', [], ({ url }) => {
      const kind = assetKind(url.searchParams.get('kind') ?? 'trademark')
      const status = url.searchParams.get('status') ?? ''
      const jur = plainText(url.searchParams.get('jur') ?? '', 'Jurisdiction', { max: 12 }).toUpperCase()
      const nice = url.searchParams.has('nice') ? positiveId(url.searchParams.get('nice')) : null
      if (status) choices(status, statuses, 'status')
      requireValue(!nice || nice <= 45, 'Invalid Nice class.')
      return json(store.list({ ...pagination(url), kind, status, jur, nice,
        query: plainText(url.searchParams.get('q') ?? '', 'Search', { max: 160 }) }))
    })
    route('GET', '/api/assets/:id', [], ({ params }) => json({ asset: store.asset(getId(params)) }))
    route('GET', '/api/assets/:id/history', [], ({ params }) => json({ history: store.assetHistory(getId(params)) }))
    route('POST', '/api/assets', writers, async ({ request, user }) => {
      const body = await jsonBody(request)
      return json({ asset: store.create(assetInput(body.kind, body), user.id) }, 201)
    })
    route('PUT', '/api/assets/:id', writers, async ({ request, params, user }) => {
      const id = getId(params)
      const body = await jsonBody(request)
      return json({ asset: store.update(id, assetInput(store.asset(id).kind, body), body.revision, user.id, auditNote(body.audit_note)) })
    })
    route('POST', '/api/assets/:id/status', writers, async ({ request, params, user }) => {
      const body = await jsonBody(request)
      const status = choices(body.status, statuses, 'status')
      return json({ asset: store.status(getId(params), status, body.revision, user.id, auditNote(body.note)) })
    })
    route('DELETE', '/api/assets/:id', ['admin'], async ({ request, params, user }) => {
      const body = await jsonBody(request)
      return json(store.archive(getId(params), body.revision, user.id, auditNote(body.note)))
    })
    route('POST', '/api/assets/:id/restore', ['admin'], async ({ request, params, user }) => {
      const body = await jsonBody(request)
      return json({ asset: store.restore(getId(params), body.revision, user.id) })
    })
    route('GET', '/api/deadlines', [], ({ url }) => {
      const month = url.searchParams.get('month') ?? ''
      requireValue(!month || /^(?:19|20|21|22)\d{2}-(?:0[1-9]|1[0-2])$/.test(month), 'Choose a calendar month.')
      const filter = choices(url.searchParams.get('filter') ?? 'actionable',
        ['all', 'actionable', 'overdue', 'today', 'upcoming', 'done'], 'deadline filter')
      const day = dateValue(url.searchParams.get('day'), 'Calendar day')
      return json(store.dueList({ ...pagination(url), month, filter, day }))
    })
    route('POST', '/api/tasks', writers, async ({ user, request }) => json({
      task: store.addTask(await jsonBody(request), user.id),
    }, 201))
    route('PUT', '/api/tasks/:id', writers, async ({ user, request, params }) =>
      json({ task: store.updateTask(getId(params), await jsonBody(request), user.id) }))
    route('POST', '/api/tasks/:id/done', writers, async ({ user, request, params }) => {
      const body = await jsonBody(request)
      requireValue(typeof body.done === 'boolean', 'Specify whether the task is completed.')
      return json({ task: store.completeTask(getId(params), body.done, body.revision, user.id) })
    })
    route('POST', '/api/reminders/done', writers, async ({ user, request }) => {
      const body = await jsonBody(request)
      requireValue(typeof body.done === 'boolean', 'Specify whether the reminder is completed.')
      const id = plainText(body.id ?? '', 'Deadline identifier', { min: 1, max: 64 })
      return json({ reminder: store.completeDerived(id, body.done, user.id) })
    })
    route('GET', '/api/rules', [], () => json({ rules: store.findRules() }))
    route('PUT', '/api/rules', ['admin'], async ({ request, user }) => {
      const body = await jsonBody(request)
      return json({ rules: store.saveRules(ruleInput(body), body.revision, user.id) })
    })
    route('GET', '/api/audit', ['admin'], ({ url }) => {
      const action = url.searchParams.get('action') ?? ''
      if (action) choices(action, auditActions, 'audit action')
      return json(store.auditList({ ...pagination(url), action }))
    })
    route('POST', '/api/import/preview', writers, async ({ request, url, user }) => {
      const kind = assetKind(url.searchParams.get('kind'))
      const name = fileName(url.searchParams.get('name'))
      return json(await imports.preview(await fileBody(request), name, kind, user))
    })
    route('POST', '/api/import/commit', writers, async ({ request, user }) => {
      const { token } = await jsonBody(request)
      requireValue(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(token ?? ''), 'Invalid preview identifier.')
      return json(imports.commit(token, user), 201)
    })
    route('GET', '/api/export', [], async ({ url }) => {
      const kind = assetKind(url.searchParams.get('kind'))
      const format = choices(url.searchParams.get('format'), ['csv', 'xlsx'], 'file format')
      const assets = url.searchParams.get('template') === '1' ? [] : store.activeAssets().filter((item) => item.kind === kind)
      const data = await exportData(kind, format, assets)
      return download(data, kind + (url.searchParams.get('template') === '1' ? '-template.' : '-portfolio.') + format,
        format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    })
    return { config, db, store, router, close: () => db.close() }
  } catch (error) {
    db.close()
    throw error
  }
}
