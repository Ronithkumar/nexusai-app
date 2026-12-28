import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { testTargets } from '../backend/tests/targets.js'

const root = new URL('../backend/', import.meta.url)
const require = createRequire(new URL('package.json', root))
const { TEST_DATABASE_URL: url } = testTargets()
if (!url) throw new Error('Set TEST_DATABASE_URL in backend/.env.test or the shell.')
const manifest = require.resolve('prisma/package.json')
const cli = join(dirname(manifest), require(manifest).bin.prisma)
const result = spawnSync(process.execPath, [cli, 'migrate', 'deploy'], {
  cwd: root,
  env: { ...process.env, DATABASE_URL: url },
  stdio: 'inherit',
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
