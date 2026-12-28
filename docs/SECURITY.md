# Security review

## Architecture and security audit

**28 December 2026 · Local verification passed. Production approval remains open.** The review covered the Compose changes merged in `ac8d32e`, application and test code, data access, image contents and browser behavior. The checks used Linux amd64 Docker Desktop containers and Chrome with synthetic data. See the [QA evidence](QA-REPORT.md#security-regression-on-28-december-2026).

### Findings and retest

| ID and priority | Evidence and expected control | Change and result |
| --- | --- | --- |
| SEC-01 · High | Compare the API database user with `pg_roles`. The original login could administer the cluster. An API only needs data access. | [Compose grants](../docker/compose-migrate.sh) use a separate login. Both upgraded and empty volumes passed. The API lacked superuser, database creation, role creation, schema creation, user deletion and migration table update rights. |
| SEC-02 · High | Scan the five final images. Bundled package managers, system libraries, the old proxy and a PostgreSQL privilege-switch helper contributed advisory matches. | Updated Alpine packages, copied only the Node runtime into application images, reduced migration dependencies, replaced the proxy and verified non-root PostgreSQL before removing the helper. Rescan results appear below. |
| SEC-03 · Medium | The test migration command checked its database, while direct tests could use application targets. A shared database must fail before fixture writes. | All entry points use [the same guard](../backend/tests/targets.ts). Tests reject matching names, alternate credentials, loopback aliases, uppercase and trailing-dot hosts, and equivalent Redis database numbers. DNS aliases still require operator verification. |
| REL-01 · Medium | Simulate expired-session cleanup failing after a successful login. The client previously received an error after the session committed. | Cleanup is asynchronous and capped at 100 rows. A forced cleanup error left the new session valid. Expiration checks remain mandatory. |
| REL-02 · Medium | Begin a second draft while a rejected request is pending. The old prompt could overwrite it. A failed refresh could also lose the edit target. | Draft revision tracking preserved the next prompt and the edit target in Playwright. |
| REL-03 · Low | Remove a configured model from discovery, then select it as a preference. The settings endpoint previously accepted a model rejected by chat. | Both paths use the same availability check. Integration tests confirmed rejection without changing the saved preference or history. |

### Image comparison

[Trivy](https://trivy.dev/docs/latest/target/container_image/) 0.77.0 scanned locally exported images with the same offline vulnerability database dated 27 December 2026. Counts represent package matches per image. Shared packages can be counted in multiple images. Severity is the scanner rating. A match alone does not establish reachability.

| Image | Initial critical | Initial high | Revised findings across all severities |
| --- | ---: | ---: | ---: |
| API | 1 | 34 | 0 |
| Migration job | 1 | 34 | 0 |
| Web | 0 | 22 | 0 |
| PostgreSQL | 1 | 32 | 0 |
| Redis | 0 | 9 | 0 |

Both npm audit modes returned zero findings. The image scan covers packages recognized by the scanner, with gaps possible for standalone binaries, bundled browser code and newer advisories. Refresh the advisory database and scan the exact release digests before promotion. Use `docker build --check .`, `docker compose config --quiet`, `npm run compose:check` and the [test commands](../README.md#testing) to repeat the application checks.

### System design and repository boundaries

- The [browser](../frontend/src/api.ts) uses relative API requests. Only the [web listener](../docker/nginx.conf) publishes a loopback port. Nginx keeps metrics and API readiness internal, replaces incoming forwarding headers and streams without proxy retries. Pod deployments with an extra ingress need a verified client-IP policy.
- The [API](../backend/src/app.ts) checks session ownership against PostgreSQL and uses shared Redis counters. Conversation leases permit replica changes between requests. A stream stays on the serving connection and needs a bounded drain time. Loss of Redis blocks metered requests. PostgreSQL and Redis are single instances locally.
- [Schema and migrations](../backend/prisma/schema.prisma), [service logic](../backend/src/services/chat.ts), [backend tests](../backend/tests/integration.test.ts) and [browser fixtures](../e2e/qa.spec.ts) have distinct owners in the repository. [Build exclusions](../.dockerignore) keep tests, local configuration, traces, host artifacts and Git metadata outside the image context. Mocks remain in the test harness. The API contract and documentation references were checked alongside the code.
- Before production, verify ingress TLS, HTTPS cookie behavior, forwarded client addresses, workload identity, [pod security](https://kubernetes.io/docs/concepts/security/pod-security-standards/), backup restoration, failover, network restrictions and peak load in the target environment. No cluster or public deployment was included.

## Controls in the application

| Concern | Implementation and evidence |
| --- | --- |
| Password handling | Node scrypt with N=32768, r=8, p=3, a random 16-byte salt and a 64-byte result. Timing-safe comparison and comparable work on unknown accounts. This is one of the [OWASP scrypt parameter sets](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt). The service accepts 12–128 characters. |
| Session scope | HS256 JWT checked with jose against a fixed algorithm, type, issuer, audience, expiry, subject and session UUID. PostgreSQL verifies the session and expiry on each protected request. Sign-out revokes that row. After authentication, a best-effort cleanup removes up to 100 expired rows. Failure does not invalidate an already committed sign-in. |
| Cookies | HTTP-only, SameSite=Lax, host-only, path `/`. Production uses `__Host-nexusai` with Secure and requires HTTPS origins. Local HTTP uses `nexusai`. No JavaScript token storage. |
| Cross-tab isolation | The UI announces an account change using a timestamp in browser storage. Other tabs reload and discard state. The API checks optional `X-NexusAI-User` against the signed subject before a stale UI can act on a different cookie. In-flight generations have a separate cancellation signal. |
| CSRF and origins | Every mutation requires `X-NexusAI: 1`, including login. Requests with a supplied Origin must match the exact allowlist. No wildcard CORS. The header relies on the browser preflight boundary and is not an authentication secret. See [OWASP guidance on custom headers](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html#employing-custom-request-headers-for-ajaxapi). |
| Data access | The session supplies the user ID. Reads, write claims, cursor lookups and deletes are scoped to the owner. Other users' rows return a generic 404. Per-turn IDs are checked inside the owned transaction. Prisma parameterizes values, with a static `SELECT 1` for readiness. |
| Validation | Strict Zod request bodies and queries, UUID validation, text limits and rejected invalid database text. Express accepts at most 64 KiB of uncompressed JSON. Malformed data and internal exceptions map to safe errors. |
| Output | React escapes user text. Markdown ignores raw HTML, suppresses remote images, and allows only explicit HTTP(S) links with noreferrer and noopener. Only markup generated by the bundled Highlight.js dictionaries enters the code renderer. Unknown or large snippets are rendered as text. No generated commands execute. |
| Resource limits | Redis atomically increments expiring shared counters. Loss of the shared store rejects API work. A PostgreSQL lease limits concurrent turns per conversation. Provider deadlines, output limits, context limits and non-replaying stream handling bound requests. |
| Logging | Pino records fixed route templates and method names, UUID correlation, duration, status and safe codes. No raw query strings, private prompts, authorization headers, cookies, environment dumps or raw exceptions. Test coverage includes log privacy. |
| Secrets | The frontend only calls same-origin API paths. The API key stays in the server adapter. Test provider injection happens only in the separate test entry point. Examples omit secrets. Git ignores local environment files, raw test screenshots, dependency trees, traces and scratch data. The reviewed screenshots in this guide use synthetic fixtures. |

## Operational security requirements

The [local Compose stack](CONTAINERS.md) binds only the web port to loopback. HTTP and development cookies are intended for that local boundary. The [build context allowlist](../.dockerignore) excludes environment files and local credentials. The generated root `.env`, API environment and PostgreSQL volume contain sensitive material. Anyone with Docker daemon access can inspect container environments. Use `docker compose config --quiet` for validation and keep expanded configuration, inspection output and credentials out of bug reports.

Use production mode with HTTPS origins for deployed replicas. Supply secrets through the platform at runtime. Local Compose separates the migration role and API login. Maintain the same separation in production. Review pinned image digests and scan all five local images, including the migration toolchain, before publishing.

- Use end-to-end TLS where applicable, a dedicated workload identity and least-privilege service credentials. Keep runtime and migration privileges separate. Keep JWT signing keys consistent across replicas. Rotate immediately after suspected exposure and plan for user sign-in after rotation.
- Restrict the API listener to trusted front doors and operational clients. Do not expose `/metrics` to the public. Align proxy hop count, overwrite forwarded client headers at the boundary, and test limits from both direct and proxied networks.
- Helmet protects Express responses. The static frontend host must supply its own security policy. Start with `default-src 'self'`, `script-src 'self'`, `style-src 'self' 'unsafe-inline'` for dynamic styles, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'` and `connect-src 'self'` for the production build. Verify the policy in staging. Set HSTS only for domains ready for HTTPS enforcement.
- Use access controls and storage encryption for PostgreSQL, backups, logs and diagnostics. Disable body and query logging in proxies, especially for search. Do not upload browser traces or local environment files as public artifacts. Test traces may contain synthetic credentials, test cookies and chat text.
- Treat prompts, inserted file text and model output as untrusted. Explain the [external data flow](PROVIDER.md) to end users. Establish retention, consent, backups, deletion and provider data-handling policies before accepting sensitive data. The service does not promise zero retention.
- Set a provider-side budget and free-only key restrictions where available. Keep the configured model allowlist small. Cross-account abuse and multiple simultaneous conversations can exceed a shared provider quota. Apply workload-level admission limits according to traffic and cost measurements.

## Dependency review and verification

Run `npm ci` from the project root, followed by `npm audit` and `npm audit --omit=dev` in a network-enabled environment. Inspect and validate fixes before changing major versions. Run `npm run db:generate`, `npm run db:migrate` against an isolated database, then type checks, builds, API coverage and browser tests. See [QA report](QA-REPORT.md).

The initial npm audit reported four high-severity nodes in one Prisma CLI dependency chain, from [deepmerge-ts](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) and [effect](https://github.com/advisories/GHSA-7589-6fvf-x4pw). Root overrides constrain the `@prisma/config` subtree to `deepmerge-ts 8.0.3` and `effect 3.22.6`. The resolved tree passed audit, Prisma client generation and migration checks. Review these pins on Prisma upgrades. The requested `prom-client` package currently emits a deprecation warning. Evaluate migration separately before a long-lived rollout.

No automated scan establishes security on its own. The review covers this repository, a local database and a test-only upstream. External ingress, key scope, backup access, provider behavior and production isolation remain deployment checks. See [known issues](KNOWN-ISSUES.md).
