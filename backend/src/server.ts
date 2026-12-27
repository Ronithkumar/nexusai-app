import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AIProvider } from './ai/index.js'
import { createApp } from './app.js'
import { readConfig } from './config.js'
import { createRuntime } from './runtime.js'

export async function startServer(config = readConfig(), provider?: AIProvider) {
  const runtime = createRuntime(config, provider)
  const server = createServer({
    headersTimeout: 10000,
    requestTimeout: 30000,
    keepAliveTimeout: 5000,
  }, createApp(runtime))
  try {
    server.listen(config.PORT, config.HOST)
    await once(server, 'listening')
  } catch (error) {
    await runtime.disconnect()
    throw error
  }
  runtime.log.info({ port: config.PORT }, 'HTTP server listening')

  async function drain() {
    runtime.draining = true
    runtime.log.info('Draining HTTP server')
    const closed = new Promise<void>(resolve => server.close(() => resolve()))
    for (const stream of runtime.streams) stream.abort()
    const deadline = setTimeout(() => server.closeAllConnections(), config.SHUTDOWN_TIMEOUT_MS)
    try {
      await closed
      await Promise.allSettled(runtime.pending)
    } finally {
      clearTimeout(deadline)
      await runtime.disconnect()
      runtime.log.info('HTTP server stopped')
    }
  }
  let closing: Promise<void> | undefined
  return { server, runtime, shutdown: () => closing ??= drain() }
}
