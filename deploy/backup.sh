#!/bin/sh
# Daily consistent backup of the shop database. Cron: 0 2 * * * /opt/bahi/deploy/backup.sh
# Copy /opt/bahi-backups off the server too (rclone, or your provider's snapshots).
set -e
mkdir -p /opt/bahi-backups
docker compose -f /opt/bahi/docker-compose.yml exec -T bahi node -e "
const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('/data/bahi.db');
d.exec(\"VACUUM INTO '/data/backup.db'\")"
docker compose -f /opt/bahi/docker-compose.yml cp bahi:/data/backup.db /opt/bahi-backups/bahi-$(date +%F).db
docker compose -f /opt/bahi/docker-compose.yml exec -T bahi rm -f /data/backup.db
find /opt/bahi-backups -name 'bahi-*.db' -mtime +30 -delete
