import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { PersistentProviderStore } from '../lib/persistent-provider-store.js'
import { ProviderService, DEMO_PASSWORD } from '../lib/provider-service.js'
import { customDefinition } from '../lib/provider-schema.js'

function fixture(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'hax-provider-storage-'))
  const key = randomBytes(32)
  const stores = new Set()
  const open = () => {
    const store = new PersistentProviderStore({ directory, key })
    stores.add(store)
    return store
  }
  const close = store => { store.close(); stores.delete(store) }
  t.after(() => {
    for (const store of stores) store.close()
    const relative = path.relative(tmpdir(), directory)
    if (!relative.startsWith('hax-provider-storage-') || relative.includes(path.sep)) throw new Error('Unexpected cleanup path')
    rmSync(directory, { recursive: true, force: true })
  })
  return { directory, key, open, close }
}

function draft(service, session) {
  const snapshot = service.read(session)
  return {
    schemaVersion: 1, revision: snapshot.revision,
    customProviders: snapshot.definitions.filter(item => !item.builtin).map(({ id, name, authType }) => ({ id, name, authType })),
    settings: Object.fromEntries(Object.entries(snapshot.settings).map(([id, setting]) => [id, { enabled: setting.enabled, values: setting.values }])),
  }
}

function save(service, session, payload) {
  const { proof } = service.authorize(session, { password: DEMO_PASSWORD, payload })
  return service.save(session, { proof, payload })
}

test('restart restores configuration and credentials without plaintext on disk or in reads', t => {
  const f = fixture(t)
  let store = f.open()
  let service = new ProviderService({ sessions: store })
  const { id, session } = service.session(null, true)
  const payload = draft(service, session)
  const secret = 'sample-unique-secret-for-disk-check'
  payload.settings.youtube = { enabled: true, values: { apiKey: secret } }
  save(service, session, payload)
  f.close(store)
  for (const name of readdirSync(f.directory)) {
    assert.equal(readFileSync(path.join(f.directory, name)).includes(Buffer.from(secret)), false)
  }
  store = f.open()
  service = new ProviderService({ sessions: store })
  const restored = service.session(id).session
  const snapshot = service.read(restored)
  assert.equal(snapshot.revision, 1)
  assert.equal(snapshot.settings.youtube.enabled, true)
  assert.deepEqual(snapshot.settings.youtube.configuredSecrets, ['apiKey'])
  assert.ok(!JSON.stringify(snapshot).includes(secret))
  // Omitting the credential must preserve and decrypt the existing value.
  save(service, restored, draft(service, restored))
  assert.deepEqual(service.read(restored).settings.youtube.configuredSecrets, ['apiKey'])
})

test('credential clearing and custom provider deletion remove encrypted records', t => {
  const store = fixture(t).open()
  const service = new ProviderService({ sessions: store })
  const { session } = service.session(null, true)
  const payload = draft(service, session)
  payload.settings.youtube = { enabled: true, values: { apiKey: 'sample-youtube' } }
  payload.customProviders.push({ id: 'custom-two', name: 'Two keys', authType: 'apiKey' })
  payload.settings['custom-two'] = { enabled: true, values: { apiKey: 'sample-one', secondaryApiKey: 'sample-two', endpoint: 'https://example.com/api' } }
  save(service, session, payload)
  assert.equal(store.db.prepare('SELECT count(*) AS total FROM credentials').get().total, 3)
  const cleared = draft(service, session)
  cleared.settings.youtube = { enabled: false, values: { apiKey: '' } }
  cleared.customProviders = []
  delete cleared.settings['custom-two']
  save(service, session, cleared)
  assert.equal(store.db.prepare('SELECT count(*) AS total FROM credentials').get().total, 0)
  assert.equal(service.read(session).settings['custom-two'], undefined)
})

test('failed persistence rolls back configuration, credentials, revision, and proof consumption', t => {
  const store = fixture(t).open()
  const service = new ProviderService({ sessions: store })
  const { session } = service.session(null, true)
  const payload = draft(service, session)
  payload.settings.youtube = { enabled: true, values: { apiKey: 'sample-transaction' } }
  const { proof } = service.authorize(session, { password: DEMO_PASSWORD, payload })
  const persist = store.persist.bind(store)
  store.persist = (...args) => { persist(...args); throw new Error('Injected disk failure') }
  assert.throws(() => service.save(session, { proof, payload }), { status: 500 })
  assert.equal(service.read(session).revision, 0)
  assert.equal(service.read(session).settings.youtube.enabled, false)
  assert.equal(store.db.prepare('SELECT count(*) AS total FROM credentials').get().total, 0)
  store.persist = persist
  assert.equal(service.save(session, { proof, payload }).revision, 1)
})

test('separate connections share revision checks and single-use proofs across restart', t => {
  const f = fixture(t)
  const firstStore = f.open()
  const first = new ProviderService({ sessions: firstStore })
  const { id, session } = first.session(null, true)
  const payload = draft(first, session)
  const { proof } = first.authorize(session, { password: DEMO_PASSWORD, payload })
  const second = new ProviderService({ sessions: f.open() })
  const secondSession = second.session(id).session
  assert.equal(second.save(secondSession, { proof, payload }).revision, 1)
  assert.throws(() => first.save(session, { proof, payload }), { status: 403 })
  assert.throws(() => first.authorize(session, { password: DEMO_PASSWORD, payload }), { status: 409 })
  assert.equal(first.read(session).revision, 1)
})

test('wrong key and modified ciphertext fail without resetting saved configuration', t => {
  const f = fixture(t)
  let store = f.open()
  let service = new ProviderService({ sessions: store })
  const { id, session } = service.session(null, true)
  const payload = draft(service, session)
  payload.settings.youtube = { enabled: true, values: { apiKey: 'sample-integrity' } }
  save(service, session, payload)
  f.close(store)
  assert.throws(() => new PersistentProviderStore({ directory: f.directory, key: randomBytes(32) }), /key does not match/)
  store = f.open()
  service = new ProviderService({ sessions: store })
  assert.equal(service.read(service.session(id).session).revision, 1)
  store.db.prepare('UPDATE credentials SET tag = ?').run(randomBytes(16))
  assert.throws(() => service.read(service.session(id).session))
  assert.equal(JSON.parse(store.db.prepare('SELECT configuration FROM sessions WHERE id = ?').get(id).configuration).revision, 1)
})

test('ciphertext is bound to its credential identity', t => {
  const store = fixture(t).open()
  const service = new ProviderService({ sessions: store })
  const { session } = service.session(null, true)
  const payload = draft(service, session)
  const definition = customDefinition('custom-swap', 'Two keys', 'apiKey')
  payload.customProviders.push({ id: definition.id, name: definition.name, authType: definition.authType })
  payload.settings[definition.id] = { enabled: true, values: { apiKey: 'sample-primary', secondaryApiKey: 'sample-secondary', endpoint: 'https://example.com/api' } }
  save(service, session, payload)
  const [one, two] = store.db.prepare('SELECT * FROM credentials').all()
  store.db.prepare('UPDATE credentials SET nonce = ?, tag = ?, ciphertext = ? WHERE ref = ?').run(one.nonce, one.tag, one.ciphertext, two.ref)
  assert.throws(() => service.read(session))
})

test('account ownership and encrypted HAX tokens survive restart and expired sessions retain settings', t => {
  const f = fixture(t)
  let store = f.open()
  const identity = { issuer: 'https://example.com/hax', user: 'alice', jwt: 'sample-persisted-hax-token' }
  const cookie = store.signIn(identity)
  let session = store.authenticatedSession(cookie)
  let service = new ProviderService({ sessions: store })
  const update = draft(service, session)
  update.settings.youtube = { enabled: true, values: { apiKey: 'sample-account-persisted' } }
  const { proof } = service.confirm(session, update)
  service.save(session, { proof, payload: update })
  f.close(store)
  store = f.open()
  service = new ProviderService({ sessions: store })
  session = store.authenticatedSession(cookie)
  assert.equal(session.jwt, identity.jwt)
  assert.equal(service.read(session).settings.youtube.enabled, true)
  store.db.prepare('UPDATE authenticated_sessions SET expires_at = 0').run()
  assert.throws(() => store.authenticatedSession(cookie), { status: 401 })
  const nextCookie = store.signIn(identity)
  assert.notEqual(nextCookie, cookie)
  assert.equal(service.read(store.authenticatedSession(nextCookie)).settings.youtube.enabled, true)
  const otherInstallation = store.signIn({ ...identity, issuer: 'https://example.com/another-hax' })
  assert.equal(service.read(store.authenticatedSession(otherInstallation)).settings.youtube.enabled, false)
})

test('HTTP state survives a process restart and concurrent processes cannot reuse a proof', { timeout: 20000 }, async t => {
  const f = fixture(t)
  async function start() {
    const child = fork(fileURLToPath(new URL('./helpers/persistent-server.mjs', import.meta.url)), {
      env: { ...process.env, HAX_PROVIDER_DATA_DIR: f.directory, HAX_PROVIDER_KEY: f.key.toString('base64') },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true,
    })
    t.after(() => { if (child.exitCode === null) child.kill() })
    const port = await new Promise((resolve, reject) => {
      child.once('message', message => resolve(message.port))
      child.once('error', reject)
      child.once('exit', code => reject(new Error(`Storage test server exited with code ${code}`)))
    })
    return { child, origin: `http://127.0.0.1:${port}` }
  }
  const first = await start()
  const read = await fetch(`${first.origin}/mock-api?route=providers`)
  assert.equal(read.status, 200)
  const cookie = read.headers.get('set-cookie').split(';')[0]
  const snapshot = await read.json()
  const payload = {
    schemaVersion: 1, revision: snapshot.revision, customProviders: [],
    settings: Object.fromEntries(Object.entries(snapshot.settings).map(([id, setting]) => [id, { enabled: setting.enabled, values: setting.values }])),
  }
  payload.settings.youtube = { enabled: true, values: { apiKey: 'sample-process-restart' } }
  const request = async (server, method, route, body) => fetch(`${server.origin}/mock-api?route=${route}`, {
    method, headers: { cookie, origin: server.origin, 'Content-Type': 'application/json', 'X-Hax-Demo': '1' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const authorization = await request(first, 'POST', 'authorize', { password: DEMO_PASSWORD, payload })
  const { proof } = await authorization.json()
  assert.equal((await request(first, 'PUT', 'providers', { proof, payload })).status, 200)
  await new Promise(resolve => { first.child.once('exit', resolve); first.child.send('stop') })
  const second = await start()
  const restored = await (await request(second, 'GET', 'providers')).json()
  assert.equal(restored.settings.youtube.enabled, true)
  assert.deepEqual(restored.settings.youtube.configuredSecrets, ['apiKey'])
  const next = { ...payload, revision: restored.revision, settings: Object.fromEntries(Object.entries(restored.settings).map(([id, setting]) => [id, { enabled: setting.enabled, values: setting.values }])) }
  const nextProof = await (await request(second, 'POST', 'authorize', { password: DEMO_PASSWORD, payload: next })).json()
  const third = await start()
  const responses = await Promise.all([second, third].map(server => request(server, 'PUT', 'providers', { proof: nextProof.proof, payload: next })))
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 403])
  for (const server of [second, third]) {
    await new Promise(resolve => { server.child.once('exit', resolve); server.child.send('stop') })
  }
})
