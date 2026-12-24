import { Hono } from 'hono'
import type { AppEnv } from '../../platform/context'
import { coverage, liveRouteKeys, type LiveRoute } from './coverage'
import { buildOpenApiDocument, fragmentsFor, operationsOf } from './document'
import { DOCS_CSP, renderDocsHtml } from './html'
import type { ApiFragment } from './types'

/**
 * GET /api/openapi.json and GET /api/docs. `liveRoutes` is read lazily on the first request, after every module
 * and plugin is mounted, so the document lists exactly what this server serves (edition and mode aware).
 */
export function openapiRoutes(liveRoutes: () => readonly LiveRoute[], plugins: readonly { openapi?: ApiFragment }[] = []): Hono<AppEnv> {
  const r = new Hono<AppEnv>()
  let built: { json: string; html: string } | null = null

  const build = (deps: AppEnv['Variables']['deps']) => {
    if (built) return built
    const routes = liveRoutes()
    const fragments = fragmentsFor(plugins)
    const doc = buildOpenApiDocument({ version: deps.config.version, serverUrl: deps.config.appUrl, served: liveRouteKeys(routes), fragments })
    const missing = coverage(routes, operationsOf(fragments)).undocumented
    if (missing.length) deps.log.warn('routes missing from the OpenAPI document', { routes: missing })
    built = { json: JSON.stringify(doc), html: renderDocsHtml(doc) }
    return built
  }

  r.get('/openapi.json', (c) => {
    const { json } = build(c.get('deps'))
    c.header('Cache-Control', 'public, max-age=300')
    c.header('Access-Control-Allow-Origin', '*')
    return c.body(json, 200, { 'Content-Type': 'application/json; charset=utf-8' })
  })

  r.get('/docs', (c) => {
    const { html } = build(c.get('deps'))
    c.header('Cache-Control', 'public, max-age=300')
    c.header('Content-Security-Policy', DOCS_CSP)
    return c.html(html)
  })

  return r
}
