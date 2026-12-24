import { PDFDocument, type PDFPage } from 'pdf-lib'
import type { PageInfo } from '../api/common'

// Display space (docs/ARCHITECTURE.md §6.1): PDF points of the page as displayed by pdf.js at scale 1,
// i.e. after /Rotate and relative to the visible box, origin top-left, y down.

export interface Box { x: number; y: number; width: number; height: number }

export interface PageGeometry extends PageInfo {
  /** The visible box in PDF user space (CropBox clipped to MediaBox, like pdf.js `page.view`). */
  view: Box
}

export function normalizeRotation(deg: number): PageInfo['rotation'] {
  const r = ((Math.round(deg) % 360) + 360) % 360
  return r === 90 || r === 180 || r === 270 ? r : 0
}

function normBox(b: Box): Box {
  const x1 = Math.min(b.x, b.x + b.width)
  const y1 = Math.min(b.y, b.y + b.height)
  return { x: x1, y: y1, width: Math.abs(b.width), height: Math.abs(b.height) }
}

function intersect(a: Box, b: Box): Box | null {
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const x2 = Math.min(a.x + a.width, b.x + b.width)
  const y2 = Math.min(a.y + a.height, b.y + b.height)
  return x2 > x1 && y2 > y1 ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } : null
}

export function pageGeometry(page: PDFPage): PageGeometry {
  const media = normBox(page.getMediaBox())
  const crop = normBox(page.getCropBox())
  const view = intersect(crop, media) ?? media
  const rotation = normalizeRotation(page.getRotation().angle)
  const swap = rotation === 90 || rotation === 270
  return {
    view,
    rotation,
    width: swap ? view.height : view.width,
    height: swap ? view.width : view.height,
  }
}

/** Page geometry for every page of a PDF, as pdf.js would report it at scale 1. */
export async function readPdfInfo(bytes: Uint8Array): Promise<PageGeometry[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false })
  return doc.getPages().map(pageGeometry)
}

/**
 * Map a display-space point to PDF user space. Reproduces pdf.js
 * `PageViewport.convertToPdfPoint` at scale 1 for rotations 0/90/180/270.
 */
export function displayToPdf(g: PageGeometry, x: number, y: number): { x: number; y: number } {
  const { view } = g
  const cx = view.x + view.width / 2
  const cy = view.y + view.height / 2
  // pdf.js viewport transform [a, b, c, d, e, f] (scale 1, no offset).
  let a: number, b: number, c: number, d: number
  switch (g.rotation) {
    case 90: [a, b, c, d] = [0, 1, 1, 0]; break
    case 180: [a, b, c, d] = [-1, 0, 0, 1]; break
    case 270: [a, b, c, d] = [0, -1, -1, 0]; break
    default: [a, b, c, d] = [1, 0, 0, -1]
  }
  const offX = a === 0 ? Math.abs(cy - view.y) : Math.abs(cx - view.x)
  const offY = a === 0 ? Math.abs(cx - view.x) : Math.abs(cy - view.y)
  const e = offX - a * cx - c * cy
  const f = offY - b * cx - d * cy
  // Inverse of the affine transform (pdf.js Util.applyInverseTransform).
  const det = a * d - b * c
  return {
    x: (x * d - y * c + c * f - e * d) / det,
    y: (-x * b + y * a + e * b - f * a) / det,
  }
}

export type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number]

/**
 * Affine matrix for drawing upright content at display point (x, y): the local frame has x pointing
 * right and y pointing up *as seen on screen*, one unit = one point. Works for every /Rotate and
 * CropBox offset because it is derived from displayToPdf itself (no rotation special cases).
 */
export function uprightMatrix(g: PageGeometry, x: number, y: number): Matrix {
  const o = displayToPdf(g, x, y)
  const right = displayToPdf(g, x + 1, y)
  const up = displayToPdf(g, x, y - 1)
  return [right.x - o.x, right.y - o.y, up.x - o.x, up.y - o.y, o.x, o.y]
}
