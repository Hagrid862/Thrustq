#!/bin/sh
# One backup run: dump the database, check the dump, encrypt it (if BACKUP_AGE_RECIPIENT is set), upload it to R2.
# Exits non-zero on any failure, so the Railway cron run shows as failed. Never prints a secret.
set -eu

need() {
  eval "value=\${$1:-}"
  if [ -z "$value" ]; then
    echo "backup: $1 is not set" >&2
    exit 1
  fi
}

need DATABASE_URL
need R2_BUCKET
need R2_ACCESS_KEY_ID
need R2_SECRET_ACCESS_KEY
if [ -z "${R2_ENDPOINT:-}" ]; then
  need R2_ACCOUNT_ID
  R2_ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
fi

prefix="${BACKUP_PREFIX:-daily}"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

dump="$work/thrustq-$stamp.dump"
echo "backup: dumping the database"
pg_dump --format=custom --no-owner --no-privileges --file="$dump" "$DATABASE_URL"

# A dump that cannot be listed cannot be restored. Better to fail here than at 3 a.m. in a restore.
pg_restore --list "$dump" > "$work/toc.txt"
# Lines starting with ";" are the header, not entries (an empty database still has about 15 of them).
entries="$(grep -vc '^;' "$work/toc.txt" || true)"
if [ "$entries" -lt 10 ]; then
  echo "backup: the dump has only $entries entries, refusing to upload it" >&2
  exit 1
fi

upload="$dump"
name="thrustq-$stamp.dump"
if [ -n "${BACKUP_AGE_RECIPIENT:-}" ]; then
  age --recipient "$BACKUP_AGE_RECIPIENT" --output "$dump.age" "$dump"
  upload="$dump.age"
  name="$name.age"
  echo "backup: encrypted with age"
else
  # The dump holds every email address and all issue text: plain text is an explicit choice, not a forgotten variable.
  if [ "${BACKUP_ALLOW_UNENCRYPTED:-}" != "1" ]; then
    echo "backup: BACKUP_AGE_RECIPIENT is not set; set it, or set BACKUP_ALLOW_UNENCRYPTED=1 to upload plain text" >&2
    exit 1
  fi
  echo "backup: WARNING the dump is NOT encrypted"
fi

size="$(wc -c < "$upload" | tr -d ' ')"

export RCLONE_LOG_LEVEL=ERROR
export RCLONE_CONFIG_R2_TYPE=s3
export RCLONE_CONFIG_R2_PROVIDER=Cloudflare
export RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"
export RCLONE_CONFIG_R2_ENDPOINT="$R2_ENDPOINT"
# The token is scoped to the one bucket, so rclone must not try to create or list buckets.
export RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true

target="r2:$R2_BUCKET/$prefix/$name"
echo "backup: uploading $size bytes to $R2_BUCKET/$prefix/$name"
rclone copyto "$upload" "$target"

remote="$(rclone size --json "$target" | sed -n 's/.*"bytes":\([0-9]*\).*/\1/p')"
if [ "$remote" != "$size" ]; then
  echo "backup: the uploaded object has $remote bytes, expected $size" >&2
  exit 1
fi
echo "backup: done $name ($size bytes, $entries entries)"
