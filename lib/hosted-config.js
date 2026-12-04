import postgres from 'postgres'
import { HostedProviderService } from './hosted-provider-service.js'

export function createHostedService(env = process.env) {
  if (!env.HAX_PROVIDER_URL || !env.HAX_PROVIDER_ADMINS) throw new Error('Hosted storage requires HAX account authentication.')
  const identity = new URL(env.HAX_PROVIDER_URL)
  if (identity.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(identity.hostname)) throw new Error('Hosted storage requires a public HTTPS HAX authentication service.')
  const connection = env.HAX_PROVIDER_DATABASE_URL || env.HAX_PROVIDER_DATABASE_DATABASE_URL || env.HAX_PROVIDER_DATABASE_POSTGRES_URL || env.DATABASE_URL || env.POSTGRES_URL
  if (!connection) throw new Error('Connect a Postgres database before enabling hosted provider storage.')
  const url = new URL(connection)
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Hosted storage requires a Postgres connection string.')
  // Never log the connection string or relax certificate verification.
  const sql = postgres(connection, { ssl: { rejectUnauthorized: true }, max: 2, prepare: false, connect_timeout: 10, idle_timeout: 20 })
  return new HostedProviderService(sql, env.HAX_PROVIDER_KEY)
}
