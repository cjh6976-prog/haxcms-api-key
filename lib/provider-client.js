import { validateProviderSnapshot, validateAuthenticationState } from './provider-snapshot.js'

const methods = { authentication: 'GET', login: 'POST', logout: 'POST', read: 'GET', authorize: 'POST', save: 'PUT', searchYouTube: 'GET' }

export function createProviderClient({ endpoints, headers = {}, credentials = 'same-origin', fetchImpl = (...args) => globalThis.fetch(...args), normalizeResponse = (operation, data) => data } = {}) {
  for (const operation of ['authentication', 'read', 'authorize', 'save']) {
    if (!endpoints?.[operation]) throw new Error(`Configure the ${operation} API endpoint.`)
  }
  const routes = {}
  for (const [operation, endpoint] of Object.entries(endpoints)) {
    const descriptor = typeof endpoint === 'string' ? { url: endpoint } : endpoint
    if (!descriptor || typeof descriptor.url !== 'string' || !descriptor.url.trim() ||
        (descriptor.method && !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(descriptor.method))) throw new Error(`Invalid ${operation} API endpoint.`)
    routes[operation] = { ...descriptor }
  }
  if (!['same-origin', 'include', 'omit'].includes(credentials)) throw new Error('Invalid fetch credentials option.')

  async function request(operation, body, params = {}) {
    const descriptor = routes[operation]
    const url = new URL(descriptor.url, globalThis.document?.baseURI || globalThis.location?.href || 'http://localhost/')
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
    const requestHeaders = new Headers(typeof headers === 'function' ? await headers(operation) : headers)
    if (body !== undefined && !requestHeaders.has('Content-Type')) requestHeaders.set('Content-Type', 'application/json')
    requestHeaders.set('Accept', 'application/json')
    const response = await fetchImpl(url.href, {
      method: descriptor.method || methods[operation], credentials, cache: 'no-store', headers: requestHeaders,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    let data
    try { data = await response.json() }
    catch { throw new Error('The provider API returned an invalid JSON response.') }
    if (!response.ok) throw Object.assign(new Error(data?.error?.message || data?.data?.message || data?.message || 'Provider request failed.'), { status: response.status })
    data = await normalizeResponse(operation, data)
    if (operation === 'read' || operation === 'save') return validateProviderSnapshot(data)
    if (operation === 'authorize' && (typeof data?.proof !== 'string' || !data.proof || !Number.isSafeInteger(data.expiresAt))) throw new Error('The provider API returned an invalid save confirmation.')
    if (['authentication', 'login', 'logout'].includes(operation)) return validateAuthenticationState(data)
    return data
  }

  const client = {
    authentication: () => request('authentication'),
    read: () => request('read'),
    authorize: (password, payload) => request('authorize', { password, payload }),
    save: (proof, payload) => request('save', { proof, payload }),
  }
  if (endpoints.login) client.login = (username, password) => request('login', { username, password })
  if (endpoints.logout) client.logout = () => request('logout', {})
  if (endpoints.searchYouTube) client.searchYouTube = (q, pageToken = '') => request('searchYouTube', undefined, { q, pageToken })
  return client
}

// Explicit local-development adapter. Embedding hosts configure their own client.
export const localProviderClient = createProviderClient({
  endpoints: {
    authentication: '/mock-api?route=authentication', login: '/mock-api?route=login', logout: '/mock-api?route=logout',
    read: '/mock-api?route=providers', authorize: '/mock-api?route=authorize', save: '/mock-api?route=providers',
    searchYouTube: '/mock-api?route=youtube-search',
  },
  headers: { 'X-Hax-Demo': '1' },
})

// Preserve existing callers of the local adapter.
export const providerClient = localProviderClient
