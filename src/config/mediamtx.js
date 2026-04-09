import { logger } from '../services/logger.js'

const MEDIAMTX_API = 'http://sdary-mediamtx:9997'

export async function registerMediamtxPath(rideId, youtubeRtmpUrl) {
    const ffmpegCmd = youtubeRtmpUrl
        ? [
            'ffmpeg',
            '-rtsp_transport', 'tcp',
            '-i', `rtsp://127.0.0.1:8554/live/${rideId}`,
            '-vcodec', 'copy',
            '-acodec', 'copy',
            '-f', 'flv',
            youtubeRtmpUrl,
        ].join(' ')
        : null

    const payload = {
        source: 'publisher',
        ...(ffmpegCmd ? {
            runOnReady: ffmpegCmd,
            runOnReadyRestart: true,
        } : {}),
    }

    const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/add/live/${rideId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    })

    if (!res.ok) {
        const text = await res.text()
        throw new Error(`mediamtx path registration failed: ${res.status} ${text}`)
    }

    logger.info(
        { rideId, youtubeRestream: !!youtubeRtmpUrl },
        'mediamtx dynamic path registered and instantiated successfully'
    )
}

export async function removeMediamtxPath(rideId) {
    try {
        const res = await fetch(`${MEDIAMTX_API}/v3/config/paths/delete/live/${rideId}`, {
            method: 'DELETE',
        })

        if (!res.ok) {
            const body = await res.text()
            logger.warn({ rideId, status: res.status, body }, 'mediamtx path removal warning')
            return
        }

        logger.info({ rideId }, 'mediamtx dynamic path deleted cleanly')
    } catch (err) {
        logger.warn({ rideId, err: err.message }, 'mediamtx path removal error (non-fatal)')
    }
}
