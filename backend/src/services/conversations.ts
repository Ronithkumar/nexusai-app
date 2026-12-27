import type { Prisma, PrismaClient } from '@prisma/client'
import { notFound } from '../errors.js'

const summary = { id: true, title: true, updatedAt: true } as const
const fields = { id: true, role: true, content: true, model: true, status: true } as const

export function generateTitle(prompt: string) {
  const line = prompt.replace(/\p{Cc}|\s/gu, ' ').replace(/ +/g, ' ').trim()
  const chars = Array.from(line)
  return chars.length > 60 ? chars.slice(0, 59).join('').trimEnd() + '…' : line || 'New chat'
}

export async function listConversations(db: PrismaClient, userId: string, q: string, cursor?: string) {
  const where: Prisma.ConversationWhereInput = { userId }
  if (q) {
    const filter = { contains: q.replace(/[\\_%]/g, '\\$&'), mode: 'insensitive' as const }
    where.OR = [{ title: filter }, { messages: { some: { content: filter } } }]
  }
  if (cursor) {
    // Scope the cursor lookup as well as the results to the authenticated user.
    const pivot = await db.conversation.findFirst({ where: { userId, id: cursor }, select: summary })
    if (!pivot) throw notFound()
    where.AND = { OR: [
      { updatedAt: { lt: pivot.updatedAt } },
      { updatedAt: pivot.updatedAt, id: { lt: pivot.id } },
    ] }
  }
  const rows = await db.conversation.findMany({
    where, select: summary, take: 51, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
  })
  return { conversations: rows.slice(0, 50), nextCursor: rows.length === 51 ? rows[49].id : null }
}

export async function detail(db: PrismaClient, userId: string, id: string, before?: string) {
  let position: number | undefined
  if (before) {
    const pivot = await db.message.findFirst({
      where: { id: before, conversationId: id, conversation: { userId } },
      select: { position: true },
    })
    if (!pivot) throw notFound()
    position = pivot.position
  }
  const row = await db.conversation.findFirst({
    where: { id, userId },
    select: {
      ...summary, streamUntil: true, messages: {
        where: position === undefined ? {} : { position: { lt: position } },
        select: fields, orderBy: { position: 'desc' }, take: 101,
      },
    },
  })
  if (!row) throw notFound()
  const { streamUntil, messages: rows, ...conversation } = row
  const messages = rows.slice(0, 100).reverse()
  // A crashed replica may have left a streaming placeholder. Expose it as
  // interrupted when its lease expires and repair it on the next write.
  if (!streamUntil || streamUntil <= new Date()) {
    for (const message of messages) if (message.status === 'streaming') message.status = 'stopped'
  }
  return { ...conversation, messages, previousCursor: rows.length === 101 ? messages[0].id : null }
}
