/** A number below 1 with `digits` significant digits, never in 1e-7 form. */
export function small(n: number, digits: number): string {
  if (!(n > 0)) return '0'
  const places = Math.min(18, digits - 1 - Math.floor(Math.log10(n)))
  return n
    .toFixed(places)
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '')
}

/** Basis points as a percentage. */
export const percent = (bps: number) => `${(bps / 100).toFixed(2)}%`

/** Raw token units → readable amount, without going through a float until the end. */
export function amount(raw: string, decimals: number | null | undefined): string {
  if (decimals == null) return `${raw} units of`
  const s = raw.padStart(decimals + 1, '0')
  const n = Number(`${s.slice(0, s.length - decimals)}.${s.slice(s.length - decimals) || '0'}`)
  if (n === 0) return '0'
  return n >= 1 ? n.toLocaleString('en-US', { maximumFractionDigits: 4 }) : small(n, 4)
}
