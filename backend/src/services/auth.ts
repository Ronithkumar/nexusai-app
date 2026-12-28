import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { SignJWT, jwtVerify } from 'jose'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import type { Config } from '../config.js'
import { ApiError, unauthorized } from '../errors.js'
import type { Runtime } from '../runtime.js'
import type { loginSchema, registerSchema } from '../validation.js'

export const publicUser = {
  id: true, name: true, email: true, theme: true, defaultModel: true,
} as const

const issuer = 'nexusai'
const audience = 'nexusai-web'
const key = (config: Config) => new TextEncoder().encode(config.JWT_SECRET)

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, value) => error ? reject(error) : resolve(value))
  })
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  const hash = await derive(password, salt)
  return ['scrypt-v1', salt.toString('hex'), hash.toString('hex')].join('$')
}

export async function verifyPassword(password: string, stored: string) {
  const [version, salt, hash] = stored.split('$')
  if (version !== 'scrypt-v1' || !salt || !hash) return false
  const value = await derive(password, Buffer.from(salt, 'hex'))
  const expected = Buffer.from(hash, 'hex')
  return expected.length === value.length && timingSafeEqual(value, expected)
}

export async function signSession(config: Config, userId: string, sessionId: string, expiresAt: Date) {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(userId).setJti(sessionId)
    .setIssuer(issuer).setAudience(audience).setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(key(config))
}

export async function verifySession(config: Config, token: unknown) {
  if (typeof token !== 'string') throw unauthorized()
  try {
    const { payload } = await jwtVerify(token, key(config), {
      issuer, audience, algorithms: ['HS256'], typ: 'JWT', requiredClaims: ['exp', 'iat', 'jti', 'sub'],
    })
    return { userId: z.uuid().parse(payload.sub), id: z.uuid().parse(payload.jti) }
  } catch {
    throw unauthorized()
  }
}

type Login = z.infer<typeof loginSchema>
type Registration = z.infer<typeof registerSchema>

export async function authenticate({ db, config, log }: Runtime, input: Login | Registration) {
  const expiresAt = new Date(Date.now() + config.SESSION_HOURS * 3600_000)
  const id = randomUUID()
  let user
  if ('name' in input) {
    const passwordHash = await hashPassword(input.password)
    try {
      user = await db.user.create({
        data: { email: input.email, name: input.name, passwordHash, sessions: { create: { id, expiresAt } } },
        select: publicUser,
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ApiError(409, 'EMAIL_TAKEN', 'An account already exists for that email.')
      }
      throw error
    }
  } else {
    const record = await db.user.findUnique({
      where: { email: input.email }, select: { ...publicUser, passwordHash: true },
    })
    // Do equivalent work for unknown email addresses.
    const matches = record
      ? await verifyPassword(input.password, record.passwordHash)
      : await hashPassword(input.password).then(() => false)
    if (!record || !matches) throw new ApiError(401, 'BAD_LOGIN', 'Email or password is incorrect.')
    const { passwordHash: _, ...profile } = record
    user = profile
    await db.session.create({ data: { id, userId: user.id, expiresAt } })
  }
  // Session validity is checked on every request. Cleanup must not fail a committed sign-in.
  void db.session.deleteMany({ where: { expiresAt: { lte: new Date() } }, limit: 100 })
    .catch(() => log.warn('Expired session cleanup deferred'))
  return { user, expiresAt, token: await signSession(config, user.id, id, expiresAt) }
}
