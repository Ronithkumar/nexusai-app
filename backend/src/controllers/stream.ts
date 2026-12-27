import type { RequestHandler, Response } from 'express'
import { once } from 'node:events'
import { AIError } from '../ai/index.js'
import { ApiError, safeError, unavailable } from '../errors.js'
import type { Runtime } from '../runtime.js'
import { beginTurn, finishTurn, type Outcome } from '../services/chat.js'
import { idSchema, promptSchema, type Prompt } from '../validation.js'
import { ensureModel } from './auth.js'

function event(payload: object) {
  return 'data: ' + JSON.stringify(payload) + '\n\n'
}

async function respond(runtime: Runtime, res: Response, id: string, input: Prompt, abort: AbortController) {
  const userId: string = res.locals.user.id
  const { signal } = abort
  const { streamId, messages } = await beginTurn(runtime.db, runtime.config, userId, id, input)
  let heartbeat: NodeJS.Timeout | undefined
  let failure: { code: string; message: string } | undefined
  const outcome: Outcome = { content: '', status: 'complete' }
  try {
    signal.throwIfAborted()
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform',
      'X-Accel-Buffering': 'no',
    })
    res.flushHeaders()
    heartbeat = setInterval(() => {
      if (!signal.aborted && !res.writableNeedDrain) res.write(': ping\n\n')
    }, 15000)
    const source = runtime.provider.stream({ model: input.model, messages, signal })
    for await (const part of source) {
      signal.throwIfAborted()
      if (part.type === 'usage') {
        outcome.promptTokens = part.promptTokens
        outcome.completionTokens = part.completionTokens
      } else {
        outcome.content += part.text
        if (!res.write(event(part))) {
          await once(res, 'drain', { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) })
        }
      }
    }
    signal.throwIfAborted()
  } catch (error) {
    outcome.status = signal.aborted ? 'stopped' : 'error'
    failure = signal.aborted
      ? { code: 'CANCELLED', message: 'Generation stopped.' }
      : error instanceof AIError ? error : safeError(error)
  } finally {
    clearInterval(heartbeat)
  }

  try {
    if (!await finishTurn(runtime.db, userId, id, streamId, outcome)) {
      failure = { code: 'CONVERSATION_CHANGED', message: 'The conversation was changed or deleted.' }
    }
  } catch {
    runtime.log.error({ requestId: res.locals.requestId }, 'Could not persist response')
    failure = { code: 'SAVE_FAILED', message: 'The server could not save this response.' }
  }
  if (failure) res.locals.errorCode = failure.code
  if (!res.destroyed) {
    if (!res.headersSent) throw unavailable()
    res.end(event(failure
      ? { type: 'error', code: failure.code, message: failure.message }
      : { type: 'done' }))
  }
}

export function streamController(runtime: Runtime): RequestHandler {
  return async (req, res) => {
    const id = idSchema.parse(req.params.id)
    const input = promptSchema.parse(req.body)
    ensureModel(runtime, input.model)
    if (runtime.provider.configured === false) {
      throw new ApiError(503, 'PROVIDER_UNCONFIGURED', 'Configure OpenRouter on the server to enable chat.')
    }
    const listed = await runtime.provider.listModels?.()
    if (listed && !listed.some(m => m.id === input.model)) {
      throw new ApiError(400, 'MODEL_UNAVAILABLE', 'This model is no longer listed as free. Refresh and select another model.')
    }
    if (runtime.draining) throw unavailable()
    if (res.destroyed) return
    const abort = new AbortController()
    const stop = () => abort.abort()
    res.once('close', stop)
    runtime.streams.add(abort)
    runtime.metrics.active.inc()
    const pending = respond(runtime, res, id, input, abort)
    runtime.pending.add(pending)
    try {
      await pending
    } finally {
      res.off('close', stop)
      runtime.pending.delete(pending)
      runtime.streams.delete(abort)
      runtime.metrics.active.dec()
    }
  }
}
