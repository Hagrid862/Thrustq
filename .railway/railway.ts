// The Railway project as code (ADR 0003). Preview with `railway config plan`, then `railway config apply`.
// Nothing here is applied automatically. See docs/guides/setup.md.
// Two environments: `production` and `dev` (docs/guides/dev-environment.md). Name the one you mean:
// `railway config plan --environment production` or `--environment dev`.
import { defineRailway, github, image, postgres, preserve, project, service } from 'railway/iac';

const region = { 'europe-west4': 1 };

export default defineRailway((railway) => {
  const dev = railway.isEnvironment('dev');
  const source = github('Hagrid862/Thrustq', { branch: dev ? 'dev' : 'main' });
  const db = postgres('postgres');
  const clientIpHeader = dev ? 'cf-connecting-ip' : 'x-real-ip';

  // Private: no public domain. Only `web` reaches it (in `dev`, the tunnel too).
  const api = service('api', {
    source,
    healthcheck: '/api/health',
    // Runs in the new image before it takes traffic. Migrations follow expand, then contract (ADR 0002), so the
    // old version keeps working on the migrated database until the new one replaces it.
    preDeploy: 'node dist/database/migrate.js',
    replicas: region,
    env: {
      RAILWAY_DOCKERFILE_PATH: 'apps/api/Dockerfile',
      DATABASE_URL: db.env.DATABASE_URL,
      PORT: '3001',
      // Set in the dashboard, never here. The API does not start without them (docs/guides/setup.md, Email).
      RESEND_API_KEY: preserve(),
      EMAIL_FROM: preserve(),
      // The `web` domain, e.g. https://thrustq.example.com: sign-in links point there (docs/guides/setup.md, Sign-in).
      PUBLIC_APP_URL: preserve(),
      // The HMAC key of sign-in codes. Generate it once; changing it voids sign-in emails already sent.
      SIGN_IN_CODE_SECRET: preserve(),
      // Optional: addresses that may sign in without an invitation (D17).
      SIGN_IN_ALLOWLIST: preserve(),
      // Optional: the error tracker's project (docs/guides/monitoring.md). Set in the dashboard.
      // Optional: web push stays off without the two keys (docs/guides/setup.md, Web push).
      VAPID_PUBLIC_KEY: preserve(),
      VAPID_PRIVATE_KEY: preserve(),
      VAPID_SUBJECT: preserve(),
      // Optional: the GitHub App stays off unless this is `on` (docs/guides/github-app.md).
      GITHUB_APP: preserve(),
      // Optional: push to the mobile app stays off without these (docs/guides/setup.md, Mobile push).
      APNS_PRIVATE_KEY: preserve(),
      APNS_KEY_ID: preserve(),
      APNS_TEAM_ID: preserve(),
      APNS_BUNDLE_ID: preserve(),
      FCM_SERVICE_ACCOUNT: preserve(),
      SENTRY_DSN: preserve(),
      // Optional: attached files (docs/guides/setup.md, Attachments). Without a bucket they are kept in the database.
      // Set in the dashboard.
      ATTACHMENT_WORKSPACE_LIMIT_MB: preserve(),
      S3_ENDPOINT: preserve(),
      S3_BUCKET: preserve(),
      S3_REGION: preserve(),
      S3_ACCESS_KEY_ID: preserve(),
      S3_SECRET_ACCESS_KEY: preserve(),
      // The one header the edge writes the client's address in, whatever the client sent, and `web` passes on
      // (apps/api/src/common/client-ip.ts). Railway's edge writes X-Real-IP; in `dev` the edge is Cloudflare's. With
      // it set, X-Forwarded-For is not read. The rate limits keep their defaults.
      TRUSTED_CLIENT_IP_HEADER: clientIpHeader,
      // Not read while the header above is set. It stays so that a release from before the header still starts.
      TRUSTED_PROXY_HOPS: '1',
      // Seconds between SIGTERM and SIGKILL (Railway's deployment draining time). The job runner lets running jobs
      // finish for JOBS_STOP_TIMEOUT_SECONDS (25 by default) within it, then fails the rest for a retry. The cleanup
      // schedule and the other job settings keep their defaults (docs/guides/setup.md, Background jobs).
      RAILWAY_DEPLOYMENT_DRAINING_SECONDS: '30',
    },
  });

  const web = service('web', {
    source,
    healthcheck: '/',
    replicas: region,
    env: {
      RAILWAY_DOCKERFILE_PATH: 'apps/web/Dockerfile',
      // Read at build time (see apps/web/next.config.ts). Railway fills in the ${{...}} reference.
      // biome-ignore lint/suspicious/noTemplateCurlyInString: Railway's variable syntax, not a JS template
      API_URL: 'http://${{api.RAILWAY_PRIVATE_DOMAIN}}:3001',
      // Optional, read at build time too: the web app's own project in the error tracker.
      SENTRY_DSN: preserve(),
      // The same as `api`'s, for the per-address limit of the browser's error tunnel.
      TRUSTED_CLIENT_IP_HEADER: clientIpHeader,
      // In `dev` the tunnel calls `web` over the private network, so its port is fixed and it listens on IPv6 too.
      ...(dev ? { PORT: '3000', HOSTNAME: '::' } : {}),
    },
  });

  // `dev` has no public Railway domain. Its only way in is this Cloudflare tunnel, behind Cloudflare Access
  // (docs/guides/dev-environment.md). The routes are set in Cloudflare, not here.
  if (dev) {
    const cloudflared = service('cloudflared', {
      source: image('cloudflare/cloudflared:2026.12.2'),
      start: 'cloudflared --no-autoupdate tunnel run',
      healthcheck: '/ready',
      replicas: region,
      env: {
        // The tunnel's token, from the Cloudflare dashboard. Set with `railway variable set --stdin`, never here.
        TUNNEL_TOKEN: preserve(),
        TUNNEL_METRICS: '0.0.0.0:2000',
        PORT: '2000',
      },
    });

    return project('thrustq', { resources: [db, api, web, cloudflared] });
  }

  // Daily dump of the database to a Cloudflare R2 bucket (docs/guides/backups.md). A cron service: it starts at the
  // schedule, runs `scripts/db-backup/backup.sh` and exits. No public domain, no port. It reads the database over the
  // private network.
  const dbBackup = service('db-backup', {
    source,
    deploy: {
      cronSchedule: '0 3 * * *', // 03:00 UTC every day
      restartPolicyType: 'NEVER', // a failed run shows as failed; the next one is the next night
    },
    env: {
      RAILWAY_DOCKERFILE_PATH: 'scripts/db-backup/Dockerfile',
      DATABASE_URL: db.env.DATABASE_URL,
      // Set in the dashboard or with `railway variables`, never here (docs/guides/backups.md).
      R2_ACCOUNT_ID: preserve(),
      R2_BUCKET: preserve(),
      R2_ACCESS_KEY_ID: preserve(),
      R2_SECRET_ACCESS_KEY: preserve(),
      // The public key of an age key pair: every dump is encrypted with it. Without it the run fails, unless
      // BACKUP_ALLOW_UNENCRYPTED=1 says plain text is fine.
      BACKUP_AGE_RECIPIENT: preserve(),
      BACKUP_ALLOW_UNENCRYPTED: preserve(),
      // Optional: the check-in URL of the cron monitor (docs/guides/monitoring.md).
      BACKUP_MONITOR_URL: preserve(),
    },
  });

  return project('thrustq', { resources: [db, api, web, dbBackup] });
});
