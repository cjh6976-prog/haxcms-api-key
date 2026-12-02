import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { HaxAuthentication } from '../lib/hax-authentication.js'
import { PersistentProviderStore } from '../lib/persistent-provider-store.js'
import { ProviderService } from '../lib/provider-service.js'
import { createProviderHandler } from '../lib/provider-handler.js'

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${server.address().port}`
}

async function fixture(t) {
  const tokens = new Map()
  const upstream = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/system/api/v1/session/login') {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const { username, password } = JSON.parse(Buffer.concat(chunks))
      if (!['alice', 'bob', 'outsider'].includes(username) || password !== `password-${username}`) {
        res.statusCode = 401
        return res.end(JSON.stringify({ status: 401 }))
      }
      const jwt = `sample-hax-token-${randomUUID()}`
      tokens.set(jwt, username)
      return res.end(JSON.stringify({ status: 200, jwt }))
    }
    const user = tokens.get(req.headers.authorization?.slice(7))
    res.statusCode = user ? 200 : 401
    res.end(JSON.stringify({ status: res.statusCode, authenticated: Boolean(user), user }))
  })
  const haxUrl = await listen(upstream)
  const directory = mkdtempSync(path.join(tmpdir(), 'hax-account-auth-'))
  const store = new PersistentProviderStore({ directory, key: randomBytes(32) })
  const authentication = new HaxAuthentication({ url: haxUrl, administrators: ['alice', 'bob'] })
  const local = createServer(createProviderHandler(new ProviderService({ sessions: store }), { authentication }))
  const origin = await listen(local)
  t.after(async () => {
    await Promise.all([upstream, local].map(server => new Promise(resolve => server.close(resolve))))
    store.close()
    const relative = path.relative(tmpdir(), directory)
    if (!relative.startsWith('hax-account-auth-') || relative.includes(path.sep)) throw new Error('Unexpected cleanup path')
    rmSync(directory, { recursive: true, force: true })
  })
  async function request(route, { cookie, method = 'GET', body } = {}) {
    const response = await fetch(`${origin}/mock-api?route=${route}`, {
      method, headers: { ...(cookie ? { cookie } : {}), origin, 'Content-Type': 'application/json', 'X-Hax-Demo': '1' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    return { status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0], data: await response.json() }
  }
  const login = (user, cookie) => request('login', { cookie, method: 'POST', body: { username: user, password: `password-${user}` } })
  return { request, login, store, tokens, directory, authentication }
}

function payload(snapshot) {
  return {
    schemaVersion: 1, revision: snapshot.revision, customProviders: [],
    settings: Object.fromEntries(Object.entries(snapshot.settings).map(([id, setting]) => [id, { enabled: setting.enabled, values: setting.values }])),
  }
}

test('HAX mode requires verified permitted accounts and rejects the public demo password', async t => {
  const f = await fixture(t)
  assert.equal((await f.request('providers')).status, 401)
  assert.deepEqual((await f.request('authentication')).data, { mode: 'hax', authenticated: false })
  assert.equal((await f.login('outsider')).status, 403)
  assert.equal((await f.request('login', { method: 'POST', body: { username: 'alice', password: 'demo-password' } })).status, 401)
  const login = await f.login('alice')
  assert.equal(login.status, 200)
  assert.deepEqual(login.data, { mode: 'hax', authenticated: true, user: 'alice' })
  assert.ok(!JSON.stringify(login.data).includes('sample-hax-token'))
  assert.equal((await f.request('providers', { cookie: login.cookie })).status, 200)
})

test('account settings survive sign-out and sign-in while other accounts remain isolated', async t => {
  const f = await fixture(t)
  const alice = await f.login('alice')
  const bob = await f.login('bob')
  const draft = payload((await f.request('providers', { cookie: alice.cookie })).data)
  draft.settings.youtube = { enabled: true, values: { apiKey: 'sample-account-key' } }
  const wrong = await f.request('authorize', { cookie: alice.cookie, method: 'POST', body: { password: 'wrong', payload: draft } })
  assert.equal(wrong.status, 403)
  const authorized = await f.request('authorize', { cookie: alice.cookie, method: 'POST', body: { password: 'password-alice', payload: draft } })
  assert.equal(authorized.status, 200)
  const save = { proof: authorized.data.proof, payload: draft }
  assert.equal((await f.request('providers', { cookie: bob.cookie, method: 'PUT', body: save })).status, 403)
  const saved = await f.request('providers', { cookie: alice.cookie, method: 'PUT', body: save })
  assert.equal(saved.status, 200)
  assert.ok(!JSON.stringify(saved.data).includes('sample-account-key'))
  assert.equal((await f.request('providers', { cookie: bob.cookie })).data.settings.youtube.enabled, false)
  assert.equal((await f.request('logout', { cookie: alice.cookie, method: 'POST', body: {} })).status, 200)
  assert.equal((await f.request('providers', { cookie: alice.cookie })).status, 401)
  const again = await f.login('alice')
  assert.notEqual(again.cookie, alice.cookie)
  assert.equal((await f.request('providers', { cookie: again.cookie })).data.settings.youtube.enabled, true)
  for (const name of readdirSync(f.directory)) {
    const bytes = readFileSync(path.join(f.directory, name))
    for (const secret of ['sample-account-key', 'password-alice', ...f.tokens.keys()]) assert.equal(bytes.includes(Buffer.from(secret)), false)
  }
})

test('logout invalidates outstanding proofs and revoked upstream sessions fail closed', async t => {
  const f = await fixture(t)
  const alice = await f.login('alice')
  const draft = payload((await f.request('providers', { cookie: alice.cookie })).data)
  const auth = await f.request('authorize', { cookie: alice.cookie, method: 'POST', body: { password: 'password-alice', payload: draft } })
  await f.request('logout', { cookie: alice.cookie, method: 'POST', body: {} })
  const again = await f.login('alice')
  assert.equal((await f.request('providers', { cookie: again.cookie, method: 'PUT', body: { proof: auth.data.proof, payload: draft } })).status, 403)
  const rawCookie = again.cookie.split('=')[1]
  f.tokens.delete(f.store.authenticatedSession(rawCookie).jwt)
  assert.equal((await f.request('providers', { cookie: again.cookie })).status, 401)
})

test('upstream identity verification and network errors never grant access', async () => {
  assert.throws(() => new HaxAuthentication({ url: 'http://example.com', administrators: ['alice'] }), /HTTPS/)
  assert.throws(() => new HaxAuthentication({ url: 'https://example.com', administrators: [] }), /ADMINS/)
  const malformed = new HaxAuthentication({ url: 'https://example.com', administrators: ['alice'], fetchImpl: async () => new Response(JSON.stringify({ status: 200, jwt: 'sample' })) })
  await assert.rejects(malformed.login('alice', 'password'), { status: 401 })
  const unavailable = new HaxAuthentication({ url: 'https://example.com', administrators: ['alice'], fetchImpl: async () => { throw new Error('offline') } })
  await assert.rejects(unavailable.login('alice', 'password'), { status: 502 })
})
