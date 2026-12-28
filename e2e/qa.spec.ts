import { expect, test, type Page } from '@playwright/test'
import { PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { testTargets } from '../backend/tests/targets.js'

const { TEST_DATABASE_URL } = testTargets()
if (!TEST_DATABASE_URL) throw new Error('Provide TEST_DATABASE_URL for independent browser tests.')
const db = new PrismaClient({ datasourceUrl: TEST_DATABASE_URL })
const created: string[] = []
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const field = (page: Page) => page.getByRole('textbox', { name: 'Message NexusAI' })

test.afterAll(async () => {
  await db.user.deleteMany({ where: { id: { in: created } } })
  await db.$disconnect()
})

async function account(page: Page) {
  const email = randomUUID() + '@example.org'
  await page.goto('/')
  await button(page, 'Sign up').click()
  await page.getByLabel('Display name').fill('Test Reader')
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.locator('input[name=password]').fill(randomUUID())
  await button(page, 'Create account').click()
  await expect(page.getByText(email, { exact: true })).toBeVisible()
  const { id } = await db.user.findUniqueOrThrow({ where: { email }, select: { id: true } })
  created.push(id)
  const draft = 'Temporary prompt ' + randomUUID().slice(0, 8)
  await field(page).fill(draft)
  await field(page).press('Enter')
  await expect(page.getByRole('table')).toBeVisible()
  await expect(button(page, draft)).toBeVisible()
  return { id, email, draft }
}

test('a second session cannot read or delete a private chat through the web proxy', async ({ page, request, context }) => {
  const { draft } = await account(page)
  const chats = '/api/v1/conversations'
  const { conversations } = await (await page.request.get(chats)).json()
  const url = chats + '/' + conversations[0].id
  const cookie = (await context.cookies()).find(item => item.name === 'nexusai')
  expect(cookie?.httpOnly).toBe(true)
  expect(cookie?.sameSite).toBe('Lax')
  expect(await page.evaluate(() => document.cookie.includes('nexusai='))).toBe(false)
  expect((await page.request.delete(url)).status()).toBe(403)
  const headers = { 'X-NexusAI': '1' }
  expect((await page.request.delete(url, { headers: { ...headers, Origin: 'https://example.invalid' } })).status()).toBe(403)
  expect((await request.get(url)).status()).toBe(401)
  const other = await request.post('/api/v1/auth/register', {
    headers, data: { name: 'Second reader', email: randomUUID() + '@example.org', password: randomUUID() },
  })
  expect(other.status()).toBe(201)
  created.push((await other.json()).user.id)
  const denied = await request.get(url)
  expect(denied.status()).toBe(404)
  expect(await denied.text()).not.toContain(draft)
  expect((await request.delete(url, { headers })).status()).toBe(404)
  expect(await (await page.request.get(url)).text()).toContain(draft)
})

test('signing out purges private conversation state and drafts from other open tabs', async ({ context, page }) => {
  const first = await account(page)
  const second = await context.newPage()
  await second.goto('/')
  await button(second, first.draft).click()
  await expect(second.getByRole('table')).toBeVisible()
  await field(second).fill('Private unsent draft')
  await page.bringToFront()
  await button(page, 'Settings').click()
  await button(page, 'Sign out').click()
  await expect(page.getByText('Guest', { exact: true })).toBeVisible()
  await second.bringToFront()
  await expect(second.getByText(first.email, { exact: true })).toHaveCount(0)
  await expect(second.getByText(first.draft, { exact: true })).toHaveCount(0)
  await expect(second.getByRole('article')).toHaveCount(0)
  await expect(field(second)).toHaveValue('')
})

test('expired sessions let the user leave settings and clear private content', async ({ page }) => {
  const { id, email, draft } = await account(page)
  await button(page, 'Settings').click()
  const result = await db.session.updateMany({ where: { userId: id }, data: { expiresAt: new Date(0) } })
  expect(result.count).toBe(1)
  await button(page, 'Sign out').click()
  await expect(page.getByRole('button', { name: 'Delete all chats' })).toHaveCount(0)
  await expect(page.getByText(email, { exact: true })).toHaveCount(0)
  await expect(page.getByText(draft, { exact: true })).toHaveCount(0)
  await expect(page.getByRole('article')).toHaveCount(0)
})

test('long account addresses stay within the sidebar at desktop and tablet widths', async ({ page }) => {
  const { email } = await account(page)
  for (const width of [1440, 820]) {
    await page.setViewportSize({ width, height: 900 })
    const edge = await page.locator('aside').boundingBox()
    const profile = await page.locator('aside').getByText(email, { exact: true }).boundingBox()
    expect(profile!.x + profile!.width).toBeLessThanOrEqual(edge!.x + edge!.width)
  }
})
