#!/usr/bin/env bash
# Redeploy after code changes (rebuilds images; migrations run on api start).
#   bash deploy/update.sh        (needs docker group membership, or run with sudo)
set -euo pipefail
cd /home/developer/frostpoint
COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)

# One image at a time: 2 GB RAM, no swap.
"${COMPOSE[@]}" build api
"${COMPOSE[@]}" build web
"${COMPOSE[@]}" up -d
docker image prune -f >/dev/null

for i in $(seq 1 60); do curl -fsS http://127.0.0.1:8088/api/health >/dev/null 2>&1 && break; sleep 2; done
curl -fsS https://frostpoint.amlgroupofcompanies.com/api/health && echo " ok"
