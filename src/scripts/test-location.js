import { WebSocket } from 'ws';
import admin from 'firebase-admin';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import readline from 'readline';

const CONFIG_PATH = resolve(process.cwd(), 'test-config.json');
let config = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));

if (!admin.apps.length) {
  admin.initializeApp({ credential: admin.credential.cert(config), projectId: config.project_id || 'esas-49934' });
}

const db = admin.firestore();
const SERVER_URL = 'https://esas-server.nenowo.dev';
const WS_URL     = 'wss://esas-server.nenowo.dev';

const UNIQUE_SEED     = Date.now().toString().slice(-6);
const TEST_RIDE_ID     = `RIDE_${UNIQUE_SEED}`;
const TEST_DRIVER_UID  = `DRV_${UNIQUE_SEED}`;
const TEST_PARENT_UID  = `PRN_${UNIQUE_SEED}`;
const TEST_STUDENT_ID  = `STU_${UNIQUE_SEED}`;

const DRIVER_EMAIL   = `test_driver_${UNIQUE_SEED}@domain.com`;
const GUARDIAN_EMAIL = `test_guardian_${UNIQUE_SEED}@domain.com`;
const GENERIC_PASS   = 'TestPassword123!';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', cyan: '\x1b[36m', magenta: '\x1b[35m', bold: '\x1b[1m', dim: '\x1b[2m' };
let driverToken, guardianToken;

function section(title) { console.log(`\n${C.yellow}${'═'.repeat(75)}\n  ${title}\n${'═'.repeat(75)}${C.reset}`); }
function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(`\n${C.yellow}${C.bold}👉 ${question}${C.reset}`, ans => { rl.close(); resolve(ans); }));
}

async function seedSandboxEnvironment() {
  section('0. TRANSACTIONAL SCHEMA SANDBOX BUILD');
  await admin.auth().createUser({ email: DRIVER_EMAIL, password: GENERIC_PASS, uid: TEST_DRIVER_UID });
  await admin.auth().createUser({ email: GUARDIAN_EMAIL, password: GENERIC_PASS, uid: TEST_PARENT_UID });
  await db.collection('users').doc(TEST_DRIVER_UID).set({ role: 'driver', status: 'approved', displayName: 'Sandbox Driver', email: DRIVER_EMAIL, phone: '+12345', createdAt: admin.firestore.Timestamp.now(), isAvailable: true, activeRideId: TEST_RIDE_ID });
  await db.collection('users').doc(TEST_PARENT_UID).set({ role: 'guardian', guardianRole: 'parent', status: 'approved', displayName: 'Sandbox Guardian', email: GUARDIAN_EMAIL, phone: '+54321', createdAt: admin.firestore.Timestamp.now() });
  await db.collection('students').doc(TEST_STUDENT_ID).set({ studentCode: `CODE_${UNIQUE_SEED}`, name: 'Sandbox Student', class: 'Grade 4A', activeRideId: TEST_RIDE_ID, createdAt: admin.firestore.Timestamp.now(), createdBy: TEST_PARENT_UID, availableAddresses: [] });
  await db.collection('students').doc(TEST_STUDENT_ID).collection('guardianLinks').doc(TEST_PARENT_UID).set({ parentId: TEST_PARENT_UID, status: 'approved', requestedAt: admin.firestore.Timestamp.now(), approvedAt: admin.firestore.Timestamp.now(), parentSnapshot: { name: 'Sandbox Guardian' }, studentSnapshot: { name: 'Sandbox Student', studentCode: `CODE_${UNIQUE_SEED}` }, addresses: [] });
  await db.collection('rides').doc(TEST_RIDE_ID).set({ driverId: TEST_DRIVER_UID, rideStatus: 'pending', currentLocation: new admin.firestore.GeoPoint(3.1390, 101.6869), currentHeading: 0.0, createdAt: admin.firestore.Timestamp.now(), driverSnapshot: { displayName: 'Sandbox Driver', email: DRIVER_EMAIL, phone: '+12345' }, stopOrder: [] });
  await db.collection('rides').doc(TEST_RIDE_ID).collection('rideStudents').doc(TEST_STUDENT_ID).set({ guardianId: [TEST_PARENT_UID], studentStatus: 'accepted', otpCode: '123456', pickupLocation: new admin.firestore.GeoPoint(3.1390, 101.6869), dropOffLocation: new admin.firestore.GeoPoint(3.1420, 101.6900), distanceInKm: 2.5, tripType: 'toSchool', studentSnapshot: { name: 'Sandbox Student', studentCode: `CODE_${UNIQUE_SEED}` } });
  console.log(`${C.green}✓ Sandbox Database Records constructed natively.${C.reset}`);
}

async function fetchToken(email) {
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${config.firebaseWebApiKey}`;
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: GENERIC_PASS, returnSecureToken: true }) });
  const data = await res.json();
  return data.idToken;
}

function connectDriverSocket() {
  const ws = new WebSocket(`${WS_URL}/location/driver/${TEST_RIDE_ID}?token=${driverToken}`);
  ws.on('open', () => console.log(`${C.cyan}[DRIVER WS] Linked up.${C.reset}`));
  ws.on('message', (raw) => console.log(`${C.cyan}[SERVER ➔ DRIVER]${C.reset}`, raw.toString()));
  return ws;
}

function connectGuardianSocket() {
  const ws = new WebSocket(`${WS_URL}/location/watch/${TEST_RIDE_ID}?token=${guardianToken}`);
  ws.on('open', () => console.log(`${C.magenta}[GUARDIAN WS] Linked up.${C.reset}`));
  ws.on('message', (raw) => console.log(`${C.magenta}[SERVER ➔ GUARDIAN]${C.reset}`, JSON.stringify(JSON.parse(raw.toString()), null, 2)));
  return ws;
}

async function run() {
  let driverWs, guardianWs;
  try {
    await seedSandboxEnvironment();
    driverToken   = await fetchToken(DRIVER_EMAIL);
    guardianToken = await fetchToken(GUARDIAN_EMAIL);

    section('1. INITIALIZING STANDARD 1-TO-1 FLOW');
    driverWs   = connectDriverSocket();
    guardianWs = connectGuardianSocket();
    await new Promise(r => setTimeout(r, 1500));

    driverWs.send(JSON.stringify({ type: 'location', lat: 3.1390, lng: 101.6869, heading: 0, speed: 20, timestamp: Date.now() }));
    await ask('Frame 1 sent. Press [ENTER] to drop the Guardian node.');

    section('2. GUARDIAN DROPS OUT ➔ DRIVER SENDS 3 PACKETS');
    guardianWs.terminate();
    await new Promise(r => setTimeout(r, 500));

    for (let i = 2; i <= 4; i++) {
      driverWs.send(JSON.stringify({ type: 'location', lat: 3.1390 + (i * 0.001), lng: 101.6869 + (i * 0.001), heading: 45, speed: 25, timestamp: Date.now() }));
      await new Promise(r => setTimeout(r, 500));
    }
    await ask('Server cached frames 2, 3, 4. Press [ENTER] to rejoin Guardian.');

    section('3. GUARDIAN REJOIN FLOW');
    guardianWs = connectGuardianSocket();
    await ask('Guardian reconnected. Confirm packets arrived. Press [ENTER] to drop Driver.');

    section('4. DRIVER DROPS OUT ➔ LOCAL COMPILING');
    driverWs.terminate();
    const localBuffer = [
      { type: 'location', lat: 3.1450, lng: 101.6929, heading: 90, speed: 40, timestamp: Date.now() - 2000 },
      { type: 'location', lat: 3.1460, lng: 101.6939, heading: 90, speed: 45, timestamp: Date.now() - 1000 }
    ];
    await ask('Driver offline array built locally. Press [ENTER] to rejoin Driver and flush cache.');

    section('5. DRIVER REJOIN & OVER-THE-AIR BULK FLUSH');
    driverWs = connectDriverSocket();
    await new Promise(r => driverWs.on('open', r));
    localBuffer.forEach(f => driverWs.send(JSON.stringify(f)));
    
    await ask('Bulk flush completed. Press [ENTER] to tear down sandbox records.');
  } finally {
    if (driverWs) driverWs.close();
    if (guardianWs) guardianWs.close();
    process.exit(0);
  }
}
run();
