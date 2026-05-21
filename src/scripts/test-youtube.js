import { google } from 'googleapis';
import dotenv from 'dotenv';
import readline from 'readline';

dotenv.config();

const C = {
    reset: '\x1b[0m', red: '\x1b[31m', green: '\x1b[32m',
    yellow: '\x1b[33m', cyan: '\x1b[36m', bold: '\x1b[1m', dim: '\x1b[2m',
    magenta: '\x1b[35m'
};

function section(title) {
    console.log(`\n${C.cyan}${C.bold}=== ${title} ===${C.reset}`);
}

function waitForUser() {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });
    return new Promise(resolve => rl.question(`\n🏃‍♂️ Press [ENTER] to clean up and tear down assets... `, answer => {
        rl.close();
        resolve();
    }));
}

async function testYouTubePipeline() {
    console.log(`\n${C.yellow}================================================================`);
    console.log(`   YOUTUBE API INTERACTIVE DIAGNOSTIC UTILITY`);
    console.log(`================================================================${C.reset}`);

    section('1. PARSING ENVIRONMENT SETTINGS');

    const requiredEnv = ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET', 'YOUTUBE_REFRESH_TOKEN'];
    const missing = requiredEnv.filter(key => !process.env[key]);

    if (missing.length > 0) {
        console.error(`${C.red}❌ Critical Error: Missing .env variables: ${missing.join(', ')}${C.reset}`);
        process.exit(1);
    }

    console.log(`${C.green}✓ All required environment variables found.${C.reset}`);
    console.log(`  • Client ID Prefix:   ${C.dim}${process.env.YOUTUBE_CLIENT_ID.substring(0, 15)}...${C.reset}`);
    console.log(`  • Refresh Token:      ${C.dim}${process.env.YOUTUBE_REFRESH_TOKEN.substring(0, 15)}...${C.reset}`);

    section('2. EXECUTING HANDSHAKE & INITIAL TOKEN REFRESH');

    const redirectUri = process.env.YOUTUBE_REDIRECT_URI || 'http://localhost:8080';
    const oauth2Client = new google.auth.OAuth2(
        process.env.YOUTUBE_CLIENT_ID,
        process.env.YOUTUBE_CLIENT_SECRET,
        redirectUri
    );

    oauth2Client.setCredentials({
        refresh_token: process.env.YOUTUBE_REFRESH_TOKEN
    });

    oauth2Client.on('tokens', (tokens) => {
        if (tokens.access_token) {
            console.log(`${C.green}✓ Global event: New dynamic access token captured successfully.${C.reset}`);
        }
    });

    const youtube = google.youtube({ version: 'v3', auth: oauth2Client });

    try {
        const channelRes = await youtube.channels.list({
            part: ['snippet', 'statistics'],
            mine: true
        });

        const channel = channelRes.data.items?.[0];
        if (!channel) {
            throw new Error('Authentication succeeded, but could not locate an active YouTube Channel for this identity.');
        }

        console.log(`${C.green}✓ Authentication fully authenticated!${C.reset}`);
        console.log(`  • Channel Target:     ${C.bold}${channel.snippet.title}${C.reset}`);
        console.log(`  • Total View Count:   ${C.dim}${channel.statistics.viewCount}${C.reset}`);
    } catch (err) {
        console.error(`\n${C.red}❌ HANDSHAKE FAILURE DETECTED!${C.reset}`);
        console.error(`${C.red}Google Auth Server Message: "${err.message}"${C.reset}`);
        process.exit(1);
    }

    section('3. RUNNING TRANSACTIONS (CREATE BROADCAST & STREAM)');

    let targetBroadcastId = null;
    let targetStreamId = null;
    const mockRideId = `INTERACTIVE_RIDE_${Math.floor(100000 + Math.random() * 900000)}`;

    try {
        console.log(`${C.dim}Testing liveBroadcasts.insert()...${C.reset}`);
        const broadcastRes = await youtube.liveBroadcasts.insert({
            part: ['snippet', 'status', 'contentDetails'],
            requestBody: {
                snippet: {
                    title: `Diagnostic Broadcast — ${mockRideId}`,
                    scheduledStartTime: new Date().toISOString(),
                    description: 'Interactive pipeline test validation instance.'
                },
                status: {
                    privacyStatus: 'unlisted',
                    selfDeclaredMadeForKids: false
                },
                contentDetails: {
                    enableAutoStart: true,
                    enableAutoStop: true,
                    latencyPreference: 'ultraLow',
                    enableDvr: false
                }
            }
        });

        targetBroadcastId = broadcastRes.data.id;
        console.log(`${C.green}✓ Broadcast Node created. ID: ${C.bold}${targetBroadcastId}${C.reset}`);

        console.log(`${C.dim}Testing liveStreams.insert()...${C.reset}`);
        const streamRes = await youtube.liveStreams.insert({
            part: ['snippet', 'cdn'],
            requestBody: {
                snippet: { title: `Diagnostic Stream — ${mockRideId}` },
                cdn: { frameRate: 'variable', ingestionType: 'rtmp', resolution: 'variable' }
            }
        });

        targetStreamId = streamRes.data.id;
        const streamKey = streamRes.data.cdn?.ingestionInfo?.streamName;
        console.log(`${C.green}✓ CDN Stream Node created. ID: ${C.bold}${targetStreamId}${C.reset}`);
        console.log(`  • Derived Ingestion Key: ${C.magenta}${C.bold}${streamKey}${C.reset}`);

        console.log(`${C.dim}Testing liveBroadcasts.bind()...${C.reset}`);
        await youtube.liveBroadcasts.bind({
            part: ['id'],
            id: targetBroadcastId,
            streamId: targetStreamId
        });
        console.log(`${C.green}✓ Live asset binding sequence succeeded.${C.reset}`);

        console.log(`\n${C.yellow}${C.bold}🛑 PIPELINE PAUSED FOR INSPECTION 🛑${C.reset}`);
        console.log(`${C.cyan}The streaming containers have been safely built inside your YouTube account.${C.reset}`);
        console.log(`👉 Open this URL to inspect your Live Control Room:`);
        console.log(`${C.bold}${C.green}https://studio.youtube.com/video/${targetBroadcastId}/livecontrolroom${C.reset}\n`);
        
        console.log(`• Stream Status: Look for a video titled "${C.bold}Diagnostic Broadcast — ${mockRideId}${C.reset}"`);
        console.log(`• Check if the Stream Key matches the key printed above.`);
        
        await waitForUser();

    } catch (err) {
        console.error(`\n${C.red}❌ PIPELINE TRANSACTIONS CRASHED!${C.reset}`);
        console.error(`${C.red}Reason: ${err.message}${C.reset}`);
        await cleanup(youtube, targetBroadcastId, targetStreamId);
        process.exit(1);
    }

    section('4. DE-ALLOCATING AND TEARING DOWN TEST CHANNELS');
    await cleanup(youtube, targetBroadcastId, targetStreamId);

    console.log(`\n${C.green}🏆 SUCCESS: Interactive session closed down cleanly!${C.reset}\n`);
}

async function cleanup(youtube, broadcastId, streamId) {
    if (broadcastId) {
        console.log(`${C.dim}Removing test broadcast ${broadcastId}...${C.reset}`);
        await youtube.liveBroadcasts.delete({ id: broadcastId }).catch(() => { });
    }
    if (streamId) {
        console.log(`${C.dim}Removing test stream configurations ${streamId}...${C.reset}`);
        await youtube.liveStreams.delete({ id: streamId }).catch(() => { });
    }
}

testYouTubePipeline();
