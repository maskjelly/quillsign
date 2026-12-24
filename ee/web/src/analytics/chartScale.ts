/** Clean integer ticks from 0 that cover `max` in about four steps (1/2/5 × 10^n). */
export function countTicks(max: number): number[] {
  if (!(max > 0)) return [0, 1]
  const rough = max / 4
  const mag = 10 ** Math.floor(Math.log10(rough))
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= rough) ?? 10 * mag)
  const top = Math.ceil(max / step) * step
  const ticks: number[] = []
  for (let v = 0; v <= top; v += step) ticks.push(v)
  return ticks
}

/** Axis label: full under 10,000 (1,000), compact above (12K). */
export const formatTickValue = (v: number) => (v >= 10_000 ? `${Math.round(v / 1000)}K` : v.toLocaleString('en'))

/** Indexes of the x labels to print: evenly spaced, at most one per `minGap` px, always including the first. */
export function xLabelIndexes(n: number, plotWidth: number, minGap = 84): number[] {
  if (n <= 0) return []
  const max = Math.max(2, Math.floor(plotWidth / minGap))
  const step = Math.max(1, Math.ceil(n / max))
  const out: number[] = []
  for (let i = 0; i < n; i += step) out.push(i)
  return out
}
