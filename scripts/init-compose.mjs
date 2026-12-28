import { randomBytes } from 'node:crypto'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'

const file = new URL('../.env', import.meta.url)
const secret = () => randomBytes(32).toString('hex')
const template = readFileSync(new URL('../.env.example', import.meta.url), 'utf8')
const settings = template.replace(/^NEXUSAI_\w+(?:PASSWORD|SECRET)=$/gm, field => field + secret())

try {
  writeFileSync(file, settings, { flag: 'wx', mode: 0o600 })
  console.log('Created .env with private local Compose credentials.')
} catch (error) {
  if (error.code !== 'EEXIST') throw error
  const existing = readFileSync(file, 'utf8')
  // Upgrade the original three-secret Compose setup without rotating any values.
  if (/^NEXUSAI_POSTGRES_PASSWORD=.+/m.test(existing) && !/^\s*(?:export\s+)?NEXUSAI_API_DB_PASSWORD\s*=/m.test(existing)) {
    appendFileSync(file, '\nNEXUSAI_API_DB_PASSWORD=' + secret() + '\n')
    console.log('Added the restricted API database credential to .env.')
  } else {
    console.log('Keeping existing .env unchanged.')
  }
}
