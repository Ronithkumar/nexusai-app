import { randomUUID } from 'node:crypto'
import type { Role, PrismaClient } from '@prisma/client'
import type { Config } from '../config.js'
import { ApiError, notFound } from '../errors.js'
import type { Prompt } from '../validation.js'
import { generateTitle } from './conversations.js'

type ContextMessage = { role: Role; content: string }
type ContextRow = ContextMessage & { status: string }

// Read newest first and keep only complete turns. Never truncate the latest
// user prompt or send an orphaned assistant reply.
export function buildContext(rows: ContextRow[], config: Pick<Config, 'CONTEXT_CHARS' | 'CONTEXT_MESSAGES'>) {
  let remaining = config.CONTEXT_CHARS - rows[0].content.length
  const messages: ContextMessage[] = [{ role: 'user', content: rows[0].content }]
  for (let i = 1; i + 1 < rows.length && messages.length + 2 <= config.CONTEXT_MESSAGES; i += 2) {
    const assistant = rows[i], user = rows[i + 1]
    if (assistant.status !== 'complete' || assistant.role !== 'assistant' || user.role !== 'user') continue
    remaining -= assistant.content.length + user.content.length
    if (remaining < 0) break
    messages.push({ role: 'assistant', content: assistant.content }, { role: 'user', content: user.content })
  }
  return messages.reverse()
}

export async function beginTurn(db: PrismaClient, config: Config, userId: string, id: string, input: Prompt) {
  // Acquire a per-conversation lease inside a short transaction. No database
  // connection is held while streaming. A replacement writer can recover after
  // a process crash, while the streamId prevents stale writes.
  return db.$transaction(async tx => {
    const streamId = randomUUID()
    const streamUntil = new Date(Date.now() + config.AI_TIMEOUT_MS + 15000)
    const { count } = await tx.conversation.updateMany({
      where: { id, userId, OR: [{ streamUntil: null }, { streamUntil: { lte: new Date() } }] },
      data: { streamId, streamUntil },
    })
    if (!count) {
      if (!await tx.conversation.findFirst({ where: { id, userId }, select: { id: true } })) throw notFound()
      throw new ApiError(409, 'BUSY', 'A response is already in progress.')
    }
    const where = { conversationId: id }
    await tx.message.updateMany({ where: { ...where, status: 'streaming' }, data: { status: 'stopped' } })
    const regenerate = 'regenerateId' in input
    const targetId = regenerate ? input.regenerateId : input.editId
    let position: number
    if (targetId) {
      const target = await tx.message.findFirst({
        where: { ...where, id: targetId, role: regenerate ? 'assistant' : 'user' },
        select: { position: true },
      })
      if (!target) throw notFound()
      position = target.position
      await tx.message.deleteMany({ where: { ...where, position: { gte: position } } })
    } else {
      const last = await tx.message.findFirst({ where, orderBy: { position: 'desc' }, select: { position: true } })
      position = (last?.position ?? -1) + 1
    }
    if (!regenerate) {
      await tx.message.create({ data: { ...where, role: 'user', content: input.content, position } })
      if (position === 0) {
        await tx.conversation.updateMany({
          where: { id, userId, title: 'New chat' }, data: { title: generateTitle(input.content) },
        })
      }
      position++
    }
    const rows = await tx.message.findMany({
      where, select: { role: true, content: true, status: true },
      take: config.CONTEXT_MESSAGES, orderBy: { position: 'desc' },
    })
    await tx.message.create({
      data: { ...where, id: streamId, position, role: 'assistant', model: input.model, status: 'streaming', content: '' },
    })
    return { streamId, messages: buildContext(rows, config) }
  })
}

export type Outcome = {
  status: 'complete' | 'stopped' | 'error'
  content: string
  promptTokens?: number
  completionTokens?: number
}

export async function finishTurn(db: PrismaClient, userId: string, id: string, streamId: string, outcome: Outcome) {
  return db.$transaction(async tx => {
    const { count } = await tx.conversation.updateMany({
      where: { id, userId, streamId }, data: { streamUntil: null, streamId: null },
    })
    if (!count) return false
    await tx.message.update({ where: { id: streamId, conversationId: id }, data: outcome })
    return true
  })
}
