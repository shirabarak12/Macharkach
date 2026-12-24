#!/bin/sh
# Saves the whole database to local/backups. Run: docker compose exec db sh /scripts/backup.sh
set -eu
name="macharkach-$(date +%Y%m%d-%H%M%S).dump"
pg_dump -U postgres -Fc -f "/backups/$name.part" macharkach
mv "/backups/$name.part" "/backups/$name"
echo "Backup saved: local/backups/$name"
