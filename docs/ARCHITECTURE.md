# Application architecture

NexusAI has a static browser client and one stateless HTTP API. An API replica can authenticate any session and serve any conversation. A single streaming HTTP connection stays on its original replica until it ends. No session affinity is necessary for later requests.

In [local Compose](CONTAINERS.md), Nginx serves the static client and proxies same-origin API traffic to Express. PostgreSQL uses a named volume and Redis holds transient quotas. The migration job applies migrations and grants only the application table permissions needed by the API. The API starts under a separate PostgreSQL login after that job succeeds. Pods can reuse these images with service discovery and injected secrets. The diagram shows the HTTPS boundary used in production.

## Components

```mermaid
flowchart LR
  Browser["React client in browser"] -->|HTTPS| Web["Same-origin web entry point"]
  Web -->|Static files| Assets["frontend/dist"]
  Web -->|"/api/v1 with streaming"| Server["Express API replicas"]
  Server -->|Prisma| DB[(PostgreSQL)]
  Server -->|Atomic rate limits| Cache[(Redis)]
  Server -->|HTTPS and SSE| Provider["OpenRouter free models"]
  Internal["Internal probes and scraper"] -->|"/health and /metrics"| Server
```

| Module | Responsibilities |
| --- | --- |
| `frontend/src/App.tsx` | Session bootstrap, protected UI actions, account preferences, dialog state, responsive navigation and keyboard commands |
| `Sidebar.tsx`, `Account.tsx`, `Prompts.tsx`, `ui.tsx` | Search, pagination, account forms, confirmation dialogs, free model selection and prompt templates |
| `Workspace.tsx`, `useChat.ts`, `api.ts` | Drafts, edit and retry behavior, POST event stream parsing, cancellation and reconciliation with persisted state |
| `Markdown.tsx` | Lazy-loaded GitHub-flavored Markdown, tables, language-specific highlighting and copy actions |
| `backend/src/index.ts`, `server.ts`, `runtime.ts` | Validated startup, shared clients, dependency checks, per-process streams and graceful drain |
| `app.ts`, `routes.ts`, `middleware/` | HTTP boundaries, headers, origin checks, Redis quotas, authentication, safe errors, logs and telemetry |
| `controllers/`, `validation.ts` | Request-specific Zod schemas, public field selection, database operations and SSE lifecycle |
| `services/` | Passwords, JWTs, user-scoped retrieval, chat transactions, generation leases and context selection |
| `ai/` | Provider interface, model allowlist, OpenRouter adapter, error mapping and bounded upstream parser |
| `backend/prisma/` | Data model and versioned SQL migrations |

## Sending a message

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant R as Redis
  participant P as PostgreSQL
  participant O as OpenRouter
  B->>A: POST conversation stream with model and prompt
  A->>R: Enforce IP quota
  A->>P: Check verified JWT against active session
  A->>R: Enforce user chat quota
  A->>P: Claim conversation, save prompt, reserve reply and read context
  P-->>A: Commit lease and return context
  A-->>B: SSE response headers
  A->>O: Stream a single allowed free model
  loop Valid text frames
    O-->>A: UTF-8 data
    A-->>B: JSON delta
  end
  alt Browser leaves or presses Stop
    B--xA: Close HTTP request
    A--xO: Abort upstream fetch
    A->>P: Save partial answer as stopped
  else Provider fails
    A->>P: Save partial answer as error
    A-->>B: Safe error event
  else Complete
    A->>P: Save answer and available token counts
    A-->>B: Done event
  end
  B->>A: Read latest stored chat
```

A first prompt creates an empty conversation before the stream request. Before SSE begins, validation, session, quota and ownership failures return structured JSON with HTTP status codes. Once headers are sent, clients inspect the terminal event. Disconnects race the final transaction, so the UI polls a pending response and reconciles IDs, titles and status with the database.

## Data and concurrency

A user has many sessions and conversations. A conversation has an ordered list of messages with unique positions. Foreign keys cascade deletes. List pagination uses descending update time and ID, while message pagination uses position. Search escapes wildcard characters and uses user-scoped, case-insensitive database filters. Large histories may need different indexes after measuring actual query plans.

The first user prompt supplies a deterministic title of at most 60 Unicode code points for an untouched “New chat”. Editing replaces the selected message and the subsequent branch. Regeneration replaces the selected assistant answer and later messages. The UI exposes regeneration only on the latest reply. These operations commit before contacting the model. There is no undo.

A conditional update acquires a PostgreSQL lease for the selected conversation. The deadline is the provider timeout plus 15 seconds. Concurrent requests receive `409 BUSY`. The API commits the prompt and assistant placeholder in one short transaction and releases the database connection before network inference. Completion writes compare the stream UUID so an old replica cannot overwrite a new generation. After a crash, expired placeholders appear stopped and the next writer reconciles them. A hard crash can lose generated text since partial output is persisted on controlled termination, rather than on each token.

The newest user prompt is always included. The API adds recent complete question-answer pairs within both configured limits and restores chronological order. Failed and stopped pairs stay visible in history but do not enter future requests. The browser sends a chosen model and a prompt or an existing message ID. It cannot inject a role or supply a replacement conversation transcript.

## UI conventions

The Inter variable font ships locally. CSS variables supply light and dark palette tokens, Tailwind handles layout utilities, and component styles cover the composer, chat and navigation. A custom SVG mark and a static, decorative orb avoid external asset requests. The sidebar becomes a dismissible drawer at 800 CSS pixels. Dialogs use native modal focus management. Menu buttons accept Tab, arrows and Escape. Motion preferences disable transitions and animations. Enter sends and Shift+Enter inserts a line break. Text-file insertion reads UTF-8 locally and shows the file name and content in the draft. Sending transmits that text as part of the normal prompt.

See [API](API.md), [provider behavior](PROVIDER.md), [security](SECURITY.md) and [operations](DEVOPS-HANDOVER.md).
