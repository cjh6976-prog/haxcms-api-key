import test from 'node:test'
import assert from 'node:assert/strict'
import { MockProviderApi } from '../lib/mock-provider-api.js'
import { customDefinition, validateSettings } from '../lib/provider-schema.js'

test('saved secrets are omitted, preserved on omission, and cleared explicitly', () => {
  const api = new MockProviderApi()
  const draft = api.read()
  draft.settings.youtube = { enabled: true, values: { apiKey: 'sample' } }
  const saved = api.save(draft)
  assert.deepEqual(saved.settings.youtube.values, {})
  assert.deepEqual(saved.settings.youtube.configuredSecrets, ['apiKey'])
  const preserved = api.save(saved)
  assert.deepEqual(preserved.settings.youtube.configuredSecrets, ['apiKey'])
  preserved.settings.youtube.enabled = false
  preserved.settings.youtube.values.apiKey = ''
  assert.deepEqual(api.save(preserved).settings.youtube.configuredSecrets, [])
})

test('revision conflict and validation failure leave the saved state intact', () => {
  const api = new MockProviderApi()
  const stale = api.read()
  api.save(api.read())
  assert.throws(() => api.save(stale), /changed/)
  const invalid = api.read()
  invalid.settings.youtube.enabled = true
  assert.throws(() => api.save(invalid), /API key/)
  assert.equal(api.read().settings.youtube.enabled, false)
  assert.equal(api.read().revision, 1)
})

test('custom providers support two credentials and deletion', () => {
  const api = new MockProviderApi()
  const draft = api.read()
  draft.definitions.push(customDefinition('custom-test', 'Test', 'apiKey'))
  draft.settings['custom-test'] = { enabled: true, values: { apiKey: 'one', secondaryApiKey: 'two', endpoint: 'https://example.com/api' } }
  const saved = api.save(draft)
  assert.deepEqual(saved.settings['custom-test'].configuredSecrets, ['apiKey', 'secondaryApiKey'])
  delete saved.settings['custom-test']
  assert.equal(api.save(saved).settings['custom-test'], undefined)
})

test('OAuth definitions validate multiple fields and HTTPS endpoints', () => {
  const definition = customDefinition('custom-oauth', 'OAuth', 'oauth2')
  const settings = { 'custom-oauth': { enabled: true, values: { clientId: 'id', clientSecret: 'secret', authorizationUrl: 'https://example.com/authorize', tokenUrl: 'https://example.com/token', endpoint: 'https://example.com/api' } } }
  assert.equal(validateSettings([definition], settings), null)
  settings['custom-oauth'].values.tokenUrl = 'http://example.com/token'
  assert.match(validateSettings([definition], settings).message, /HTTPS/)
})

test('built-in definitions are reconstructed from the catalog', () => {
  const api = new MockProviderApi()
  const draft = api.read()
  draft.definitions[0].name = 'Tampered'
  draft.definitions[0].fields = []
  assert.equal(api.save(draft).definitions[0].name, 'YouTube')
})
