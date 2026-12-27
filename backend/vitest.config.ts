import { config } from 'dotenv'
import { defineConfig } from 'vitest/config'

config({ path: '.env.test', quiet: true })

export default defineConfig({
  test: {
    testTimeout: 15000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/index.ts', 'src/**/*.d.ts'],
      reporter: ['text', 'json-summary', 'html']
    }
  }
})
