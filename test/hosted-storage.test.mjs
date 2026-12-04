import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { CredentialCipher, HostedProviderService } from '../lib/hosted-provider-service.js'
import { createHostedService } from '../lib/hosted-config.js'

test('hosted encryption rejects substitution, tampering and wrong master keys', () => {
  const cipher = new CredentialCipher(randomBytes(32).toString('base64'))
  const envelope = cipher.seal('account:alice', { key: 'sample-secret' })
  assert.equal(JSON.stringify(envelope).includes('sample-secret'), false)
  assert.deepEqual(cipher.open('account:alice', envelope), { key: 'sample-secret' })
  assert.throws(() => cipher.open('account:bob', envelope))
  assert.throws(() => new CredentialCipher(randomBytes(32).toString('base64')).open('account:alice', envelope))
  assert.throws(() => cipher.open('account:alice', { ...envelope, tag: randomBytes(16).toString('base64') }))
})

test('hosted setup requires real authentication, a database and a valid master key', () => {
  assert.throws(() => createHostedService({}), /authentication/)
  assert.throws(() => createHostedService({ HAX_PROVIDER_URL: 'http://localhost:3010', HAX_PROVIDER_ADMINS: 'admin' }), /public HTTPS/)
  assert.throws(() => createHostedService({ HAX_PROVIDER_URL: 'https://hax.example', HAX_PROVIDER_ADMINS: 'admin' }), /database/)
  assert.throws(() => new CredentialCipher('not-a-master-key'), /32-byte/)
})

function sqlAdapter(database) {
  const sql = async (parts, ...values) => (await database.query(parts.reduce((text, part, index) => text + (index ? `$${index}` : '') + part, ''), values)).rows
  sql.json = value => JSON.stringify(value)
  sql.begin = work => database.transaction(tx => work(sqlAdapter(tx)))
  return sql
}

test('hosted SQL stores encrypted per-account keys with atomic revision and single-use proof checks', async t => {
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(await readFile(new URL('../schema/hosted-storage.sql', import.meta.url), 'utf8'))
  const key = randomBytes(32).toString('base64')
  let now = Date.now()
  const sql = sqlAdapter(db)
  const service = new HostedProviderService(sql, key, () => now)
  const aliceCookie = await service.signIn({ issuer: 'https://hax.example', user: 'alice', jwt: 'sample-alice-token' })
  const alice = await service.authenticatedSession(aliceCookie)
  const snapshot = await service.read(alice)
  const payload = {
    schemaVersion: 1, revision: snapshot.revision, customProviders: [],
    settings: Object.fromEntries(Object.entries(snapshot.settings).map(([id, item]) => [id, { enabled: item.enabled, values: item.values }])),
  }
  payload.settings.youtube = { enabled: true, values: { apiKey: 'sample-alice-private-key' } }
  const { proof } = await service.confirm(alice, payload)
  const bobCookie = await service.signIn({ issuer: 'https://hax.example', user: 'bob', jwt: 'sample-bob-token' })
  const bob = await service.authenticatedSession(bobCookie)
  await assert.rejects(service.save(bob, { proof, payload }), { status: 403 })
  const saved = await service.save(alice, { proof, payload })
  assert.equal(saved.settings.youtube.values.apiKey, undefined)
  assert.deepEqual(saved.settings.youtube.configuredSecrets, ['apiKey'])
  await assert.rejects(service.save(alice, { proof, payload }), { status: 403 })
  await assert.rejects(service.credential(bob, 'youtube', 'apiKey'), { status: 403 })
  const rows = await db.query('SELECT configuration FROM hax_provider_accounts')
  assert.equal(JSON.stringify(rows.rows).includes('sample-alice-private-key'), false)
  const tokens = await db.query('SELECT authentication FROM hax_provider_sessions')
  assert.equal(JSON.stringify(tokens.rows).includes('sample-alice-token'), false)
  const restarted = new HostedProviderService(sql, key, () => now)
  assert.equal(await restarted.credential(alice, 'youtube', 'apiKey'), 'sample-alice-private-key')
  const nextSnapshot = await restarted.read(alice)
  const next = { ...payload, revision: nextSnapshot.revision }
  await assert.rejects(restarted.confirm(alice, payload), { status: 409 })
  await restarted.renewAuthentication(aliceCookie, 'sample-renewed-token')
  assert.equal((await restarted.authenticatedSession(aliceCookie)).jwt, 'sample-renewed-token')
  const confirm = await restarted.confirm(alice, next)
  now += 61000
  await assert.rejects(restarted.save(alice, { proof: confirm.proof, payload: next }), { status: 403 })
  await restarted.signOut(aliceCookie)
  await assert.rejects(restarted.authenticatedSession(aliceCookie), { status: 401 })
  const newCookie = await restarted.signIn({ issuer: 'https://hax.example', user: 'alice', jwt: 'sample-new-token' })
  assert.equal(await restarted.credential(await restarted.authenticatedSession(newCookie), 'youtube', 'apiKey'), 'sample-alice-private-key')
  const otherIssuer = await restarted.signIn({ issuer: 'https://other-hax.example', user: 'alice', jwt: 'sample-other-token' })
  await assert.rejects(restarted.credential(await restarted.authenticatedSession(otherIssuer), 'youtube', 'apiKey'), { status: 403 })
  now += 901000
  await assert.rejects(restarted.authenticatedSession(newCookie), { status: 401 })
  await assert.rejects(new HostedProviderService(sql, randomBytes(32).toString('base64')).read(bob))
})
