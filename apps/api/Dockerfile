# Build from the repository root: docker build -f apps/api/Dockerfile .
FROM node:26-alpine AS build
RUN npm install -g pnpm@11.29.0
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared packages/shared
# The hosted MCP endpoint (`POST /api/mcp`) is made of its tools.
COPY packages/mcp packages/mcp
COPY apps/api apps/api
RUN pnpm install --frozen-lockfile --filter '@thrustq/api...'
RUN pnpm --filter '@thrustq/api...' run build
RUN pnpm --filter @thrustq/api deploy --prod --config.inject-workspace-packages=true /out

FROM node:26-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out .
USER node
CMD ["node", "dist/main.js"]
