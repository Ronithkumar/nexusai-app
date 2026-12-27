import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const address = execFileSync('docker', ['compose', 'port', 'web', '8080'], { encoding: 'utf8' }).trim()
assert.match(address, /^127\.0\.0\.1:\d+$/, 'Expected a running web container bound to loopback')
const origin = 'http://' + address

async function check(path, status = 200) {
  const response = await fetch(origin + path, { signal: AbortSignal.timeout(10000), redirect: 'error' })
  assert.equal(response.status, status, path + ' returned HTTP ' + response.status)
  return response
}

const page = await check('/')
const html = await page.text()
assert.match(html, /<title>NexusAI<\/title>/)
assert.equal(await (await check('/workspace')).text(), html)
const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
assert.ok(asset, 'Missing compiled JavaScript entry point')
assert.match((await check(asset)).headers.get('content-type') ?? '', /javascript/)
assert.equal(await (await check('/health/live')).text(), 'ok')
await check('/metrics', 404)
await check('/health/ready', 404)
await check('/api/v1/auth/me', 401)

const catalog = await (await check('/api/v1/models')).json()
assert.ok(Array.isArray(catalog.models) && typeof catalog.configured === 'boolean')
console.log('Web, SPA fallback, assets, API routing and private operations paths passed at ' + origin)
console.log('Provider key present: ' + catalog.configured + '. Model choices: ' + catalog.models.length + '. No inference requested.')
