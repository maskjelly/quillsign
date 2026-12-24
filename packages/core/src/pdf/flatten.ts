import {
  PDFArray, PDFDict, PDFDocument, PDFDropdown, PDFName, PDFNumber, PDFOptionList, PDFRef, PDFStream,
  PDFTextField, StandardFonts, drawObject, popGraphicsState, pushGraphicsState, translate,
  type PDFField, type PDFFont, type PDFObject, type PDFPage,
} from 'pdf-lib'
import { EMPTY_FONT_SET, canEncode, covers, loadFontkit, parseFont, TEXT_FEATURES, type FontSet, type ParsedFont } from './fonts'
import { loadPdfForEditing } from './load'

// Form flattening before stamping. Widget annotations (fillable fields) are drawn by viewers ABOVE the page
// content, so a field with an opaque background would hide any signature or text we draw into the page.
// Burning every widget's appearance into the content first puts our stamps on top, keeps values typed
// into the form as static text, and leaves link and other non-widget annotations untouched.

export interface FlattenOptions {
  /** Unicode fonts for regenerating appearances of values Helvetica cannot encode. */
  fonts?: FontSet
  onWarning?: (message: string) => void
  /**
   * 'strict' (envelope completion): throw when a widget cannot be drawn faithfully, so the completed PDF is
   * never published with live or appearance-less widgets. 'lenient' (Quick Sign, local download): as a last
   * resort burn whatever appearances exist and drop the rest, so signing always works. Default 'strict'.
   */
  mode?: 'strict' | 'lenient'
}

export type FlattenOutcome = 'none' | 'flattened' | 'unicode' | 'lenient'

/**
 * Load a PDF and flatten its interactive form. Strategy:
 * 1. pdf-lib's default flatten (regenerates appearances that are missing or stale, Helvetica);
 * 2. on failure (typically a value Helvetica/WinAnsi cannot encode in a widget without an appearance),
 *    reload the untouched original (flatten() mutates field by field) and regenerate those appearances
 *    with the first supplied unicode font that covers the text, then flatten;
 * 3. strict: throw; lenient: reload once more and burn each widget's existing appearance page by page.
 * In every case widgets that are not part of the AcroForm field tree (orphans) are burned too, and the
 * result is verified to have no widget annotations and no form fields left.
 */
export async function loadFlattened(bytes: Uint8Array, opts: FlattenOptions = {}): Promise<{ doc: PDFDocument; outcome: FlattenOutcome }> {
  const fonts = opts.fonts ?? EMPTY_FONT_SET
  const doc = await loadPdfForEditing(bytes)
  if (!hasWidgets(doc)) return { doc, outcome: 'none' }
  let primaryError: unknown
  try {
    flattenForm(doc)
    return { doc, outcome: 'flattened' }
  } catch (err) {
    primaryError = err
  }
  opts.onWarning?.(`default form flattening failed (${reason(primaryError)}); regenerating appearances with unicode fonts`)

  const second = await loadPdfForEditing(bytes)
  let fallbackError: unknown
  try {
    await regenerateAppearances(second, fonts)
    flattenForm(second)
    return { doc: second, outcome: 'unicode' }
  } catch (err) {
    fallbackError = err
  }
  if (opts.mode !== 'lenient') throw new Error(`${reason(primaryError)}; fallback: ${reason(fallbackError)}`, { cause: fallbackError })

  opts.onWarning?.(`form fields cannot be flattened faithfully (${reason(fallbackError)}); burning existing widget appearances`)
  const last = await loadPdfForEditing(bytes)
  await regenerateAppearances(last, fonts, true)
  burnWidgets(last)
  dropAcroForm(last)
  // Round-trip so the caller gets a document without pdf-lib's cached form: its save() would otherwise
  // try to regenerate the very appearances that just failed.
  const clean = await loadPdfForEditing(await last.save({ updateFieldAppearances: false }))
  return { doc: clean, outcome: 'lenient' }
}

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** pdf-lib flatten, then burn orphan widgets and drop the (now empty) AcroForm. Throws if anything remains. */
function flattenForm(doc: PDFDocument): void {
  const form = doc.getForm() // also strips XFA, which pdf-lib cannot render
  if (form.getFields().length > 0) form.flatten()
  const left = form.getFields().length
  if (left > 0) throw new Error(`${left} form field(s) remain after flattening`)
  burnWidgets(doc)
  dropAcroForm(doc)
}

function annots(page: PDFPage): PDFArray | undefined {
  return page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)
}

const isWidget = (d: unknown): d is PDFDict => d instanceof PDFDict && d.lookup(PDFName.of('Subtype')) === PDFName.of('Widget')

/** True when any page carries a widget annotation (fillable field). */
export function hasWidgets(doc: PDFDocument): boolean {
  return doc.getPages().some((p) => {
    const a = annots(p)
    if (!a) return false
    for (let i = 0; i < a.size(); i++) if (isWidget(a.lookup(i))) return true
    return false
  })
}

/**
 * Draw each remaining widget's normal appearance into its page's content (like pdf-lib's flatten:
 * translated to the widget's Rect) and remove the widget from /Annots. Hidden widgets and widgets
 * without a usable appearance are removed without drawing. Other annotations (links…) are kept.
 */
function burnWidgets(doc: PDFDocument): void {
  for (const page of doc.getPages()) {
    const a = annots(page)
    if (!a) continue
    const keep: PDFObject[] = []
    for (let i = 0; i < a.size(); i++) {
      const raw = a.get(i)
      const d = a.lookup(i)
      if (!isWidget(d)) {
        keep.push(raw)
        continue
      }
      const ap = appearanceRef(doc, d)
      const flags = d.lookupMaybe(PDFName.of('F'), PDFNumber)?.asNumber() ?? 0
      const rect = d.lookupMaybe(PDFName.of('Rect'), PDFArray)
      if (!ap || flags & 2 || !rect || rect.size() < 4) continue
      const [x1, y1] = [0, 1].map((k) => (rect.lookup(k) as PDFNumber).asNumber()) as [number, number]
      const [x2, y2] = [2, 3].map((k) => (rect.lookup(k) as PDFNumber).asNumber()) as [number, number]
      const key = page.node.newXObject('FlatWidget', ap)
      page.pushOperators(pushGraphicsState(), translate(Math.min(x1, x2), Math.min(y1, y2)), drawObject(key), popGraphicsState())
    }
    if (keep.length === a.size()) continue
    if (keep.length === 0) page.node.delete(PDFName.of('Annots'))
    else page.node.set(PDFName.of('Annots'), arrayOf(doc, keep))
  }
}

function arrayOf(doc: PDFDocument, items: PDFObject[]): PDFArray {
  const arr = PDFArray.withContext(doc.context)
  for (const o of items) arr.push(o)
  return arr
}

/** The widget's /AP /N stream ref (state dictionaries resolved with /AS), or undefined. */
function appearanceRef(doc: PDFDocument, widget: PDFDict): PDFRef | undefined {
  const ap = widget.lookupMaybe(PDFName.of('AP'), PDFDict)
  if (!ap) return undefined
  let n = ap.get(PDFName.of('N'))
  const nv = n instanceof PDFRef ? doc.context.lookup(n) : n
  if (nv instanceof PDFDict && !(nv instanceof PDFStream)) {
    const as = widget.lookupMaybe(PDFName.of('AS'), PDFName)
    n = as ? nv.get(as) : undefined
  }
  if (n instanceof PDFRef && doc.context.lookup(n) instanceof PDFStream) return n
  if (n instanceof PDFStream) return doc.context.register(n)
  return undefined
}

/** Remove the AcroForm (and NeedAppearances / XFA with it) once no fields are left. */
function dropAcroForm(doc: PDFDocument): void {
  doc.catalog.delete(PDFName.of('AcroForm'))
}

/** Text each text/choice field draws in its appearance; null for fields without font-rendered text. */
function appearanceText(field: PDFField): string | null {
  if (field instanceof PDFTextField) return field.getText() ?? ''
  if (field instanceof PDFDropdown) return field.getSelected().join('')
  if (field instanceof PDFOptionList) return field.getOptions().join('')
  return null
}

/**
 * Regenerate the appearance of every text/choice field pdf-lib would regenerate, with a covering font.
 * With bestEffort, fields that cannot be regenerated are skipped instead of throwing.
 */
async function regenerateAppearances(doc: PDFDocument, fonts: FontSet, bestEffort = false): Promise<void> {
  let form
  try {
    form = doc.getForm()
  } catch (err) {
    if (bestEffort) return
    throw err
  }
  const helvetica = await doc.embedFont(StandardFonts.Helvetica)
  const embedded = new Map<number, PDFFont>()
  let parsed: ParsedFont[] | null = null
  for (const field of form.getFields()) {
    try {
      const text = appearanceText(field)
      if (text === null || !field.needsAppearancesUpdate()) continue
      let font: PDFFont | undefined = canEncode(helvetica, text) ? helvetica : undefined
      if (!font) {
        if (!parsed) {
          if (fonts.unicode.length > 0) doc.registerFontkit(await loadFontkit())
          parsed = await Promise.all(fonts.unicode.map(parseFont))
        }
        const i = parsed.findIndex((p) => covers(p, text))
        if (i < 0) throw new Error(`no supplied font covers the value of field "${field.getName()}"`)
        font = embedded.get(i) ?? (await doc.embedFont(fonts.unicode[i]!, { subset: true, features: TEXT_FEATURES }))
        embedded.set(i, font)
      }
      ;(field as PDFTextField | PDFDropdown | PDFOptionList).updateAppearances(font)
    } catch (err) {
      if (!bestEffort) throw err
    }
  }
}
