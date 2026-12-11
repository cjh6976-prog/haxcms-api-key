import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, extname } from 'node:path'
import { createPasskeyApi } from '../vendor/passkey-demo/server/passkey-api.mjs'
import { createPasskeyStateDocument } from '../lib/passkey-state.mjs'
import puppeteer from '../../haxcms-settings-panel/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js'

let api
const publicDirectory = resolve('public')
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost')
    if (url.pathname.startsWith('/demo-api/')) {
      const context = {
        path: url.pathname, method: req.method, req,
        get: name => req.headers[name.toLowerCase()], is: type => req.headers['content-type'] === type,
        set: (name, value) => res.setHeader(name, value),
        cookies: {
          get: name => (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='))?.slice(name.length + 1),
          set: (name, value, options) => res.setHeader('Set-Cookie', [...(res.getHeader('Set-Cookie') || []), `${name}=${value || ''}; Path=/demo-api; Max-Age=${value ? options.maxAge / 1000 : 0}; HttpOnly; SameSite=Strict`]),
        }, app: { emit: (_event, error) => console.error(error.message) },
      }
      await api(context, () => {})
      res.statusCode = context.status || 200
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify(context.body))
    }
    const file = resolve(publicDirectory, '.' + (url.pathname === '/' ? '/index.html' : url.pathname))
    if (!file.startsWith(publicDirectory + '/'.replace('/', '\\')) && !file.startsWith(publicDirectory + '/')) throw new Error('outside public')
    res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.html': 'text/html', '.svg': 'image/svg+xml', '.json': 'application/json' })[extname(file)] || 'application/octet-stream')
    res.end(await readFile(file))
  } catch (error) { res.statusCode = 404; res.end(error.message) }
})
if (!process.env.PASSKEY_TEST_ORIGIN) await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = process.env.PASSKEY_TEST_ORIGIN || `http://localhost:${server.address().port}`
api = createPasskeyApi({ ...createPasskeyStateDocument({}), origin, rpID: 'localhost' })
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true })
try {
  const page = await browser.newPage()
  const cdp = await page.createCDPSession()
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(origin, { waitUntil: 'networkidle2' })
  await page.waitForFunction(() => !!document.querySelector('hax-api-key-settings')?.settings?.youtube)
  const result = await page.evaluate(async () => {
    const settings = document.querySelector('hax-api-key-settings')
    settings.api.validate = async () => {}
    settings.settings = { ...settings.settings, youtube: { enabled: true, values: { apiKey: 'browser-integration-test' }, configuredSecrets: [] } }
    await settings.save({ preventDefault() {} })
    settings.passkeySetupOpen = true
    await settings.updateComplete
    const account = settings.shadowRoot.querySelector('haxcms-passkey-demo')
    const deadline = Date.now() + 20000
    while (!account._ready) {
      if (Date.now() > deadline || account._busy === false) throw new Error(account._notice || 'Passkey service did not become ready')
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    account._username = 'test-' + Date.now()
    account._password = 'test-password'
    account._signup = true
    await account._signIn({ preventDefault() {} })
    if (!account._account) throw new Error(account._error)
    await account._registerPasskey('/passkeys/options', { password: 'test-password' })
    const enrolled = account._account.passkeys.length
    await settings.confirmSave({ preventDefault() {} }, true)
    await settings.updateComplete
    const result = { enrolled, saved: settings.message === 'Provider settings saved.', closed: !settings.shadowRoot.querySelector('#confirm-save').open, configured: settings.settings.youtube.configuredSecrets.includes('apiKey'), message: settings.message }
    const cleaned = await account._request('/passkeys', 'DELETE', { credentialId: account._account.passkeys[0].credentialId, password: 'test-password' })
    await account._request('/session', 'DELETE')
    result.testPasskeyRemoved = cleaned.account.passkeys.length === 0
    return result
  })
  assert.equal(result.enrolled, 1)
  assert.equal(result.saved, true, result.message)
  assert.equal(result.closed, true)
  assert.equal(result.configured, true)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify(result))
} finally { await browser.close(); if (server.listening) server.close() }
