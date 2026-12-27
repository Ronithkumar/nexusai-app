import { Prisma, PrismaClient } from '@prisma/client'
import { Redis } from 'ioredis'
import { pino } from 'pino'
import { createOpenRouter, type AIProvider } from './ai/index.js'
import type { Config } from './config.js'
import { createMetrics } from './metrics.js'

function pooledUrl(raw: string) {
  const url = new URL(raw)
  const defaults = { connection_limit: '5', connect_timeout: '5', pool_timeout: '5', socket_timeout: '10' }
  for (const [key, value] of Object.entries(defaults)) {
    if (!url.searchParams.has(key)) url.searchParams.set(key, value)
  }
  return url.toString()
}

export function createRuntime(config: Config, injected?: AIProvider) {
  const log = pino({ level: config.LOG_LEVEL }, pino.multistream([
    { level: 'trace', stream: process.stdout },
    { level: 'error', stream: process.stderr },
  ], { dedupe: true }))
  const metrics = createMetrics()
  const provider = injected ?? createOpenRouter(config, metrics.provider)
  const db = new PrismaClient({ datasourceUrl: pooledUrl(config.DATABASE_URL), log: [] })
  const redis = new Redis(config.REDIS_URL, {
    connectTimeout: config.DEPENDENCY_TIMEOUT_MS,
    commandTimeout: config.DEPENDENCY_TIMEOUT_MS,
    maxRetriesPerRequest: 1, enableOfflineQueue: false,
    retryStrategy: attempts => Math.min(250 * attempts, 5000),
  })
  redis.on('error', () => log.warn('Redis connection error'))
  const streams = new Set<AbortController>()
  const pending = new Set<Promise<void>>()
  return {
    config, log, db, redis, metrics, provider, streams, pending,
    draining: false,
    async disconnect() {
      redis.disconnect()
      try {
        await db.$disconnect()
      } catch (error) {
        // A timed-out readiness probe may still be initializing the Prisma
        // engine. If it failed to connect, there is no open pool to drain.
        if (!(error instanceof Prisma.PrismaClientInitializationError)) throw error
        log.warn('Database unavailable during shutdown')
      }
    },
  }
}

export type Runtime = ReturnType<typeof createRuntime>

// Readiness callers must not wait on driver-level reconnects or pool acquisition.
export async function isReady(runtime: Runtime) {
  if (runtime.draining) return false
  let timer: NodeJS.Timeout | undefined
  try {
    const dependencies = Promise.all([runtime.db.$queryRaw`SELECT 1`, runtime.redis.ping()])
    const timeout = new Promise<null>(resolve => {
      timer = setTimeout(resolve, runtime.config.DEPENDENCY_TIMEOUT_MS, null)
    })
    const result = await Promise.race([dependencies, timeout])
    return !runtime.draining && result?.[1] === 'PONG'
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}
