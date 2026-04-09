import { google } from 'googleapis'
import { logger } from '../services/logger.js'
import dotenv from 'dotenv'

function buildOAuthClient() {
    dotenv.config()

    console.log('\n🔍 [CONSTRUCT DEBUG] EVALUATING STRINGS INSIDE DOCKER CONTAINER:')
    console.log(`   • YOUTUBE_CLIENT_ID:      ${process.env.YOUTUBE_CLIENT_ID ? '✅ DEFINED' : '❌ UNDEFINED!'}`)
    console.log(`   • YOUTUBE_CLIENT_SECRET:  ${process.env.YOUTUBE_CLIENT_SECRET ? '✅ DEFINED' : '❌ UNDEFINED!'}`)
    console.log(`   • YOUTUBE_REFRESH_TOKEN:  ${process.env.YOUTUBE_REFRESH_TOKEN ? '✅ DEFINED' : '❌ UNDEFINED!'}`)
    console.log(`   • YOUTUBE_REDIRECT_URI:   ${process.env.YOUTUBE_REDIRECT_URI || 'http://localhost:8080 (Using Fallback)'}\n`)

    if (!process.env.YOUTUBE_REFRESH_TOKEN) {
        logger.fatal('🛑 CONTAINER CONFIGURATION BREAKDOWN: YOUTUBE_REFRESH_TOKEN is completely missing from process.env inside youtube.js!')
    }

    const redirectUri = process.env.YOUTUBE_REDIRECT_URI || 'http://localhost:8080'

    const client = new google.auth.OAuth2(
        process.env.YOUTUBE_CLIENT_ID,
        process.env.YOUTUBE_CLIENT_SECRET,
        redirectUri
    )

    client.setCredentials({
        refresh_token: process.env.YOUTUBE_REFRESH_TOKEN,
    })

    client.on('tokens', (tokens) => {
        if (tokens.access_token) {
            logger.info('💡 [VERBOSE DEBUG] YouTube access token refreshed successfully')
        }
    })

    return client
}

function buildYouTubeClient() {
    return google.youtube({
        version: 'v3',
        auth: buildOAuthClient(),
    })
}

function dumpUltraVerboseError(rideId, context, err) {
    console.error(`\n🚨🚨🚨 [CRITICAL ERROR DUMP] ${context.toUpperCase()} FAILED FOR RIDE: ${rideId} 🚨🚨🚨`)
    console.error(`• Native Message:  ${err.message}`)
    console.error(`• Error Code:      ${err.code}`)
    console.error(`• Status:          ${err.status}`)

    if (err.response) {
        console.error(`• HTTP Status:     ${err.response.status} ${err.response.statusText}`)
        console.error(`• Request URL:     ${err.response.config?.url}`)
        console.error(`• Server Headers:  `, JSON.stringify(err.response.headers, null, 2))
        console.error(`• Google Response Body: `, JSON.stringify(err.response.data, null, 2))
    } else {
        console.error(`• No HTTP response attached. (Likely local network, timeout, or DNS issue)`)
    }

    console.error(`• Full Stack Trace:\n${err.stack}`)
    console.error(`================================================================================\n`)

    logger.error({
        rideId,
        context,
        message: err.message,
        code: err.code,
        googlePayload: err.response?.data || null
    }, `Unfiltered YouTube Pipeline Drop — ${context}`)
}

export async function createYoutubeLiveStream(rideId) {
    const youtube = buildYouTubeClient()
    const now = new Date()

    let broadcastId = null
    let streamId = null

    try {
        console.log(`[VERBOSE] Sending liveBroadcasts.insert for ride ${rideId}...`)
        const broadcastRes = await youtube.liveBroadcasts.insert({
            part: ['snippet', 'status', 'contentDetails'],
            requestBody: {
                snippet: {
                    title: `SDARY Ride — ${rideId} — ${now.toISOString().split('T')[0]}`,
                    scheduledStartTime: now.toISOString(),
                    description: 'Automated ride surveillance stream.',
                },
                status: {
                    privacyStatus: 'unlisted',
                    selfDeclaredMadeForKids: false,
                },
                contentDetails: {
                    enableAutoStart: true,
                    enableAutoStop: false,
                    latencyPreference: 'ultraLow',
                    enableDvr: false,
                },
            },
        }).catch(err => {
            dumpUltraVerboseError(rideId, 'liveBroadcasts.insert', err)
            throw err
        })

        broadcastId = broadcastRes.data.id
        const watchableUrl = `https://www.youtube.com/watch?v=${broadcastId}`
        logger.info({ rideId, broadcastId }, 'YouTube broadcast created')

        console.log(`[VERBOSE] Sending liveStreams.insert for ride ${rideId}...`)
        const streamRes = await youtube.liveStreams.insert({
            part: ['snippet', 'cdn', 'status'],
            requestBody: {
                snippet: { title: `SDARY Stream — ${rideId}` },
                cdn: { frameRate: 'variable', ingestionType: 'rtmp', resolution: 'variable' },
            },
        }).catch(err => {
            dumpUltraVerboseError(rideId, 'liveStreams.insert', err)
            throw err
        })

        streamId = streamRes.data.id
        const ingestion = streamRes.data.cdn?.ingestionInfo

        if (!ingestion || !ingestion.streamName) {
            throw new Error('Failed to retrieve ingestion metadata payload from YouTube CDN response')
        }

        const streamKey = ingestion.streamName
        const rtmpIngestionUrl = `${ingestion.ingestionAddress}/${streamKey}`
        logger.info({ rideId, streamId }, 'YouTube live stream created')

        console.log(`[VERBOSE] Sending liveBroadcasts.bind for ride ${rideId}...`)
        await youtube.liveBroadcasts.bind({
            part: ['id'],
            id: broadcastId,
            streamId,
        }).catch(err => {
            dumpUltraVerboseError(rideId, 'liveBroadcasts.bind', err)
            throw err
        })

        logger.info({ rideId, broadcastId, streamId }, 'Broadcast bound to stream')

        return { broadcastId, streamId, streamKey, watchableUrl, rtmpIngestionUrl }

    } catch (err) {
        if (broadcastId) {
            await youtube.liveBroadcasts.delete({ id: broadcastId }).catch((e) =>
                logger.warn({ broadcastId, error: e.message }, 'Failed to delete orphaned broadcast during rollback')
            )
        }
        if (streamId) {
            await youtube.liveStreams.delete({ id: streamId }).catch((e) =>
                logger.warn({ streamId, error: e.message }, 'Failed to delete orphaned stream during rollback')
            )
        }
        throw err
    }
}

export async function endYoutubeLiveStream(broadcastId) {
    if (!broadcastId) return
    const youtube = buildYouTubeClient()

    try {
        const res = await youtube.liveBroadcasts.list({
            part: ['status'],
            id: [broadcastId],
        })

        const status = res.data.items?.[0]?.status?.lifeCycleStatus
        if (!status || status === 'complete' || status === 'revoked') return

        if (['ready', 'testStarting', 'testing'].includes(status)) {
            await youtube.liveBroadcasts.transition({
                part: ['status'],
                id: broadcastId,
                broadcastStatus: 'live',
            }).catch(() => { })
        }

        await youtube.liveBroadcasts.transition({
            part: ['status'],
            id: broadcastId,
            broadcastStatus: 'complete',
        })
        logger.info({ broadcastId }, 'YouTube broadcast transition to complete succeeded')
    } catch (err) {
        dumpUltraVerboseError('UNKNOWN_STOP_ID', 'endYoutubeLiveStream', err)
    }
}

export async function deleteYoutubeLiveStream(broadcastId) {
    if (!broadcastId) return
    const youtube = buildYouTubeClient()

    try {
        logger.info({ broadcastId }, 'Executing hard deletion of abandoned YouTube live broadcast asset')
        await youtube.liveBroadcasts.delete({
            id: broadcastId
        })
        logger.info({ broadcastId }, 'YouTube live broadcast asset deleted successfully')
    } catch (err) {
        dumpUltraVerboseError('ROLLBACK_DELETE_ID', 'deleteYoutubeLiveStream', err)
        throw err
    }
}
