import { batchSaveLocationLogs } from '../config/firebase.js'
import { logger } from './logger.js'

const PING_INTERVAL_MS = 30_000
const PING_TIMEOUT_MS = 10_000
const DRIVER_RECONNECT_MS = 20 * 60_000
const CATCHUP_MAX_ENTRIES = 500

const rooms = new Map()

class RideRoom {
    constructor(rideId) {
        this.rideId = rideId
        this.createdAt = Date.now()

        this.driver = null

        this.guardians = new Map()

        this.locationBuffer = []

        this._driverReconnectTimer = null
        this._pingIntervals = new Map()
        this._pingTimeouts = new Map()
    }

    setDriver(socket, uid) {
        if (this._driverReconnectTimer) {
            clearTimeout(this._driverReconnectTimer)
            this._driverReconnectTimer = null
            logger.info({ rideId: this.rideId, uid }, 'Driver reconnected — reconnect timer cancelled')
        }

        if (this.driver?.socket && this.driver.socket.readyState < 2) {
            this._stopHeartbeat(this.driver.socket)
            this.driver.socket.close(4000, 'Replaced by new connection')
        }

        this.driver = { socket, uid }
        this._startHeartbeat(socket, 'driver')

        const isReconnect = this.locationBuffer.length > 0
        this._send(socket, {
            type: isReconnect ? 'reconnected' : 'connected',
            rideId: this.rideId,
            bufferedCount: this.locationBuffer.length,
        })

        logger.info(
            { rideId: this.rideId, uid, bufferedCount: this.locationBuffer.length },
            isReconnect ? 'Driver reconnected to existing room' : 'Driver connected to room'
        )
    }

    removeDriver() {
        if (this.driver?.socket) {
            this._stopHeartbeat(this.driver.socket)
        }
        this.driver = null

        this._driverReconnectTimer = setTimeout(async () => {
            logger.warn(
                { rideId: this.rideId },
                `Driver did not reconnect within ${DRIVER_RECONNECT_MS / 1000}s — auto-ending ride`
            )
            await this.endRide()
        }, DRIVER_RECONNECT_MS)

        logger.info({ rideId: this.rideId }, 'Driver disconnected — reconnect window started')
    }

    addGuardian(socket, uid) {
        const existing = this.guardians.get(uid)
        if (existing && existing.readyState < 2) {
            this._stopHeartbeat(existing)
            existing.close(4000, 'Replaced by new connection')
            logger.info({ rideId: this.rideId, uid }, 'Guardian replaced previous socket')
        }

        this.guardians.set(uid, socket)
        this._startHeartbeat(socket, `guardian:${uid}`)

        if (this.locationBuffer.length > 0) {
            const catchUp = this.locationBuffer.slice(-CATCHUP_MAX_ENTRIES)
            this._send(socket, {
                type: 'catchUp',
                entries: catchUp,
                total: this.locationBuffer.length,
            })
            logger.info(
                { rideId: this.rideId, uid, catchUpCount: catchUp.length },
                'Sent catch-up to late-joining guardian'
            )
        }

        logger.info(
            { rideId: this.rideId, uid, guardianCount: this.guardians.size },
            'Guardian joined room'
        )
    }

    removeGuardian(socket, uid) {
        this._stopHeartbeat(socket)
        if (this.guardians.get(uid) === socket) {
            this.guardians.delete(uid)
        }
        logger.info(
            { rideId: this.rideId, uid, guardianCount: this.guardians.size },
            'Guardian left room'
        )
    }

    pushLocation(entry) {
        this.locationBuffer.push(entry)

        const payload = JSON.stringify({
            type: 'location',
            lat: entry.lat,
            lng: entry.lng,
            heading: entry.heading,
            speed: entry.speed,
            timestamp: entry.timestamp,
        })

        for (const [, ws] of this.guardians) {
            if (ws.readyState === 1) ws.send(payload)
        }
    }

    async endRide() {
        logger.info(
            { rideId: this.rideId, buffered: this.locationBuffer.length },
            'Ending ride — batch saving location logs'
        )

        if (this._driverReconnectTimer) {
            clearTimeout(this._driverReconnectTimer)
            this._driverReconnectTimer = null
        }

        for (const [, intervalId] of this._pingIntervals) clearInterval(intervalId)
        for (const [, timeoutId] of this._pingTimeouts) clearTimeout(timeoutId)
        this._pingIntervals.clear()
        this._pingTimeouts.clear()

        let logCount = 0
        try {
            logCount = await batchSaveLocationLogs(this.rideId, this.locationBuffer)
            logger.info({ rideId: this.rideId, logCount }, 'Location logs saved')
        } catch (err) {
            logger.error({ rideId: this.rideId, err }, 'Failed to batch save location logs')
        }

        if (this.driver?.socket?.readyState === 1) {
            this._send(this.driver.socket, { type: 'saved', logCount })
        }

        const endPayload = JSON.stringify({ type: 'ended' })
        for (const [, ws] of this.guardians) {
            if (ws.readyState === 1) {
                ws.send(endPayload)
                ws.close(1000, 'Ride ended')
            }
        }

        rooms.delete(this.rideId)
        logger.info({ rideId: this.rideId }, 'Room removed')
    }

    _startHeartbeat(socket, label) {
        const intervalId = setInterval(() => {
            if (socket.readyState !== 1) {
                this._stopHeartbeat(socket)
                return
            }

            try {
                socket.ping()
            } catch {
                this._stopHeartbeat(socket)
                return
            }

            const timeoutId = setTimeout(() => {
                logger.warn({ rideId: this.rideId, label }, 'Ping timeout — closing dead socket')
                socket.terminate()
            }, PING_TIMEOUT_MS)

            this._pingTimeouts.set(socket, timeoutId)

        }, PING_INTERVAL_MS)

        this._pingIntervals.set(socket, intervalId)

        socket.on('pong', () => {
            const timeoutId = this._pingTimeouts.get(socket)
            if (timeoutId) {
                clearTimeout(timeoutId)
                this._pingTimeouts.delete(socket)
            }
        })
    }

    _stopHeartbeat(socket) {
        const intervalId = this._pingIntervals.get(socket)
        const timeoutId = this._pingTimeouts.get(socket)
        if (intervalId) { clearInterval(intervalId); this._pingIntervals.delete(socket) }
        if (timeoutId) { clearTimeout(timeoutId); this._pingTimeouts.delete(socket) }
    }

    _send(socket, payload) {
        if (socket.readyState === 1) {
            socket.send(JSON.stringify(payload))
        }
    }

    get driverConnected() {
        return this.driver !== null && this.driver.socket.readyState === 1
    }

    get stats() {
        return {
            rideId: this.rideId,
            driverConnected: this.driverConnected,
            driverUid: this.driver?.uid ?? null,
            guardianCount: this.guardians.size,
            bufferedLogs: this.locationBuffer.length,
            ageSeconds: Math.floor((Date.now() - this.createdAt) / 1000),
        }
    }
}

export function getOrCreateRoom(rideId) {
    if (!rooms.has(rideId)) {
        rooms.set(rideId, new RideRoom(rideId))
        logger.info({ rideId }, 'Room created')
    }
    return rooms.get(rideId)
}

export function getRoom(rideId) {
    return rooms.get(rideId) ?? null
}

export function getAllRoomStats() {
    return Array.from(rooms.values()).map(r => r.stats)
}

export function activeRoomCount() {
    return rooms.size
}
