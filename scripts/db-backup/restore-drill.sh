#!/bin/sh
# Restore one dump into a throwaway local PostgreSQL 18 and print what is in it (docs/guides/backups.md, restore drill).
# Usage: restore-drill.sh <file.dump>   (decrypt a .age file first, see the guide)
# Needs Docker. Leaves nothing behind: the container is removed at the end.
set -eu

dump="${1:?usage: restore-drill.sh <file.dump>}"
if [ ! -s "$dump" ]; then
  echo "restore-drill: $dump is missing or empty" >&2
  exit 1
fi

name="thrustq-restore-drill-$$"
cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name "$name" -e POSTGRES_PASSWORD=drill -e POSTGRES_DB=thrustq postgres:18-alpine >/dev/null
echo "restore-drill: waiting for the database"
i=0
until docker exec "$name" pg_isready -U postgres -d thrustq >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then
    echo "restore-drill: the database did not start" >&2
    exit 1
  fi
  sleep 1
done
# pg_isready answers during the init restart; give the second start a moment.
sleep 3

docker cp "$dump" "$name:/tmp/restore.dump"
docker exec "$name" pg_restore --username=postgres --dbname=thrustq --no-owner --exit-on-error /tmp/restore.dump
docker exec "$name" psql -U postgres -d thrustq -c "ANALYZE" >/dev/null

echo "restore-drill: restored. Tables and rows:"
docker exec "$name" psql -U postgres -d thrustq -At -F ' ' -c \
  "select schemaname || '.' || relname, n_live_tup from pg_stat_user_tables order by 1"
echo "restore-drill: OK"
