import type { RequestHandler } from 'express'
import { notFound } from '../errors.js'
import type { Runtime } from '../runtime.js'
import { detail, listConversations } from '../services/conversations.js'
import { detailSchema, emptySchema, historySchema, idSchema, renameSchema } from '../validation.js'

export function conversationController({ db }: Runtime) {
  const list: RequestHandler = async (req, res) => {
    const { q, cursor } = historySchema.parse(req.query)
    res.json(await listConversations(db, res.locals.user.id, q, cursor))
  }
  const get: RequestHandler = async (req, res) => {
    const id = idSchema.parse(req.params.id)
    const { before } = detailSchema.parse(req.query)
    res.json({ conversation: await detail(db, res.locals.user.id, id, before) })
  }
  const create: RequestHandler = async (req, res) => {
    emptySchema.parse(req.body === undefined ? {} : req.body)
    const conversation = await db.conversation.create({
      data: { userId: res.locals.user.id }, select: { id: true, title: true, updatedAt: true },
    })
    res.status(201).json({ conversation: { ...conversation, messages: [], previousCursor: null } })
  }
  const rename: RequestHandler = async (req, res) => {
    const userId = res.locals.user.id
    const id = idSchema.parse(req.params.id)
    const data = renameSchema.parse(req.body)
    await db.conversation.update({ where: { id, userId }, data })
    res.json({ conversation: await detail(db, userId, id) })
  }
  const remove: RequestHandler = async (req, res) => {
    const id = idSchema.parse(req.params.id)
    const { count } = await db.conversation.deleteMany({ where: { id, userId: res.locals.user.id } })
    if (count === 0) throw notFound()
    res.sendStatus(204)
  }
  const removeAll: RequestHandler = async (_req, res) => {
    await db.conversation.deleteMany({ where: { userId: res.locals.user.id } })
    res.sendStatus(204)
  }
  return { list, get, create, rename, remove, removeAll }
}
