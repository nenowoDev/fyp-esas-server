import { db } from '../config/firebase.js'
import { endYoutubeLiveStream } from '../config/youtube.js'
import { removeMediamtxPath } from '../config/mediamtx.js'
import { logger } from './logger.js'

const STALE_THRESHOLD_HOURS = 6

export async function runStartupRecovery() {
  logger.info('Running startup recovery check...')

  try {
    const cutoff = new Date(Date.now() - STALE_THRESHOLD_HOURS * 60 * 60 * 1000)

    const snap = await db
      .collection('rides')
      .where('rideStatus', 'in', ['open', 'full'])
      .where('rideStartedAt', '<', cutoff)
      .get()

    if (snap.empty) {
      logger.info('Startup recovery: no stale rides found')
      return
    }

    logger.warn(
      { count: snap.size },
      `Startup recovery: found ${snap.size} stale ride(s) — cleaning up`
    )

    const cleanups = snap.docs.map(async (doc) => {
      const ride = { id: doc.id, ...doc.data() }
      logger.warn({ rideId: ride.id, broadcastId: ride.broadcastId }, 'Cleaning up stale ride')

      await Promise.allSettled([
        ride.broadcastId
          ? endYoutubeLiveStream(ride.broadcastId)
          : Promise.resolve(),
        removeMediamtxPath(ride.id),
      ])

      const batch = db.batch()
      batch.update(db.collection('rides').doc(ride.id), {
        rideStatus: 'completed',
        endedAt: new Date(),
      })
      if (ride.driverId) {
        batch.update(db.collection('users').doc(ride.driverId), {
          activeRideId: null,
          isAvailable: false,
        })
      }
      await batch.commit()

      logger.info({ rideId: ride.id }, 'Stale ride cleaned up')
    })

    await Promise.allSettled(cleanups)
    logger.info('Startup recovery complete')

  } catch (err) {
    logger.error({ err: err.message }, 'Startup recovery failed (non-fatal)')
  }
}
