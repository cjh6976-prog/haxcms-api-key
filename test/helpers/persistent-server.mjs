import { createServer } from 'node:http'
import { createProviderHandler } from '../../lib/provider-handler.js'

const server = createServer(createProviderHandler())
function listen() {
  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port
    // WHATWG fetch blocks certain service ports up to 10080. Windows can
    // allocate those ports even when requesting an ephemeral listener.
    if (port <= 10080) return server.close(listen)
    process.send({ port })
  })
}
listen()
process.on('message', message => {
  if (message === 'stop') server.close(() => process.exit(0))
})
