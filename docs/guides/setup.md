# Setup, CI and deployment

> Issue: [#32](https://github.com/Hagrid862/Thrustq/issues/32). The decisions behind it are in [ADR 0003](../architecture/decisions/0003-backend-and-database.md).

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | Next.js. A UI client only (ADR 0001). |
| `apps/api` | NestJS. All business logic and permission checks. |
| `packages/shared` | zod schemas used by both. |
| `.railway/railway.ts` | The Railway project as code. |
| `spikes/` | Throwaway experiments, outside the workspace and the linter. |

pnpm workspaces, with no extra build orchestrator.

## Run it locally

You need Node.js 26 (`.node-version`), pnpm and Docker.

```bash
pnpm install
cp .env.example .env
docker compose up -d --wait
set -a; source .env; set +a
pnpm dev
```

The web app is on <http://localhost:3000>. It forwards `/api/*` to the API on port 3001, so <http://localhost:3000/api/health> checks the whole chain.

The API starts without a database and reports `"database": "not-configured"`. In production it refuses to start without `DATABASE_URL`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm check` | Everything CI runs on the code: lint, types, tests, build |
| `pnpm lint` / `pnpm format` | Biome, check / fix |
| `pnpm typecheck` | TypeScript, all packages and the Railway file |
| `pnpm test` | Vitest, all packages |
| `docker compose -f compose.smoke.yaml up -d --build --wait` | Build and start the production images |

## Conventions

- **Commits** follow [Conventional Commits](https://www.conventionalcommits.org/). CI checks every commit of a pull request.
- **Branches:** work on a branch and open a pull request into `dev`. `main` is what production runs.
- **Lint and format:** Biome, one tool and one config. The NestJS starter's oxlint and Prettier, or ESLint and Prettier, would be two.
- **Tests:** Vitest, next to the code (`*.test.ts`, API `*.spec.ts`). React components use Testing Library. There is no Storybook yet: Figma is the component catalogue, and Storybook comes when there are enough coded components to browse.
- **API contract:** `apps/api/openapi.json` is generated from the code and committed. The API tests fail when it is stale. Update it with `pnpm --filter @thrustq/api test -u`.
- **Design tokens:** `apps/web/tokens/*.json` is the copy of the Figma variables (values from [tokens](../design/tokens.md)). Style Dictionary turns it into `apps/web/styles/generated/`, which is committed: CSS variables and a [Tailwind 4](https://tailwindcss.com/) theme. After editing the JSON run `pnpm --filter @thrustq/web tokens`; the web build and tests fail when the files are stale. The naming rules are in the [design overview](../design/README.md). In development, <http://localhost:3000/dev/design> lists the tokens and, later, the coded components.

Not set up yet, on purpose: Drizzle migrations (with the first table), pg-boss (with the first queued job).

## CI

`.github/workflows/ci.yml` runs on pull requests and on pushes to `dev` and `main`.

- **check:** commit messages, lint, types, tests against a real PostgreSQL, build.
- **images:** builds both Docker images, starts them with PostgreSQL and calls the API through the web app.

## Secrets

- Local: `.env`, ignored by git. `.env.example` lists the names.
- Production: Railway variables. Set them in the dashboard, never in `.railway/railway.ts`.
- CI needs no secrets.

## Deploy to Railway (one-time, by the owner)

Nothing is deployed yet, because creating the project starts billing.

1. Merge the setup into `main`. Production builds from `main`.
2. Have a Railway account on the Hobby plan. Set the workspace's default region to EU West (Amsterdam), so the database lands there too.
3. In Railway, give the GitHub app access to `Hagrid862/Thrustq`.
4. Install the Railway CLI, then in the repository run `railway login`.
5. Create an empty project named `thrustq` and link it: `railway init --name thrustq`.
6. Preview with `railway config plan`. Check that it lists `postgres`, `api` and `web`, then run `railway config apply`.
7. Give `web` a domain (service, Settings, Networking, Generate Domain). Do **not** give `api` one.
8. Open `https://<domain>/api/health`. It should answer `{"status":"ok","database":"ok"}`.
9. Turn on volume backups for `postgres` before real data goes in.
10. Optional: turn on pull request environments (project settings). They are billed like production.

The Railway file type-checks but has not been applied to a real project. If `plan` rejects the region name or the `API_URL` reference, fix it there.

Railway's older `railway.json` files are deprecated and new services can't use them ([Railway docs](https://docs.railway.com/config-as-code)), hence the TypeScript file.

## Email (Resend)

No code sends email yet. Before sign-in is built:

1. Create a Resend account.
2. Add a domain you own, and add the DNS records Resend shows (SPF, DKIM).
3. Create an API key with sending access only.
4. Set `RESEND_API_KEY` and `EMAIL_FROM` on the `api` service in Railway, and in your local `.env`.
