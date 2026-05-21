import admin from 'firebase-admin';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import readline from 'readline';

const CONFIG_PATH = resolve(process.cwd(), 'test-config.json');
let config;

try {
    config = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
} catch (err) {
    console.error('\x1b[31m═ CRITICAL CONFIGURATION ERROR ═════════════════════════════\x1b[0m');
    console.error('Failed to load local test-config.json from the project root.');
    console.error('\x1b[31m═════════════════════════════════════════════════════════════\x1b[0m\n');
    process.exit(1);
}

if (!admin.apps.length) {
    admin.initializeApp({
        credential: admin.credential.cert(config),
        projectId: config.project_id || 'esas-49934'
    });
}

const db = admin.firestore();
const auth = admin.auth();

const C = {
    reset: '\x1b[0m', red: '\x1b[31m', green: '\x1b[32m',
    yellow: '\x1b[33m', cyan: '\x1b[36m', bold: '\x1b[1m', dim: '\x1b[2m'
};

function ask(question) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise(resolve => rl.question(`${C.yellow}${C.bold}👉 ${question}${C.reset}`, ans => { rl.close(); resolve(ans); }));
}

async function deleteSubcollection(docRef, subcollectionName) {
    const snapshot = await docRef.collection(subcollectionName).get();
    if (snapshot.empty) return 0;

    const batch = db.batch();
    snapshot.docs.forEach(doc => batch.delete(doc.ref));
    await batch.commit();
    return snapshot.size;
}

async function scrubSandboxCollections() {
    console.log(`\n${C.cyan}=== INITIATING TARGETED SANDBOX DATABASE PURGE ===${C.reset}`);
    console.log(`Connected Project Instance: ${C.bold}${config.project_id}${C.reset}\n`);

    let userCount = 0;
    let authCount = 0;
    let studentCount = 0;
    let rideCount = 0;
    let subcollectionCount = 0;

    console.log(`${C.dim}Scanning /users collection for sandbox signatures...${C.reset}`);
    const usersSnapshot = await db.collection('users').get();
    for (const doc of usersSnapshot.docs) {
        if (doc.id.startsWith('DRV_') || doc.id.startsWith('PRN_')) {
            await doc.ref.delete();
            userCount++;
        }
    }

    console.log(`${C.dim}Scanning /students collection and subcollections...${C.reset}`);
    const studentsSnapshot = await db.collection('students').get();
    for (const doc of studentsSnapshot.docs) {
        if (doc.id.startsWith('STU_')) {
            const deletedLinks = await deleteSubcollection(doc.ref, 'guardianLinks');
            subcollectionCount += deletedLinks;

            await doc.ref.delete();
            studentCount++;
        }
    }

    console.log(`${C.dim}Scanning /rides collection, students, and tracking locationLogs...${C.reset}`);
    const ridesSnapshot = await db.collection('rides').get();
    for (const doc of ridesSnapshot.docs) {
        if (doc.id.startsWith('RIDE_')) {
            const deletedStudents = await deleteSubcollection(doc.ref, 'rideStudents');
            
            const deletedLocationLogs = await deleteSubcollection(doc.ref, 'locationLogs');
            const deletedLocations    = await deleteSubcollection(doc.ref, 'locations');
            
            subcollectionCount += (deletedStudents + deletedLocationLogs + deletedLocations);

            await doc.ref.delete();
            rideCount++;
        }
    }

    console.log(`${C.dim}Scanning Firebase Authentication records for sandbox domains...${C.reset}`);

    const authRecords = await auth.listUsers(1000);
    for (const user of authRecords.users) {
        if (user.uid.startsWith('DRV_') || user.uid.startsWith('PRN_') || (user.email && user.email.includes('test_driver_')) || (user.email && user.email.includes('test_guardian_'))) {
            await auth.deleteUser(user.uid);
            authCount++;
        }
    }

    console.log(`\n${C.green}═ SCRUB COMPLETED SUCCESSFULY ═════════════════════════════════${C.reset}`);
    console.log(`  • Parent Documents Purged under /users:    ${C.bold}${userCount}${C.reset}`);
    console.log(`  • Parent Documents Purged under /students: ${C.bold}${studentCount}${C.reset}`);
    console.log(`  • Parent Documents Purged under /rides:    ${C.bold}${rideCount}${C.reset}`);
    console.log(`  • Deep Nested Subcollection Docs Deleted:   ${C.bold}${subcollectionCount}${C.reset}`);
    console.log(`  • Orphaned Firebase Auth Profiles Wiped:   ${C.bold}${authCount}${C.reset}`);
    console.log(`${C.green}═══════════════════════════════════════════════════════════════${C.reset}\n`);
}

async function main() {
    console.log(`${C.red}${C.bold}⚠️ WARNING: This will drop ALL documents matching 'RIDE_', 'DRV_', 'PRN_', or 'STU_' prefixes inside your current database project.${C.reset}`);
    const confirm = await ask('Are you absolutely sure you want to clean this database engine environment? (type "yes" to proceed): ');

    if (confirm.trim().toLowerCase() === 'yes') {
        await scrubSandboxCollections();
    } else {
        console.log(`\n${C.yellow}Scrub cancelled. No data modifications were committed.${C.reset}\n`);
    }
    process.exit(0);
}

main().catch(console.error);
