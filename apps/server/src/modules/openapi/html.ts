import { createHash } from 'node:crypto'

// Server-rendered API reference for /api/docs: one self-contained HTML page generated from the OpenAPI
// document. No scripts, no external assets, so it works under a `default-src 'none'` CSP.

type Json = Record<string, unknown>
type Schema = Json & {
  $ref?: string; type?: string | string[]; properties?: Record<string, Schema>; required?: string[]
  items?: Schema; anyOf?: Schema[]; oneOf?: Schema[]; enum?: unknown[]; const?: unknown; description?: string
  additionalProperties?: Schema | boolean; propertyNames?: Schema
}

const REF = '#/components/schemas/'
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const

const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)

/** Tiny, safe markdown subset: paragraphs, **bold**, `code`. Input is escaped first. */
function md(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((para) => {
      const html = esc(para.replace(/\n/g, ' '))
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      return `<p>${html}</p>`
    })
    .join('')
}

const anchor = (s: string) => s.replace(/[^A-Za-z0-9_-]+/g, '-')
const refName = (ref: string) => ref.slice(REF.length)
const refLink = (ref: string) => `<a href="#schema-${anchor(refName(ref))}">${esc(refName(ref))}</a>`

function typeLabel(s: Schema | undefined): string {
  if (!s) return 'any'
  if (s.$ref) return refLink(s.$ref)
  const alts = s.anyOf ?? s.oneOf
  if (alts) return alts.map(typeLabel).join(' | ')
  if (s.const !== undefined) return `<code>${esc(JSON.stringify(s.const))}</code>`
  if (s.enum) return s.enum.map((v) => `<code>${esc(JSON.stringify(v))}</code>`).join(' | ')
  if (s.type === 'array') return `${typeLabel(s.items)}[]`
  if (s.type === 'object' && !s.properties && s.additionalProperties && typeof s.additionalProperties === 'object') {
    const keys = s.propertyNames?.enum ? 'key' : 'string'
    return `map&lt;${keys}, ${typeLabel(s.additionalProperties)}&gt;`
  }
  if (Array.isArray(s.type)) return s.type.map(esc).join(' | ')
  return esc(s.type ?? 'any')
}

function constraints(s: Schema): string {
  const parts: string[] = []
  const pair = (lo: string, hi: string, unit: string) => {
    const a = s[lo] as number | undefined
    const b = s[hi] as number | undefined
    if (a !== undefined && b !== undefined) parts.push(`${a}–${b}${unit}`)
    else if (a !== undefined) parts.push(`≥ ${a}${unit}`)
    else if (b !== undefined) parts.push(`≤ ${b}${unit}`)
  }
  pair('minLength', 'maxLength', ' chars')
  pair('minimum', 'maximum', '')
  pair('minItems', 'maxItems', ' items')
  if (typeof s.format === 'string') parts.push(s.format)
  if (typeof s.pattern === 'string') parts.push(`pattern <code>${esc(s.pattern)}</code>`)
  if (s.default !== undefined) parts.push(`default <code>${esc(JSON.stringify(s.default))}</code>`)
  return parts.length ? `<span class="c">${parts.join(' · ')}</span>` : ''
}

function nestedObject(s: Schema | undefined): Schema | null {
  if (!s) return null
  if (s.type === 'object' && s.properties) return s
  if (s.type === 'array' && s.items?.type === 'object' && s.items.properties) return s.items
  const alt = (s.anyOf ?? []).find((a) => a.type === 'object' && a.properties)
  return alt ?? null
}

function propsTable(s: Schema, depth = 0): string {
  const props = Object.entries(s.properties ?? {})
  if (!props.length) return '<p class="muted">Empty object.</p>'
  const rows = props.map(([name, p]) => {
    const req = s.required?.includes(name) ? '<span class="req">required</span>' : ''
    const nested = depth < 3 ? nestedObject(p) : null
    const desc = [p.description ? esc(p.description) : '', constraints(p)].filter(Boolean).join(' ')
    const label = nested && !p.anyOf ? (p.type === 'array' ? 'object[]' : 'object') : typeLabel(p)
    return `<tr><td><code>${esc(name)}</code>${req}</td><td>${label}</td><td>${desc}${nested ? propsTable(nested, depth + 1) : ''}</td></tr>`
  })
  return `<table><thead><tr><th>Field</th><th>Type</th><th>Notes</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
}

function schemaBlock(s: Schema | undefined): string {
  if (!s) return ''
  if (s.$ref) return `<p>${refLink(s.$ref)}</p>`
  if (s.type === 'object' && s.properties) return propsTable(s)
  const alts = s.anyOf ?? s.oneOf
  if (alts) return alts.map((a, i) => `<p class="muted">Variant ${i + 1}</p>${schemaBlock(a)}`).join('')
  return `<p>${typeLabel(s)} ${s.description ? esc(s.description) : ''}</p>`
}

function contentBlock(content: Record<string, { schema?: Schema }> | undefined): string {
  if (!content) return ''
  return Object.entries(content)
    .map(([type, c]) => `<div class="ctype"><code>${esc(type)}</code></div>${schemaBlock(c.schema)}`)
    .join('')
}

const AUTH_LABEL: Record<string, string> = {
  public: 'Public', user: 'API key or session', session: 'Browser session only', token: 'Signer token',
  admin: 'Instance admin', provider: 'Provider signature',
}

function operationHtml(path: string, method: string, op: Json): string {
  const id = `op-${anchor(String(op.operationId))}`
  const params = (op.parameters as (Json & { schema: Schema })[] | undefined) ?? []
  const paramRows = params
    .map((p) => `<tr><td><code>${esc(p.name)}</code>${p.required ? '<span class="req">required</span>' : ''}</td><td>${esc(p.in)}</td><td>${typeLabel(p.schema)} ${p.description ? esc(p.description) : ''} ${constraints(p.schema)}</td></tr>`)
    .join('')
  const body = op.requestBody as { content?: Record<string, { schema?: Schema }>; description?: string } | undefined
  const responses = Object.entries((op.responses as Record<string, Json & { content?: Record<string, { schema?: Schema }> }>) ?? {})
    .map(([status, r]) => {
      const cls = status.startsWith('2') ? 'ok' : 'err'
      const content = status.startsWith('2') ? contentBlock(r.content) : ''
      return `<div class="resp"><span class="status ${cls}">${esc(status)}</span> ${md(String(r.description ?? '')).replace(/^<p>|<\/p>$/g, '')}${content}</div>`
    })
    .join('')
  const badges = [
    `<span class="badge">${esc(AUTH_LABEL[String(op['x-quillsign-auth'])] ?? op['x-quillsign-auth'])}</span>`,
    op['x-quillsign-feature'] ? `<span class="badge plan">needs <code>${esc(op['x-quillsign-feature'])}</code></span>` : '',
    op['x-quillsign-edition'] === 'ee' ? '<span class="badge ee">commercial</span>' : '',
  ].join('')
  return `<section class="op" id="${id}">
<h3><span class="m m-${esc(method)}">${esc(method.toUpperCase())}</span><code class="path">${esc(path)}</code></h3>
<p class="summary">${esc(op.summary)} ${badges}</p>
${op.description ? md(String(op.description)) : ''}
${paramRows ? `<h4>Parameters</h4><table><thead><tr><th>Name</th><th>In</th><th>Notes</th></tr></thead><tbody>${paramRows}</tbody></table>` : ''}
${body ? `<h4>Request body</h4>${body.description ? `<p>${esc(body.description)}</p>` : ''}${contentBlock(body.content)}` : ''}
<h4>Responses</h4>${responses}
</section>`
}

const CSS = `
:root{--ink:#16181d;--muted:#5d6270;--line:#e3e5ea;--bg:#fbfaf7;--card:#fff;--accent:#1c2f8f;--ok:#17663a;--err:#9b2c1f}
*{box-sizing:border-box}body{margin:0;font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:var(--bg)}
a{color:var(--accent)}code{font:13px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;background:#f1f2f5;padding:1px 4px;border-radius:4px}
.layout{display:grid;grid-template-columns:280px minmax(0,1fr);min-height:100vh}
nav{position:sticky;top:0;height:100vh;overflow:auto;padding:24px 16px;border-right:1px solid var(--line);background:var(--card)}
nav h2{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:18px 0 6px}
nav a{display:flex;gap:6px;align-items:baseline;text-decoration:none;color:var(--ink);font-size:13px;padding:3px 4px;border-radius:4px}
nav a:hover{background:#f1f2f5}nav .m{font-size:10px;min-width:44px}
main{padding:32px 48px;max-width:1040px}
header h1{margin:0 0 4px;font-size:28px}header .v{color:var(--muted)}
.tag{margin-top:48px}.tag>h2{font-size:22px;border-bottom:1px solid var(--line);padding-bottom:6px}
.op{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:18px 20px;margin:18px 0}
.op h3{margin:0;display:flex;gap:10px;align-items:center;font-size:16px;flex-wrap:wrap}.op h3 code.path{background:none;padding:0;font-size:15px}
.op h4{margin:16px 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.summary{font-weight:600;margin:6px 0}
.m{font:700 11px/1 ui-monospace,monospace;padding:4px 6px;border-radius:4px;color:#fff;text-align:center}
.m-get{background:#1f6f8b}.m-post{background:#17663a}.m-put{background:#7a5a00}.m-patch{background:#6b3fa0}.m-delete{background:#9b2c1f}
.badge{display:inline-block;font-size:11px;font-weight:500;border:1px solid var(--line);border-radius:999px;padding:1px 8px;margin-left:6px;color:var(--muted)}
.badge.plan{border-color:#d9c48a;color:#6d5300}.badge.ee{border-color:#b9b2e6;color:#4b3fa0}
table{width:100%;border-collapse:collapse;font-size:13px;margin:6px 0}th,td{text-align:left;vertical-align:top;border-top:1px solid var(--line);padding:6px 8px}
th{font-weight:600;color:var(--muted);border-top:0}td table{margin:6px 0 0}
.req{font-size:10px;color:var(--err);margin-left:6px;text-transform:uppercase}.c{color:var(--muted);font-size:12px}.muted{color:var(--muted)}
.resp{margin:6px 0}.resp p{display:inline}.status{font:700 12px ui-monospace,monospace;padding:2px 6px;border-radius:4px}
.status.ok{background:#e3f3e8;color:var(--ok)}.status.err{background:#f9e6e3;color:var(--err)}.ctype{margin:6px 0 2px;font-size:12px;color:var(--muted)}
.schema{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 18px;margin:14px 0}.schema h3{margin:0 0 6px;font-size:15px}
@media (max-width:860px){.layout{grid-template-columns:1fr}nav{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line)}main{padding:20px}}
`

export const DOCS_CSS_HASH = `sha256-${createHash('sha256').update(CSS).digest('base64')}`

/** Content-Security-Policy for the docs page: nothing but the one inline stylesheet. */
export const DOCS_CSP = [
  "default-src 'none'",
  `style-src '${DOCS_CSS_HASH}'`,
  "img-src 'self' data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

export function renderDocsHtml(doc: Json): string {
  const info = doc.info as { title: string; version: string; description?: string }
  const paths = doc.paths as Record<string, Record<string, Json>>
  const tags = (doc.tags as { name: string; description?: string }[]) ?? []
  const schemas = ((doc.components as Json)?.schemas ?? {}) as Record<string, Schema>

  const byTag = new Map<string, { path: string; method: string; op: Json }[]>()
  for (const [path, ops] of Object.entries(paths)) {
    for (const method of METHODS) {
      const op = ops[method]
      if (!op) continue
      const tag = (op.tags as string[] | undefined)?.[0] ?? 'Other'
      byTag.set(tag, [...(byTag.get(tag) ?? []), { path, method, op }])
    }
  }
  const order = [...tags.map((t) => t.name), ...[...byTag.keys()].filter((k) => !tags.some((t) => t.name === k))]

  const nav = order
    .filter((t) => byTag.has(t))
    .map((t) => `<h2>${esc(t)}</h2>${byTag.get(t)!.map(({ method, op }) => `<a href="#op-${anchor(String(op.operationId))}"><span class="m m-${esc(method)}">${esc(method.toUpperCase())}</span>${esc(op.summary)}</a>`).join('')}`)
    .join('')

  const sections = order
    .filter((t) => byTag.has(t))
    .map((t) => {
      const desc = tags.find((x) => x.name === t)?.description
      return `<section class="tag" id="tag-${anchor(t)}"><h2>${esc(t)}</h2>${desc ? md(desc) : ''}${byTag.get(t)!.map((o) => operationHtml(o.path, o.method, o.op)).join('')}</section>`
    })
    .join('')

  const schemaHtml = Object.entries(schemas)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, s]) => `<div class="schema" id="schema-${anchor(name)}"><h3>${esc(name)}</h3>${s.description ? `<p>${esc(s.description)}</p>` : ''}${schemaBlock(s)}</div>`)
    .join('')

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(info.title)} reference</title><meta name="robots" content="noindex"><style>${CSS}</style></head>
<body><div class="layout"><nav aria-label="Endpoints"><strong>${esc(info.title)}</strong><h2>Overview</h2><a href="#intro">Introduction</a><a href="#schemas">Schemas</a><a href="/api/openapi.json">openapi.json</a>${nav}</nav>
<main><header id="intro"><h1>${esc(info.title)}</h1><div class="v">Version ${esc(info.version)} · OpenAPI ${esc(doc.openapi)} · <a href="/api/openapi.json">Download openapi.json</a></div></header>
${info.description ? md(info.description) : ''}
${sections}
<section class="tag" id="schemas"><h2>Schemas</h2>${schemaHtml}</section>
</main></div></body></html>`
}
