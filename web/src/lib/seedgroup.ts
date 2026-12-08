// Групиране в „Планиране семена“: Без | База | Селекционер | База → Селекционер | Селекционер → База.
// Подсуми на група: брой БЗС, дка, нужда, с презастъпване (торби и т поотделно), стойност EUR.
// Без React и без Supabase – за да се тества с node --test.

export type GroupMode = 'none' | 'base' | 'breeder' | 'base_breeder' | 'breeder_base'
export const GROUP_MODES: { value: GroupMode; label: string }[] = [
  { value: 'none', label: 'Без' },
  { value: 'base', label: 'База' },
  { value: 'breeder', label: 'Селекционер' },
  { value: 'base_breeder', label: 'База → Селекционер' },
  { value: 'breeder_base', label: 'Селекционер → База' },
]
export const isGroupMode = (x: unknown): x is GroupMode => GROUP_MODES.some((m) => m.value === x)

export type Qty = { packs: number; t: number }
/** количествата на едно БЗС (вече закръглени както в таблицата); null = липсват данни */
export type ItemQty = { area: number; unit: 'packs' | 't' | null; need: number | null; withOverage: number | null; value: number | null; noPrice: boolean }
export type Totals = { n: number; area: number; need: Qty; withOverage: Qty; value: number; anyValue: boolean; noPrice: number; missing: number }
export type Group<T> = { key: string; label: string; level: number; items: T[]; children: Group<T>[]; tot: Totals }

const r1 = (x: number) => Math.round(x * 10) / 10
const r2 = (x: number) => Math.round(x * 100) / 100

export function totals(qs: ItemQty[]): Totals {
  const t: Totals = { n: 0, area: 0, need: { packs: 0, t: 0 }, withOverage: { packs: 0, t: 0 }, value: 0, anyValue: false, noPrice: 0, missing: 0 }
  for (const q of qs) {
    t.n++; t.area += q.area
    if (!q.unit) continue // без сорт
    if (q.need == null || q.withOverage == null) { t.missing++; continue }
    t.need[q.unit] += q.need; t.withOverage[q.unit] += q.withOverage
    if (q.value != null) { t.value += q.value; t.anyValue = true }
    if (q.noPrice) t.noPrice++
  }
  t.need = { packs: r1(t.need.packs), t: r2(t.need.t) }
  t.withOverage = { packs: r1(t.withOverage.packs), t: r2(t.withOverage.t) }
  t.value = r2(t.value)
  return t
}

/** група с „—“ отпред (без база / без сорт / без селекционер) отива накрая */
const byLabel = (a: string, b: string) => (a.startsWith('—') ? 1 : 0) - (b.startsWith('—') ? 1 : 0) || a.localeCompare(b, 'bg')

export function buildGroups<T>(items: T[], keyFns: ((x: T) => string)[], qtyOf: (x: T) => ItemQty, level = 0, parent = ''): Group<T>[] {
  if (keyFns.length === 0) return []
  const [f, ...rest] = keyFns
  const m = new Map<string, T[]>()
  for (const x of items) { const k = f(x); m.set(k, [...(m.get(k) ?? []), x]) }
  return [...m.keys()].sort(byLabel).map((label) => {
    const xs = m.get(label)!
    const key = `${parent}${level}:${label}|`
    return { key, label, level, items: xs, children: buildGroups(xs, rest, qtyOf, level + 1, key), tot: totals(xs.map(qtyOf)) }
  })
}

/** „12,34 т · 56,7 торби“ – и двете мерни единици в една група */
export function qtyText(q: Qty, fmt: (v: number, d: 1 | 2) => string): string {
  return [q.t ? `${fmt(q.t, 2)} т` : '', q.packs ? `${fmt(q.packs, 1)} торби` : ''].filter(Boolean).join(' · ')
}
