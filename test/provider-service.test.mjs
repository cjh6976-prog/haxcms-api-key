import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { ProviderService, DEMO_PASSWORD } from '../lib/provider-service.js'
import { createProviderHandler } from '../lib/provider-handler.js'

function payload(session) {
  const snapshot = session.api.read()
  return {
    schemaVersion: 1, revision: snapshot.revision, customProviders: [],
    settings: Object.fromEntries(Object.entries(snapshot.settings).map(([id, setting]) => [id, { enabled: setting.enabled, values: setting.values }])),
  }
}

test('proof requires demo password and is single-use, session-bound, payload-bound, and time-limited', () => {
  let now = 1000
  const service = new ProviderService({ now: () => now })
  const { session } = service.session(null, true)
  const other = service.session(null, true).session
  const draft = payload(session)
  assert.throws(() => service.authorize(session, { password: 'wrong', payload: draft }), { status: 403 })
  const { proof } = service.authorize(session, { password: DEMO_PASSWORD, payload: draft })
  assert.throws(() => service.save(other, { proof, payload: draft }), { status: 403 })
  const changed = structuredClone(draft)
  changed.settings.youtube.values.apiKey = 'tampered'
  assert.throws(() => service.save(session, { proof, payload: changed }), { status: 403 })
  assert.equal(service.save(session, { proof, payload: draft }).revision, 1)
  assert.throws(() => service.save(session, { proof, payload: draft }), { status: 403 })
  const next = payload(session)
  const expired = service.authorize(session, { password: DEMO_PASSWORD, payload: next })
  now += 60_000
  assert.throws(() => service.save(session, { proof: expired.proof, payload: next }), { status: 403 })
})

test('strict contract rejects unknown fields and stale revisions', () => {
  const service = new ProviderService()
  const { session } = service.session(null, true)
  const draft = payload(session)
  const invalid = structuredClone(draft)
  invalid.settings.youtube.values.extra = 'unknown'
  assert.throws(() => service.authorize(session, { password: DEMO_PASSWORD, payload: invalid }), { status: 422 })
  const { proof } = service.authorize(session, { password: DEMO_PASSWORD, payload: draft })
  service.save(session, { proof, payload: draft })
  assert.throws(() => service.authorize(session, { password: DEMO_PASSWORD, payload: draft }), { status: 409 })
})

test('session expiry does not silently recreate state on a write', () => {
  let now = 0
  const service = new ProviderService({ now: () => now })
  const { id } = service.session(null, true)
  now = 30 * 60_000
  assert.throws(() => service.session(id), { status: 401 })
  assert.notEqual(service.session(id, true).id, id)
})

test('HTTP workflow loads, authorizes, saves, sanitizes, and reloads with isolated cookies', async () => {
  const server = createServer(createProviderHandler(new ProviderService()))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const origin = `http://127.0.0.1:${server.address().port}`
    const base = `${origin}/mock-api?route=`
    const read = await fetch(`${base}providers`)
    assert.equal(read.headers.get('cache-control'), 'no-store')
    const cookie = read.headers.get('set-cookie').split(';')[0]
    const snapshot = await read.json()
    const draft = { schemaVersion: 1, revision: snapshot.revision, customProviders: [], settings: Object.fromEntries(Object.entries(snapshot.settings).map(([id, setting]) => [id, { enabled: setting.enabled, values: setting.values }])) }
    draft.settings.youtube = { enabled: true, values: { apiKey: 'sample-secret' } }
    const headers = { cookie, origin, 'Content-Type': 'application/json', 'X-Hax-Demo': '1' }
    const wrong = await fetch(`${base}authorize`, { method: 'POST', headers, body: JSON.stringify({ password: 'wrong', payload: draft }) })
    assert.equal(wrong.status, 403)
    const auth = await fetch(`${base}authorize`, { method: 'POST', headers, body: JSON.stringify({ password: DEMO_PASSWORD, payload: draft }) })
    assert.equal(auth.status, 200)
    const { proof } = await auth.json()
    const saved = await fetch(`${base}providers`, { method: 'PUT', headers, body: JSON.stringify({ proof, payload: draft }) })
    assert.equal(saved.status, 200)
    assert.ok(!(await saved.text()).includes('sample-secret'))
    const reloaded = await (await fetch(`${base}providers`, { headers: { cookie } })).json()
    assert.equal(reloaded.settings.youtube.enabled, true)
    const isolated = await (await fetch(`${base}providers`)).json()
    assert.equal(isolated.settings.youtube.enabled, false)
    const replay = await fetch(`${base}providers`, { method: 'PUT', headers, body: JSON.stringify({ proof, payload: draft }) })
    assert.equal(replay.status, 403)
    const crossOrigin = await fetch(`${base}authorize`, { method: 'POST', headers: { ...headers, origin: 'https://example.com' }, body: '{}' })
    assert.equal(crossOrigin.status, 403)
    const malformed = await fetch(`${base}authorize`, { method: 'POST', headers, body: '{' })
    assert.equal(malformed.status, 400)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})
