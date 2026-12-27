import type { RequestHandler } from 'express'
import type { Runtime } from '../runtime.js'
import { publicUser, verifySession } from '../services/auth.js'
import { unauthorized } from '../errors.js'

export function sessionCookie({ config }: Runtime) {
  const secure = config.NODE_ENV === 'production'
  return {
    name: secure ? '__Host-nexusai' : 'nexusai',
    options: { httpOnly: true, secure, sameSite: 'lax' as const, path: '/' },
  }
}

export function requireSession(runtime: Runtime): RequestHandler {
  const cookie = sessionCookie(runtime)
  return async (req, res, next) => {
    const claims = await verifySession(runtime.config, req.cookies[cookie.name])
    // The header can reject a stale tab, never grant access to an account.
    const expected = req.get('X-NexusAI-User')
    if (expected !== undefined && expected !== claims.userId) throw unauthorized()
    const session = await runtime.db.session.findFirst({
      where: { ...claims, expiresAt: { gt: new Date() } },
      select: { id: true, user: { select: publicUser } },
    })
    if (!session) throw unauthorized()
    res.locals.user = session.user
    res.locals.sessionId = session.id
    next()
  }
}
