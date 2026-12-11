import { api, button, date, dialog, empty, formData, h, notifyError, pages, panel, params, pill, selectControl, textControl, toast } from './ui.js'
import { locales, translator } from './i18n.js'

const app = document.querySelector('#app')
const modal = document.querySelector('#dialog')
let locale = locales.includes(localStorage.getItem('portfolio-language')) ? localStorage.getItem('portfolio-language') : 'en'
let t = translator(locale)
let session, meta, currentAsset, auditData, deadlineData, preview
let listFilters = { page: 1, size: 8, q: '', status: '', jur: '', nice: '' }
let deadlineFilters = { page: 1, size: 8, month: '', day: '', filter: 'actionable' }
let auditFilters = { page: 1, size: 10, action: '' }
let exchangeKind = 'trademark'
let seq = 0

const statuses = ['Draft', 'Filed', 'Examination', 'Published', 'Registered', 'Opposition', 'Rejected', 'Expired', 'Renewed']
const renewals = ['Unconfirmed', 'Manual', 'Auto-renew enabled', 'Renewal requested', 'Renewed', 'Do not renew']
const events = ['create', 'update', 'status', 'delete', 'restored', 'configure', 'import', 'complete', 'reopen', 'seed']
const nav = [['overview', '/', '▥'], ['trademarks', '/trademarks', '◈'], ['domains', '/domains', '◎'],
  ['deadlines', '/deadlines', '▦'], ['exchange', '/exchange', '⇄'], ['audit', '/audit', '≡'], ['settings', '/settings', '⚙']]
const canEdit = () => ['editor', 'admin'].includes(session?.role)
const isAdmin = () => session?.role === 'admin'
const opts = (keys) => keys.map((item) => [item, t(item)])
const status = (key) => pill(t(key), String(key).toLowerCase())
const dob = (value) => h(date(value, locale))
const assetUrl = (id) => '#/assets/' + id
const assetAction = (kind) => kind === 'domain' ? 'newDomain' : 'newMark'

function language() {
  return `<select class="language" data-change="language" aria-label="${h(t('language'))}">
    ${[['en', 'English'], ['zh-CN', '简体中文'], ['zh-TW', '繁體中文']].map(([key, label]) =>
      `<option value="${key}" ${locale === key ? 'selected' : ''}>${label}</option>`).join('')}</select>`
}

function where() {
  const [path, query] = (location.hash.slice(1) || '/').split('?')
  return { path, query: new URLSearchParams(query) }
}

function jump(hash) {
  if (location.hash === hash) void render()
  else location.hash = hash
}

function chrome(path) {
  const navHtml = nav.filter(([key]) => key !== 'audit' || isAdmin()).map(([label, href, icon]) => {
    const active = href === '/' ? path === '/' : path.startsWith(href)
    return `<a href="#${href}" class="nav-link" ${active ? 'aria-current="page"' : ''}><span class="nav-icon" aria-hidden="true">${icon}</span>${h(t(label))}</a>`
  }).join('')
  const code = session.name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()
  return `<div class="shell"><aside class="rail"><a href="#/" class="brand"><span class="brand-mark" aria-hidden="true">IP</span>
    <span class="brand-copy">${h(t('product'))}<small>${h(t('subtitle'))}</small></span></a>
    <div class="nav-label">${h(t('workspace'))}</div><nav class="nav-list" aria-label="${h(t('navigation'))}">${navHtml}</nav>
    <div class="rail-bottom">${h(t('local'))}<small>SQLite</small></div></aside>
    <div class="main-wrap"><header class="top"><div class="top-title">${h(t('workspace'))} <span class="muted">/</span>
      ${h(t(nav.find(([, href]) => href !== '/' && path.startsWith(href))?.[0] ?? (path.startsWith('/assets') ? 'details' : 'overview')))}</div>
    <div class="top-right">${meta.demo ? pill(t('synthetic'), 'blue') : ''}${language()}<a class="user-avatar" href="#/settings" aria-label="${h(session.name)}">${h(code)}</a></div></header>
    <main id="main" class="container" tabindex="-1"></main></div></div>`
}

function signIn(error = '') {
  app.innerHTML = `<main id="main" class="login-wrap" tabindex="-1"><section class="login-panel"><div class="brand-mark" aria-hidden="true">IP</div>
    <h1>${h(t('product'))}</h1><p class="muted">${h(t('local'))}</p>
    ${error ? `<p role="alert" class="error">${h(error)}</p>` : ''}
    ${meta?.demo ? `<form class="form-body" data-form="demo">${selectControl('role', t('role'), 'editor', opts(meta.roles))}
      <button type="submit" class="primary">${h(t('startDemo'))}</button>${pill(t('synthetic'), 'blue')}</form>` :
      `<form class="form-body" data-form="login">${textControl('username', t('username'), '', 'required autocomplete="username"')}
      ${textControl('password', t('password'), '', 'type="password" required autocomplete="current-password"')}
      <button type="submit" class="primary">${h(t('signIn'))}</button></form>`}${language()}</section></main>`
}

function header(title, description = '', actions = '') {
  return `<header class="page-head"><div><h1>${h(title)}</h1>${description ? `<p>${h(description)}</p>` : ''}</div>${actions}</header>`
}

function metric(title, entries, mapLabel = (key) => key, link) {
  const largest = Math.max(1, ...entries.map(({ count }) => count))
  const body = entries.map(({ label, count }) => {
    const value = h(mapLabel(label))
    const name = link ? `<a href="${h(link(label))}">${value}</a>` : `<span>${value}</span>`
    return `<div><div class="bar-label">${name}<strong>${count}</strong></div><meter min="0" max="${largest}" value="${count}" aria-label="${value}"></meter></div>`
  }).join('')
  return panel(title, body ? `<div class="risk-rows">${body}</div>` : empty(t('emptyAssets')))
}

function dashboard(data) {
  const c = data.counts
  const cards = [['trademarks', c.trademarks, '◈'], ['registered', c.registered, '✓'], ['filings', c.filings, '▱'], ['domains', c.domains, '◎']]
  const expiries = data.expiring.map((item) => `<tr><td><a class="record" href="${assetUrl(item.id)}">${h(item.name)}</a><small class="row-sub">${h(item.owner)}</small></td>
    <td>${h(item.jurisdiction || t(item.kind))}</td><td>${status(item.status)}</td><td class="numeric">${dob(item.expiry_date)}</td></tr>`).join('')
  const expiring = expiries ? `<div class="table-scroll"><table class="queue-table"><thead><tr><th scope="col">${h(t('name'))}</th>
    <th scope="col">${h(t('kind'))} / ${h(t('jurisdiction'))}</th><th scope="col">${h(t('status'))}</th><th scope="col">${h(t('expiry_date'))}</th></tr></thead>
    <tbody>${expiries}</tbody></table></div>` : empty(t('emptyExpiring'))
  const oppositions = data.opposition.map((item) => `<article class="activity-row">${status('Opposition')}
    <a class="record" href="${assetUrl(item.id)}">${h(item.name)}</a><small class="muted">${h(item.jurisdiction)} · ${h(item.owner)}</small></article>`).join('')
  const disputes = data.disputes.map((item) => `<article class="activity-row">${status(item.state)}<a href="#/deadlines?day=${h(item.due)}"
    class="record">${h(item.title)}</a><small class="muted">${dob(item.due)}</small></article>`).join('')
  const actions = `<div class="button-group">${canEdit() ? button('+ ' + t('newMark'), 'newAsset', { value: 'trademark', primary: true }) : ''}</div>`
  return header(t('heading'), t('dashboardHelp'), actions) +
    `<div class="cards">${cards.map(([label, number, icon]) => `<article class="stat"><div class="stat-label"><span class="stat-icon" aria-hidden="true">${icon}</span>${h(t(label))}</div>
      <strong>${number}</strong></article>`).join('')}</div>
    <div class="grid dashboard-grid">${panel(t('expiring') + ' · ' + c.expiring, expiring,
      `<a href="#/deadlines">${h(t('openDeadlines'))} →</a>`)}
      <div class="stack">${panel(t('disputes'), oppositions + disputes || empty(t('emptyDisputes')))}
        ${panel(t('deadlines'), `<div class="panel-body"><a class="record" href="#/deadlines?filter=overdue">${h(t('overdue'))} · ${c.overdue}</a>
          <p class="small muted">${dob(data.today)}</p></div>`)}</div></div>
    <div class="metric-grid">
      ${metric(t('jurisdictions'), data.locations, undefined, (label) => '#/trademarks?' + params({ jur: label }))}
      ${metric(t('classes'), data.classes, (label) => t('nice') + ' ' + label, (label) => '#/trademarks?' + params({ nice: label }))}
      ${metric(t('statusStats'), data.statuses, t)}
    </div>`
}

function listTable(data, kind) {
  if (!data.items.length) return empty(t('emptyAssets'))
  return `<div class="table-scroll"><table><thead><tr><th scope="col">${h(t('name'))}</th><th scope="col">${h(t('owner'))}</th>
    <th scope="col">${h(t(kind === 'trademark' ? 'jurisdiction' : 'registrar'))}</th><th scope="col">${h(t(kind === 'trademark' ? 'classes' : 'renewal_status'))}</th>
    <th scope="col">${h(t('status'))}</th><th scope="col">${h(t('expiry_date'))}</th></tr></thead><tbody>
    ${data.items.map((item) => `<tr><td><a class="record" href="${assetUrl(item.id)}">${h(item.name)}</a>
    <small class="row-sub">${h(t(item.synthetic ? 'synthetic' : 'localRecord'))}</small></td><td>${h(item.owner)}</td>
    <td>${h(item.jurisdiction || item.registrar || '—')}</td>
    <td>${h(kind === 'trademark' ? item.nice_classes.join(' · ') || '—' : t(item.renewal_status))}</td>
    <td>${status(item.status)}</td><td class="numeric">${dob(item.expiry_date)}</td></tr>`).join('')}</tbody></table></div>`
}

function directory(data, kind) {
  const marks = kind === 'trademark'
  const filters = `<form class="toolbar" data-form="list">${textControl('q', t('search'), listFilters.q, 'type="search" maxlength="160"')}
    ${selectControl('status', t('status'), listFilters.status, [['', t('all')], ...opts(statuses)])}
    ${marks ? textControl('jur', t('jurisdiction'), listFilters.jur, 'maxlength="12" placeholder="HK"') +
      textControl('nice', t('nice'), listFilters.nice, 'type="number" min="1" max="45"') : ''}
    <button type="submit">${h(t('apply'))}</button></form>`
  return header(t(marks ? 'trademarks' : 'domains'), t('portfolioHelp'),
    canEdit() ? button('+ ' + t(assetAction(kind)), 'newAsset', { value: kind, primary: true }) : '') +
    `<section class="panel">${filters}${listTable(data, kind)}${pages(listFilters, data.total, t)}</section>`
}

function property(label, value, wide = false) {
  return `<div ${wide ? 'class="span-two"' : ''}><dt>${h(t(label))}</dt><dd>${value}</dd></div>`
}

function eventLabel(action) {
  return action === 'status' ? t('changeStatus') : t(action)
}

function historyList(history) {
  return history.map((row) => `<article class="history-row"><div class="button-group">
    ${pill(eventLabel(row.action), 'blue')}
    ${row.action === 'status' ? status(row.before.status) + ' → ' + status(row.after.status) : ''}</div>
    <span>${h(row.actor)} · ${dob(row.created_at)}</span>${row.note ? `<p class="audit-note">${h(row.note)}</p>` : ''}</article>`).join('') ||
    empty(t('emptyHistory'))
}

function detailView(asset, history) {
  const marks = asset.kind === 'trademark'
  const display = (key) => h(asset[key] || '—')
  const props = [property('owner', display('owner')), property('status', status(asset.status)),
    ...(marks ? [property('brand', display('brand')), property('applicant', display('applicant')),
      property('jurisdiction', display('jurisdiction')), property('classes', h(asset.nice_classes.join(', ') || '—')),
      property('application_number', display('application_number')), property('registration_number', display('registration_number')),
      property('filing_date', dob(asset.filing_date))] : [property('registrar', display('registrar')),
      property('renewal_status', h(t(asset.renewal_status))), property('technical_notes', display('technical_notes'), true)]),
    property('registration_date', dob(asset.registration_date)), property('expiry_date', dob(asset.expiry_date))]
  const actions = `<div class="button-group">${canEdit() ? button(t('edit'), 'editAsset', { primary: true }) +
    button(t('changeStatus'), 'statusAsset') + button('+ ' + t('addDeadline'), 'assetTask', { value: asset.id }) : ''}
    ${isAdmin() ? button(t('archive'), 'archiveAsset') : ''}</div>`
  return `<header class="page-head"><div><a class="back" href="#/${marks ? 'trademarks' : 'domains'}">← ${h(t(marks ? 'trademarks' : 'domains'))}</a>
    <h1>${h(asset.name)}</h1><div class="detail-meta">${pill(t(asset.synthetic ? 'synthetic' : 'localRecord'), 'blue')}
      ${status(asset.status)} ${h(t('revision'))} ${asset.revision}</div></div>${actions}</header>
    <div class="grid asset-layout">${panel(t('details'), `<dl class="properties">${props.join('')}</dl>`)}
      ${panel(t('history'), historyList(history))}</div>`
}

function monthOffset(month, offset) {
  const value = new Date(month + '-01T00:00:00Z')
  value.setUTCMonth(value.getUTCMonth() + offset)
  return value.toISOString().slice(0, 7)
}

function calendar(data) {
  const date = new Date(data.month + '-01T00:00:00Z')
  const year = date.getUTCFullYear(), month = date.getUTCMonth()
  const title = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date)
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const before = (date.getUTCDay() + 6) % 7
  const weekdays = Array.from({ length: 7 }, (_, index) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2024, 0, index + 1))))
  const counts = data.calendar.reduce((out, item) => { out[item.due] = (out[item.due] ?? 0) + 1; return out }, {})
  const tiles = Array.from({ length: before + days }, (_, index) => {
    if (index < before) return '<span class="day-placeholder" aria-hidden="true"></span>'
    const day = index - before + 1
    const id = data.month + '-' + String(day).padStart(2, '0')
    const selected = id === deadlineFilters.day
    return `<button type="button" class="day ${id === data.today ? 'today' : ''} ${selected ? 'selected' : ''}" data-action="day" data-value="${id}"
      aria-pressed="${selected}" aria-label="${dob(id)} · ${counts[id] ?? 0} ${h(t('records'))}"><span>${day}</span>${counts[id] ? `<span class="day-count">${counts[id]}</span>` : ''}</button>`
  }).join('')
  const arrow = (offset, label, face) => `<button type="button" data-action="month" data-value="${monthOffset(data.month, offset)}"
    aria-label="${h(t(label))}">${face}</button>`
  return `<div class="calendar-wrap"><div class="calendar-navigation">${arrow(-1, 'prevMonth', '‹')}
    <strong>${h(title)}</strong>${arrow(1, 'nextMonth', '›')}</div>
    <div class="calendar">${weekdays.map((item) => `<span class="weekday">${h(item)}</span>`).join('')}${tiles}</div></div>`
}

function deadlineView(data) {
  const actions = canEdit() ? button('+ ' + t('addDeadline'), 'newTask', { primary: true }) : ''
  const rows = data.items.map((item) => `<tr><td><strong>${h(item.title)}</strong>
    <small class="row-sub">${h(t(item.phase && item.phase !== 'expiry' ? item.phase : item.kind))}
      ${item.asset_id ? ` · <a href="${assetUrl(item.asset_id)}">${h(item.asset_name ?? t('linkedAsset'))}</a>` : ''}
    </small>${item.note ? `<small class="row-sub">${h(item.note)}</small>` : ''}</td>
    <td class="numeric">${dob(item.due)}</td><td>${status(item.state)}</td>
    ${canEdit() ? `<td><div class="due-actions">${button(t(item.done ? 'markOpen' : 'markDone'), 'toggleDeadline', { value: item.id })}
      ${item.task_id ? button(t('taskEdit'), 'editTask', { value: item.id }) : ''}</div></td>` : ''}</tr>`).join('')
  const table = rows ? `<div class="table-scroll"><table><thead><tr><th scope="col">${h(t('title'))}</th><th scope="col">${h(t('due'))}</th>
    <th scope="col">${h(t('status'))}</th>${canEdit() ? `<th scope="col">${h(t('event'))}</th>` : ''}</tr></thead>
    <tbody>${rows}</tbody></table></div>` : empty(t('emptyDeadlines'))
  const controls = deadlineFilters.day ? `<strong>${dob(deadlineFilters.day)}</strong>${button(t('allDates'), 'clearDay')}` :
    selectControl('deadlineFilter', t('status'), deadlineFilters.filter,
      [['all', t('all')], ...opts(['actionable', 'overdue', 'today', 'upcoming', 'done'])])
  return header(t('deadlines'), t('deadlineHelp'), actions) + `<div class="grid deadline-layout">
    ${panel(t('calendar'), calendar(data), `<small class="muted">${h(t('today'))} · ${dob(data.today)}</small>`)}
    ${panel(t('queue'), `<div class="filter-bar">${controls}</div>` + table + pages(deadlineFilters, data.total, t))}</div>`
}

function exportUrl(kind, format, template = false) {
  return '/api/export?' + params({ kind, format, ...(template ? { template: '1' } : {}) })
}

function exchangeView() {
  const form = `<form class="form-body" data-form="preview">
    ${selectControl('exchangeKind', t('kind'), exchangeKind, opts(['trademark', 'domain']))}
    <label class="field"><span>${h(t('file'))}</span><input type="file" name="file" required accept=".csv,.xlsx">
    <small class="muted">${h(t('fileHelp'))}</small></label>
    <div data-form-error></div><div class="button-group"><button type="submit" class="primary">${h(t('preview'))}</button>
    <a class="button" download href="${h(exportUrl(exchangeKind, 'csv', true))}" data-template>${h(t('template'))}</a></div></form>`
  const exports = ['trademark', 'domain'].map((kind) => `<div class="activity-row"><h3>${h(t(kind === 'trademark' ? 'trademarks' : 'domains'))}</h3>
    <div class="button-group"><a class="button" href="${h(exportUrl(kind, 'csv'))}" download>${h(t('exportType'))}</a>
    <a class="button" href="${h(exportUrl(kind, 'xlsx'))}" download>${h(t('exportExcel'))}</a></div></div>`).join('')
  return header(t('exchange'), t('dataExchangeHelp')) + `<div class="grid asset-layout">${canEdit() ? panel(t('importFile'), form) : ''}
    ${panel(t('export'), exports)}</div>`
}

function auditView(data) {
  const rows = data.items.map((row) => {
    return `<tr><td><strong>${h(row.title)}</strong><small class="row-sub">${h(row.entity)} ${h(row.entity_id ?? '')}</small></td>
    <td>${pill(eventLabel(row.action), 'blue')}</td><td>${h(row.actor)}</td><td class="numeric">${dob(row.created_at)}</td>
    <td><div class="button-group">${button(t('details'), 'auditDetail', { value: row.id })}
      ${row.action === 'delete' && row.after?.revision === row.archived_revision ?
        button(t('restore'), 'restore', { value: row.id }) : ''}</div></td></tr>`
  }).join('')
  return header(t('audit')) + panel(t('history'), `<div class="filter-bar">
    ${selectControl('auditAction', t('event'), auditFilters.action, [['', t('all')], ...events.map((key) => [key, eventLabel(key)])])}</div>
    ${rows ? `<div class="table-scroll"><table class="audit-table"><thead><tr><th>${h(t('subject'))}</th><th>${h(t('event'))}</th>
      <th>${h(t('user'))}</th><th>${h(t('time'))}</th><th>${h(t('details'))}</th></tr></thead><tbody>${rows}</tbody></table></div>` :
      empty(t('emptyHistory'))}${pages(auditFilters, data.total, t)}`)
}

function settingsView(rules, accounts) {
  const profile = `<div class="panel-body"><div class="button-group"><h3>${h(session.name)}</h3>${pill(t(session.role), 'blue')}</div>
    <p class="small muted">${h(session.username)}</p></div><div class="panel-body button-group">${button(t('signOut'), 'logout')}</div>
    ${meta.demo ? `<form class="toolbar" data-form="demo">${selectControl('role', t('role'), session.role, opts(meta.roles))}
      <button type="submit">${h(t('demoRoles'))}</button></form>` : ''}`
  const keys = ['mark_lead', 'mark_urgent', 'domain_lead', 'domain_urgent']
  const durations = keys.map((key) => textControl(key, t(key), rules[key], 'type="number" min="1" max="730" required')).join('')
  const ruleForm = `<form class="form-body" data-form="rules" data-revision="${rules.revision}"><p class="small muted">${h(t('deadlineHelp'))}</p>
    <fieldset class="form-grid" ${isAdmin() ? '' : 'disabled'}>${durations}${textControl('zone', t('zone'), rules.zone, 'required maxlength="80"')}
      ${textControl('basis', t('basis'), rules.basis, 'maxlength="500"')}</fieldset>
    <div data-form-error></div>${isAdmin() ? `<div class="form-footer"><button type="submit" class="primary">${h(t('save'))}</button></div>` : ''}</form>`
  const directory = accounts ? panel(t('accounts'), `<div class="table-scroll"><table><thead><tr><th>${h(t('username'))}</th>
    <th>${h(t('displayName'))}</th><th>${h(t('role'))}</th></tr></thead><tbody>
    ${accounts.map((item) => `<tr><td>${h(item.username)}</td><td>${h(item.name)}</td><td>${h(t(item.role))}</td></tr>`).join('')}</tbody></table></div>`,
    button(t('accountNew'), 'newAccount')) : ''
  return header(t('settings')) + `<div class="grid asset-layout"><div class="stack">${panel(t('account'), profile)}${directory}</div>
    ${panel(t('rules'), ruleForm)}</div>`
}

async function render() {
  document.documentElement.lang = locale
  const marker = ++seq
  if (!session) { signIn(); return }
  const { path, query } = where()
  if (!app.querySelector('.shell') || app.dataset.path !== path || app.dataset.locale !== locale) {
    app.innerHTML = chrome(path)
    app.dataset.path = path
    app.dataset.locale = locale
  }
  const target = document.querySelector('#main')
  target.innerHTML = `<div class="status" role="status">${h(t('loading'))}</div>`
  try {
    let view, asset, due, audit
    if (path === '/') view = dashboard(await api('/api/dashboard'))
    else if (path === '/trademarks' || path === '/domains') {
      const kind = path === '/trademarks' ? 'trademark' : 'domain'
      const values = Object.fromEntries(Object.entries(listFilters).filter(([key, value]) =>
        value !== '' && (kind === 'trademark' || !['jur', 'nice'].includes(key))))
      view = directory(await api('/api/assets?' + params({ kind, ...values })), kind)
    } else if (/^\/assets\/[1-9]\d*$/.test(path)) {
      const id = path.split('/').at(-1)
      const [item, events] = await Promise.all([api('/api/assets/' + id), api('/api/assets/' + id + '/history')])
      asset = item.asset
      view = detailView(asset, events.history)
    } else if (path === '/deadlines') {
      const values = Object.fromEntries(Object.entries(deadlineFilters).filter(([, value]) => value !== ''))
      due = await api('/api/deadlines?' + params(values))
      view = deadlineView(due)
    } else if (path === '/exchange') view = exchangeView()
    else if (path === '/audit') {
      audit = await api('/api/audit?' + params(auditFilters))
      view = auditView(audit)
    } else if (path === '/settings') {
      const [rules, accounts] = await Promise.all([api('/api/rules'), isAdmin() ? api('/api/accounts') : null])
      view = settingsView(rules.rules, accounts?.accounts)
    } else view = header(t('failure')) + `<a href="#/">${h(t('overview'))}</a>`
    if (marker !== seq) return
    currentAsset = asset
    deadlineData = due
    auditData = audit
    target.innerHTML = view
  } catch (error) {
    if (marker !== seq) return
    if (error.status === 401) { session = null; signIn(error.message); return }
    target.innerHTML = header(t('failure')) + `<div class="error" role="alert">${h(error.message)}</div>${button(t('retry'), 'retry')}`
  }
}

function formButtons(action = t('save')) {
  return `<div data-form-error></div><div class="form-footer">${button(t('cancel'), 'close')}<button class="primary" type="submit">${h(action)}</button></div>`
}

function assetForm(kind, item = {}) {
  const mark = kind === 'trademark'
  const field = (key, attrs) => textControl(key, t(key), item[key] ?? '', attrs)
  const common = textControl('name', t(kind), item.name ?? '', 'required maxlength="' + (mark ? '160' : '253') + '"') +
    field('owner', 'required maxlength="160"')
  const trademark = field('brand', 'maxlength="160"') + field('applicant', 'maxlength="160"') +
    field('jurisdiction', 'required maxlength="12" placeholder="HK"') +
    `<label class="field"><span>${h(t('classes'))}</span><input name="nice_classes" value="${h(item.nice_classes?.join(', ') || '')}"
    maxlength="180" placeholder="9, 42"><small>${h(t('niceHelp'))}</small></label>` +
    field('application_number', 'maxlength="80"') + field('registration_number', 'maxlength="80"') + field('filing_date', 'type="date"')
  const domain = field('registrar', 'required maxlength="120"') +
    selectControl('renewal_status', t('renewal_status'), item.renewal_status ?? 'Unconfirmed', opts(renewals)) +
    `<label class="field span-two"><span>${h(t('technical_notes'))}</span><textarea name="technical_notes" maxlength="3000">${h(item.technical_notes ?? '')}</textarea></label>`
  dialog(t(item.id ? 'edit' : assetAction(kind)), `<form class="form-body" data-form="asset" data-id="${item.id ?? ''}" data-kind="${kind}" data-revision="${item.revision ?? 0}">
    <div class="form-grid">${common}${mark ? trademark : domain}${field('registration_date', 'type="date"')}${field('expiry_date', 'type="date"')}
    ${selectControl('status', t('status'), item.status ?? (mark ? 'Draft' : 'Registered'), opts(statuses))}
    ${item.id ? textControl('audit_note', t('note'), '', 'maxlength="1000"') : ''}</div>
    ${formButtons()}</form>`, t('close'), { wide: true })
}

function statusForm(archive = false) {
  const item = currentAsset
  dialog(t(archive ? 'archive' : 'changeStatus'), `<form data-form="status" data-mode="${archive ? 'archive' : 'status'}"
    data-id="${item.id}" data-revision="${item.revision}" class="form-body">
    ${archive ? `<p>${h(t('archiveHelp'))}</p>` : selectControl('status', t('status'), item.status, opts(statuses))}
    ${textControl('note', t('note'), '', 'maxlength="1000"')}${formButtons(t(archive ? 'archive' : 'save'))}</form>`, t('close'))
}

function taskForm(item = {}) {
  dialog(t(item.task_id ? 'taskEdit' : 'addDeadline'), `<form data-form="task" class="form-body" data-id="${item.task_id ?? ''}"
    data-revision="${item.revision ?? 0}" data-asset="${item.asset_id ?? ''}">
    ${textControl('title', t('title'), item.title, 'required maxlength="180"')}
    ${selectControl('kind', t('type'), item.kind ?? 'reminder', opts(['reminder', 'dispute', 'task']))}
    ${textControl('due', t('due'), item.due ?? deadlineFilters.day, 'required type="date"')}
    ${item.asset_id ? `<p class="small muted">${h(t('linkedAsset'))} · ${h(item.asset_name ?? 'ID ' + item.asset_id)}</p>` : ''}
    <label class="field"><span>${h(t('note'))}</span><textarea name="note" maxlength="1500">${h(item.note ?? '')}</textarea></label>
    ${formButtons()}</form>`, t('close'))
}

function previewDialog(data) {
  preview = data
  const rows = data.rows.map((row) => `<tr><td class="numeric">${row.number}</td><td>${h(row.name || '—')}</td>
    <td>${pill(t(row.state), { ready: 'low', invalid: 'high', duplicate: 'medium' }[row.state])}</td>
    <td>${h(row.message ?? [row.owner, t(row.status), date(row.expiry, locale)].join(' · '))}</td></tr>`).join('')
  dialog(t('preview'), `<form data-form="commit" class="form-body"><p>${h(t('ready'))} · ${data.ready} / ${data.total}</p>
    <p class="small muted">${h(t('invalidHelp'))}</p><div class="table-scroll"><table><thead><tr><th>#</th><th>${h(t('name'))}</th>
    <th>${h(t('status'))}</th><th>${h(t('message'))}</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${data.ready ? formButtons(t('commit')) : `<div class="form-footer">${button(t('close'), 'close')}</div>`}</form>`, t('close'), { wide: true })
}

function accountForm() {
  dialog(t('accountNew'), `<form class="form-body" data-form="account">
    ${textControl('username', t('username'), '', 'required minlength="3" maxlength="40" autocomplete="off"')}
    ${textControl('name', t('displayName'), '', 'required maxlength="60"')}
    ${selectControl('role', t('role'), 'viewer', opts(meta.roles))}
    ${textControl('password', t('password'), '', 'type="password" required minlength="12" maxlength="128" autocomplete="new-password"')}
    ${formButtons(t('accountNew'))}</form>`, t('close'))
}

function applyLocation() {
  const { path, query } = where()
  if (['/domains', '/trademarks'].includes(path)) {
    listFilters = { page: 1, size: 8, status: '', q: '', jur: query.get('jur') ?? '', nice: query.get('nice') ?? '' }
  }
  if (path === '/deadlines') {
    const day = query.get('day') ?? ''
    const filter = query.get('filter') ?? 'actionable'
    deadlineFilters = { page: 1, size: 8, month: day.slice(0, 7), day, filter }
  }
}

const actions = {
  close: () => modal.close(),
  retry: () => session ? render() : start(),
  newAsset: (kind) => assetForm(kind),
  editAsset: () => assetForm(currentAsset.kind, currentAsset),
  statusAsset: () => statusForm(),
  archiveAsset: () => statusForm(true),
  newTask: () => taskForm(),
  assetTask: (id) => taskForm({ asset_id: id, asset_name: currentAsset.name }),
  editTask: (id) => taskForm(deadlineData.items.find((item) => item.id === id)),
  newAccount: accountForm,
  page: (page) => {
    const path = where().path
    const filter = path === '/audit' ? auditFilters : path === '/deadlines' ? deadlineFilters : listFilters
    filter.page = Number(page)
    return render()
  },
  month: (month) => { deadlineFilters = { ...deadlineFilters, month, day: '', page: 1 }; return render() },
  day: (day) => { deadlineFilters = { ...deadlineFilters, day, page: 1 }; return render() },
  clearDay: () => { deadlineFilters = { ...deadlineFilters, day: '', page: 1 }; return render() },
  async toggleDeadline(id) {
    const item = deadlineData.items.find((row) => row.id === id)
    if (!item) return
    const path = item.task_id ? '/api/tasks/' + item.task_id + '/done' : '/api/reminders/done'
    const body = { id, revision: item.revision, done: !item.done }
    await api(path, { method: 'POST', body })
    toast(t('saved'))
    await render()
  },
  auditDetail: (id) => {
    const item = auditData.items.find((row) => String(row.id) === id)
    if (!item) return
    dialog(t('details'), `<div class="panel-body"><h3>${h(item.title)} · ${h(eventLabel(item.action))}</h3>
      <p class="small muted">${h(item.actor)} · ${dob(item.created_at)}</p>
      ${item.note ? `<p class="audit-note">${h(item.note)}</p>` : ''}<div class="compare-text">
      <section class="excerpt"><h3>${h(t('before'))}</h3><pre>${h(JSON.stringify(item.before, null, 2) ?? '—')}</pre></section>
      <section class="excerpt"><h3>${h(t('after'))}</h3><pre>${h(JSON.stringify(item.after, null, 2) ?? '—')}</pre></section>
      </div></div>`, t('close'), { wide: true })
  },
  restore: (id) => {
    const item = auditData.items.find((row) => String(row.id) === id)
    if (!item?.after) return
    dialog(t('restore'), `<form data-form="restore" data-id="${item.entity_id}" data-revision="${item.after.revision}" class="form-body">
      <p>${h(item.title)}</p>${formButtons(t('restore'))}</form>`, t('close'))
  },
  async logout() {
    await api('/api/auth/logout', { method: 'POST' })
    session = null
    preview = null
    jump('#/')
    await render()
  },
}

const forms = {
  async demo(data) {
    session = (await api('/api/auth/demo', { method: 'POST', body: data })).user
    app.dataset.path = ''
    preview = null
    if (!isAdmin() && where().path === '/audit') jump('#/')
    else await render()
  },
  async login(data) {
    session = (await api('/api/auth/login', { method: 'POST', body: data })).user
    await render()
  },
  list(data) { listFilters = { ...listFilters, ...data, page: 1 }; return render() },
  async asset(data, form) {
    const { id, kind, revision } = form.dataset
    const body = { ...data, kind, revision: Number(revision) }
    const response = await api('/api/assets' + (id ? '/' + id : ''), { method: id ? 'PUT' : 'POST', body })
    modal.close()
    toast(t('saved'))
    jump(assetUrl(response.asset.id))
  },
  async status(data, form) {
    const { mode, id, revision } = form.dataset
    const archive = mode === 'archive'
    const kind = currentAsset.kind
    await api('/api/assets/' + id + (archive ? '' : '/status'),
      { method: archive ? 'DELETE' : 'POST', body: { ...data, revision: Number(revision) } })
    modal.close()
    toast(t('saved'))
    if (archive) jump(kind === 'trademark' ? '#/trademarks' : '#/domains')
    else await render()
  },
  async task(data, form) {
    const { id, asset, revision } = form.dataset
    await api('/api/tasks' + (id ? '/' + id : ''), { method: id ? 'PUT' : 'POST',
      body: { ...data, asset_id: asset || null, revision: Number(revision) } })
    modal.close()
    toast(t('saved'))
    if (where().path === '/deadlines') await render()
    else jump('#/deadlines')
  },
  async preview(data) {
    if (!data.file?.size || data.file.size > 8 * 1024 * 1024) throw Error(t('fileHelp'))
    previewDialog(await api('/api/import/preview?' + params({ kind: data.exchangeKind, name: data.file.name }),
      { method: 'POST', body: data.file, raw: true }))
  },
  async commit() {
    const result = await api('/api/import/commit', { method: 'POST', body: { token: preview.token } })
    modal.close()
    preview = null
    toast(t('import') + ' · ' + result.count)
    jump(exchangeKind === 'trademark' ? '#/trademarks' : '#/domains')
  },
  async restore(_data, form) {
    const { id, revision } = form.dataset
    const result = await api('/api/assets/' + id + '/restore', { method: 'POST', body: { revision: Number(revision) } })
    modal.close()
    toast(t('saved'))
    jump(assetUrl(result.asset.id))
  },
  async rules(data, form) {
    await api('/api/rules', { method: 'PUT', body: { ...data, revision: Number(form.dataset.revision) } })
    toast(t('saved'))
    await render()
  },
  async account(data) {
    await api('/api/accounts', { method: 'POST', body: data })
    modal.close()
    toast(t('saved'))
    await render()
  },
}

document.addEventListener('click', (event) => {
  if (event.target.closest('.skip')) { event.preventDefault(); document.querySelector('#main')?.focus(); return }
  const node = event.target.closest('button[data-action]')
  const fn = actions[node?.dataset.action]
  if (fn && !node.disabled) Promise.resolve().then(() => fn(node.dataset.value)).catch(notifyError)
})

document.addEventListener('change', (event) => {
  const node = event.target
  if (node.dataset.change === 'language' && locales.includes(node.value)) {
    locale = node.value
    t = translator(locale)
    localStorage.setItem('portfolio-language', locale)
    void render()
  } else if (node.name === 'deadlineFilter') {
    deadlineFilters.filter = node.value
    deadlineFilters.page = 1
    void render()
  } else if (node.name === 'auditAction') {
    auditFilters.action = node.value
    auditFilters.page = 1
    void render()
  } else if (node.name === 'exchangeKind') {
    exchangeKind = node.value
    document.querySelector('[data-template]').href = exportUrl(exchangeKind, 'csv', true)
  }
})

document.addEventListener('submit', async (event) => {
  const form = event.target
  const fn = forms[form.dataset.form]
  if (!fn) return
  event.preventDefault()
  const submit = form.querySelector('[type=submit]')
  const errorNode = form.querySelector('[data-form-error]')
  submit.disabled = true
  form.setAttribute('aria-busy', 'true')
  if (errorNode) errorNode.innerHTML = ''
  try { await fn(formData(form), form) } catch (error) {
    if (errorNode) errorNode.innerHTML = `<p class="error" role="alert">${h(error.message)}</p>`
    else notifyError(error)
  } finally {
    submit.disabled = false
    form.removeAttribute('aria-busy')
  }
})

window.addEventListener('hashchange', () => { applyLocation(); void render() })
async function start() {
  app.innerHTML = `<div class="status" role="status">${h(t('loading'))}</div>`
  try {
    meta = await api('/api/meta')
    try { session = (await api('/api/auth/me')).user } catch (error) { if (error.status !== 401) throw error }
    applyLocation()
    await render()
  } catch (error) {
    app.innerHTML = `<main class="container"><div class="error" role="alert">${h(t('failure'))} · ${h(error.message)}</div>${button(t('retry'), 'retry')}</main>`
  }
}
void start()
