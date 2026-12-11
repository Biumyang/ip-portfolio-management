export class AppError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

export function requireValue(condition, message, code = 'invalid_input', status = 400) {
  if (!condition) throw new AppError(status, code, message)
}

export function plainText(value, label, { min = 0, max = 240 } = {}) {
  requireValue(typeof value === 'string', label + ' must be text.')
  const text = value.trim()
  requireValue(text.length >= min && text.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text),
    label + ' must contain ' + min + '–' + max + ' characters.')
  return text
}

export function positiveId(value) {
  const id = Number(value)
  requireValue(/^[1-9][0-9]{0,14}$/.test(String(value)) && Number.isSafeInteger(id), 'Invalid record identifier.')
  return id
}

export function choices(value, allowed, label) {
  requireValue(allowed.includes(value), 'Invalid ' + label + '.')
  return value
}

export function pagination(url, { defaultSize = 10, maxSize = 100 } = {}) {
  const size = positiveId(url.searchParams.get('size') ?? defaultSize)
  const page = positiveId(url.searchParams.get('page') ?? 1)
  requireValue(size <= maxSize && page <= 10000, 'Invalid pagination.')
  return { size, page, offset: (page - 1) * size }
}

export function fileName(value) {
  const name = plainText(value ?? '', 'Filename', { min: 1, max: 160 })
  requireValue(!/[\\/:<>"|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name) && !/^\./.test(name), 'Invalid filename.')
  return name
}

export function escapeLike(value) {
  return value.replace(/[\\%_]/g, '\\$&')
}
