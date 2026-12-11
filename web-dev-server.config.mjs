import { Readable } from 'node:stream'
import { providerHandler } from './lib/provider-handler.js'
import { createPasskeyApi } from './vendor/passkey-demo/server/passkey-api.mjs'
import { fileURLToPath } from 'node:url'

const localPasskeys = createPasskeyApi({ directory: fileURLToPath(new URL('../.hax-api-key-data/passkeys/', import.meta.url)) })

export function createProviderMiddleware(handler = providerHandler) {
  return async (context, next) => {
    if (context.path !== '/mock-api') return next()
    // The development-server handler owns the private persistent storage adapter.
    const req = Readable.from(context.req)
    req.url = context.req.url
    req.method = context.req.method
    req.headers = context.req.headers
    const headers = {}
    const res = {
      statusCode: 200,
      setHeader: (name, value) => { headers[name] = value },
      end: body => { context.status = res.statusCode; context.body = body },
    }
    await handler(req, res)
    for (const [name, value] of Object.entries(headers)) context.set(name, value)
  }
}

export default {
  port: process.env.PORT ? Number(process.env.PORT) : 8000,
  nodeResolve: { mainFields: ['browser', 'jsnext:main', 'module', 'main'] },
  dedupe: true,
  watch: true,
  middleware: [localPasskeys, createProviderMiddleware()],
}
