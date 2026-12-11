import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AppError, requireValue } from './errors.mjs'

export const maxUpload = 8 * 1024 * 1024
const headerName = 'x-local-request'
const headers = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
}

function respond(body, { type, status = 200, extra = {} } = {}) {
  return new Response(body, { status, headers: { ...headers, ...(type ? { 'content-type': type } : {}), ...extra } })
}

export function json(data, status = 200, extra) {
  return respond(JSON.stringify(data), { type: 'application/json; charset=utf-8', status, extra })
}

export function download(body, name, type) {
  return respond(body, { type, extra: { 'content-disposition': 'attachment; filename="' + name + '"' } })
}

export async function jsonBody(request) {
  requireValue(/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? ''),
    'Send a JSON request body.', 'invalid_content_type', 415)
  const bytes = await request.arrayBuffer()
  requireValue(bytes.byteLength <= 65536, 'JSON request is too large.', 'too_large', 413)
  let body
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch {
    throw new AppError(400, 'invalid_json', 'The request body is not valid JSON.')
  }
  requireValue(body && typeof body === 'object' && !Array.isArray(body), 'Send a JSON object.')
  return body
}

export async function fileBody(request) {
  requireValue(request.headers.get('content-type') === 'application/octet-stream',
    'Send a binary file.', 'invalid_content_type', 415)
  const data = Buffer.from(await request.arrayBuffer())
  requireValue(data.length && data.length <= maxUpload, 'File must be between 1 byte and 8 MiB.', 'too_large', 413)
  return data
}

function pathMatch(template, pathname) {
  const segments = pathname.split('/')
  const pattern = template.split('/')
  if (segments.length !== pattern.length) return null
  const params = {}
  for (let index = 0; index < segments.length; index++) {
    const segment = pattern[index]
    if (segment.startsWith(':')) {
      if (!segments[index]) return null
      params[segment.slice(1)] = segments[index]
    } else if (segment !== segments[index]) return null
  }
  return params
}

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/ui.js', ['ui.js', 'text/javascript; charset=utf-8']],
  ['/i18n.js', ['i18n.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
])

function errorResponse(error) {
  if (error instanceof AppError) return json({ error: { code: error.code, message: error.message } }, error.status)
  // Input, paths and stack traces are excluded from application logs and responses.
  console.error('An unexpected request error occurred.')
  return json({ error: { code: 'internal_error', message: 'The request could not be completed.' } }, 500)
}

export function createRouter({ port, auth, webRoot }) {
  const endpoints = []
  const origins = ['http://127.0.0.1:' + port, 'http://localhost:' + port]

  function route(method, path, roles, handler) {
    endpoints.push({ method, path, roles, handler })
  }

  route('GET', '/api/meta', null, () => json({ demo: auth.demo, roles: auth.roles }))
  route('GET', '/api/auth/me', [], ({ user }) => json({ user }))
  for (const [path, method] of [['demo', 'enterDemo'], ['login', 'login']]) {
    route('POST', '/api/auth/' + path, null, async ({ request }) => {
      const { user, cookie } = auth[method](await jsonBody(request), request)
      return json({ user }, 200, { 'set-cookie': cookie })
    })
  }
  route('POST', '/api/auth/logout', null, ({ request }) => json({}, 200, { 'set-cookie': auth.revoke(request) }))
  route('GET', '/api/accounts', ['admin'], () => json({ accounts: auth.accounts() }))
  route('POST', '/api/accounts', ['admin'], async ({ request }) => json({ user: auth.addAccount(await jsonBody(request)) }, 201))

  async function dispatch(request) {
    try {
      const url = new URL(request.url)
      requireValue(origins.includes(url.origin), 'Only the configured loopback origin is allowed.', 'invalid_host', 403)
      const origin = request.headers.get('origin')
      requireValue((!origin || origin === url.origin) && request.headers.get('sec-fetch-site') !== 'cross-site',
        'Cross-origin requests are blocked.', 'invalid_origin', 403)
      if (!['GET', 'HEAD'].includes(request.method)) {
        requireValue(request.headers.get(headerName) === '1', 'A local request header is required.', 'invalid_origin', 403)
      }
      for (const endpoint of endpoints) {
        if (request.method !== endpoint.method) continue
        const params = pathMatch(endpoint.path, url.pathname)
        if (!params) continue
        const user = endpoint.roles ? auth.active(request) : null
        if (endpoint.roles && !user) throw new AppError(401, 'unauthenticated', 'Sign in to continue.')
        if (endpoint.roles?.length && !endpoint.roles.includes(user.role)) {
          throw new AppError(403, 'forbidden', 'Your role does not have permission to do this.')
        }
        return await endpoint.handler({ request, params, url, user })
      }
      const asset = assets.get(url.pathname)
      if (['GET', 'HEAD'].includes(request.method) && asset) {
        return respond(request.method === 'HEAD' ? null : await readFile(join(webRoot, asset[0])), { type: asset[1] })
      }
      return errorResponse(new AppError(404, 'not_found', 'The requested resource was not found.'))
    } catch (error) {
      return errorResponse(error)
    }
  }

  return { route, dispatch, origins }
}

async function readIncoming(request) {
  if (Number(request.headers['content-length'] ?? 0) > maxUpload) {
    request.resume()
    throw new AppError(413, 'too_large', 'Request exceeds 8 MiB.')
  }
  const chunks = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > maxUpload) {
      request.resume()
      throw new AppError(413, 'too_large', 'Request exceeds 8 MiB.')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export function httpServer(router) {
  return createServer({ requestTimeout: 20000, headersTimeout: 10000, maxHeaderSize: 8192 }, async (req, res) => {
    let response
    try {
      const base = 'http://' + req.headers.host
      requireValue(router.origins.includes(base) && req.url?.startsWith('/') && !req.url.startsWith('//'),
        'Only the configured loopback origin is allowed.', 'invalid_host', 403)
      const canHaveBody = !['GET', 'HEAD'].includes(req.method)
      if (!canHaveBody) req.resume()
      const body = canHaveBody ? await readIncoming(req) : undefined
      const request = new Request(base + req.url, { method: req.method, headers: req.headers, body })
      response = await router.dispatch(request)
    } catch (error) {
      response = errorResponse(error)
    }
    const body = Buffer.from(await response.arrayBuffer())
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(body)
  })
}

export function configFrom(root, defaults, overrides = {}) {
  const port = Number(overrides.port ?? process.env.PORT ?? defaults.port)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT must be between 1024 and 65535.')
  const mode = process.env.DEMO_MODE ?? 'true'
  if (overrides.demo === undefined && !['true', 'false'].includes(mode)) throw new Error('DEMO_MODE must be true or false.')
  const demo = overrides.demo ?? mode === 'true'
  return {
    root, port, demo,
    file: overrides.file ?? process.env.DATA_FILE ?? (demo ? defaults.demoFile : defaults.privateFile),
    bootstrapUser: overrides.bootstrapUser ?? process.env.BOOTSTRAP_USER,
    bootstrapPassword: overrides.bootstrapPassword ?? process.env.BOOTSTRAP_PASSWORD,
  }
}
