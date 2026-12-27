import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = new URL('../backend/', import.meta.url)
const require = createRequire(new URL('package.json', root))
const { config } = require('dotenv')
const test = config({ path: fileURLToPath(new URL('.env.test', root)), quiet: true, processEnv: {} })
const local = config({ path: fileURLToPath(new URL('.env', root)), quiet: true, processEnv: {} })
const url = process.env.TEST_DATABASE_URL ?? test.parsed?.TEST_DATABASE_URL
const normal = process.env.DATABASE_URL ?? local.parsed?.DATABASE_URL

function databaseKey(raw) {
  const parsed = URL.parse(raw)
  if (!parsed?.hostname || !/^postgres(ql)?:$/.test(parsed.protocol) || parsed.pathname.length < 2) {
    throw new Error('Use a PostgreSQL URL with an explicit database name.')
  }
  return [parsed.hostname, parsed.port || '5432', parsed.pathname].join('/')
}

if (!url || databaseKey(url) === (normal && databaseKey(normal))) {
  throw new Error('Set TEST_DATABASE_URL to a dedicated test database in backend/.env.test or the shell.')
}
const manifest = require.resolve('prisma/package.json')
const cli = join(dirname(manifest), require(manifest).bin.prisma)
const result = spawnSync(process.execPath, [cli, 'migrate', 'deploy'], {
  cwd: root,
  env: { ...process.env, DATABASE_URL: url },
  stdio: 'inherit',
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
