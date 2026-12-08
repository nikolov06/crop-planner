// Рекапитулация / заявка за семена: База → Култура → Сорт.
// Фирмата е само филтър: заявката се закръгля за База × Сорт, независимо на коя фирма са БЗС-тата.
// Закръгляне (по заданието):
//   - на ниво БЗС: торби с 1 знак, тонове с 2 знака (както се виждат в Планиране);
//   - Сорт × База: торбите се сумират и закръглят НАГОРЕ до цяла торба („за заявка“),
//     тоновете се сумират с 2 знака без закръгляне нагоре;
//   - по-горните нива сумират закръглените количества (не се закръгля отново);
//   - стойността се смята от количеството „за заявка“.
import { round1, round2, seedCost, type QtyUnit, type SeedPrice } from './seedcalc.ts'

export type RecapInput = {
  /** само за филтъра; не влияе на закръглянето */
  company: string
  base: string
  crop: string
  varietyId: string
  variety: string
  unit: QtyUnit
  area: number
  /** норма за претеглената средна (сем./дка или кг/дка); null = не участва */
  rate: number | null
  rateUnit: string
  /** количество на БЗС без и с презастъпване (сурово – закръгля се тук) */
  need: number | null
  withOverage: number | null
  /** какво липсва за количеството на БЗС (кълняемост, МХЗ, семена в торба) */
  missingWhat?: string[]
  /** технология на хибрида (от сорта) и планирана технология на БЗС */
  oil?: string | null
  herb?: string | null
  planned?: string | null
  /** селекционер на хибрида (от сорта) */
  breeder?: string | null
}
export type Qty = { packs: number; t: number }
export type RecapNode = {
  level: 'base' | 'breeder' | 'crop' | 'variety' | 'total'
  key: string
  label: string
  n: number
  area: number
  /** претеглена по площ норма (само на ниво култура и сорт) */
  avgRate: number | null
  rateUnit: string | null
  need: Qty
  withOverage: Qty
  order: Qty
  /** само на ниво сорт */
  unit?: QtyUnit
  price?: SeedPrice
  value: number | null
  /** има ред без цена или с несъвместима мерна единица */
  priceMissing: boolean
  unitMismatch: boolean
  /** БЗС без данни за количеството (не влизат в сумите) */
  missingQty: number
  missingWhat: string[]
  /** нито едно БЗС няма данни – количеството и стойността се показват празни, не 0 */
  noQty: boolean
  /** само на ниво сорт: тип масло и херб. технология на хибрида, планираните технологии на БЗС-тата */
  oil?: string | null
  herb?: string | null
  planned?: string[]
  breeder?: string | null
  /** само на ниво сорт: фирмите на БЗС-тата (за филтъра; не влияе на закръглянето) */
  companies?: string[]
  children: RecapNode[]
}

const zero = (): Qty => ({ packs: 0, t: 0 })
const add = (a: Qty, b: Qty): Qty => ({ packs: round1(a.packs + b.packs), t: round2(a.t + b.t) })
const perUnit = (u: QtyUnit, v: number): Qty => (u === 'packs' ? { packs: v, t: 0 } : { packs: 0, t: v })
/** количеството на БЗС, както се вижда в Планиране */
export const shown = (u: QtyUnit, v: number | null) => (v == null ? null : u === 'packs' ? round1(v) : round2(v))
/** за заявка от сумата за Сорт × База */
export const orderQty = (u: QtyUnit, sum: number) => (u === 'packs' ? Math.ceil(round1(sum)) : round2(sum))

function leaf(rows: RecapInput[], price: SeedPrice | undefined): RecapNode {
  const r0 = rows[0]
  const u = r0.unit
  let need = 0, ov = 0, area = 0, wSum = 0, wArea = 0, missingQty = 0
  const what = new Set<string>()
  for (const r of rows) {
    area += r.area
    const n = shown(u, r.need), w = shown(u, r.withOverage)
    if (n == null || w == null) { missingQty++; for (const x of r.missingWhat ?? []) what.add(x); continue }
    need += n; ov += w
    if (r.rate != null) { wSum += r.rate * r.area; wArea += r.area }
  }
  const ord = orderQty(u, ov)
  const noQty = missingQty === rows.length
  const cost = noQty ? { value: null, mismatch: false } : seedCost(ord, u, price)
  return {
    level: 'variety', key: r0.varietyId, label: r0.variety, n: rows.length, area,
    avgRate: wArea > 0 ? wSum / wArea : null, rateUnit: r0.rateUnit,
    need: perUnit(u, u === 'packs' ? round1(need) : round2(need)),
    withOverage: perUnit(u, u === 'packs' ? round1(ov) : round2(ov)),
    order: perUnit(u, ord), unit: u, price,
    value: cost.value == null ? null : round2(cost.value),
    priceMissing: !noQty && (!price || cost.value == null), unitMismatch: cost.mismatch, missingQty, missingWhat: [...what], noQty,
    oil: r0.oil ?? null, herb: r0.herb ?? null, breeder: r0.breeder ?? null,
    planned: [...new Set(rows.map((r) => r.planned).filter((x): x is string => !!x))].sort(),
    companies: [...new Set(rows.map((r) => r.company))].sort((a, b) => a.localeCompare(b, 'bg')),
    children: [],
  }
}

/** Подсуми по тип масло на хибрида в една култура на една база (Lin / HO / без тип) – от редовете Сорт × База. */
export type OilSubtotal = { oil: string | null; n: number; area: number; order: Qty; value: number | null; priceMissing: boolean; noQty: boolean }
export function oilSubtotals(crop: RecapNode): OilSubtotal[] {
  const m = new Map<string, OilSubtotal & { anyValue: boolean }>()
  for (const v of crop.children) {
    const k = v.oil ?? ''
    const x = m.get(k) ?? { oil: v.oil ?? null, n: 0, area: 0, order: zero(), value: 0, priceMissing: false, noQty: true, anyValue: false }
    x.n += v.n; x.area += v.area; x.order = add(x.order, v.order)
    if (!v.noQty) x.noQty = false
    if (v.value != null) { x.value = round2((x.value ?? 0) + v.value); x.anyValue = true }
    x.priceMissing ||= v.priceMissing
    m.set(k, x)
  }
  const rank = (o: string | null) => (o === 'Lin' ? 0 : o === 'HO' ? 1 : 2)
  return [...m.values()].sort((a, b) => rank(a.oil) - rank(b.oil)).map(({ anyValue, ...x }) => ({ ...x, value: anyValue ? x.value : null }))
}

function sumNodes(level: RecapNode['level'], key: string, label: string, kids: RecapNode[]): RecapNode {
  const node: RecapNode = {
    level, key, label, n: 0, area: 0, avgRate: null, rateUnit: null,
    need: zero(), withOverage: zero(), order: zero(), value: null, priceMissing: false, unitMismatch: false, missingQty: 0, missingWhat: [],
    noQty: kids.length > 0 && kids.every((k) => k.noQty), children: kids,
  }
  const what = new Set<string>()
  let value = 0, anyValue = false, wSum = 0, wArea = 0
  const units = new Set<string>()
  for (const c of kids) {
    node.n += c.n; node.area += c.area
    node.need = add(node.need, c.need); node.withOverage = add(node.withOverage, c.withOverage); node.order = add(node.order, c.order)
    if (c.value != null) { value += c.value; anyValue = true }
    node.priceMissing ||= c.priceMissing; node.unitMismatch ||= c.unitMismatch; node.missingQty += c.missingQty
    for (const x of c.missingWhat) what.add(x)
    if (c.avgRate != null && c.rateUnit) { wSum += c.avgRate * c.area; wArea += c.area; units.add(c.rateUnit) }
  }
  node.value = anyValue ? round2(value) : null
  node.missingWhat = [...what]
  // средна норма има смисъл само в една мерна единица (в рамките на култура)
  if (level === 'crop' && units.size === 1 && wArea > 0) { node.avgRate = wSum / wArea; node.rateUnit = [...units][0] }
  return node
}

const byLabel = (a: RecapNode, b: RecapNode) => a.label.localeCompare(b.label, 'bg')

/** prices: по variety_id (избраната оферта) */
export function buildSeedRecap(rows: RecapInput[], prices: Map<string, SeedPrice>): RecapNode {
  const group = <T,>(xs: T[], f: (x: T) => string) => {
    const m = new Map<string, T[]>()
    for (const x of xs) { const k = f(x); m.set(k, [...(m.get(k) ?? []), x]) }
    return m
  }
  const bases: RecapNode[] = []
  for (const [ba, baRows] of group(rows, (r) => r.base)) {
    const crops: RecapNode[] = []
    for (const [cr, crRows] of group(baRows, (r) => r.crop)) {
      const vars = [...group(crRows, (r) => r.varietyId).values()].map((vr) => leaf(vr, prices.get(vr[0].varietyId))).sort(byLabel)
      crops.push(sumNodes('crop', `${ba}|${cr}`, cr, vars))
    }
    bases.push(sumNodes('base', ba, ba, crops.sort(byLabel)))
  }
  return sumNodes('total', 'total', 'ОБЩО', bases.sort(byLabel))
}

/** Плосък лист „Заявка“: един ред за База × Сорт – същите числа като в дървото. */
/** need / withOverage / order са null, когато нито едно БЗС няма данни (не 0). */
export type OrderLine = {
  base: string; crop: string; variety: string; unit: QtyUnit; bzs: number; area: number
  need: number | null; withOverage: number | null; order: number | null
  supplier: string | null; price: SeedPrice | undefined; value: number | null; mismatch: boolean
  /** БЗС без данни и какво липсва */
  missing: number; missingWhat: string[]
  oil: string | null; herb: string | null; planned: string[]; breeder: string | null
}
export function orderLines(tree: RecapNode): OrderLine[] {
  const out: OrderLine[] = []
  for (const ba of tree.children) for (const cr of ba.children) for (const v of cr.children) {
    const u = v.unit ?? 'packs'
    const q = (x: Qty) => (v.noQty ? null : u === 'packs' ? x.packs : x.t)
    out.push({ base: ba.label, crop: cr.label, variety: v.label, unit: u, bzs: v.n, area: v.area, need: q(v.need), withOverage: q(v.withOverage), order: q(v.order),
      supplier: v.price?.supplier ?? null, price: v.price, value: v.value, mismatch: v.unitMismatch, missing: v.missingQty, missingWhat: v.missingWhat,
      oil: v.oil ?? null, herb: v.herb ?? null, planned: v.planned ?? [], breeder: v.breeder ?? null })
  }
  return out.sort((a, b) => a.base.localeCompare(b.base, 'bg') || (a.supplier ?? '').localeCompare(b.supplier ?? '', 'bg') || a.variety.localeCompare(b.variety, 'bg'))
}

/** Общо по култура (през всички бази) за листа „Заявка“: суми на редовете База × Сорт. */
export type CropTotal = {
  crop: string; unit: QtyUnit; bzs: number; area: number
  need: number | null; withOverage: number | null; order: number | null
  value: number | null
  /** има сорт без цена / в несъвместима мерна единица – стойността е непълна */
  valuePartial: boolean
  missing: number; missingWhat: string[]
}
export function cropTotals(lines: OrderLine[]): CropTotal[] {
  const m = new Map<string, CropTotal & { anyQty: boolean; anyValue: boolean }>()
  for (const l of lines) {
    const t = m.get(l.crop) ?? { crop: l.crop, unit: l.unit, bzs: 0, area: 0, need: 0, withOverage: 0, order: 0, value: 0, valuePartial: false, missing: 0, missingWhat: [], anyQty: false, anyValue: false }
    const r = t.unit === 'packs' ? round1 : round2
    t.bzs += l.bzs; t.area += l.area; t.missing += l.missing
    for (const x of l.missingWhat) if (!t.missingWhat.includes(x)) t.missingWhat.push(x)
    if (l.order != null) {
      t.anyQty = true
      t.need = r((t.need ?? 0) + (l.need ?? 0)); t.withOverage = r((t.withOverage ?? 0) + (l.withOverage ?? 0)); t.order = r((t.order ?? 0) + l.order)
      if (l.value != null && !l.mismatch) { t.anyValue = true; t.value = round2((t.value ?? 0) + l.value) } else t.valuePartial = true
    }
    m.set(l.crop, t)
  }
  return [...m.values()].sort((a, b) => a.crop.localeCompare(b.crop, 'bg')).map(({ anyQty, anyValue, ...t }) => ({
    ...t,
    need: anyQty ? t.need : null, withOverage: anyQty ? t.withOverage : null, order: anyQty ? t.order : null,
    value: anyValue ? t.value : null,
  }))
}

/** По селекционер (за преговори): сума на редовете Сорт × База – дка, за заявка (торби и т), стойност. */
export type BreederTotal = { breeder: string | null; varieties: number; bzs: number; area: number; order: Qty; value: number | null; priceMissing: boolean; missing: number }
export function breederTotals(tree: RecapNode): BreederTotal[] {
  const m = new Map<string, BreederTotal & { anyValue: boolean; vs: Set<string> }>()
  for (const ba of tree.children) for (const cr of ba.children) for (const v of cr.children) {
    const k = v.breeder ?? ''
    const x = m.get(k) ?? { breeder: v.breeder ?? null, varieties: 0, bzs: 0, area: 0, order: zero(), value: 0, priceMissing: false, missing: 0, anyValue: false, vs: new Set<string>() }
    x.vs.add(v.key); x.bzs += v.n; x.area += v.area; x.order = add(x.order, v.order); x.missing += v.missingQty
    if (v.value != null) { x.value = round2((x.value ?? 0) + v.value); x.anyValue = true }
    x.priceMissing ||= v.priceMissing
    m.set(k, x)
  }
  return [...m.values()]
    .sort((a, b) => (a.breeder == null ? 1 : 0) - (b.breeder == null ? 1 : 0) || (a.breeder ?? '').localeCompare(b.breeder ?? '', 'bg'))
    .map(({ anyValue, vs, ...x }) => ({ ...x, varieties: vs.size, value: anyValue ? x.value : null }))
}

/** Групиране на рекапитулацията на екрана. Заявката винаги се закръгля за Сорт × База. */
export type RecapGroup = 'base' | 'breeder' | 'breeder_base'
export const RECAP_GROUPS: { value: RecapGroup; label: string }[] = [
  { value: 'base', label: 'База' },
  { value: 'breeder', label: 'Селекционер' },
  { value: 'breeder_base', label: 'Селекционер → База' },
]
const NO_BREEDER = '— без селекционер'
const byLabelNoneLast = (a: RecapNode, b: RecapNode) => (a.label === NO_BREEDER ? 1 : 0) - (b.label === NO_BREEDER ? 1 : 0) || a.label.localeCompare(b.label, 'bg')

/** Един сорт през няколко бази: сума на редовете Сорт × База (всеки е закръглен поотделно), без да се закръгля пак. */
function mergeVariety(key: string, leaves: RecapNode[]): RecapNode {
  const v0 = leaves[0]
  const n = sumNodes('variety', key, v0.label, leaves)
  let wSum = 0, wArea = 0
  for (const l of leaves) if (l.avgRate != null) { wSum += l.avgRate * l.area; wArea += l.area }
  return {
    ...n, children: [], unit: v0.unit, price: v0.price, rateUnit: v0.rateUnit, avgRate: wArea > 0 ? wSum / wArea : null,
    oil: v0.oil ?? null, herb: v0.herb ?? null, breeder: v0.breeder ?? null,
    planned: [...new Set(leaves.flatMap((l) => l.planned ?? []))].sort(),
    companies: [...new Set(leaves.flatMap((l) => l.companies ?? []))].sort((a, b) => a.localeCompare(b, 'bg')),
  }
}

/** Селекционер → Култура → Сорт (сортът сумира базите) или Селекционер → База → Култура → Сорт. */
export function buildSeedRecapByBreeder(rows: RecapInput[], prices: Map<string, SeedPrice>, withBase: boolean): RecapNode {
  const group = <T,>(xs: T[], f: (x: T) => string) => {
    const m = new Map<string, T[]>()
    for (const x of xs) { const k = f(x); m.set(k, [...(m.get(k) ?? []), x]) }
    return m
  }
  const crops = (prefix: string, rs: RecapInput[], perBase: boolean): RecapNode[] => {
    const out: RecapNode[] = []
    for (const [cr, crRows] of group(rs, (r) => r.crop)) {
      const vars = [...group(crRows, (r) => r.varietyId).values()].map((vr) => {
        const leaves = [...group(vr, (r) => r.base).values()].map((b) => leaf(b, prices.get(b[0].varietyId)))
        return perBase ? leaves[0] : mergeVariety(vr[0].varietyId, leaves)
      }).sort(byLabel)
      out.push(sumNodes('crop', `${prefix}|${cr}`, cr, vars))
    }
    return out.sort(byLabel)
  }
  const top: RecapNode[] = []
  for (const [br, brRows] of group(rows, (r) => r.breeder ?? NO_BREEDER)) {
    const kids = withBase
      ? [...group(brRows, (r) => r.base).entries()].map(([ba, baRows]) => sumNodes('base', `${br}|${ba}`, ba, crops(`${br}|${ba}`, baRows, true))).sort(byLabel)
      : crops(br, brRows, false)
    top.push(sumNodes('breeder', br, br, kids))
  }
  return sumNodes('total', 'total', 'ОБЩО', top.sort(byLabelNoneLast))
}
