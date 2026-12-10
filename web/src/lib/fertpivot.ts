// Торове → Рекапитулация „По култури и етапи“ (pivot): редове = култури, колони = етап → продукт.
// Чисти функции (тестове в fertpivot.test.ts); зареждането и екранът са в pages/FertRecapPivot.tsx.
//
// - Площ на културата = засятата площ на БЗС с поне един ред в плана за торене (всяко БЗС веднъж).
// - Клетка = количеството на продукта за културата в етапа, в мерната единица на продукта: твърд → т, течен → л.
// - „Общо“ на реда: т и л поотделно (не се събират), EUR и EUR/дка. EUR е само по избраната оферта; ред без цена
//   не се брои като 0 – брои се в `missing` (екранът показва жълт маркер).
// - Показват се само етапите и продуктите, които реално са в плана (след филтрите).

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
export type PivotRow = { crop: string; area: number; plantings: number; cells: Map<string, PivotCell>; t: number; l: number; hasT: boolean; hasL: boolean; cost: number; missing: number }
export type Pivot = { groups: PivotGroup[]; cols: PivotCol[]; rows: PivotRow[]; total: PivotRow }
export type Mode = 'qty' | 'eur' | 'perda'

export const colKey = (stageId: number, productId: string) => `${stageId}|${productId}`

const emptyRow = (crop: string): PivotRow => ({ crop, area: 0, plantings: 0, cells: new Map(), t: 0, l: 0, hasT: false, hasL: false, cost: 0, missing: 0 })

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

/**
 * @param areaOf засятата площ на БЗС (без нея – най-голямата третирана площ от редовете му)
 * @param cropOrder подреждане на културите (по подразбиране – по име, български)
 */
export function buildPivot(lines: FertLine[], stages: Stage[], areaOf: (plantingId: string) => number | null | undefined,
  cropOrder: (a: string, b: string) => number = (a, b) => a.localeCompare(b, 'bg')): Pivot {
  const stageById = new Map(stages.map((s) => [s.id, s]))
  const colMap = new Map<string, PivotCol>()
  const rows = new Map<string, PivotRow>()
  const total = emptyRow('Общо')
  // площ: всяко БЗС веднъж – в своята култура и в общото
  const seen = new Map<string, { crop: string; treated: number }>()
  for (const x of lines) {
    const k = colKey(x.stageId, x.productId)
    if (!colMap.has(k)) colMap.set(k, { key: k, stageId: x.stageId, productId: x.productId, product: x.product, liquid: x.liquid })
    const row = rows.get(x.crop) ?? emptyRow(x.crop)
    rows.set(x.crop, row)
    add(row, k, x)
    add(total, k, x)
    const s = seen.get(x.plantingId)
    if (!s) seen.set(x.plantingId, { crop: x.crop, treated: x.treated })
    else s.treated = Math.max(s.treated, x.treated)
  }
  for (const [pid, s] of seen) {
    const a = areaOf(pid)
    const area = a != null && Number.isFinite(a) && a > 0 ? a : s.treated
    const row = rows.get(s.crop)!
    row.area += area; row.plantings += 1
    total.area += area; total.plantings += 1
  }
  const order = (id: number) => stageById.get(id)?.order ?? 999
  const cols = [...colMap.values()].sort((a, b) => order(a.stageId) - order(b.stageId) || a.stageId - b.stageId || a.product.localeCompare(b.product, 'bg'))
  const groups: PivotGroup[] = []
  for (const c of cols) {
    const last = groups[groups.length - 1]
    if (last && last.stage.id === c.stageId) last.cols.push(c)
    else groups.push({ stage: stageById.get(c.stageId) ?? { id: c.stageId, name: String(c.stageId), order: 999 }, cols: [c] })
  }
  return { groups, cols, rows: [...rows.values()].sort((a, b) => cropOrder(a.crop, b.crop)), total }
}

// хилядите винаги с интервал (като fmtDka; bg-BG не групира 4-цифрените), десетична запетая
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
