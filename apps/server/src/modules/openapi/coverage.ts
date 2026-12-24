import { routeKey } from './document'
import type { OperationSpec } from './types'

// Compares the routes a Hono app actually mounts with the documented operations. Used by /api/openapi.json
// (to list only served operations), by openapi.test.ts (contract) and by `pnpm --filter @quillsign/server openapi`.

export interface LiveRoute { method: string; path: string }

/** Concrete /api handlers as `METHOD /path` keys. Middleware (app.use) shows up as method ALL and is skipped. */
export function liveRouteKeys(routes: readonly LiveRoute[]): Set<string> {
  const keys = new Set<string>()
  for (const r of routes) {
    if (r.method === 'ALL' || !r.path.startsWith('/api/') || r.path.includes('*')) continue
    const path = r.path.length > 1 ? r.path.replace(/\/+$/, '') : r.path
    keys.add(routeKey(r.method, path))
  }
  return keys
}

export interface Coverage {
  /** Served but not documented anywhere. */
  undocumented: string[]
  /** Documented but not served by this app. */
  unserved: OperationSpec[]
}

export function coverage(routes: readonly LiveRoute[], operations: readonly OperationSpec[]): Coverage {
  const live = liveRouteKeys(routes)
  const documented = new Set(operations.map((op) => routeKey(op.method, op.path)))
  return {
    undocumented: [...live].filter((k) => !documented.has(k)).sort(),
    unserved: operations.filter((op) => !live.has(routeKey(op.method, op.path))),
  }
}

/** A paste-ready OperationSpec skeleton for an undocumented route. */
export function stubFor(key: string): string {
  const [method, path] = key.split(' ') as [string, string]
  return `  {
    method: '${method.toLowerCase()}', path: '${path}', tag: 'TODO', auth: 'user',
    summary: 'TODO',
    // body: { json: '<RequestSchemaName>' },
    responses: { 200: { json: '<ResponseSchemaName>', description: 'TODO' } },
  },`
}
