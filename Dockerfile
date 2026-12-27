# Build native dependencies and run the API on the same Linux/OpenSSL base.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/

FROM base AS dependencies
RUN --mount=type=cache,target=/root/.npm \
    PRISMA_SKIP_POSTINSTALL_GENERATE=1 npm ci --no-audit --no-fund

# A one-shot job, run once before rolling out a new API version.
FROM dependencies AS migrate
COPY backend/prisma backend/prisma
WORKDIR /app/backend
USER 1000:1000
CMD ["node", "../node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM dependencies AS build-api
COPY backend/prisma backend/prisma
RUN npm run db:generate
COPY backend/tsconfig*.json backend/
COPY backend/src backend/src
RUN npm run build -w backend

FROM dependencies AS build-web
COPY frontend/index.html frontend/tsconfig.json frontend/vite.config.ts frontend/
COPY frontend/public frontend/public
COPY frontend/src frontend/src
RUN npm run build -w frontend

FROM base AS api
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000
# Prisma CLI and TypeScript are optional peers of the generated runtime client.
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace=backend --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund
COPY --from=build-api /app/node_modules/.prisma /app/node_modules/.prisma
COPY --from=build-api /app/backend/dist /app/backend/dist
WORKDIR /app/backend
USER 1000:1000
EXPOSE 4000
CMD ["node", "dist/index.js"]

FROM caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS web
ENV XDG_CONFIG_HOME=/tmp/config XDG_DATA_HOME=/tmp/data
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=build-web /app/frontend/dist /srv
USER 10001:10001
EXPOSE 8080
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
