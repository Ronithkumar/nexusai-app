# OpenRouter integration

The API makes text-only requests to `https://openrouter.ai/api/v1/chat/completions`. All credentials remain on the backend. User prompts and a bounded portion of the conversation leave the service for inference. The adapter sends message roles and text without account records or local message IDs. Review [OpenRouter’s data collection policy](https://openrouter.ai/docs/guides/privacy/data-collection) and the policies of eligible inference providers before handling sensitive information. This integration makes no zero-retention guarantee.

## Selecting free models

The public `GET /api/v1/models` route intersects the operator allowlist with the [OpenRouter catalog](https://openrouter.ai/docs/api_reference/models). The server requests public metadata without credentials or prompts. Each replica shares one in-flight refresh, limits it to three seconds and caches results for ten minutes. If discovery fails, it retains its last selection, initially the configured allowlist, and retries discovery on demand after a minute. Health checks never make a catalog request.

Only configured IDs with zero advertised prompt, completion and optional request costs survive a successful refresh. If the configured default is absent, the picker presents the first available free choice. If none remain, the client keeps the draft and offers to recheck. The server rejects a selection that has retired before it can replace any saved turn. Capacity, region, upstream policy and quota can still make a listed model unavailable.

| Selector | ID | Behavior |
| --- | --- | --- |
| Auto | [openrouter/free](https://openrouter.ai/docs/guides/routing/routers/free-router) | OpenRouter selects an eligible free model on each request. The underlying model can change between turns. |
| Gemma 4 31B | [google/gemma-4-31b-it:free](https://openrouter.ai/google/gemma-4-31b-it:free) | Explicit free variant |
| Nemotron 3.5 Lightning | [nvidia/nemotron-3.5-lightning:free](https://openrouter.ai/nvidia/nemotron-3.5-lightning:free) | Explicit free variant |

To rotate the selection, check the [free model catalog](https://openrouter.ai/collections/free-models) and set `OPENROUTER_MODELS` to a comma-separated list of 1–32 distinct IDs. Set `DEFAULT_MODEL` to one of them. Besides `openrouter/free`, the adapter accepts lowercase `provider/model:free` variants outside the reserved OpenRouter namespace. Bare IDs, paid model names, unrelated routers, duplicates and chained modifiers fail validation. A configured model ID is at most 128 characters. Apply the same configuration to all replicas and restart them to load it.

The stream endpoint checks the submitted model against that list. The adapter rechecks it, sends exactly one model, disables provider fallbacks and sets [maximum provider prices](https://openrouter.ai/docs/guides/routing/provider-selection#max-price) for prompt, completion and per-request charges to zero. No additional tools, search plugins or paid fallback models are requested. Nonzero cost in a usage frame fails validation. This last check can only detect unexpected accounting after the provider has processed a request. Keep the key dedicated to this application and enforce spending restrictions at the provider as well.

## Runtime behavior

| Setting | Default | Effect |
| --- | --- | --- |
| `OPENROUTER_API_KEY` | Empty | Without a key, chat returns HTTP 503 with `PROVIDER_UNCONFIGURED` before storing a turn. Account, history and operations routes remain available. |
| `DEFAULT_MODEL` | `openrouter/free` | Initial selection before an account preference is applied |
| `AI_TIMEOUT_MS` | 90000 | Total upstream deadline including retries, from 100 to 300000 milliseconds |
| `AI_MAX_TOKENS` | 2048 | Requested output token cap, from 1 to 8192 |
| `CONTEXT_MESSAGES` | 24 | Upper bound including the new user message |
| `CONTEXT_CHARS` | 32000 | Combined UTF-16 code unit limit for messages sent to the provider |

The conversation service keeps the entire current prompt and adds recent complete pairs within the context limits. Character budgets approximate context size. The provider may still reject an input because of token limits. A model can also consume part of the requested output allowance for reasoning.

- Only an HTTP 502 or 503 before streaming, without `Retry-After`, triggers one extra attempt after 250 ms on the same model. A midstream failure never replays the prompt. Upstream attempts are counted individually.
- HTTP 402 and 429 become `PROVIDER_LIMIT`. No automatic retries follow these responses. Check the [current free-tier limits](https://openrouter.ai/docs/api_reference/limits) for the account. HTTP 400, 404 and final 503 become `MODEL_UNAVAILABLE`. Users can choose another free model explicitly.
- A browser disconnect or server shutdown aborts the upstream fetch and releases the response reader. Cancellation is best effort at the inference provider. Client aborts can still consume provider quota.
- The adapter validates UTF-8 [SSE frames](https://openrouter.ai/docs/api_reference/streaming), ignores keepalives and reasoning metadata, and captures prompt and completion token counts when reported. It bounds the upstream transfer at 4 MiB, each buffered event at 262144 UTF-16 code units, and emitted text at 131072 code units. Truncation, missing completion markers, malformed responses and unexpected transport failures produce safe errors. The [client protocol](API.md#streaming) differs from OpenRouter’s upstream SSE format.

## Verification and extension

With [Docker Compose](CONTAINERS.md), save `OPENROUTER_API_KEY` in the ignored `backend/.env` and run `docker compose up --wait`. Only the API receives this file. Use `npm run compose:check` to check key presence and model discovery without consuming inference quota. In Kubernetes inject the key into the API workload and roll out updated replicas when rotating it.

Run `npm test -w backend -- tests/ai.test.ts` at the repository root. These tests replace fetch and use deterministic local streams. They perform no model requests. For a separate live smoke test with an authorized key, select Auto, send a short non-sensitive prompt, verify a terminal `done` event and reload the saved chat. A successful readiness probe does not establish provider availability.

Implement future providers behind `AIProvider` in [provider.ts](../backend/src/ai/provider.ts). Each adapter supplies its model list, one default and an asynchronous stream of text deltas and usage events. Map external failures to locally defined `AIError` values, enforce the provider’s own free-only policy, respect the caller’s abort signal and supply attempt metrics. Select the implementation in [runtime.ts](../backend/src/runtime.ts) without exposing credentials or rewriting the conversation persistence layer.
