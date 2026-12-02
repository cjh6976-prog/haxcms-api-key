import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { ProviderService } from '../lib/provider-service.js'
import { createProviderHandler } from '../lib/provider-handler.js'
import { buildAppStore, searchYouTube } from '../lib/provider-app-store.js'

test('App Store exposes only saved enabled YouTube with a configured key', () => {
  const snapshot = { revision: 1, settings: { youtube: { enabled: false, configuredSecrets: ['apiKey'] } } }
  assert.deepEqual(buildAppStore(snapshot, 'http://localhost:3004').apps, [])
  snapshot.settings.youtube.enabled = true
  const store = buildAppStore(snapshot, 'http://localhost:3004')
  assert.equal(store.apps[0].details.title, 'YouTube')
  assert.deepEqual(store.apps[0].connection.data, { route: 'youtube-search' })
  assert.equal(store.apps[0].connection.operations.browse.endPoint, 'mock-api')
  snapshot.settings.youtube.configuredSecrets = []
  assert.deepEqual(buildAppStore(snapshot, 'http://localhost:3004').apps, [])
})

test('YouTube broker pins the upstream URL and returns HAX-compatible video results', async () => {
  const params = new URLSearchParams({ q: 'HAX tutorial', pageToken: 'next_page', key: 'browser-key', endpoint: 'https://example.com' })
  const result = await searchYouTube('stored-youtube-key', params, async (url, options) => {
    assert.equal(url.origin, 'https://www.googleapis.com')
    assert.equal(url.pathname, '/youtube/v3/search')
    assert.equal(url.searchParams.get('key'), 'stored-youtube-key')
    assert.equal(url.searchParams.get('q'), 'HAX tutorial')
    assert.equal(url.searchParams.get('pageToken'), 'next_page')
    assert.equal(options.redirect, 'error')
    return new Response(JSON.stringify({ items: [{ id: { videoId: 'M7lc1UVf-VE' }, snippet: { title: 'Example', channelTitle: 'Channel' } }], nextPageToken: 'another_page', pageInfo: { totalResults: 1 } }))
  })
  assert.equal(result.items[0].id.videoId, 'M7lc1UVf-VE')
  assert.equal(result.items[0].snippet.title, 'Example')
  assert.equal(result.nextPageToken, 'another_page')
  assert.ok(!JSON.stringify(result).includes('stored-youtube-key'))
})

test('blank searches avoid requests, sample keys and invalid inputs are rejected, and failures are sanitized', async () => {
  const unexpected = () => { throw new Error('Unexpected fetch') }
  assert.deepEqual((await searchYouTube('sample-youtube-key', new URLSearchParams(), unexpected)).items, [])
  await assert.rejects(searchYouTube('sample-youtube-key', new URLSearchParams({ q: 'HAX' }), unexpected), { status: 422 })
  await assert.rejects(searchYouTube('stored', new URLSearchParams({ q: 'a'.repeat(201) }), unexpected), { status: 422 })
  await assert.rejects(searchYouTube('stored', new URLSearchParams({ q: 'HAX', pageToken: '<invalid>' }), unexpected), { status: 422 })
  await assert.rejects(searchYouTube('stored-secret', new URLSearchParams({ q: 'HAX' }), async () => new Response('stored-secret', { status: 403 })), error => error.status === 502 && !error.message.includes('stored-secret'))
  await assert.rejects(searchYouTube('stored', new URLSearchParams({ q: 'HAX' }), async () => new Response('{}')), { status: 502 })
})

test('HTTP App Store and search share the saved session and disable blocks stale editor requests', async () => {
  const service = new ProviderService()
  const { id, session } = service.session(null, true)
  const initial = session.api.read()
  initial.settings.youtube = { enabled: true, values: { apiKey: 'stored-private-youtube-key' } }
  session.api.save(initial)
  let requests = 0
  const handler = createProviderHandler(service, { authentication: null, youtubeFetch: async url => {
    requests += 1
    assert.equal(url.searchParams.get('key'), 'stored-private-youtube-key')
    return new Response(JSON.stringify({ items: [], pageInfo: { totalResults: 0 } }))
  } })
  const server = createServer(handler)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const origin = `http://127.0.0.1:${server.address().port}`
    const headers = { cookie: `hax-provider-demo=${id}` }
    const appsResponse = await fetch(`${origin}/mock-api?route=app-store`, { headers })
    assert.equal(appsResponse.status, 200)
    const apps = await appsResponse.text()
    assert.ok(apps.includes('YouTube'))
    assert.ok(!apps.includes('stored-private-youtube-key'))
    const found = await fetch(`${origin}/mock-api?route=youtube-search&q=HAX&key=browser-key`, { headers })
    assert.equal(found.status, 200)
    assert.equal(requests, 1)
    const disable = session.api.read()
    disable.settings.youtube.enabled = false
    session.api.save(disable)
    const stale = await fetch(`${origin}/mock-api?route=youtube-search&q=HAX`, { headers })
    assert.equal(stale.status, 403)
    assert.equal(requests, 1)
    const disabled = await (await fetch(`${origin}/mock-api?route=app-store`, { headers })).json()
    assert.equal(disabled.apps.length, 0)
    assert.deepEqual(session.api.read().settings.youtube.configuredSecrets, ['apiKey'])
    const anonymous = await fetch(`${origin}/mock-api?route=youtube-search&q=HAX`)
    assert.equal(anonymous.status, 401)
  } finally { await new Promise(resolve => server.close(resolve)) }
})
