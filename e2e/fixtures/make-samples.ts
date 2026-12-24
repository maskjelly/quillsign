// Regenerates the e2e sample documents: `node e2e/fixtures/make-samples.ts` (Node type stripping).
// Hand-written PDF 1.4 with the standard Helvetica fonts, so it needs no dependencies. The signature
// lines on the last page of sample-agreement.pdf match defaultSignatureBox() in helpers/envelopes.ts.
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const W = 612
const H = 792
const MARGIN = 72
const FOOTER = 'Sample document for Quillsign tests. Not a real agreement.'

// Helvetica advance widths (1/1000 em) for the characters used here.
const WIDTHS: Record<string, number> = { ' ': 278, ',': 278, '.': 278, ';': 278, ':': 278, '(': 333, ')': 333, '-': 333, "'": 191, '"': 355, '/': 278, '$': 556, '%': 889, '&': 667 }
for (const [chars, w] of [['abdeghnopqu0123456789', 556], ['cksvxyz', 500], ['fjt', 278], ['ilj', 222], ['m', 833], ['r', 333], ['w', 722], ['ABEKPSVXY', 667], ['CDHNRUw', 722], ['FTZ', 611], ['GOQ', 778], ['IJ', 278], ['L', 556], ['M', 833], ['W', 944]] as const) {
  for (const c of chars) WIDTHS[c] ??= w
}
const textWidth = (s: string, size: number) => [...s].reduce((n, c) => n + (WIDTHS[c] ?? 556), 0) * (size / 1000)

function wrap(text: string, size: number, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word
    if (textWidth(next, size) > width && line) {
      lines.push(line)
      line = word
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`)

class Page {
  ops: string[] = []
  y = H - MARGIN
  text(s: string, x: number, y: number, size = 10.5, bold = false) {
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${esc(s)}) Tj ET`)
  }
  line(x1: number, y1: number, x2: number, y2: number, width = 0.6) {
    this.ops.push(`${width} w ${x1} ${y1} m ${x2} ${y2} l S`)
  }
  heading(s: string, size = 12) {
    this.y -= size + 8
    this.text(s, MARGIN, this.y, size, true)
    this.y -= 4
  }
  para(s: string, size = 10.5) {
    for (const l of wrap(s, size, W - 2 * MARGIN)) {
      this.y -= size + 4.5
      this.text(l, MARGIN, this.y, size)
    }
    this.y -= 6
  }
  footer(n: number, of: number) {
    this.ops.push('0.45 g')
    this.text(FOOTER, MARGIN, 40, 8)
    this.text(`Page ${n} of ${of}`, W - MARGIN - textWidth(`Page ${n} of ${of}`, 8), 40, 8)
    this.ops.push('0 g')
  }
}

function pdf(pages: Page[]): Buffer {
  const objs: string[] = []
  const add = (body: string) => objs.push(body) // object number = index + 1
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add('') // pages, filled below
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
  const kids: number[] = []
  for (const p of pages) {
    const content = p.ops.join('\n')
    add(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`)
    const contentRef = objs.length
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentRef} 0 R >>`)
    kids.push(objs.length)
  }
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'
  const offsets: number[] = []
  objs.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'))
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(out, 'latin1')
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info << /Title (Consulting Services Agreement) /Producer (Quillsign e2e fixtures) >> >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(out, 'latin1')
}

/** Two signature blocks whose lines sit at the bottom edge of defaultSignatureBox(0|1). */
function signatureBlocks(p: Page, parties: [string, string][]) {
  parties.forEach(([role, party], i) => {
    const x = MARGIN + i * 270
    const lineY = 140 // display y (H - 190) + 50 field height -> PDF y 140
    p.line(x, lineY, x + 200, lineY)
    p.text(`${role} signature`, x, lineY - 14, 9, true)
    p.text(party, x, lineY - 27, 9)
    p.text('Date: ____________________', x, lineY - 44, 9)
  })
}

const CLAUSES: [string, string][] = [
  ['1. Services', 'The Consultant will provide data strategy and reporting services described in Schedule A (the "Services"). The Consultant will perform the Services with reasonable skill and care and in line with generally accepted industry standards.'],
  ['2. Fees and payment', 'The Client will pay the Consultant a fixed fee of $18,500 for the Services, invoiced in two equal instalments: on signature and on delivery of the final report. Invoices are payable within 30 days of receipt. Late amounts bear interest at 1% per month.'],
  ['3. Term', 'This Agreement starts on the date of the last signature below and continues until the Services are complete, unless ended earlier under section 8. Either party may end it with 30 days written notice.'],
  ['4. Confidentiality', 'Each party will keep the other party\'s confidential information secret and use it only to perform this Agreement. This obligation survives for three years after the Agreement ends and does not apply to information that is public or independently developed.'],
  ['5. Intellectual property', 'On full payment, the Client owns the reports and other deliverables created for it under this Agreement. The Consultant keeps ownership of its pre-existing tools, templates and know-how and grants the Client a perpetual licence to use them as part of the deliverables.'],
  ['6. Independent contractor', 'The Consultant is an independent contractor. Nothing in this Agreement creates an employment, partnership or agency relationship, and the Consultant is responsible for its own taxes and insurance.'],
  ['7. Limitation of liability', 'Except for breaches of confidentiality, neither party is liable for indirect or consequential losses, and each party\'s total liability under this Agreement is limited to the fees paid in the twelve months before the claim.'],
  ['8. Termination', 'Either party may end this Agreement immediately by written notice if the other party materially breaches it and does not cure the breach within 15 days of notice. The Client will pay for Services performed up to the date of termination.'],
  ['9. Governing law', 'This Agreement is governed by the laws of the State of Oregon. The parties will first try in good faith to resolve any dispute by negotiation before starting proceedings.'],
]

function agreement(): Buffer {
  const p1 = new Page()
  p1.text('Consulting Services Agreement', MARGIN, p1.y - 10, 22, true)
  p1.y -= 34
  p1.ops.push('0.45 g')
  p1.text('Agreement no. CSA-2026-0142', MARGIN, p1.y, 9)
  p1.ops.push('0 g')
  p1.y -= 10
  p1.para('This Consulting Services Agreement (the "Agreement") is made between Larkspur Analytics LLC, 410 Alder Street, Portland, OR 97204 (the "Client"), and Juniper Row Studio, 88 Cedar Lane, Eugene, OR 97401 (the "Consultant").')
  const p2 = new Page()
  let page = p1
  for (const [title, body] of CLAUSES) {
    if (page === p1 && p1.y < 190) page = p2
    page.heading(title, 11)
    page.para(body)
  }
  p2.heading('Signatures', 11)
  p2.para('By signing below, each party agrees to the terms of this Agreement. This Agreement may be signed electronically and in counterparts.')
  signatureBlocks(p2, [['Client', 'Larkspur Analytics LLC'], ['Consultant', 'Juniper Row Studio']])
  p1.footer(1, 2)
  p2.footer(2, 2)
  return pdf([p1, p2])
}

function onePage(): Buffer {
  const p = new Page()
  p.text('Equipment Loan Acknowledgement', MARGIN, p.y - 10, 20, true)
  p.y -= 30
  p.para('I acknowledge that I have received the equipment listed below from Larkspur Analytics LLC for business use. I will keep it in good condition, report loss or damage within 24 hours, and return it on request or when my engagement ends.')
  p.heading('Equipment', 11)
  p.para('Laptop, 14-inch, serial LK-4471-0932. Charger and carrying case. Security key, serial SK-20931.')
  signatureBlocks(p, [['Recipient', 'Equipment holder'], ['Issuer', 'Larkspur Analytics LLC']])
  p.footer(1, 1)
  return pdf([p])
}

writeFileSync(path.join(here, 'sample-agreement.pdf'), agreement())
writeFileSync(path.join(here, 'sample-one-page.pdf'), onePage())
writeFileSync(path.join(here, 'not-a-pdf.pdf'), 'This file has a .pdf name but is plain text, for upload rejection tests (415).\n')
console.log('wrote sample-agreement.pdf, sample-one-page.pdf, not-a-pdf.pdf')
