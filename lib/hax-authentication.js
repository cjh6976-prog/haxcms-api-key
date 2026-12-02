function failure(status, message) {
  return Object.assign(new Error(message), { status })
}

export class HaxAuthentication {
  constructor({ url, administrators, fetchImpl = fetch }) {
    const base = new URL(url)
    if (base.username || base.password || base.search || base.hash ||
        (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)))) {
      throw new Error('HAX authentication requires an HTTPS installation URL or a loopback HTTP URL.')
    }
    if (!administrators.length || administrators.some(user => !user.trim())) throw new Error('Configure HAX_PROVIDER_ADMINS with the permitted administrator usernames.')
    this.base = base.href.replace(/\/$/, '')
    this.administrators = administrators
    this.fetch = fetchImpl
  }

  async request(path, options) {
    let response
    try {
      response = await this.fetch(`${this.base}/system/api/v1/${path}`, {
        ...options, redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...options.headers },
      })
    } catch { throw failure(502, 'The configured HAX installation could not be reached.') }
    if (response.status === 429) throw failure(429, 'HAX temporarily limited authentication attempts. Try again later.')
    if ([401, 403].includes(response.status)) throw failure(response.status, 'HAX rejected these credentials or this session.')
    if (!response.ok) throw failure(502, 'HAX could not complete authentication.')
    let data
    try {
      const text = await response.text()
      if (Buffer.byteLength(text) > 64 * 1024) throw new Error('Response too large')
      data = JSON.parse(text)
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid response object')
    }
    catch { throw failure(502, 'HAX returned an invalid authentication response.') }
    return data
  }

  async identity(jwt) {
    const result = await this.request('session', { method: 'GET', headers: { Authorization: `Bearer ${jwt}` } })
    if (result.authenticated !== true || typeof result.user !== 'string' || !result.user) throw failure(401, 'HAX session could not be verified.')
    if (!this.administrators.includes(result.user)) throw failure(403, 'This HAX account is not permitted to manage these provider settings.')
    return { user: result.user, issuer: this.base }
  }

  async login(username, password) {
    if (typeof username !== 'string' || !username.trim() || username.length > 256 ||
        typeof password !== 'string' || !password || password.length > 8192) throw failure(422, 'Enter your HAX username and password.')
    const result = await this.request('session/login', { method: 'POST', body: JSON.stringify({ username, password }) })
    if (typeof result.jwt !== 'string' || !result.jwt || result.jwt.length > 8192) throw failure(502, 'HAX did not return a valid access token.')
    // Identity and permissions come from HAX's validated session response.
    return { ...await this.identity(result.jwt), jwt: result.jwt }
  }
}

export function configuredAuthentication() {
  if (!process.env.HAX_PROVIDER_URL) return null
  return new HaxAuthentication({
    url: process.env.HAX_PROVIDER_URL,
    administrators: (process.env.HAX_PROVIDER_ADMINS || '').split(',').map(value => value.trim()).filter(Boolean),
  })
}
