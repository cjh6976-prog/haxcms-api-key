import { DatabaseSync } from 'node:sqlite'
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import Ajv2020 from 'ajv/dist/2020.js'
import { MockProviderApi } from './mock-provider-api.js'
import { customDefinition, defaults } from './provider-schema.js'

const validateConfiguration = new Ajv2020().compile(JSON.parse(readFileSync(new URL('../schema/provider-storage.schema.json', import.meta.url))))

// Configuration, encrypted credential records, revisions, and proof consumption
// share one SQLite transaction, including across development-server processes.
export class PersistentProviderStore {
  constructor({ directory, key }) {
    if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('Storage requires a 32-byte key.')
    this.key = Buffer.from(key)
    this.keyId = createHash('sha256').update(key).digest('hex')
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const filename = path.join(directory, 'providers.sqlite')
    this.db = new DatabaseSync(filename)
    try {
      this.db.exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;
        PRAGMA secure_delete = ON;
        CREATE TABLE IF NOT EXISTS metadata (name TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, proof TEXT,
          configuration TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS credentials (
          ref TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
          nonce BLOB NOT NULL, tag BLOB NOT NULL, ciphertext BLOB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS authenticated_sessions (
          id TEXT PRIMARY KEY,
          owner_id TEXT NOT NULL REFERENCES sessions(id),
          username TEXT NOT NULL, expires_at INTEGER NOT NULL, proof TEXT,
          nonce BLOB NOT NULL, tag BLOB NOT NULL, ciphertext BLOB NOT NULL
        );
      `)
      this.transaction(() => {
        const stored = this.db.prepare('SELECT value FROM metadata WHERE name = ?').get('keyId')
        if (stored && stored.value !== this.keyId) throw new Error('Storage key does not match the existing database. Restore the original key.')
        this.db.prepare('INSERT OR IGNORE INTO metadata (name, value) VALUES (?, ?)').run('keyId', this.keyId)
      })
      if (process.platform !== 'win32') chmodSync(filename, 0o600)
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  transaction(work) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  close() {
    this.db.close()
    this.key.fill(0)
  }

  accountId(issuer, user) {
    return `account-${createHash('sha256').update(JSON.stringify([issuer, user])).digest('hex')}`
  }

  cookieId(cookie) {
    return createHash('sha256').update(cookie).digest('hex')
  }

  sealToken(id, jwt) {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce, { authTagLength: 16 })
    cipher.setAAD(this.context(id, 'authentication', 'jwt', 'hax-access-token'))
    const ciphertext = Buffer.concat([cipher.update(jwt, 'utf8'), cipher.final()])
    return { nonce, tag: cipher.getAuthTag(), ciphertext }
  }

  signIn({ issuer, user, jwt }, previousCookie, now = Date.now()) {
    return this.transaction(() => {
      const owner = this.accountId(issuer, user)
      if (!this.get(owner)) this.set(owner, { expiresAt: Number.MAX_SAFE_INTEGER })
      const cookie = randomBytes(32).toString('base64url')
      const id = this.cookieId(cookie)
      const encrypted = this.sealToken(id, jwt)
      this.db.prepare('DELETE FROM authenticated_sessions WHERE expires_at <= ?').run(now)
      if (previousCookie) this.signOut(previousCookie)
      if (this.db.prepare('SELECT count(*) AS total FROM authenticated_sessions').get().total >= 500) {
        throw Object.assign(new Error('Too many active sessions. Try again later.'), { status: 503 })
      }
      this.db.prepare('INSERT INTO authenticated_sessions (id, owner_id, username, expires_at, nonce, tag, ciphertext) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, owner, user, now + 15 * 60_000, encrypted.nonce, encrypted.tag, encrypted.ciphertext)
      return cookie
    })
  }

  signOut(cookie) {
    if (typeof cookie === 'string') this.db.prepare('DELETE FROM authenticated_sessions WHERE id = ?').run(this.cookieId(cookie))
  }

  authenticatedSession(cookie, now = Date.now()) {
    const id = typeof cookie === 'string' ? this.cookieId(cookie) : ''
    const row = this.db.prepare('SELECT * FROM authenticated_sessions WHERE id = ?').get(id)
    if (!row || row.expires_at <= now) {
      if (row) this.signOut(cookie)
      throw Object.assign(new Error('Sign in to your HAX account to continue.'), { status: 401 })
    }
    const decipher = createDecipheriv('aes-256-gcm', this.key, row.nonce, { authTagLength: 16 })
    decipher.setAAD(this.context(id, 'authentication', 'jwt', 'hax-access-token'))
    decipher.setAuthTag(row.tag)
    const jwt = Buffer.concat([decipher.update(row.ciphertext), decipher.final()]).toString('utf8')
    const store = this
    return {
      user: row.username, jwt, ownerId: row.owner_id,
      api: store.get(row.owner_id).api,
      get proof() { return JSON.parse(store.db.prepare('SELECT proof FROM authenticated_sessions WHERE id = ? AND expires_at > ?').get(id, Date.now())?.proof || null) },
      set proof(value) {
        const result = store.db.prepare('UPDATE authenticated_sessions SET proof = ? WHERE id = ? AND expires_at > ?').run(JSON.stringify(value), id, Date.now())
        if (!result.changes) throw Object.assign(new Error('Sign in to continue.'), { status: 401 })
      },
    }
  }

  renewAuthentication(cookie, jwt) {
    const id = this.cookieId(cookie)
    const encrypted = this.sealToken(id, jwt)
    const result = this.db.prepare('UPDATE authenticated_sessions SET nonce = ?, tag = ?, ciphertext = ?, expires_at = ? WHERE id = ? AND expires_at > ?')
      .run(encrypted.nonce, encrypted.tag, encrypted.ciphertext, Date.now() + 15 * 60_000, id, Date.now())
    if (!result.changes) throw Object.assign(new Error('Sign in to continue.'), { status: 401 })
  }

  get size() {
    return this.db.prepare('SELECT count(*) AS total FROM sessions').get().total
  }

  *[Symbol.iterator]() {
    for (const { id } of this.db.prepare('SELECT id FROM sessions').all()) yield [id, this.get(id)]
  }

  delete(id) {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
  }

  set(id, session) {
    const configuration = {
      schemaVersion: 1, revision: 0, customProviders: [],
      settings: Object.fromEntries(defaults.map(item => [item.id, { enabled: false, values: {}, secretRefs: {} }])),
    }
    this.db.prepare('INSERT INTO sessions (id, expires_at, proof, configuration) VALUES (?, ?, NULL, ?)')
      .run(id, session.expiresAt, JSON.stringify(configuration))
  }

  get(id) {
    if (!this.db.prepare('SELECT id FROM sessions WHERE id = ?').get(id ?? null)) return undefined
    const store = this
    return {
      get expiresAt() { return store.db.prepare('SELECT expires_at FROM sessions WHERE id = ?').get(id).expires_at },
      set expiresAt(value) { store.db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(value, id) },
      get proof() { return JSON.parse(store.db.prepare('SELECT proof FROM sessions WHERE id = ?').get(id).proof) },
      set proof(value) { store.db.prepare('UPDATE sessions SET proof = ? WHERE id = ?').run(JSON.stringify(value), id) },
      api: {
        read: () => store.restore(id).read(),
        credential: (provider, field) => store.restore(id).credential(provider, field),
        save: payload => {
          const api = store.restore(id)
          const result = api.save(payload)
          try { store.persist(id, api.exportState()) }
          catch { throw Object.assign(new Error('Could not persist provider configuration.'), { status: 500 }) }
          return result
        },
      },
    }
  }

  context(id, providerId, field, ref) {
    return Buffer.from(JSON.stringify({ schemaVersion: 1, keyId: this.keyId, id, providerId, field, ref }))
  }

  restore(id) {
    const row = this.db.prepare('SELECT configuration FROM sessions WHERE id = ?').get(id)
    const configuration = JSON.parse(row.configuration)
    if (!validateConfiguration(configuration)) throw new Error('Saved provider configuration is invalid.')
    const definitions = [...structuredClone(defaults), ...configuration.customProviders.map(item => customDefinition(item.id, item.name, item.authType))]
    const settings = {}
    for (const provider of definitions) {
      const saved = configuration.settings[provider.id]
      if (!saved) throw new Error('Saved provider configuration is incomplete.')
      const values = { ...saved.values }
      for (const [field, ref] of Object.entries(saved.secretRefs)) {
        if (!provider.fields.some(item => item.name === field && item.type === 'password')) throw new Error('Saved credential field is invalid.')
        const encrypted = this.db.prepare('SELECT nonce, tag, ciphertext FROM credentials WHERE ref = ? AND session_id = ?').get(ref, id)
        if (!encrypted) throw new Error('Saved credential is unavailable.')
        const decipher = createDecipheriv('aes-256-gcm', this.key, encrypted.nonce, { authTagLength: 16 })
        decipher.setAAD(this.context(id, provider.id, field, ref))
        decipher.setAuthTag(encrypted.tag)
        values[field] = Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]).toString('utf8')
      }
      settings[provider.id] = { enabled: saved.enabled, values }
    }
    return new MockProviderApi({ definitions, settings, revision: configuration.revision })
  }

  persist(id, state) {
    const configuration = {
      schemaVersion: 1, revision: state.revision,
      customProviders: state.definitions.filter(item => !item.builtin).map(({ id, name, authType }) => ({ id, name, authType })),
      settings: {},
    }
    // Called inside the service save transaction. Any failure restores the old
    // configuration, credentials, and still-unused proof through SQLite rollback.
    this.db.prepare('DELETE FROM credentials WHERE session_id = ?').run(id)
    for (const provider of state.definitions) {
      const current = state.settings[provider.id]
      const values = { ...current.values }
      const secretRefs = {}
      for (const field of provider.fields.filter(item => item.type === 'password')) {
        const value = values[field.name]
        delete values[field.name]
        if (!value) continue
        const ref = `secret://${id}/${provider.id}/${field.name}/${randomUUID()}`
        const nonce = randomBytes(12)
        const cipher = createCipheriv('aes-256-gcm', this.key, nonce, { authTagLength: 16 })
        cipher.setAAD(this.context(id, provider.id, field.name, ref))
        const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
        this.db.prepare('INSERT INTO credentials (ref, session_id, nonce, tag, ciphertext) VALUES (?, ?, ?, ?, ?)')
          .run(ref, id, nonce, cipher.getAuthTag(), ciphertext)
        secretRefs[field.name] = ref
      }
      configuration.settings[provider.id] = { enabled: current.enabled, values, secretRefs }
    }
    if (!validateConfiguration(configuration)) throw new Error('Provider configuration could not be stored.')
    this.db.prepare('UPDATE sessions SET configuration = ? WHERE id = ?').run(JSON.stringify(configuration), id)
  }
}
