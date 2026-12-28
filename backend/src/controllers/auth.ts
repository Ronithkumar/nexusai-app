import type { RequestHandler } from 'express'
import { ApiError } from '../errors.js'
import { sessionCookie } from '../middleware/auth.js'
import type { Runtime } from '../runtime.js'
import { authenticate, publicUser } from '../services/auth.js'
import { loginSchema, registerSchema, settingsSchema } from '../validation.js'

export async function ensureModel(runtime: Runtime, model: string) {
  if (!runtime.provider.models.some(item => item.id === model)) {
    throw new ApiError(400, 'INVALID_MODEL', 'Choose an available free model.')
  }
  const listed = await runtime.provider.listModels?.()
  if (listed && !listed.some(item => item.id === model)) {
    throw new ApiError(400, 'MODEL_UNAVAILABLE', 'This model is no longer listed as free. Refresh and select another model.')
  }
}

export function authController(runtime: Runtime) {
  const cookie = sessionCookie(runtime)
  const signIn = (register: boolean): RequestHandler => async (req, res) => {
    const input = (register ? registerSchema : loginSchema).parse(req.body)
    const { user, token, expiresAt } = await authenticate(runtime, input)
    res.cookie(cookie.name, token, { ...cookie.options, expires: expiresAt })
    res.status(register ? 201 : 200).json({ user })
  }
  const logout: RequestHandler = async (_req, res) => {
    await runtime.db.session.deleteMany({ where: { id: res.locals.sessionId, userId: res.locals.user.id } })
    res.clearCookie(cookie.name, cookie.options).sendStatus(204)
  }
  const update: RequestHandler = async (req, res) => {
    const data = settingsSchema.parse(req.body)
    if (data.defaultModel) await ensureModel(runtime, data.defaultModel)
    const user = await runtime.db.user.update({
      where: { id: res.locals.user.id }, data, select: publicUser,
    })
    res.json({ user })
  }
  return { register: signIn(true), login: signIn(false), logout, update }
}
