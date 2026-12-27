import { Router } from 'express'
import { authController } from './controllers/auth.js'
import { conversationController } from './controllers/conversations.js'
import { streamController } from './controllers/stream.js'
import { requireSession } from './middleware/auth.js'
import { rateLimit } from './middleware/http.js'
import type { Runtime } from './runtime.js'

export function api(runtime: Runtime) {
  const router = Router()
  const { config, provider } = runtime
  const auth = authController(runtime)
  const chats = conversationController(runtime)
  const loginLimit = rateLimit(runtime, 'auth', config.AUTH_REQUESTS_PER_MINUTE)
  const chatLimit = rateLimit(runtime, 'chat', config.CHAT_REQUESTS_PER_MINUTE)

  router.use(rateLimit(runtime, 'api', config.API_REQUESTS_PER_MINUTE))
  router.get('/models', async (_req, res) => {
    const models = await provider.listModels?.() ?? provider.models
    const defaultModel = models.find(m => m.id === provider.defaultModel)?.id ?? models[0]?.id ?? null
    res.json({ models, defaultModel, configured: provider.configured !== false })
  })
  router.post('/auth/register', loginLimit, auth.register)
  router.post('/auth/login', loginLimit, auth.login)
  router.use(requireSession(runtime))
  router.post('/auth/logout', auth.logout)
  router.get('/auth/me', (_req, res) => res.json({ user: res.locals.user }))
  router.patch('/auth/me', auth.update)
  router.get('/conversations', chats.list)
  router.post('/conversations', chats.create)
  router.delete('/conversations', chats.removeAll)
  router.get('/conversations/:id', chats.get)
  router.patch('/conversations/:id', chats.rename)
  router.delete('/conversations/:id', chats.remove)
  router.post('/conversations/:id/stream', chatLimit, streamController(runtime))
  return router
}
