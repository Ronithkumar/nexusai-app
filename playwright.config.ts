import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

const chrome = process.env.PLAYWRIGHT_CHANNEL ??
  (existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') ? 'chrome' : undefined)

export default defineConfig({
  testDir: './e2e',
  timeout: 45000,
  expect: { timeout: 8000 },
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5174',
    channel: chrome,
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node --import tsx e2e/server.ts',
      url: 'http://127.0.0.1:4001/health/ready',
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 }
    },
    {
      command: 'npm run preview -w frontend -- --host 127.0.0.1',
      env: { API_PROXY_TARGET: 'http://127.0.0.1:4001', WEB_PORT: '5174' },
      url: 'http://127.0.0.1:5174'
    },
  ],
})
