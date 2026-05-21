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

const UNIQUE_SEED     = Date.now().toString().slice(-6);
const TEST_RIDE_ID     = `RIDE_STREAM_${UNIQUE_SEED}`;
const TEST_DRIVER_UID  = `DRV_STREAM_${UNIQUE_SEED}`;
const DRIVER_EMAIL   = `test_stream_drv_${UNIQUE_SEED}@domain.com`;
const GENERIC_PASS   = 'TestPassword123!';

const C = { reset: '\x1b[0m', green: '\x1b[32m', red: '\x1b[31m', yellow: '\x1b[33m', cyan: '\x1b[36m', bold: '\x1b[1m', dim: '\x1b[2m' };

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(`\n${C.yellow}${C.bold}👉 ${question}${C.reset}`, ans => { rl.close(); resolve(ans); }));
}

async function run() {
  let ffmpegProcess = null;
  let driverToken = null;

  try {
    console.log(`\n${C.cyan}=== INITIALIZING LIVE VIDEO STREAM SIMULATION WORKFLOW ===${C.reset}`);
    
    await admin.auth().createUser({ email: DRIVER_EMAIL, password: GENERIC_PASS, uid: TEST_DRIVER_UID });
    await db.collection('users').doc(TEST_DRIVER_UID).set({ role: 'driver', status: 'approved', activeRideId: TEST_RIDE_ID });
    await db.collection('rides').doc(TEST_RIDE_ID).set({ driverId: TEST_DRIVER_UID, rideStatus: 'ongoing' });

    const authUrl = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${config.firebaseWebApiKey}`;
    const authRes = await fetch(authUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: DRIVER_EMAIL, password: GENERIC_PASS, returnSecureToken: true }) });
    const authData = await authRes.json();
    driverToken = authData.idToken;

    console.log(`\n${C.dim}Sending POST request to /stream/start...${C.reset}`);
    const streamRes = await fetch(`${SERVER_URL}/stream/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${driverToken}` },
      body: JSON.stringify({ rideId: TEST_RIDE_ID, driverId: TEST_DRIVER_UID })
    });

    const streamData = await streamRes.json();
    if (!streamData.rtmpUrl) {
      console.error(`${C.red}Failed to obtain ingestion paths from server:`, streamData, C.reset);
      return;
    }

    console.log(`\n${C.green}═ SERVER PIPELINE RESPONSE LINKING SUCCESSFUL ═════════════════${C.reset}`);
    console.log(`  • RTMP Ingest Gateway:  ${C.bold}${streamData.rtmpUrl}${C.reset}`);
    console.log(`  • YouTube Watch URL:    ${C.bold}${streamData.watchableUrl || 'FALLBACK_MODE (HLS ONLY)'}${C.reset}`);
    console.log(`  • Fallback Native HLS:  ${C.bold}${streamData.hlsUrl}${C.reset}`);
    console.log(`${C.green}═══════════════════════════════════════════════════════════════${C.reset}\n`);

    await ask('Infrastructure built. Press [ENTER] to launch FFmpeg and stream live encoded binary blocks.');

    console.log(`\n${C.cyan}[FFMPEG ENGINE] Initializing H.264 video pattern compression algorithm...${C.reset}`);
    
    const ffmpegArgs = [
      '-re',
      '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30',
      '-f', 'lavfi', '-i', 'sine=frequency=400',
      '-vcodec', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-preset', 'veryfast',
      '-acodec', 'aac',
      '-f', 'flv',
      streamData.rtmpUrl
    ];

    ffmpegProcess = spawn('ffmpeg', ffmpegArgs);

    ffmpegProcess.stderr.on('data', (data) => {
      const output = data.toString();
      if (output.includes('frame=')) {
        process.stdout.write(`\r${C.dim}[FFMPEG STREAMING STATUS] ${output.trim().split('\n')[0]}${C.reset}`);
      }
    });

    ffmpegProcess.on('close', (code) => {
      console.log(`\n${C.yellow}[FFMPEG TERMINATED] Thread process dropped with exit code: ${code}${C.reset}`);
    });

    console.log(`${C.green}✓ FFmpeg is now streaming actively to your MediaMTX ingest node!${C.reset}`);
    await ask('Streaming live. Check your paths! Press [ENTER] to terminate broadcast pipeline.');

  } catch (err) {
    console.error('Streaming routine exception:', err);
  } finally {
    if (ffmpegProcess) {
      console.log(`\n${C.dim}Killing FFmpeg child loop process...${C.reset}`);
      ffmpegProcess.kill('SIGINT');
    }

    console.log(`${C.dim}Sending POST request to /stream/stop...${C.reset}`);
    if (driverToken) {
      await fetch(`${SERVER_URL}/stream/stop`, {
        box: 'POST',
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${driverToken}` },
        body: JSON.stringify({ rideId: TEST_RIDE_ID })
      }).catch(() => {});
    }

    await db.collection('rides').doc(TEST_RIDE_ID).delete().catch(() => {});
    await db.collection('users').doc(TEST_DRIVER_UID).delete().catch(() => {});
    await admin.auth().deleteUser(TEST_DRIVER_UID).catch(() => {});
    console.log(`${C.green}✓ Test stream session scrubbed clean.${C.reset}\n`);
    process.exit(0);
  }
}

run();
