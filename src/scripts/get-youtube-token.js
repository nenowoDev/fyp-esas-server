import 'dotenv/config'
import { google } from 'googleapis'
import readline from 'readline'

const oauth2Client = new google.auth.OAuth2(
    process.env.YOUTUBE_CLIENT_ID,
    process.env.YOUTUBE_CLIENT_SECRET,
    'http://localhost'
)

const SCOPES = [
    'https://www.googleapis.com/auth/youtube.force-ssl',
]

const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent',
})

console.log('\n──────────────────────────────────────────────────')
console.log('Open this URL in your browser and authorise access:')
console.log('\n' + authUrl + '\n')
console.log('──────────────────────────────────────────────────\n')

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
})

rl.question('Paste the authorisation code here: ', async (code) => {
    rl.close()
    try {
        const { tokens } = await oauth2Client.getToken(code.trim())
        console.log('\n✓ Success! Add this to your .env:\n')
        console.log(`YOUTUBE_REFRESH_TOKEN=${tokens.refresh_token}`)
        console.log('\nKeep this token secret — it grants access to your YouTube channel.')
    } catch (err) {
        console.error('Failed to exchange code:', err.message)
    }
})
