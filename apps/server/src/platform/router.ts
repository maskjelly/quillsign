import { Hono } from 'hono'
import type { AppEnv } from './context'

/** Create a module router. Every module exports `<module>Routes(): Hono<AppEnv>` built with this. */
export function createRouter() {
  return new Hono<AppEnv>()
}
