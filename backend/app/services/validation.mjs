import { domainToASCII } from 'node:url'
import { choices, plainText, requireValue } from '../core/errors.mjs'

export const kinds = ['trademark', 'domain']
export const statuses = ['Draft', 'Filed', 'Examination', 'Published', 'Registered', 'Opposition', 'Rejected', 'Expired', 'Renewed']
export const renewals = ['Unconfirmed', 'Manual', 'Auto-renew enabled', 'Renewal requested', 'Renewed', 'Do not renew']
export const deadlineKinds = ['reminder', 'dispute', 'task']
export const fields = {
  trademark: ['name', 'brand', 'applicant', 'owner', 'jurisdiction', 'nice_classes', 'application_number',
    'registration_number', 'filing_date', 'registration_date', 'expiry_date', 'status'],
  domain: ['name', 'registrar', 'owner', 'registration_date', 'expiry_date', 'renewal_status', 'technical_notes', 'status'],
}

export function key(value) {
  return value.normalize('NFKC').trim().toLowerCase()
}

export function dateValue(value, label, required = false) {
  const date = plainText(value ?? '', label, { min: required ? 1 : 0, max: 10 })
  if (!date) return ''
  const time = Date.parse(date + 'T00:00:00Z')
  requireValue(/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(time) &&
    new Date(time).toISOString().startsWith(date) && date >= '1900-01-01' && date <= '2299-12-31',
  label + ' must be a valid YYYY-MM-DD date.')
  return date
}

function normalizedDomain(value) {
  requireValue(!/[/\\:@#?%\s]/u.test(value), 'Use a domain name without a protocol, port or path.')
  const host = domainToASCII(value).toLowerCase().replace(/\.$/, '')
  requireValue(host.length <= 253 && host.split('.').length >= 2 && /[a-z]/.test(host.split('.').at(-1)) &&
    host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)), 'Enter a valid domain name.')
  return host
}

export function niceClasses(value) {
  if (value === undefined || value === '') return []
  const input = Array.isArray(value) ? value : String(value).split(/[,;，\s]+/u)
  requireValue(input.length <= 45 && input.every((item) => /^(?:[1-9]|[1-3][0-9]|4[0-5])$/.test(String(item))),
    'Nice classes must be whole numbers from 1 to 45.')
  return [...new Set(input.map(Number))].sort((a, b) => a - b)
}

export function assetInput(kind, body) {
  choices(kind, kinds, 'asset type')
  const read = (field, label, max, required = false) => plainText(body[field] ?? '', label, { max, min: required ? 1 : 0 })
  const base = {
    kind,
    name: read('name', kind === 'trademark' ? 'Trademark name' : 'Domain name', kind === 'trademark' ? 160 : 253, true),
    owner: read('owner', 'Owner', 160, true),
    status: choices(body.status || (kind === 'trademark' ? 'Draft' : 'Registered'), statuses, 'status'),
    registration_date: dateValue(body.registration_date, 'Registration date'),
    expiry_date: dateValue(body.expiry_date, 'Expiry date'),
  }
  requireValue(!base.expiry_date || !base.registration_date || base.expiry_date >= base.registration_date,
    'Expiry date cannot precede registration.')
  if (kind === 'domain') {
    base.name = normalizedDomain(base.name)
    return {
      ...base, registrar: read('registrar', 'Registrar', 120, true),
      renewal_status: choices(body.renewal_status || 'Unconfirmed', renewals, 'renewal status'),
      technical_notes: read('technical_notes', 'DNS or technical notes', 3000),
      brand: '', applicant: '', jurisdiction: '', nice_classes: [], application_number: '', registration_number: '', filing_date: '',
    }
  }
  const filing = dateValue(body.filing_date, 'Filing date')
  requireValue(!filing || ((!base.registration_date || base.registration_date >= filing) && (!base.expiry_date || base.expiry_date >= filing)),
    'Registration and expiry cannot precede filing.')
  const jurisdiction = read('jurisdiction', 'Jurisdiction code', 12, true).toUpperCase()
  requireValue(/^[A-Z][A-Z0-9-]{1,11}$/.test(jurisdiction), 'Use a short jurisdiction code, for example HK, EU or WO.')
  return {
    ...base, brand: read('brand', 'Brand', 160), applicant: read('applicant', 'Applicant', 160),
    jurisdiction, nice_classes: niceClasses(body.nice_classes),
    application_number: read('application_number', 'Application number', 80).toUpperCase(),
    registration_number: read('registration_number', 'Registration number', 80).toUpperCase(),
    filing_date: filing, registrar: '', renewal_status: '', technical_notes: '',
  }
}

export function taskInput(body) {
  return {
    title: plainText(body.title, 'Task title', { min: 1, max: 180 }),
    kind: choices(body.kind, deadlineKinds, 'deadline type'),
    due: dateValue(body.due, 'Due date', true),
    note: plainText(body.note ?? '', 'Task note', { max: 1500 }),
  }
}

export function ruleInput(body) {
  const result = {}
  for (const name of ['mark_lead', 'mark_urgent', 'domain_lead', 'domain_urgent']) {
    const value = Number(body[name])
    requireValue(/^\d{1,3}$/.test(String(body[name])) && value >= 1 && value <= 730,
      'Reminder lead time must be 1–730 calendar days.')
    result[name] = value
  }
  requireValue(result.mark_lead > result.mark_urgent && result.domain_lead > result.domain_urgent,
    'Planning reminders must precede urgent reminders.')
  result.zone = plainText(body.zone, 'Time zone', { min: 1, max: 80 })
  try { new Intl.DateTimeFormat('en', { timeZone: result.zone }) } catch {
    requireValue(false, 'Enter a valid IANA time zone, for example Asia/Hong_Kong.')
  }
  result.basis = plainText(body.basis ?? '', 'Planning basis', { max: 500 })
  return result
}

export function revision(value) {
  requireValue(Number.isSafeInteger(value) && value >= 0, 'A valid record revision is required.')
  return value
}
