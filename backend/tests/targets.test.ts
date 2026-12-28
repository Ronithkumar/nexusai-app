import { expect, it } from 'vitest'
import { isolatedTarget } from './targets.js'

it('rejects a shared application database despite aliases, credentials and pool settings', () => {
  const db = 'postgresql://127.0.0.1:5432/nexus?connection_limit=5'
  for (const host of ['localhost', 'LOCALHOST', 'localhost.', '[::1]']) {
    expect(() => isolatedTarget('DATABASE_URL', 'postgres://test@' + host + '/%6eexus', undefined, db)).toThrow(/dedicated/)
  }
  const test = 'postgres://localhost/nexus_test'
  expect(isolatedTarget('DATABASE_URL', test, db)).toBe(test)
  expect(isolatedTarget('DATABASE_URL', undefined, db)).toBeUndefined()
})

it('normalizes implicit Redis database zero and rejects ambiguous selections', () => {
  const redis = 'redis://localhost'
  expect(() => isolatedTarget('REDIS_URL', 'redis://[::1]:6379/00', redis)).toThrow(/dedicated/)
  expect(() => isolatedTarget('REDIS_URL', redis + '/15?db=0', redis)).toThrow(/path/)
  expect(isolatedTarget('REDIS_URL', redis + '/15', redis)).toBe(redis + '/15')
})
