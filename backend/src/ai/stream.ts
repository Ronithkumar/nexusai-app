import { z } from 'zod'
import { AIError, providerError, type StreamEvent } from './provider.js'

const count = z.number().int().min(0).max(2_147_483_647)
const frame = z.object({
  error: z.object({ code: z.union([z.number(), z.string()]).optional() }).nullish(),
  choices: z.array(z.object({
    delta: z.object({ content: z.string().nullish() }).optional(),
    finish_reason: z.string().nullish(),
  })).max(1).optional(),
  usage: z.object({
    prompt_tokens: count,
    completion_tokens: count,
    cost: z.literal(0).nullish(),
  }).nullish(),
})

const invalid = () => new AIError('INVALID_STREAM', 502, 'The model sent an invalid response. Please try again.')

// Keep partial UTF-8 sequences and partial lines across network reads. Bound both
// individual events and the entire transfer, including comments and metadata.
async function* events(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const cancel = () => { void reader.cancel().catch(() => {}) }
  let buffer = ''
  let data = ''
  let bytes = 0
  signal.addEventListener('abort', cancel, { once: true })
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) return
      bytes += value.byteLength
      if (bytes > 4 * 1024 * 1024) throw invalid()
      buffer += decoder.decode(value, { stream: true })
      let end: number
      while ((end = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, end).replace(/\r$/, '')
        buffer = buffer.slice(end + 1)
        if (!line && data) {
          signal.throwIfAborted()
          yield data.trim()
          data = ''
        } else if (line.startsWith('data:')) {
          data += line.slice(5) + '\n'
          if (data.length > 262_144) throw invalid()
        }
      }
      if (buffer.length > 262_144) throw invalid()
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
    reader.releaseLock()
  }
}

export async function* readCompletion(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): AsyncGenerator<StreamEvent> {
  let chars = 0
  let truncated = false
  for await (const data of events(body, signal)) {
    if (data === '[DONE]') {
      if (truncated) throw new AIError('OUTPUT_LIMIT', 502, 'The model reached its output limit. Try a shorter request.')
      if (!chars) throw invalid()
      return
    }
    let json: unknown
    try {
      json = JSON.parse(data)
    } catch {
      throw invalid()
    }
    const parsed = frame.safeParse(json)
    if (!parsed.success) throw invalid()
    const { error, choices, usage } = parsed.data
    if (error) throw providerError(Number(error.code))
    const choice = choices?.[0]
    if (!choice && !usage) throw invalid()
    const reason = choice?.finish_reason
    if (reason === 'length') truncated = true
    else if (reason && reason !== 'stop') throw providerError(502)
    const text = choice?.delta?.content
    if (text) {
      chars += text.length
      // PostgreSQL text fields cannot store NULs or lone surrogates.
      if (chars > 131_072 || /[\u0000\ud800-\udfff]/u.test(text)) throw invalid()
      yield { type: 'delta', text }
    }
    // OpenRouter may repeat the final finish_reason on a separate usage frame.
    if (usage) {
      yield { type: 'usage', promptTokens: usage.prompt_tokens, completionTokens: usage.completion_tokens }
    }
  }
  throw new AIError('INTERRUPTED', 502, 'The model connection was interrupted. Please try again.')
}
