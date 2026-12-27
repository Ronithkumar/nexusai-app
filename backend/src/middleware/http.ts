import { randomUUID } from 'node:crypto'
import type { ErrorRequestHandler, RequestHandler } from 'express'
import type { Runtime } from '../runtime.js'
import { ApiError, safeError, unavailable } from '../errors.js'

export function observe(runtime: Runtime): RequestHandler {
  return (req, res, next) => {
    const began = performance.now()
    const requestId = randomUUID()
    const incoming = req.get('X-Correlation-ID') ?? req.get('X-Request-ID')
    const correlationId = incoming && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(incoming)
      ? incoming : requestId
    res.set({ 'X-Request-ID': requestId, 'X-Correlation-ID': correlationId, 'Cache-Control': 'no-store' })
    res.locals.requestId = requestId
    res.once('close', () => {
      // Only server-defined route templates are safe metric labels and log fields.
      const route: string = req.route?.path ?? 'unmatched'
      const status = res.writableFinished ? res.statusCode : 499
      const method = ['GET', 'POST', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(req.method)
        ? req.method : 'OTHER'
      const elapsedMs = performance.now() - began
      runtime.metrics.requests.inc({ method, route, status })
      runtime.metrics.duration.observe({ method, route }, elapsedMs / 1000)
      if (status >= 400) runtime.metrics.errors.inc({ route, status })
      const level = status >= 500 ? 'error' : status >= 400 || res.locals.errorCode ? 'warn' : 'info'
      runtime.log[level]({
        requestId, correlationId, method, route, status,
        elapsedMs: Math.round(elapsedMs), errorCode: res.locals.errorCode,
      }, 'HTTP request')
    })
    next()
  }
}

export function checkOrigin(runtime: Runtime): RequestHandler {
  return (req, _res, next) => {
    const origin = req.get('Origin')
    if (origin !== undefined && !runtime.config.CORS_ORIGINS.includes(origin)) {
      throw new ApiError(403, 'ORIGIN_DENIED', 'Origin not allowed.')
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('X-NexusAI') !== '1') {
      throw new ApiError(403, 'CSRF', 'Required request header missing.')
    }
    next()
  }
}

export const handleErrors: ErrorRequestHandler = (err, _req, res, _next) => {
  const { code, message, status } = safeError(err)
  res.locals.errorCode = code
  if (res.headersSent) {
    res.end()
    return
  }
  res.status(status).json({ error: { code, message, requestId: res.locals.requestId } })
}

// EVAL makes expiry and increment atomic across replicas. If the shared store is
// unavailable, do not allow unmetered password checks or upstream consumption.
const increment = [
  "local count = redis.call('INCR', KEYS[1])",
  "if count == 1 then redis.call('EXPIRE', KEYS[1], 60) end",
  "return {count, redis.call('TTL', KEYS[1])}",
].join('\n')

export function rateLimit(runtime: Runtime, scope: 'api' | 'auth' | 'chat', limit: number): RequestHandler {
  return async (req, res, next) => {
    const key = ['nexusai', runtime.config.NODE_ENV, scope, res.locals.user?.id ?? req.ip].join(':')
    let count: number, ttl: number
    try {
      ;[count, ttl] = await runtime.redis.eval(increment, 1, key) as [number, number]
    } catch {
      throw unavailable()
    }
    if (count > limit) {
      res.set('Retry-After', String(Math.max(1, ttl)))
      throw new ApiError(429, 'RATE_LIMIT', 'Too many requests. Wait a minute and try again.')
    }
    next()
  }
}
