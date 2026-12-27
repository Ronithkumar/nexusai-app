import { randomUUID } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { readConfig } from '../src/config.js'
import { ApiError, safeError } from '../src/errors.js'
import { sessionCookie } from '../src/middleware/auth.js'
import { createMetrics } from '../src/metrics.js'
import { rateLimit } from '../src/middleware/http.js'
import { isReady, type Runtime } from '../src/runtime.js'
import { hashPassword, signSession, verifyPassword, verifySession } from '../src/services/auth.js'
import { buildContext } from '../src/services/chat.js'
import { generateTitle } from '../src/services/conversations.js'
import { loginSchema, promptSchema, registerSchema, renameSchema, settingsSchema } from '../src/validation.js'

const vars = {
  DATABASE_URL: 'postgresql://localhost/test',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: randomUUID(),
}
const config = readConfig(vars)
const email = 'owner@example.org'
const password = randomUUID()
const model = 'openrouter/free'

describe('configuration and request validation', () => {
  it('rejects invalid URLs, insecure production origins, bad secrets, and out-of-bounds settings', () => {
    for (const values of [
      { DATABASE_URL: 'https://localhost' }, { REDIS_URL: 'http://localhost' },
      { DATABASE_URL: 'postgresql:localhost' }, { REDIS_URL: 'redis:///' },
      { DEFAULT_MODEL: 'missing/model:free' },
      { CORS_ORIGINS: '*' }, { NODE_ENV: 'production' }, { JWT_SECRET: 'guess-me' },
      { PORT: '0' }, { CONTEXT_CHARS: '1' }, { CHAT_REQUESTS_PER_MINUTE: '0' },
    ]) {
      expect(() => readConfig({ ...vars, ...values })).toThrow(/Invalid environment settings/)
    }
    expect(() => readConfig({ ...vars, JWT_SECRET: 'do-not-print' })).toThrow(/^Invalid environment settings: JWT_SECRET$/)
  })
  it('normalizes user fields without trimming passwords', () => {
    const original = { email: email.toUpperCase(), password: password + ' ', name: '  Ada Lovelace ' }
    expect(registerSchema.parse(original)).toEqual({ email, password: password + ' ', name: 'Ada Lovelace' })
    for (const input of [{ email, password: '123' }, { email: 'nope', password }, { email, password, role: 'admin' }]) {
      expect(loginSchema.safeParse(input).success).toBe(false)
    }
    for (const input of [{}, { theme: 'red' }, { name: '\t' }, { name: 'X'.repeat(65) }, { email }]) {
      expect(settingsSchema.safeParse(input).success).toBe(false)
    }
    expect(settingsSchema.parse({ theme: 'dark', defaultModel: null })).toEqual({ theme: 'dark', defaultModel: null })
    expect(renameSchema.safeParse({ title: 'line\nbreak' }).success).toBe(false)
  })
  it('rejects mixed operations, bad IDs, blank prompts and invalid PostgreSQL text', () => {
    for (const input of [
      {}, { model, content: '\t' }, { model, content: 'x', editId: 'not-a-uuid' },
      { model, content: 'x', regenerateId: randomUUID() }, { model, content: 'x'.repeat(8001) },
      { model, content: 'x\u0000' }, { model, content: '\ud801' }, { model, content: 'x', userId: randomUUID() },
    ]) {
      expect(promptSchema.safeParse(input).success).toBe(false)
    }
    expect(promptSchema.parse({ model, content: ' hi 🦊 ' })).toEqual({ model, content: 'hi 🦊' })
  })
})

describe('credentials and sessions', () => {
  it('independently salts matching passwords and rejects invalid hashes', async () => {
    const hash = await hashPassword(password)
    expect(hash).not.toContain(password)
    expect(await hashPassword(password)).not.toBe(hash)
    expect(await verifyPassword(password, hash)).toBe(true)
    expect(await verifyPassword(password + '!', hash)).toBe(false)
    expect(await verifyPassword(password, 'broken')).toBe(false)
  })
  it('rejects expired, missing, or wrongly signed JWTs', async () => {
    const userId = randomUUID(), id = randomUUID()
    const future = new Date(Date.now() + 60000)
    const token = await signSession(config, userId, id, future)
    await expect(verifySession(config, token)).resolves.toEqual({ userId, id })
    for (const invalid of [
      undefined, token + 'tampered', await signSession(config, userId, id, new Date(0)),
      await signSession({ ...config, JWT_SECRET: randomUUID() }, userId, id, future),
    ]) {
      await expect(verifySession(config, invalid)).rejects.toMatchObject({ status: 401 })
    }
  })
  it('sets restricted host-only secure production cookies', () => {
    const config = readConfig({ ...vars, NODE_ENV: 'production', CORS_ORIGINS: 'https://example.org' })
    expect(sessionCookie({ config } as Runtime)).toEqual({
      name: '__Host-nexusai', options: { secure: true, httpOnly: true, sameSite: 'lax', path: '/' },
    })
  })
})

describe('conversation policy', () => {
  it('uses deterministic whitespace normalization and codepoint-safe ellipses', () => {
    expect(generateTitle('\n\n')).toBe('New chat')
    expect(generateTitle('  Hello \n    there\t!')).toBe('Hello there !')
    expect(generateTitle('🦊'.repeat(100))).toBe('🦊'.repeat(59) + '…')
  })
  it('bounds context to complete pairs in chronological order', () => {
    const rows = ['new', 'answer', 'question', 'older answer', 'older question'].map((content, i) => ({
      role: i % 2 ? 'assistant' as const : 'user' as const, content, status: 'complete',
    }))
    const context = (messages: number, chars = 200) => buildContext(rows, {
      CONTEXT_MESSAGES: messages, CONTEXT_CHARS: chars,
    }).map(row => row.content)
    expect(context(1)).toEqual(['new'])
    expect(context(4)).toEqual(['question', 'answer', 'new'])
    expect(context(5, 16)).toEqual(['new'])
    expect(context(5, 17)).toEqual(['question', 'answer', 'new'])
    rows[1].status = 'stopped'
    expect(context(5)).toEqual(['older question', 'older answer', 'new'])
  })
})

describe('operational guardrails', () => {
  it('counts provider attempts, failures, and per-attempt latency without model labels', async () => {
    const metrics = createMetrics()
    metrics.provider.start()('MODEL_UNAVAILABLE')
    metrics.provider.start()()
    const text = await metrics.registry.metrics()
    expect(text).toContain('ai_provider_requests_total 2')
    expect(text).toContain('ai_provider_errors_total 1')
    expect(text).toContain('ai_provider_latency_seconds_count 2')
    expect(text).not.toContain('MODEL_UNAVAILABLE')
  })

  it('uses a shared counter with expiry, Retry-After and fail-closed behavior', async () => {
    const counter = vi.fn().mockResolvedValueOnce([1, 60]).mockResolvedValueOnce([2, 23]).mockRejectedValue(new Error())
    const runtime = { config, redis: { eval: counter } } as unknown as Runtime
    const middleware = rateLimit(runtime, 'chat', 1)
    const next = vi.fn(), set = vi.fn()
    const check = () => middleware({} as never, { locals: { user: { id: 'abc' } }, set } as never, next)
    await check()
    expect(next).toHaveBeenCalledOnce()
    expect(counter).toHaveBeenCalledWith(expect.stringContaining('EXPIRE'), 1, 'nexusai:development:chat:abc')
    await expect(check()).rejects.toMatchObject({ status: 429 })
    expect(set).toHaveBeenCalledWith('Retry-After', '23')
    await expect(check()).rejects.toMatchObject({ status: 503 })
    expect(next).toHaveBeenCalledOnce()
  })
  it('returns not-ready for hung dependencies and while draining', async () => {
    const runtime = {
      config: { DEPENDENCY_TIMEOUT_MS: 10 },
      db: { $queryRaw: () => new Promise(() => {}) }, redis: { ping: () => 'PONG' },
    } as unknown as Runtime
    expect(await isReady(runtime)).toBe(false)
    runtime.draining = true
    expect(await isReady(runtime)).toBe(false)
  })
  it('maps expected failures and suppresses arbitrary error details', () => {
    const failure = new ApiError(400, 'INVALID', 'Expected message')
    expect(safeError(failure)).toBe(failure)
    expect(safeError(new URIError()).status).toBe(400)
    expect(safeError(new Error(password)).message).not.toContain(password)
    for (const [code, status] of Object.entries({ P2002: 409, P2025: 404, P2024: 503, P1001: 503 })) {
      expect(safeError(new Prisma.PrismaClientKnownRequestError(password, { code, clientVersion: 'test' })).status).toBe(status)
    }
  })
})
