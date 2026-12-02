import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { keyFile, dataDirectory, readStorageKey } from '../lib/storage-config.js'

mkdirSync(dataDirectory, { recursive: true, mode: 0o700 })
if (!process.env.HAX_PROVIDER_KEY && !existsSync(keyFile)) {
  if (existsSync(path.join(dataDirectory, 'providers.sqlite'))) {
    throw new Error('The database already exists. Restore its original key before starting the server.')
  }
  mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 })
  writeFileSync(keyFile, randomBytes(32).toString('base64'), { flag: 'wx', mode: 0o600 })
}
readStorageKey()
console.log(`Provider data directory: ${dataDirectory}`)
console.log(process.env.HAX_PROVIDER_KEY ? 'Using the supplied environment key.' : `Provider key file: ${keyFile}`)
console.log('Storage is ready. Keep the original key to reopen saved credentials.')
