# syntax=docker/dockerfile:1
# Municipal360 application images (OCI). One Dockerfile, three targets:
#   docker build -f infrastructure/docker/node-app.Dockerfile --build-arg APP=api    --target app      -t m360-api .
#   docker build -f infrastructure/docker/node-app.Dockerfile --build-arg APP=worker --target app      -t m360-worker .
#   docker build -f infrastructure/docker/node-app.Dockerfile                        --target migrator -t m360-migrator .
# Runtime images contain production dependencies only, run as the unprivileged `node` user and need no write
# access to their filesystem (Compose runs them read-only).

ARG NODE_IMAGE=node:26.15.0-trixie-slim

# ---- build: install the workspace, compile, and prune per app ------------------------------------------------
FROM ${NODE_IMAGE} AS build
ARG APP=api
ENV CI=true PNPM_HOME=/pnpm PATH=/pnpm:$PATH
# Node 25+ no longer ships Corepack; install the pinned pnpm (same version as package.json "packageManager").
# pnpm 12 is a native (Rust) binary: its npm package ships a placeholder that its install script replaces, so
# scripts must run for this one package. The version check fails the build if the placeholder survived (it
# would otherwise run as an empty shell script and "succeed" without doing anything).
RUN npm install --global --allow-scripts=pnpm pnpm@12.29.0 && test "$(pnpm --version)" = "12.29.0"
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter="@m360/${APP}..." --filter=@m360/database
RUN pnpm --filter="@m360/${APP}" deploy --prod /out/app \
 && pnpm --filter=@m360/database deploy /out/migrator

# ---- app: api or worker ---------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS app
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=root:root /out/app ./
USER node
CMD ["node", "dist/main.js"]

# ---- migrator: applies Prisma migrations and the reference seed, then exits -----------------------------------
FROM ${NODE_IMAGE} AS migrator
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=root:root /out/migrator ./
USER node
CMD ["sh", "-c", "node node_modules/prisma/build/index.js migrate deploy && node node_modules/prisma/build/index.js migrate deploy --config prisma.tenant.config.ts && node dist/seed.js"]
