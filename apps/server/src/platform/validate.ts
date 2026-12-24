import type { ValidationIssue } from '@quillsign/core'
import type { Context } from 'hono'
import type { z } from 'zod'
import { AppError, validationFailed } from './errors'

// Request validation with the core zod schemas (docs/ARCHITECTURE.md §14). Failures -> 422 validation_failed.

export function zodIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message }))
}

export function parseWith<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value)
  if (!result.success) throw validationFailed(zodIssues(result.error))
  return result.data
}

/** Parse and validate a JSON body. Non-JSON -> 415, malformed JSON -> 400. */
export async function parseJson<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  const type = c.req.header('content-type') ?? ''
  if (!type.toLowerCase().startsWith('application/json')) {
    throw new AppError('unsupported_media_type', 'Send the request body as application/json.')
  }
  let body: unknown
  try {
    body = await c.req.json()
  } catch {
    throw new AppError('bad_request', 'The request body is not valid JSON.')
  }
  return parseWith(schema, body)
}

/** Parse and validate the query string (single values; repeated keys take the last value). */
export function parseQuery<S extends z.ZodType>(c: Context, schema: S): z.output<S> {
  return parseWith(schema, c.req.query())
}
