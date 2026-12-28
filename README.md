<p align="center">
  <img src="frontend/public/nexus.svg" width="64" height="64" alt="" />
</p>

<h1 align="center">NexusAI</h1>

<p align="center">
  A multi-model chat workspace for free OpenRouter models.<br />
  Stream answers, revise prompts and return to your conversations across devices.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/CONTAINERS.md">Docker and pods</a> ·
  <a href="docs/ARCHITECTURE.md">Architecture</a> ·
  <a href="docs/API.md">API</a> ·
  <a href="docs/QA-REPORT.md">QA report</a> ·
  <a href="docs/DEVOPS-HANDOVER.md">Operations</a> ·
  <a href="LICENSE">MIT license</a>
</p>

![NexusAI in light mode with the model selector, conversation sidebar, message composer and prompt suggestions](docs/screenshots/desktop.png)

NexusAI is a TypeScript application with a React client, an Express API, PostgreSQL persistence and Redis-backed rate limits. The server holds the provider key and streams text over Server-Sent Events (SSE). You can choose a specific free model or let OpenRouter route a request to an eligible free model.

**Project status** · The [security audit](docs/SECURITY.md#architecture-and-security-audit) covers the runtime images and trust boundaries. The latest regression passed 75 backend tests and 13 browser tests. Automated tests use mocked inference. Separate live smoke tests verified streamed and persisted responses from all three default choices. Free capacity varies by account and time. See the [test evidence](docs/QA-REPORT.md) and [known limitations](docs/KNOWN-ISSUES.md).

## Contents

- [Features](#features) and [screenshots](#screenshots)
- [Quick start with Docker](#quick-start), [native development](#native-development) and [configuration](#configuration)
- [Using the workspace](#using-the-workspace)
- [Architecture](#architecture) and [repository layout](#repository-layout)
- [API and streaming](#api-and-streaming)
- [Testing](#testing) and [command reference](#command-reference)
- [Production handover](#production-handover) and [security and privacy](#security-and-privacy)
- [Troubleshooting](#troubleshooting), [contributing](#contributing) and [license](#license)

## Features

| Area | What you can do |
| --- | --- |
| Conversations | Create, search, rename and delete chats. Titles come from the first prompt. Search covers both titles and message text. |
| Streaming | Read the answer as it arrives, stop generation, keep a partial answer, regenerate the latest reply or edit an earlier prompt. |
| Model selection | Use Auto or pick an explicitly allowed free variant. Choose a default in Settings. Failures are visible and never trigger a paid-model fallback. |
| Reading and writing | Render Markdown, tables and highlighted code. Copy a message or code block. Browse suggested prompts or insert text from a local file into the draft. |
| Accounts | Register, sign in and sign out. Update the display name, theme or default model. Clear conversation history with confirmation. |
| Interface | Use light or dark mode, a collapsible sidebar, mobile navigation, keyboard commands and reduced-motion preferences. |
| Operations | Inspect process health, dependency readiness, structured logs and Prometheus metrics. Run versioned migrations separately from API startup. |

## Screenshots

These are Playwright captures of the application using synthetic accounts and a test-only provider.

| Conversation with code and a table | Dark workspace |
| --- | --- |
| ![Streaming conversation rendered with a table and JavaScript code](docs/screenshots/conversation.png) | ![Dark mode with a chosen model and saved chats](docs/screenshots/dark.png) |

<details>
<summary>Mobile, tablet, authentication and provider errors</summary>

<p>
  <img src="docs/screenshots/mobile.png" width="27%" alt="Mobile home screen" />
  <img src="docs/screenshots/mobile-chat.png" width="27%" alt="Mobile conversation" />
  <img src="docs/screenshots/tablet.png" width="43%" alt="Tablet layout with the sidebar open" />
</p>

| Sign in | Free-model quota error |
| --- | --- |
| ![Sign-in dialog above a guest draft](docs/screenshots/signin.png) | ![An incomplete reply with a free quota warning and a retry control](docs/screenshots/quota.png) |

</details>

## Quick start

With **Docker Compose 2.24+** using Linux containers and **Node.js 24 with npm**, run the following from a checkout of this branch. No host database, Redis server or `npm install` is needed.

```sh
npm run compose:up
npm run compose:check
```

Open [http://127.0.0.1:8080](http://127.0.0.1:8080) and choose **Sign up**. Compose starts with a separate database, so existing native accounts and chats stay in their original database. There is no default account. The first run generates local credentials in the ignored root `.env`, builds the five service images, applies migrations and waits for healthy services.

**To get live replies**, put `OPENROUTER_API_KEY` in `backend/.env`. Compose reuses an existing key. After saving a new key, run `docker compose up --wait`. The [model catalog](http://127.0.0.1:8080/api/v1/models) reports `configured` without revealing the key. The check command never sends a prompt.

Stop with `npm run compose:down`. This preserves accounts and conversations. See [Docker and Kubernetes pods](docs/CONTAINERS.md) for a Docker-only setup, custom ports, troubleshooting, and how to reuse the same images with cluster secrets and service discovery.

## Native development

Use this workflow for hot reload and the backend and browser test suites.

### 1. Prepare your environment

Use a supported **Node.js 24 LTS** installation with npm, Git, a running PostgreSQL server and a running Redis server. The local QA setup used PostgreSQL 19.0 and Redis 8.0.5. You also need an [OpenRouter API key](https://openrouter.ai/keys) to receive live answers.

Create an empty PostgreSQL database owned by a development role. If PostgreSQL command-line tools are available and your current database role can create databases, run `createdb nexusai`. Otherwise create it with your preferred PostgreSQL client. Reserve a dedicated Redis instance or database. Use separate resources for automated tests.

### 2. Clone and install

```sh
git clone https://github.com/Ronithkumar/nexusai-app.git
cd nexusai-app
npm ci
npm run db:generate
```

Run commands from the repository root. A single npm lockfile covers the frontend and backend workspaces. Prisma downloads platform-specific engines when necessary. Stop any local API process before regenerating the client on Windows.

### 3. Configure the API

Copy the [backend template](backend/.env.example) to `backend/.env` in a new checkout.

**macOS or Linux**

```sh
cp backend/.env.example backend/.env
```

**Windows PowerShell**

```powershell
Copy-Item backend/.env.example backend/.env
```

Generate a private signing secret locally.

```sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Set these values in `backend/.env`. Replace the database placeholders and paste the generated value into `JWT_SECRET`. Keep the other template defaults for a standard local setup.

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/nexusai?connection_limit=5&pool_timeout=5&connect_timeout=3
REDIS_URL=redis://localhost:6379/0
JWT_SECRET=
OPENROUTER_API_KEY=
```

The example Redis URL assumes a local service without authentication. Use your own access-controlled URL where applicable. URL-encode reserved characters in database credentials.

> [!IMPORTANT]
> Keep provider and signing keys on the server. Never commit a populated environment file or put a secret in a `VITE_` variable. If `OPENROUTER_API_KEY` is empty, you can explore the UI, manage accounts and test the application. Inference returns a configuration error until a key is available.

### 4. Apply the schema and start

Check the target database before running migrations.

```sh
npm run db:migrate
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). Vite forwards `/api` to Express on port 4000. The [readiness endpoint](http://127.0.0.1:4000/health/ready) returns `{"status":"ready"}` when PostgreSQL and Redis respond. Readiness does not check the model provider.

### 5. Verify a first conversation

Choose **Sign up**, enter a name, an email and a password of 12–128 characters. Select **Auto** or a named free model. With a configured key, send a short non-sensitive prompt, observe the streamed text, then reload and reopen the chat from the sidebar to check persistence. Stop the local processes with Ctrl+C.

## Configuration

The API validates settings at startup. The table below shows native defaults. The [environment reference](docs/ENVIRONMENT.md) covers Compose overrides, pod settings, ranges, units and connection parameters.

| Setting | Default | When to change it |
| --- | --- | --- |
| `HOST`, `PORT` | `127.0.0.1`, `4000` | Bind the API to the appropriate interface and port. |
| `CORS_ORIGINS` | Localhost and 127.0.0.1 on port 5173 | Set exact browser origins when the web address changes. Production requires HTTPS origins. |
| `SESSION_HOURS` | 168 | Set the fixed lifetime of signed-in sessions. |
| `OPENROUTER_MODELS` | Auto and two named free model IDs | Maintain the operator-approved free allowlist. |
| `DEFAULT_MODEL` | `openrouter/free` | Select a member of the allowlist as the app default. |
| `AI_TIMEOUT_MS`, `AI_MAX_TOKENS` | 90000, 2048 | Control provider time and requested output length. |
| `CONTEXT_MESSAGES`, `CONTEXT_CHARS` | 24, 32000 | Bound the transcript sent for each inference request. |
| `API_REQUESTS_PER_MINUTE`, `AUTH_REQUESTS_PER_MINUTE`, `CHAT_REQUESTS_PER_MINUTE` | 180, 20, 10 | Control overall IP, authentication IP and per-account generation budgets. |
| `LOG_LEVEL`, `TRUST_PROXY_HOPS` | `info`, 0 | Set logging detail and trusted proxy depth for a known network path. |

For non-default Vite ports, copy [frontend/.env.example](frontend/.env.example) to `frontend/.env` and adjust `WEB_PORT` and `API_PROXY_TARGET`. The built client always uses same-origin `/api/v1` paths. Restart after configuration changes.

### Free-model policy

| Selector | Configured ID |
| --- | --- |
| Auto | `openrouter/free` |
| Gemma 4 31B | `google/gemma-4-31b-it:free` |
| Nemotron 3.5 Lightning | `nvidia/nemotron-3.5-lightning:free` |

One OpenRouter key covers every listed model. The server checks the public catalog and filters out retired or priced entries. Free capacity can still change between requests. Auto can use different eligible free models on different turns. To change the list, consult the [OpenRouter free catalog](https://openrouter.ai/collections/free-models), update `OPENROUTER_MODELS` and ensure `DEFAULT_MODEL` remains in the list. There is no automatic paid fallback. See [provider behavior and extension points](docs/PROVIDER.md) for discovery, price guards, validation, retries and error handling.

## Using the workspace

- **Guests** can choose a model, explore prompts and draft a message. Sending opens authentication. Completing sign-in or registration resumes that submitted prompt. Closing the dialog keeps the draft.
- **The composer** accepts up to 8,000 UTF-16 code units. The plus control inserts the name and readable contents of a UTF-8 file directly into the draft. Review the text before sending.
- **Stop** ends the browser request and signals cancellation upstream. A controlled stop preserves available output when the database is reachable. **Regenerate** requests a replacement for the latest answer.
- **Search** looks through your own titles and messages. Older history loads in pages of 50 conversations or 100 messages. Settings stores your display name, appearance and preferred model.

> [!WARNING]
> Editing replaces the selected prompt and all later messages. Regeneration replaces the prior answer. These changes commit before generation, so a provider error does not restore the old branch. Deletion has no undo.

| Keyboard command | Action |
| --- | --- |
| Ctrl + Shift + O | Start a new chat |
| Ctrl + K | Search chats |
| Ctrl + / | Focus the composer |
| Enter or Shift + Enter | Send or insert a line break |
| Escape | Close the current dialog or stop generation |
| Arrow keys and Enter | Navigate and select a model |

On macOS use Command in place of Ctrl.

## Architecture

```mermaid
flowchart LR
  Client["React and Tailwind client"] -->|"JSON and streamed POST"| API["Express API"]
  API -->|"Prisma"| DB[("PostgreSQL")]
  API -->|"Shared quotas"| Redis[("Redis")]
  API -->|"Free-only HTTPS request"| Provider["OpenRouter"]
  Provider -->|"SSE"| API
  API -->|"Text deltas and final status"| Client
```

The browser sends a model ID and a new prompt or an existing message ID. The API authenticates the cookie, checks the database session, validates ownership and claims a short generation lease. It saves the prompt before calling OpenRouter and releases the database connection during streaming. A second transaction stores the completed, stopped or failed response and any available token counts.

| Layer | Technology |
| --- | --- |
| Browser | React 19, TypeScript, Vite 7, Tailwind CSS 4, Inter, Lucide, React Markdown, remark-gfm, Highlight.js |
| API | Node.js, Express 5, Zod 4, jose, built-in scrypt, Helmet, CORS |
| Storage | PostgreSQL, Prisma 6, Redis via ioredis |
| Inference | OpenRouter adapter, native fetch, AbortSignal, streamed SSE |
| Operations | Pino JSON logs, prom-client metrics, health and readiness routes |
| Quality | Vitest, V8 coverage, Supertest, Playwright and axe |

See [Architecture](docs/ARCHITECTURE.md) for the request sequence, session model, context selection, failure recovery and design decisions.

## Repository layout

```text
nexusai-app/
├── backend/
│   ├── prisma/            Schema and checked-in SQL migrations
│   ├── src/
│   │   ├── ai/            Free-model policy and provider adapter
│   │   ├── controllers/   HTTP handlers and stream lifecycle
│   │   ├── middleware/    Sessions, origins, quotas and logging
│   │   ├── services/      Account, conversation and context logic
│   │   └── ...            Configuration, metrics, routes and server
│   └── tests/             Unit, adapter and database-backed API suites
├── frontend/
│   ├── public/            Application mark
│   └── src/               Workspace, UI, API client and styles
├── e2e/                   Browser suites and test-only provider server
├── docs/                  Reference guides, API contract and QA evidence
├── scripts/               Development, Compose setup, checks and test migrations
├── docker/                Nginx proxy and local database permissions
├── Dockerfile             Linux web, API and one-shot migration images
├── compose.yaml           Local five-service environment
├── package-lock.json      Shared dependency lockfile
└── playwright.config.ts   Isolated browser test configuration
```

## API and streaming

Application routes use `/api/v1`. The [OpenAPI 3.1.1 contract](docs/openapi.json) and [API guide](docs/API.md) describe every payload, status code and SSE event.

| Route | Purpose |
| --- | --- |
| `POST /auth/register`, `POST /auth/login`, `POST /auth/logout` | Create or revoke a session |
| `GET /auth/me`, `PATCH /auth/me` | Read and update account settings |
| `GET /models` | List configured free models and the default |
| `GET /conversations`, `POST /conversations`, `DELETE /conversations` | Search, create or clear owned chats |
| `GET /conversations/{id}`, `PATCH /conversations/{id}`, `DELETE /conversations/{id}` | Read, rename or delete a chat |
| `POST /conversations/{id}/stream` | Send, edit or regenerate and receive SSE events |

For a public request that consumes no AI quota, run `curl http://127.0.0.1:4000/api/v1/models`. Mutations require the `X-NexusAI: 1` header. Protected calls use the session cookie. A new prompt body has the following shape.

```json
{"model":"openrouter/free","content":"Explain how a rainbow forms."}
```

After a successful HTTP handshake, each event carries a JSON data object. A typical wire sequence looks like this.

```text
data: {"type":"delta","text":"A rainbow forms "}

data: {"type":"delta","text":"when light passes through water droplets."}

data: {"type":"done"}
```

Use a streaming fetch reader for the POST. A terminal `error` event can arrive after HTTP 200. If the connection drops, fetch the stored conversation before resending. Do not replay a mutating request automatically.

## Testing

1. Create a second disposable PostgreSQL database, for example `nexusai_test`, and reserve a separate Redis database. Tests write and delete synthetic fixtures.
2. Create `backend/.env.test` with the following variables, replacing the placeholders. The test migration helper rejects a missing URL and a database matching the configured development host, port and name.
3. Run the commands below. The Playwright suite uses the built client, isolated API and mocked provider on ports 5174 and 4001.

```dotenv
TEST_DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/nexusai_test?connection_limit=5
TEST_REDIS_URL=redis://localhost:6379/15
```

```sh
npm run db:migrate:test
npm run typecheck
npm run build
npm run test:coverage
npm run test:e2e
```

If the test machine has no supported Chrome installation, run `npx playwright install chromium` first. Set `PLAYWRIGHT_CHANNEL=chrome` to use an installed Chrome channel. Without both test URLs, Vitest skips database-backed integration tests and Playwright refuses to start. Check the reported counts before treating a run as complete.

The provider suite mocks network responses. API and browser suites use test-only provider injection with real PostgreSQL and Redis. Test coverage includes cross-user ownership, stale tabs, invalid sessions, unsafe Markdown, dependency outages, stream cancellation, quota failures, keyboard navigation and responsive layouts. See [QA results and defect history](docs/QA-REPORT.md). Coverage HTML is written under `backend/coverage` and raw browser captures under `test-results/screens`.

## Command reference

| Command | Purpose |
| --- | --- |
| `npm run compose:init` | Generate missing Compose settings and preserve existing credentials |
| `npm run compose:up` | Initialize, build, migrate and start the stack in the background |
| `npm run compose:check` | Check web assets, routing, operational path isolation and model discovery |
| `npm run compose:down` | Stop and remove local containers and networks, keeping PostgreSQL data |
| `npm ci` | Install the pinned workspaces from a clean dependency tree |
| `npm run db:generate` | Generate Prisma Client after installation or schema changes |
| `npm run db:migrate` | Apply pending SQL migrations to the configured application database |
| `npm run db:migrate:test` | Apply migrations using the explicit test database URL |
| `npm run dev` | Start the API and Vite together |
| `npm run dev:api`, `npm run dev:web` | Run either component separately |
| `npm run typecheck` | Check the API, frontend and browser harness |
| `npm run build` | Create `backend/dist` and `frontend/dist` |
| `npm start` | Start the compiled API |
| `npm run preview -w frontend` | Preview the built frontend locally |
| `npm test`, `npm run test:coverage` | Run Vitest and Supertest, optionally with V8 coverage |
| `npm run test:e2e` | Run the browser and accessibility suites |
| `npm audit`, `npm audit --omit=dev` | Review all dependencies or only the production tree |

## Production handover

Build the static web client and API together. Serve the frontend over HTTPS and forward same-origin `/api/v1` traffic to the API without buffering streaming responses. Run `npm run db:migrate` once in a separate release step. Start API replicas using the compiled server and runtime-injected secrets.

| Operational route | Meaning |
| --- | --- |
| `GET /health/live` | The application process can serve HTTP |
| `GET /health/ready` | PostgreSQL and Redis responded within the configured deadline |
| `GET /metrics` | Per-process Prometheus metrics for HTTP, active streams, provider attempts, latency and Node.js |

These routes are on the API listener. The Compose web proxy serves its own liveness check and keeps API diagnostics private. See [runtime images and pod configuration](docs/CONTAINERS.md#running-the-images-in-kubernetes-pods) and the [DevOps handover](docs/DEVOPS-HANDOVER.md) for production networking, database pooling, timeouts, signals, initial sizing estimates and release checks.

## Security and privacy

Passwords use scrypt with per-password salts. JWTs are stored in HTTP-only cookies with a revocable PostgreSQL session. Production cookies require HTTPS. Origin checks and a mandatory custom header protect mutations. Redis enforces shared limits. The Markdown renderer suppresses raw HTML and remote images.

The server stores readable conversation text and sends a bounded portion to OpenRouter for inference. A file inserted into the draft becomes ordinary prompt text when sent. Review [security controls and risks](docs/SECURITY.md) and [provider data handling](docs/PROVIDER.md) before sharing sensitive material. Report security concerns privately to the repository owner. Do not publish credentials, chat transcripts or unredacted test traces.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Compose fails to start or a previous login is missing | Check `docker compose ps -a` and the [Compose troubleshooting guide](docs/CONTAINERS.md#troubleshooting). Each environment has its own database. |
| Missing Prisma client or Windows DLL lock | Stop running API processes and rerun `npm run db:generate`. Keep the generated client compatible with the target OS. |
| API exits during startup | Check the reported configuration field names. Confirm the backend working directory and a sufficiently long signing key. |
| Readiness returns 503 | Check both service URLs, credentials, availability and Redis permissions. Confirm schema migration separately. |
| Sign-in fails with 403 | Match the exact frontend origin and port in `CORS_ORIGINS` and preserve the mutation header through the proxy. |
| Chat reports an unconfigured provider | Set the backend-only OpenRouter key in `backend/.env`, restart the API and choose **Check again**. `GET /api/v1/models` should return `configured: true`. Health probes intentionally skip inference. |
| Model unavailable or quota exhausted | Review the configured free variants, provider limits and key scope. Wait for quota renewal or select a different available free model. |
| Replies arrive all at once | Disable response buffering, compression and caching on the stream route. Check that SSE comments pass through the proxy. |
| Browser tests cannot start | Build the frontend, set both test URLs, migrate the isolated database and free ports 4001 and 5174. |

## Contributing

1. Fork the repository and create a focused branch from `main`.
2. Follow the local setup and use isolated resources for tests. Keep credentials out of source control.
3. Update the relevant tests and documentation. API changes should update [the contract](docs/openapi.json) and [the API guide](docs/API.md) together. Include a reviewed migration for schema changes.
4. Run the type checks, builds, coverage, browser suite and dependency audits. Use mocked AI in automated tests.
5. Open a pull request describing the behavior, verification and limitations. For UI changes, include screenshots using synthetic data.

When reporting a bug, include the operating system, Node version, browser, minimal reproduction steps and expected behavior. Remove personal data, cookies and tokens.

## License

NexusAI is distributed under the [MIT License](LICENSE). Copyright © 2026 Ronith Kumar.
