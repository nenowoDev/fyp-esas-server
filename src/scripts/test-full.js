import { WebSocket } from 'ws';
import admin from 'firebase-admin';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { spawn } from 'child_process';
import readline from 'readline';

const CONFIG_PATH = resolve(process.cwd(), 'test-config.json');
let config = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));

if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(config), projectId: config.project_id || 'esas-49934' });
}

const db = admin.firestore();
const SERVER_URL = 'https://esas-server.nenowo.dev';
const WS_URL = 'wss://esas-server.nenowo.dev';

const UNIQUE_SEED = Date.now().toString().slice(-6);
const TEST_RIDE_ID = `RIDE_MULTI_${UNIQUE_SEED}`;
const TEST_DRIVER_UID = `DRV_MULTI_${UNIQUE_SEED}`;

const TEST_PARENTS = [
    { uid: `PRN_A_${UNIQUE_SEED}`, email: `parent_a_${UNIQUE_SEED}@domain.com`, name: 'Guardian Alpha' },
    { uid: `PRN_B_${UNIQUE_SEED}`, email: `parent_b_${UNIQUE_SEED}@domain.com`, name: 'Guardian Beta' }
];

const TEST_STUDENTS = [
    { id: `STU_1_${UNIQUE_SEED}`, name: 'Alex Terry', class: 'Grade 1', parentIdx: 0, code: `C1_${UNIQUE_SEED}` },
    { id: `STU_2_${UNIQUE_SEED}`, name: 'Blake Terry', class: 'Grade 3', parentIdx: 0, code: `C2_${UNIQUE_SEED}` },
    { id: `STU_3_${UNIQUE_SEED}`, name: 'Charlie Kim', class: 'Grade 2', parentIdx: 1, code: `C3_${UNIQUE_SEED}` },
    { id: `STU_4_${UNIQUE_SEED}`, name: 'Dana Kim', class: 'Grade 5', parentIdx: 1, code: `C4_${UNIQUE_SEED}` }
];

const DRIVER_EMAIL = `multi_drv_${UNIQUE_SEED}@domain.com`;
const GENERIC_PASS = 'TestPassword123!';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', cyan: '\x1b[36m', magenta: '\x1b[35m', bold: '\x1b[1m', dim: '\x1b[2m' };
let driverToken;
let ffmpegProcess = null;
let driverWs = null;
let locationInterval = null;

let currentLat = 3.1390;
let currentLng = 101.6869;
let generatedStopOrder = [];

function section(title) { console.log(`\n${C.yellow}${'═'.repeat(75)}\n  ${title}\n${'═'.repeat(75)}${C.reset}`); }
function ask(question) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise(resolve => rl.question(`\n${C.yellow}${C.bold}👉 ${question}${C.reset}`, ans => { rl.close(); resolve(ans) }));
}

async function loggedFetch(url, options = {}) {
    console.log(`\n${C.magenta}🚀 [HTTP REQUEST OUTBOUND]${C.reset}`);
    console.log(`${C.bold}URL:${C.reset} ${url}`);
    console.log(`${C.bold}Method:${C.reset} ${options.method || 'GET'}`);
    console.log(`${C.bold}Headers:${C.reset}`, JSON.stringify(options.headers, null, 2));
    if (options.body) {
        console.log(`${C.bold}Payload Body:${C.reset}`, JSON.stringify(JSON.parse(options.body), null, 2));
    }

    const response = await fetch(url, options);

    console.log(`\n${C.green}📥 [HTTP RESPONSE INBOUND]${C.reset}`);
    console.log(`${C.bold}Status:${C.reset} ${response.status} ${response.statusText}`);

    const cloneForLog = response.clone();
    try {
        const jsonText = await cloneForLog.json();
        console.log(`${C.bold}Response JSON Body:${C.reset}`, JSON.stringify(jsonText, null, 2));
    } catch {
        const rawText = await cloneForLog.text();
        console.log(`${C.bold}Response Raw Body:${C.reset} ${rawText || '(Empty Response)'}`);
    }
    return response;
}

async function seedSandboxEnvironment() {
    section('0. PROVISIONING SCHEMAS MATCHING SYSTEM BLUEPRINT');

    await admin.auth().createUser({ email: DRIVER_EMAIL, password: GENERIC_PASS, uid: TEST_DRIVER_UID });
    await db.collection('users').doc(TEST_DRIVER_UID).set({
        role: 'driver', status: 'approved', displayName: 'Fleet Operator', email: DRIVER_EMAIL, phone: '+12345', createdAt: admin.firestore.Timestamp.now(), isAvailable: true, activeRideId: TEST_RIDE_ID
    });

    for (const p of TEST_PARENTS) {
        await admin.auth().createUser({ email: p.email, password: GENERIC_PASS, uid: p.uid });
        await db.collection('users').doc(p.uid).set({ role: 'guardian', guardianRole: 'parent', status: 'approved', displayName: p.name, email: p.email, phone: '+5555', createdAt: admin.firestore.Timestamp.now() });
    }

    for (const s of TEST_STUDENTS) {
        const parent = TEST_PARENTS[s.parentIdx];
        await db.collection('students').doc(s.id).set({ studentCode: s.code, name: s.name, class: s.class, activeRideId: TEST_RIDE_ID, createdAt: admin.firestore.Timestamp.now(), createdBy: parent.uid, availableAddresses: [] });
        await db.collection('students').doc(s.id).collection('guardianLinks').doc(parent.uid).set({ parentId: parent.uid, status: 'approved', requestedAt: admin.firestore.Timestamp.now(), approvedAt: admin.firestore.Timestamp.now(), parentSnapshot: { name: parent.name }, studentSnapshot: { name: s.name, studentCode: s.code } });
    }

    generatedStopOrder = [
        { sequenceOrder: 0, type: 'pickup', stopTarget: 'home', tripType: 'toSchool', addressLabel: 'Terry Household', location: new admin.firestore.GeoPoint(3.1400, 101.6880), studentIds: [TEST_STUDENTS[0].id, TEST_STUDENTS[1].id], plannedArrivalTime: admin.firestore.Timestamp.now(), completedAt: null },
        { sequenceOrder: 1, type: 'pickup', stopTarget: 'home', tripType: 'toSchool', addressLabel: 'Kim Household', location: new admin.firestore.GeoPoint(3.1430, 101.6910), studentIds: [TEST_STUDENTS[2].id], plannedArrivalTime: admin.firestore.Timestamp.now(), completedAt: null },
        { sequenceOrder: 2, type: 'pickup', stopTarget: 'home', tripType: 'toSchool', addressLabel: 'Kim Household Annex', location: new admin.firestore.GeoPoint(3.1450, 101.6930), studentIds: [TEST_STUDENTS[3].id], plannedArrivalTime: admin.firestore.Timestamp.now(), completedAt: null },
        { sequenceOrder: 3, type: 'dropoff', stopTarget: 'school', tripType: 'toSchool', addressLabel: 'Alpha Elementary School', location: new admin.firestore.GeoPoint(3.1500, 101.6980), studentIds: [TEST_STUDENTS[0].id, TEST_STUDENTS[1].id, TEST_STUDENTS[2].id], plannedArrivalTime: admin.firestore.Timestamp.now(), completedAt: null },
        { sequenceOrder: 4, type: 'dropoff', stopTarget: 'school', tripType: 'toSchool', addressLabel: 'Beta High School', location: new admin.firestore.GeoPoint(3.1550, 101.7020), studentIds: [TEST_STUDENTS[3].id], plannedArrivalTime: admin.firestore.Timestamp.now(), completedAt: null }
    ];

    await db.collection('rides').doc(TEST_RIDE_ID).set({
        driverId: TEST_DRIVER_UID, rideStatus: 'pending', currentLocation: new admin.firestore.GeoPoint(currentLat, currentLng), currentHeading: 90.0, createdAt: admin.firestore.Timestamp.now(), endedAt: null, youtubeUrl: null, locationWatchUrl: null, driverSnapshot: { displayName: 'Fleet Operator', email: DRIVER_EMAIL, phone: '+12345', vehicleNo: 'ABC-1234', model: 'Transit', color: 'White', seatCapacity: 12.0 }, stopOrder: generatedStopOrder
    });

    for (let i = 0; i < TEST_STUDENTS.length; i++) {
        const s = TEST_STUDENTS[i];
        const parent = TEST_PARENTS[s.parentIdx];
        const pLoc = generatedStopOrder[i === 1 ? 0 : i].location;
        const dLoc = i === 3 ? generatedStopOrder[4].location : generatedStopOrder[3].location;

        await db.collection('rides').doc(TEST_RIDE_ID).collection('rideStudents').doc(s.id).set({
            guardianId: [parent.uid], 
            studentStatus: 'accepted', 
            otpCode: `88390${i}`, 
            etaToStudent: null, 
            pickupLocation: pLoc, 
            dropOffLocation: dLoc, 
            pickupAddress: 'Cached Base Inbound Point', 
            dropOffAddress: 'Target Destination Campus Gate', 
            distanceInKm: 4.5 + i, 
            pickupTime: null, 
            dropOffTime: null, 
            tripType: 'toSchool', 
            studentSnapshot: { name: s.name, studentCode: s.code }, 
            payment: { amount: 15.50 + (i * 2.5), status: 'pending', paymentTime: null }
        });
    }
    console.log(`${C.green}✓ Infrastructure built natively into Firestore.${C.reset}`);
}

async function fetchToken(email) {
    const url = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${config.firebaseWebApiKey}`;
    const res = await loggedFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: GENERIC_PASS, returnSecureToken: true }) });
    const data = await res.json();
    return data.idToken;
}

async function run() {
    try {
        await seedSandboxEnvironment();

        section('IDENTITY TOOLKIT SECURE IDENTITY RESOLUTION');
        driverToken = await fetchToken(DRIVER_EMAIL);

        section('MEDIA ROUTING STREAM SETUP INGESTION CHANNEL');
        const streamRes = await loggedFetch(`${SERVER_URL}/stream/start`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${driverToken}` },
            body: JSON.stringify({ rideId: TEST_RIDE_ID, driverId: TEST_DRIVER_UID })
        });
        const streamData = await streamRes.json();

        if (!streamData.rtmpUrl) {
            console.error(`${C.red}Aborting simulation: Server missing rtmpUrl payload.${C.reset}`);
            return;
        }

        const watchUrl = streamData.watchableUrl || 'FALLBACK_MODE_HLS_ONLY';
        const locationWatchUrl = `${WS_URL}/location/watch/${TEST_RIDE_ID}`;

        await db.collection('rides').doc(TEST_RIDE_ID).update({
            youtubeUrl: watchUrl, locationWatchUrl: locationWatchUrl, rideStatus: 'full'
        });
        console.log(`${C.green}✓ Firestore synchronized with incoming endpoints.${C.reset}`);

        await ask('Press [ENTER] to connect WebSockets and boot your local FFmpeg stream engine.');

        section('1. WEBSOCKET DRIVER HANDSHAKE CHANNEL');
        const wsTargetEndpoint = `${WS_URL}/location/driver/${TEST_RIDE_ID}?token=${driverToken}`;
        console.log(`${C.dim}Connecting to WebSocket URL: ${wsTargetEndpoint}${C.reset}`);

        driverWs = new WebSocket(wsTargetEndpoint);

        driverWs.on('open', () => {
            console.log(`${C.cyan}📡 [WEBSOCKET CONNECTED] Channel successfully established.${C.reset}`);
        });

        driverWs.on('message', (messagePayload) => {
            console.log(`\n${C.cyan}📥 [WEBSOCKET MESSAGE RECEIVED FROM SERVER]${C.reset}\n`, messagePayload.toString());
        });

        section('2. SPARKING SYNTHETIC AUDIO/VIDEO AV INGESTION RUNTIME');
        const ffmpegArgs = [
            '-re', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30',
            '-f', 'lavfi', '-i', 'sine=frequency=400',
            '-vcodec', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast',
            '-acodec', 'aac', '-f', 'flv', streamData.rtmpUrl
        ];
        ffmpegProcess = spawn('ffmpeg', ffmpegArgs);

        ffmpegProcess.stderr.on('data', (d) => {
            const out = d.toString();
            if (out.includes('frame=')) {
                process.stdout.write(`\r${C.dim}[FFMPEG LIVE STREAM METRICS] ${out.trim().split('\n')[0]}${C.reset}`);
            }
        });

        locationInterval = setInterval(() => {
            currentLat += 0.0005;
            currentLng += 0.0003;

            const outboundPacket = {
                type: 'location',
                lat: parseFloat(currentLat.toFixed(6)),
                lng: parseFloat(currentLng.toFixed(6)),
                heading: 95,
                speed: 48,
                timestamp: Date.now()
            };

            if (driverWs && driverWs.readyState === WebSocket.OPEN) {
                console.log(`\n${C.cyan}📤 [WEBSOCKET TRANSMITTING TELEMETRY DATA]${C.reset}\n`, JSON.stringify(outboundPacket, null, 2));
                driverWs.send(JSON.stringify(outboundPacket));
            }
        }, 5000);

        await ask('MULTIPLE-PASSENGER FLOW STREAMING IN REAL TIME. Press [ENTER] to process payments and trigger drop-offs.');

        section('3. RUNNING IN-TRANSIT SETTLEMENT & MASS COMPLETION');
        clearInterval(locationInterval);

        const finalTimestamp = admin.firestore.Timestamp.now();
        const updatedStopOrder = generatedStopOrder.map(stop => ({ ...stop, completedAt: finalTimestamp }));

        await db.collection('rides').doc(TEST_RIDE_ID).update({
            rideStatus: 'completed', endedAt: finalTimestamp, stopOrder: updatedStopOrder
        });

        for (const s of TEST_STUDENTS) {
            await db.collection('rides').doc(TEST_RIDE_ID).collection('rideStudents').doc(s.id).update({
                studentStatus: 'droppedOff', 
                dropOffTime: finalTimestamp, 
                'payment.status': 'paid', 
                'payment.paymentTime': finalTimestamp
            });
        }
        console.log(`${C.green}✓ Firestore ride status set to 'completed'. Passenger payment inner parameters mutated to 'paid'.${C.reset}`);

        await ask('State variables verified in Firestore. Press [ENTER] to execute server teardown routing and purge sandbox resources.');

    } catch (err) {
        console.error(`${C.red}Pipeline interrupted:${C.reset}`, err);
    } finally {
        section('4. CONCLUDING PIPELINE TIMEOUTS AND PURGING DATABASE INTERFACES');

        if (locationInterval) clearInterval(locationInterval);
        if (driverWs) driverWs.close();

        if (ffmpegProcess) {
            console.log(`${C.dim}Sending exit interruption to local video thread...${C.reset}`);
            ffmpegProcess.kill('SIGINT');
        }

        if (driverToken) {
            await loggedFetch(`${SERVER_URL}/stream/stop`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${driverToken}` },
                body: JSON.stringify({ rideId: TEST_RIDE_ID })
            }).catch(() => { });
        }

        console.log(`${C.dim}Purging sandbox document matrix tiers...${C.reset}`);
        for (const s of TEST_STUDENTS) {
            const parent = TEST_PARENTS[s.parentIdx];
            await db.collection('rides').doc(TEST_RIDE_ID).collection('rideStudents').doc(s.id).delete().catch(() => { });
            await db.collection('students').doc(s.id).collection('guardianLinks').doc(parent.uid).delete().catch(() => { });
            await db.collection('students').doc(s.id).delete().catch(() => { });
        }

        await db.collection('rides').doc(TEST_RIDE_ID).delete().catch(() => { });
        await db.collection('users').doc(TEST_DRIVER_UID).delete().catch(() => { });
        await admin.auth().deleteUser(TEST_DRIVER_UID).catch(() => { });

        for (const p of TEST_PARENTS) {
            await db.collection('users').doc(p.uid).delete().catch(() => { });
            await admin.auth().deleteUser(p.uid).catch(() => { });
        }

        console.log(`${C.green}✓ Sandbox accounts decoupled cleanly. Process complete.${C.reset}\n`);
        process.exit(0);
    }
}

run();
