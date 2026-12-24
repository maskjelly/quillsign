import type { CSSProperties } from 'react'

// Decorative inline SVG for the landing page (design v3 D): logo nib, pointer cursor, isometric cubes,
// the iso lattice behind them and a deterministic QR-like grid. Everything here is aria-hidden.

export function Nib({ cut = 'var(--qs-ink)', style }: { cut?: string; style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden style={style}>
      <g transform="rotate(-40 12 12)">
        <path fill="currentColor" d="M12 1.5 18.2 8.6 15.6 15.6 13.2 22.5h-2.4L8.4 15.6 5.8 8.6Z" />
        <path d="M12 9.6v7.4" stroke={cut} strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="12" cy="9.2" r="1.7" fill={cut} />
      </g>
    </svg>
  )
}

export function Cursor({ style }: { style?: CSSProperties }) {
  return (
    <svg className="lp-cursor" viewBox="0 0 26 30" aria-hidden style={style}>
      <path d="M2 2v22.5l6.2-5.6 4.1 9.3 4-1.8-4-9.1h8.6Z" fill="#09090b" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  )
}

export function IsoLattice() {
  return (
    <svg className="lp-bg" aria-hidden>
      <defs>
        <pattern id="lp-iso" width="104" height="60" patternUnits="userSpaceOnUse">
          <path d="M0 0 52 30 104 0 M0 60 52 30 104 60 M52 30v30" stroke="var(--qs-line)" fill="none" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#lp-iso)" />
    </svg>
  )
}

const GLYPHS = {
  nib: (
    <>
      <path d="M12 2 18 9 15.5 16 13 22h-2l-2.5-6L6 9Z" />
      <path d="M12 9v7" />
    </>
  ),
  send: (
    <>
      <path d="M14.5 21.7a.5.5 0 0 0 .9 0l6.5-19a.5.5 0 0 0-.6-.6l-19 6.5a.5.5 0 0 0 0 .9l7.9 3.2a2 2 0 0 1 1.1 1.1z" />
      <path d="m21.9 2.1-11 11" />
    </>
  ),
  shield: (
    <>
      <path d="M20 13c0 5-3.5 7.5-7.7 9a1 1 0 0 1-.6 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
}

/** Isometric cube with a glyph on its top face. `colors` = top, left, right, glyph stroke. */
export function Cube({ colors, glyph }: { colors: [string, string, string, string]; glyph: keyof typeof GLYPHS }) {
  const [top, left, right, stroke] = colors
  return (
    <svg className="lp-cube" viewBox="0 0 120 136" aria-hidden>
      <path d="M60 0 120 34 60 68 0 34Z" fill={top} />
      <path d="M0 34 60 68v68L0 102Z" fill={left} />
      <path d="M60 68 120 34v68l-60 34Z" fill={right} />
      <g
        transform="matrix(1 .567 -1 .567 60 0) translate(16 16) scale(1.15)"
        fill="none"
        stroke={stroke}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {GLYPHS[glyph]}
      </g>
    </svg>
  )
}

const QR_RECTS = (() => {
  const n = 21
  const s = 96 / n
  let seed = 7
  const r = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
  const cells: { x: number; y: number; w: number; fill: string }[] = []
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const inF = (x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12)
      if (!inF && r() > 0.52) cells.push({ x: x * s, y: y * s, w: s + 0.2, fill: '#09090b' })
    }
  for (const [fx, fy] of [[0, 0], [14, 0], [0, 14]] as const) {
    cells.push({ x: fx * s, y: fy * s, w: 7 * s, fill: '#09090b' })
    cells.push({ x: (fx + 1) * s, y: (fy + 1) * s, w: 5 * s, fill: '#fff' })
    cells.push({ x: (fx + 2) * s, y: (fy + 2) * s, w: 3 * s, fill: '#09090b' })
  }
  return cells
})()

export function FakeQr() {
  return (
    <svg viewBox="0 0 96 96" width="96" height="96" aria-hidden style={{ margin: '4px auto 0' }}>
      <rect width="96" height="96" fill="#fff" />
      {QR_RECTS.map((c, i) => (
        <rect key={i} x={c.x} y={c.y} width={c.w} height={c.w} fill={c.fill} />
      ))}
    </svg>
  )
}

export function SignatureInk({ className, viewBox, d, width = 1.6 }: { className?: string; viewBox: string; d: string; width?: number }) {
  return (
    <svg className={className} viewBox={viewBox} fill="none" aria-hidden>
      <path d={d} stroke="#09090b" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
