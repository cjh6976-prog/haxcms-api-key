import test from 'node:test'
import assert from 'node:assert/strict'
import { createReviewClient } from '../lib/review-client.js'

function payload(snapshot) {
  return { schemaVersion: 1, revision: snapshot.revision, customProviders: [], settings: Object.fromEntries(Object.entries(snapshot.settings).map(([id, item]) => [id, { enabled: item.enabled, values: item.values }])) }
}

test('review loads all providers, saves sample changes and restores the tab draft', async () => {
  let stored
  const storage = { getItem: () => stored, setItem: (key, value) => { stored = value } }
  const api = createReviewClient(storage)
  const initial = await api.read()
  assert.equal(initial.definitions.length, 6)
  assert.deepEqual(initial.settings.youtube.configuredSecrets, ['apiKey'])
  const draft = payload(initial)
  draft.settings.youtube.values.apiKey = 'sample-replacement'
  const { proof } = await api.authorize('demo-password', draft)
  const saved = await api.save(proof, draft)
  assert.equal(saved.settings.youtube.values.apiKey, undefined)
  assert.equal((await createReviewClient(storage).read()).revision, 1)
  await assert.rejects(api.save(proof, draft))
})

test('review refuses non-sample credentials before storing them', async () => {
  let writes = 0
  const api = createReviewClient({ getItem: () => null, setItem: () => { writes++ } })
  const draft = payload(await api.read())
  draft.settings.youtube.values.apiKey = 'a-non-sample-test-value'
  await assert.rejects(api.authorize('demo-password', draft), /sample credentials only/)
  assert.equal(writes, 0)
})

test('review search supplies a clearly labelled sample result without an external API key', async () => {
  const api = createReviewClient()
  assert.equal((await api.searchYouTube('')).items.length, 0)
  assert.match((await api.searchYouTube('HAX')).items[0].snippet.title, /sample/i)
})
