// Торове → Рекапитулация „По култури и етапи“ (pivot): редове = култури, колони = етап → продукт.
// Чисти функции (тестове в fertpivot.test.ts); зареждането и екранът са в pages/FertRecapPivot.tsx.
//
// - Площ на културата = засятата площ на БЗС с поне един ред в плана за торене (всяко БЗС веднъж).
// - Клетка = количеството на продукта за културата в етапа, в мерната единица на продукта: твърд → т, течен → л.
// - „Общо“ на реда: т и л поотделно (не се събират), EUR и EUR/дка. EUR е само по избраната оферта; ред без цена
//   не се брои като 0 – брои се в `missing` (екранът показва жълт маркер).
// - Показват се само етапите и продуктите, които реално са в плана (след филтрите).
// - Групиране: култура, база или две нива (ред на първото ниво = междинна сума на второто).

export type FertLine = {
  plantingId: string
  crop: string
  company: string
  base: string
  stageId: number
  productId: string
  product: string
  liquid: boolean
  /** количество в т (твърди и течни – през плътността) */
  qtyT: number
  /** количество в кг (за кг/дка) */
  qtyKg: number
  /** количество в „родната“ единица: кг за твърди, л за течни */
  qtyNative: number
  /** третирана площ на реда, дка */
  treated: number
  /** стойност по избраната оферта; null = няма цена (или цената е в несъвместима мерна единица) */
  cost: number | null
}
export type Stage = { id: number; name: string; order: number }
export type PivotCol = { key: string; stageId: number; productId: string; product: string; liquid: boolean }
export type PivotGroup = { stage: Stage; cols: PivotCol[] }
export type PivotCell = { qty: number; kg: number; native: number; treated: number; cost: number; missing: number }
/** ред: група (култура или база); `children` – второто ниво в комбинираните групирания (ред на първото ниво = междинна сума) */
export type PivotRow = {
  key: string; area: number; plantings: number; cells: Map<string, PivotCell>
  t: number; l: number; hasT: boolean; hasL: boolean; cost: number; missing: number; children?: PivotRow[]
}
export type Pivot = { groups: PivotGroup[]; cols: PivotCol[]; rows: PivotRow[]; total: PivotRow }
export type Mode = 'qty' | 'eur' | 'perda'
/** групиране на редовете: едно ниво или две (първо → второ) */
export type Grouping = 'crop' | 'base' | 'base-crop' | 'crop-base'
export type Dim = 'crop' | 'base'
export const GROUPINGS: { key: Grouping; label: string; dims: Dim[] }[] = [
  { key: 'crop', label: 'Култура', dims: ['crop'] },
  { key: 'base', label: 'База', dims: ['base'] },
  { key: 'base-crop', label: 'База → Култура', dims: ['base', 'crop'] },
  { key: 'crop-base', label: 'Култура → База', dims: ['crop', 'base'] },
]
export const dimsOf = (g: Grouping): Dim[] => GROUPINGS.find((x) => x.key === g)?.dims ?? ['crop']
export const parseGrouping = (v: string | null | undefined): Grouping => (GROUPINGS.some((g) => g.key === v) ? (v as Grouping) : 'crop')
const dimVal = (x: FertLine, d: Dim) => (d === 'crop' ? x.crop : x.base)

export const colKey = (stageId: number, productId: string) => `${stageId}|${productId}`

const emptyRow = (key: string): PivotRow => ({ key, area: 0, plantings: 0, cells: new Map(), t: 0, l: 0, hasT: false, hasL: false, cost: 0, missing: 0 })

function add(row: PivotRow, k: string, x: FertLine) {
  const c = row.cells.get(k) ?? { qty: 0, kg: 0, native: 0, treated: 0, cost: 0, missing: 0 }
  c.qty += x.liquid ? x.qtyNative : x.qtyT
  c.kg += x.qtyKg
  c.native += x.qtyNative
  c.treated += x.treated
  if (x.cost == null) c.missing += 1; else c.cost += x.cost
  row.cells.set(k, c)
  if (x.liquid) { row.l += x.qtyNative; row.hasL = true } else { row.t += x.qtyT; row.hasT = true }
  if (x.cost == null) row.missing += 1; else row.cost += x.cost
}

type AreaOf = (plantingId: string) => number | null | undefined

/** сборове по ключ; площта – всяко БЗС веднъж в своята група (засятата, без нея – най-голямата третирана) */
function aggregate(lines: FertLine[], keyOf: (x: FertLine) => string, areaOf: AreaOf): Map<string, PivotRow> {
  const rows = new Map<string, PivotRow>()
  const seen = new Map<string, { key: string; treated: number }>()
  for (const x of lines) {
    const key = keyOf(x)
    const row = rows.get(key) ?? emptyRow(key)
    rows.set(key, row)
    add(row, colKey(x.stageId, x.productId), x)
    const s = seen.get(x.plantingId)
    if (!s) seen.set(x.plantingId, { key, treated: x.treated })
    else s.treated = Math.max(s.treated, x.treated)
  }
  for (const [pid, s] of seen) {
    const a = areaOf(pid)
    const row = rows.get(s.key)!
    row.area += a != null && Number.isFinite(a) && a > 0 ? a : s.treated
    row.plantings += 1
  }
  return rows
}

/**
 * @param areaOf засятата площ на БЗС (без нея – най-голямата третирана площ от редовете му)
 * @param grouping редовете: култура, база или две нива (база → култура, култура → база)
 * @param order подреждане на стойностите на измерение (по подразбиране – по име, български)
 */
export function buildPivot(lines: FertLine[], stages: Stage[], areaOf: AreaOf, grouping: Grouping = 'crop',
  order: (dim: Dim, a: string, b: string) => number = (_d, a, b) => a.localeCompare(b, 'bg')): Pivot {
  const stageById = new Map(stages.map((s) => [s.id, s]))
  const colMap = new Map<string, PivotCol>()
  for (const x of lines) {
    const k = colKey(x.stageId, x.productId)
    if (!colMap.has(k)) colMap.set(k, { key: k, stageId: x.stageId, productId: x.productId, product: x.product, liquid: x.liquid })
  }
  const total = aggregate(lines, () => 'Общо', areaOf).get('Общо') ?? emptyRow('Общо')
  const [d1, d2] = dimsOf(grouping)
  const sorted = (m: Map<string, PivotRow>, d: Dim) => [...m.values()].sort((a, b) => order(d, a.key, b.key))
  const rows = sorted(aggregate(lines, (x) => dimVal(x, d1), areaOf), d1)
  if (d2) {
    const byKey = new Map<string, FertLine[]>()
    for (const x of lines) { const k = dimVal(x, d1); const a = byKey.get(k); if (a) a.push(x); else byKey.set(k, [x]) }
    for (const r of rows) r.children = sorted(aggregate(byKey.get(r.key) ?? [], (x) => dimVal(x, d2), areaOf), d2)
  }
  const ord = (id: number) => stageById.get(id)?.order ?? 999
  const cols = [...colMap.values()].sort((a, b) => ord(a.stageId) - ord(b.stageId) || a.stageId - b.stageId || a.product.localeCompare(b.product, 'bg'))
  const groups: PivotGroup[] = []
  for (const c of cols) {
    const last = groups[groups.length - 1]
    if (last && last.stage.id === c.stageId) last.cols.push(c)
    else groups.push({ stage: stageById.get(c.stageId) ?? { id: c.stageId, name: String(c.stageId), order: 999 }, cols: [c] })
  }
  return { groups, cols, rows, total }
}

const nf = (min: number, max: number) => {
  const f = new Intl.NumberFormat('en-US', { minimumFractionDigits: min, maximumFractionDigits: max })
  return { format: (v: number) => f.format(v).replace(/,/g, '\u00a0').replace('.', ',') }
}
const F_T = nf(1, 1), F_L = nf(0, 0), F_EUR = nf(2, 2), F_DA = nf(1, 1), F_DA_L = nf(2, 2)

/** т с 1 знак, л с 0 знака (десетична запетая) */
export const fmtQty = (v: number, liquid: boolean) => (liquid ? F_L : F_T).format(v)
export const fmtEur = (v: number) => F_EUR.format(v)
/** кг/дка с 1 знак, л/дка с 2 знака */
export const fmtPerDa = (v: number, liquid: boolean) => (liquid ? F_DA_L : F_DA).format(v)

/** числото в клетката според режима (за екрана и Excel); null = празно */
export function cellValue(c: PivotCell | undefined, liquid: boolean, mode: Mode): number | null {
  if (!c) return null
  if (mode === 'qty') return round(c.qty, liquid ? 0 : 1)
  if (mode === 'eur') return c.cost > 0 || c.missing === 0 ? round(c.cost, 2) : null
  if (!(c.treated > 0)) return null
  return round((liquid ? c.native : c.kg) / c.treated, liquid ? 2 : 1)
}

/** EUR/дка за реда; null при нулева площ или без нито една цена */
export function eurPerDa(r: PivotRow): number | null {
  if (!(r.area > 0)) return null
  if (r.cost === 0 && r.missing > 0) return null
  return round(r.cost / r.area, 2)
}

export function round(v: number, digits: number): number {
  const p = 10 ** digits
  return Math.round((v + Number.EPSILON) * p) / p
}

/** цена от избраната оферта (offer_line.is_preferred) */
export type SelPrice = { price: number; unit: 't' | 'kg' | 'l' }
/**
 * Стойност на ред от плана по избраната оферта – като в v_fert_cost (т → quantity_t, кг → quantity_kg,
 * л → само за течни). Без избрана оферта или с несъвместима мерна единица → null (не 0).
 */
export function fertCost(x: { qtyT: number; qtyKg: number; qtyNative: number; liquid: boolean }, p: SelPrice | undefined): number | null {
  if (!p) return null
  if (p.unit === 't') return round(x.qtyT * p.price, 2)
  if (p.unit === 'kg') return round(x.qtyKg * p.price, 2)
  return x.liquid ? round(x.qtyNative * p.price, 2) : null
}
