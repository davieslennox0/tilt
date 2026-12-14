/** "Stale · 14:02" when the data on screen is older than it should be, otherwise null. */
export function staleNote(stale: boolean, at: string | undefined): string | null {
  if (!stale) return null
  const d = at ? new Date(at) : null
  if (!d || Number.isNaN(d.getTime())) return 'Stale'
  const two = (n: number) => String(n).padStart(2, '0')
  return `Stale · ${two(d.getHours())}:${two(d.getMinutes())}`
}
