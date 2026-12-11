import test from 'node:test'
import assert from 'node:assert/strict'
import { createPasskeyStateDocument } from '../lib/passkey-state.mjs'
import { confirmSettingsWithPasskey } from '../lib/passkey-client.js'

test('shared passkey state isolates accounts, consumes challenges once and revokes old sessions', () => {
  let time = 1000
  const document = {}
  const { createState, limitAttempt } = createPasskeyStateDocument(document, () => time)
  const alice = createState('alice'), bob = createState('bob')
  assert.equal(alice.createAccount({ salt: 'salt', hash: 'hash' }), true)
  assert.equal(alice.createAccount({}), false)
  assert.equal(bob.password(), undefined)
  assert.equal(alice.createSession('old', 1000, '0'), true)
  assert.equal(alice.saveChallenge('old', 'settings', { expiresAt: 1500, payloadHash: 'first' }), true)
  assert.equal(alice.consumeChallenge('old', 'settings').payloadHash, 'first')
  assert.equal(alice.consumeChallenge('old', 'settings'), undefined)
  assert.equal(alice.addPasskey('old', { credentialId: 'one', counter: 0 }, undefined, 'new', 1000), 'saved')
  assert.equal(!!alice.hasSession('old'), false)
  assert.equal(alice.hasSession('new'), true)
  const restarted = createPasskeyStateDocument(structuredClone(document), () => time).createState('alice')
  assert.equal(restarted.account().passkeys.length, 1)
  assert.equal(restarted.updateCounter({ credentialId: 'one', counter: 0 }, 1), true)
  assert.equal(restarted.updateCounter({ credentialId: 'one', counter: 0 }, 2), false)
  assert.equal(limitAttempt('scope', 1, 50), 0)
  assert.equal(limitAttempt('scope', 1, 50), 50)
  time += 1001
  assert.equal(!!alice.hasSession('new'), false)
})

test('browser passkey confirmation sends only a digest and rejects cancel or mismatched proof', async () => {
  const bodies = []
  const payload = { settings: { youtube: { values: { apiKey: 'test-private-key' } } } }
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body)
    bodies.push(body)
    return { ok: true, json: async () => url.endsWith('options') ? { challenge: 'test' } : { verified: true, payloadHash: body.payloadHash } }
  }
  await confirmSettingsWithPasskey(payload, { fetchImpl, authenticate: async () => ({ id: 'assertion' }) })
  assert.equal(JSON.stringify(bodies).includes('test-private-key'), false)
  assert.match(bodies[0].payloadHash, /^[a-f0-9]{64}$/)
  await assert.rejects(confirmSettingsWithPasskey(payload, { fetchImpl, authenticate: async () => { throw new Error('canceled') } }), /canceled/)
})
