import postgres from 'postgres'
import { Readable } from 'node:stream'
import { createPasskeyApi } from '../vendor/passkey-demo/server/passkey-api.mjs'
import { createRecoveryMailer } from '../vendor/passkey-demo/server/recovery-mail.mjs'
import { createPasskeyStateDocument } from '../lib/passkey-state.mjs'

let sql, ready
export default async function passkeys(req, res) {
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  try {
    const env = process.env
    const origin = env.PASSKEY_ORIGIN || 'https://haxcms-api-key.vercel.app'
    const url = new URL(req.url, origin)
    if (req.headers.host !== new URL(origin).host) { res.statusCode = 403; return res.end(JSON.stringify({ message: 'Open the settings on its primary domain to use passkeys.' })) }
    const connection = env.HAX_PROVIDER_DATABASE_URL || env.HAX_PROVIDER_DATABASE_DATABASE_URL || env.HAX_PROVIDER_DATABASE_POSTGRES_URL || env.DATABASE_URL || env.POSTGRES_URL
    if (!connection) throw new Error('Passkey database is not connected.')
    sql ||= postgres(connection, { ssl: { rejectUnauthorized: true }, max: 2, prepare: false, connect_timeout: 10 })
    ready ||= sql`CREATE TABLE IF NOT EXISTS hax_passkey_state (origin text PRIMARY KEY, state jsonb NOT NULL)`
    await ready
    const result = await sql.begin(async tx => {
      await tx`INSERT INTO hax_passkey_state (origin, state) VALUES (${origin}, ${tx.json({})}) ON CONFLICT DO NOTHING`
      const [{ state }] = await tx`SELECT state FROM hax_passkey_state WHERE origin = ${origin} FOR UPDATE`
      const path = url.searchParams.get('path') || url.pathname.replace(/^\/demo-api\//, '')
      const handler = createPasskeyApi({ ...createPasskeyStateDocument(state), ...createRecoveryMailer(env), origin, rpID: new URL(origin).hostname,
        clientAddress: () => req.headers['x-vercel-forwarded-for'] || req.socket?.remoteAddress })
      const context = {
        path: '/demo-api/' + path, method: req.method, req: req.body === undefined ? req : Readable.from([Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body))]),
        get: name => req.headers[name.toLowerCase()],
        is: type => (req.headers['content-type'] || '').split(';')[0] === type,
        set: (name, value) => res.setHeader(name, value),
        cookies: {
          get: name => (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='))?.slice(name.length + 1),
          set(name, value, options) {
            const cookie = `${name}=${value || ''}; Path=/demo-api; Max-Age=${value ? Math.floor(options.maxAge / 1000) : 0}; HttpOnly; Secure; SameSite=Strict`
            res.setHeader('Set-Cookie', [...(res.getHeader('Set-Cookie') || []), cookie])
          },
        },
        app: { emit: () => {} },
      }
      await handler(context, () => {})
      await tx`UPDATE hax_passkey_state SET state = ${tx.json(state)} WHERE origin = ${origin}`
      return { status: context.status || 200, body: context.body || { message: 'Endpoint not found.' } }
    })
    res.statusCode = result.status
    res.end(JSON.stringify(result.body))
  } catch {
    res.statusCode = 503
    res.end(JSON.stringify({ message: 'Passkey service is temporarily unavailable. Use the demo password or try again.' }))
  }
}
