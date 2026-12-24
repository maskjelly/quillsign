import type { CSSProperties } from 'react'
import type { Branding } from '@quillsign/core'

// Custom branding on signer pages (decision design:branding, DESIGN.md §6): only the accent tokens and the logo
// change. Contrast guard: darken the brand colour in OKLCH lightness until white text on it reaches 4.5:1.

type Rgb = [number, number, number]

const HEX = /^#([0-9a-f]{6})$/i

function hexToRgb(hex: string): Rgb | null {
  const m = HEX.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1]!, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const toHex = (rgb: Rgb) => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`

const srgbToLinear = (c: number) => {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const linearToSrgb = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)

export function relativeLuminance(rgb: Rgb) {
  const [r, g, b] = rgb.map(srgbToLinear) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Contrast ratio of white text on the colour. */
export const contrastOnWhite = (rgb: Rgb) => 1.05 / (relativeLuminance(rgb) + 0.05)

// OKLab (Björn Ottosson). Lightness changes keep the hue, so a darkened brand colour still reads as the brand.
function rgbToOklab([r, g, b]: Rgb): Rgb {
  const lr = srgbToLinear(r), lg = srgbToLinear(g), lb = srgbToLinear(b)
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

function oklabToRgb([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ]
}

function withLightness(rgb: Rgb, delta: number): Rgb {
  const [L, a, b] = rgbToOklab(rgb)
  return oklabToRgb([Math.max(0, Math.min(1, L + delta)), a, b])
}

/** The brand colour, darkened in OKLCH lightness steps until white text on it is ≥ 4.5:1. */
export function guardAccent(hex: string): string | null {
  let rgb = hexToRgb(hex)
  if (!rgb) return null
  for (let i = 0; i < 40 && contrastOnWhite(rgb) < 4.5; i++) rgb = withLightness(rgb, -0.02)
  return toHex(rgb)
}

/**
 * CSS custom properties for a branded signer page (DESIGN.md §6), or undefined to keep Quill blue. Set on the signer
 * wrapper only, never on the sender app or Quick Sign.
 *
 * Fields on the PDF page sit inside .qs-on-page, which pins light values because pages are always white. The brand
 * reaches them through --qs-brand-accent(-hover), which .qs-on-page reads (decision with v2-pdf, #138): the colour is
 * contrast-guarded against white, so it is valid on the page in both themes.
 */
export function brandStyle(branding: Branding | null): CSSProperties | undefined {
  const accent = branding?.accentColor ? guardAccent(branding.accentColor) : null
  if (!accent) return undefined
  const rgb = hexToRgb(accent)!
  const strong = toHex(withLightness(rgb, -0.12))
  // Text-coloured uses need a lifted tint on the dark theme; light-dark() follows color-scheme, which the theme sets.
  const lifted = `color-mix(in oklab, ${accent} 55%, white)`
  const onTheme = (light: string) => `light-dark(${light}, ${lifted})`
  return {
    '--qs-accent': accent,
    '--qs-accent-hover': toHex(withLightness(rgb, -0.05)),
    '--qs-accent-active': toHex(withLightness(rgb, -0.09)),
    '--qs-accent-strong': onTheme(strong),
    '--qs-accent-soft': `color-mix(in srgb, ${accent} 12%, var(--qs-surface))`,
    '--qs-accent-softer': `color-mix(in srgb, ${accent} 6%, var(--qs-surface))`,
    '--qs-accent-border': `color-mix(in srgb, ${accent} 40%, var(--qs-border))`,
    '--qs-text-on-accent': '#ffffff',
    '--qs-text-link': onTheme(accent),
    '--qs-text-link-hover': onTheme(strong),
    '--qs-focus-outline': `2px solid ${onTheme(accent)}`,
    '--qs-focus-ring': `0 0 0 3px color-mix(in srgb, ${accent} 22%, transparent)`,
    '--qs-selection-bg': `color-mix(in srgb, ${accent} 16%, transparent)`,
    '--qs-field-active-outline': `2px solid ${accent}`,
    // Read by .qs-on-page (styles/tokens.css), which otherwise pins the light default on the always-white page.
    '--qs-brand-accent': accent,
    '--qs-brand-accent-hover': toHex(withLightness(rgb, -0.05)),
  } as CSSProperties
}
