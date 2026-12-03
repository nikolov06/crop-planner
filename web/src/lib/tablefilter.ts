// Филтър и сортиране по колони (като в Excel) – общата логика за всички таблици. Без React, за да се тества с node --test.
// Текстова колона: избор от стойностите (отметки, „(празни)“). Числова колона: условие (>0, 10-20, „празно“ – виж colfilter.ts).
// Сортиране: възходящо / низходящо; празните са винаги накрая; текст по българската азбука (числата в текста – по стойност).
import { parseNumFilter } from './colfilter.ts'

export type ColKind = 'text' | 'num'
/** стойност на клетка: един или няколко текста (напр. няколко сорта на едно БЗС) или число */
export type CellVal = string | number | null | undefined | (string | null | undefined)[]

export type ColDef<R> = {
  key: string
  label: string
  kind: ColKind
  get: (r: R) => CellVal
  /** ключ за сортиране, когато се различава от показаната стойност (напр. потенциал по ранг) */
  sortGet?: (r: R) => string | number | null | undefined
  /** етикет на стойност в списъка на филтъра (напр. култура с главна буква) */
  fmt?: (v: string) => string
  /** ред на стойностите в списъка на филтъра (по подразбиране – азбучен) */
  order?: (a: string, b: string) => number
}

/** vals – избраните стойности (EMPTY = празните); num – числово условие */
export type ColFilter = { vals?: string[]; num?: string }
export type SortDir = 'asc' | 'desc'
export type SortState = { key: string; dir: SortDir } | null
export type TableState = { sort: SortState; filters: Record<string, ColFilter> }

export const EMPTY = '\u0000(празни)'
export const EMPTY_STATE: TableState = { sort: null, filters: {} }

const collator = new Intl.Collator('bg', { numeric: true, sensitivity: 'base' })
export const cmpText = (a: string, b: string) => collator.compare(a, b)

/** текстовите стойности на клетка (без празните) */
export function textVals<R>(col: ColDef<R>, r: R): string[] {
  const v = col.get(r)
  const arr = Array.isArray(v) ? v : [v]
  const out: string[] = []
  for (const x of arr) {
    if (x == null) continue
    const s = typeof x === 'number' ? String(x) : x.trim()
    if (s !== '' && !out.includes(s)) out.push(s)
  }
  return out
}
export function numVal<R>(col: ColDef<R>, r: R): number | null {
  const v = col.get(r)
  const x = Array.isArray(v) ? v[0] : v
  if (x == null || x === '') return null
  const n = typeof x === 'number' ? x : Number(String(x).replace(/\s/g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

export function isActive(f: ColFilter | undefined): boolean {
  if (!f) return false
  if (f.vals) return true
  return !!f.num && parseNumFilter(f.num) != null
}

export function passes<R>(col: ColDef<R>, f: ColFilter | undefined, r: R): boolean {
  if (!isActive(f)) return true
  if (col.kind === 'num') {
    const t = parseNumFilter(f!.num ?? '')
    return t ? t(numVal(col, r)) : true
  }
  const want = new Set(f!.vals ?? [])
  const vs = textVals(col, r)
  if (vs.length === 0) return want.has(EMPTY)
  return vs.some((v) => want.has(v))
}

/** редовете, които минават всички активни филтри (except – колона, чийто филтър не се взима: за броячите в менюто ѝ) */
export function filterRows<R>(rows: R[], cols: ColDef<R>[], filters: Record<string, ColFilter>, except?: string): R[] {
  const act = cols.filter((c) => c.key !== except && isActive(filters[c.key]))
  if (act.length === 0) return rows
  return rows.filter((r) => act.every((c) => passes(c, filters[c.key], r)))
}

function sortKey<R>(col: ColDef<R>, r: R): string | number | null {
  if (col.sortGet) { const v = col.sortGet(r); return v == null || v === '' ? null : v }
  if (col.kind === 'num') return numVal(col, r)
  const vs = textVals(col, r)
  return vs.length ? vs.join(', ') : null
}

/** стабилно сортиране; празните – винаги накрая */
export function sortRows<R>(rows: R[], col: ColDef<R> | undefined, dir: SortDir): R[] {
  if (!col) return rows
  const k = rows.map((r, i) => ({ r, i, v: sortKey(col, r) }))
  const sign = dir === 'asc' ? 1 : -1
  k.sort((a, b) => {
    if (a.v == null || b.v == null) return a.v == null && b.v == null ? a.i - b.i : a.v == null ? 1 : -1
    const c = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : cmpText(String(a.v), String(b.v))
    return c !== 0 ? sign * c : a.i - b.i
  })
  return k.map((x) => x.r)
}

/** филтрирани и сортирани редове (hidden – скрити колони: филтрите им не важат, за да няма невидим филтър) */
export function applyTable<R>(rows: R[], cols: ColDef<R>[], st: TableState, hidden?: Set<string>): R[] {
  const shown = hidden ? cols.filter((c) => !hidden.has(c.key)) : cols
  const f = filterRows(rows, shown, st.filters)
  return st.sort ? sortRows(f, shown.find((c) => c.key === st.sort!.key), st.sort.dir) : f
}

/** стойностите на колона с броя редове (за списъка в менюто); празните – под EMPTY */
export function valueCounts<R>(rows: R[], col: ColDef<R>): { value: string; label: string; n: number }[] {
  const m = new Map<string, number>()
  let empty = 0
  for (const r of rows) {
    const vs = textVals(col, r)
    if (vs.length === 0) empty++
    for (const v of vs) m.set(v, (m.get(v) ?? 0) + 1)
  }
  const ord = col.order ?? cmpText
  const out = [...m.entries()].sort((a, b) => ord(a[0], b[0])).map(([value, n]) => ({ value, label: col.fmt ? col.fmt(value) : value, n }))
  if (empty) out.push({ value: EMPTY, label: '(празни)', n: empty })
  return out
}

/** следващото състояние при клик върху заглавието: възходящо → низходящо → без сортиране */
export function cycleSort(cur: SortState, key: string): SortState {
  if (!cur || cur.key !== key) return { key, dir: 'asc' }
  return cur.dir === 'asc' ? { key, dir: 'desc' } : null
}

/** „от / до“ → условие за числов филтър */
export function rangeExpr(from: string, to: string): string {
  const a = from.trim(), b = to.trim()
  if (a && b) return `${a}-${b}`
  if (a) return `>=${a}`
  if (b) return `<=${b}`
  return ''
}

/** чете запомненото състояние (непознати/повредени данни → празно) */
export function parseState(raw: string | null): TableState {
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<TableState> | null
    if (!v || typeof v !== 'object') return EMPTY_STATE
    const sort = v.sort && typeof v.sort.key === 'string' && (v.sort.dir === 'asc' || v.sort.dir === 'desc') ? { key: v.sort.key, dir: v.sort.dir } : null
    const filters: Record<string, ColFilter> = {}
    for (const [k, f] of Object.entries(v.filters ?? {})) {
      if (!f || typeof f !== 'object') continue
      const vals = Array.isArray(f.vals) ? f.vals.filter((x): x is string => typeof x === 'string') : undefined
      const num = typeof f.num === 'string' ? f.num : undefined
      if (vals || num) filters[k] = { ...(vals ? { vals } : {}), ...(num ? { num } : {}) }
    }
    return { sort, filters }
  } catch { return EMPTY_STATE }
}
