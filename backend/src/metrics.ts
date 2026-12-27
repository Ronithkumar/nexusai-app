import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client'

export function createMetrics() {
  const registry = new Registry()
  collectDefaultMetrics({ register: registry })
  const registers = [registry]
  const requests = new Counter({
    registers, name: 'http_requests_total', help: 'HTTP requests served',
    labelNames: ['route', 'method', 'status'],
  })
  const errors = new Counter({
    registers, name: 'http_errors_total', help: 'HTTP requests returning errors',
    labelNames: ['route', 'status'],
  })
  const duration = new Histogram({
    registers, name: 'http_request_duration_seconds', help: 'HTTP time through response completion',
    labelNames: ['route', 'method'], buckets: [0.01, 0.05, 0.1, 0.5, 1, 5, 15, 30, 60, 120],
  })
  const active = new Gauge({
    registers, name: 'ai_active_streams', help: 'Active chat streams',
  })
  const calls = new Counter({
    registers, name: 'ai_provider_requests_total', help: 'Outbound AI attempts including retries',
  })
  const failures = new Counter({
    registers, name: 'ai_provider_errors_total', help: 'Failed AI attempts',
  })
  const latency = new Histogram({
    registers, name: 'ai_provider_latency_seconds', help: 'Duration of each upstream attempt',
    buckets: [0.1, 0.5, 1, 5, 15, 30, 60, 120, 300],
  })
  const provider = {
    start() {
      calls.inc()
      const stop = latency.startTimer()
      return (code?: string) => {
        if (code) failures.inc()
        stop()
      }
    },
  }
  return { registry, requests, errors, duration, active, provider }
}
