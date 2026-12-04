import { readFile } from 'node:fs/promises'
import { createHostedService } from '../lib/hosted-config.js'

const service = createHostedService()
try {
  await service.sql.unsafe(await readFile(new URL('../schema/hosted-storage.sql', import.meta.url), 'utf8'))
  await service.sql.begin(tx => service.verifyKey(tx))
  console.log('Hosted provider tables are ready. No credentials were printed.')
} catch {
  console.error('Hosted storage setup failed. Check database access and the original encryption key.')
  process.exitCode = 1
} finally { await service.sql.end() }
