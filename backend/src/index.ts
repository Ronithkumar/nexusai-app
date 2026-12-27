import { config as loadEnv } from 'dotenv'
import { pino } from 'pino'
import { startServer } from './server.js'
import { readConfig } from './config.js'

loadEnv({ quiet: true })
const log = pino({}, process.stderr)
try {
  const config = readConfig()
  const { shutdown } = await startServer(config)
  function stop() {
    const deadline = setTimeout(() => {
      log.fatal('Shutdown deadline exceeded')
      process.exit(1)
    }, config.SHUTDOWN_TIMEOUT_MS + 5000)
    deadline.unref()
    shutdown().catch(() => {
      log.error('Shutdown failed')
      process.exitCode = 1
    })
  }
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
} catch (error) {
  const message = error instanceof Error && error.message.startsWith('Invalid environment settings:')
    ? error.message : 'Server startup failed. Check the environment and listening address.'
  log.fatal(message)
  process.exitCode = 1
}
