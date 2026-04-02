import 'dotenv/config'
import Fastify from 'fastify'
import { streamRoutes } from './routes/stream.js'
import { adminRoutes }  from './routes/admin.js'
import { attachLocationWebSocket } from './routes/location-ws.js'
import { logger } from './services/logger.js'
import { runStartupRecovery } from './services/startup-recovery.js'

const HOST = process.env.HOST      ?? '0.0.0.0'
const PORT = parseInt(process.env.HTTP_PORT ?? '3000', 10)

const fastify = Fastify({
  logger: false,
})

fastify.addHook('onRequest', async (request, reply) => {
  const origin = process.env.ALLOWED_ORIGINS ?? '*'
  reply.header('Access-Control-Allow-Origin', origin)
  reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  reply.header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  if (request.method === 'OPTIONS') {
    reply.code(204).send()
  }
})

fastify.addContentTypeParser(
  'application/json',
  { parseAs: 'string' },
  (req, body, done) => {
    try {
      done(null, JSON.parse(body))
    } catch (err) {
      done(err)
    }
  }
)

await fastify.register(streamRoutes)
await fastify.register(adminRoutes)

try {
  await fastify.listen({ port: PORT, host: HOST })
  logger.info(`HTTP server listening on ${HOST}:${PORT}`)

  attachLocationWebSocket(fastify.server)
  logger.info('WebSocket server ready on same port')

  runStartupRecovery().catch(() => {})

} catch (err) {
  logger.error(err, 'Server failed to start')
  process.exit(1)
}

async function shutdown(signal) {
  logger.info({ signal }, 'Shutting down gracefully')
  await fastify.close()
  process.exit(0)
}

process.on('SIGINT',  () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
