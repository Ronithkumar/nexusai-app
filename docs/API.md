# NexusAI API

[Open the OpenAPI 3.1.1 contract](openapi.json) in a compatible local viewer or load it into a client generator. The file uses a relative server URL. Set the server origin to the Express listener, normally `http://127.0.0.1:4000` in development. Each operation lists its inputs, success format and possible failures. The streaming operation describes the wire response as text and references the JSON shape of each data event through `x-sse-event-schema`. See the [OpenAPI specification](https://spec.openapis.org/oas/v3.1.1.html) for the document format.

## Request conventions

With [Docker Compose](CONTAINERS.md), use `http://127.0.0.1:8080/api/v1` for application requests. API health and metrics are available on `api:4000` inside the application network. The web route `/health/live` checks Nginx alone.

- Use `/api/v1` for application requests. For a quick, credential-free check, run `curl http://127.0.0.1:4000/api/v1/models`. Model discovery filters the allowlist against the public provider catalog without consuming inference quota. The `configured` flag reports whether a key is present. It cannot verify acceptance or remaining quota. If no free choices remain, the array is empty and `defaultModel` is null.
- Send JSON as `Content-Type: application/json`. The server accepts uncompressed JSON up to 64 KiB. Use exactly the documented fields. Text limits count JavaScript UTF-16 code units. NULs and lone surrogates are invalid text.
- Include `X-NexusAI: 1` on every POST, PATCH and DELETE, including registration and login. The server checks any supplied Origin against its exact allowlist. Use the frontend proxy for same-origin access in development. For cross-origin browsers, allow credentials and keep the frontend and API on the same site so SameSite cookies work.
- Send `X-NexusAI-User` with the signed-in user's UUID when a workspace is open. This optional header prevents a stale tab from acting under a new account's cookie. The API returns HTTP 401 if the ID differs from the verified JWT subject. The cookie and session record are always required on protected routes.
- Registration and login set an HTTP-only SameSite=Lax JWT cookie with path `/`. Production uses `__Host-nexusai` with Secure. Test and development use `nexusai`. Use `credentials: 'include'` in fetch. The API verifies the session in PostgreSQL. Sign in again after expiration or logout.
- Every response includes a generated `X-Request-ID`. Supply a UUID in `X-Correlation-ID` to trace related requests. The server also accepts an incoming `X-Request-ID` as a fallback correlation ID. Missing or malformed identifiers fall back to the generated request ID. Keep secrets and message text out of these headers.

## Endpoints

Paths in this table are relative to `/api/v1`. Registration, login and model lookup are public. Everything else requires a valid session.

| Method and path | Input | Success |
| --- | --- | --- |
| POST `/auth/register` | `name`, `email`, `password` | 201 with `{user}` and a session |
| POST `/auth/login` | `email`, `password` | 200 with `{user}` and a session |
| POST `/auth/logout` | No body | 204, revokes only this session and clears the cookie |
| GET `/auth/me` | None | 200 with `{user}` |
| PATCH `/auth/me` | One or more of `name`, `theme`, `defaultModel` | 200 with `{user}` |
| GET `/models` | None | 200 with `{models: [{id, name}], defaultModel, configured}` |
| GET `/conversations` | Optional `q` and `cursor` | 200 with `{conversations, nextCursor}` |
| POST `/conversations` | `{}` | 201 with `{conversation}` |
| GET `/conversations/{id}` | Optional `before` | 200 with `{conversation}` |
| PATCH `/conversations/{id}` | `{"title":"Release checklist"}` | 200 with `{conversation}` |
| DELETE `/conversations/{id}` | No body | 204, permanently removes the conversation and its messages |
| DELETE `/conversations` | No body | 204, permanently removes the current user’s entire conversation history |
| POST `/conversations/{id}/stream` | A prompt, edit or regeneration request | 200 with a live SSE response |

A user contains `id`, `name`, `email`, `theme` and `defaultModel`. Display names allow 1–64 characters on a single line. Emails are trimmed and lowercased with a 254-character limit. Passwords allow 12–128 characters and retain whitespace. Theme accepts `light` or `dark`. To clear the model preference, send `{"defaultModel":null}`. Compare saved preferences with the current list before using them.

### History and pagination

- Conversation summaries contain `id`, `title` and `updatedAt`. IDs are UUIDs. Timestamps use ISO 8601. Titles start as `New chat` and the first prompt supplies a shortened title if the initial title is still in place. A manual title permits 1–120 characters on a single line.
- Use `GET /api/v1/conversations?q=release%20notes` to find release notes. Search compares literal substrings without regard to case across titles and message content. Search text allows up to 120 characters. The API returns up to 50 summaries in descending update time and ID order. Use the same query and `cursor=nextCursor` for the next page. A null cursor ends the list.
- The detail object adds `messages` and `previousCursor`. It contains up to 100 messages in chronological order, starting with the most recent page. Request `before=previousCursor` and prepend the older page. Stop at null. Refresh from the latest page if concurrent edits invalidate a cursor.
- Messages have `id`, `role` (`user` or `assistant`), `content`, `model` (null for user messages) and `status` (`complete`, `streaming`, `stopped` or `error`). Token counts, when available, remain server-side.

## Streaming

Send a POST to `/api/v1/conversations/{id}/stream` using fetch with a readable response body. Native EventSource cannot send this POST body and custom header. Select a configured model on each request. A prompt must contain 1–8000 characters after trimming.

| Action | Example JSON |
| --- | --- |
| Append a prompt | `{"model":"openrouter/free","content":"Explain server-sent events."}` |
| Edit a user message | `{"model":"openrouter/free","content":"Explain SSE in one paragraph.","editId":"8729768d-e2ab-46b9-b573-3b41dcce2c5c"}` |
| Regenerate an assistant response | `{"model":"openrouter/free","regenerateId":"79c3c13e-ecbc-4935-a903-fd8c6b729d55"}` |

**Edits and regeneration replace history.** The selected message and everything after it are deleted before inference starts. These changes persist if generation subsequently fails or stops. Use the actual message ID from the owned conversation. Only one generation can hold a conversation at once.

The following example runs in the signed-in app’s browser console and uses its same-origin API route. It creates a real conversation. With a configured key, sending the example consumes provider quota. The console displays raw SSE frames for inspection.

```js
const post = (path, body, signal) => fetch('/api/v1' + path, {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json', 'X-NexusAI': '1' },
  body: JSON.stringify(body),
  signal
})
const { defaultModel } = await (await fetch('/api/v1/models')).json()
const created = await post('/conversations', {})
if (!created.ok) throw new Error((await created.json()).error.message)
const { conversation } = await created.json()
const stop = new AbortController()
const result = await post('/conversations/' + conversation.id + '/stream', {
  model: defaultModel,
  content: 'Describe a comet in ten words.'
}, stop.signal)
if (!result.ok) throw new Error((await result.json()).error.message)
const reader = result.body.pipeThrough(new TextDecoderStream()).getReader()
while (true) {
  const { done, value } = await reader.read()
  if (done) break
  console.log(value)
}
```

In an application, wire the stop control to `stop.abort()`. Decode UTF-8 incrementally, buffer incomplete lines and parse each blank-line-delimited event. One network chunk can contain multiple events or part of an event. Ignore colon-prefixed heartbeat comments sent about every 15 seconds. A successful response might look like this.

```text
data: {"type":"delta","text":"A comet"}

data: {"type":"delta","text":" trails ice and dust."}

data: {"type":"done"}

```

Append `delta.text` in arrival order. A `done` event confirms persistence. A terminal `error` event carries a code and safe message, even if the HTTP status was 200. For example, `data: {"type":"error","code":"PROVIDER_LIMIT","message":"The free model quota is exhausted. Try again later."}`. EOF without a terminal event means the stream was interrupted. Never automatically replay the POST. Reload the detail endpoint to reconcile saved text, statuses and IDs. On cancellation, partial text may be saved shortly after the client disconnects. Regenerate explicitly to request another answer.

Provider failure codes include `PROVIDER_UNCONFIGURED`, `PROVIDER_DENIED`, `PROVIDER_LIMIT`, `MODEL_UNAVAILABLE`, `PROVIDER_TIMEOUT`, `PROVIDER_ERROR`, `INVALID_STREAM`, `INTERRUPTED` and `OUTPUT_LIMIT`. Other terminal errors include `CANCELLED`, `SAVE_FAILED` and `CONVERSATION_CHANGED`. See [provider behavior and limits](PROVIDER.md) for retry, pricing and cancellation details.

## Errors and limits

Before streaming starts, errors use a JSON envelope such as the following.

```json
{
  "error": {
    "code": "UNAUTHORIZED",
    "message": "Please sign in to continue.",
    "requestId": "f891a6ec-a086-490f-ab91-ecb13b6ad0b0"
  }
}
```

| HTTP status | Meaning and response |
| --- | --- |
| 400 | Correct invalid fields, URL, JSON or model selection. |
| 401 | Sign in again or correct invalid credentials. |
| 403 | Check Origin and the `X-NexusAI` header. |
| 404 | Resource or cursor is absent or belongs to a different user. |
| 409 | Resolve a duplicate email or write conflict. For `BUSY`, wait for the active turn to finish. |
| 413 / 415 | Reduce body size or send uncompressed UTF-8 JSON. |
| 429 | Honor `Retry-After` in seconds. This is the API limit. Provider quotas are reported within SSE. |
| 500 / 503 | Report the request ID and check dependency health. Confirm the saved state before retrying mutations. |

Redis enforces a shared API limit by client IP. Registration and login also share an authentication limit by IP. Chat streams add a per-account limit. Each counter expires 60 seconds after the first request in its window. The API fails closed if Redis is unavailable.

## Operational endpoints

These paths are at the server root and accept GET without application credentials. Restrict access at the network boundary, especially for metrics.

| URL with local defaults | Response |
| --- | --- |
| `http://127.0.0.1:4000/health/live` | 200 with `{"status":"live"}` if the process can serve HTTP |
| `http://127.0.0.1:4000/health/ready` | 200 with `{"status":"ready"}` after bounded PostgreSQL and Redis checks, otherwise 503 |
| `http://127.0.0.1:4000/metrics` | 200 with Prometheus text for the current replica |

Neither health check issues an LLM request.
