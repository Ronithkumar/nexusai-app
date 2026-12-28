# Environment reference

Copy [backend/.env.example](../backend/.env.example) to `backend/.env` for local development. Environment variables injected by the process take precedence. Start via the npm scripts so the working directory resolves correctly. Production should inject secrets at runtime. Never store them in a web build, repository, shell history or logs.

## Docker Compose and pod settings

From the repository root, `npm run compose:init` creates an ignored `.env` from [the Compose template](../.env.example). Each secret is generated from 32 random bytes and encoded as hex for use in URLs. For an older three-secret setup, the initializer appends only the missing API database credential. It keeps existing values. The five names below belong to the Compose configuration and are separate from the API's own environment.

| Root variable | Local use |
| --- | --- |
| `NEXUSAI_WEB_PORT` | Host loopback port, default 8080. Sets the published port and both allowed browser origins. |
| `NEXUSAI_POSTGRES_PASSWORD` | Initializes the database owner and supplies the migration job's `DATABASE_URL`. Preserve it with the named volume. |
| `NEXUSAI_API_DB_PASSWORD` | Independent password for the `nexusai_api` login. Use 64 hex characters. The local migration job applies the password and table grants before the API starts. |
| `NEXUSAI_REDIS_PASSWORD` | Protects the Redis instance and supplies the API's `REDIS_URL`. |
| `NEXUSAI_JWT_SECRET` | Supplies the API's `JWT_SECRET`. Rotation invalidates existing sessions. |

Only the API reads the optional `backend/.env`. Compose overrides `DATABASE_URL`, `REDIS_URL`, `JWT_SECRET`, `HOST`, `PORT`, `NODE_ENV`, `CORS_ORIGINS` and `TRUST_PROXY_HOPS`. Other settings, including `OPENROUTER_API_KEY`, model selection and request limits, come from that file or the API defaults. Keep unrelated secrets out of it. Rerun `docker compose up --wait` to apply edits. Check for exported `NEXUSAI_*` variables if a shell overrides the root file.

The compiled API image defaults to production on `0.0.0.0:4000`. Compose uses development cookies for loopback HTTP. In pods use the [API variables below](#express-api) directly, with HTTPS origins and shared runtime secrets. Set `API_UPSTREAM` on the **web container** to the API Service and port, or `127.0.0.1:4000` when sharing a network namespace. It defaults to `api:4000` and is read by Nginx at startup. See [Docker and Kubernetes pods](CONTAINERS.md).

## Express API

| Variable | Default or requirement | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development`, `test` or `production` | Production enables Secure host-only cookies and requires HTTPS browser origins |
| `HOST` | `127.0.0.1` | Listener address. Choose the interface appropriate to the workload network |
| `PORT` | 4000, range 1–65535 | One HTTP port for API, probes, metrics |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Exact comma-separated browser origins, including scheme and non-default port, without trailing slash or path |
| `TRUST_PROXY_HOPS` | 0, range 0–5 | Trusted hop count for the client IP. Only use a positive value behind a restricted, fixed-length proxy chain |
| `LOG_LEVEL` | `info` | `trace`, `debug`, `info`, `warn`, `error`, `fatal` or `silent` |
| `DATABASE_URL` | Required PostgreSQL URL | Dedicated database/schema. URL-encode user and password. Configure authenticated TLS for remote connections |
| `REDIS_URL` | Required `redis://` or `rediss://` URL | Dedicated access-controlled Redis instance or logical database. Use `rediss://` for TLS |
| `JWT_SECRET` | Required, 32–1024 characters after trimming | A high-entropy shared secret. Rotation invalidates existing cookies |
| `SESSION_HOURS` | 168, range 1–720 | Fixed JWT and database session lifetime |
| `AUTH_REQUESTS_PER_MINUTE` | 20, range 1–10000 | Combined registration and sign-in budget per client IP |
| `API_REQUESTS_PER_MINUTE` | 180, range 1–10000 | Shared budget per client IP for the versioned API |
| `CHAT_REQUESTS_PER_MINUTE` | 10, range 1–1000 | Stream attempts per authenticated user |
| `OPENROUTER_API_KEY` | Empty disables generation | Private backend-only OpenRouter key. The app can run without one |
| `OPENROUTER_MODELS` | Three IDs in the example file | 1–32 unique comma-separated free IDs. See [model rules](PROVIDER.md) |
| `DEFAULT_MODEL` | `openrouter/free` | Must match the configured list. A valid account preference overrides it |
| `AI_MAX_TOKENS` | 2048, range 1–8192 | Output tokens requested for one turn |
| `AI_TIMEOUT_MS` | 90000, range 100–300000 | Total provider deadline including one possible retry |
| `CONTEXT_MESSAGES` | 24, range 1–200 | Upper bound on context message count, including the current prompt |
| `CONTEXT_CHARS` | 32000, range 8000–256000 | Upper bound in UTF-16 code units. A single prompt allows up to 8000 |
| `DEPENDENCY_TIMEOUT_MS` | 2000, range 100–30000 | Readiness deadline and Redis connect/command timeout |
| `SHUTDOWN_TIMEOUT_MS` | 15000, range 1000–120000 | Time before force-closing HTTP connections during drain |

For a development signing secret, run the following once and save its output only in the ignored backend file.

```sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

### Connection behavior

The API supplies Prisma URL query defaults of `connection_limit=5`, `connect_timeout=5`, `pool_timeout=5`, and `socket_timeout=10` where omitted. The timeout values in this URL are seconds. Set explicit budgets appropriate for replica count. The CLI migration process uses the original URL, so provide a direct migration-capable URL independently when the runtime uses a restricted role or pooler.

The Redis client uses atomic Lua increments with a 60-second TTL, retries connections with capped backoff, and disables offline queuing. It needs PING, EVAL, INCR, EXPIRE and TTL permissions on the application keyspace plus any connection setup commands. Keep separate Redis databases for tests and application environments.

## Web client

Vite reads optional settings in [frontend/.env.example](../frontend/.env.example) from `frontend/.env` for development and preview. `WEB_PORT` defaults to 5173. `API_PROXY_TARGET` defaults to `http://127.0.0.1:4000`. Use an HTTP(S) origin. Changing the web port also requires updating the API origin allowlist. The production bundle calls relative `/api/v1` URLs. Serve those from the same origin through a reverse proxy. No provider, database, or session secrets belong in frontend variables.

## Automated testing

The migration helper, API integration tests, Playwright server and browser fixtures share [one isolation check](../backend/tests/targets.ts). It compares test targets against application URLs in both the shell and `backend/.env`, ignoring credentials and normalizing loopback names, ports and database numbers. It cannot identify different DNS aliases for the same remote server. Always provision disposable test resources.

Use `backend/.env.test` or exported `TEST_DATABASE_URL` and `TEST_REDIS_URL` pointing to dedicated test resources. Apply the schema with `npm run db:migrate:test`. Tests create transient accounts, write messages, change session expiry and execute deletes. Use only disposable data. Without these variables Vitest skips the external integration suite, and the browser harness refuses to start. Normal development URLs never serve as test fallbacks.

The Playwright harness uses ports 4001 and 5174 on loopback. It selects installed Windows Chrome at the standard path if available. Elsewhere install Playwright Chromium or specify `PLAYWRIGHT_CHANNEL=chrome` for an installed Chrome channel. The test harness creates a fresh signing key and injects a deterministic provider that makes no network requests to OpenRouter.
