// Филтър за числова колона: „>100“, „>=100“, „<50“, „<=50“, „=12“, „100-200“ (включително), „12“ (= 12), „празно“ (без стойност).
// Десетична запетая или точка; интервалите се игнорират. Неразпознат текст не филтрира (връща null от parseNumFilter).

export type NumFilter = (v: number | null | undefined) => boolean

const num = (s: string): number | null => {
  const t = s.replace(/\s/g, '').replace(',', '.')
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null
  return Number(t)
}

export function parseNumFilter(raw: string): NumFilter | null {
  const s = raw.trim().toLowerCase()
  if (s === '') return null
  if (s === 'празно' || s === '—' || s === '-') return (v) => v == null
  if (s === 'непразно' || s === '*') return (v) => v != null
  const range = s.match(/^(-?[\d\s.,]+?)\s*[-–]\s*(-?[\d\s.,]+)$/)
  if (range) {
    const a = num(range[1]), b = num(range[2])
    if (a != null && b != null) { const lo = Math.min(a, b), hi = Math.max(a, b); return (v) => v != null && v >= lo && v <= hi }
  }
  const cmp = s.match(/^(>=|<=|>|<|=)?\s*(.+)$/)
  if (!cmp) return null
  const x = num(cmp[2])
  if (x == null) return null
  switch (cmp[1]) {
    case '>': return (v) => v != null && v > x
    case '>=': return (v) => v != null && v >= x
    case '<': return (v) => v != null && v < x
    case '<=': return (v) => v != null && v <= x
    default: return (v) => v != null && Math.abs(v - x) < 1e-9
  }
}
