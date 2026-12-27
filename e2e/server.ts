import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { config } from 'dotenv'
import { startServer } from '../backend/src/server.js'
import { readConfig } from '../backend/src/config.js'
import { AIError, createOpenRouter, type AIProvider } from '../backend/src/ai/index.js'

config({ path: 'backend/.env.test', quiet: true })
if (!process.env.TEST_DATABASE_URL || !process.env.TEST_REDIS_URL) throw new Error('Set isolated TEST_DATABASE_URL and TEST_REDIS_URL')
const settings = readConfig({
  NODE_ENV: 'test', LOG_LEVEL: 'silent', PORT: '4001', JWT_SECRET: randomUUID(),
  CORS_ORIGINS: 'http://127.0.0.1:5174', AUTH_REQUESTS_PER_MINUTE: '500', API_REQUESTS_PER_MINUTE: '2000',
  DATABASE_URL: process.env.TEST_DATABASE_URL, REDIS_URL: process.env.TEST_REDIS_URL,
})
const { models, defaultModel } = createOpenRouter(settings)
const provider: AIProvider = {
  models, defaultModel,
  async *stream({ model, messages, signal }) {
    const text = messages.at(-1)!.content
    if (text === 'quota') throw new AIError('PROVIDER_LIMIT', 429, 'Free model quota reached.')
    yield { type: 'delta', text: 'Here is a ' }
    await delay(text === 'stop' ? 15000 : 500, undefined, { signal })
    if (text === 'interrupt') throw new AIError('INTERRUPTED', 502, 'The response was interrupted.')
    if (text === 'unsafe') {
      yield { type: 'delta', text: '<img src=x onerror=alert(1)> [click](javascript:alert(1)) ![tracking](https://example.invalid/pixel)' }
      return
    }
    yield { type: 'delta', text: '**short example** using ' + models.find(m => m.id === model)?.name + '.\n\n' }
    yield { type: 'delta', text: '| Value | Result |\n| --- | --- |\n| 6 × 7 | 42 |\n\n~~~js\nconst result = 6 * 7;\n~~~' }
    yield { type: 'usage', promptTokens: 10, completionTokens: 20 }
  },
}
const { shutdown } = await startServer(settings, provider)
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)
