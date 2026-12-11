import test from 'node:test'
import assert from 'node:assert/strict'
import { createBrowserClient } from '../lib/browser-client.js'

test('key validation rejects invalid keys and distinguishes quota and network failures', async () => {
  const payload = { settings: { youtube: { enabled: true, values: { apiKey: 'invalid-test-key' } } } }
  const invalid = createBrowserClient(undefined, async () => ({ ok: false, status: 400, json: async () => ({ error: { errors: [{ reason: 'keyInvalid' }] } }) }))
  await assert.rejects(invalid.validate(payload), /Invalid YouTube API key/)
  const quota = createBrowserClient(undefined, async () => ({ ok: false, status: 403, json: async () => ({ error: { errors: [{ reason: 'quotaExceeded' }] } }) }))
  await assert.rejects(quota.validate(payload), /quota/)
  const offline = createBrowserClient(undefined, async () => { throw new Error('offline') })
  await assert.rejects(offline.validate(payload), /connection/)
  const valid = createBrowserClient(undefined, async url => {
    assert.equal(new URL(url).pathname, '/youtube/v3/videos')
    return { ok: true }
  })
  await valid.validate(payload)
})

test('browser key survives navigation and searches Google with the actual query', async () => {
  const data = new Map()
  const storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }
  let requested
  const fetchImpl = async url => {
    requested = new URL(url)
    return { ok: true, json: async () => ({ items: [{ id: { videoId: 'abcdefghijk' }, snippet: { title: 'Matching video' } }], pageInfo: { totalResults: 1 } }) }
  }
  const client = createBrowserClient(storage, fetchImpl)
  await assert.rejects(client.searchYouTube('steelers'), /missing/)
  const snapshot = await client.read()
  const payload = { schemaVersion: 1, revision: snapshot.revision, customProviders: [], settings: Object.fromEntries(Object.entries(snapshot.settings).map(([id, item]) => [id, { enabled: item.enabled, values: item.values }])) }
  payload.settings.youtube = { enabled: true, values: { apiKey: 'test-user-key' } }
  const { proof } = await client.authorize('demo-password', payload)
  const saved = await client.save(proof, payload)
  assert.equal(saved.settings.youtube.values.apiKey, undefined)
  const restored = createBrowserClient(storage, fetchImpl)
  const results = await restored.searchYouTube('steelers')
  assert.equal(requested.origin, 'https://www.googleapis.com')
  assert.equal(requested.searchParams.get('key'), 'test-user-key')
  assert.equal(requested.searchParams.get('q'), 'steelers')
  assert.equal(results.items[0].snippet.title, 'Matching video')
})
