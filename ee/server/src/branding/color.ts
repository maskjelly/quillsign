// Accent colour checks for custom branding (decision design:branding). Pure functions, no Node or DOM APIs,
// so ee/web can reuse them for the live preview.
//
// White text on the accent must reach WCAG 2 contrast >= 4.5:1. suggestAccessibleAccent() darkens a
// colour in OKLCH lightness (keeping hue and chroma, clamped into sRGB) until it passes.

export const MIN_CONTRAST_ON_WHITE = 4.5
export const HEX_COLOR_RE = /^#[0-9a-f]{6}$/

type Rgb = [number, number, number] // 0..1 sRGB

export function parseHex(hex: string): Rgb | null {
  const h = hex.trim().toLowerCase()
  if (!HEX_COLOR_RE.test(h)) return null
  return [0, 2, 4].map((i) => parseInt(h.slice(1 + i, 3 + i), 16) / 255) as Rgb
}

export function toHex(rgb: Rgb): string {
  return `#${rgb.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, '0')).join('')}`
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)

export function relativeLuminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(toLinear) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio of white text on this colour. */
export function contrastWithWhite(hex: string): number {
  const rgb = parseHex(hex)
  if (!rgb) return 0
  return 1.05 / (relativeLuminance(rgb) + 0.05)
}

// OKLab (Björn Ottosson) conversions.
function rgbToOklch(rgb: Rgb): [number, number, number] {
  const [r, g, b] = rgb.map(toLinear) as Rgb
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return [L, Math.hypot(A, B), Math.atan2(B, A)]
}

function oklchToRgb(L: number, C: number, H: number): Rgb {
  const A = C * Math.cos(H)
  const B = C * Math.sin(H)
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s
  const b = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  return [r, g, b].map((c) => fromLinear(Math.min(1, Math.max(0, c)))) as Rgb
}

/** The colour itself if it passes, else the lightest darker OKLCH variant that does. null for invalid input. */
export function suggestAccessibleAccent(hex: string): string | null {
  const rgb = parseHex(hex)
  if (!rgb) return null
  const normalized = toHex(rgb)
  if (contrastWithWhite(normalized) >= MIN_CONTRAST_ON_WHITE) return normalized
  const [L, C, H] = rgbToOklch(rgb)
  for (let l = L; l > 0; l -= 0.005) {
    const candidate = toHex(oklchToRgb(l, C, H))
    if (contrastWithWhite(candidate) >= MIN_CONTRAST_ON_WHITE) return candidate
  }
  return '#000000'
}
