FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS alpine
RUN apk upgrade --no-cache

# Run the data services directly under their service accounts.
FROM postgres:18-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5 AS postgres
RUN apk upgrade --no-cache && rm /usr/local/bin/gosu
USER 70:70

FROM redis:8-alpine@sha256:7c001f908c1ff6b7cb87fabf75dce17abea4de0f4a4a1e26d94a43a7c2a4ddb2 AS redis
RUN apk upgrade --no-cache
USER redis

# Build Prisma's native engine with the same musl and OpenSSL as the runtime.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base
WORKDIR /app
RUN apk add --no-cache openssl ca-certificates
COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/

FROM base AS dependencies
RUN --mount=type=cache,target=/root/.npm \
    PRISMA_SKIP_POSTINSTALL_GENERATE=1 npm ci --no-audit --no-fund

FROM base AS migration-deps
# Keep the pinned Prisma CLI (an optional client peer), without web or test tooling.
RUN --mount=type=cache,target=/root/.npm \
    PRISMA_SKIP_POSTINSTALL_GENERATE=1 npm ci --workspace=backend --omit=dev --include=optional --no-audit --no-fund \
    && test -f node_modules/prisma/build/index.js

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

FROM base AS api-deps
# Prisma CLI and TypeScript are optional peers of the generated runtime client.
RUN --mount=type=cache,target=/root/.npm \
    npm ci --workspace=backend --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund

# Copy just Node, so npm, Corepack and build tools stay in the build stages.
FROM alpine AS runtime
RUN apk add --no-cache libstdc++ openssl ca-certificates
COPY --from=base /usr/local/bin/node /usr/local/bin/node
WORKDIR /app/backend
COPY backend/package.json ./
ENV HOME=/tmp
USER 1000:1000

FROM runtime AS migrate
COPY --from=migration-deps /app/node_modules /app/node_modules
COPY backend/prisma prisma
COPY docker/compose-migrate.sh /app/docker/
CMD ["node", "../node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM runtime AS api
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000
COPY --from=api-deps /app/node_modules /app/node_modules
COPY --from=build-api /app/node_modules/.prisma /app/node_modules/.prisma
COPY --from=build-api /app/backend/dist dist
EXPOSE 4000
CMD ["node", "dist/index.js"]

FROM alpine AS web
RUN apk add --no-cache nginx gettext-envsubst
ENV API_UPSTREAM=api:4000
COPY docker/nginx.conf /etc/nginx/nexusai.conf.template
COPY --from=build-web /app/frontend/dist /srv
USER 10001:10001
EXPOSE 8080
STOPSIGNAL SIGQUIT
CMD ["sh", "-ec", "envsubst '$API_UPSTREAM' < /etc/nginx/nexusai.conf.template > /tmp/nginx.conf && exec nginx -c /tmp/nginx.conf -g 'daemon off;'"]
