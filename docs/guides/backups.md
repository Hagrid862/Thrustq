# Database backups and the restore drill

> Issue: [#144](https://github.com/Hagrid862/Thrustq/issues/144). Code: `scripts/db-backup/`, the `db-backup` service in `.railway/railway.ts`.

Railway's own volume backups are a Pro plan feature and this project runs on Hobby, so the database is backed up with `pg_dump` instead: a Railway **cron service** dumps `postgres` every night and uploads the dump to a private **Cloudflare R2** bucket. R2 is a different provider from the database on purpose: losing the Railway project or account must not lose the backups with it. If the project moves to Pro later, volume backups become a second layer; this one stays.

## How it works

| Part | Value |
| --- | --- |
| Service | `db-backup` in the Railway project, built from `scripts/db-backup/Dockerfile` (PostgreSQL 18 client, `rclone`, `age`). No public domain. |
| Schedule | `0 3 * * *`: every day at 03:00 UTC. Railway starts the service, it runs `backup.sh` and exits. |
| Source | `DATABASE_URL` of the `postgres` service, over the private network. The database has no public address. |
| Format | `pg_dump --format=custom` of the whole database (`public` and `pgboss`), without owners and grants. |
| Checks before upload | the dump lists with `pg_restore --list` and has at least 10 entries (the header lines do not count); after upload the object size in R2 equals the local size. A run that fails a check exits non-zero and shows as failed in Railway. |
| Bucket | `thrustq-db-backups` in the Cloudflare account "Personal", location hint `weur`, private. |
| Object name | `daily/thrustq-<UTC time>.dump`, or `.dump.age` when encrypted. |
| Retention | **30 days**: a lifecycle rule on the bucket deletes older objects. One dump a day means about 30 dumps. Stale multipart uploads are aborted after a day. |
| Bucket lock | A lock rule keeps every object for **14 days**: nobody can delete or overwrite a dump younger than that, not even with the token stored in Railway. Someone who gets into Railway cannot wipe the recent backups. The lock is shorter than the 30 days of retention, so the lifecycle rule still deletes. |
| Recovery point | up to 24 hours of data can be lost (no point-in-time recovery). Change the cron schedule for a smaller window. |
| Cost | R2 includes 10 GB-month of storage, free egress and 1 million writes a month. The service runs for seconds a day. |

A new environment: set the R2 variables **before** the first 03:00 UTC run, or that run fails. With `BACKUP_MONITOR_URL` set, a failed or missing run sends an email ([monitoring](monitoring.md#backup-monitor)).

## Variables of the `db-backup` service

Set them in Railway, never in the repository. `DATABASE_URL` is wired by `.railway/railway.ts`.

| Variable | What |
| --- | --- |
| `R2_ACCOUNT_ID` | The Cloudflare account id (not a secret): the endpoint is `https://<id>.r2.cloudflarestorage.com`. |
| `R2_BUCKET` | `thrustq-db-backups` |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | An R2 API token, **Object Read & Write**, limited to that one bucket. Cloudflare dashboard, R2, Manage API tokens. |
| `BACKUP_AGE_RECIPIENT` | The **public** key of an [age](https://age-encryption.org) key pair; with it set, every dump is encrypted before upload. |
| `BACKUP_MONITOR_URL` | Optional: where the run reports its start and result ([monitoring](monitoring.md#backup-monitor)). |
| `BACKUP_ALLOW_UNENCRYPTED` | Set to `1` to upload plain text when there is no `BACKUP_AGE_RECIPIENT`. Without both, the run fails: a forgotten variable must not turn into plain-text dumps. |

Encrypt (a dump holds every email address, issue text and hashed sign-in tokens): make a key pair once on your own machine, keep the private key in a password manager, and put only the public key (`age1…`) in `BACKUP_AGE_RECIPIENT`:

```bash
age-keygen -o thrustq-backup.key      # prints "Public key: age1…"; the file holds the private key
```

A lost private key makes every encrypted dump unreadable. Never put the private key in Railway or in the repository.

## Run a backup now

With the Railway CLI, linked to the project (`railway link`):

```bash
railway cron run --service db-backup
railway cron list --service db-backup    # the run shows after a few minutes
```

`cron run` starts a run outside the schedule ([Railway docs](https://docs.railway.com/cli/cron)). Do not count on a redeploy for this: the docs do not say that it starts one. Then check the log for `backup: done …` and the bucket for the new object.

## Restore drill

Restore into a throwaway local database, never into production ([that](#restore-into-production) has steps of its own). The drill needs Docker and a dump from the bucket.

```bash
# 1. Fetch the newest dump. A token with Object Read is enough (rclone from https://rclone.org, or the Cloudflare dashboard).
export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
export RCLONE_CONFIG_R2_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
export RCLONE_CONFIG_R2_ACCESS_KEY_ID=<key id> RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=<secret>
newest=$(rclone lsf r2:thrustq-db-backups/daily/ | sort | tail -1)
rclone copyto "r2:thrustq-db-backups/daily/$newest" "./$newest"

# 2. If it ends in .age, decrypt it with the private key (brew install age).
age -d -i thrustq-backup.key -o restore.dump "$newest"      # skip when the file is a plain .dump

# 3. Restore it into a fresh PostgreSQL 18 in Docker, print the tables and row counts, remove the container.
scripts/db-backup/restore-drill.sh restore.dump
```

The script ends with `restore-drill: OK` and the list of tables with their row counts. Compare them with what you expect (for example the issue count shown in the app). To try the application on the restored data, run `docker run -p 5433:5432 …` yourself with the same steps, then start the API with that `DATABASE_URL`.

### Drill log

| Date | Dump | Result |
| --- | --- | --- |
| 2026-12-15 | A test database (50 rows) through the real `backup.sh` into a local S3 (MinIO), plain and encrypted | Passed: upload size check, `age` round trip, `restore-drill.sh` restored 7 tables with 50 issue rows. |
| 2026-12-15 | Production, `daily/thrustq-20261215T095423Z.dump.age` (137,749 bytes encrypted, 136,058 decrypted, 273 entries), the first run of the `db-backup` service, started by hand | Passed. Nikodem downloaded it from R2, decrypted it with the private `age` key (a post-quantum `age1pq1…` key, age 1.3) and ran `restore-drill.sh`: it ended `restore-drill: OK`, with 13 `pgboss` and 26 `public` tables restored without an error, among them 1 workspace, 1 team, 1 project, 1 user, 1 issue, 3 sessions and 42 rate limit counters. Proves that the key pair works end to end. |
| 2026-12-25 | Two test databases at migration `0025`, 1,000 issues (1 MB) and 50,000 issues (81 MB) | Passed: dumped in 0.2 s and 4 s, restored in 0.6 s and 4.7 s, every row of every table identical. Then the steps below, with browsers that had synced past the dump. |

## Restore into production

The last resort, and the owner's decision: everything written since the dump is lost. Rehearsed locally on 2026-12-25, **never in production**. It restores beside the damaged database, so that one is kept and `DATABASE_URL` stays as it is.

1. Take one more dump of the damaged database, and write down `select max(last_seq) from workspace_counter;`.
2. Stop `api` (remove its deployment). Browsers keep what people write meanwhile and send it later.
3. Restore into a new database on the same server, with `<database>` the name in `DATABASE_URL`:

   ```bash
   createdb restored
   pg_restore --dbname=restored --no-owner --exit-on-error restore.dump
   ```

4. In `restored`, with the number from step 1. Without it, a device that synced past the dump could miss changes for good:

   ```sql
   update workspace_counter set last_seq = <number> + 1000000, expired_seq = <number> + 1000000;
   analyze;
   ```

5. Swap them, connected to the database `postgres`:

   ```sql
   alter database <database> rename to damaged;
   alter database restored rename to <database>;
   ```

6. Start the `api` of the release the dump is from, or a later one, which migrates it first.

Each device then downloads the workspace again and sends the changes it still had queued. Whoever signed in after the dump signs in again; the queue waits for that. Emails and webhooks that were waiting when the dump was made may be sent a second time. Drop `damaged` when nothing is needed from it.
