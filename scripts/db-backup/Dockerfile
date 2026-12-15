# Daily database backup (docs/guides/backups.md): pg_dump, optional age encryption, upload to Cloudflare R2.
# The client must match the server's major version: the `postgres` service runs PostgreSQL 18.
FROM postgres:18-alpine

RUN apk add --no-cache rclone age

COPY scripts/db-backup/backup.sh /usr/local/bin/backup.sh
RUN chmod 0755 /usr/local/bin/backup.sh

USER postgres
# The base image starts a database server; this one only runs the backup and exits.
ENTRYPOINT []
CMD ["/usr/local/bin/backup.sh"]
