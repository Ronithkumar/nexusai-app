import express from 'express'
import helmet from 'helmet'
import cors from 'cors'
import cookieParser from 'cookie-parser'
import { notFound, unavailable } from './errors.js'
import { checkOrigin, handleErrors, observe } from './middleware/http.js'
import { api } from './routes.js'
import { isReady, type Runtime } from './runtime.js'

export function createApp(runtime: Runtime) {
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', runtime.config.TRUST_PROXY_HOPS)
  app.use(observe(runtime))
  app.use(helmet())
  app.get('/health/live', (_req, res) => res.json({ status: 'live' }))
  app.get('/health/ready', async (_req, res) => {
    if (!await isReady(runtime)) throw unavailable()
    res.json({ status: 'ready' })
  })
  app.get('/metrics', async (_req, res) => {
    const registry = runtime.metrics.registry
    res.set('Content-Type', registry.contentType).send(await registry.metrics())
  })
  app.use('/api/v1',
    checkOrigin(runtime),
    cors({
      origin: runtime.config.CORS_ORIGINS, credentials: true, maxAge: 600,
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'X-NexusAI', 'X-NexusAI-User', 'X-Request-ID', 'X-Correlation-ID'],
      exposedHeaders: ['X-Request-ID', 'X-Correlation-ID', 'Retry-After'],
    }),
    cookieParser(),
    express.json({ limit: '64kb', inflate: false }),
    api(runtime),
  )
  app.use(() => { throw notFound() })
  app.use(handleErrors)
  return app
}
