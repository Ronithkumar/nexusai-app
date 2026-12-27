import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

function launch(workspace, script, ...args) {
  return spawn(process.execPath, [fileURLToPath(script === 'vite' ? new URL('bin/vite.js', import.meta.resolve('vite/package.json')) : import.meta.resolve(script)), ...args], {
    cwd: new URL('../' + workspace + '/', import.meta.url),
    stdio: 'inherit',
  })
}

const children = [
  launch('backend', 'tsx/cli', 'watch', '--include', '.env', 'src/index.ts'),
  launch('frontend', 'vite'),
]

function stop() {
  for (const child of children) {
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM')
  }
}

for (const child of children) {
  child.on('exit', (code) => {
    if (code) process.exitCode = code
    stop()
  })
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
