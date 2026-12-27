import { z } from 'zod'
import type { AIProvider } from './provider.js'

const zero = z.union([z.literal(0), z.string().regex(/^0(?:\.0+)?$/)])
const freeListing = z.object({
  id: z.string(),
  pricing: z.object({ prompt: zero, completion: zero, request: zero.optional() }),
})
const catalog = z.object({ data: z.array(z.unknown()).max(10000) })

// Discovery can only remove entries from the operator allowlist. No caller
// data or provider credentials are sent to the public catalog endpoint.
export function createCatalogReader(allowed: AIProvider['models']) {
  let cached = allowed
  let expires = 0
  let refresh: Promise<AIProvider['models']> | undefined
  async function update() {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/models', {
        signal: AbortSignal.timeout(3000), redirect: 'error',
      })
      if (!res.ok) {
        await res.body?.cancel()
        throw new Error('Catalog unavailable')
      }
      const { data } = catalog.parse(await res.json())
      const free = new Set<string>()
      for (const row of data) {
        const item = freeListing.safeParse(row)
        if (item.success) free.add(item.data.id)
      }
      cached = allowed.filter(model => free.has(model.id))
      expires = Date.now() + 10 * 60_000
    } catch {
      // Keep the most recent selection during a discovery outage. Inference
      // still enforces the explicit model ID, free suffix and zero prices.
      expires = Date.now() + 60_000
    }
    return cached
  }
  return () => {
    if (Date.now() < expires) return Promise.resolve(cached)
    refresh ??= update().finally(() => { refresh = undefined })
    return refresh
  }
}
