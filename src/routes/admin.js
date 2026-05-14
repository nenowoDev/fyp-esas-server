import { getAllRoomStats, activeRoomCount } from '../services/location-room-manager.js'
import { requireAuth } from '../middleware/auth.js'

export async function adminRoutes(fastify) {

  fastify.get('/admin/rooms', { preHandler: requireAuth }, async (_req, reply) => {
    return reply.send({
      activeRooms : activeRoomCount(),
      rooms       : getAllRoomStats(),
    })
  })
}
