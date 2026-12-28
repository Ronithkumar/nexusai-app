import { randomUUID, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { AIError, type AIProvider, type StreamInput } from '../src/ai/index.js'
import { readConfig } from '../src/config.js'
import { startServer } from '../src/server.js'
import { beginTurn, finishTurn } from '../src/services/chat.js'
import { isReady } from '../src/runtime.js'
import { testTargets } from './targets.js'

const { TEST_DATABASE_URL, TEST_REDIS_URL } = testTargets()
const api = '/api/v1'
const origin = 'http://localhost:5173'
const model = 'test/model:free'
const input = { model, content: 'Hello from the integration test' }
const incoming: StreamInput[] = []
const mock: AIProvider = {
  defaultModel: model,
  models: [{ id: model, name: 'Test model' }],
  async *stream(turn) {
    incoming.push(turn)
    const prompt = turn.messages.at(-1)!.content
    if (prompt === 'quota') throw new AIError('PROVIDER_LIMIT', 429, 'Quota reached.')
    if (prompt === 'timeout') throw new AIError('PROVIDER_TIMEOUT', 504, 'Timed out.')
    yield { type: 'delta', text: 'Hello ' }
    if (prompt === 'interrupt') throw new AIError('INTERRUPTED', 502, 'Interrupted.')
    if (prompt === 'pause') {
      if (!turn.signal.aborted) await once(turn.signal, 'abort')
      return
    }
    yield { type: 'delta', text: 'world!' }
    yield { type: 'usage', promptTokens: 16, completionTokens: 2 }
  },
}

function makeAccount() {
  return { email: randomUUID() + '@example.org', password: randomUUID(), name: 'Test User' }
}

function makeIp() {
  return '10.' + [...randomBytes(3)].join('.')
}

function session(response: request.Response) {
  return response.headers['set-cookie'][0].split(';')[0]
}

describe.skipIf(!TEST_DATABASE_URL || !TEST_REDIS_URL)('API using real PostgreSQL and Redis, mock AI', () => {
  const config = {
    ...readConfig({
      NODE_ENV: 'test', LOG_LEVEL: 'silent', TRUST_PROXY_HOPS: '1',
      JWT_SECRET: randomUUID(), DATABASE_URL: TEST_DATABASE_URL ?? 'postgresql://localhost/test',
      REDIS_URL: TEST_REDIS_URL ?? 'redis://localhost', AUTH_REQUESTS_PER_MINUTE: '10',
      API_REQUESTS_PER_MINUTE: '150', CHAT_REQUESTS_PER_MINUTE: '100',
    }),
    PORT: 0,
  }
  const account = makeAccount(), other = makeAccount()
  const ip = makeIp()
  const headers = { Origin: origin, 'X-NexusAI': '1', 'X-Forwarded-For': ip }
  let instance: Awaited<ReturnType<typeof startServer>>
  let http: ReturnType<typeof request>
  let first: typeof headers & { Cookie: string }, second: typeof first
  let userId: string
  let url: string

  beforeAll(async () => {
    instance = await startServer(config, mock)
    url = 'http://127.0.0.1:' + (instance.server.address() as AddressInfo).port
    http = request(instance.server)
    await vi.waitFor(async () => expect(await isReady(instance.runtime)).toBe(true), { timeout: 6000 })
    const create = async (payload: typeof account) => http.post(api + '/auth/register').set(headers).send(payload).expect(201)
    const owner = await create(account)
    expect(owner.headers['set-cookie'][0]).toContain('HttpOnly')
    expect(owner.headers['set-cookie'][0]).toContain('SameSite=Lax')
    expect(owner.body.user).not.toHaveProperty('passwordHash')
    userId = owner.body.user.id
    first = { ...headers, Cookie: session(owner) }
    second = { ...headers, Cookie: session(await create(other)) }
  }, 20000)

  afterAll(async () => {
    if (!instance) return
    try {
      await instance.runtime.db.user.deleteMany({ where: { email: { in: [account.email, other.email] } } })
    } finally {
      await instance.shutdown()
    }
  })

  async function create(owner = first) {
    const response = await http.post(api + '/conversations').set(owner).send({}).expect(201)
    return api + '/conversations/' + response.body.conversation.id
  }

  it('checks liveness, dependency readiness, discovery, correlation IDs, headers and metrics', async () => {
    const count = incoming.length, correlation = randomUUID()
    await http.get('/health/live').expect(200, { status: 'live' })
    await http.get('/health/ready').expect(200, { status: 'ready' })
    const response = await http.get(api + '/models').set(headers).set('X-Correlation-ID', correlation).expect(200)
    expect(response.body.models).toEqual(mock.models)
    expect(response.headers['x-correlation-id']).toBe(correlation)
    expect(response.headers['x-request-id']).toMatch(/^[\da-f-]{36}$/i)
    expect(response.headers['x-content-type-options']).toBe('nosniff')
    expect(response.headers['access-control-allow-origin']).toBe(origin)
    const { text } = await http.get('/metrics').expect(200)
    for (const metric of [
      'process_cpu', 'http_requests_total', 'http_request_duration_seconds', 'http_errors_total',
      'ai_active_streams', 'ai_provider_requests_total', 'ai_provider_errors_total', 'ai_provider_latency_seconds',
    ]) expect(text).toContain(metric)
    for (const secret of [account.email, account.password, userId, config.JWT_SECRET, first.Cookie]) {
      expect(text).not.toContain(secret)
    }
    expect(incoming.length).toBe(count)
  })

  it('rejects missing credentials and retired models before changing history', async () => {
    const path = await create()
    const count = incoming.length
    try {
      mock.configured = false
      const catalog = await http.get(api + '/models').set(headers).expect(200)
      expect(catalog.body.configured).toBe(false)
      const response = await http.post(path + '/stream').set(first).send(input).expect(503)
      expect(response.body.error.code).toBe('PROVIDER_UNCONFIGURED')
      mock.configured = true
      mock.listModels = async () => []
      await http.get(api + '/models').set(headers).expect(200, { configured: true, models: [], defaultModel: null })
      const retired = await http.post(path + '/stream').set(first).send(input).expect(400)
      expect(retired.body.error.code).toBe('MODEL_UNAVAILABLE')
      const preference = await http.patch(api + '/auth/me').set(first).send({ defaultModel: model }).expect(400)
      expect(preference.body.error.code).toBe('MODEL_UNAVAILABLE')
      expect((await http.get(api + '/auth/me').set(first)).body.user.defaultModel).toBeNull()
      expect((await http.get(path).set(first)).body.conversation.messages).toEqual([])
      expect(incoming.length).toBe(count)
    } finally {
      delete mock.configured
      delete mock.listModels
    }
  })

  it('enforces CSRF, CORS, session checks, and body limits', async () => {
    await http.delete(api + '/conversations').set(first).set('X-NexusAI-User', randomUUID()).expect(401)
    await http.get(api + '/auth/me').set(first).set('X-NexusAI-User', userId).expect(200)
    await http.get(api + '/auth/me').set(headers).expect(401)
    await http.get(api + '/auth/me').set(headers).set('Cookie', 'nexusai=invalid').expect(401)
    await http.post(api + '/auth/login').send(account).expect(403)
    await http.patch(api + '/auth/me').set(first).set('Origin', 'https://untrusted.example').send({ name: 'new' }).expect(403)
    await http.options(api + '/auth/login').set(headers).expect(204)
    await http.post(api + '/auth/login').set(headers).type('json').send('{broken').expect(400)
    await http.post(api + '/auth/login').set(headers).send({ data: 'x'.repeat(70000) }).expect(413)
    await http.post(api + '/auth/register').set(headers).send({ ...account, email: 'invalid' }).expect(400)
    await http.post(api + '/auth/register').set(headers).send(account).expect(409)
    await http.get('/missing').expect(404)
  })

  it('keeps private request data and IDs out of HTTP log fields and error details', async () => {
    const info = vi.spyOn(instance.runtime.log, 'info')
    const warn = vi.spyOn(instance.runtime.log, 'warn')
    try {
      const path = await create()
      await http.get(api + '/conversations').set(first).query({ q: account.email }).expect(200)
      await http.post(path + '/stream').set(first).send(input).expect(200)
      const response = await http.post(path + '/stream').set(first).send({ ...input, password: account.password }).expect(400)
      expect(info).toHaveBeenCalled()
      expect(warn).toHaveBeenCalled()
      const data = JSON.stringify([info.mock.calls, warn.mock.calls, response.body])
      for (const value of [
        account.email, account.password, first.Cookie, config.JWT_SECRET, input.content,
        userId, path.split('/').at(-1)!, 'Hello world!',
      ]) expect(data).not.toContain(value)
      expect(data).toContain('/conversations/:id/stream')
      expect(data).toContain('INVALID_INPUT')
    } finally {
      info.mockRestore()
      warn.mockRestore()
    }
  })

  it('keeps a committed login valid when bounded session cleanup fails', async () => {
    const cleanup = vi.spyOn(instance.runtime.db.session, 'deleteMany').mockRejectedValueOnce(new Error('Maintenance unavailable'))
    try {
      const { email, password } = account
      const response = await http.post(api + '/auth/login').set({ ...headers, 'X-Forwarded-For': makeIp() })
        .send({ email, password }).expect(200)
      expect(cleanup).toHaveBeenCalledWith(expect.objectContaining({ limit: 100 }))
      await http.get(api + '/auth/me').set(headers).set('Cookie', session(response)).expect(200)
    } finally {
      cleanup.mockRestore()
    }
  })

  it('authenticates, changes profile, and revokes only the signed-out session', async () => {
    const { email, password } = account
    for (const login of [{ email, password: randomUUID() }, { email: makeAccount().email, password }]) {
      await http.post(api + '/auth/login').set(headers).send(login).expect(401)
    }
    const login = await http.post(api + '/auth/login').set(headers).send({ email, password }).expect(200)
    const auth = { ...headers, Cookie: session(login) }
    const settings = { theme: 'dark', name: 'Updated', defaultModel: model }
    await http.patch(api + '/auth/me').set(auth).send({ defaultModel: 'paid/model' }).expect(400)
    await http.patch(api + '/auth/me').set(auth).send(settings).expect(200)
    await http.post(api + '/auth/logout').set(auth).expect(204)
    await http.get(api + '/auth/me').set(auth).expect(401)
    const profile = await http.get(api + '/auth/me').set(first).expect(200)
    expect(profile.body.user).toEqual({ ...settings, email, id: userId })
  })

  it('isolates conversations and validates every ownership-sensitive action', async () => {
    const path = await create()
    await http.get(path).set(second).expect(404)
    await http.patch(path).set(second).send({ title: 'Forbidden' }).expect(404)
    await http.post(path + '/stream').set(second).send(input).expect(404)
    await http.delete(path).set(second).expect(404)
    await http.post(api + '/conversations').set(first).send({ userId: randomUUID() }).expect(400)
    await http.get(api + '/conversations/not-a-uuid').set(first).expect(400)
    await http.post(path + '/stream').set(first).send({ model: 'paid/model', content: 'test' }).expect(400)
    await http.post(path + '/stream').set(first).send({ ...input, editId: randomUUID() }).expect(404)
    await http.patch(path).set(first).send({ title: ' ' }).expect(400)
    const title = 'A 50% discount ' + randomUUID()
    const update = await http.patch(path).set(first).send({ title }).expect(200)
    expect(update.body.conversation.title).toBe(title)
    const list = api + '/conversations'
    const matches = await http.get(list).set(first).query({ q: '50% Discount' }).expect(200)
    expect(matches.body.conversations.map((value: { title: string }) => value.title)).toEqual([title])
    const hidden = await http.get(list).set(second).query({ q: title }).expect(200)
    expect(hidden.body.conversations).toEqual([])
    await http.get(list).set(second).query({ cursor: update.body.conversation.id }).expect(404)
    await http.delete(path).set(first).expect(204)
    await http.delete(path).set(first).expect(404)
  })

  it('streams deltas, persists across clients, edits history, regenerates and tracks token usage', async () => {
    const path = await create()
    const stream = (body: object) => http.post(path + '/stream').set(first).send(body).expect(200)
    const result = await stream(input)
    expect(result.headers['content-type']).toContain('text/event-stream')
    expect(result.headers['x-accel-buffering']).toBe('no')
    expect(result.text.trim().split('\n\n').map(row => JSON.parse(row.slice(6)))).toEqual([
      { type: 'delta', text: 'Hello ' }, { type: 'delta', text: 'world!' }, { type: 'done' },
    ])
    const get = async () => (await http.get(path).set(first).expect(200)).body.conversation
    const conversation = await get()
    expect(conversation.title).toBe(input.content)
    const { messages } = conversation
    expect(messages).toMatchObject([
      { role: 'user', content: input.content },
      { role: 'assistant', content: 'Hello world!', status: 'complete', model },
    ])
    const independent = new PrismaClient({ datasourceUrl: config.DATABASE_URL })
    try {
      const row = await independent.message.findUnique({ where: { id: messages[1].id } })
      expect(row).toMatchObject({ promptTokens: 16, completionTokens: 2, content: 'Hello world!' })
    } finally {
      await independent.$disconnect()
    }
    await stream({ model, regenerateId: messages[1].id })
    const again = (await get()).messages
    expect(again).toHaveLength(2)
    expect(again[1].id).not.toBe(messages[1].id)
    await stream({ model, content: 'follow-up' })
    expect(incoming.at(-1)?.messages.map(row => row.content)).toEqual([input.content, 'Hello world!', 'follow-up'])
    await stream({ model, editId: messages[0].id, content: 'Revised question' })
    expect((await get()).messages).toHaveLength(2)
    expect(incoming.at(-1)?.messages).toEqual([{ role: 'user', content: 'Revised question' }])
    const list = await http.get(api + '/conversations').set(first).query({ q: 'Revised question' })
    expect(list.body.conversations[0].id).toBe(conversation.id)
  })

  it.each([
    ['quota', 'PROVIDER_LIMIT', ''],
    ['timeout', 'PROVIDER_TIMEOUT', ''],
    ['interrupt', 'INTERRUPTED', 'Hello '],
  ])('reports %s in-band and persists an error', async (content, code, partial) => {
    const path = await create()
    const response = await http.post(path + '/stream').set(first).send({ model, content }).expect(200)
    expect(response.text).toContain('"type":"error"')
    expect(response.text).toContain(code)
    expect(response.text).not.toContain('"type":"done"')
    const detail = await http.get(path).set(first)
    expect(detail.body.conversation.messages[1]).toMatchObject({ status: 'error', content: partial })
  })

  async function openStream(base: string, path: string) {
    const abort = new AbortController()
    const response = await fetch(base + path + '/stream', {
      method: 'POST', signal: abort.signal,
      headers: { ...first, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, content: 'pause' }),
    })
    expect(response.status).toBe(200)
    const reader = response.body!.getReader()
    const chunk = await reader.read()
    expect(new TextDecoder().decode(chunk.value)).toContain('Hello ')
    return { abort, reader }
  }

  it('prevents overlapping generations across replicas and propagates cancellation', async () => {
    const path = await create()
    const { abort } = await openStream(url, path)
    const upstream = incoming.at(-1)!
    try {
      await http.post(path + '/stream').set(first).send(input).expect(409)
      expect((await http.get('/metrics')).text).toContain('ai_active_streams 1')
    } finally {
      abort.abort()
    }
    await vi.waitFor(async () => {
      expect(upstream.signal.aborted).toBe(true)
      const saved = await http.get(path).set(first)
      expect(saved.body.conversation.messages[1]).toMatchObject({ status: 'stopped', content: 'Hello ' })
    }, { timeout: 3500 })
    expect((await http.get('/metrics')).text).toContain('ai_active_streams 0')
  })

  it('recovers expired leases without allowing stale completion writes', async () => {
    const path = await create(), id = path.split('/').at(-1)!
    const db = instance.runtime.db
    const stale = await beginTurn(db, config, userId, id, input)
    await db.conversation.update({ where: { id }, data: { streamUntil: new Date(0) } })
    const detail = await http.get(path).set(first)
    expect(detail.body.conversation.messages[1].status).toBe('stopped')
    await http.post(path + '/stream').set(first).send(input).expect(200)
    expect(await finishTurn(db, userId, id, stale.streamId, { content: 'stale', status: 'complete' })).toBe(false)
  })

  it('paginates in deterministic order and clears only the caller’s history', async () => {
    const db = instance.runtime.db
    const path = await create()
    const conversationId = path.split('/').at(-1)!
    await db.conversation.createMany({ data: Array.from({ length: 51 }, () => ({ userId })) })
    await db.message.createMany({
      data: Array.from({ length: 103 }, (_, position) => ({
        conversationId, role: 'user' as const, content: String(position), position,
      })),
    })
    const latest = (await http.get(path).set(first)).body.conversation
    expect(latest.messages).toHaveLength(100)
    const earlier = await http.get(path).set(first).query({ before: latest.previousCursor }).expect(200)
    expect(earlier.body.conversation.messages).toHaveLength(3)
    await http.get(path).set(second).query({ before: latest.previousCursor }).expect(404)
    const list = api + '/conversations'
    const current = (await http.get(list).set(first)).body
    expect(current.conversations).toHaveLength(50)
    const older = (await http.get(list).set(first).query({ cursor: current.nextCursor })).body
    expect(older.nextCursor).toBeNull()
    const ids = [...current.conversations, ...older.conversations].map(row => row.id)
    expect(new Set(ids).size).toBe(await db.conversation.count({ where: { userId } }))
    const otherPath = await create(second)
    await http.delete(list).set(first).expect(204)
    expect(await db.message.count({ where: { conversationId } })).toBe(0)
    await http.get(otherPath).set(second).expect(200)
  })

  it('shares rate limits across replicas and drains in-flight streams on shutdown', async () => {
    const replica = await startServer({ ...config, API_REQUESTS_PER_MINUTE: 1 }, mock)
    const otherHttp = request(replica.server)
    const base = 'http://127.0.0.1:' + (replica.server.address() as AddressInfo).port
    const key = makeIp()
    try {
      await vi.waitFor(async () => expect(await isReady(replica.runtime)).toBe(true))
      await http.get(api + '/models').set('X-Forwarded-For', key).expect(200)
      const throttled = await otherHttp.get(api + '/models').set('X-Forwarded-For', key).expect(429)
      expect(Number(throttled.headers['retry-after'])).toBeGreaterThan(0)
      const path = await create()
      const response = await fetch(base + path + '/stream', {
        method: 'POST', headers: { ...first, 'X-Forwarded-For': makeIp(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, content: 'pause' }),
      })
      expect(response.status).toBe(200)
      const body = response.text()
      const upstream = incoming.at(-1)!
      await replica.shutdown()
      expect(await body).toContain('CANCELLED')
      expect(upstream.signal.aborted).toBe(true)
      expect(replica.server.listening).toBe(false)
      expect(replica.runtime.streams.size).toBe(0)
      expect((await http.get(path).set(first)).body.conversation.messages[1].status).toBe('stopped')
    } finally {
      await replica.shutdown()
    }
  })

  it.each(['DATABASE_URL', 'REDIS_URL'])('keeps liveness independent of failed %s', async key => {
    const disconnected = await startServer({
      ...config, DEPENDENCY_TIMEOUT_MS: 300,
      [key]: key === 'DATABASE_URL' ? 'postgresql://127.0.0.1:1/unavailable' : 'redis://127.0.0.1:1',
    }, mock)
    try {
      const probe = request(disconnected.server)
      await delay(100)
      if (key === 'DATABASE_URL') expect(await disconnected.runtime.redis.ping()).toBe('PONG')
      await probe.get('/health/live').expect(200)
      await probe.get('/health/ready').timeout(2500).expect(503)
      if (key === 'REDIS_URL') await probe.get(api + '/models').expect(503)
    } finally {
      await disconnected.shutdown()
    }
  })
})
