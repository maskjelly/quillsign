import type { LogLevel } from './config'

// Structured JSON-line logger. Never log tokens, passwords, access codes, document bytes or signature images.

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void
  info(msg: string, fields?: Record<string, unknown>): void
  warn(msg: string, fields?: Record<string, unknown>): void
  error(msg: string, fields?: Record<string, unknown>): void
  child(fields: Record<string, unknown>): Logger
}

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

function serializeError(err: unknown) {
  if (err instanceof Error) return { name: err.name, message: err.message, stack: err.stack }
  return err
}

export function createLogger(level: LogLevel = 'info', base: Record<string, unknown> = {}, write: (line: string) => void = (line) => void process.stdout.write(line + "\n")): Logger {
  const min = ORDER[level]
  const emit = (lvl: LogLevel, msg: string, fields?: Record<string, unknown>) => {
    if (ORDER[lvl] < min) return
    const record: Record<string, unknown> = { time: new Date().toISOString(), level: lvl, msg, ...base, ...fields }
    if ('err' in record) record.err = serializeError(record.err)
    write(JSON.stringify(record))
  }
  return {
    debug: (m, f) => emit('debug', m, f),
    info: (m, f) => emit('info', m, f),
    warn: (m, f) => emit('warn', m, f),
    error: (m, f) => emit('error', m, f),
    child: (fields) => createLogger(level, { ...base, ...fields }, write),
  }
}

/** A logger that drops everything (tests). */
export const silentLogger: Logger = createLogger('error', {}, () => {})

/** Replace secrets in a request path before logging (signer tokens, phone-relay pair ids, reset tokens in query). */
export function redactPath(p: string): string {
  return p
    .replace(/\/sign\/[^/?#]+/g, '/sign/:token')
    .replace(/\/(sign-relay|draw)\/[^/?#]+/g, '/$1/:pair')
    .replace(/([?&](token|code)=)[^&#]*/gi, '$1:redacted')
}
