import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const template = readFileSync(new URL('../.env.example', import.meta.url), 'utf8')
const settings = template.replace(/^NEXUSAI_(?:POSTGRES_PASSWORD|REDIS_PASSWORD|JWT_SECRET)=$/gm,
  field => field + randomBytes(32).toString('hex'))

try {
  writeFileSync(new URL('../.env', import.meta.url), settings, { flag: 'wx', mode: 0o600 })
  console.log('Created .env with private local Compose credentials.')
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  console.log('Keeping existing .env unchanged.')
}
