# Independent QA report

**Review date** 27 December 2026

**Independent sign-off for local application handover.** The initial independent runs passed all 69 backend tests and all 10 browser tests. No known Critical or High defects remain open. Production approval remains conditional on the target-environment checks in the [DevOps handover](DEVOPS-HANDOVER.md).

## Security regression on 28 December 2026

The [architecture and security audit](SECURITY.md#architecture-and-security-audit) records the image comparisons, design decisions and release conditions. The updated suite passed **75 backend tests** with 96.88% statement, 91.02% branch, 94.91% function and 97.85% line coverage. The run used disposable PostgreSQL and Redis instances, with the integration suite enabled. All **13 Chrome tests** passed through the native Playwright harness.

New checks cover database isolation, expired-session cleanup failure, unavailable model preferences, cross-session ownership and preserving the next draft when a send fails. The draft regression waits for the previous turn to be editable before sending the next one.

All 13 cases also passed through the non-root Nginx image with Vite preview replaced by the container. The test API still used mocked inference. The Docker Desktop hostname initially returned an intermittent 502 when forwarding to the IPv4-only test server. The rerun used the IPv4 endpoint explicitly. Normal Compose uses service DNS. A separate production-mode API check verified the `__Host-` cookie prefix, Secure, HttpOnly, SameSite=Lax, host-only scope and rejection of the old session after logout. This checked response headers and revocation, leaving actual ingress TLS for staging.

Separate Chrome checks against the compiled Nginx and Node containers covered sign-up, HTTP-only cookies, conversation creation, rename, reload, origin and mutation-header rejection, deletion, logout and sign-in. Both a fresh volume and an upgraded volume passed. A synthetic pre-upgrade row remained intact. The API login could neither create roles nor modify the migration history. These checks used synthetic accounts without an OpenRouter key.

## Original Compose verification on 27 December 2026

The [Compose workflow](CONTAINERS.md) was exercised on Docker Desktop with Linux amd64 containers and Compose 5.5.1. The images used Node.js 24.24.0, Caddy 2.11.9, PostgreSQL 18.7 and Redis 8.12.2. An independent review checked Compose resolution, credential generation with LF and CRLF templates, preservation of existing settings, build context exclusions and the smoke helper. Runtime checks were performed separately.

| Check | Observed result |
| --- | --- |
| Initial startup and rebuild | All three image targets built. Migration exited 0. PostgreSQL, Redis, API and web reached healthy state. Redis rejected an unauthenticated request. |
| Web and API | `npm run compose:check` passed for the entry point, SPA fallback, JavaScript asset, API authentication, model discovery and private routes. Only web published a loopback port. |
| Authentication and inference | A disallowed origin was rejected. A synthetic account received an HTTP-only session. A free Auto request streamed through Caddy, ended with `done` and matched the saved text. |
| Persistence | After a full `down` and `up` with the named volume retained, migration reported no pending changes. A new connection using the same session returned the saved reply. Temporary accounts were removed. |
| Clean setup without credentials | The Docker-only initializer and a separate stack on port 18080 worked without `backend/.env`. The catalog reported `configured: false`. Stopping the API produced both drain messages and exit code 0. |
| Pod networking | A temporary web container sharing the API network namespace reached the model endpoint at `127.0.0.1:4000`. The regular stack used Compose DNS. |

Type checking and 44 provider unit tests passed for this change. The pod check used Docker networking. Cluster scheduling, ingress, TLS, production credentials, other CPU architectures and load remain target-environment checks.

## Follow-up provider verification

The original named defaults disappeared from the public free catalog. The API now filters the configured list against live metadata, and a missing key blocks generation before an edit can replace stored messages. A separate independent run passed all 60 provider and API cases. The expanded development regression passed 72 backend tests and 11 browser cases, including catalog filtering and draft preservation when credentials are missing.

Separate live smoke requests went through the Vite proxy, authenticated API and OpenRouter. Each used a short synthetic prompt, then read the conversation back from the API. The temporary verification accounts were removed. No API key or user conversation appears in the evidence.

| Selection | First text | Terminal event | Database readback |
| --- | ---: | --- | --- |
| Auto | 1.45 s | done | Complete, exact match |
| Gemma 4 31B | 1.22 s | done | Complete, exact match |
| Nemotron 3.5 Lightning | 4.82 s | done | Complete, exact match |

Two other candidates, GLM 5.3 and LFM3 1.7B, returned provider limits and were excluded from the defaults. This one-time check does not establish ongoing capacity, latency or production readiness.

## Environment and scope

The independent QA agent reviewed the brief, application code, API contract, database schema, validation and test harness. The test clients ran on Windows with Node.js 20.19.0 and npm 10.8.2. Real PostgreSQL 19.0 and Redis 8.0.5 instances served isolated test data. Each suite created disposable accounts and removed its own fixtures. The release runtime should use a supported Node.js LTS version.

- Vitest 4.1.12, V8 coverage, Prisma 6.19.3 and Supertest 7.3.2 exercised application logic, API routes and persistence. The integration suite requires both test connection URLs and skips its database cases if they are absent. Both URLs were set for these runs.
- Playwright 1.66.1 drove installed Chrome 159 in headless mode, using the built client through Vite preview and the Express API. Desktop, tablet and mobile refer to viewport sizes in Chrome.
- The adapter suite substitutes controlled fetch responses. The API and browser suites inject an asynchronous provider that streams synthetic text. No automated case contacted an inference service.
- The initial automated and independent runs used no live credential. The later, separate live checks are documented above.

## Execution record

| Stage | Command or method | Observed result |
| --- | --- | --- |
| Development backend | Initial coverage run reported by developer | 66 of 67 passed. DEV-BE-01 failed. |
| Dependency review | Independent `npm audit` and `npm audit --omit=dev` | Both returned zero findings after updating transitive Prisma tooling dependencies. See [security review](SECURITY.md). |
| Independent backend | `npm run test:coverage` | 69 of 69 passed across 3 files, including DEV-BE-01. |
| Development browser | First full run reported by developer | 5 of 6 passed. The Dark button label did not match the test locator. |
| Independent privacy checks | `npm run test:e2e -- e2e/qa.spec.ts --output=.local/qa-first` | Both original cases failed. Screenshots confirmed stale personal data. |
| Independent regression | `npm run test:coverage` | 69 of 69 passed, including a new check that a stale account ID cannot clear another account’s chats. |
| First browser regression | `npm run test:e2e` | 7 of 10 passed. Both privacy fixes passed. A shared sidebar size assertion stopped three flows. CSS was rebuilt during this run, so a clean regression was required. |
| Clean browser regression | `npm run test:e2e` | 10 of 10 passed in 56.9 seconds. Visual review identified a stale sign-out notice after an immediate login. |
| Final independent browser run | `npm run test:e2e` | 10 of 10 passed in 37.9 seconds, including the immediate login assertion. The new dark screenshot confirms the old notice is gone. |
| Additional developer runtime verification | Node.js 24.24.0 on Windows | 69 of 69 backend tests passed. The compiled API with production configuration checks on loopback returned 200 for liveness, readiness, metrics and model discovery. |
| Post-restart developer checks | `npm run db:migrate:test`, `npm run test:coverage` and `npm run test:e2e` | No test migrations pending. Blank and duplicate database guards rejected invalid targets. All 69 backend and 10 browser tests passed again. The compiled server drained and exited with code 0 after a simulated Node SIGTERM event. |

Run the commands from the repository root after installation, migration of the dedicated test database and `npm run build`. See [environment setup](ENVIRONMENT.md) for isolated test variables. Browser setup uses `backend/.env.test` and local ports 4001 and 5174. Traces can include session details. Keep any raw traces and test logs local.

### Coverage

V8 includes the backend TypeScript source, excluding the executable entry point and type declarations. Service coverage addresses authentication, conversation management and generation. The percentages do not cover browser code.

| Independent regression | Statements | Branches | Functions | Lines |
| --- | ---: | ---: | ---: | ---: |
| All measured backend code | 96.85% | 90.84% | 95.45% | 97.72% |
| Services | 99.17% | 95.00% | 100% | 99.04% |
| AI adapter | 100% | 100% | 83.33% | 100% |

## Defect register

| ID | Severity | Reproduce | Expected | Observed before fix | Resolution and independent retest |
| --- | --- | --- | --- | --- | --- |
| DEV-DEP-01 | High | Review the initial npm dependency tree with `npm audit`. | No known High issues. | Four affected nodes in the Prisma CLI tree traced to two high-severity advisories. | Pinned patched transitive packages. Both independent npm audits returned zero findings. |
| DEV-BE-01 | Medium | Start with an unreachable PostgreSQL endpoint. Request readiness with a 300 ms deadline. Shut down immediately. | HTTP 503 within the bound and clean shutdown. | Readiness returned 503. Prisma disconnected during failed initialization and rejected shutdown. | The runtime tolerates a failed initial connection during disconnect. Passed in the independent API suite. |
| DEV-UI-01 | Low | Register with a long email and view the sidebar at desktop width. | Profile and controls fit inside the rail. | Email and profile divider extended into the work area. | Constrained sidebar grid columns. Independent desktop and tablet width checks passed. |
| DEV-UI-02 | Low | Run the settings flow and locate the Dark button by its exact accessible name. | Visible and accessible labels match the locator. | Visual capitalization differed from the accessible name and the test timed out. | Matched the visible and accessible text. The independent settings and login test passed. |
| DEV-UI-03 | Low | Sign out and sign back in immediately. | Authenticated UI displays the current session state only. | A short-lived “Signed out” notice remained after login. | Cleared the prior notice on identity change. The immediate assertion and visual retest passed. |
| QA-01 | High | Open a signed-in chat in two tabs. Type an unsent draft in tab B, sign out in tab A and return to B. | The other tab clears identity, messages and draft. | Eight seconds after sign-out, tab B still displayed the email, messages and private draft. | Session changes refresh other tabs. The client also binds requests to its expected account and the server rejects a mismatch. Independent browser and API retests passed. |
| QA-02 | Medium | Open Settings. Expire that fixture’s session in PostgreSQL. Select Sign out. | Leave the private screen and remove account data on an expired session. | Settings showed an error alongside the email, history and account actions. | Settings now propagates HTTP 401 to the session reset handler. The independent expired-session test passed. |
| QA-03 | Low | Compare the desktop sidebar’s scroll width with its client width after registration. | Content and tooltips fit within the sidebar. | The collapse tooltip extended past the boundary, stopping three tests at the shared width check. | Right-aligned the tooltip. All three affected flows passed on the rebuilt client. |
| AI-01 | High | Start without a provider key and try to send a message or replace an existing turn. | Explain the configuration issue before changing history. | The API created a failed reply before reporting the missing key. | A setup notice and an API preflight guard preserve drafts and history. Regression passed. |
| AI-02 | Medium | Compare the original named defaults with the provider's public catalog. | Offer free choices currently listed. | All three named IDs were absent. | Updated the defaults and added cached discovery. The final choices each passed a live smoke test. |

## Evidence and limits

- **Authentication and access control.** Tests cover password salting and validation, rejected credentials and JWTs, expiration, revocation, cookie flags, CORS, CSRF, body limits, ownership, cursor scoping, invalid IDs and manipulation of protected fields. PostgreSQL assertions check saved text, token usage, edits, regeneration, pagination and deletion.
- **Provider and streaming.** Tests cover a configured free-only model list, malformed input, bounded retry before response streaming, quotas, timeouts, interrupted or oversized streams, UTF-8 boundaries, cancellation, expired generation leases and final status persistence.
- **Operations.** Tests exercise health endpoints, dependency loss, shared Redis limits, request and correlation IDs, metrics, log-field privacy and HTTP shutdown with an in-flight stream. Shutdown tests invoke the server’s drain routine. The developer also observed “Draining HTTP server” followed by “HTTP server stopped” after Ctrl+C on Windows. The enclosing PowerShell process returned 1 on interruption. The later Docker stop check exited cleanly. Cluster termination remains unverified.
- **Browser flows.** Playwright exercised guest drafts, keyboard navigation, registration, login, model choices, streaming and stopping through the preview proxy, copy, syntax highlighting, edit, regeneration, persisted search, rename, deletion, settings and themes. It also checked that unsafe Markdown produced no links, images, scripts or tracking requests in the supplied fixture. The sample sizes were 1440 × 900, 820 × 1000 and 390 × 844.
- **Accessibility.** The axe scan returned zero violations on the workspace, registration dialog and dark conversation for the configured WCAG A and AA tags. Focus and keyboard tests included the model picker, composer, search and mobile sidebar.
- **Exposure checks.** A scan of the built client JavaScript found no server variable names for credentials, OpenRouter key prefixes, database or Redis URLs, or upstream completion endpoint. This is a limited static check.
- **Outstanding validation.** No deployed reverse proxy, cloud infrastructure, production capacity/load test, assistive-technology audit or cross-browser laboratory was part of this local review. Keyboard, visual and viewport checks alone cannot certify WCAG 2.2 AA conformance.

## Screenshots

The browser suite uses synthetic accounts and local responses. Reproducing the run writes images to `test-results/screens/`.

| Flow | Evidence |
| --- | --- |
| Getting started | [Desktop](screenshots/desktop.png) · [Sign in](screenshots/signin.png) · [Phone](screenshots/mobile.png) |
| Authenticated workspace | [Conversation](screenshots/conversation.png) · [Dark theme](screenshots/dark.png) · [Quota error](screenshots/quota.png) |
| Responsive chat | [Phone conversation](screenshots/mobile-chat.png) · [Tablet conversation](screenshots/tablet.png) |
