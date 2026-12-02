import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const workspace = fileURLToPath(new URL('../../', import.meta.url))
const webRoot = fileURLToPath(new URL('../', import.meta.url))

export const dataDirectory = process.env.HAX_PROVIDER_DATA_DIR || path.join(workspace, '.hax-api-key-data')
export const keyFile = process.env.HAX_PROVIDER_KEY_FILE || path.join(workspace, '.hax-api-key-keys', 'master.key')

for (const location of [dataDirectory, keyFile]) {
  const relative = path.relative(webRoot, path.resolve(location))
  if (!relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
    throw new Error('Provider storage and the encryption key must be outside the web server root.')
  }
}

export function readStorageKey() {
  let encoded = process.env.HAX_PROVIDER_KEY
  if (!encoded) {
    try { encoded = readFileSync(keyFile, 'utf8').trim() }
    catch { throw new Error('Provider storage key is unavailable. Run npm run setup:storage before starting the server.') }
  }
  const key = Buffer.from(encoded, 'base64')
  if (key.length !== 32 || key.toString('base64') !== encoded) throw new Error('Provider storage requires a base64-encoded 32-byte encryption key.')
  return key
}
