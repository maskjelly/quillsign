import type { Template } from '@quillsign/core'

// The CSV header template for a bulk send (decision commercial:bulk-send-api):
//   '<Role> name', '<Role> email' (required, per role in routing order), optional '<Role> access code',
//   'field: <label>' for each labelled text/checkbox field (deduplicated the way the server matches headers),
//   and an optional 'title' column.

export interface CsvColumn {
  header: string
  required: boolean
  /** What goes in it, for the column list. */
  help: string
}

/** Same normalisation as the server's header matching: case-insensitive, spaces/_/-/./: alike. */
const headerKey = (h: string) =>
  h.normalize('NFC').toLowerCase().replace(/[\s_\-.:]+/g, ' ').trim()

export function csvColumns(template: Template, opts: { accessCodes: boolean }): CsvColumn[] {
  const cols: CsvColumn[] = []
  const roles = [...template.roles].sort((a, b) => a.routingOrder - b.routingOrder)
  for (const r of roles) {
    cols.push({ header: `${r.name} name`, required: true, help: `Full name of the ${r.role === 'cc' ? 'copy recipient' : 'signer'} for “${r.name}”` })
    cols.push({ header: `${r.name} email`, required: true, help: `Email address for “${r.name}”` })
    if (opts.accessCodes) cols.push({ header: `${r.name} access code`, required: false, help: `Code “${r.name}” must enter to open the document (4–32 characters)` })
  }
  const seen = new Set<string>()
  for (const f of template.fields) {
    const label = f.label?.trim()
    if (!label || (f.kind !== 'text' && f.kind !== 'checkbox')) continue
    const k = headerKey(label)
    if (seen.has(k)) continue
    seen.add(k)
    cols.push({
      header: `field: ${label}`,
      required: false,
      help: f.kind === 'checkbox' ? `Pre-checks “${label}”: yes or no` : `Pre-fills the “${label}” text field`,
    })
  }
  cols.push({ header: 'title', required: false, help: `Envelope title for that row (default: “${template.title}”)` })
  return cols
}

/** RFC 4180 quoting for one cell. */
const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

export function csvTemplateText(columns: CsvColumn[]): string {
  return `${columns.map((c) => cell(c.header)).join(',')}\r\n`
}

/** "Lease renewal" -> "lease-renewal-bulk-send.csv" */
export function csvTemplateFilename(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
  return `${slug || 'template'}-bulk-send.csv`
}

/** Save the header row as a UTF-8 CSV (with BOM so spreadsheet apps keep accents). */
export function downloadCsv(text: string, filename: string): void {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}
