import { z } from 'zod'
import { aiEnvSchema } from './ai/index.js'

const integer = (min: number, max: number, value: number) =>
  z.coerce.number().int().min(min).max(max).default(value)

const origins = z.string().default('http://localhost:5173,http://127.0.0.1:5173')
  .transform(value => value.split(',').map(item => item.trim()))
  .pipe(z.array(z.url({ protocol: /^https?$/ }).refine(item => URL.canParse(item) && new URL(item).origin === item)).nonempty())

const schema = z.object({
  ...aiEnvSchema.shape,
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).max(253).default('127.0.0.1'),
  PORT: integer(1, 65535, 4000),
  TRUST_PROXY_HOPS: integer(0, 5, 0),
  LOG_LEVEL: z.enum(['silent', 'fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  CORS_ORIGINS: origins,
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }).refine(url => Boolean(URL.parse(url)?.hostname)),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).refine(url => Boolean(URL.parse(url)?.hostname)),
  JWT_SECRET: z.string().trim().min(32).max(1024),
  SESSION_HOURS: integer(1, 720, 168),
  AUTH_REQUESTS_PER_MINUTE: integer(1, 10000, 20),
  API_REQUESTS_PER_MINUTE: integer(1, 10000, 180),
  CHAT_REQUESTS_PER_MINUTE: integer(1, 1000, 10),
  CONTEXT_MESSAGES: integer(1, 200, 24),
  CONTEXT_CHARS: integer(8000, 256000, 32000),
  DEPENDENCY_TIMEOUT_MS: integer(100, 30000, 2000),
  SHUTDOWN_TIMEOUT_MS: integer(1000, 120000, 15000),
}).refine(env => env.OPENROUTER_MODELS.includes(env.DEFAULT_MODEL),
  { path: ['DEFAULT_MODEL'], message: 'The default model must be in the configured model list' })
  .refine(env => env.NODE_ENV !== 'production' ||
    env.CORS_ORIGINS.every(origin => origin.startsWith('https://')),
  { path: ['CORS_ORIGINS'], message: 'HTTPS required in production' })

export type Config = z.output<typeof schema>

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env)
  if (!result.success) {
    // Do not print Zod issues directly: validation errors can include secret input.
    const fields = result.error.issues.map(issue => issue.path.join('.'))
    throw new Error('Invalid environment settings: ' + [...new Set(fields)].join(', '))
  }
  return result.data
}
