import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const address = execFileSync('docker', ['compose', 'port', 'web', '8080'], { encoding: 'utf8' }).trim()
assert.match(address, /^127\.0\.0\.1:\d+$/, 'Expected a running web container bound to loopback')
const origin = 'http://' + address

async function check(path, status = 200, options = {}) {
  const response = await fetch(origin + path, { ...options, signal: AbortSignal.timeout(10000), redirect: 'error' })
  assert.equal(response.status, status, path + ' returned HTTP ' + response.status)
  return response
}

const page = await check('/')
assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/)
assert.equal(page.headers.get('x-content-type-options'), 'nosniff')
assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
const html = await page.text()
assert.match(html, /<title>NexusAI<\/title>/)
assert.equal(await (await check('/workspace')).text(), html)
const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
assert.ok(asset, 'Missing compiled JavaScript entry point')
const script = await check(asset)
assert.match(script.headers.get('content-type') ?? '', /javascript/)
assert.match(script.headers.get('cache-control') ?? '', /immutable/)
await check('/assets/missing.js', 404)
assert.equal(await (await check('/health/live')).text(), 'ok')
await check('/metrics', 404)
await check('/health/ready', 404)
const denied = await check('/api/v1/auth/me', 401)
assert.match(denied.headers.get('cache-control') ?? '', /no-store/)
assert.equal((await denied.json()).error.code, 'UNAUTHORIZED')
const foreign = await check('/api/v1/auth/me', 403, { headers: { Origin: 'https://example.invalid' } })
assert.equal(foreign.headers.has('access-control-allow-origin'), false)
assert.equal((await foreign.json()).error.code, 'ORIGIN_DENIED')

const catalog = await (await check('/api/v1/models')).json()
assert.ok(Array.isArray(catalog.models) && typeof catalog.configured === 'boolean')
console.log('Web, SPA fallback, assets, API routing and private operations paths passed at ' + origin)
console.log('Provider key present: ' + catalog.configured + '. Model choices: ' + catalog.models.length + '. No inference requested.')
