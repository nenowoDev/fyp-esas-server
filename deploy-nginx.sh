#!/usr/bin/env bash
# deploy-nginx.sh
# Copies the SDARY nginx site config into the host nginx, tests, and reloads.
# Run as root or with sudo.
#
# Usage:
#   sudo ./deploy-nginx.sh YOUR_DOMAIN
#   sudo ./deploy-nginx.sh          # uses DOMAIN env var or prompts

set -euo pipefail

# ── Resolve domain ─────────────────────────────────────────────────────────────

DOMAIN="${1:-${DOMAIN:-}}"

if [[ -z "$DOMAIN" ]]; then
  read -rp "Enter your domain (e.g. yourapp.dev): " DOMAIN
fi

if [[ -z "$DOMAIN" ]]; then
  echo "ERROR: domain is required." >&2
  exit 1
fi

echo "→ Deploying nginx config for domain: $DOMAIN"

# ── Paths ──────────────────────────────────────────────────────────────────────

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC_CONF="$SCRIPT_DIR/nginx.conf"
SITES_AVAILABLE="/etc/nginx/sites-available/esas-server"
SITES_ENABLED="/etc/nginx/sites-enabled/esas-server"

# ── Check nginx is installed ───────────────────────────────────────────────────

if ! command -v nginx &>/dev/null; then
  echo "ERROR: nginx is not installed on this host." >&2
  exit 1
fi

# ── Substitute domain placeholder ─────────────────────────────────────────────

# Write a temporary copy with YOUR_DOMAIN replaced by the real domain
TMP_CONF="$(mktemp)"
sed "s/YOUR_DOMAIN/$DOMAIN/g" "$SRC_CONF" > "$TMP_CONF"

# ── Install config ─────────────────────────────────────────────────────────────

echo "→ Copying config to $SITES_AVAILABLE"
cp "$TMP_CONF" "$SITES_AVAILABLE"
rm "$TMP_CONF"

# Enable the site (idempotent symlink)
if [[ ! -L "$SITES_ENABLED" ]]; then
  echo "→ Enabling site (creating symlink)"
  ln -s "$SITES_AVAILABLE" "$SITES_ENABLED"
else
  echo "→ Site already enabled"
fi

# ── Test nginx config ──────────────────────────────────────────────────────────

echo "→ Testing nginx configuration..."
if ! nginx -t; then
  echo "ERROR: nginx config test failed. Rolling back." >&2
  rm -f "$SITES_AVAILABLE" "$SITES_ENABLED"
  exit 1
fi

# ── Reload nginx ───────────────────────────────────────────────────────────────

echo "→ Reloading nginx..."
systemctl reload nginx

echo ""
echo "✓ Done. SDARY is now routed through nginx for $DOMAIN"
echo ""
echo "  HTTPS API:    https://$DOMAIN/stream/start"
echo "  WebSocket:    wss://$DOMAIN/location/driver/{rideId}"
echo "  HLS stream:   https://$DOMAIN/live/{rideId}/index.m3u8"
echo "  Health check: https://$DOMAIN/health"
echo ""
echo "  To remove:    sudo ./remove-nginx.sh"