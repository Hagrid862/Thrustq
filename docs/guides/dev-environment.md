# The dev environment

A deployed copy of the `dev` branch, for trying changes before a release. It is reachable **only through Cloudflare Access**.

| | |
| --- | --- |
| Web app | <https://thrustq-dev.hagrido.com> |
| API | <https://api-thrustq-dev.hagrido.com> (health: `/api/health`) |
| Railway | environment `dev` of project `successful-stillness`, deploys `dev` on every push |
| Services | `web`, `api`, `postgres` (its own database) and `cloudflared`. No `db-backup`: the data is disposable |

## How a request gets in

Browser → Cloudflare Access → Cloudflare Tunnel `thrustq-dev` → `cloudflared` in Railway → `web` or `api` over the private network.

No service in `dev` has a Railway domain or a TCP proxy. **Do not generate one**: it would be a way around Access.

In Cloudflare (none of this is in the repository):

- **Access application `Thrustq dev`** covers both hostnames. Its allow policy is the list of people; sign in with Google or with a one-time PIN by email.
- **Tunnel `thrustq-dev`** routes `thrustq-dev.hagrido.com` to `http://web.railway.internal:3000` and `api-thrustq-dev.hagrido.com` to `http://api.railway.internal:3001`. Both routes have "Protect with Access" on, so `cloudflared` refuses a request without an Access token even if the application is removed.
- **DNS:** two proxied CNAMEs to `<tunnel id>.cfargotunnel.com`.

A new hostname needs all three, the Access application first. Keep it one label under `hagrido.com` (`<name>-thrustq-dev`), which the zone's certificate covers.

## Railway

`.railway/railway.ts` describes both environments. Always name the one you mean, and read the plan before applying:

```bash
railway config plan --environment dev
railway config apply --environment dev
```

Set by hand, with `railway variable set --environment dev`:

| Service | Variable |
| --- | --- |
| `api` | `PUBLIC_APP_URL`, `EMAIL_FROM`, `SIGN_IN_ALLOWLIST` |
| `api` | `SIGN_IN_CODE_SECRET`, generated for `dev` |
| `api` | `RESEND_API_KEY`, a key of its own with sending access only, never production's |
| `cloudflared` | `TUNNEL_TOKEN`, from the tunnel's page in Cloudflare |

A variable set with `--skip-deploys` reaches the service with `railway redeploy --from-source`.

## Sample data

The [seed command](setup.md#seed-data) refuses to run in a deployed environment. To fill `dev`, seed a throwaway local database, add the people to its workspace by invitation through a local API, and copy the rows of the `public` schema over a private SSH tunnel:

```bash
railway connect postgres --environment dev --tunnel-only --port 55440
```

Delete `session`, `sign_in_request` and `rate_limit_counter` before the copy. In the target, empty the `public` tables and load the rows in one transaction with `session_replication_role = replica`. Leave the `drizzle` and `pgboss` schemas alone.

## Limits

- A script or an agent with only an [API token](api-tokens.md) is stopped by Access, the [hosted MCP endpoint](mcp.md) included. It would need an Access service token and a policy for it; there is none.
- A sign-in link opened in a browser that has not passed Access yet may lose its token on the way through the login page. Type the code from the same email instead.
- Web push, attachments in a bucket and error tracking are not set up: their variables are empty, so files are kept in the database.
