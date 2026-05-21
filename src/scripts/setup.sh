#!/usr/bin/env bash
# setup.sh
# First-time setup helper. Run once after cloning on your VPS.
# Creates .env from the template and reminds you what to fill in.

set -euo pipefail

echo ""
echo "══════════════════════════════════════════════════"
echo "  SDARY VPS Server — First-time Setup"
echo "══════════════════════════════════════════════════"
echo ""

# ── .env ──────────────────────────────────────────────────────────────────────
if [[ -f .env ]]; then
  echo "✓ .env already exists — skipping"
else
  cp .env.example .env
  echo "✓ Created .env from .env.example"
fi

# ── secrets/ ──────────────────────────────────────────────────────────────────
if [[ ! -d secrets ]]; then
  mkdir -p secrets
  echo "✓ Created secrets/ directory"
fi

if [[ ! -f secrets/firebase-service-account.json ]]; then
  echo ""
  echo "⚠  Missing: secrets/firebase-service-account.json"
  echo "   Download from: Firebase Console → Project Settings"
  echo "                  → Service Accounts → Generate new private key"
  echo "   Then: mv ~/your-key.json secrets/firebase-service-account.json"
fi

# ── certs/ ────────────────────────────────────────────────────────────────────
if [[ ! -d certs ]]; then
  mkdir -p certs
  echo "✓ Created certs/ directory"
fi

if [[ ! -f certs/fullchain.pem ]]; then
  echo ""
  echo "⚠  Missing TLS certificates in certs/"
  echo "   Run: certbot certonly --standalone -d YOUR_DOMAIN"
  echo "   Then:"
  echo "     cp /etc/letsencrypt/live/YOUR_DOMAIN/fullchain.pem certs/"
  echo "     cp /etc/letsencrypt/live/YOUR_DOMAIN/privkey.pem   certs/"
fi

# ── Remind what to fill in ────────────────────────────────────────────────────
echo ""
echo "══════════════════════════════════════════════════"
echo "  Fill in these values in .env before starting:"
echo "══════════════════════════════════════════════════"
echo ""
echo "  RTMP_INGEST_BASE      — your domain e.g. rtmp://yourapp.dev/live"
echo "  HLS_BASE_URL          — your domain e.g. https://yourapp.dev/live"
echo "  YOUTUBE_CLIENT_ID     — from Google Cloud Console"
echo "  YOUTUBE_CLIENT_SECRET — from Google Cloud Console"
echo "  YOUTUBE_REFRESH_TOKEN — run: node scripts/get-youtube-token.js"
echo ""
echo "  Then run:  nano .env"
echo ""
echo "  When ready:"
echo "    docker compose up -d            # start containers"
echo "    sudo ./deploy-nginx.sh yourapp.dev  # wire nginx"
echo ""
