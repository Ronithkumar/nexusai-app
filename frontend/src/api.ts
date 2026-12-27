export type Theme = 'light' | 'dark'
export interface User { id: string; name: string; email: string; theme: Theme; defaultModel: string | null }
export interface Catalog { models: { id: string; name: string }[]; defaultModel: string | null; configured: boolean }
export interface Summary { id: string; title: string; updatedAt: string }
export interface HistoryPage { conversations: Summary[]; nextCursor: string | null }
export interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  status: 'streaming' | 'complete' | 'stopped' | 'error'
  model?: string | null
}
export interface Chat extends Summary { messages: Message[]; previousCursor: string | null }
export interface Prompt { model: string; content?: string; editId?: string; regenerateId?: string }

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message)
  }
}

export function describe(error: unknown) {
  return error instanceof ApiError ? error.message :
    'Could not reach NexusAI. Check your connection and try again.'
}

// Cookies are shared by tabs. Bind requests from an open workspace to the
// account that owns the state on screen, even before a storage event arrives.
let workspaceId: string | undefined
export function bindWorkspace(user: User | null) {
  workspaceId = user?.id
}

async function request(path: string, method: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch('/api/v1' + path, {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: {
      'X-NexusAI': '1',
      ...(workspaceId ? { 'X-NexusAI-User': workspaceId } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: signal ?? AbortSignal.timeout(20_000)
  })
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    throw new ApiError(data?.error?.message ?? 'NexusAI is temporarily unavailable. Please try again.',
      response.status, data?.error?.code ?? 'UNAVAILABLE')
  }
  return response
}

export async function api<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await request(path, method, body, signal)
  return response.status === 204 ? undefined as T : response.json()
}

export async function conversation(id: string, before?: string) {
  return (await api<{conversation: Chat}>('/conversations/' + id + (before ? '?before=' + before : ''))).conversation
}

// POST needs a JSON body and custom CSRF header, so consume SSE with fetch.
export async function stream(id: string, prompt: Prompt, signal: AbortSignal, append: (text: string) => void) {
  const response = await request('/conversations/' + id + '/stream', 'POST', prompt, signal)
  const disconnected = new ApiError('The response was interrupted. Try regenerating it.', 502, 'INTERRUPTED')
  if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')) throw disconnected
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) throw disconnected
      pending += value
      const frames = pending.split(/\r?\n\r?\n/)
      pending = frames.pop()!
      for (const frame of frames) {
        const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n')
        if (!data) continue
        const event = JSON.parse(data)
        if (event.type === 'done') return
        if (event.type === 'error') throw new ApiError(event.message, 502, event.code)
        if (event.type === 'delta' && typeof event.text === 'string') append(event.text)
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
