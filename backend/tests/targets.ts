import { config } from 'dotenv'
import { fileURLToPath } from 'node:url'

function read(name: string) {
  const path = fileURLToPath(new URL('../' + name, import.meta.url))
  return config({ path, quiet: true, processEnv: {} }).parsed ?? {}
}

type Service = 'DATABASE_URL' | 'REDIS_URL'

function identity(service: Service, raw: string) {
  const db = service === 'DATABASE_URL'
  const url = URL.parse(raw)
  const scheme = db ? /^postgres(ql)?:$/ : /^rediss?:$/
  if (!url?.hostname || !scheme.test(url.protocol)) throw new Error('Invalid ' + service)
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '')
  const host = ['localhost', '127.0.0.1', '[::1]'].includes(hostname) ? 'loopback' : hostname
  const path = decodeURIComponent(url.pathname.slice(1))
  if (db ? !path : !/^\d*$/.test(path) || url.searchParams.has('db')) {
    throw new Error('Specify the database in the path of ' + service)
  }
  return [host, url.port || (db ? '5432' : '6379'), db ? path : Number(path)].join('/')
}

export function isolatedTarget(service: Service, test: string | undefined, ...normal: (string | undefined)[]) {
  if (!test) return undefined
  const key = identity(service, test)
  if (normal.some(value => value && identity(service, value) === key)) {
    throw new Error('TEST_' + service + ' must use a dedicated database.')
  }
  return test
}

export function testTargets() {
  const test = read('.env.test')
  const local = read('.env')
  const target = (service: Service) => isolatedTarget(service,
    process.env['TEST_' + service] ?? test['TEST_' + service], process.env[service], local[service])
  return { TEST_DATABASE_URL: target('DATABASE_URL'), TEST_REDIS_URL: target('REDIS_URL') }
}
