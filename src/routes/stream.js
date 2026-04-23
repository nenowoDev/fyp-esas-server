import { getRideDoc, updateRideStreamUrls } from '../config/firebase.js'
import { createYoutubeLiveStream, endYoutubeLiveStream, deleteYoutubeLiveStream } from '../config/youtube.js'
import { registerMediamtxPath, removeMediamtxPath } from '../config/mediamtx.js'
import { requireDriver } from '../middleware/auth.js'
import { getOrCreateRoom, getRoom } from '../services/location-room-manager.js'
import { logger } from '../services/logger.js'

const _startingStreams = new Set()

export async function streamRoutes(fastify) {

    fastify.post('/stream/start', {
        preHandler: requireDriver,
        schema: {
            body: {
                type: 'object',
                required: ['rideId', 'driverId'],
                properties: {
                    rideId: { type: 'string', minLength: 1 },
                    driverId: { type: 'string', minLength: 1 },
                },
            },
        },
    }, async (request, reply) => {
        const { rideId, driverId } = request.body

        if (request.uid !== driverId) {
            return reply.code(403).send({ error: 'Token UID does not match driverId' })
        }

        if (_startingStreams.has(driverId)) {
            return reply.code(429).send({ error: 'Stream start already in progress' })
        }

        const ride = await getRideDoc(rideId)
        if (!ride) return reply.code(404).send({ error: 'Ride not found' })
        if (ride.driverId !== driverId) return reply.code(403).send({ error: 'Not the driver of this ride' })
        if (ride.rideStatus === 'completed') return reply.code(409).send({ error: 'Ride already completed' })

        const ingestBase = process.env.RTMP_INGEST_BASE ?? 'rtmp://stream.sdary.com:1935/live'
        const hlsBase    = process.env.HLS_BASE_URL    ?? 'https://esas-server.nenowo.dev/live'

        const rtmpUrl = `${ingestBase}/${rideId}`
        const hlsUrl  = `${hlsBase}/${rideId}/index.m3u8`

        if (ride.youtubeUrl && ride.hlsUrl) {
            logger.info({ rideId }, 'Stream already active — delivering current URLs')
            return reply.send({
                rtmpUrl,
                watchableUrl: ride.youtubeUrl,
                hlsUrl: ride.hlsUrl,
                broadcastId: ride.broadcastId ?? null
            })
        }

        _startingStreams.add(driverId)
        let youtubeData = null

        try {
            try {
                youtubeData = await createYoutubeLiveStream(rideId)
            } catch (err) {
                const isQuota = err.message?.includes('quotaExceeded') || err.code === 403
                logger.error({ rideId, isQuota, err: err.message }, 'YouTube stream allocation failed')

                if (isQuota) {
                    logger.warn({ rideId }, 'YouTube API limit hit — fallback initiated to native HLS container distribution')
                    youtubeData = null
                } else {
                    throw err
                }
            }

            try {
                await registerMediamtxPath(rideId, youtubeData?.rtmpIngestionUrl ?? null)
            } catch (err) {
                logger.error({ rideId, err: err.message }, 'MediaMTX routing instantiation aborted — initializing cleanup sequence')

                if (youtubeData?.broadcastId) {
                    await deleteYoutubeLiveStream(youtubeData.broadcastId).catch((deleteErr) => {
                        logger.error({ rideId, err: deleteErr.message }, 'Failed to delete abandoned YouTube broadcast during rollback')
                    })
                }
                return reply.code(502).send({ error: 'Failed to instantiate live MediaMTX stream path configuration' })
            }

            const watchableUrl = youtubeData?.watchableUrl ?? null
            try {
                await updateRideStreamUrls(rideId, {
                    youtubeUrl: watchableUrl,
                    hlsUrl,
                    broadcastId: youtubeData?.broadcastId ?? null,
                })
            } catch (err) {
                logger.error({ rideId, err: err.message }, 'Non-fatal error writing tracking links to Firestore indices')
            }

            getOrCreateRoom(rideId)

            logger.info({ rideId, driverId, broadcastId: youtubeData?.broadcastId ?? 'hls-only' }, 'System live telemetry paths initialized')

            return reply.send({
                rtmpUrl,
                watchableUrl: watchableUrl ?? null,
                hlsUrl,
                broadcastId: youtubeData?.broadcastId ?? null
            })

        } catch (globalError) {
            logger.fatal({ rideId, error: globalError.message }, 'Critical pipeline failure during stream start sequence')
            return reply.code(502).send({ error: 'Fatal structural initialization error during stream execution pipeline assembly' })
        } finally {
            _startingStreams.delete(driverId)
        }
    })

    fastify.post('/stream/stop', {
        preHandler: requireDriver,
        schema: {
            body: {
                type: 'object',
                required: ['rideId'],
                properties: {
                    rideId: { type: 'string', minLength: 1 },
                    broadcastId: { type: 'string' },
                },
            },
        },
    }, async (request, reply) => {
        const { rideId, broadcastId } = request.body

        const ride = await getRideDoc(rideId)
        if (!ride) return reply.code(404).send({ error: 'Ride not found' })
        if (ride.driverId !== request.uid) return reply.code(403).send({ error: 'Not the driver of this ride' })

        const targetBroadcastId = broadcastId || ride.broadcastId

        const results = await Promise.allSettled([
            targetBroadcastId ? endYoutubeLiveStream(targetBroadcastId) : Promise.resolve('No YouTube stream to terminate'),
            removeMediamtxPath(rideId),
            (async () => {
                const room = getRoom(rideId)
                if (room) await room.endRide()
            })(),
        ])

        results.forEach((r, i) => {
            if (r.status === 'rejected') {
                const label = ['youtube', 'mediamtx', 'location-room'][i]
                logger.warn({ rideId, label, reason: r.reason?.message }, 'Asynchronous cleanup pipeline step failed')
            }
        })

        logger.info({ rideId }, 'Stream paths decommissioned and closed cleanly')
        return reply.send({ success: true })
    })

    fastify.get('/health', async (_request, reply) => {
        return reply.send({ status: 'ok', uptime: process.uptime() })
    })
}
