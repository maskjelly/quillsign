import type { BulkSendColumnMap, BulkSendRowError, BulkSendRowPreview, FieldKind, RecipientRole } from '@quillsign/core'
import { createEnvelopeFromTemplateRequestSchema, LIMITS } from '@quillsign/core/api/schemas'
import { parseCsv } from './csv'
import type { ParsedRowData } from './schema'

// Turns an uploaded CSV into validated rows for one template (pure: no I/O). Header rules are documented
// with the API types in packages/core/src/api/bulk-send.ts.

/** Product rule (PRODUCT.md §5.3): Team plans send up to 500 envelopes per batch. */
export const BULK_SEND_MAX_ROWS = 500
export const BULK_SEND_MAX_ERRORS = 200
export const BULK_SEND_MAX_CSV_BYTES = 2 * 1024 * 1024
const PREVIEW_ROWS = 5

/** What bulk send needs to know about a template. */
export interface BulkTemplate {
  id: string
  title: string
  subject: string | null
  message: string | null
  roles: { id: string; name: string; role: RecipientRole }[]
  fields: { id: string; roleId: string; kind: FieldKind; label: string | null }[]
}

export interface CsvAnalysis {
  rowCount: number
  rows: { row: number; data: ParsedRowData }[] // valid rows only (plaintext codes: hash before storing)
  columns: BulkSendColumnMap | null
  errors: BulkSendRowError[] // every problem (callers cap what they return)
  warnings: string[]
  preview: BulkSendRowPreview[]
}

/** Field kinds a CSV may prefill. Name/email/date are filled from the recipient; marks are drawn by the signer. */
const PREFILLABLE: ReadonlySet<FieldKind> = new Set(['text', 'checkbox'])
const TRUE_WORDS = new Set(['true', 'yes', 'y', '1', 'x', 'checked', 'on'])
const FALSE_WORDS = new Set(['false', 'no', 'n', '0', 'unchecked', 'off'])

/** Case-, space- and punctuation-insensitive header key: "Client_E-mail" stays distinct, "client  email" == "Client.Email". */
export function headerKey(h: string): string {
  return h
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s_.:\-]+/g, ' ')
    .trim()
}

type ColumnTarget =
  | { kind: 'role'; roleId: string; part: 'name' | 'email' | 'accessCode' }
  | { kind: 'field'; label: string; fieldIds: string[] }
  | { kind: 'title' }

interface Mapping {
  targets: (ColumnTarget | null)[] // per column index
  columns: BulkSendColumnMap
  errors: string[] // file-level
  warnings: string[]
}

function mapHeaders(template: BulkTemplate, headers: string[]): Mapping {
  const errors: string[] = []
  const warnings: string[] = []
  const wanted = new Map<string, ColumnTarget>()
  const single = template.roles.length === 1
  for (const r of template.roles) {
    const k = headerKey(r.name)
    for (const [suffix, part] of [
      ['name', 'name'],
      ['email', 'email'],
      ['access code', 'accessCode'],
    ] as const) {
      wanted.set(`${k} ${suffix}`, { kind: 'role', roleId: r.id, part })
      if (single) wanted.set(suffix, { kind: 'role', roleId: r.id, part })
    }
  }
  const prefillable = new Map<string, { label: string; fieldIds: string[] }>()
  for (const f of template.fields) {
    if (!PREFILLABLE.has(f.kind) || !f.label?.trim()) continue
    const k = headerKey(f.label)
    const entry = prefillable.get(k) ?? { label: f.label.trim(), fieldIds: [] }
    entry.fieldIds.push(f.id)
    prefillable.set(k, entry)
  }

  const seen = new Map<string, string>()
  const targets: (ColumnTarget | null)[] = []
  const ignored: string[] = []
  for (const raw of headers) {
    const h = raw.trim()
    const k = headerKey(h)
    if (!k) {
      targets.push(null)
      continue
    }
    const dup = seen.get(k)
    if (dup !== undefined) errors.push(`The columns "${dup}" and "${h}" are the same. Keep only one.`)
    seen.set(k, h)
    if (k === 'title' || k === 'envelope title') {
      targets.push({ kind: 'title' })
      continue
    }
    const fieldMatch = /^field (.+)$/.exec(k)
    if (fieldMatch) {
      const entry = prefillable.get(fieldMatch[1]!)
      if (!entry) {
        errors.push(`The column "${h}" does not match a text or checkbox field of this template. Check the field label.`)
        targets.push(null)
      } else {
        targets.push({ kind: 'field', label: entry.label, fieldIds: entry.fieldIds })
      }
      continue
    }
    const target = wanted.get(k)
    if (target) targets.push(target)
    else {
      targets.push(null)
      ignored.push(h)
    }
  }
  if (ignored.length) warnings.push(`These columns are ignored: ${ignored.map((h) => `"${h}"`).join(', ')}.`)

  const colOf = (roleId: string, part: 'name' | 'email' | 'accessCode') => {
    const i = targets.findIndex((t) => t?.kind === 'role' && t.roleId === roleId && t.part === part)
    return i < 0 ? null : headers[i]!.trim()
  }
  const roles = template.roles.map((r) => {
    const name = colOf(r.id, 'name')
    const email = colOf(r.id, 'email')
    if (!name) errors.push(`Add a "${r.name} name" column.`)
    if (!email) errors.push(`Add a "${r.name} email" column.`)
    return { roleId: r.id, roleName: r.name, name: name ?? '', email: email ?? '', accessCode: colOf(r.id, 'accessCode') }
  })
  const fields: BulkSendColumnMap['fields'] = []
  targets.forEach((t, i) => {
    if (t?.kind === 'field') fields.push({ label: t.label, column: headers[i]!.trim(), fieldCount: t.fieldIds.length })
  })
  const titleIdx = targets.findIndex((t) => t?.kind === 'title')
  return {
    targets,
    columns: { roles, fields, title: titleIdx < 0 ? null : headers[titleIdx]!.trim(), ignored },
    errors,
    warnings,
  }
}

function parseCheckbox(v: string): 'true' | 'false' | null {
  const k = v.trim().toLowerCase()
  if (TRUE_WORDS.has(k)) return 'true'
  if (FALSE_WORDS.has(k)) return 'false'
  return null
}

/** Analyze CSV text against a template. */
export function analyzeCsv(template: BulkTemplate, text: string): CsvAnalysis {
  const errors: BulkSendRowError[] = []
  const fileError = (message: string) => errors.push({ row: null, column: null, message })
  const empty = (): CsvAnalysis => ({ rowCount: 0, rows: [], columns: null, errors, warnings: [], preview: [] })

  if (template.roles.length === 0) {
    fileError('This template has no roles yet. Add at least one signer role before sending it in bulk.')
    return empty()
  }
  if (text.includes('\u0000')) {
    fileError('This file is not a CSV text file.')
    return empty()
  }
  const parsed = parseCsv(text, { maxRecords: BULK_SEND_MAX_ROWS + 1, maxCellLength: LIMITS.messageMax })
  const header = parsed.records[0]
  if (!header || header.cells.every((c) => !c.trim())) {
    fileError('The file is empty. The first row must hold the column headers.')
    return empty()
  }
  for (const e of parsed.errors) {
    if (e.record === 0) fileError(`Header row (line ${e.line}): ${e.message}`)
    else if (e.record > BULK_SEND_MAX_ROWS) fileError(`Too many rows: a batch can send at most ${BULK_SEND_MAX_ROWS} envelopes. Split the file.`)
    else errors.push({ row: e.record, column: null, message: `Line ${e.line}: ${e.message}` })
  }
  if (header.broken) return { ...empty(), errors }

  const map = mapHeaders(template, header.cells)
  for (const m of map.errors) fileError(m)
  const headers = header.cells.map((h) => h.trim())
  const width = headers.length

  const rows: CsvAnalysis['rows'] = []
  let rowCount = 0
  for (let ri = 1; ri < parsed.records.length; ri++) {
    const rec = parsed.records[ri]!
    if (rec.cells.every((c) => !c.trim())) continue // blank spreadsheet row
    rowCount += 1
    if (rec.broken) continue // already reported
    const rowErrors: BulkSendRowError[] = []
    let cells = rec.cells
    if (cells.length > width && cells.slice(width).every((c) => !c.trim())) cells = cells.slice(0, width)
    if (cells.length !== width) {
      errors.push({ row: ri, column: null, message: `This row has ${cells.length} values but the header has ${width} columns.` })
      continue
    }
    if (map.errors.length) continue // header problems: rows cannot be read reliably

    const byRole = new Map(template.roles.map((r) => [r.id, { name: '', email: '', accessCode: '' }]))
    const prefill: Record<string, string> = {}
    let title: string | undefined
    cells.forEach((value, ci) => {
      const t = map.targets[ci]
      if (!t) return
      if (t.kind === 'role') byRole.get(t.roleId)![t.part] = value
      else if (t.kind === 'title') title = value.trim() || undefined
      else {
        const v = value.trim()
        if (!v) return
        for (const fid of t.fieldIds) {
          const kind = template.fields.find((f) => f.id === fid)!.kind
          if (kind === 'checkbox') {
            const b = parseCheckbox(v)
            if (b === null) {
              rowErrors.push({ row: ri, column: headers[ci]!, message: 'Use yes or no (also true/false, 1/0, x) for a checkbox.' })
              return
            }
            prefill[fid] = b
          } else if (v.length > LIMITS.textValueMax) {
            rowErrors.push({ row: ri, column: headers[ci]!, message: `At most ${LIMITS.textValueMax} characters.` })
            return
          } else {
            prefill[fid] = v
          }
        }
      }
    })

    const recipients = template.roles.map((r) => {
      const v = byRole.get(r.id)!
      return { roleId: r.id, name: v.name, email: v.email, accessCode: v.accessCode.trim() ? v.accessCode : null }
    })
    const check = createEnvelopeFromTemplateRequestSchema.safeParse({ recipients, ...(title !== undefined ? { title } : {}) })
    if (!check.success) {
      for (const issue of check.error.issues) {
        const [head, idx, part] = issue.path
        let column: string | null = null
        if (head === 'title') column = map.columns.title
        else if (head === 'recipients' && typeof idx === 'number') {
          const cols = map.columns.roles[idx]
          if (cols) column = part === 'name' ? cols.name : part === 'email' ? cols.email : part === 'accessCode' ? cols.accessCode : null
        }
        rowErrors.push({ row: ri, column, message: issue.message })
      }
    }
    if (rowErrors.length || !check.success) {
      errors.push(...rowErrors)
      continue
    }
    const parsedRow = check.data
    rows.push({
      row: ri,
      data: {
        title: parsedRow.title ?? template.title,
        recipients: parsedRow.recipients.map((a, i) => ({
          roleId: a.roleId,
          roleName: template.roles[i]!.name,
          name: a.name,
          email: a.email,
          accessCode: a.accessCode ?? null,
        })),
        prefill,
      },
    })
  }
  if (rowCount === 0 && errors.length === 0) fileError('The file has a header row but no recipients below it.')

  // File-level problems first, then by row (stable: columns keep their order).
  errors.sort((x, y) => (x.row ?? 0) - (y.row ?? 0))
  return {
    rowCount,
    rows,
    columns: map.columns,
    errors,
    warnings: map.warnings,
    preview: rows.slice(0, PREVIEW_ROWS).map((r) => ({
      row: r.row,
      title: r.data.title,
      recipients: r.data.recipients.map((x) => ({ roleName: x.roleName, name: x.name, email: x.email })),
    })),
  }
}
