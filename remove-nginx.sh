#!/usr/bin/env bash
# remove-nginx.sh
# Removes the esas-server nginx site config and reloads.
# Run as root or with sudo.

set -euo pipefail

SITES_AVAILABLE="/etc/nginx/sites-available/esas-server"
SITES_ENABLED="/etc/nginx/sites-enabled/esas-server"

echo "→ Removing esas-server nginx config..."

[[ -L "$SITES_ENABLED"   ]] && rm "$SITES_ENABLED"   && echo "  removed symlink"
[[ -f "$SITES_AVAILABLE" ]] && rm "$SITES_AVAILABLE" && echo "  removed config"

echo "→ Testing nginx configuration..."
nginx -t

echo "→ Reloading nginx..."
systemctl reload nginx

echo "✓ esas-server nginx config removed."