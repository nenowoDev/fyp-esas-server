import admin from 'firebase-admin'
import { createRequire } from 'module'
import path from 'path'
import { fileURLToPath } from 'url'
import { logger } from '../services/logger.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const require   = createRequire(import.meta.url)

const serviceAccountPath = path.resolve(
  process.env.FIREBASE_SERVICE_ACCOUNT_PATH ?? './firebase-service-account.json'
)

const serviceAccount = require(serviceAccountPath)

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
})

export const db   = admin.firestore()
export const auth = admin.auth()

export async function verifyIdToken(idToken) {
  return auth.verifyIdToken(idToken)
}

export async function getUserDoc(uid) {
  const snap = await db.collection('users').doc(uid).get()
  return snap.exists ? { id: snap.id, ...snap.data() } : null
}

export async function getRideDoc(rideId) {
  const snap = await db.collection('rides').doc(rideId).get()
  return snap.exists ? { id: snap.id, ...snap.data() } : null
}

export async function isGuardianInRide(rideId, guardianUid) {
  const snap = await db
    .collection('rides')
    .doc(rideId)
    .collection('rideStudents')
    .where('guardianIds', 'array-contains', guardianUid)
    .limit(1)
    .get()
  return !snap.empty
}

export async function updateRideStreamUrls(rideId, { youtubeUrl, hlsUrl, broadcastId }) {
  await db.collection('rides').doc(rideId).update({
    youtubeUrl,
    hlsUrl,
    ...(broadcastId ? { broadcastId } : {}),
  })
}

export async function batchSaveLocationLogs(rideId, entries) {
  if (!entries.length) return 0

  const segmentSize = parseInt(
    process.env.LOCATION_SEGMENT_SIZE ?? '10000',
    10
  )

  const logsRef  = db.collection('rides').doc(rideId).collection('locationLogs')
  const now      = admin.firestore.FieldValue.serverTimestamp()
  const batch    = db.batch()

  let segmentIndex = 0
  try {
    const last = await logsRef.orderBy('segmentIndex', 'desc').limit(1).get()
    if (!last.empty) {
      const maxIdx = last.docs[0].data().segmentIndex
      if (typeof maxIdx === 'number') segmentIndex = maxIdx + 1
    }
  } catch (err) {
    logger.warn({ rideId, err: err.message }, 'Could not read existing segmentIndex; starting at 0')
  }

  for (let i = 0; i < entries.length; i += segmentSize) {
    const chunk = entries.slice(i, i + segmentSize)

    const mappedEntries = chunk.map(e => ({
      lat       : e.lat,
      lng       : e.lng,
      heading   : e.heading,
      speed     : e.speed,
      timestamp : e.timestamp,
    }))

    const segRef = logsRef.doc()
    batch.set(segRef, {
      segmentIndex,
      entries   : mappedEntries,
      count     : mappedEntries.length,
      createdAt : now,
    })

    segmentIndex++
  }

  await batch.commit()

  logger.info(
    { rideId, totalEntries: entries.length, segments: segmentIndex },
    'Location logs saved'
  )

  return entries.length
}
