import { ProviderService } from './provider-service.js'
import { PersistentProviderStore } from './persistent-provider-store.js'
import { dataDirectory, readStorageKey } from './storage-config.js'
import { configuredAuthentication } from './hax-authentication.js'
import { buildAppStore, searchYouTube } from './provider-app-store.js'

let service
async function defaultService() {
  if (!service && (['production', 'preview'].includes(process.env.VERCEL_ENV) || process.env.HAX_PROVIDER_DATABASE_URL)) {
    const { createHostedService } = await import('./hosted-config.js')
    service ||= createHostedService()
  }
  if (!service) service = new ProviderService({ sessions: new PersistentProviderStore({ directory: dataDirectory, key: readStorageKey() }) })
  return service
}
const cookieName = 'hax-provider-demo'

async function readBody(req) {
  if (req.body !== undefined) {
    if (Buffer.byteLength(typeof req.body === 'string' ? req.body : JSON.stringify(req.body)) > 128 * 1024) {
      throw Object.assign(new Error('Request is too large.'), { status: 413 })
    }
    return typeof req.body === 'string' ? JSON.parse(req.body) : req.body
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 128 * 1024) throw Object.assign(new Error('Request is too large.'), { status: 413 })
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function cookieValue(req, name) {
  const value = (req.headers.cookie || '').split(';').map(item => item.trim()).find(item => item.startsWith(`${name}=`))
  return value?.slice(name.length + 1)
}

function setCookie(req, res, name, value, age) {
  res.setHeader('Set-Cookie', `${name}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`)
}

export function createProviderHandler(store, { authentication, youtubeFetch = fetch } = {}) {
  let auth = authentication
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const send = result => { res.statusCode = 200; res.end(JSON.stringify(result)) }
    try {
      if (auth === undefined) auth = configuredAuthentication()
      const hostname = new URL(`http://${req.headers.host || ''}`).hostname
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
      if (!auth && !local) throw Object.assign(new Error('Local demo mode is unavailable on public hosts. Configure HAX account authentication.'), { status: 403 })
      if (!local && !req.socket?.encrypted && req.headers['x-forwarded-proto'] !== 'https') throw Object.assign(new Error('HTTPS is required for provider settings.'), { status: 403 })
      if (req.headers['sec-fetch-site'] === 'cross-site') throw Object.assign(new Error('Use the settings page from the same origin.'), { status: 403 })
      const url = new URL(req.url, 'http://localhost')
      const route = url.searchParams.get('route') || 'providers'
      const read = route === 'providers' && req.method === 'GET'
      const appStore = route === 'app-store' && req.method === 'GET'
      const youtubeSearch = route === 'youtube-search' && req.method === 'GET'
      const authorize = route === 'authorize' && req.method === 'POST'
      const save = route === 'providers' && req.method === 'PUT'
      const info = route === 'authentication' && req.method === 'GET'
      const login = route === 'login' && req.method === 'POST'
      const logout = route === 'logout' && req.method === 'POST'
      if (!read && !appStore && !youtubeSearch && !authorize && !save && !info && !login && !logout) {
        res.setHeader('Allow', ['authorize', 'login', 'logout'].includes(route) ? 'POST' : 'GET, PUT')
        throw Object.assign(new Error('Method or route is unsupported.'), { status: 405 })
      }
      if (req.method !== 'GET') {
        const sameOrigin = req.headers.origin && (new URL(req.headers.origin).host === req.headers.host || req.headers['sec-fetch-site'] === 'same-origin')
        if (!sameOrigin || req.headers['x-hax-demo'] !== '1') throw Object.assign(new Error('Use the settings page from the same origin.'), { status: 403 })
        if (!req.headers['content-type']?.startsWith('application/json')) throw Object.assign(new Error('Send JSON configuration.'), { status: 415 })
      }
      const body = req.method === 'GET' ? null : await readBody(req)
      if (req.method !== 'GET' && (!body || typeof body !== 'object' || Array.isArray(body))) throw Object.assign(new Error('Send a JSON object.'), { status: 422 })
      if (info && !auth) return send({ mode: 'demo', authenticated: true, user: 'Demo' })
      const backend = store || await defaultService()
      const mediaOperation = async session => {
        if (appStore) {
          const host = req.headers['x-forwarded-host'] || req.headers.host
          const protocol = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
          return buildAppStore(await backend.read(session), `${protocol}://${host}`)
        }
        return searchYouTube(await backend.credential(session, 'youtube', 'apiKey'), url.searchParams, youtubeFetch)
      }
      if (auth) {
        const name = 'hax-provider-session'
        const cookie = cookieValue(req, name)
        if (login) {
          const identity = await auth.login(body.username, body.password)
          const nextCookie = await backend.sessions.signIn(identity, cookie)
          setCookie(req, res, name, nextCookie, 900)
          return send({ mode: 'hax', authenticated: true, user: identity.user })
        }
        if (logout) {
          await backend.sessions.signOut(cookie)
          setCookie(req, res, name, '', 0)
          return send({ mode: 'hax', authenticated: false })
        }
        let session
        try {
          session = await backend.sessions.authenticatedSession(cookie)
          const identity = await auth.identity(session.jwt)
          if (identity.user !== session.user || backend.sessions.accountId(identity.issuer, identity.user) !== session.ownerId) throw Object.assign(new Error('HAX session identity changed. Sign in again.'), { status: 401 })
        } catch (error) {
          if (error.status === 401) await backend.sessions.signOut(cookie)
          if (info && error.status === 401) return send({ mode: 'hax', authenticated: false })
          throw error
        }
        if (info) return send({ mode: 'hax', authenticated: true, user: session.user })
        if (read) return send(await backend.read(session))
        if (appStore || youtubeSearch) return send(await mediaOperation(session))
        if (authorize) {
          let confirmed
          try { confirmed = await auth.login(session.user, body.password) }
          catch (error) {
            if (error.status === 401) error.status = 403
            throw error
          }
          if (confirmed.user !== session.user) throw Object.assign(new Error('Password confirmation did not match this account.'), { status: 403 })
          await backend.sessions.renewAuthentication(cookie, confirmed.jwt)
          setCookie(req, res, name, cookie, 900)
          return send(await backend.confirm(session, body.payload))
        }
        return send(await backend.save(session, body))
      }
      if (login || logout) throw Object.assign(new Error('Configure a HAX installation to use account sign-in.'), { status: 422 })
      const { id, session } = backend.session(cookieValue(req, cookieName), read || appStore)
      setCookie(req, res, cookieName, id, 1800)
      if (appStore || youtubeSearch) return send(await mediaOperation(session))
      return send(read ? backend.read(session) : authorize ? backend.authorize(session, body) : backend.save(session, body))
    } catch (error) {
      res.statusCode = error.status || (error instanceof SyntaxError ? 400 : 500)
      const message = res.statusCode === 500 ? 'Could not complete the settings request.' : error instanceof SyntaxError ? 'Invalid JSON request.' : error.message
      res.end(JSON.stringify({ error: { message } }))
    }
  }
}

export const providerHandler = createProviderHandler()
