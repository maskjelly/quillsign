import { PDFDocument, rgb, type PDFImage } from 'pdf-lib'
import type { CertificateAuthMethod, CertificateInput } from '../api/certificate'
import type { PageInfo } from '../api/common'
import { verifyChain } from '../audit'
import { actorName, describeAuditEvent } from '../audit-text'
import type { FontSet } from '../pdf/fonts'
import { applyProvenance } from '../pdf/provenance'
import { hashLines, isoUtc, localTime, plural, summarizeUserAgent } from './format'
import { Flow, Painter, leadingOf, textWidth, wrapAtSeparator, wrapText, type Row, type Style } from './layout'
import { Typography } from './typography'

// Certificate of completion (PRODUCT.md §3.4, DESIGN.md v2 §5.13, ARCHITECTURE §6.5). Black-and-white safe:
// no meaning carried by colour or tints; the short accent bar under the title is the only use of blue.

export interface CertificateOptions {
  fonts: FontSet
  /** Page size: the original's first page size when it is A4 or Letter (see certificatePageSizeFor). Default letter. */
  pageSize?: 'letter' | 'a4'
  /** Brand logo (PNG or JPEG bytes). Pass only when the workspace is entitled to `branding`. */
  logo?: Uint8Array
  /** Hide Quillsign branding: footer credit and header mark (only with the `white_label` entitlement). */
  whiteLabel?: boolean
  /** Sender's IANA time zone: the summary repeats the completed time in it. */
  timeZone?: string
}

export interface CertificateResult {
  /** The certificate as a document (e.g. for copyPages); already serialized into `bytes`. */
  pages: PDFDocument
  bytes: Uint8Array
}

const SIZES = { letter: [612, 792] as [number, number], a4: [595.28, 841.89] as [number, number] }

/** 'a4' when the page is A4 (either orientation, ±2pt), otherwise 'letter'. */
export function certificatePageSizeFor(first: Pick<PageInfo, 'width' | 'height'> | null | undefined): 'letter' | 'a4' {
  if (!first) return 'letter'
  const [a, b] = [Math.min(first.width, first.height), Math.max(first.width, first.height)]
  return Math.abs(a - 595.28) <= 2 && Math.abs(b - 841.89) <= 2 ? 'a4' : 'letter'
}

const hex = (h: number) => rgb(((h >> 16) & 0xff) / 255, ((h >> 8) & 0xff) / 255, (h & 0xff) / 255)

/** design-tokens-v2: --qs-text, --qs-text-muted, --qs-border, --qs-border-strong, --qs-accent. */
const C = {
  text: hex(0x0d1526),
  muted: hex(0x4f5a6d),
  rule: hex(0xdfe3e9),
  ruleStrong: hex(0xc6ccd6),
  accent: hex(0x2456e6),
  white: rgb(1, 1, 1),
}

const S = {
  title: { role: 'display', size: 22, color: C.text, leading: 26, tracking: -0.44 },
  wordmark: { role: 'uiMedium', size: 14, color: C.text, leading: 18, tracking: -0.28 },
  overline: { role: 'uiMedium', size: 7.5, color: C.muted, leading: 11, tracking: 0.45, upper: true },
  label: { role: 'uiMedium', size: 8.5, color: C.muted, leading: 13 },
  body: { role: 'ui', size: 9.5, color: C.text, leading: 13 },
  bodyMedium: { role: 'uiMedium', size: 9.5, color: C.text, leading: 13 },
  muted: { role: 'ui', size: 8.5, color: C.muted, leading: 12 },
  mono: { role: 'mono', size: 8, color: C.text, leading: 11 },
  cell: { role: 'ui', size: 8.5, color: C.text, leading: 11.5 },
  cellMono: { role: 'mono', size: 7.5, color: C.text, leading: 11.5 },
  code: { role: 'mono', size: 7, color: C.muted, leading: 9.5 },
  small: { role: 'ui', size: 8, color: C.muted, leading: 11 },
} satisfies Record<string, Style>

/** Quillsign mark (apps/web/public/favicon.svg), 32-unit grid; navy variant for print (DESIGN.md §2). */
const MARK_WAVE = 'M7 21c3-1 4-9 7-9s0 9 3 9 3-5 5-5 1 4 3 4'

type Line = { text: string; style: Style }
interface Pair { label: string; lines: Line[] }

/** Build the certificate of completion as a standalone PDF document. */
export async function buildCertificate(input: CertificateInput, opts: CertificateOptions): Promise<CertificateResult> {
  const doc = await PDFDocument.create()
  const typo = await Typography.create(doc, opts.fonts)
  const size = SIZES[opts.pageSize ?? 'letter']
  const flow = new Flow(doc, typo, { size, margin: 48, continuationHeader: 26, footer: 30 })
  const logo = opts.logo ? await embedLogo(doc, opts.logo) : null
  const marks = new Map<number, PDFImage>()
  for (const [i, r] of input.recipients.entries()) {
    if (!r.signaturePng) continue
    try {
      marks.set(i, await doc.embedPng(r.signaturePng))
    } catch {
      // an unreadable mark is reported as "No signature image" rather than failing completion
    }
  }
  const chain = await verifyChain(input.envelope.id, input.events)
  const ctx: Ctx = { flow, typo, input, opts, marks }

  header(ctx, logo)
  summary(ctx)
  documents(ctx)
  recipients(ctx)
  // The verification block is laid out first so the event log can keep its last rows with it:
  // no page ever holds only the closing block.
  const closing = verification(ctx, chain)
  eventLog(ctx, closing.height)
  closing.place()
  decorate(ctx)

  doc.setTitle(`Certificate of completion: ${input.envelope.title}`)
  doc.setSubject(`Envelope ${input.envelope.id}`)
  const completed = new Date(input.envelope.completedAt)
  const validCompleted = !Number.isNaN(completed.getTime())
  if (validCompleted) doc.setCreationDate(completed)
  applyProvenance(doc, {
    kind: 'certificate',
    envelopeId: input.envelope.id,
    documentHash: input.documents.length === 1 ? input.documents[0]!.sha256 : null,
    createdAt: validCompleted ? completed : undefined,
    keywords: ['certificate of completion'],
    whiteLabel: opts.whiteLabel,
    brandName: input.branding?.name,
  })
  const bytes = await doc.save()
  return { pages: doc, bytes }
}

interface Ctx {
  flow: Flow
  typo: Typography
  input: CertificateInput
  opts: CertificateOptions
  marks: Map<number, PDFImage>
}

async function embedLogo(doc: PDFDocument, bytes: Uint8Array): Promise<PDFImage | null> {
  try {
    return bytes[0] === 0xff && bytes[1] === 0xd8 ? await doc.embedJpg(bytes) : await doc.embedPng(bytes)
  } catch {
    return null
  }
}

// ---- rows ----

function linesHeight(lines: Line[]) {
  return lines.reduce((h, l) => h + leadingOf(l.style), 0)
}

function drawLines(p: Painter, x: number, top: number, lines: Line[]) {
  let y = top
  for (const l of lines) {
    p.text(x, y, l.text, l.style)
    y += leadingOf(l.style)
  }
}

function wrapped(ctx: Ctx, text: string, style: Style, width: number): Line[] {
  return wrapText(ctx.typo, style, text, width).map((t) => ({ text: t, style }))
}

function hash(h: string): Line[] {
  return hashLines(h).map((t) => ({ text: t, style: S.mono }))
}

/** Label/value pairs stacked in a column; returns height and a draw fn. */
function pairs(ctx: Ctx, items: Pair[], labelWidth: number, gap = 3) {
  const laid = items.map((it) => {
    const labelLines = wrapped(ctx, it.label, S.label, labelWidth - 6)
    const h = Math.max(linesHeight(labelLines), linesHeight(it.lines))
    return { labelLines, lines: it.lines, h }
  })
  const height = laid.reduce((n, l) => n + l.h + gap, 0) - (laid.length ? gap : 0)
  return {
    height,
    draw(p: Painter, x: number, top: number) {
      let y = top
      for (const l of laid) {
        drawLines(p, x, y, l.labelLines)
        drawLines(p, x + labelWidth, y, l.lines)
        y += l.h + gap
      }
    },
  }
}

const SECTION_GAP = 16
const sectionTitleHeight = leadingOf(S.overline) + 8

function sectionTitle(ctx: Ctx, title: string, keep = 60) {
  const { flow } = ctx
  flow.space(SECTION_GAP)
  flow.keepWithNext(sectionTitleHeight + keep)
  flow.add({ height: sectionTitleHeight, draw: (p, top) => p.text(flow.left, top, title, S.overline) })
}

function header(ctx: Ctx, logo: PDFImage | null) {
  const { flow, input, opts } = ctx
  // White label (#198, as #166 did for the footer): never the Quillsign mark; the workspace logo, else its name, else nothing.
  const brandName = opts.whiteLabel ? input.branding?.name?.trim() || '' : ''
  flow.add({
    height: 28,
    draw: (p, top) => {
      if (logo) {
        const k = Math.min(160 / logo.width, 28 / logo.height)
        p.image(logo, flow.left, top, logo.width * k, logo.height * k)
      } else if (opts.whiteLabel) {
        if (brandName) p.text(flow.left, top + 4, brandName, S.wordmark)
      } else {
        p.rect(flow.left, top + 3, 20, 20, { color: C.text, radius: 4.4 })
        p.svg(MARK_WAVE, flow.left, top + 3, 20 / 32, { borderColor: C.white, borderWidth: 1.5 })
        p.text(flow.left + 27, top + 4, 'Quillsign', S.wordmark)
      }
      p.text(flow.right, top + 2, 'Envelope ID', S.overline, 'right')
      p.text(flow.right, top + 15, input.envelope.id, S.mono, 'right')
    },
  })
  flow.space(20)
  flow.add({ height: leadingOf(S.title), draw: (p, top) => p.text(flow.left, top, 'Certificate of completion', S.title) })
  flow.space(10)
  flow.add({ height: 2, draw: (p, top) => p.rule(flow.left, flow.left + 64, top + 1, 2, C.accent) })
  flow.space(8)
}

function summary(ctx: Ctx) {
  const { flow, input, opts } = ctx
  sectionTitle(ctx, 'Summary')
  const colGap = 24
  const colW = (flow.contentWidth - colGap) / 2
  const labelW = 70
  const valueW = colW - labelW
  const pages = input.documents.reduce((n, d) => n + d.pageCount, 0)
  const left: Pair[] = [
    { label: 'Title', lines: wrapped(ctx, input.envelope.title, S.body, valueW) },
    { label: 'Sender', lines: [...wrapped(ctx, input.sender.name, S.body, valueW), ...wrapped(ctx, input.sender.email, S.muted, valueW)] },
    { label: 'Pages', lines: wrapped(ctx, `${pages} (${plural(input.documents.length, 'document')})`, S.body, valueW) },
  ]
  const local = opts.timeZone ? localTime(input.envelope.completedAt, opts.timeZone) : null
  const right: Pair[] = [
    { label: 'Status', lines: [{ text: 'Completed', style: S.bodyMedium }] },
    { label: 'Created', lines: [{ text: isoUtc(input.envelope.createdAt), style: S.body }] },
    { label: 'Sent', lines: [{ text: isoUtc(input.envelope.sentAt), style: S.body }] },
    {
      label: 'Completed',
      lines: [{ text: isoUtc(input.envelope.completedAt), style: S.body }, ...(local ? wrapped(ctx, `(${local})`, S.muted, valueW) : [])],
    },
  ]
  const a = pairs(ctx, left, labelW)
  const b = pairs(ctx, right, labelW)
  flow.add({
    height: Math.max(a.height, b.height),
    draw: (p, top) => {
      a.draw(p, flow.left, top)
      b.draw(p, flow.left + colW + colGap, top)
    },
  })
}

function documents(ctx: Ctx) {
  const { flow, input } = ctx
  sectionTitle(ctx, 'Documents')
  const labelW = 110
  for (const [i, d] of input.documents.entries()) {
    const title = wrapped(ctx, `${d.filename} · ${plural(d.pageCount, 'page')}`, S.bodyMedium, flow.contentWidth)
    const kv = pairs(ctx, [{ label: 'Original SHA-256', lines: hash(d.sha256) }], labelW)
    const titleH = linesHeight(title)
    flow.add({
      height: titleH + 3 + kv.height + (i < input.documents.length - 1 ? 8 : 0),
      draw: (p, top) => {
        drawLines(p, flow.left, top, title)
        kv.draw(p, flow.left + 12, top + titleH + 3)
      },
    })
  }
  flow.space(8)
  if (input.completedSha256) {
    const kv = pairs(ctx, [{ label: 'Completed PDF SHA-256', lines: hash(input.completedSha256) }], labelW)
    const note = wrapped(ctx, 'The completed PDF is every document above with all fields stamped, merged in order, with this certificate appended.', S.small, flow.contentWidth)
    flow.add({
      height: kv.height + 4 + linesHeight(note),
      draw: (p, top) => {
        kv.draw(p, flow.left, top)
        drawLines(p, flow.left, top + kv.height + 4, note)
      },
    })
  } else {
    const note = wrapped(
      ctx,
      'The SHA-256 of the completed PDF (this file) is recorded in the audit trail when the envelope completes and is printed on the standalone certificate.',
      S.small,
      flow.contentWidth,
    )
    flow.add({ height: linesHeight(note), draw: (p, top) => drawLines(p, flow.left, top, note) })
  }
}

const AUTH_LABEL: Record<CertificateAuthMethod, string> = {
  email_link: 'Email link',
  account_session: 'Quillsign account',
  access_code: 'Access code',
  sms_code: 'SMS code',
}

function recipients(ctx: Ctx) {
  const { flow, input } = ctx
  sectionTitle(ctx, 'Recipients', 90)
  const ordered = input.recipients
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (a.r.role === b.r.role ? a.r.routingOrder - b.r.routingOrder || a.i - b.i : a.r.role === 'signer' ? -1 : 1))
  const boxW = 160
  const boxH = 48
  const gap = 16
  for (const [n, { r, i }] of ordered.entries()) {
    const isSigner = r.role === 'signer'
    const headText = `${n + 1} · ${r.name} <${r.email}> · ${isSigner ? 'Signer' : 'Receives a copy'} · Routing order ${r.routingOrder}`
    const head = wrapped(ctx, headText, S.bodyMedium, flow.contentWidth)
    const leftW = isSigner ? flow.contentWidth - boxW - gap : flow.contentWidth
    const labelW = 86
    const valueW = leftW - labelW - 12
    const items: Pair[] = []
    if (isSigner) {
      const auth = r.authentication.length ? r.authentication.map((a) => AUTH_LABEL[a] ?? a) : ['Email link']
      items.push({ label: 'Authentication', lines: wrapped(ctx, auth.join(', '), S.body, valueW) })
      items.push({
        label: 'Consent',
        lines: r.consent
          ? [
              ...wrapped(ctx, `${isoUtc(r.consent.at)} · disclosure ${r.consent.disclosureVersion}`, S.body, valueW),
              ...hashLines(r.consent.disclosureSha256).map((t) => ({ text: t, style: S.code })),
            ]
          : [{ text: 'Not recorded', style: S.body }],
      })
      items.push({ label: 'Viewed', lines: [{ text: isoUtc(r.viewedAt), style: S.body }] })
      if (r.declinedAt) items.push({ label: 'Declined', lines: [{ text: isoUtc(r.declinedAt), style: S.body }] })
      else items.push({ label: 'Signed', lines: [{ text: isoUtc(r.signedAt), style: S.body }] })
      items.push({
        label: 'IP / device',
        lines: wrapped(ctx, `${r.ip ?? 'Unknown IP'} · ${summarizeUserAgent(r.userAgent)}`, S.body, valueW),
      })
      if (r.userAgent) items.push({ label: 'User agent', lines: wrapped(ctx, r.userAgent, S.code, valueW) })
    } else {
      items.push({ label: 'Delivery', lines: [{ text: 'Received completed copy', style: S.body }] })
    }
    const kv = pairs(ctx, items, labelW)
    const headH = linesHeight(head)
    const bodyH = Math.max(kv.height, isSigner ? boxH + 14 : 0)
    const mark = ctx.marks.get(i)
    flow.add({
      height: (n > 0 ? 10 : 0) + headH + 5 + bodyH + 4,
      draw: (p, top0, atPageTop) => {
        let top = top0
        if (n > 0) {
          if (!atPageTop) p.rule(flow.left, flow.right, top + 1, 0.5, C.rule)
          top += 10
        }
        drawLines(p, flow.left, top, head)
        top += headH + 5
        kv.draw(p, flow.left + 12, top)
        if (!isSigner) return
        const bx = flow.right - boxW
        p.rect(bx, top, boxW, boxH, { borderColor: C.ruleStrong, borderWidth: 0.5, radius: 3 })
        if (r.declinedAt) p.text(bx + boxW / 2 - textWidth(ctx.typo, S.bodyMedium, 'Declined') / 2, top + boxH / 2 - 6.5, 'Declined', S.bodyMedium)
        else if (mark) p.image(mark, bx + 4, top + 4, boxW - 8, boxH - 8)
        else p.text(bx + 8, top + boxH / 2 - 6, 'No signature image', S.muted)
        p.text(bx, top + boxH + 2, r.declinedAt ? 'Declined to sign' : 'Adopted signature', S.small)
      },
    })
  }
}

/** Event rows kept on the same page as the closing (verification) block. */
const TAIL_ROWS = 2

/** `tail`: height of the content that follows the table (kept together with its last rows). */
function eventLog(ctx: Ctx, tail: number) {
  const { flow, input, opts } = ctx
  const cols = { time: 98, actor: 118, ip: 78 }
  const eventW = flow.contentWidth - cols.time - cols.actor - cols.ip
  const x = {
    time: flow.left,
    event: flow.left + cols.time,
    actor: flow.left + cols.time + eventW,
    ip: flow.left + cols.time + eventW + cols.actor,
  }
  const pad = 4
  const headerRow: Row = {
    height: leadingOf(S.overline) + 4,
    draw: (p, top) => {
      p.text(x.time, top, 'Time (UTC)', S.overline)
      p.text(x.event, top, 'Event', S.overline)
      p.text(x.actor, top, 'Actor', S.overline)
      p.text(x.ip, top, 'IP address', S.overline)
      p.rule(flow.left, flow.right, top + leadingOf(S.overline) + 3.5, 1, C.ruleStrong)
    },
  }
  const events = [...input.events].sort((a, b) => a.seq - b.seq)
  const auditText = { whiteLabel: opts.whiteLabel, brandName: input.branding?.name }
  const rows: Row[] = events.map((e) => {
    const time = [{ text: isoUtc(e.createdAt), style: S.cellMono }]
    const event = [...wrapped(ctx, describeAuditEvent(e, auditText), S.cell, eventW - 8), { text: `#${e.seq} ${e.type}`, style: S.code }]
    const actor = wrapped(ctx, actorName(e.actor.label, auditText), S.cell, cols.actor - 8)
    // IPv6 breaks only after a ':' so a group is never split across lines.
    const ip = wrapAtSeparator(ctx.typo, S.cellMono, e.ip ?? '—', cols.ip).map((t) => ({ text: t, style: S.cellMono }))
    const h = Math.max(...[time, event, actor, ip].map(linesHeight)) + pad * 2
    return {
      height: h,
      draw: (p, top) => {
        drawLines(p, x.time, top + pad, time)
        drawLines(p, x.event, top + pad, event)
        drawLines(p, x.actor, top + pad, actor)
        drawLines(p, x.ip, top + pad, ip)
        p.rule(flow.left, flow.right, top + h - 0.25, 0.5, C.rule)
      },
    }
  })
  if (rows.length === 0) rows.push({ height: 16, draw: (p, top) => p.text(flow.left, top + 2, 'No events recorded.', S.muted) })
  // The last TAIL_ROWS rows travel with the closing block; when that group is the whole table,
  // the section title and header row travel with it too.
  const tailStart = Math.max(0, rows.length - TAIL_ROWS)
  const tailGroup = rows.slice(tailStart).reduce((n, r) => n + r.height, 0) + tail
  sectionTitle(ctx, 'Event log', headerRow.height + (tailStart === 0 ? tailGroup : rows[0]!.height))
  flow.add(headerRow)
  flow.beginRepeat(headerRow)
  for (const [i, row] of rows.entries()) {
    if (i === tailStart && i > 0) flow.keepWithNext(tailGroup)
    flow.add(row)
  }
  flow.endRepeat()
}

/** Lays out the verification block; `height` includes its section gap and title, `place` adds it to the flow. */
function verification(ctx: Ctx, chain: { valid: boolean; brokenAtSeq: number | null; headHash: string }) {
  const { flow, input } = ctx
  const labelW = 110
  const valueW = flow.contentWidth - labelW
  const integrity = chain.valid && chain.headHash === input.auditHeadHash
    ? `Verified: ${plural(input.events.length, 'event')}, each hash-chained to the previous one.`
    : chain.valid
      ? 'Warning: the audit head hash does not match the events listed.'
      : `Warning: the audit chain does not verify (first mismatch at event #${chain.brokenAtSeq}).`
  const kv = pairs(
    ctx,
    [
      { label: 'Audit chain head', lines: hash(input.auditHeadHash) },
      { label: 'Integrity', lines: wrapped(ctx, integrity, S.body, valueW) },
    ],
    labelW,
  )
  const note = wrapped(
    ctx,
    `To check a copy: open ${input.verifyUrl} and drop the PDF. The file is hashed in your browser; only the hash is compared with our records.`,
    S.body,
    flow.contentWidth,
  )
  const body: Row = {
    height: kv.height + 8 + linesHeight(note),
    draw: (p, top) => {
      kv.draw(p, flow.left, top)
      drawLines(p, flow.left, top + kv.height + 8, note)
    },
  }
  return {
    height: SECTION_GAP + sectionTitleHeight + body.height,
    place() {
      sectionTitle(ctx, 'Verification', body.height)
      flow.add(body)
    },
  }
}

function decorate(ctx: Ctx) {
  const { flow, input, opts } = ctx
  const [, pageH] = flow.opts.size
  const m = flow.opts.margin
  flow.decorate((p, i, count) => {
    const pageLabel = `Page ${i + 1} of ${count}`
    if (i > 0) {
      p.text(flow.left, m - 2, `Certificate of completion · Envelope ${input.envelope.id} · ${pageLabel}`, S.small)
      p.rule(flow.left, flow.right, m + 14, 1, C.ruleStrong)
    }
    const footTop = pageH - m - 14
    p.rule(flow.left, flow.right, footTop, 0.5, C.rule)
    p.text(flow.left, footTop + 4, opts.whiteLabel ? pageLabel : `Generated by Quillsign · ${pageLabel}`, S.small)
  })
}
