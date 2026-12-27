import { z } from 'zod'

// Reject NULs and lone UTF-16 surrogates before passing strings to PostgreSQL.
const validText = /^[^\u0000\ud800-\udfff]*$/u
const field = (max: number) => z.string().trim().min(1).max(max).regex(validText)
const singleLine = (max: number) => field(max).regex(/^[^\p{Cc}]*$/u)
const password = z.string().min(12).max(128).regex(validText)
const email = z.string().trim().toLowerCase().max(254).pipe(z.email())
const name = singleLine(64)
const model = singleLine(256)

export const loginSchema = z.strictObject({ email, password })
export const registerSchema = loginSchema.extend({ name })
export const settingsSchema = z.strictObject({
  name: name.optional(),
  theme: z.enum(['light', 'dark']).optional(),
  defaultModel: model.nullable().optional(),
}).refine(value => Object.keys(value).length > 0)

export const idSchema = z.uuid()
export const emptySchema = z.strictObject({})
export const renameSchema = z.strictObject({ title: singleLine(120) })
export const historySchema = z.strictObject({
  q: z.string().trim().max(120).regex(validText).default(''),
  cursor: idSchema.optional(),
})
export const detailSchema = z.strictObject({ before: idSchema.optional() })
export const promptSchema = z.union([
  z.strictObject({ model, content: field(8000), editId: idSchema.optional() }),
  z.strictObject({ model, regenerateId: idSchema }),
])
export type Prompt = z.infer<typeof promptSchema>
