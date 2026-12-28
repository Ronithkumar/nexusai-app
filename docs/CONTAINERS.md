# Docker Compose and Kubernetes pods

Use [Compose](../compose.yaml) to run the complete application locally. The [Dockerfile](../Dockerfile) produces three portable application images and two local data service images. Kubernetes can use the same application images with different runtime settings. Cluster resources, image publication, TLS and managed data services belong to the release environment.

## Start locally

Use Docker Desktop in Linux container mode or Docker Engine with BuildKit and [Compose 2.24 or later](https://docs.docker.com/compose/how-tos/environment-variables/set-environment-variables/). From the repository root with Node.js and npm installed, run the following. The helpers only use Node built-ins.

```sh
npm run compose:up
npm run compose:check
docker compose ps -a
```

**Upgrading an existing stack** requires running `npm run compose:up` once. It appends `NEXUSAI_API_DB_PASSWORD` to the original three-secret configuration, preserves existing values and runs the migration job. Docker-only users can rerun the initialization command below. Keep the existing volume and the original owner credential.

Visit **[http://127.0.0.1:8080](http://127.0.0.1:8080)** and choose **Sign up**. There are no seeded credentials. Compose has its own PostgreSQL data. For simultaneous native development, open Vite at `http://localhost:5173`. Using distinct hostnames avoids sharing a development session cookie across ports.

For live answers, place a key from [OpenRouter](https://openrouter.ai/settings/keys) in `backend/.env` under `OPENROUTER_API_KEY`. Create that file if needed. A single assignment is enough for Compose. An existing backend file also works. Apply edits with `docker compose up --wait`. A simple restart reuses the old container environment. Check [model discovery](http://127.0.0.1:8080/api/v1/models) for `configured: true` and a free selection. Only an actual prompt tests provider authorization and capacity.

### Docker-only setup

If Node.js is absent on the host, use the Node image for the one-time initialization. The bind mount below is only used to write a local `.env`. Run from the repository root.

**PowerShell**

```powershell
docker run --rm --network none --mount "type=bind,source=$($PWD.Path),target=/work" -w /work node:24-bookworm-slim node scripts/init-compose.mjs
docker compose up --build --wait
```

**Linux or macOS**

```sh
docker run --rm --network none --user "$(id -u):$(id -g)" --mount "type=bind,source=$PWD,target=/work" -w /work node:24-bookworm-slim node scripts/init-compose.mjs
docker compose up --build --wait
```

The first build needs registry access for base images, Alpine packages, npm dependencies and Prisma engines. App containers use the resulting artifacts without source mounts or a host `node_modules` directory.

## What starts

| Service | Purpose | Ready when |
| --- | --- | --- |
| `postgres` | PostgreSQL 18 stores accounts, sessions, chats and messages on `pgdata` | `pg_isready` accepts TCP connections |
| `redis` | Redis 8 tracks expiring limits in memory | Authenticated `PING` succeeds |
| `migrate` | Runs `prisma migrate deploy` and assigns the local API grants | Exits with code 0, including when no migrations are pending |
| `api` | Compiled Node.js 24 server on port 4000 | Migrations succeeded and both dependencies pass `/health/ready` |
| `web` | Nginx on port 8080 serves the built React client and proxies `/api/*` | API passed startup checks and Nginx serves the entry point |

[Compose dependency conditions](https://docs.docker.com/compose/how-tos/startup-order/) gate startup. Four services should remain running. A stopped `migrate` with exit code 0 is normal. A later dependency outage affects API readiness independently of web liveness.

The [local migration wrapper](../docker/compose-migrate.sh) creates a separate `nexusai_api` login and grants table operations after applying the schema. Update the grants when introducing new tables. The API has no role administration, schema creation or migration privileges. The default migration **image** command remains `prisma migrate deploy`. Production database administrators provision the runtime role separately.

Only the web port is published on host loopback. PostgreSQL, Redis and the migration job share an internal network with the API. The API also joins the application network for web traffic and outbound HTTPS. The [Nginx configuration](../docker/nginx.conf) retains the API path, revalidates HTML and caches hashed assets. [Nginx proxy buffering](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering) and automatic upstream retries are disabled for API requests. The web server answers `/health/live` itself. API readiness and metrics stay on the internal API listener.

## Daily use

| Task | Command or procedure |
| --- | --- |
| Start or rebuild after a code change | `npm run compose:up` |
| Start with existing images | `docker compose up --wait --no-build` |
| Change the port | Set `NEXUSAI_WEB_PORT` in the root `.env`, then run `docker compose up --wait`. Compose also adjusts the allowed origins. |
| Check configuration without printing secrets | `docker compose config --quiet` |
| Check browser entry, routing and catalog without inference | `npm run compose:check` |
| Check API readiness from inside the network | `docker compose exec -T web wget -qO- http://api:4000/health/ready` |
| Review startup failures | `docker compose ps -a` then `docker compose logs --tail 60 migrate api web`. Redact sensitive details before sharing. |
| Stop and keep chat history | `docker compose down` or `npm run compose:down` |

Keep both the generated root `.env` and the named data volume. The [PostgreSQL 18 image](https://hub.docker.com/_/postgres) uses the volume at `/var/lib/postgresql`. The database password is set when the database is created. Changing the password in the file alone will break access. **`docker compose down -v` deletes the project’s volume and its data.** Redis only stores transient counters, which reset on restart.

## Running the images in Kubernetes pods

Build the three targets from the same revision for the CPU architecture of the nodes. The following commands produce local tags. The release process can publish the tested images to the approved registry and select their immutable digests in the workload definitions. The base image indexes and root npm lockfile are pinned. Builds also apply available Alpine updates. Promote the same tested image digests across environments because package repositories change. Review base digests for security updates and rebuild periodically.

```sh
docker build --target migrate -t nexusai-migrate:local .
docker build --target api -t nexusai-api:local .
docker build --target web -t nexusai-web:local .
```

| Target | Runtime configuration | Workload and probes |
| --- | --- | --- |
| `migrate` | Only a direct, migration-capable `DATABASE_URL` is required | One release Job using the image command. Wait for exit 0 before updating API replicas. |
| `api` | `NODE_ENV=production`, `HOST=0.0.0.0`, `PORT=4000`, exact HTTPS `CORS_ORIGINS` and trusted proxy depth. Inject runtime `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET` and `OPENROUTER_API_KEY` from the environment's secret store. | Private HTTP 4000. Use `/health/live` for liveness and `/health/ready` for readiness with a timeout above the 2-second dependency deadline. Allow 30 seconds for termination at default settings. |
| `web` | `API_UPSTREAM=nexusai-api:4000` for an API Service named `nexusai-api` in the same namespace | HTTP 8080 behind an HTTPS ingress. Probe `/health/live` and check `/` for the static entry point. |

- **Networking.** For [two containers in one pod](https://kubernetes.io/docs/concepts/workloads/pods/#pod-networking), set `API_UPSTREAM=127.0.0.1:4000`. For separate pods use the API Service DNS name. The browser always calls relative `/api/v1` paths. PostgreSQL and Redis addresses must resolve from the appropriate workloads.
- **State.** Use durable PostgreSQL and one shared Redis endpoint. All API replicas need the same signing secret and model settings. Keep the runtime database role separate from the migration role. Never copy the local root `.env` into cluster configuration.
- **Permissions.** The API and migration images run as UID 1000 and web as UID 10001. Compose runs web and API with read-only root filesystems, writable `/tmp`, all capabilities dropped and privilege escalation disabled. Mirror these settings in the pod security context and supply a writable temporary volume.
- **Ingress.** Stream responses without buffering or retries. The supplied Nginx configuration replaces untrusted incoming forwarded headers. With Nginx as the only trusted hop, `TRUST_PROXY_HOPS=1` reports Nginx's direct peer. If an ingress sits ahead of Nginx, verify per-client limits and configure a trusted proxy chain at the boundary before relying on client IPs. Restrict direct access to the API and metrics.
- **Verification.** Check secure cookies over HTTPS, sign in, stream a short free answer, reload history, and test cancellation and graceful termination through the actual ingress. See the [environment reference](ENVIRONMENT.md), [operations checklist](DEVOPS-HANDOVER.md) and [QA evidence](QA-REPORT.md).

## Troubleshooting

| Symptom | Resolution |
| --- | --- |
| Missing `NEXUSAI_*` variable | Run `npm run compose:init`. The initializer preserves existing values and adds the runtime credential to older setups. If incomplete, supply the missing entries using [.env.example](../.env.example) as a guide. Preserve existing database credentials. |
| Port already in use | Change `NEXUSAI_WEB_PORT` and apply the new configuration. Use the same hostname consistently in the browser. |
| Migration or API fails | Inspect the failed service and its logs. Check persisted database credentials, migration status and both dependency probes before retrying. |
| Sign-in works on Vite only | Compose has its own database and session key. Register once at the Compose address. |
| No reply | Reapply `backend/.env` with `docker compose up --wait`. Check the [provider guide](PROVIDER.md) for quota, catalog and network causes. |
| API healthy but web fails | Verify `API_UPSTREAM` from the web network, access to port 4000, the browser origin, and the Nginx configuration. |
