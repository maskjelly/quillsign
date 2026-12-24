import { loadPdfForEditing, pageGeometry, PdfEncryptedError, type PageInfo } from '@quillsign/core'

// PDF inspection proper (security #85). Runs inside the bounded worker (pdf-inspect.worker.ts, driven by
// pdf-inspect-pool.ts), never on the request thread: parsing attacker-supplied PDFs can cost unbounded CPU
// and memory. Cheap structural limits are checked before the full parse, the page count before page-tree
// traversal. No server imports here: the worker loads only this file and @quillsign/core.

/** Hard caps independent of plan: keep a single upload reasonable to stamp in memory. */
export const MAX_PAGES_PER_DOCUMENT = 2000
/** Indirect objects (top-level plus those declared inside object streams) accepted before parsing. */
export const MAX_PDF_OBJECTS = 500_000

export type InspectFailureCode = 'pdf_invalid' | 'pdf_encrypted'
export type InspectResult = { ok: true; pages: PageInfo[] } | { ok: false; code: InspectFailureCode; message: string }

const fail = (code: InspectFailureCode, message: string): InspectResult => ({ ok: false, code, message })

/** Count object headers and object-stream member counts without parsing (one linear scan). */
export function countPdfObjects(bytes: Uint8Array): number {
  const text = new TextDecoder('latin1').decode(bytes)
  let n = 0
  for (const _ of text.matchAll(/\d+\s+\d+\s+obj\b/g)) n++
  for (const m of text.matchAll(/\/Type\s*\/ObjStm\b[^]{0,512}?\/N\s+(\d+)|\/N\s+(\d+)[^]{0,512}?\/Type\s*\/ObjStm\b/g)) {
    n += Number(m[1] ?? m[2] ?? 0)
  }
  return n
}

export async function inspectPdfPages(bytes: Uint8Array): Promise<InspectResult> {
  const objects = countPdfObjects(bytes)
  if (objects > MAX_PDF_OBJECTS) return fail('pdf_invalid', 'This PDF is too complex to process.')

  let doc
  try {
    doc = await loadPdfForEditing(bytes)
  } catch (err) {
    if (err instanceof PdfEncryptedError) {
      return fail('pdf_encrypted', 'This PDF is password-protected or encrypted. Make an editable copy and upload that instead.')
    }
    return fail('pdf_invalid', 'This file could not be read as a PDF.')
  }
  try {
    // The page tree's declared size, before walking it.
    const declared = doc.catalog.Pages().Count().asNumber()
    if (declared > MAX_PAGES_PER_DOCUMENT) return fail('pdf_invalid', `This PDF has ${declared} pages; the maximum is ${MAX_PAGES_PER_DOCUMENT}.`)
    const pages = doc.getPages().map((p) => {
      const g = pageGeometry(p)
      return { width: g.width, height: g.height, rotation: g.rotation }
    })
    if (pages.length === 0) return fail('pdf_invalid', 'This PDF has no pages.')
    if (pages.length > MAX_PAGES_PER_DOCUMENT) return fail('pdf_invalid', `This PDF has ${pages.length} pages; the maximum is ${MAX_PAGES_PER_DOCUMENT}.`)
    if (pages.some((p) => !(p.width > 0 && p.height > 0))) return fail('pdf_invalid', 'This PDF has a page with no size.')
    return { ok: true, pages }
  } catch {
    // pdf-lib tripping over a structurally broken file (e.g. no catalog / page tree).
    return fail('pdf_invalid', 'This file could not be read as a PDF.')
  }
}
