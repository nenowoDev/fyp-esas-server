import { verifyIdToken, getUserDoc } from '../config/firebase.js'

export async function requireAuth(request, reply) {
  const authHeader = request.headers['authorization'] ?? ''

  if (!authHeader.startsWith('Bearer ')) {
    return reply.code(401).send({ error: 'Missing Authorization header' })
  }

  const idToken = authHeader.slice(7)

  try {
    const decoded = await verifyIdToken(idToken)
    const user    = await getUserDoc(decoded.uid)

    if (!user) {
      return reply.code(401).send({ error: 'User not found' })
    }

    if (user.status === 'suspended') {
      return reply.code(403).send({ error: 'Account suspended' })
    }

    request.uid  = decoded.uid
    request.user = user
  } catch (err) {
    return reply.code(401).send({ error: 'Invalid or expired token' })
  }
}

export async function requireDriver(request, reply) {
  await requireAuth(request, reply)
  if (reply.sent) return

  if (request.user.role !== 'driver') {
    return reply.code(403).send({ error: 'Driver role required' })
  }
}

export function extractWsToken(request) {
  const proto = request.headers['sec-websocket-protocol'] ?? ''
  if (proto.startsWith('Bearer ')) {
    return proto.slice(7).trim()
  }

  const url    = new URL(request.url, 'http://localhost')
  const qToken = url.searchParams.get('token')
  if (qToken) return qToken

  return null
}

export async function authoriseWsConnection(request, socket, roleRequired) {
  const token = extractWsToken(request)

  if (!token) {
    socket.close(4401, 'Missing token')
    return null
  }

  let decoded
  try {
    decoded = await verifyIdToken(token)
  } catch {
    socket.close(4401, 'Invalid token')
    return null
  }

  const user = await getUserDoc(decoded.uid)
  if (!user) {
    socket.close(4401, 'User not found')
    return null
  }

  if (user.status === 'suspended') {
    socket.close(4403, 'Account suspended')
    return null
  }

  if (roleRequired && user.role !== roleRequired) {
    socket.close(4403, `Role '${roleRequired}' required`)
    return null
  }

  return { uid: decoded.uid, user }
}
