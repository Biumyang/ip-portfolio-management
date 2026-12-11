export const h = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]))

export async function api(path, { method = 'GET', body, raw = false } = {}) {
  const headers = {}
  if (method !== 'GET') headers['X-Local-Request'] = '1'
  if (body !== undefined) headers['Content-Type'] = raw ? 'application/octet-stream' : 'application/json'
  const response = await fetch(path, {
    method, headers, credentials: 'same-origin',
    body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)),
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    const error = new Error(payload?.error?.message || 'The local server could not complete this request.')
    error.code = payload?.error?.code
    error.status = response.status
    throw error
  }
  return response.json()
}

export const textControl = (name, label, value = '', attributes = '') => '<label class="field"><span>' +
  h(label) + '</span><input name="' + h(name) + '" value="' + h(value) + '" ' + attributes + '></label>'

export const selectControl = (name, label, value, options) => '<label class="field"><span>' + h(label) + '</span><select name="' +
  h(name) + '">' + options.map(([key, text]) => '<option value="' + h(key) + '"' + (String(key) === String(value) ? ' selected' : '') +
  '>' + h(text) + '</option>').join('') + '</select></label>'

export function pill(text, tone = 'plain') { return '<span class="pill ' + h(tone) + '">' + h(text) + '</span>' }

export function date(value, locale) {
  if (!value) return '—'
  const parsed = new Date(value.length === 10 ? value + 'T00:00:00Z' : value)
  return Number.isNaN(parsed.valueOf()) ? value : new Intl.DateTimeFormat(locale, {
    day: 'numeric', month: 'short', year: 'numeric', ...(value.length === 10 ? { timeZone: 'UTC' } : {}),
  }).format(parsed)
}

export const params = (entries) => new URLSearchParams(entries).toString()

let toastTimer
export function toast(text, error = false) {
  const node = document.querySelector('#toast')
  node.textContent = text
  node.className = error ? 'error-toast' : ''
  node.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { node.hidden = true }, 4400)
}

export function notifyError(error) {
  toast(error.message || String(error), true)
}

export function dialog(title, body, closeText, { wide = false } = {}) {
  const el = document.querySelector('#dialog')
  el.className = wide ? 'dialog-wide' : ''
  el.innerHTML = '<header class="dialog-head"><h2 id="dialog-title">' + h(title) +
    '</h2><button class="icon-button" type="button" data-action="close" aria-label="' + h(closeText) + '">×</button></header>' + body
  if (!el.open) el.showModal()
  return el
}

export const formData = (form) => Object.fromEntries(new FormData(form).entries())

export function empty(title, body = '') {
  return '<div class="empty"><span class="empty-decoration" aria-hidden="true">◇</span><strong>' +
    h(title) + '</strong>' + (body ? '<p>' + h(body) + '</p>' : '') + '</div>'
}

export function pages({ page, size }, total, t) {
  const max = Math.max(1, Math.ceil(total / size))
  return '<div class="pagination"><span>' + h(t('page')) + ' ' + page + ' / ' + max + ' · ' + total + ' ' + h(t('records')) + '</span>' +
    '<div class="button-group"><button type="button" data-action="page" data-value="' + (page - 1) + '" ' +
    (page <= 1 ? 'disabled' : '') + '>' + h(t('previous')) + '</button><button type="button" data-action="page" data-value="' +
    (page + 1) + '" ' + (page >= max ? 'disabled' : '') + '>' + h(t('next')) + '</button></div></div>'
}

export function button(label, action, { value, primary = false, disabled = false } = {}) {
  return '<button type="button" class="' + (primary ? 'primary' : '') + '" data-action="' + h(action) + '"' +
    (value === undefined ? '' : ' data-value="' + h(value) + '"') + (disabled ? ' disabled' : '') + '>' + h(label) + '</button>'
}

export function panel(title, body, action = '') {
  return '<section class="panel"><header class="panel-head"><h2>' + h(title) + '</h2>' + action + '</header>' + body + '</section>'
}
