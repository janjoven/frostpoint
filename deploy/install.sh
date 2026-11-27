#!/usr/bin/env bash
# FROSTPOINT production install (Docker) — run once with:
#   sudo bash deploy/install.sh
# Safe to re-run: .env, the database volume and the certificate are kept.
# For later code updates use deploy/update.sh.
set -euo pipefail

DOMAIN=frostpoint.amlgroupofcompanies.com
APP_DIR=/home/developer/frostpoint
APP_USER=developer
VHOST=/etc/nginx/sites-available/$DOMAIN.conf
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)

[[ $EUID -eq 0 ]] || { echo "Run with sudo"; exit 1; }
[[ -f $APP_DIR/.env ]] || { echo "$APP_DIR/.env missing (copy .env.example and set secrets)"; exit 1; }
grep -q '^COOKIE_SECURE=true' "$APP_DIR/.env" || { echo ".env must have COOKIE_SECURE=true for HTTPS"; exit 1; }

echo "==> Swap"
# The Vite build is OOM-killed on this 2 GB box without swap.
if [[ -z $(swapon --noheadings) ]]; then
  [[ -f /swapfile ]] || { fallocate -l 2G /swapfile; chmod 600 /swapfile; mkswap /swapfile >/dev/null; }
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
swapon --show

echo "==> Docker"
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq docker.io docker-compose-v2
fi
systemctl enable --now docker
usermod -aG docker "$APP_USER"   # lets $APP_USER run docker without sudo after re-login

echo "==> Build and start containers"
cd "$APP_DIR"
# Build one image at a time: the box has 2 GB RAM and no swap.
"${COMPOSE[@]}" build api
"${COMPOSE[@]}" build web
"${COMPOSE[@]}" up -d
for i in $(seq 1 60); do curl -fsS http://127.0.0.1:8088/api/health >/dev/null 2>&1 && break; sleep 2; done
curl -fsS http://127.0.0.1:8088/api/health >/dev/null || { "${COMPOSE[@]}" logs --tail 60 api; exit 1; }
echo "    containers healthy"

echo "==> nginx vhost"
if [[ ! -f $VHOST ]]; then   # don't clobber certbot's edits on re-run
  install -m 644 "$APP_DIR/deploy/$DOMAIN.conf" "$VHOST"
fi
ln -sf "$VHOST" "/etc/nginx/sites-enabled/$DOMAIN.conf"
nginx -t
systemctl reload nginx

echo "==> HTTPS certificate"
if [[ ! -d /etc/letsencrypt/live/$DOMAIN ]]; then
  certbot --nginx -d "$DOMAIN" --redirect --non-interactive --agree-tos --register-unsafely-without-email
else
  certbot install --nginx --cert-name "$DOMAIN" --redirect --non-interactive || true
fi
nginx -t && systemctl reload nginx

echo
curl -fsS "https://$DOMAIN/api/health" && echo "  <- https://$DOMAIN is live"
echo
echo "Admin login: $(sed -n 's/^SEED_ADMIN_EMAIL=//p' .env) / $(sed -n 's/^SEED_ADMIN_PASSWORD=//p' .env)"
echo "(from $APP_DIR/.env — change it in the app after first login)"
