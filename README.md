# SDARY VPS Server

Node.js server handling GPS WebSocket relay and HLS stream lifecycle for the SDARY ride-pooling app.

## Stack

- **Fastify** — HTTP server (`/stream/start`, `/stream/stop`, `/health`)
- **ws** — WebSocket server (GPS fan-out, shares the same port as HTTP)
- **Firebase Admin SDK** — token verification + Firestore batch writes
- **mediamtx or nginx-rtmp** — RTMP ingest + HLS repackaging (separate process, same VPS)

## Port layout

| Port | Service |
|------|---------|
| 3000 | HTTP + WebSocket (this server) |
| 1935 | RTMP ingest (mediamtx / nginx-rtmp) |
| 80/443 | nginx reverse proxy (HTTPS + HLS serving) |

## Setup

### 1. Clone the repo onto your VPS

```bash
git clone ...
cd vps-server
```

### 2. Firebase service account

Download from Firebase Console → Project Settings → Service Accounts → Generate new private key

```bash
mkdir -p secrets
mv ~/your-key.json secrets/firebase-service-account.json
```

**Never commit `secrets/`.** Add it to `.gitignore`.

### 3. TLS certificate (required for `.dev` domains and WSS)

```bash
apt install certbot
certbot certonly --standalone -d yourapp.dev
# Certificates land at /etc/letsencrypt/live/yourapp.dev/
```

### 4. Edit docker-compose.yml

Replace `YOUR_DOMAIN` with your actual domain.

### 5. Start the containers

```bash
docker compose up -d
```

Starts two containers:

| Container | Role | Ports |
|---|---|---|
| `sdary-app` | Node.js GPS relay + stream API | `127.0.0.1:3000` (localhost only) |
| `sdary-mediamtx` | RTMP ingest + HLS output | `1935` (public), `127.0.0.1:8888` (localhost only) |

### 6. Drop the nginx config into your existing nginx

```bash
sudo ./deploy-nginx.sh yourapp.dev
```

This script:
- Substitutes your domain into `nginx.conf`
- Copies it to `/etc/nginx/sites-available/sdary`
- Creates the symlink in `sites-enabled`
- Runs `nginx -t` — rolls back automatically if the test fails
- Reloads nginx

To remove later:
```bash
sudo ./remove-nginx.sh
```

### 7. View logs

```bash
docker compose logs -f sdary-app        # Node.js
docker compose logs -f sdary-mediamtx   # RTMP events
journalctl -u nginx -f                  # host nginx
```

### Local development (no Docker)

```bash
npm install
cp .env.example .env
# fill in values
npm run dev
```

## WebSocket endpoints

> **Auth token goes in the `?token=` query param** (NOT a `Sec-WebSocket-Protocol:
> Bearer <token>` subprotocol — the `ws` library rejects the space in "Bearer …"
> with HTTP 400 before auth runs). Clients must also dial an explicit port (`:443`
> for `wss`). See `extractWsToken()` server-side.

### Driver (push GPS)
```
wss://YOUR_DOMAIN:443/location/driver/{rideId}?token=<firebase_id_token>
```

### Guardian (receive GPS)
```
wss://YOUR_DOMAIN:443/location/watch/{rideId}?token=<firebase_id_token>
```

## Message protocol

### Driver → Server
```json
{ "type": "location", "lat": 3.12, "lng": 101.56, "heading": 184.5, "speed": 42.0, "timestamp": 1716000000000 }
{ "type": "end" }
```

### Server → Driver
```json
{ "type": "saved", "logCount": 847 }
{ "type": "error", "message": "..." }
```

### Server → Guardian
```json
{ "type": "catchUp", "entries": [ { "lat": 3.12, "lng": 101.56, "heading": 184.5, "speed": 42.0, "timestamp": 1716000000000 } ] }
{ "type": "location", "lat": 3.12, "lng": 101.56, "heading": 184.5, "speed": 42.0, "timestamp": 1716000000000 }
{ "type": "ended" }
```
On join, a late watcher first receives a single `catchUp` batch (the buffered path
so far), then live `location` frames. Terminal close codes: `4403` forbidden,
`4404` not found, `4409` ride completed (clients do not reconnect on these).

## Security model

Every connection (HTTP and WS) requires a valid Firebase ID token.
The server additionally cross-checks Firestore to verify:
- The driver owns the ride they are connecting to
- The guardian has a student enrolled in the ride

## Flutter pubspec.yaml dependencies needed

```yaml
web_socket_channel: ^2.4.0
```