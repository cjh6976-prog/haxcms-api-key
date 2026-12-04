import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { MockProviderApi } from './mock-provider-api.js'
import { ProviderService } from './provider-service.js'

const failure = (status, message) => Object.assign(new Error(message), { status })
const digest = value => createHash('sha256').update(value).digest('hex')

// Envelopes are bound to their row and purpose; copying ciphertext to another
// account or substituting an authentication record fails authentication.
export class CredentialCipher {
  constructor(encoded) {
    const key = Buffer.from(encoded || '', 'base64')
    if (key.length !== 32 || key.toString('base64') !== encoded) throw new Error('HAX_PROVIDER_KEY must contain a base64-encoded 32-byte encryption key.')
    this.key = key
    this.keyId = digest(key)
  }
  seal(context, value) {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, nonce)
    cipher.setAAD(Buffer.from(JSON.stringify([1, this.keyId, context])))
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
    return { version: 1, keyId: this.keyId, nonce: nonce.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') }
  }
  open(context, envelope) {
    if (envelope?.version !== 1 || envelope.keyId !== this.keyId) throw new Error('Stored credentials require the original encryption key.')
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(envelope.nonce, 'base64'))
    decipher.setAAD(Buffer.from(JSON.stringify([1, this.keyId, context])))
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'))
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final()]).toString('utf8'))
  }
}

// Each operation rechecks the session and locks both rows. Configuration,
// revision checks and single-use proof consumption commit in one transaction.
export class HostedProviderService {
  constructor(sql, encodedKey, now = Date.now) {
    this.sql = sql
    this.cipher = new CredentialCipher(encodedKey)
    this.now = now
    this.logic = new ProviderService({ now })
    this.sessions = this
  }
  accountId(issuer, user) { return `account-${digest(JSON.stringify([issuer, user]))}` }
  async verifyKey(tx) {
    await tx`INSERT INTO hax_provider_metadata (name, value) VALUES ('keyId', ${this.cipher.keyId}) ON CONFLICT DO NOTHING`
    const [row] = await tx`SELECT value FROM hax_provider_metadata WHERE name = 'keyId'`
    if (row?.value !== this.cipher.keyId) throw new Error('Hosted storage requires its original encryption key.')
  }
  async signIn({ issuer, user, jwt }, previousCookie) {
    const owner = this.accountId(issuer, user)
    const cookie = randomBytes(32).toString('base64url')
    const id = digest(cookie)
    await this.sql.begin(async tx => {
      await this.verifyKey(tx)
      await tx`INSERT INTO hax_provider_accounts (id, configuration) VALUES (${owner}, ${tx.json(this.cipher.seal(`account:${owner}`, new MockProviderApi().exportState()))}) ON CONFLICT DO NOTHING`
      await tx`DELETE FROM hax_provider_sessions WHERE expires_at <= ${this.now()}`
      if (previousCookie) await tx`DELETE FROM hax_provider_sessions WHERE id = ${digest(previousCookie)}`
      await tx`INSERT INTO hax_provider_sessions (id, owner_id, username, expires_at, authentication) VALUES (${id}, ${owner}, ${user}, ${this.now() + 900000}, ${tx.json(this.cipher.seal(`session:${id}`, { jwt, proof: null }))})`
    })
    return cookie
  }
  async signOut(cookie) {
    if (typeof cookie === 'string') await this.sql`DELETE FROM hax_provider_sessions WHERE id = ${digest(cookie)}`
  }
  async withSession(session, operation, write = false) {
    return this.sql.begin(async tx => {
      await this.verifyKey(tx)
      const [row] = await tx`SELECT * FROM hax_provider_sessions WHERE id = ${session.id} AND expires_at > ${this.now()} FOR UPDATE`
      if (!row || (session.ownerId && session.ownerId !== row.owner_id)) throw failure(401, 'Sign in to your HAX account to continue.')
      const [account] = await tx`SELECT configuration FROM hax_provider_accounts WHERE id = ${row.owner_id} FOR UPDATE`
      if (!account) throw new Error('Account configuration is unavailable.')
      const authentication = this.cipher.open(`session:${row.id}`, row.authentication)
      const api = new MockProviderApi(this.cipher.open(`account:${row.owner_id}`, account.configuration))
      const current = { api, proof: authentication.proof, user: row.username, ownerId: row.owner_id, jwt: authentication.jwt, id: row.id, expiresAt: Number(row.expires_at) }
      const result = await operation(current)
      if (write) {
        await tx`UPDATE hax_provider_accounts SET configuration = ${tx.json(this.cipher.seal(`account:${row.owner_id}`, api.exportState()))} WHERE id = ${row.owner_id}`
        await tx`UPDATE hax_provider_sessions SET authentication = ${tx.json(this.cipher.seal(`session:${row.id}`, { jwt: current.jwt, proof: current.proof }))}, expires_at = ${current.expiresAt} WHERE id = ${row.id}`
      }
      return result
    })
  }
  authenticatedSession(cookie) {
    if (typeof cookie !== 'string' || !cookie) throw failure(401, 'Sign in to your HAX account to continue.')
    return this.withSession({ id: digest(cookie) }, current => ({ id: current.id, user: current.user, ownerId: current.ownerId, jwt: current.jwt }))
  }
  async renewAuthentication(cookie, jwt) {
    await this.withSession({ id: digest(cookie) }, current => {
      current.jwt = jwt
      current.expiresAt = this.now() + 900000
    }, true)
  }
  read(session) { return this.withSession(session, current => this.logic.read(current)) }
  credential(session, provider, field) { return this.withSession(session, current => this.logic.credential(current, provider, field)) }
  confirm(session, payload) { return this.withSession(session, current => this.logic.confirm(current, payload), true) }
  save(session, body) { return this.withSession(session, current => this.logic.save(current, body), true) }
}
