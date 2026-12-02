import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import SwaggerParser from '@apidevtools/swagger-parser'
import Ajv from 'ajv'
import Ajv2020 from 'ajv/dist/2020.js'
import { defaults } from '../lib/provider-schema.js'
import { ProviderService, DEMO_PASSWORD } from '../lib/provider-service.js'
import { createProviderHandler } from '../lib/provider-handler.js'

const readJson = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'))

test('OpenAPI document is valid and mock HTTP requests and responses conform', async () => {
  const spec = await SwaggerParser.validate(fileURLToPath(new URL('../docs/openapi.json', import.meta.url)))
  const ajv = new Ajv({ strict: false })
  const schemas = spec.components.schemas
  const conforms = (name, value) => {
    const validate = ajv.compile(schemas[name])
    assert.ok(validate(value), `${name}: ${JSON.stringify(validate.errors)}`)
  }
  const payload = await readJson('../examples/providers-update.json')
  conforms('ProviderUpdate', payload)
  const server = createServer(createProviderHandler(new ProviderService()))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const origin = `http://127.0.0.1:${server.address().port}`
    const url = `${origin}/mock-api`
    const read = await fetch(`${url}?route=providers`)
    assert.equal(read.status, 200)
    conforms('ProviderSnapshot', await read.json())
    const headers = {
      cookie: read.headers.get('set-cookie').split(';')[0],
      origin, 'Content-Type': 'application/json', 'X-Hax-Demo': '1',
    }
    const authorizationRequest = { password: DEMO_PASSWORD, payload }
    conforms('AuthorizeRequest', authorizationRequest)
    const authorized = await fetch(`${url}?route=authorize`, { method: 'POST', headers, body: JSON.stringify(authorizationRequest) })
    assert.equal(authorized.status, 200)
    const authorization = await authorized.json()
    conforms('Authorization', authorization)
    const saveRequest = { proof: authorization.proof, payload }
    conforms('SaveRequest', saveRequest)
    const saved = await fetch(`${url}?route=providers`, { method: 'PUT', headers, body: JSON.stringify(saveRequest) })
    assert.equal(saved.status, 200)
    const snapshot = await saved.json()
    conforms('ProviderSnapshot', snapshot)
    assert.equal(snapshot.settings['custom-multi'].configuredSecrets.length, 2)
    assert.equal(snapshot.settings['custom-oauth'].configuredSecrets[0], 'clientSecret')
    for (const setting of Object.values(snapshot.settings)) {
      for (const field of setting.configuredSecrets) assert.equal(setting.values[field], undefined)
    }
    const replay = await fetch(`${url}?route=providers`, { method: 'PUT', headers, body: JSON.stringify(saveRequest) })
    assert.equal(replay.status, 403)
    conforms('Error', await replay.json())
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
  for (const method of ['get', 'post', 'put']) {
    assert.equal(spec.paths['/mock-api'][method].responses['200'].headers['Cache-Control'].schema.enum[0], 'no-store')
  }
})

test('provider schema accepts the form catalog and rejects unsupported field types', async () => {
  const ajv = new Ajv2020()
  const validate = ajv.compile(await readJson('../schema/provider-definition.schema.json'))
  for (const definition of defaults) assert.ok(validate(definition), JSON.stringify(validate.errors))
  const invalid = structuredClone(defaults[0])
  invalid.fields[0].type = 'script'
  assert.equal(validate(invalid), false)
})

test('storage example conforms and inline credentials are rejected', async () => {
  const ajv = new Ajv2020()
  const validate = ajv.compile(await readJson('../schema/provider-storage.schema.json'))
  const stored = await readJson('../examples/providers-storage.json')
  assert.ok(validate(stored), JSON.stringify(validate.errors))
  const wire = await readJson('../examples/providers-update.json')
  assert.equal(validate(wire), false)
  for (const name of ['apiKey', 'secondaryApiKey', 'clientSecret', 'accessToken', 'refreshToken']) {
    const invalid = structuredClone(stored)
    invalid.settings.youtube.values[name] = 'plaintext-sample'
    assert.equal(validate(invalid), false, `Inline ${name} must be rejected`)
  }
  const invalid = structuredClone(stored)
  invalid.settings.youtube.secretRefs.apiKey = 'plaintext-key'
  assert.equal(validate(invalid), false)
})
