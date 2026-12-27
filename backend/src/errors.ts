import { Prisma } from '@prisma/client'
import { ZodError } from 'zod'

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

export function unauthorized() {
  return new ApiError(401, 'UNAUTHORIZED', 'Please sign in to continue.')
}

export function notFound() {
  return new ApiError(404, 'NOT_FOUND', 'The requested resource was not found.')
}

export function unavailable() {
  return new ApiError(503, 'UNAVAILABLE', 'Service temporarily unavailable. Please try again.')
}

export function safeError(error: unknown): ApiError {
  if (error instanceof ApiError) return error
  if (error instanceof ZodError) {
    return new ApiError(400, 'INVALID_INPUT', 'Check the submitted fields and try again.')
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2025') return notFound()
    if (error.code === 'P2002') return new ApiError(409, 'CONFLICT', 'A matching record already exists.')
    if (['P2024', 'P2028', 'P2034'].includes(error.code) || error.code.startsWith('P10')) return unavailable()
  }
  if (error instanceof Prisma.PrismaClientInitializationError) return unavailable()
  if (error instanceof Error && 'type' in error) {
    if (error.type === 'entity.too.large') return new ApiError(413, 'TOO_LARGE', 'Request body too large.')
    if (error.type === 'entity.parse.failed') return new ApiError(400, 'INVALID_JSON', 'Expected a JSON body.')
    if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') {
      return new ApiError(415, 'UNSUPPORTED_MEDIA', 'Unsupported request encoding.')
    }
  }
  if (error instanceof URIError) return new ApiError(400, 'INVALID_URL', 'Invalid URL.')
  return new ApiError(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.')
}
