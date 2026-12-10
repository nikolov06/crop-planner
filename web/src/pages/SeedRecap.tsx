import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { cropLabel } from '../lib/format'
import { useTable } from '../lib/tablehead'
import { EMPTY as EMPTY_V, isActive, type ColDef, type TableState } from '../lib/tablefilter'
import { OVERAGE_MODE_LABEL, type Crop, type OverageMode, type SeedPrice } from '../lib/seedcalc'
import { loadSeasons, loadSeedData, rateForAvg, rateUnitOf, seedLine, type Planting, type Season, type SeedLine } from '../lib/seeddata'
import { RECAP_GROUPS, breederTotals, buildSeedRecap, buildSeedRecapByBreeder, cropTotals, oilSubtotals, orderLines, type BreederTotal, type Qty, type RecapGroup, type RecapInput, type RecapNode } from '../lib/seedrecap'

const GROUP_KEY = 'crop-planner.seedrecap.group.v1'
const loadGroup = (): RecapGroup => { try { const v = localStorage.getItem(GROUP_KEY); return RECAP_GROUPS.some((g) => g.value === v) ? (v as RecapGroup) : 'base' } catch { return 'base' } }
import { herbLabel, planMatch } from '../lib/seedtech'
import { bold, downloadXlsxBook, red, type Cell } from '../lib/xlsx'

// Рекапитулация / заявка за семена: База → Култура → Сорт (фирмата е филтър – заявката е по база).
// Торбите: сума на БЗС с 1 знак (с презастъпване) → нагоре до цяла торба за Сорт × База.
// Тонове: сума с 2 знака. Стойност от „За заявка“; по-горните нива сумират закръглените.

const nf = (d: number) => new Intl.NumberFormat('bg-BG', { minimumFractionDigits: d, maximumFractionDigits: d })
const NF = [nf(0), nf(1), nf(2)]
const fmtN = (v: number | null | undefined, d: 0 | 1 | 2) => (v == null ? '' : NF[d].format(v))
const UNIT_TEXT: Record<SeedPrice['unit'], string> = { pack: 'торба', t: 'т', kg: 'кг' }

/** количество, което може да е и в торби, и в т (на ниво база/общо) */
function QtyText({ q, packsDigits }: { q: Qty; packsDigits: 0 | 1 }) {
  const parts: string[] = []
  if (q.packs) parts.push(`${fmtN(q.packs, packsDigits)} торби`)
  if (q.t) parts.push(`${fmtN(q.t, 2)} т`)
  return <>{parts.join(' · ')}</>
}

type Row = { p: Planting; crop: Crop; line: SeedLine; variety: string; oil: string | null; herb: string | null; breeder: string | null }
/** ред на заявката Сорт × База (листо на дървото по база) – филтрите и сортирането са на това ниво */
type Leaf = { base: string; crop: string; v: RecapNode }
const visKey = (base: string, varietyId: string) => `${base}\u0001${varietyId}`

/** червен маркер „липсват данни“ (какво точно – в подсказката) */
function Missing({ n, total, what }: { n: number; total?: number; what: string[] }) {
  const all = total == null || n >= total
  const title = `${all ? 'Няма данни' : `${n} БЗС без данни`}${what.length ? ` (${what.join(', ')})` : ''} – въведи ги в Планиране семена, в сорта или партидата. Тези БЗС не влизат в количеството.`
  return <span className="chip err" style={{ marginLeft: 6 }} title={title}>{all ? 'липсват данни' : `${n} БЗС без данни`}</span>
}
const missText = (n: number, what: string[]) => (n ? `липсват данни: ${n} БЗС${what.length ? ` (${what.join(', ')})` : ''}` : null)

export default function SeedRecap() {
  const [seasons, setSeasons] = useState<Season[]>([])
  const [seasonId, setSeasonId] = useState<number | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [prices, setPrices] = useState<Map<string, SeedPrice>>(new Map())
  const [noSeed, setNoSeed] = useState(0)
  const [ovMode, setOvMode] = useState<OverageMode>('crop')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [grp, setGrp] = useState<RecapGroup>(loadGroup)
  useEffect(() => { try { localStorage.setItem(GROUP_KEY, grp) } catch { /* без localStorage */ } }, [grp])

  useEffect(() => {
    loadSeasons().then((s) => {
      setSeasons(s)
      setSeasonId(s.find((x) => x.is_current)?.season_id ?? s[0]?.season_id ?? null)
    }).catch((e) => setError((e as Error).message))
  }, [])

  useEffect(() => {
    if (seasonId == null) return
    let off = false
    setLoading(true)
    loadSeedData(seasonId).then((d) => {
      if (off) return
      const cropById = new Map(d.crops.map((c) => [c.crop_id, c]))
      const varById = new Map(d.varieties.map((v) => [v.variety_id, v]))
      const batchById = new Map(d.batches.map((b) => [b.batch_id, b]))
      const plById = new Map(d.plantings.map((p) => [p.planting_id, p]))
      const brName = new Map(d.breeders.map((b) => [b.breeder_id, b.name]))
      const out: Row[] = []
      const withSeed = new Set<string>()
      for (const ps of d.pseeds) {
        const p = plById.get(ps.planting_id); const crop = p ? cropById.get(p.crop_id) : undefined
        if (!p || !crop) continue
        withSeed.add(p.planting_id)
        const line = seedLine(crop, ps, ps.batch_id ? batchById.get(ps.batch_id) : undefined, varById.get(ps.variety_id), d.prices.get(ps.variety_id), p.work_field, p.overage_mode)
        const v = varById.get(ps.variety_id)
        out.push({ p, crop, line, variety: v?.name ?? '—', oil: v?.oil_type ?? null, herb: v?.herbicide_tech ?? null, breeder: v?.breeder_id != null ? brName.get(v.breeder_id) ?? null : null })
      }
      setRows(out); setPrices(d.prices); setOvMode(d.overage.modeFor(d.plantings[0]?.organization_id)); setNoSeed(d.plantings.filter((p) => !withSeed.has(p.planting_id)).length); setError(null)
    }).catch((e) => { if (!off) setError((e as Error).message) }).finally(() => { if (!off) setLoading(false) })
    return () => { off = true }
  }, [seasonId])

  const allInputs: RecapInput[] = useMemo(() => rows.map((r) => ({
    company: r.p.company_name ?? '—', base: r.p.farm_base_name ?? '— без база', crop: r.p.crop_name,
    varietyId: r.line.ps.variety_id, variety: r.variety, unit: r.line.unit,
    area: Number(r.line.ps.area_da), rate: rateForAvg(r.crop, r.line), rateUnit: rateUnitOf(r.crop),
    need: r.line.need, withOverage: r.line.withOverage, missingWhat: r.line.calc.missingWhat,
    oil: r.oil, herb: r.herb, planned: r.p.planned_oil_type ?? null, breeder: r.breeder,
  })), [rows])
  // филтър по фирма: стеснява БЗС-тата – торбите се смятат и закръглят нагоре само за БЗС на избраните фирми.
  // Другите филтри (база, култура, сорт, селекционер, масло, технология, числата) са на ниво ред Сорт × База.
  const byCompanyF = (st: TableState) => {
    const f = st.filters.company
    if (!isActive(f) || !f.vals) return (_c: string) => true
    const want = new Set(f.vals)
    return (c: string) => want.has(c.trim() === '' ? EMPTY_V : c)
  }
  const leavesOf = (ins: RecapInput[]): Leaf[] => buildSeedRecap(ins, prices).children.flatMap((b) => b.children.flatMap((c) => c.children.map((v) => ({ base: b.label, crop: c.label, v }))))
  const leavesAll = useMemo(() => leavesOf(allInputs), [allInputs, prices]) // eslint-disable-line react-hooks/exhaustive-deps
  const leavesFor = useCallback((st: TableState) => {
    const ok = byCompanyF(st)
    const ins = allInputs.filter((i) => ok(i.company))
    return ins.length === allInputs.length ? leavesAll : leavesOf(ins)
  }, [allInputs, leavesAll]) // eslint-disable-line react-hooks/exhaustive-deps
  const optionLeaves = useCallback((key: string, st: TableState) => (key === 'company' ? leavesAll : leavesFor(st)), [leavesAll, leavesFor])
  const cols = useMemo<ColDef<Leaf>[]>(() => {
    const q = (f: (v: RecapNode) => Qty) => (l: Leaf) => (l.v.noQty ? null : l.v.unit === 'packs' ? f(l.v).packs : f(l.v).t)
    return [
      { key: 'base', label: 'База', kind: 'text', get: (l) => l.base },
      { key: 'crop', label: 'Култура', kind: 'text', get: (l) => l.crop, fmt: cropLabel },
      { key: 'variety', label: 'Сорт', kind: 'text', get: (l) => l.v.label },
      { key: 'breeder', label: 'Селекционер', kind: 'text', get: (l) => l.v.breeder ?? null },
      { key: 'oil', label: 'Масло', kind: 'text', get: (l) => l.v.oil ?? null },
      { key: 'herb', label: 'Херб. техн.', kind: 'text', get: (l) => herbLabel(l.v.herb) },
      { key: 'company', label: 'Фирми', kind: 'text', get: (l) => l.v.companies ?? [] },
      { key: 'n', label: 'БЗС', kind: 'num', get: (l) => l.v.n },
      { key: 'area', label: 'дка', kind: 'num', get: (l) => l.v.area },
      { key: 'rate', label: 'Ср. норма', kind: 'num', get: (l) => l.v.avgRate },
      { key: 'need', label: 'Нужда', kind: 'num', get: q((v) => v.need) },
      { key: 'ov', label: 'С презастъпване', kind: 'num', get: q((v) => v.withOverage) },
      { key: 'order', label: 'За заявка', kind: 'num', get: q((v) => v.order) },
      { key: 'supplier', label: 'Доставчик', kind: 'text', get: (l) => l.v.price?.supplier ?? null },
      { key: 'price', label: 'Цена', kind: 'num', get: (l) => l.v.price?.price ?? null },
      { key: 'value', label: 'Стойност EUR', kind: 'num', get: (l) => (l.v.unitMismatch ? null : l.v.value) },
      { key: 'perda', label: 'EUR/дка', kind: 'num', get: (l) => (l.v.value != null && l.v.area > 0 && !l.v.priceMissing ? l.v.value / l.v.area : null) },
    ]
  }, [])
  const tbl = useTable('seedrecap', cols, leavesFor, { optionRows: optionLeaves })
  const visible = useMemo(() => new Set(tbl.view.map((l) => visKey(l.base, l.v.key))), [tbl.view])
  const companyOk = useMemo(() => byCompanyF(tbl.state), [tbl.state]) // eslint-disable-line react-hooks/exhaustive-deps
  const inputs = useMemo(() => allInputs.filter((i) => companyOk(i.company) && visible.has(visKey(i.base, i.varietyId))), [allInputs, visible, companyOk])
  const filtered = useMemo(() => rows.filter((r) => companyOk(r.p.company_name ?? '—') && visible.has(visKey(r.p.farm_base_name ?? '— без база', r.line.ps.variety_id))), [rows, visible, companyOk])
  const tree = useMemo(() => buildSeedRecap(inputs, prices), [inputs, prices])
  const byBreeder = useMemo(() => breederTotals(tree), [tree])
  // сортиране на ниво сорт: групите (база, култура, селекционер) остават по азбуката, сортовете в тях – по избраната колона
  const sorted = tbl.state.sort != null
  const rank = useMemo(() => {
    const m = new Map<string, number>()
    tbl.view.forEach((l, i) => { const k = visKey(l.base, l.v.key); if (!m.has(k)) m.set(k, i); if (!m.has(l.v.key)) m.set(l.v.key, i) })
    return m
  }, [tbl.view])
  const resort = (n: RecapNode, base: string | null): RecapNode => {
    if (n.level === 'variety') return n
    const b = n.level === 'base' ? n.label : base
    const kids = n.children.map((c) => resort(c, b))
    const r = (x: RecapNode) => rank.get(b != null ? visKey(b, x.key) : x.key) ?? 0
    if (kids[0]?.level === 'variety') kids.sort((x, y) => r(x) - r(y))
    return { ...n, children: kids }
  }
  // на екрана: по база (заявката) или по селекционер; Excel „Заявка“ и сумите са винаги от дървото по база
  const shownTree = useMemo(() => {
    const t = grp === 'base' ? tree : buildSeedRecapByBreeder(inputs, prices, grp === 'breeder_base')
    return sorted ? resort(t, null) : t
  }, [grp, tree, inputs, prices, sorted, rank]) // eslint-disable-line react-hooks/exhaustive-deps

  // по селекционер / по фирма: от видимите редове на заявката, със свои филтри по колони
  const brCols = useMemo<ColDef<BreederTotal>[]>(() => [
    { key: 'breeder', label: 'Селекционер', kind: 'text', get: (b) => b.breeder },
    { key: 'varieties', label: 'Сортове', kind: 'num', get: (b) => b.varieties },
    { key: 'bzs', label: 'БЗС', kind: 'num', get: (b) => b.bzs },
    { key: 'area', label: 'дка', kind: 'num', get: (b) => b.area },
    { key: 'order', label: 'За заявка', kind: 'num', get: (b) => b.order.packs || b.order.t || null },
    { key: 'value', label: 'Стойност EUR', kind: 'num', get: (b) => b.value },
    { key: 'perda', label: 'EUR/дка', kind: 'num', get: (b) => (b.value != null && !b.priceMissing && b.area > 0 ? b.value / b.area : null) },
  ], [])
  const brT = useTable('seedrecap.breeder', brCols, byBreeder)

  // по фирма – само за информация (заявката е по база, затова тук няма „За заявка“).
  // Стойност = „С презастъпване“ на БЗС × цената на избраната оферта (без закръгляне до торба).
  const byCompany = useMemo(() => {
    type C = { n: number; area: number; need: Qty; ov: Qty; value: number; anyValue: boolean; noPrice: number; missing: number; what: Set<string> }
    const m = new Map<string, C>()
    for (const r of filtered) {
      const k = r.p.company_name ?? '—'
      const x = m.get(k) ?? { n: 0, area: 0, need: { packs: 0, t: 0 }, ov: { packs: 0, t: 0 }, value: 0, anyValue: false, noPrice: 0, missing: 0, what: new Set<string>() }
      x.n++; x.area += Number(r.line.ps.area_da)
      const key = r.line.unit === 'packs' ? 'packs' : 't'
      if (r.line.withOverage == null) { x.missing++; for (const w of r.line.calc.missingWhat) x.what.add(w) }
      else {
        x.need[key] += r.line.need ?? 0; x.ov[key] += r.line.withOverage
        if (r.line.value != null) { x.value += r.line.value; x.anyValue = true } else x.noPrice++
      }
      m.set(k, x)
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'bg'))
  }, [filtered])
  type CRow = (typeof byCompany)[number]
  const coCols = useMemo<ColDef<CRow>[]>(() => [
    { key: 'name', label: 'Фирма', kind: 'text', get: ([k]) => k },
    { key: 'n', label: 'Редове', kind: 'num', get: ([, x]) => x.n },
    { key: 'area', label: 'дка', kind: 'num', get: ([, x]) => x.area },
    { key: 'need', label: 'Нужда', kind: 'num', get: ([, x]) => x.need.packs || x.need.t || null },
    { key: 'ov', label: 'С презастъпване', kind: 'num', get: ([, x]) => x.ov.packs || x.ov.t || null },
    { key: 'value', label: 'Стойност EUR', kind: 'num', get: ([, x]) => (x.anyValue ? x.value : null) },
    { key: 'perda', label: 'EUR/дка', kind: 'num', get: ([, x]) => (x.anyValue && !x.noPrice && !x.missing && x.area > 0 ? x.value / x.area : null) },
  ], [])
  const coT = useTable('seedrecap.company', coCols, byCompany)

  const seasonLabel = seasons.find((s) => s.season_id === seasonId)?.label ?? ''
  const toggle = (k: string) => setClosed((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })

  function exportXlsx() {
    const ol = orderLines(tree)
    if (sorted) {
      const lr = new Map<string, number>()
      tbl.view.forEach((l, i) => { const k = visKey(l.base, l.v.label); if (!lr.has(k)) lr.set(k, i) })
      ol.sort((a, b) => (lr.get(visKey(a.base, a.variety)) ?? 0) - (lr.get(visKey(b.base, b.variety)) ?? 0))
    }
    const unitText = (u: string) => (u === 'packs' ? 'торби' : 'т')
    // празно + червено вместо 0, когато нито едно БЗС няма данни
    const qty = (v: number | null, n: number): Cell => (v == null && n ? red('липсват данни') : v)
    const order: Cell[][] = ol.map((l) => [l.base, l.crop, l.variety, l.breeder, l.oil, herbLabel(l.herb), l.planned.join(', ') || null, unitText(l.unit), l.bzs, Math.round(l.area * 100) / 100,
      qty(l.need, l.missing), qty(l.withOverage, l.missing), qty(l.order, l.missing), l.supplier, l.price?.price ?? null, l.price ? UNIT_TEXT[l.price.unit] : null, l.mismatch ? null : l.value,
      l.missing ? red(missText(l.missing, l.missingWhat)) : null])
    const totals = cropTotals(ol)
    if (totals.length) order.push([])
    for (const t of totals) {
      const b = (v: number | null): Cell => (v == null ? (t.missing ? red('липсват данни') : null) : bold(v))
      order.push([bold('Общо'), bold(t.crop), null, null, null, null, null, unitText(t.unit), bold(t.bzs), bold(Math.round(t.area * 100) / 100),
        b(t.need), b(t.withOverage), b(t.order), null, null, null, t.value == null ? null : bold(t.value),
        t.missing ? red(missText(t.missing, t.missingWhat)) : t.valuePartial ? 'стойността е непълна (сорт без избрана оферта)' : null])
    }
    const detail: Cell[][] = filtered
      .slice().sort((a, b) => (a.p.farm_base_name ?? '').localeCompare(b.p.farm_base_name ?? '', 'bg') || a.p.crop_name.localeCompare(b.p.crop_name, 'bg') || a.variety.localeCompare(b.variety, 'bg') || a.p.field_name.localeCompare(b.p.field_name, 'bg'))
      .map((r) => [r.p.farm_base_name, r.p.company_name, r.p.crop_name, r.variety, r.breeder,
        r.p.planned_oil_type ?? null, planMatch(r.p.planned_oil_type, r.oil) === 'mismatch' ? red(r.oil ?? '') : r.oil, herbLabel(r.herb), r.line.ps.addon ?? null, r.p.field_name, Number(r.line.ps.area_da),
        rateForAvg(r.crop, r.line), rateUnitOf(r.crop), r.line.calc.overagePct,
        r.line.need ?? (r.line.calc.missing ? red('липсват данни') : null), r.line.withOverage ?? (r.line.calc.missing ? red('липсват данни') : null), r.line.unit === 'packs' ? 'торби' : 'т',
        r.line.price?.supplier ?? null, r.line.price?.price ?? null, r.line.price ? UNIT_TEXT[r.line.price.unit] : null, r.line.value,
        r.line.calc.missing ? red(`липсват данни${r.line.calc.missingWhat.length ? `: ${r.line.calc.missingWhat.join(', ')}` : ''}`) : null])
    const byBr: Cell[][] = brT.view.map((b) => [b.breeder ?? '— без селекционер', b.varieties, b.bzs, Math.round(b.area * 100) / 100,
      b.order.packs || null, b.order.t || null, b.value, [b.priceMissing ? 'стойността е непълна (сорт без избрана оферта)' : '', b.missing ? `${b.missing} БЗС: липсват данни` : ''].filter(Boolean).join('; ') || null])
    const ovHead = bold(`Сезон ${seasonLabel} · Преразход: ${OVERAGE_MODE_LABEL[ovMode]}`)
    downloadXlsxBook(`заявка_семена_${seasonLabel.replace('/', '-')}.xlsx`, [
      { name: 'Заявка', headRows: [[ovHead]], headers: ['База', 'Култура', 'Сорт / хибрид', 'Селекционер', 'Тип масло', 'Херб. техн.', 'Планирана техн. (БЗС)', 'Мерна ед.', 'БЗС', 'дка', 'Нужда', 'С презастъпване', 'За заявка', 'Доставчик', 'Цена EUR без ДДС', 'Ед. цена', 'Стойност EUR', 'Забележка'], rows: order },
      { name: 'По селекционер', headRows: [[ovHead]], headers: ['Селекционер', 'Сортове', 'БЗС', 'дка', 'За заявка, торби', 'За заявка, т', 'Стойност EUR', 'Забележка'], rows: byBr },
      { name: 'Детайл по БЗС', headRows: [[ovHead]], headers: ['База', 'Фирма', 'Култура', 'Сорт / хибрид', 'Селекционер', 'Планирана технология', 'Тип масло (хибрид)', 'Херб. техн. (хибрид)', 'Добавка', 'БЗС', 'дка', 'Норма', 'Ед. норма', '% Презастъпване', 'Нужда', 'С презастъпване', 'Мерна ед.', 'Доставчик', 'Цена EUR без ДДС', 'Ед. цена', 'Стойност EUR', 'Забележка'], rows: detail },
    ])
  }

  const valueCell = (n: RecapNode) => (
    <td className="num">{n.value != null ? fmtN(n.value, 2) : ''}{n.priceMissing && <span className="chip warn" style={{ marginLeft: 4 }} title={n.unitMismatch ? 'Има цена в несъвместима мерна единица (торба ↔ маса)' : 'Има сорт без избрана оферта – стойността е непълна'}>{n.value != null ? '+ ?' : '—'}</span>}</td>
  )
  const perDa = (n: RecapNode) => <td className="num">{n.value != null && n.area > 0 && !n.priceMissing ? fmtN(n.value / n.area, 2) : ''}</td>

  const renderVariety = (v: RecapNode) => {
    const packs = v.unit === 'packs'
    const q = (x: Qty) => (packs ? x.packs : x.t)
    return (
      <tr key={v.key + v.label}>
        <td style={{ paddingLeft: 40 }}>{v.label}{v.missingQty > 0 && <Missing n={v.missingQty} total={v.n} what={v.missingWhat} />}</td>
        <td>{v.breeder ?? ''}</td><td>{v.oil ?? ''}</td><td>{herbLabel(v.herb) ?? ''}</td>
        <td className="muted" style={{ fontSize: 12 }}>{(v.companies ?? []).join(', ')}</td>
        <td className="num">{v.n}</td>
        <td className="num">{fmtN(v.area, 0)}</td>
        <td className="num">{v.avgRate != null ? <>{fmtN(v.avgRate, v.rateUnit === 'кг/дка' ? 1 : 0)}<span className="muted"> {v.rateUnit}</span></> : ''}</td>
        <td className="num">{v.noQty ? '' : fmtN(q(v.need), packs ? 1 : 2)}</td>
        <td className="num">{v.noQty ? '' : fmtN(q(v.withOverage), packs ? 1 : 2)}</td>
        <td className="num">{v.noQty ? <Missing n={v.missingQty} what={v.missingWhat} /> : <><strong>{fmtN(q(v.order), packs ? 0 : 2)}</strong><span className="muted"> {packs ? 'торби' : 'т'}</span></>}</td>
        <td>{v.price ? <span title={v.price.own ? 'вътрешна цена' : undefined}>{v.price.supplier}</span> : <span className="chip warn" title="Няма избрана оферта (Планиране семена → Оферти)">няма избрана оферта</span>}</td>
        <td className="num">{v.price ? `${fmtN(v.price.price, 2)} /${UNIT_TEXT[v.price.unit]}` : '—'}</td>
        {v.unitMismatch ? <td className="num"><span className="chip warn" title="Цената е за торба, а количеството е в т (или обратно)">мерна единица</span></td> : <td className="num">{v.value != null ? fmtN(v.value, 2) : v.noQty ? '' : '—'}</td>}
        {perDa(v)}
      </tr>
    )
  }
  // подсуми по тип масло на хибрида (само за култура с попълнен тип масло)
  const oilRows = (c: RecapNode) => {
    if (!c.children.some((v) => v.oil)) return null
    return oilSubtotals(c).map((x) => (
      <tr key={`oil|${c.key}|${x.oil ?? ''}`} className="lvl-sub">
        <td style={{ paddingLeft: 40 }}><em>Общо {x.oil ?? 'без тип масло'}</em></td>
        <td /><td /><td /><td />
        <td className="num">{x.n}</td>
        <td className="num">{fmtN(x.area, 0)}</td>
        <td /><td /><td />
        <td className="num">{x.noQty ? '' : <><strong>{fmtN(x.order.packs || x.order.t, x.order.packs ? 0 : 2)}</strong><span className="muted"> {x.order.packs ? 'торби' : 'т'}</span></>}</td>
        <td /><td />
        <td className="num">{x.value != null ? fmtN(x.value, 2) : ''}{x.priceMissing && <span className="chip warn" style={{ marginLeft: 4 }} title="Има хибрид без избрана оферта – стойността е непълна">{x.value != null ? '+ ?' : '—'}</span>}</td>
        <td className="num">{x.value != null && !x.priceMissing && x.area > 0 ? fmtN(x.value / x.area, 2) : ''}</td>
      </tr>
    ))
  }
  // възел на дървото: група (база / селекционер / култура) или сорт
  const renderNode = (n: RecapNode, depth: number): React.ReactNode => {
    if (n.level === 'variety') return renderVariety(n)
    const open = !closed.has(n.level + n.key)
    return (
      <Fragment key={n.level + n.key}>
        {groupRow(n, depth === 0 ? 'lvl-base' : 'lvl-crop', 8 + depth * 14)}
        {open && n.children.map((c) => renderNode(c, depth + 1))}
        {open && n.level === 'crop' && oilRows(n)}
      </Fragment>
    )
  }
  const groupRow = (n: RecapNode, cls: string, indent: number, extra?: React.ReactNode) => (
    <tr key={n.level + n.key} className={cls} onClick={() => toggle(n.level + n.key)} style={{ cursor: 'pointer' }}>
      <td style={{ paddingLeft: indent }}>{closed.has(n.level + n.key) ? '▸' : '▾'} {n.level === 'crop' ? cropLabel(n.label) : n.label}{extra}{n.missingQty > 0 && <Missing n={n.missingQty} total={n.n} what={n.missingWhat} />}</td>
      <td /><td /><td /><td />
      <td className="num">{n.n}</td>
      <td className="num">{fmtN(n.area, 0)}</td>
      <td className="num">{n.avgRate != null ? <>{fmtN(n.avgRate, n.rateUnit === 'кг/дка' ? 1 : 0)}<span className="muted"> {n.rateUnit}</span></> : ''}</td>
      <td className="num"><QtyText q={n.need} packsDigits={1} /></td>
      <td className="num"><QtyText q={n.withOverage} packsDigits={1} /></td>
      <td className="num"><strong><QtyText q={n.order} packsDigits={0} /></strong></td>
      <td /><td />
      {valueCell(n)}
      {perDa(n)}
    </tr>
  )

  return (
    <>
      <div className="page-head">
        <h1>Планиране семена → Рекапитулация</h1>
        <span className="muted">{loading ? 'Зареждане…' : `${tree.n} реда семена · ${fmtN(tree.area, 0)} дка · преразход ${OVERAGE_MODE_LABEL[ovMode].toLowerCase()}${noSeed ? ` · ${noSeed} БЗС без сорт (не влизат)` : ''}`}</span>
      </div>
      {error && <div className="banner err" role="alert">Грешка: {error}</div>}

      <div className="filters">
        <label className="field">Сезон
          <select className="input" value={seasonId ?? ''} onChange={(e) => setSeasonId(Number(e.target.value))}>
            {seasons.map((s) => <option key={s.season_id} value={s.season_id}>{s.label}{s.is_current ? ' (текущ)' : ''}</option>)}
          </select>
        </label>
        <label className="field">Групирай по
          <select className="input" value={grp} onChange={(e) => { setGrp(e.target.value as RecapGroup); setClosed(new Set()) }}>
            {RECAP_GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
          </select>
        </label>
        <button className="btn outline" onClick={() => setClosed(new Set(shownTree.children.map((b) => b.level + b.key)))}>{grp === 'base' ? 'Свий базите' : 'Свий селекционерите'}</button>
        <button className="btn outline" onClick={() => setClosed(new Set())}>Разгъни всичко</button>
        <button className="btn" onClick={exportXlsx} disabled={loading || tree.children.length === 0}>Excel – заявка</button>
      </div>

      {tbl.bar}
      <div className="card" style={{ overflow: 'auto' }}>
        <table className="grid">
          <thead>
            <tr>
              <th style={{ whiteSpace: 'nowrap' }}>{grp !== 'base' && <>Селекционер / </>}{(grp === 'base' || grp === 'breeder_base') && <>{tbl.head('base')} / </>}{tbl.head('crop')} / {tbl.head('variety')}</th>
              <th>{tbl.head('breeder')}</th><th>{tbl.head('oil', 'Масло', 'Тип масло на хибрида')}</th><th>{tbl.head('herb', 'Херб. техн.', 'Херб. технология на хибрида')}</th><th>{tbl.head('company')}</th>
              <th className="num">{tbl.head('n')}</th><th className="num">{tbl.head('area')}</th><th className="num">{tbl.head('rate', 'Ср. норма', 'Претеглена по площ')}</th>
              <th className="num">{tbl.head('need', 'Нужда', 'Сума на БЗС без презастъпване')}</th><th className="num">{tbl.head('ov', 'С презастъпване', 'Сума на БЗС с презастъпване (торби с 1 знак, т с 2 знака)')}</th>
              <th className="num">{tbl.head('order', 'За заявка', 'Торби: нагоре до цяла торба за Сорт × База; т: без закръгляне нагоре')}</th>
              <th>{tbl.head('supplier')}</th><th className="num">{tbl.head('price')}</th><th className="num">{tbl.head('value', 'Стойност EUR', 'За заявка × цена')}</th><th className="num">{tbl.head('perda')}</th>
            </tr>
          </thead>
          <tbody>
            {shownTree.children.map((b) => renderNode(b, 0))}
            {!loading && tree.children.length === 0 && <tr><td colSpan={15} className="empty">Няма назначени семена по тези филтри.</td></tr>}
            {tree.children.length > 0 && (
              <tr className="lvl-total">
                <td>{tbl.active ? 'ОБЩО (филтрирано)' : 'ОБЩО'}{tree.missingQty > 0 && <Missing n={tree.missingQty} total={tree.n} what={tree.missingWhat} />}</td><td /><td /><td /><td /><td className="num">{tree.n}</td><td className="num">{fmtN(tree.area, 0)}</td><td />
                <td className="num"><QtyText q={tree.need} packsDigits={1} /></td>
                <td className="num"><QtyText q={tree.withOverage} packsDigits={1} /></td>
                <td className="num"><QtyText q={tree.order} packsDigits={0} /></td>
                <td /><td />{valueCell(tree)}{perDa(tree)}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="muted" style={{ fontSize: 13, margin: '6px 0 16px' }}>
        Заявката е по база: торбите на БЗС (с 1 знак, с презастъпване) се сумират и закръглят нагоре за Сорт × База; по-горните суми са от закръглените.
        Тоновете се сумират с 2 знака. Стойността е „За заявка“ × цената на избраната оферта (кг ↔ т се превръща; торба ↔ маса – не).
        „Общо Lin / HO“ е по типа масло на хибрида (какво реално ще се засее), не по планираната технология.
        Филтърът по фирма смята торбите само за БЗС на избраните фирми (закръгляне след филтъра); другите филтри и сортирането са по редовете Сорт × База. Сумите следват филтрите.
      </div>

      {byBreeder.length > 0 && (
        <>
          <h2 style={{ fontSize: 16 }}>По селекционер</h2>
          {brT.bar}
          <div className="card" style={{ overflow: 'auto' }}>
            <table className="grid">
              <thead><tr><th>{brT.head('breeder')}</th><th className="num">{brT.head('varieties')}</th><th className="num">{brT.head('bzs')}</th><th className="num">{brT.head('area')}</th>
                <th className="num">{brT.head('order', 'За заявка', 'Сума на „За заявка“ от редовете Сорт × База')}</th><th className="num">{brT.head('value', 'Стойност EUR', 'За заявка × цената на избраната оферта')}</th><th className="num">{brT.head('perda')}</th></tr></thead>
              <tbody>
                {brT.view.map((b) => (
                  <tr key={b.breeder ?? ''}>
                    <td>{b.breeder ?? <span className="muted">— без селекционер</span>}{b.missing > 0 && <Missing n={b.missing} what={[]} total={b.bzs} />}</td>
                    <td className="num">{b.varieties}</td><td className="num">{b.bzs}</td><td className="num">{fmtN(b.area, 0)}</td>
                    <td className="num"><strong><QtyText q={b.order} packsDigits={0} /></strong></td>
                    <td className="num">{b.value != null ? fmtN(b.value, 2) : ''}{b.priceMissing && <span className="chip warn" style={{ marginLeft: 4 }} title="Има сорт без избрана оферта – стойността е непълна">{b.value != null ? '+ ?' : '—'}</span>}</td>
                    <td className="num">{b.value != null && !b.priceMissing && b.area > 0 ? fmtN(b.value / b.area, 2) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="muted" style={{ fontSize: 13, margin: '6px 0 16px' }}>За преговори с компаниите: сумите са от заявката (Сорт × База, торбите – нагоре до цяла торба). Селекционерът е от сорта и не е доставчик.</div>
        </>
      )}

      {byCompany.length > 0 && (
        <>
          <h2 style={{ fontSize: 16 }}>По фирма (за информация)</h2>
          {coT.bar}
          <div className="card" style={{ overflow: 'auto' }}>
            <table className="grid">
              <thead><tr><th>{coT.head('name')}</th><th className="num">{coT.head('n')}</th><th className="num">{coT.head('area')}</th><th className="num">{coT.head('need')}</th><th className="num">{coT.head('ov')}</th>
                <th className="num">{coT.head('value', 'Стойност EUR', 'С презастъпване × цената на избраната оферта (без закръгляне до торба)')}</th><th className="num">{coT.head('perda')}</th></tr></thead>
              <tbody>
                {coT.view.map(([k, x]) => {
                  const partial = x.noPrice > 0 || x.missing > 0
                  return (
                  <tr key={k}><td>{k}{x.missing > 0 && <Missing n={x.missing} total={x.n} what={[...x.what]} />}</td><td className="num">{x.n}</td><td className="num">{fmtN(x.area, 0)}</td>
                    <td className="num"><QtyText q={{ packs: Math.round(x.need.packs * 10) / 10, t: Math.round(x.need.t * 100) / 100 }} packsDigits={1} /></td>
                    <td className="num"><QtyText q={{ packs: Math.round(x.ov.packs * 10) / 10, t: Math.round(x.ov.t * 100) / 100 }} packsDigits={1} /></td>
                    <td className="num">{x.anyValue ? fmtN(x.value, 2) : ''}{x.noPrice > 0 && <span className="chip warn" style={{ marginLeft: 4 }} title={`${x.noPrice} БЗС без избрана оферта (или с цена в друга мерна единица) – стойността е непълна`}>{x.anyValue ? '+ ?' : '—'}</span>}</td>
                    <td className="num">{x.anyValue && !partial && x.area > 0 ? fmtN(x.value / x.area, 2) : ''}</td></tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>Една база може да обслужва няколко фирми; заявката се закръгля по база, затова тук няма „За заявка“. Стойността е „С презастъпване“ × цената на избраната оферта; EUR/дка се показва само когато всички БЗС на фирмата имат количество и цена.</div>
        </>
      )}
    </>
  )
}
