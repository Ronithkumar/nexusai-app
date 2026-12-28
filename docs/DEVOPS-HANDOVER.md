# DevOps handover

**Status** · Independent QA approved the application for local handover. The repository now includes [Docker Compose and three application images and two local data service images](CONTAINERS.md). Production rollout remains conditional on the target-environment checks below. No cluster or cloud resources were provisioned.

## Runtime contract

| Component | Input | Output and responsibility |
| --- | --- | --- |
| Browser client | Static `frontend/dist/` | React workspace, authentication forms, model selection and SSE rendering. Serves requests through the same origin as `/api/v1` |
| API replica | Compiled `backend/dist/index.js`, generated Prisma client, runtime dependencies, environment | Express listener on one configurable HTTP port. Session validation, conversation operations, provider requests and metrics |
| PostgreSQL | External persistent database | Users, session revocation, conversations, generation leases, messages and token counts |
| Redis | External, shared among API replicas | Expiring rate-limit counters. API requests fail closed on loss of Redis |
| OpenRouter | Dedicated backend credential and free-model allowlist | HTTPS streaming inference. No health probe, test suite or client bundle needs a provider key |

See [component diagram and request sequence](ARCHITECTURE.md), [OpenAPI](openapi.json), [environment matrix](ENVIRONMENT.md) and [security review](SECURITY.md).

### Build and installation

For container builds use the root [Dockerfile](../Dockerfile) with the `migrate`, `api` and `web` targets. Generate and compile on the target platform during the build. Promote the same image digests after testing. Follow the [pod configuration](CONTAINERS.md#running-the-images-in-kubernetes-pods) for workload boundaries, runtime secrets and health checks. The manual workflow below also supports native builds.

Use **Node.js 24 LTS** and npm with the committed root `package-lock.json`. TypeScript, Vite, Tailwind, Prisma CLI and the native build tools are build-time dependencies. The lockfile also includes Vitest, Supertest, Playwright and axe for verification. Generate the Prisma client on a platform compatible with the final Node runtime, CPU, libc and OpenSSL. Windows-generated native engines cannot run on a Linux target.

From the repository root with development dependencies installed for the build, run the following.

```sh
npm ci
npm run db:generate
npm run typecheck
npm run build
```

A clean lockfile install, client generation and production builds were exercised. On Windows, stop API processes before client regeneration because the active query-engine DLL can be locked. Build and migration commands are separate. Do not embed a live database URL or provider key into frontend assets.

- Serve the **contents** of `frontend/dist` on the public origin. Return `index.html` for SPA paths while excluding API and operations paths from rewrites. Use long-lived immutable caching for hashed assets and revalidate the HTML entry point. Do not use the Vite development or preview server as a public production server.
- Keep the API's compiled output, ESM package metadata, installed runtime dependency tree and generated Prisma runtime files together. With the npm workspace layout this includes `node_modules/@prisma/client` and `node_modules/.prisma/client`. Test the final artifact on its target platform.
- Start the compiled API with `npm start` at the root or `node dist/index.js` from `backend/`. Prefer a directly supervised Node process where signal forwarding matters. The application never runs migrations on replica startup.

### Data services and migration ownership

1. Provide a dedicated PostgreSQL database and schema. The local integration run used PostgreSQL 19.0. Apply migrations using a direct database connection and a role with DDL permission. Limit the runtime role to the data access it needs. Require encrypted connections, backups and tested restoration procedures on remote services.
2. Review the checked-in SQL under `backend/prisma/migrations`. Back up existing data. Before rolling out compatible replicas, run **one separate migration task** with the Prisma CLI installed, `DATABASE_URL` pointing to the target, and the command `npm run db:migrate`. It executes `prisma migrate deploy`. Check with `npm exec -w backend -- prisma migrate status`. Stop rollout if migration fails. Never use `db push` or `migrate reset` as a deployment procedure.
3. For future schema changes, introduce compatible columns and indexes first, backfill separately and remove old fields only after previous replicas are gone. A code rollback requires schema compatibility. A destructive schema change needs an explicit recovery plan. Prisma deploy does not produce automatic down migrations.
4. Size the PostgreSQL pool per API replica. The default is five connections per process, plus other database clients. Include rolling-update overlap, migration connections and administrative headroom. For example, eight live replicas and two overlapping replicas can request 50 application connections. Readiness and application queries share the pool.
5. Provide one Redis endpoint and logical database shared by the environment. Tests used Redis 8.0.5. Require private access and authenticated TLS where applicable. The limiter uses Lua with `INCR`, `EXPIRE` and `TTL`, plus `PING` for readiness. Keys expire after 60 seconds. Monitor eviction, connection failures and command latency. Evictions or a restart can reset active quotas.
6. Keep system clocks synchronized. Token expiry and cross-replica generation leases compare timestamps. PostgreSQL is authoritative for session revocation, pending generations and final responses. No sticky session is required after a request ends.

## Configuration and network

Consult [all variables and ranges](ENVIRONMENT.md) before startup. Configuration errors stop the process and report field names. Use `NODE_ENV=production`, the correct `HOST` for the listening interface, explicit HTTPS `CORS_ORIGINS` and an identical high-entropy `JWT_SECRET` on every replica. Rotate the JWT key in coordination with a sign-in reset. Inject `DATABASE_URL`, `REDIS_URL` and `OPENROUTER_API_KEY` at runtime. Set `DEFAULT_MODEL` to a member of `OPENROUTER_MODELS`. Review the [free-only policy](PROVIDER.md).

| Direction | Default | Requirement |
| --- | --- | --- |
| Browser → web origin | HTTPS 443 in production | Static assets and relative `/api/v1` requests share an origin |
| Proxy → API | HTTP 4000 | Default bind is 127.0.0.1. Set `HOST` for the target network and restrict ingress |
| Operational clients → API | Same HTTP port | Allow only approved probes and metric scrapers |
| API → database | PostgreSQL port from URL, commonly 5432 | DNS, authenticated database access and certificate validation |
| API → rate limiter | Redis port from URL, commonly 6379 | DNS, protected Redis access and permitted commands |
| API → provider | HTTPS 443 to `openrouter.ai` | Public GET to `/api/v1/models` and authenticated streaming POST to `/api/v1/chat/completions`, public CA trust, outbound DNS |
| Build and test only | npm registry, Prisma engine distribution, optional browser downloads | Use approved registries, mirrors and caches. Inter fonts are bundled locally |
| Local development only | Vite 5173, API 4000 | `npm run dev` proxies the relative API paths |
| Local Compose only | Loopback 8080 → web 8080 → API 4000 | Nginx serves the SPA and forwards API requests. PostgreSQL, Redis and the API have no published host ports. |
| Browser tests only | Vite preview 5174, test API 4001 | Synthetic AI and isolated services, bound to loopback |

### Reverse proxy and streaming

- Forward `/api/v1` with the prefix intact. Preserve request bodies, Origin, cookies, Set-Cookie, `X-NexusAI`, `X-NexusAI-User` and request/correlation headers. Strip untrusted client-forwarding headers at the edge. Configure a fixed `TRUST_PROXY_HOPS` only when every possible path traverses the stated number of trusted hops. Verify the derived client IP.
- Support streaming POST responses with `text/event-stream` and incremental flush. Disable response buffering, transformation, caching and compression that batches events. Honor `X-Accel-Buffering: no` and `Cache-Control: no-cache, no-store, no-transform`. Propagate downstream disconnects promptly. Disable automatic proxy retries of mutating requests and streams.
- The API sends an SSE comment every 15 seconds. Start with **60 seconds idle timeout** and **at least 130 seconds total request lifetime** for the default 90-second provider deadline. Recalculate the total if changing `AI_TIMEOUT_MS`. Include room for admission, persistence and drain. The Node 30-second incoming request timeout concerns receiving the request body. It does not cap the outgoing SSE response.
- Use at least the API's 64 KiB JSON body allowance at the proxy, with an independent upper bound. The application caps prompt text at 8000 UTF-16 code units. Keep-alive is 5 seconds, header receipt is capped at 10 seconds and a stalled downstream writer has a 10-second drain deadline. Align upstream connection reuse accordingly.
- A 200 stream can finish with a safe error event. Parse the SSE terminal condition in synthetic checks. HTTP success alone does not prove generation succeeded. No SSE replay is provided. Read the saved conversation after a disconnect.
- Validate first-token delivery, partial content, cancellation and persisted status through the real proxy. Verify a model quota error is visible to the browser. No proxy should log the query string, request/response body or cookies.

## Probes, logs and metrics

| GET path | Success | Failure handling |
| --- | --- | --- |
| `/health/live` | 200 with `{"status":"live"}` when the process responds | Restart only for actual process failure |
| `/health/ready` | 200 after `SELECT 1` and Redis `PING` | 503 on dependency failure, drain or the 2000 ms default deadline. Allow more than this time at the probe layer |
| `/metrics` | Prometheus text from the individual replica | Restrict by network. Scrape each instance so counters and gauges can be aggregated correctly |

Probes never contact OpenRouter. A missing key leaves readiness green while generation returns `PROVIDER_UNCONFIGURED`. Check key presence as a release prerequisite using the secret delivery mechanism. Do not print it.

Pino emits newline-delimited JSON to stdout and routes error-level records to stderr. `LOG_LEVEL` defaults to `info`. HTTP records include `requestId`, `correlationId`, `method`, route template, numeric `status`, `elapsedMs` and an optional safe `errorCode`. Incoming UUID correlation IDs may be preserved. Disconnects can log 499. Provider failures after headers may log 200 with an error code. Aggregate on route templates, avoiding IDs, IPs, prompts and dynamic paths in metric labels.

| Metric | Interpretation |
| --- | --- |
| `http_requests_total`, `http_errors_total` | Request throughput and HTTP failures by bounded route/status fields |
| `http_request_duration_seconds` | Histogram through response close, including full stream lifetime |
| `ai_active_streams` | Current open stream work on this replica |
| `ai_provider_requests_total`, `ai_provider_errors_total` | Outbound attempts including retries, and failed attempts including cancellations |
| `ai_provider_latency_seconds` | Histogram of upstream attempts, including time spent consuming the stream |
| `process_*`, `nodejs_*` | Default process and Node metrics available on the host platform |

Measure saturation and latency before choosing alerts. For widespread 503s, check readiness, pool capacity, Redis permissions and DNS. For a provider error spike with healthy probes, check quota, model availability, key permissions, upstream network egress and cancellations. Verify log redaction at every hop.

## Shutdown and sizing

SIGTERM or SIGINT marks the runtime draining, stops accepting requests, signals cancellation to active generations, waits for pending writes and disconnects Redis and Prisma. The default 15-second drain forces open HTTP connections closed at its deadline. The process has an additional 5-second hard-stop guard. Allow at least **30 seconds** of termination grace initially and account separately for any upstream deregistration delay. The application stores partial answers on controlled cancellation when PostgreSQL is available. A hard crash can lose partial tokens. The next writer can reclaim an abandoned generation after the provider deadline plus 15 seconds.

**Initial estimates only** for a low-traffic staging workload, pending representative load tests.

| Component | CPU | Memory | Sizing notes |
| --- | --- | --- | --- |
| One API process | 0.5–1 vCPU | 512 MiB–1 GiB | Password hashing uses roughly 32 MiB per active scrypt operation. Measure concurrent logins, slow clients and long histories |
| Static serving process, if used | 0.1–0.25 vCPU | 64–128 MiB | Cache versioned assets. No frontend Node runtime is needed |
| PostgreSQL | 1–2 vCPU | 2–4 GiB | Start around 10 GiB usable storage plus backups. Monitor text growth, writes, sessions and search plans |
| Redis | 0.25–0.5 vCPU | 128–256 MiB | Measure active accounts, IP cardinality, per-minute burst size and evictions |

## Acceptance and remaining checks

- Install, generate, migrate the isolated test database with `npm run db:migrate:test`, build, then run `npm run test:coverage` and `npm run test:e2e`. Use the [test configuration](ENVIRONMENT.md). The [QA report](QA-REPORT.md) records the initial independent sign-off and the additional provider regression. Both npm audits returned zero findings. Browser tests and API tests deliberately use mocked inference.
- Before external release, run a separate authorized live test with a non-sensitive prompt and a dedicated restricted key. Confirm the requested free model, incremental text, terminal event, stored content after reload and provider-side accounting. Do not substitute a paid variant on failure.
- Verify the actual build target, native dependencies, TLS, secure cookies, secret rotation, forwarded IPs, CSP, database restore, proxy streaming and shutdown under load. Test the supported browser and assistive-technology matrix. Review [known issues](KNOWN-ISSUES.md) with the application owner.

DevOps owns registry publication, base-image updates, infrastructure provisioning, Kubernetes manifests, deployment automation and monitoring deployments.
