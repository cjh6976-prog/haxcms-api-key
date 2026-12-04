import { createProviderHandler, providerHandler } from '../lib/provider-handler.js'
import { createHostedService } from '../lib/hosted-config.js'
import { configuredAuthentication } from '../lib/hax-authentication.js'

let handler
export default async function providers(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(`http://${req.headers.host}`).hostname)
  if (loopback && !['production', 'preview'].includes(process.env.VERCEL_ENV) && !process.env.HAX_PROVIDER_DATABASE_URL) return providerHandler(req, res)
  try {
    handler ||= createProviderHandler(createHostedService(), { authentication: configuredAuthentication() })
  } catch {
    res.setHeader('Cache-Control', 'no-store')
    res.statusCode = 503
    return res.end(JSON.stringify({ error: { message: 'Hosted provider settings are not configured. Connect authentication, the database, and the encryption key.' } }))
  }
  return handler(req, res)
}
