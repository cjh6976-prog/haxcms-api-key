import test from 'node:test'
import assert from 'node:assert/strict'
import { createProviderClient, localProviderClient } from '../lib/provider-client.js'
import { MockProviderApi } from '../lib/mock-provider-api.js'
import { validateProviderSnapshot } from '../lib/provider-snapshot.js'

const endpoints = { authentication: '/integration/session', read: '/integration/providers', authorize: '/integration/authorize', save: { url: '/integration/providers', method: 'PATCH' } }
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

test('configured client uses host endpoints, fresh headers, method overrides, and normalized responses', async () => {
  const requests = []
  const snapshot = new MockProviderApi().read()
  let token = 'first-token'
  const client = createProviderClient({
    endpoints, credentials: 'include', headers: () => ({ Authorization: `Bearer ${token}` }),
    normalizeResponse: (operation, response) => response.data,
    fetchImpl: async (url, options) => {
      requests.push({ url, options })
      return json({ data: snapshot })
    },
  })
  assert.deepEqual(await client.read(), snapshot)
  token = 'new-token'
  await client.save('proof', { revision: 0 })
  assert.equal(new URL(requests[0].url).pathname, '/integration/providers')
  assert.equal(requests[0].options.method, 'GET')
  assert.equal(requests[0].options.body, undefined)
  assert.equal(requests[0].options.headers.get('Authorization'), 'Bearer first-token')
  assert.equal(requests[1].options.headers.get('Authorization'), 'Bearer new-token')
  assert.equal(requests[1].options.headers.get('X-Hax-Demo'), null)
  assert.equal(requests[1].options.method, 'PATCH')
  assert.equal(requests[1].options.credentials, 'include')
  assert.deepEqual(JSON.parse(requests[1].options.body), { proof: 'proof', payload: { revision: 0 } })
  assert.equal(client.login, undefined)
  assert.equal(client.logout, undefined)
})

test('configured client rejects invalid setup and preserves server failure status', async () => {
  assert.throws(() => createProviderClient(), /authentication/)
  assert.throws(() => createProviderClient({ endpoints: { ...endpoints, read: {} } }), /read/)
  const client = createProviderClient({ endpoints, fetchImpl: async () => json({ data: { message: 'Revision conflict' } }, 409) })
  await assert.rejects(client.read(), error => error.status === 409 && error.message === 'Revision conflict')
})

test('configured client rejects malformed account and proof responses', async () => {
  const client = createProviderClient({ endpoints, fetchImpl: async () => json({}) })
  await assert.rejects(client.authentication(), /account response/)
  await assert.rejects(client.authorize('password', {}), /save confirmation/)
  const invalidDemo = createProviderClient({ endpoints, fetchImpl: async () => json({ mode: 'demo', authenticated: false }) })
  await assert.rejects(invalidDemo.authentication(), /account response/)
})

test('existing local adapter preserves query routes and correctly encodes search text', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  globalThis.fetch = async (url, options) => {
    const parsed = new URL(url)
    assert.equal(parsed.pathname, '/mock-api')
    assert.equal(parsed.searchParams.get('route'), 'youtube-search')
    assert.equal(parsed.searchParams.get('q'), 'HAX & media')
    assert.equal(parsed.searchParams.get('pageToken'), 'next_page')
    assert.equal(options.headers.get('X-Hax-Demo'), '1')
    return json({ items: [] })
  }
  assert.deepEqual(await localProviderClient.searchYouTube('HAX & media', 'next_page'), { items: [] })
})

test('snapshot validation rejects secret echoes, duplicate IDs, and unsupported fields', () => {
  const snapshot = new MockProviderApi().read()
  assert.deepEqual(validateProviderSnapshot(snapshot), snapshot)
  const leaked = structuredClone(snapshot)
  leaked.settings.youtube.values.apiKey = 'sample-secret'
  assert.throws(() => validateProviderSnapshot(leaked), /unsanitized/)
  const extra = structuredClone(snapshot)
  extra.secretKey = 'sample-secret'
  assert.throws(() => validateProviderSnapshot(extra), /unsanitized/)
  const duplicate = structuredClone(snapshot)
  duplicate.definitions.push(duplicate.definitions[0])
  assert.throws(() => validateProviderSnapshot(duplicate), /invalid/)
  const unsupported = structuredClone(snapshot)
  unsupported.definitions[0].fields[0].type = 'script'
  assert.throws(() => validateProviderSnapshot(unsupported), /invalid/)
})
