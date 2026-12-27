import { defineConfig, loadEnv } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['WEB_PORT', 'API_PROXY_TARGET'])
  const port = Number(env.WEB_PORT ?? 5173)
  const target = new URL(env.API_PROXY_TARGET ?? 'http://127.0.0.1:4000')
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^https?:$/.test(target.protocol)) {
    throw new Error('Invalid web port or API proxy target')
  }
  const server = { port, strictPort: true, proxy: { '/api': { target: target.origin } } }
  return { plugins: [react(), tailwindcss()], server, preview: server }
})
