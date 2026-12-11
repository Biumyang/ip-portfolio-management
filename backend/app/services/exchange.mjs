import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppError, requireValue } from '../core/errors.mjs'
import { assetsConflict } from '../store.mjs'
import { assetInput, fields } from './validation.mjs'
import { plusDays } from './calendar.mjs'

const workbookTool = fileURLToPath(new URL('./workbook.py', import.meta.url))
const formats = ['csv', 'xlsx']
const maxRows = 501
const maxColumns = 24
const maxCell = 6000
const dateFields = ['filing_date', 'registration_date', 'expiry_date']

function runWorkbook(action, data) {
  return new Promise((resolve, reject) => {
    const child = execFile('python3', ['-I', workbookTool, action], {
      maxBuffer: 16 * 1024 * 1024, timeout: 12000, killSignal: 'SIGKILL', encoding: 'buffer',
      env: { PATH: process.env.PATH, LANG: 'en_US.UTF-8' },
    }, (error, out) => {
      if (error?.code === 'ENOENT') return reject(new AppError(503, 'excel_unavailable', 'Python 3 is required for local XLSX processing.'))
      if (error) return reject(new AppError(422, 'invalid_workbook',
        'Use an unprotected XLSX file with no formulas, external links, macros or embedded files.'))
      return resolve(out)
    })
    child.stdin.on('error', () => {})
    child.stdin.end(data)
  })
}

export function csvRows(bytes) {
  let text
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch {
    throw new AppError(422, 'invalid_csv', 'CSV must use UTF-8 encoding.')
  }
  requireValue(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text),
    'CSV contains invalid control characters.', 'invalid_csv', 422)
  const rows = []
  let row = [], value = '', quoted = false, closed = false, number = 1
  const addCell = () => {
    row.push(value)
    requireValue(row.length <= maxColumns && value.length <= maxCell, 'CSV column or cell exceeds limits.', 'invalid_csv', 422)
    value = ''
    closed = false
  }
  const addRow = () => {
    addCell()
    if (row.some((cell) => cell.trim())) rows.push({ number, cells: row })
    requireValue(rows.length <= maxRows, 'Imports are limited to 500 asset rows.', 'invalid_csv', 422)
    row = []
    number++
  }
  for (let offset = 0; offset < text.length; offset++) {
    const char = text[offset]
    if (quoted) {
      if (char !== '"') value += char
      else if (text[offset + 1] === '"') { value += '"'; offset++ }
      else { quoted = false; closed = true }
    } else if (char === '"' && !value && !closed) quoted = true
    else if (char === ',') addCell()
    else if (char === '\n' || char === '\r') {
      addRow()
      if (char === '\r' && text[offset + 1] === '\n') offset++
    } else {
      requireValue(!closed && char !== '"', 'CSV contains an invalid quoted field.', 'invalid_csv', 422)
      value += char
    }
    requireValue(value.length <= maxCell, 'A CSV field exceeds the size limit.', 'invalid_csv', 422)
  }
  requireValue(!quoted, 'CSV contains an unclosed quoted field.', 'invalid_csv', 422)
  if (row.length || value || closed) addRow()
  return { rows, date1904: false }
}

const aliases = {
  trademark_name: 'name', domain_name: 'name', nice_classification: 'nice_classes',
  nice_class: 'nice_classes', application_no: 'application_number', registration_no: 'registration_number',
  dns_technical_notes: 'technical_notes', dns_notes: 'technical_notes',
}

function header(value) {
  const normalized = value.trim().replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()
    .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
  return aliases[normalized] ?? normalized
}

function excelDate(value, date1904) {
  if (!/^\d{1,6}(?:\.0+)?$/.test(value)) return value
  const days = Number(value)
  if (date1904) return plusDays('1904-01-01', days)
  if (days === 60 || days === 0) return value
  return plusDays('1899-12-31', days > 60 ? days - 1 : days)
}

export async function readImport(bytes, filename, kind) {
  const format = extname(filename).slice(1).toLowerCase()
  requireValue(formats.includes(format), 'Choose a UTF-8 CSV or XLSX file.', 'unsupported_file', 415)
  const { rows, date1904 } = format === 'csv' ? csvRows(bytes) : JSON.parse((await runWorkbook('read', bytes)).toString('utf8'))
  const heading = rows[0]?.cells.map(header) ?? []
  const required = kind === 'trademark' ? ['name', 'owner', 'jurisdiction'] : ['name', 'owner', 'registrar']
  requireValue(heading.length && heading.every((name) => fields[kind].includes(name) || name === 'data_origin') &&
    new Set(heading).size === heading.length && required.every((name) => heading.includes(name)),
  'Headers must match the template and include ' + required.join(', ') + '.', 'invalid_headers', 422)
  requireValue(rows.length > 1, 'The file has no asset rows.', 'invalid_rows', 422)
  return rows.slice(1).map(({ number, cells }) => {
    const name = (cells[heading.indexOf('name')] ?? '').slice(0, 160)
    try {
      requireValue(cells.slice(heading.length).every((item) => !item.trim()), 'The row has values outside its header columns.')
      const body = {}
      heading.forEach((field, index) => {
        const value = cells[index] ?? ''
        if (field !== 'data_origin') body[field] = format === 'xlsx' && dateFields.includes(field) ? excelDate(value, date1904) : value
      })
      return { number, name, item: assetInput(kind, body) }
    } catch (error) {
      if (!(error instanceof AppError)) throw error
      return { number, name, error: error.message }
    }
  })
}

function csvCell(value) {
  const protectedValue = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value
  return '"' + protectedValue.replace(/"/g, '""') + '"'
}

function exportRows(kind, assets) {
  const columns = [...fields[kind], 'data_origin']
  return [columns, ...assets.map((item) => columns.map((field) => {
    if (field === 'data_origin') return item.synthetic ? 'Synthetic Demo Data' : 'Local record'
    return field === 'nice_classes' ? item.nice_classes.join('; ') : item[field]
  }))]
}

export async function exportData(kind, format, assets) {
  const rows = exportRows(kind, assets)
  if (format === 'csv') return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
  const payload = Buffer.from(JSON.stringify({ kind, rows }))
  requireValue(payload.length < 32 * 1024 * 1024, 'XLSX export exceeds the local export limit.', 'too_large', 413)
  return runWorkbook('write', payload)
}

export function createImports(store) {
  const drafts = new Map()
  const lifetime = 15 * 60 * 1000
  return {
    async preview(bytes, filename, kind, user) {
      const parsed = await readImport(bytes, filename, kind)
      const ready = []
      const rows = parsed.map(({ number, name, item, error }) => {
        if (error) return { number, name, state: 'invalid', message: error }
        if (store.duplicate(item) || ready.some((candidate) => assetsConflict(candidate, item))) {
          return { number, name, state: 'duplicate', message: 'A matching active or earlier row already exists.' }
        }
        ready.push(item)
        return { number, name: item.name, owner: item.owner, status: item.status, expiry: item.expiry_date, state: 'ready' }
      })
      const now = Date.now()
      for (const [key, draft] of drafts) if (draft.expires <= now) drafts.delete(key)
      requireValue(drafts.size < 50, 'Too many open import previews. Try again when an earlier preview expires.', 'imports_busy', 429)
      const token = ready.length ? randomUUID() : null
      if (token) drafts.set(token, { kind, user: user.id, items: ready, expires: now + lifetime })
      return { token, rows, total: rows.length, ready: ready.length, expiresIn: lifetime / 1000 }
    },
    commit(token, user) {
      const draft = drafts.get(token)
      if (!draft || draft.expires <= Date.now() || draft.user !== user.id) {
        throw new AppError(404, 'preview_unavailable', 'This import preview has expired or is unavailable.')
      }
      let records
      try { records = store.importRows(draft.kind, draft.items, user.id) } catch (error) {
        if (error.code === 'duplicate_asset') {
          drafts.delete(token)
          throw new AppError(409, 'stale_import', 'The portfolio changed after preview. Preview the import again.')
        }
        throw error
      }
      drafts.delete(token)
      return { count: records.length, items: records }
    },
  }
}
