import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aiEnvSchema, createOpenRouter, type AIProvider, type StreamEvent } from '../src/ai/index.js'

const request = vi.fn<typeof fetch>()
const env = aiEnvSchema.parse({ OPENROUTER_API_KEY: 'unit-test-only' })
const router = createOpenRouter(env)
const input = {
  model: 'openrouter/free',
  messages: [{ role: 'user' as const, content: 'Test' }],
  signal: new AbortController().signal,
}
const headers = { 'Content-Type': 'text/event-stream; charset=utf-8' }
const packet = (value: unknown) => 'data: ' + JSON.stringify(value) + '\r\n\r\n'
const text = (content: string) => packet({ choices: [{ delta: { content } }] })
const done = 'data: [DONE]\n\n'
const sse = (body: string) => new Response(body, { headers })
const failure = (status: number) => new Response('Private upstream diagnostics', { status })

async function collect(provider: AIProvider = router, overrides: Partial<typeof input> = {}) {
  const result: StreamEvent[] = []
  for await (const event of provider.stream({ ...input, ...overrides })) result.push(event)
  return result
}

beforeEach(() => {
  request.mockReset()
  vi.stubGlobal('fetch', request)
})
afterEach(() => vi.unstubAllGlobals())

describe('OpenRouter model policy', () => {
  it('intersects a credential-free, cached catalog with the operator allowlist', async () => {
    const provider = createOpenRouter(env)
    const pricing = { prompt: '0', completion: '0' }
    const [auto, retired, paid] = provider.models
    request.mockResolvedValueOnce(Response.json({ data: [
      { id: auto.id, pricing },
      { id: 'not/allowed:free', pricing },
      { id: paid.id, pricing: { ...pricing, request: '0.2' } },
    ] }))
    const [first, second] = await Promise.all([provider.listModels!(), provider.listModels!()])
    expect(first).toEqual([auto])
    expect(first).not.toContainEqual(retired)
    expect(second).toEqual(first)
    expect(await provider.listModels!()).toEqual(first)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/models')
    expect(request.mock.calls[0][1]?.headers).toBeUndefined()
  })

  it('keeps the last selection on outages and drops every priced listing', async () => {
    const provider = createOpenRouter(env)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100)
    try {
      request.mockResolvedValueOnce(failure(503))
      expect(await provider.listModels!()).toEqual(provider.models)
      clock.mockReturnValue(61_000)
      request.mockResolvedValueOnce(Response.json({ data: [
        { id: input.model, pricing: { prompt: '0', completion: '0.01' } }
      ] }))
      expect(await provider.listModels!()).toEqual([])
      clock.mockReturnValue(700_000)
      request.mockRejectedValueOnce(new Error('offline'))
      expect(await provider.listModels!()).toEqual([])
    } finally { clock.mockRestore() }
  })

  it.each(['', 'openrouter/auto', 'openai/gpt-4o', 'openrouter/auto:free', 'a/b:free:online',
    'a/b:free,paid/model', 'a/b:free,a/b:free', 'a/b:free,', 'a/b:c:free', 'a/b?:free'])(
    'rejects invalid, duplicate or paid model configuration %s', (models) => {
      expect(aiEnvSchema.safeParse({ OPENROUTER_MODELS: models }).success).toBe(false)
    },
  )

  it('requires a configured default and bounded output and deadline', () => {
    expect(() => createOpenRouter({ ...env, DEFAULT_MODEL: 'other/id:free' })).toThrow(/DEFAULT_MODEL/)
    expect(aiEnvSchema.safeParse({ DEFAULT_MODEL: 'a/b' }).success).toBe(false)
    expect(aiEnvSchema.safeParse({ AI_TIMEOUT_MS: '0' }).success).toBe(false)
    expect(aiEnvSchema.safeParse({ AI_MAX_TOKENS: 8193 }).success).toBe(false)
    expect(aiEnvSchema.safeParse({ OPENROUTER_API_KEY: 'a\nb' }).success).toBe(false)
    const custom = createOpenRouter(aiEnvSchema.parse({
      OPENROUTER_MODELS: ' sample/other:free, openrouter/free ',
      DEFAULT_MODEL: 'sample/other:free',
    }))
    expect(custom.models[0]).toEqual({ id: 'sample/other:free', name: 'sample/other' })
    expect(custom.defaultModel).toBe('sample/other:free')
  })

  it('rejects unlisted or paid model selection and missing credentials locally', async () => {
    for (const model of ['openai/gpt-4o', 'other/id:free', 'openrouter/auto']) {
      await expect(collect(router, { model })).rejects.toMatchObject({ code: 'INVALID_MODEL' })
    }
    await expect(collect(createOpenRouter(aiEnvSchema.parse({})))).rejects.toMatchObject({ code: 'PROVIDER_UNCONFIGURED' })
    expect(request).not.toHaveBeenCalled()
  })
})

describe('OpenRouter streaming', () => {
  it('selects only the requested free model and decodes byte-fragmented UTF-8, comments and usage', async () => {
    const model = 'google/gemma-4-31b-it:free'
    const bytes = new TextEncoder().encode(
      ': OPENROUTER PROCESSING\r\n\r\n' +
      packet({ choices: [{ delta: { role: 'assistant', reasoning: 'internal' } }] }) +
      text('🛥️') + text(' hello') +
      packet({ choices: [{ delta: {}, finish_reason: 'stop' }] }) +
      packet({ choices: [{ delta: { content: '' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 2, completion_tokens: 3, cost: 0 } }) + done,
    )
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
        controller.close()
      },
    })
    request.mockResolvedValueOnce(new Response(stream, { headers }))
    const finish = vi.fn()
    const provider = createOpenRouter(env, { start: () => finish })
    await expect(collect(provider, { model })).resolves.toEqual([
      { type: 'delta', text: '🛥️' },
      { type: 'delta', text: ' hello' },
      { type: 'usage', promptTokens: 2, completionTokens: 3 },
    ])
    const [url, init] = request.mock.calls[0]
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions')
    expect(init).toMatchObject({
      method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer unit-test-only' },
    })
    expect(JSON.parse(String(init?.body))).toEqual({
      messages: input.messages, model, stream: true, max_tokens: 2048,
      provider: { allow_fallbacks: false, max_price: { prompt: 0, completion: 0, request: 0 } },
    })
    expect(finish).toHaveBeenCalledExactlyOnceWith(undefined)
    expect(stream.locked).toBe(false)
  })

  it('accepts multiline data and a usage-only event', async () => {
    request.mockResolvedValueOnce(sse(
      'data: {"choices":\ndata: [{"delta":{"content":"fine"}}]}\n\n' +
      packet({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 2 } }) + done,
    ))
    await expect(collect()).resolves.toEqual([
      { type: 'delta', text: 'fine' },
      { type: 'usage', promptTokens: 1, completionTokens: 2 },
    ])
  })

  it.each([
    [text('partial'), 'INTERRUPTED'],
    [done, 'INVALID_STREAM'],
    ['data: {broken\n\n', 'INVALID_STREAM'],
    [packet({}), 'INVALID_STREAM'],
    [packet({ choices: [{ delta: { content: 42 } }] }), 'INVALID_STREAM'],
    [packet({ usage: { prompt_tokens: -1, completion_tokens: 1 } }), 'INVALID_STREAM'],
    [packet({ usage: { prompt_tokens: 1, completion_tokens: 1, cost: 2 } }), 'INVALID_STREAM'],
    [text('\u0000'), 'INVALID_STREAM'],
    [text('\ud800'), 'INVALID_STREAM'],
    [text('ok') + packet({ error: { code: 429, message: 'private details' } }), 'PROVIDER_LIMIT'],
    [text('ok') + packet({ choices: [{ finish_reason: 'error' }] }), 'PROVIDER_ERROR'],
    [text('ok') + packet({ choices: [{ finish_reason: 'length' }] }) + done, 'OUTPUT_LIMIT'],
  ])('never retries a bad or interrupted SSE response (case %#)', async (body, code) => {
    request.mockResolvedValueOnce(sse(body))
    await expect(collect()).rejects.toMatchObject({ code, message: expect.not.stringContaining('private') })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('caps buffered data, output size and wire bytes including comments', async () => {
    for (const body of ['x'.repeat(262_145), 'data:' + 'x'.repeat(262_145) + '\n',
      text('x'.repeat(131_073)), ':'.repeat(4 * 1024 * 1024 + 1)]) {
      request.mockResolvedValueOnce(sse(body))
      await expect(collect()).rejects.toMatchObject({ code: 'INVALID_STREAM' })
    }
  })
})

describe('OpenRouter failure handling', () => {
  it.each([
    [400, 'MODEL_UNAVAILABLE'], [401, 'PROVIDER_DENIED'], [403, 'PROVIDER_DENIED'],
    [402, 'PROVIDER_LIMIT'], [429, 'PROVIDER_LIMIT'], [404, 'MODEL_UNAVAILABLE'],
    [408, 'PROVIDER_TIMEOUT'], [504, 'PROVIDER_TIMEOUT'], [500, 'PROVIDER_ERROR'],
  ])('maps HTTP %i to a safe error without retries', async (status, code) => {
    request.mockResolvedValueOnce(failure(status))
    await expect(collect()).rejects.toMatchObject({ code, message: expect.not.stringContaining('Private') })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('never exposes transport diagnostics or reads HTML as model output', async () => {
    request.mockRejectedValueOnce(new Error('Private data')).mockResolvedValueOnce(new Response('<html>'))
    for (let n = 0; n < 2; n++) {
      await expect(collect()).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.not.stringContaining('Private') })
    }
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('retries one explicit gateway failure on the same model and measures each attempt', async () => {
    const finish = vi.fn()
    const start = vi.fn(() => finish)
    request.mockResolvedValueOnce(failure(502)).mockResolvedValueOnce(sse(text('ok') + done))
    await expect(collect(createOpenRouter(env, { start }))).resolves.toEqual([{ type: 'delta', text: 'ok' }])
    expect(start).toHaveBeenCalledTimes(2)
    expect(finish.mock.calls).toEqual([['PROVIDER_ERROR'], [undefined]])
    expect(request.mock.calls[0][1]?.body).toEqual(request.mock.calls[1][1]?.body)
  })

  it('bounds repeated failures and does not defeat Retry-After', async () => {
    request.mockResolvedValueOnce(failure(503)).mockResolvedValueOnce(failure(503))
    await expect(collect()).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' })
    expect(request).toHaveBeenCalledTimes(2)
    request.mockResolvedValueOnce(new Response('', { status: 503, headers: { 'Retry-After': '60' } }))
    await expect(collect()).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' })
    expect(request).toHaveBeenCalledTimes(3)
  })

  it('enforces a total deadline during backoff and while awaiting stream data', async () => {
    const provider = createOpenRouter({ ...env, AI_TIMEOUT_MS: 100 })
    const cancel = vi.fn()
    request.mockResolvedValueOnce(failure(503)).mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), { headers }))
    await expect(collect(provider)).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT' })
    await expect(collect(provider)).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT' })
    expect(request).toHaveBeenCalledTimes(2)
    expect(cancel).toHaveBeenCalledOnce()
    expect(request.mock.calls[1][1]?.signal?.aborted).toBe(true)
  })

  it('propagates cancellation to fetch and closes the stream when the consumer stops', async () => {
    const controller = new AbortController()
    const cancel = vi.fn()
    request.mockResolvedValueOnce(new Response(new ReadableStream({
      start(stream) { stream.enqueue(new TextEncoder().encode(text('partial'))) },
      cancel,
    }), { headers }))
    const stream = router.stream({ ...input, signal: controller.signal })[Symbol.asyncIterator]()
    expect((await stream.next()).value).toEqual({ type: 'delta', text: 'partial' })
    const pending = stream.next()
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true)
    expect(cancel).toHaveBeenCalledOnce()
    await expect(collect(router, { signal: controller.signal })).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('discards pending frames buffered in a single network chunk after cancellation', async () => {
    const controller = new AbortController()
    request.mockResolvedValueOnce(sse(text('first') + text('pending') + done))
    const stream = router.stream({ ...input, signal: controller.signal })[Symbol.asyncIterator]()
    expect((await stream.next()).value).toEqual({ type: 'delta', text: 'first' })
    controller.abort()
    await expect(stream.next()).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(request).toHaveBeenCalledTimes(1)
  })
})
