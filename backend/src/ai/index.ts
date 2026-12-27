import { setTimeout as pause } from 'node:timers/promises'
import { z } from 'zod'
import { AIError, providerError, type AIProvider, type ProviderMetrics } from './provider.js'
import { readCompletion } from './stream.js'
import { createCatalogReader } from './catalog.js'

export { AIError, type AIProvider, type ProviderMetrics, type StreamEvent, type StreamInput } from './provider.js'

const freeRouter = 'openrouter/free'
const names: Record<string, string> = {
  [freeRouter]: 'Auto',
  'google/gemma-4-31b-it:free': 'Gemma 4 31B',
  'nvidia/nemotron-3.5-lightning:free': 'Nemotron 3.5 Lightning',
}

const freeModel = z.string().trim().max(128).refine(
  (id) => id === freeRouter || /^(?!openrouter\/)[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*:free$/.test(id),
  'Choose openrouter/free or a provider/model:free variant.',
)

export const aiEnvSchema = z.object({
  OPENROUTER_API_KEY: z.string().trim().max(512).regex(/^\S*$/).optional(),
  OPENROUTER_MODELS: z.string().max(8192).prefault(Object.keys(names).join(','))
    .transform((csv) => csv.split(','))
    .pipe(z.array(freeModel).min(1).max(32))
    .refine((ids) => new Set(ids).size === ids.length, 'Remove duplicate model IDs.'),
  DEFAULT_MODEL: freeModel.default(freeRouter),
  AI_MAX_TOKENS: z.coerce.number().int().min(1).max(8192).default(2048),
  AI_TIMEOUT_MS: z.coerce.number().int().min(100).max(300_000).default(90_000),
})

export function createOpenRouter(env: z.infer<typeof aiEnvSchema>, metrics?: ProviderMetrics): AIProvider {
  const allowed = new Set(env.OPENROUTER_MODELS)
  if (!allowed.has(env.DEFAULT_MODEL)) throw new Error('DEFAULT_MODEL must appear in OPENROUTER_MODELS.')
  const models = [...allowed].map(id => ({ id, name: names[id] ?? id.slice(0, -5) }))
  return {
    models,
    listModels: createCatalogReader(models),
    configured: !!env.OPENROUTER_API_KEY,
    defaultModel: env.DEFAULT_MODEL,
    async *stream({ model, messages, signal: client }) {
      if (!allowed.has(model) || !freeModel.safeParse(model).success) {
        throw new AIError('INVALID_MODEL', 400, 'Choose one of the available free models.')
      }
      if (!env.OPENROUTER_API_KEY) {
        throw new AIError('PROVIDER_UNCONFIGURED', 503, 'An administrator must configure OpenRouter to enable chat.')
      }

      const body = JSON.stringify({
        model,
        messages: messages.map(({ role, content }) => ({ role, content })),
        stream: true,
        max_tokens: env.AI_MAX_TOKENS,
        provider: { allow_fallbacks: false, max_price: { prompt: 0, completion: 0, request: 0 } },
      })
      const deadline = new AbortController()
      const signal = AbortSignal.any([client, deadline.signal])
      const timer = setTimeout(() => deadline.abort(), env.AI_TIMEOUT_MS)
      try {
        for (let attempt = 1; attempt <= 2; attempt++) {
          signal.throwIfAborted()
          const finish = metrics?.start()
          let errorCode: string | undefined
          try {
            const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
              method: 'POST',
              headers: {
                Authorization: 'Bearer ' + env.OPENROUTER_API_KEY,
                'Content-Type': 'application/json',
                Accept: 'text/event-stream',
              },
              body, signal, redirect: 'error',
            })
            if (!response.ok) {
              void response.body?.cancel().catch(() => {})
              const failure = providerError(response.status)
              // Only retry explicit gateway failures before an SSE response.
              // Respect provider backoff by declining to retry when specified.
              if (attempt === 2 || ![502, 503].includes(response.status) || response.headers.has('retry-after')) {
                throw failure
              }
              errorCode = failure.code
            } else {
              const mediaType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
              if (!response.body || mediaType !== 'text/event-stream') {
                void response.body?.cancel().catch(() => {})
                throw providerError(502)
              }
              yield* readCompletion(response.body, signal)
              return
            }
          } catch (error) {
            errorCode = safeError(error, client, deadline.signal).code
            throw error
          } finally {
            finish?.(errorCode)
          }
          await pause(250, undefined, { signal })
        }
      } catch (error) {
        throw safeError(error, client, deadline.signal)
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

function safeError(error: unknown, client: AbortSignal, deadline: AbortSignal) {
  if (client.aborted) return new AIError('CANCELLED', 499, 'Generation stopped.')
  if (deadline.aborted) return providerError(504)
  return error instanceof AIError ? error : providerError(502)
}
