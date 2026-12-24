import { createRequire } from 'node:module'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { expect } from '@playwright/test'
import type { AuthSession, DocumentInfo, Envelope, FieldInput, RecipientInput, SignerView } from '@quillsign/core'

// Black-box API QA helpers (task #104). Everything goes over real HTTP to a running server; the only
// out-of-band reads are the dev outbox (documented test contract, decision arch:adapters) and, for
// expiry only, one UPDATE on envelopes.expires_at (no clock control over HTTP).

const here = path.dirname(fileURLToPath(import.meta.url))
export const REPO = path.resolve(here, '..', '..')
export const BASE = (process.env.QA_API_URL ?? 'http://127.0.0.1:8877').replace(/\/$/, '')
export const DATA_DIR = path.resolve(REPO, process.env.QA_DATA_DIR ?? '.data/qa-api')
export const PASSWORD = 'correct horse battery staple'

// pdf-lib / pdfjs-dist are dependencies of @quillsign/core, resolved from there (e2e has no direct dep).
const coreRequire = createRequire(path.join(REPO, 'packages', 'core', 'package.json'))
// Loosely typed on purpose: e2e has no direct pdf-lib/pdfjs dependency, so their type declarations don't resolve here.
/* eslint-disable @typescript-eslint/no-explicit-any */
type PdfDoc = any
export const pdfLib = coreRequire('pdf-lib') as any
export async function pdfjs() {
  const p = coreRequire.resolve('pdfjs-dist/legacy/build/pdf.mjs')
  return (await import(p)) as any
}

export const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
export const uniq = (p: string) => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@qa.example.com`

// ---------------------------------------------------------------- HTTP

export class Jar {
  private c = new Map<string, string>()
  store(res: Response) {
    for (const sc of res.headers.getSetCookie()) {
      const [pair] = sc.split(';')
      const i = pair!.indexOf('=')
      const k = pair!.slice(0, i).trim()
      const v = pair!.slice(i + 1).trim()
      if (!v || /max-age=0/i.test(sc) || /expires=Thu, 01 Jan 1970/i.test(sc)) this.c.delete(k)
      else this.c.set(k, v)
    }
    return res
  }
  header() {
    return [...this.c].map(([k, v]) => `${k}=${v}`).join('; ')
  }
  has(k: string) {
    return this.c.has(k)
  }
}

export interface Req {
  method?: string
  json?: unknown
  body?: BodyInit
  headers?: Record<string, string>
  jar?: Jar
  origin?: boolean // default true
}

export async function http(p: string, o: Req = {}): Promise<Response> {
  const headers: Record<string, string> = { ...(o.headers ?? {}) }
  if (o.origin !== false) headers.origin = BASE
  if (o.json !== undefined) headers['content-type'] = 'application/json'
  if (o.jar) {
    const c = o.jar.header()
    if (c) headers.cookie = c
  }
  const res = await fetch(BASE + p, {
    method: o.method ?? (o.json !== undefined || o.body ? 'POST' : 'GET'),
    headers,
    body: o.json !== undefined ? JSON.stringify(o.json) : o.body,
    redirect: 'manual',
  })
  o.jar?.store(res)
  return res
}

/** Assert status and parse JSON (or null for empty bodies). */
export async function expectJson<T = any>(res: Response, status: number): Promise<T> {
  const text = await res.text()
  expect(res.status, `${res.url} -> ${text.slice(0, 400)}`).toBe(status)
  return (text ? JSON.parse(text) : null) as T
}

export async function expectError(res: Response, status: number, code: string) {
  const body = await expectJson<{ error: { code: string; message: string; details?: unknown } }>(res, status)
  expect(body.error?.code, JSON.stringify(body)).toBe(code)
  expect(typeof body.error.message).toBe('string')
  return body.error
}

export async function pdfBytes(res: Response): Promise<Uint8Array> {
  const buf = new Uint8Array(await res.arrayBuffer())
  expect(res.status, `${res.url} -> ${new TextDecoder().decode(buf.slice(0, 300))}`).toBe(200)
  expect(res.headers.get('content-type') ?? '').toContain('application/pdf')
  expect(new TextDecoder().decode(buf.slice(0, 5))).toBe('%PDF-')
  return buf
}

// ---------------------------------------------------------------- outbox

export interface Mail {
  id: string
  to: string
  subject: string
  sentAt: string
  meta: { kind: string; envelopeId?: string; recipientId?: string; userId?: string; links: Record<string, string> }
  attachments: { filename: string; contentType: string; size: number }[]
}

export async function outbox(filter: { kind?: string; to?: string; envelopeId?: string } = {}): Promise<Mail[]> {
  const dir = path.join(DATA_DIR, 'outbox')
  let files: string[] = []
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort()
  } catch {
    return []
  }
  const all = await Promise.all(files.map(async (f) => JSON.parse(await readFile(path.join(dir, f), 'utf8')) as Mail))
  return all.filter(
    (m) =>
      (!filter.kind || m.meta.kind === filter.kind) &&
      (!filter.to || m.to.toLowerCase() === filter.to.toLowerCase()) &&
      (!filter.envelopeId || m.meta.envelopeId === filter.envelopeId),
  )
}

/** Poll the outbox (mail is sometimes sent after the response). */
export async function waitMail(filter: { kind: string; to?: string; envelopeId?: string }, timeoutMs = 10_000): Promise<Mail> {
  const until = Date.now() + timeoutMs
  for (;;) {
    const m = (await outbox(filter)).at(-1)
    if (m) return m
    if (Date.now() > until) throw new Error(`no ${filter.kind} mail for ${JSON.stringify(filter)}`)
    await sleep(150)
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function tokenOf(link: string): string {
  const t = link.split('/sign/')[1]
  expect(t, link).toBeTruthy()
  return t!
}

export async function signToken(to: string, envelopeId: string, kind = 'sign_request'): Promise<string> {
  const m = await waitMail({ kind, to, envelopeId })
  return tokenOf(m.meta.links.sign ?? m.meta.links.download!)
}

// ---------------------------------------------------------------- users

export interface User {
  jar: Jar
  session: AuthSession
  email: string
  csrf: string
  req(p: string, o?: Req): Promise<Response>
}

function asUser(jar: Jar, session: AuthSession): User {
  const u: User = {
    jar,
    session,
    email: session.user.email,
    csrf: session.csrfToken,
    req: (p, o = {}) => http(p, { ...o, jar, headers: { 'x-csrf-token': u.csrf, ...(o.headers ?? {}) } }),
  }
  return u
}

export async function signup(name: string, email = uniq(name.toLowerCase().replace(/\W+/g, '')), opts: { verify?: boolean } = {}) {
  const jar = new Jar()
  const session = await expectJson<AuthSession>(await http('/api/auth/signup', { json: { name, email, password: PASSWORD }, jar }), 201)
  const u = asUser(jar, session)
  if (opts.verify !== false) {
    const m = await waitMail({ kind: 'verify_email', to: email })
    const token = new URL(m.meta.links.verify!).searchParams.get('token')
    await expectJson(await http('/api/auth/verify-email', { json: { token } }), 200)
  }
  return u
}

export async function login(email: string, password = PASSWORD) {
  const jar = new Jar()
  const session = await expectJson<AuthSession>(await http('/api/auth/login', { json: { email, password }, jar }), 200)
  return asUser(jar, session)
}

// ---------------------------------------------------------------- envelopes

export async function fixture(name = 'simple'): Promise<Uint8Array> {
  return new Uint8Array(await readFile(path.join(REPO, 'packages', 'core', 'test-fixtures', `${name}.pdf`)))
}

export async function upload(u: User, envelopeId: string, bytes: Uint8Array, filename = 'contract.pdf'): Promise<Response> {
  const form = new FormData()
  form.set('file', new File([new Uint8Array(bytes)], filename, { type: 'application/pdf' }))
  return u.req(`/api/envelopes/${envelopeId}/documents`, { method: 'POST', body: form })
}

export interface Draft {
  envelope: Envelope
  doc: DocumentInfo
  originalBytes: Uint8Array
}

/**
 * Draft with one document, the given recipients, and per signer: signature + name + date_signed
 * + text + checkbox. Signers are stacked down page 0.
 */
export async function draft(u: User, recipients: RecipientInput[], o: { title?: string; fixture?: string; expiryDays?: number } = {}): Promise<Draft> {
  const env = await expectJson<Envelope>(
    await u.req('/api/envelopes', { json: { title: o.title ?? 'QA agreement', message: 'Please review and sign.', ...(o.expiryDays ? { expiryDays: o.expiryDays } : {}) } }),
    201,
  )
  expect(env.status).toBe('draft')
  // Unique bytes per envelope (trailing comment after %%EOF) so /api/verify hits are unambiguous.
  const base = await fixture(o.fixture)
  const originalBytes = new Uint8Array([...base, ...new TextEncoder().encode(`\n%qa-${Math.random().toString(36).slice(2)}\n`)])
  const doc = await expectJson<DocumentInfo>(await upload(u, env.id, originalBytes), 201)
  expect(doc.sha256).toBe(sha256(originalBytes))
  await expectJson<Envelope>(await u.req(`/api/envelopes/${env.id}/recipients`, { method: 'PUT', json: { recipients } }), 200)
  // Re-read instead of trusting the PUT body: PUT responses can be stale (see read-your-writes test, bug filed).
  const withR = await getEnv(u, env.id)
  expect(withR.recipients).toHaveLength(recipients.length)
  const fields: FieldInput[] = []
  let y = 60
  for (const r of withR.recipients.filter((x) => x.role === 'signer')) {
    fields.push({ recipientId: r.id, documentId: doc.id, kind: 'signature', page: 0, x: 72, y, w: 180, h: 48 })
    fields.push({ recipientId: r.id, documentId: doc.id, kind: 'name', page: 0, x: 280, y, w: 160, h: 20 })
    fields.push({ recipientId: r.id, documentId: doc.id, kind: 'date_signed', page: 0, x: 280, y: y + 24, w: 160, h: 20 })
    fields.push({ recipientId: r.id, documentId: doc.id, kind: 'text', page: 0, x: 72, y: y + 56, w: 200, h: 20, required: false, label: 'Notes' })
    fields.push({ recipientId: r.id, documentId: doc.id, kind: 'checkbox', page: 0, x: 300, y: y + 56, w: 14, h: 14, required: false })
    y += 120
  }
  await expectJson<Envelope>(await u.req(`/api/envelopes/${env.id}/fields`, { method: 'PUT', json: { fields } }), 200)
  const envelope = await getEnv(u, env.id)
  expect(envelope.fields).toHaveLength(fields.length)
  return { envelope, doc, originalBytes }
}

export async function sendEnv(u: User, id: string): Promise<Envelope> {
  return expectJson<Envelope>(await u.req(`/api/envelopes/${id}/send`, { json: {} }), 200)
}

export async function getEnv(u: User, id: string): Promise<Envelope> {
  return expectJson<Envelope>(await u.req(`/api/envelopes/${id}`), 200)
}

/** Wait until the envelope reaches `status` (completion runs PDF work and may be async). */
export async function waitStatus(u: User, id: string, status: string, timeoutMs = 20_000): Promise<Envelope> {
  const until = Date.now() + timeoutMs
  for (;;) {
    const e = await getEnv(u, id)
    if (e.status === status) return e
    if (Date.now() > until) throw new Error(`envelope ${id} stuck in ${e.status}, wanted ${status}`)
    await sleep(250)
  }
}

// ---------------------------------------------------------------- signer

export const sign = {
  view: (token: string, jar?: Jar) => http(`/api/sign/${token}`, { jar }),
  consent: (token: string, version: string, jar?: Jar) => http(`/api/sign/${token}/consent`, { json: { agreed: true, disclosureVersion: version }, jar }),
  code: (token: string, code: string, jar?: Jar) => http(`/api/sign/${token}/access-code`, { json: { code }, jar }),
  submit: (token: string, body: unknown, jar?: Jar) => http(`/api/sign/${token}/submit`, { json: body, jar }),
  decline: (token: string, reason: string, jar?: Jar) => http(`/api/sign/${token}/decline`, { json: { reason }, jar }),
}

/** Values for every own field of a SignerView + adopted signature. */
export function submission(view: SignerView, note = 'QA note') {
  const mine = view.fields.filter((f) => f.mine)
  const values = mine
    .filter((f) => f.kind === 'name' || f.kind === 'text' || f.kind === 'checkbox')
    .map((f) => ({ fieldId: f.id, value: f.kind === 'checkbox' ? 'true' : f.kind === 'name' ? (f.prefill ?? view.recipient.name) : note }))
  const body: Record<string, unknown> = { values, timeZone: 'UTC' }
  if (mine.some((f) => f.kind === 'signature')) body.signature = { method: 'draw', imagePng: SIGNATURE_PNG }
  if (mine.some((f) => f.kind === 'initials')) body.initials = { method: 'draw', imagePng: SIGNATURE_PNG }
  return body
}

/** Full happy path for one signer token: view, consent, submit. Returns the submit response body. */
export async function signFully(token: string, jar?: Jar) {
  const view = await expectJson<SignerView>(await sign.view(token, jar), 200)
  expect(['consent_required', 'ready']).toContain(view.state)
  const v2 = view.state === 'consent_required' ? await expectJson<SignerView>(await sign.consent(token, view.disclosure.version, jar), 200) : view
  expect(v2.state).toBe('ready')
  return expectJson(await sign.submit(token, submission(v2), jar), 200)
}

// ---------------------------------------------------------------- PNG (real, 240x80 ink stroke)

function crc32(buf: Uint8Array) {
  let c: number
  let crc = 0xffffffff
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]!) & 0xff
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crc = (crc >>> 8) ^ c
  }
  return (crc ^ 0xffffffff) >>> 0
}
function chunk(type: string, data: Uint8Array) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  Buffer.from(data).copy(out, 8)
  out.writeUInt32BE(crc32(new Uint8Array(out.subarray(4, 8 + data.length))), 8 + data.length)
  return out
}
function makePng(w: number, h: number): string {
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    for (let x = 0; x < w; x++) {
      const o = y * (w * 4 + 1) + 1 + x * 4
      const onStroke = Math.abs(y - (h / 2 + Math.sin(x / 12) * (h / 4))) < 3
      raw[o] = 20; raw[o + 1] = 30; raw[o + 2] = 90; raw[o + 3] = onStroke ? 255 : 0
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array())])
  return `data:image/png;base64,${png.toString('base64')}`
}
export const SIGNATURE_PNG = makePng(240, 80)

// ---------------------------------------------------------------- PDF inspection

/** Image XObjects drawn on a page (pdf-lib, resources level). */
export function imageXObjectCount(doc: PdfDoc, pageIndex: number): number {
  const { PDFName, PDFDict, PDFRef } = pdfLib
  const page = doc.getPage(pageIndex)
  const res = page.node.Resources()
  const xo = res?.lookup(PDFName.of('XObject'))
  if (!(xo instanceof PDFDict)) return 0
  let n = 0
  for (const [, v] of xo.entries()) {
    const obj = v instanceof PDFRef ? doc.context.lookup(v) : v
    const sub = (obj as any)?.dict?.get?.(PDFName.of('Subtype'))
    if (sub?.toString() === '/Image') n++
    else if (sub?.toString() === '/Form') n++ // stamped images may be wrapped in form xobjects
  }
  return n
}

export async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  const lib = await pdfjs()
  // Destroy via the loading task: current pdfjs-dist's PDFDocumentProxy has no destroy() (task #122).
  const task = lib.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, isEvalSupported: false, verbosity: 0 })
  try {
    const doc = await task.promise
    const out: string[] = []
    for (let i = 1; i <= doc.numPages; i++) {
      const tc = await (await doc.getPage(i)).getTextContent()
      out.push(tc.items.map((it: any) => ('str' in it ? it.str : '')).join(' '))
    }
    return out
  } finally {
    await task.destroy()
  }
}

/** Raw page content-stream bytes as latin1 (to spot vector paths / text operators). */
export function pageOperators(doc: PdfDoc, pageIndex: number): string {
  const { PDFArray, PDFRawStream, PDFRef, decodePDFRawStream } = pdfLib
  const contents = doc.getPage(pageIndex).node.Contents()
  const streams = contents instanceof PDFArray ? contents.asArray() : [contents]
  let s = ''
  for (const ref of streams) {
    const st = ref instanceof PDFRef ? doc.context.lookup(ref) : ref
    if (st instanceof PDFRawStream) s += Buffer.from(decodePDFRawStream(st).decode()).toString('latin1') + '\n'
  }
  return s
}
