import { WebSocketServer } from 'ws'
import { authoriseWsConnection } from '../middleware/auth.js'
import { getRideDoc, isGuardianInRide } from '../config/firebase.js'
import { getOrCreateRoom, getRoom } from '../services/location-room-manager.js'
import { logger } from '../services/logger.js'

const DRIVER_PATH_RE = /^\/location\/driver\/([^/?]+)/
const GUARDIAN_PATH_RE = /^\/location\/watch\/([^/?]+)/

export function attachLocationWebSocket(httpServer) {
    const wss = new WebSocketServer({ noServer: true })

    httpServer.on('upgrade', (request, socket, head) => {
        const { url } = request
        if (DRIVER_PATH_RE.test(url) || GUARDIAN_PATH_RE.test(url)) {
            wss.handleUpgrade(request, socket, head, (ws) => {
                wss.emit('connection', ws, request)
            })
        } else {
            socket.destroy()
        }
    })

    wss.on('connection', (ws, request) => {
        const { url } = request
        const driverMatch = url.match(DRIVER_PATH_RE)
        const guardianMatch = url.match(GUARDIAN_PATH_RE)

        if (driverMatch) handleDriverConnection(ws, request, driverMatch[1])
        else if (guardianMatch) handleGuardianConnection(ws, request, guardianMatch[1])
        else ws.close(4400, 'Unknown path')
    })

    logger.info('WebSocket server attached')
    return wss
}

async function handleDriverConnection(ws, request, rideId) {
    const identity = await authoriseWsConnection(request, ws, 'driver')
    if (!identity) return

    const { uid } = identity

    const ride = await getRideDoc(rideId)
    if (!ride) { ws.close(4404, 'Ride not found'); return }
    if (ride.driverId !== uid) { ws.close(4403, 'Not the driver of this ride'); return }
    if (ride.rideStatus === 'completed') { ws.close(4409, 'Ride already completed'); return }

    const room = getOrCreateRoom(rideId)
    room.setDriver(ws, uid)

    ws.on('message', async (raw) => {
        let msg
        try { msg = JSON.parse(raw.toString()) }
        catch { room._send(ws, { type: 'error', message: 'Invalid JSON' }); return }

        switch (msg.type) {
            case 'location': {
                if (
                    typeof msg.lat !== 'number' ||
                    typeof msg.lng !== 'number' ||
                    typeof msg.heading !== 'number' ||
                    typeof msg.speed !== 'number' ||
                    typeof msg.timestamp !== 'number'
                ) {
                    room._send(ws, { type: 'error', message: 'location frame missing numeric fields' })
                    return
                }
                room.pushLocation({
                    lat: msg.lat, lng: msg.lng,
                    heading: msg.heading, speed: msg.speed,
                    timestamp: msg.timestamp,
                })
                break
            }

            case 'end': {
                logger.info({ rideId }, 'Driver sent end signal')
                await room.endRide()
                ws.close(1000, 'Ride ended normally')
                break
            }

            default:
                room._send(ws, { type: 'error', message: `Unknown type: ${msg.type}` })
        }
    })

    ws.on('close', (code, reason) => {
        logger.info({ rideId, uid, code, reason: reason.toString() }, 'Driver WS closed')
        const currentRoom = getRoom(rideId)
        if (currentRoom) currentRoom.removeDriver()
    })

    ws.on('error', (err) => logger.error({ rideId, uid, err }, 'Driver WS error'))
}

async function handleGuardianConnection(ws, request, rideId) {
    const identity = await authoriseWsConnection(request, ws, null)
    if (!identity) return

    const { uid, user } = identity
    const role = user?.role

    let isAuthorized = false
    if (role === 'admin' || role === 'operator') {
        isAuthorized = true
    } else {
        isAuthorized = await isGuardianInRide(rideId, uid)
    }

    const ride = await getRideDoc(rideId)

    if (!isAuthorized) { ws.close(4403, 'No student in this ride'); return }
    if (!ride) { ws.close(4404, 'Ride not found'); return }
    if (ride.rideStatus === 'completed') { ws.close(4409, 'Ride already completed'); return }

    const room = getOrCreateRoom(rideId)
    room.addGuardian(ws, uid)

    ws.on('message', () => { })

    ws.on('close', () => {
        const currentRoom = getRoom(rideId)
        if (currentRoom) currentRoom.removeGuardian(ws, uid)
        logger.info({ rideId, uid, role }, 'Watcher WS closed')
    })

    ws.on('error', (err) => logger.error({ rideId, uid, role, err }, 'Watcher WS error'))
}
