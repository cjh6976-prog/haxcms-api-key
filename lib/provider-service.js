import { createHash, randomUUID } from 'node:crypto'
import { MockProviderApi } from './mock-provider-api.js'
import { customDefinition, defaults } from './provider-schema.js'

export const DEMO_PASSWORD = 'demo-password'

function reject(status, message) {
  throw Object.assign(new Error(message), { status })
}

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
}

function keys(value, allowed) {
  return object(value) && Object.keys(value).every(key => allowed.includes(key))
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (object(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  return JSON.stringify(value)
}

function fingerprint(payload) {
  return createHash('sha256').update(canonical(payload)).digest('hex')
}

function parsePayload(payload) {
  if (!keys(payload, ['schemaVersion', 'revision', 'customProviders', 'settings']) || payload.schemaVersion !== 1 ||
      !Number.isSafeInteger(payload.revision) || payload.revision < 0 || !Array.isArray(payload.customProviders) ||
      payload.customProviders.length > 50 || !object(payload.settings)) reject(422, 'Invalid provider configuration.')
  const custom = payload.customProviders.map(item => {
    if (!keys(item, ['id', 'name', 'authType']) || !/^custom-[\w-]+$/.test(item.id) ||
        typeof item.name !== 'string' || !item.name.trim() || item.name.length > 80 ||
        !['apiKey', 'oauth2'].includes(item.authType)) reject(422, 'Invalid custom provider.')
    return customDefinition(item.id, item.name, item.authType)
  })
  const definitions = [...defaults, ...custom]
  if (new Set(definitions.map(item => item.id)).size !== definitions.length ||
      Object.keys(payload.settings).length !== definitions.length) reject(422, 'Provider collections must match.')
  for (const provider of definitions) {
    const setting = payload.settings[provider.id]
    if (!keys(setting, ['enabled', 'values']) || typeof setting.enabled !== 'boolean' ||
        !keys(setting.values, provider.fields.map(field => field.name)) ||
        Object.values(setting.values).some(value => typeof value !== 'string' || value.length > 8192)) {
      reject(422, `Invalid configuration for ${provider.name}.`)
    }
  }
  return { revision: payload.revision, definitions, settings: payload.settings }
}

// Account mode supplies a verified, account-owned store with per-browser proofs.
export class ProviderService {
  constructor({ now = Date.now, sessions = new Map() } = {}) {
    this.now = now
    this.sessions = sessions
    this.transaction = sessions.transaction ? work => sessions.transaction(work) : work => work()
  }

  session(id, create = false) {
    return this.transaction(() => {
      const now = this.now()
      for (const [key, entry] of this.sessions) {
        if (entry.expiresAt <= now) this.sessions.delete(key)
      }
      let session = this.sessions.get(id)
      if (!session && create) {
        if (this.sessions.size >= 500) reject(503, 'Demo is busy. Try again later.')
        id = randomUUID()
        session = { api: new MockProviderApi(), expiresAt: now + 30 * 60_000, proof: null }
        this.sessions.set(id, session)
        session = this.sessions.get(id)
      }
      if (!session) reject(401, 'Demo session expired. Reload settings to start a new session.')
      session.expiresAt = now + 30 * 60_000
      return { id, session }
    })
  }

  authorize(session, { password, payload } = {}) {
    if (password !== DEMO_PASSWORD) reject(403, 'Incorrect demo password.')
    return this.confirm(session, payload)
  }

  confirm(session, payload) {
    return this.transaction(() => {
      parsePayload(payload)
      if (payload.revision !== session.api.read().revision) reject(409, 'Settings changed in another tab. Reload settings before saving.')
      const token = randomUUID()
      const expiresAt = this.now() + 60_000
      session.proof = { token, expiresAt, hash: fingerprint(payload) }
      return { proof: token, expiresAt }
    })
  }

  read(session) {
    return this.transaction(() => session.api.read())
  }

  credential(session, provider, field) {
    return this.transaction(() => session.api.credential(provider, field))
  }

  save(session, { proof, payload } = {}) {
    return this.transaction(() => {
      const authorization = session.proof
      if (!authorization || authorization.token !== proof || authorization.expiresAt <= this.now()) reject(403, 'Save confirmation expired or was already used. Confirm your password again.')
      const parsed = parsePayload(payload)
      if (authorization.hash !== fingerprint(payload)) reject(403, 'Settings changed after confirmation. Confirm your password again.')
      if (payload.revision !== session.api.read().revision) reject(409, 'Settings changed in another tab. Reload settings before saving.')
      // The storage transaction covers the revision check, encrypted write, and proof consumption.
      try {
        const snapshot = session.api.save(parsed)
        session.proof = null
        return snapshot
      } catch (error) {
        if (error.status) throw error
        reject(422, error.message)
      }
    })
  }

}
