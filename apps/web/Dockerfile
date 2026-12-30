# Build from the repository root: docker build -f apps/web/Dockerfile .
FROM node:26-alpine AS build
RUN npm install -g pnpm@11.29.0
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/web apps/web
# The build checks that the API client types match the contract (scripts/api-types.ts).
COPY apps/api/openapi.json apps/api/openapi.json
RUN pnpm install --frozen-lockfile --filter '@thrustq/web...'
# Rewrites are fixed at build time (see next.config.ts).
ARG API_URL
ENV API_URL=$API_URL NEXT_TELEMETRY_DISABLED=1
# Error tracking (docs/guides/monitoring.md): both are inlined into the built JavaScript. Railway passes its variables
# as build arguments; without SENTRY_DSN nothing is sent.
ARG SENTRY_DSN
ARG RAILWAY_GIT_COMMIT_SHA
ARG RAILWAY_ENVIRONMENT_NAME
ENV NEXT_PUBLIC_SENTRY_DSN=$SENTRY_DSN NEXT_PUBLIC_SENTRY_RELEASE=$RAILWAY_GIT_COMMIT_SHA \
  NEXT_PUBLIC_SENTRY_ENVIRONMENT=$RAILWAY_ENVIRONMENT_NAME
RUN pnpm --filter '@thrustq/web...' run build

FROM node:26-alpine
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
# The icons of the web app manifest (app/manifest.ts).
COPY --from=build /repo/apps/web/public ./apps/web/public
USER node
CMD ["node", "apps/web/server.js"]
