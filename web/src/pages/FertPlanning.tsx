import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fmtArea, fmtInt, cropColor, cropLabel } from '../lib/format'
import { ColumnPicker, useHiddenCols } from '../lib/columns'
import { useTable } from '../lib/tablehead'
import type { ColDef } from '../lib/tablefilter'
import { downloadXlsx } from '../lib/xlsx'
import { REVIEW_ICON, ReviewBanner, ReviewOk, confirmReview } from '../lib/review'
import { costFert, fmtEuro, loadPrices, priceText, type Price } from '../lib/prices'

// ───────────────────────── типове ─────────────────────────
type Planting = {
  planting_id: string
  organization_id: string
  field_name: string
  company_name: string | null
  farm_base_name: string | null
  crop_id: string
  crop_name: string
  planted_area_da: number | null
  potential_name: string | null
  tillage_name: string | null
}
type Stage = { stage_id: number; name_bg: string; method: string; sort_order: number }
type Product = {
  product_id: string
  code: string
  name: string
  category: string
  form: 'solid' | 'liquid'
  density_kg_l: number | null
  n_pct: number | null
  p2o5_pct: number | null
  k2o_pct: number | null
  s_pct: number | null
  s_basis: string | null
  manufacturer: string | null
  data_status: string | null
}
type Line = {
  line_id: string
  planting_id: string
  stage_id: number
  product_id: string
  rate_per_da: number
  unit: 'kg_da' | 'l_da'
  treated_area_da: number | null
  source: string
  needs_review: boolean
  review_reason: string | null
}
type Allowed = { organization_id: string; stage_id: number; product_id: string; farm_base_id: string | null; is_active: boolean }

const CATEGORY_LABEL: Record<string, string> = {
  mineral: 'Минерален', organic: 'Органичен', foliar: 'Листен', specialty: 'Специален', biostimulant: 'Биостимулатор',
}
const STATUS_LABEL: Record<string, string> = { verified: 'потвърден', needs_check: 'за проверка', generic: 'типов' }
const UNIT_LABEL = { kg_da: 'кг/дка', l_da: 'л/дка' } as const

// ───────────────────────── помощни ─────────────────────────
const PAGE = 1000
async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const all: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as T[]
    all.push(...rows)
    if (rows.length < PAGE) break
  }
  return all
}
const chunks = <T,>(a: T[], n: number): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n))
  return out
}
const LAT = 'ABCEHKMOPTXYabcehkmoptxy'
const CYR = 'АВСЕНКМОРТХУавсенкмортху'
const norm = (s: string | null | undefined) =>
  (s ?? '').replace(/[A-Za-z]/g, (ch) => { const i = LAT.indexOf(ch); return i >= 0 ? CYR[i] : ch }).toUpperCase().replace(/\s+/g, ' ').trim()
const num2 = (v: number) => (Math.round(v * 100) / 100).toLocaleString('bg-BG', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
const fmtRateNum = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString('bg-BG', { maximumFractionDigits: 3 })

// плътност: твърди = 1; течни = density_kg_l (може да липсва за „за проверка“ продукти)
const rhoOf = (p: Product): number | null => (p.form === 'solid' ? 1 : p.density_kg_l)
type Av = { n: number; p: number; k: number; s: number }
// активни вещества, kg на дка (P и K като оксиди; S според s_basis: SO3 → ×0,4005)
function avPerDa(p: Product, rate: number): Av | null {
  const rho = rhoOf(p)
  if (rho == null) return null
  const f = (pct: number | null, mult = 1) => (rate * rho * (pct ?? 0) * mult) / 100
  return { n: f(p.n_pct), p: f(p.p2o5_pct), k: f(p.k2o_pct), s: f(p.s_pct, p.s_basis === 'oxide' ? 0.4005 : 1) }
}

// ───────────────────────── компонент ─────────────────────────
export default function FertPlanning() {
  const colPrefs = useHiddenCols('fert')
  const vis = colPrefs.vis
  const [plantings, setPlantings] = useState<Planting[]>([])
  const [stages, setStages] = useState<Stage[]>([])
  const [products, setProducts] = useState<Product[]>([])
  const [lines, setLines] = useState<Line[]>([])
  const [prices, setPrices] = useState<Map<string, Price>>(new Map())
  const [pricesOk, setPricesOk] = useState(false)
  const [seasonLabel, setSeasonLabel] = useState('')
  const [allowed, setAllowed] = useState<Allowed[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [q, setQ] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const lastIdx = useRef<number | null>(null)

  const [assignOpen, setAssignOpen] = useState(false)
  const [stageId, setStageId] = useState<number>(0)
  const [catF, setCatF] = useState('')
  const [pq, setPq] = useState('')
  const [limit, setLimit] = useState(40)
  const [chosen, setChosen] = useState('')
  const [rate, setRate] = useState('')

  const [rmOpen, setRmOpen] = useState(false)
  const [rmStage, setRmStage] = useState('all')
  const [rmProduct, setRmProduct] = useState('all')
  const [onlyReview, setOnlyReview] = useState(false)

  async function load() {
    setLoading(true); setError(null)
    try {
      const { data: season, error: se } = await supabase.from('season').select('year_end,season_id,label').eq('is_current', true).limit(1)
      if (se) throw new Error(se.message)
      const ye = season?.[0]?.year_end
      const pl = await fetchAll<Planting>((f, t) =>
        supabase.from('v_planting_context')
          .select('planting_id,organization_id,field_name,company_name,farm_base_name,crop_id,crop_name,planted_area_da,potential_name,tillage_name')
          .eq('season_year_end', ye).eq('role', 'main').order('field_name').order('planting_id').range(f, t))
      const st = await supabase.from('fertilization_stage').select('stage_id,name_bg,method,sort_order').eq('is_active', true).order('sort_order')
      if (st.error) throw new Error(st.error.message)
      const [pr, ln, al] = await Promise.all([
        fetchAll<Product>((f, t) => supabase.from('fertilizer_product')
          .select('product_id,code,name,category,form,density_kg_l,n_pct,p2o5_pct,k2o_pct,s_pct,s_basis,manufacturer,data_status')
          .eq('is_active', true).order('name').order('product_id').range(f, t)),
        fetchAll<Line>((f, t) => supabase.from('fert_plan_line')
          .select('line_id,planting_id,stage_id,product_id,rate_per_da,unit,treated_area_da,source,needs_review,review_reason').order('line_id').range(f, t)),
        fetchAll<Allowed>((f, t) => supabase.from('stage_product')
          .select('organization_id,stage_id,product_id,farm_base_id,is_active').order('stage_product_id').range(f, t)),
      ])
      const pc = await loadPrices(season?.[0]?.season_id, 'fert')
      setPrices(pc.map); setPricesOk(pc.ok); setSeasonLabel(season?.[0]?.label ?? '')
      setPlantings(pl); setStages((st.data ?? []) as Stage[]); setProducts(pr); setLines(ln); setAllowed(al)
      if (!stageId && st.data && st.data.length) setStageId((st.data as Stage[])[0].stage_id)
    } catch (e) { setError((e as Error).message) }
    setLoading(false)
  }
  useEffect(() => { void load() }, [])  // eslint-disable-line react-hooks/exhaustive-deps

  const prodById = useMemo(() => new Map(products.map((p) => [p.product_id, p])), [products])
  const plantingById = useMemo(() => new Map(plantings.map((p) => [p.planting_id, p])), [plantings])
  const linesByPlanting = useMemo(() => {
    const m = new Map<string, Line[]>()
    for (const l of lines) m.set(l.planting_id, [...(m.get(l.planting_id) ?? []), l])
    return m
  }, [lines])

  // активни вещества на период (сума по всички етапи), kg/дка
  const avByPlanting = useMemo(() => {
    const m = new Map<string, { av: Av; missing: boolean }>()
    for (const [pid, ls] of linesByPlanting) {
      const sum: Av = { n: 0, p: 0, k: 0, s: 0 }
      let missing = false
      for (const l of ls) {
        const p = prodById.get(l.product_id); if (!p) continue
        const a = avPerDa(p, l.rate_per_da)
        if (!a) { missing = true; continue }
        sum.n += a.n; sum.p += a.p; sum.k += a.k; sum.s += a.s
      }
      m.set(pid, { av: sum, missing })
    }
    return m
  }, [linesByPlanting, prodById])

  // ── стойност ──
  const lineQty = (l: Line) => l.rate_per_da * (l.treated_area_da ?? plantingById.get(l.planting_id)?.planted_area_da ?? 0)
  const lineCost = (l: Line): number | null => {
    const pr = prodById.get(l.product_id); if (!pr) return null
    const qty = lineQty(l); const rho = rhoOf(pr)
    const kg = pr.form === 'solid' ? qty : rho != null ? qty * rho : NaN
    const c = costFert({ kg, t: kg / 1000, native: qty, liquid: pr.form === 'liquid' }, prices.get(l.product_id))
    return c == null || !Number.isFinite(c) ? null : c
  }
  const costBy = useMemo(() => {
    const m = new Map<string, { cost: number; missing: number }>()
    for (const l of lines) {
      const c = lineCost(l); const cur = m.get(l.planting_id) ?? { cost: 0, missing: 0 }
      if (c == null) cur.missing += 1; else cur.cost += c
      m.set(l.planting_id, cur)
    }
    return m
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, prices, prodById, plantingById])
  // ── филтър и сортиране по колони ──
  const cols = useMemo<ColDef<Planting>[]>(() => {
    const t = (key: string, label: string, get: ColDef<Planting>['get'], extra?: Partial<ColDef<Planting>>): ColDef<Planting> => ({ key, label, kind: 'text', get, ...extra })
    const n = (key: string, label: string, get: (p: Planting) => number | null | undefined): ColDef<Planting> => ({ key, label, kind: 'num', get })
    return [
      t('name', 'Наименование', (p) => p.field_name),
      t('company', 'Фирма', (p) => p.company_name),
      t('base', 'Стопанска база', (p) => p.farm_base_name),
      t('crop', 'Култура', (p) => p.crop_name, { fmt: cropLabel }),
      n('area', 'Площ, дка', (p) => p.planted_area_da),
      t('potential', 'Потенциал', (p) => p.potential_name),
      ...stages.map((st) => t('s' + st.stage_id, st.name_bg, (p) => (linesByPlanting.get(p.planting_id) ?? []).filter((x) => x.stage_id === st.stage_id).map((x) => prodById.get(x.product_id)?.name ?? '?'))),
      n('n', 'N, кг/дка', (p) => avByPlanting.get(p.planting_id)?.av.n),
      n('p', 'P₂O₅, кг/дка', (p) => avByPlanting.get(p.planting_id)?.av.p),
      n('k', 'K₂O, кг/дка', (p) => avByPlanting.get(p.planting_id)?.av.k),
      n('cost', 'Стойност, евро', (p) => costBy.get(p.planting_id)?.cost),
      n('costda', 'евро/дка', (p) => { const c = costBy.get(p.planting_id); const a = p.planted_area_da ?? 0; return c && a > 0 ? c.cost / a : null }),
    ]
  }, [stages, linesByPlanting, prodById, avByPlanting, costBy])
  const pre = useMemo(() => {
    const nq = q.trim().toLowerCase()
    return plantings.filter((p) => {
      if (onlyReview && !(linesByPlanting.get(p.planting_id) ?? []).some((l) => l.needs_review)) return false
      return !nq || p.field_name.toLowerCase().includes(nq)
    })
  }, [plantings, q, linesByPlanting, onlyReview])
  const hiddenCols = useMemo(() => { const h = new Set(colPrefs.hidden); if (!pricesOk) { h.add('cost'); h.add('costda') } return h }, [colPrefs.hidden, pricesOk])
  const tbl = useTable('fert', cols, pre, { hidden: hiddenCols, search: { active: q.trim() !== '', clear: () => setQ('') }, extraActive: onlyReview, totalOverride: plantings.length })
  const view = tbl.view

  // ── избор ──
  const selected = useMemo(() => plantings.filter((p) => sel.has(p.planting_id)), [plantings, sel])
  const selArea = selected.reduce((s, p) => s + (p.planted_area_da ?? 0), 0)
  const allShownSelected = view.length > 0 && view.every((p) => sel.has(p.planting_id))
  const pick = (idx: number, e: { shiftKey: boolean }) => {
    const id = view[idx].planting_id
    setSel((s) => {
      const n = new Set(s)
      if (e.shiftKey && lastIdx.current != null) {
        const [a, b] = [Math.min(lastIdx.current, idx), Math.max(lastIdx.current, idx)]
        const on = !s.has(id)
        for (let i = a; i <= b; i++) { if (on) n.add(view[i].planting_id); else n.delete(view[i].planting_id) }
      } else if (n.has(id)) n.delete(id); else n.add(id)
      return n
    })
    lastIdx.current = idx
  }
  const toggleAll = () => setSel((s) => {
    const n = new Set(s)
    if (allShownSelected) view.forEach((p) => n.delete(p.planting_id)); else view.forEach((p) => n.add(p.planting_id))
    return n
  })

  // ── продукти ──
  const categories = useMemo(() => Array.from(new Set(products.map((p) => p.category))).sort(), [products])
  const hay = useMemo(() => {
    const m = new Map<string, string>()
    for (const p of products) m.set(p.product_id, norm([p.name, p.code, p.manufacturer].join(' | ')))
    return m
  }, [products])
  const results = useMemo(() => {
    const tokens = norm(pq).split(' ').filter(Boolean)
    return products.filter((p) => {
      if (catF && p.category !== catF) return false
      if (tokens.length && !tokens.every((t) => (hay.get(p.product_id) ?? '').includes(t))) return false
      return true
    })
  }, [products, catF, pq, hay])
  const chosenProduct = chosen ? prodById.get(chosen) : undefined

  const preview = useMemo(() => {
    const r = Number(rate.replace(',', '.'))
    if (!chosenProduct || !(r > 0)) return null
    const targets = selected.filter((p) => (p.planted_area_da ?? 0) > 0)
    const area = targets.reduce((s, p) => s + (p.planted_area_da ?? 0), 0)
    const qty = r * area                                    // кг или л
    const rho = rhoOf(chosenProduct)
    const av = avPerDa(chosenProduct, r)
    const overwrite = targets.filter((p) => (linesByPlanting.get(p.planting_id) ?? []).some((l) => l.stage_id === stageId && l.product_id === chosenProduct.product_id)).length
    return {
      r, count: targets.length, skipped: selected.length - targets.length, area, qty,
      unit: chosenProduct.form === 'solid' ? 'kg_da' as const : 'l_da' as const,
      tons: rho != null ? (qty * rho) / 1000 : null, av, overwrite,
    }
  }, [chosenProduct, rate, selected, linesByPlanting, stageId])

  function openAssign() {
    setMsg(null); setError(null)
    setChosen(''); setRate(''); setPq(''); setCatF(''); setLimit(40)
    setAssignOpen(true)
  }

  async function doAssign() {
    if (!chosenProduct || !preview) return
    setBusy(true); setMsg(null); setError(null)
    const targets = selected.filter((p) => (p.planted_area_da ?? 0) > 0)
    // допустим продукт за етапа: ако за организацията няма запис, добавяме го (изисква права на администратор)
    const orgs = Array.from(new Set(targets.map((p) => p.organization_id)))
    const missing = orgs.filter((o) => !allowed.some((a) => a.organization_id === o && a.stage_id === stageId && a.product_id === chosenProduct.product_id && a.is_active && a.farm_base_id == null))
    if (missing.length > 0) {
      const ins = await supabase.from('stage_product').insert(missing.map((o) => ({
        organization_id: o, stage_id: stageId, product_id: chosenProduct.product_id, unit: preview.unit, is_active: true,
      })))
      if (ins.error && !/duplicate|unique/i.test(ins.error.message)) {
        setError(`Продуктът не е допустим за този етап и не може да бъде добавен автоматично: ${ins.error.message}`)
        setBusy(false); return
      }
    }
    const rows = targets.map((p) => ({
      organization_id: p.organization_id,
      planting_id: p.planting_id,
      stage_id: stageId,
      product_id: chosenProduct.product_id,
      rate_per_da: preview.r,
      unit: preview.unit,
      treated_area_da: p.planted_area_da,
      source: 'manual',
      needs_review: false, // ново назначаване на същия продукт = прегледан ред
      review_reason: null,
    }))
    for (const part of chunks(rows, 200)) {
      const r = await supabase.from('fert_plan_line').upsert(part, { onConflict: 'planting_id,stage_id,product_id' })
      if (r.error) { setError(r.error.message); setBusy(false); return }
    }
    setMsg(`„${chosenProduct.name}“ е назначен в етап „${stages.find((s) => s.stage_id === stageId)?.name_bg}“ за ${rows.length} БЗС.`)
    setAssignOpen(false); setSel(new Set())
    await load(); setBusy(false)
  }

  // ── премахване ──
  const rmCandidates = useMemo(() => {
    const ids = new Set(selected.map((p) => p.planting_id))
    const set = new Set<string>()
    for (const l of lines) if (ids.has(l.planting_id) && (rmStage === 'all' || String(l.stage_id) === rmStage)) set.add(l.product_id)
    return Array.from(set).map((id) => ({ id, name: prodById.get(id)?.name ?? id })).sort((a, b) => a.name.localeCompare(b.name, 'bg'))
  }, [selected, lines, rmStage, prodById])
  const rmCount = useMemo(() => {
    const ids = new Set(selected.map((p) => p.planting_id))
    return lines.filter((l) => ids.has(l.planting_id) && (rmStage === 'all' || String(l.stage_id) === rmStage) && (rmProduct === 'all' || l.product_id === rmProduct)).length
  }, [selected, lines, rmStage, rmProduct])
  async function doRemove() {
    setBusy(true); setMsg(null); setError(null)
    // през delete_plan_rows: премахнатите редове отиват в „Архив“ (масово / ръчно)
    const ids = new Set(selected.map((p) => p.planting_id))
    const rm = lines.filter((l) => ids.has(l.planting_id) && (rmStage === 'all' || String(l.stage_id) === rmStage) && (rmProduct === 'all' || l.product_id === rmProduct)).map((l) => l.line_id)
    if (rm.length) {
      const r = await supabase.rpc('delete_plan_rows', { p_module: 'fertilizer', p_ids: rm, p_reason: rm.length > 1 ? 'bulk_delete' : 'manual_delete' })
      if (r.error) { setError(r.error.message); setBusy(false); return }
    }
    setMsg(`Премахнати редове: ${rmCount}.`)
    setRmOpen(false); setSel(new Set())
    await load(); setBusy(false)
  }

  // ── суми за показаните БЗС ──
  const totals = useMemo(() => {
    let area = 0, n = 0, p = 0, k = 0, s = 0
    for (const pl of view) {
      const a = pl.planted_area_da ?? 0
      area += a
      const v = avByPlanting.get(pl.planting_id)
      if (v) { n += v.av.n * a; p += v.av.p * a; k += v.av.k * a; s += v.av.s * a }
    }
    return { area, n, p, k, s }
  }, [view, avByPlanting])

  const summary = useMemo(() => {
    const ids = new Set(view.map((p) => p.planting_id))
    const m = new Map<string, { stage_id: number; product_id: string; area: number; qty: number; n: number }>()
    for (const l of lines) {
      if (!ids.has(l.planting_id)) continue
      const k = `${l.stage_id}|${l.product_id}`
      const cur = m.get(k) ?? { stage_id: l.stage_id, product_id: l.product_id, area: 0, qty: 0, n: 0 }
      const a = l.treated_area_da ?? plantingById.get(l.planting_id)?.planted_area_da ?? 0
      cur.area += a; cur.qty += l.rate_per_da * a; cur.n += 1
      m.set(k, cur)
    }
    const order = new Map(stages.map((s, i) => [s.stage_id, i]))
    return Array.from(m.values()).sort((a, b) => (order.get(a.stage_id) ?? 0) - (order.get(b.stage_id) ?? 0) ||
      (prodById.get(a.product_id)?.name ?? '').localeCompare(prodById.get(b.product_id)?.name ?? '', 'bg'))
  }, [view, lines, stages, prodById, plantingById])

  const totalCost = useMemo(() => {
    let cost = 0, missing = 0
    for (const p of view) { const c = costBy.get(p.planting_id); if (c) { cost += c.cost; missing += c.missing } }
    return { cost, missing }
  }, [view, costBy])

  function exportXlsx() {
    // само филтрираните БЗС, в текущото сортиране
    const rows: (string | number | null)[][] = []
    for (const p of view) for (const l of linesByPlanting.get(p.planting_id) ?? []) {
      const pr = prodById.get(l.product_id); if (!pr) continue
      const qty = lineQty(l); const rho = rhoOf(pr); const price = prices.get(l.product_id); const c = lineCost(l)
      rows.push([p.field_name, p.company_name, p.farm_base_name, p.crop_name, p.planted_area_da, stages.find((x) => x.stage_id === l.stage_id)?.name_bg ?? '', pr.name, l.rate_per_da, UNIT_LABEL[l.unit],
        l.treated_area_da ?? p.planted_area_da, Math.round(qty * 100) / 100, pr.form === 'liquid' ? 'л' : 'кг', rho != null ? Math.round((qty * rho) / 10) / 100 : null,
        price?.supplier ?? null, price ? price.price : null, price ? `евро/${price.unit === 't' ? 'т' : price.unit === 'kg' ? 'кг' : 'л'}` : null, c == null ? null : Math.round(c * 100) / 100])
    }
    downloadXlsx(`Торове_план_${seasonLabel.replace('/', '-')}.xlsx`, 'Торове план', ['БЗС', 'Фирма', 'Стопанска база', 'Култура', 'Засята площ, дка', 'Етап', 'Продукт', 'Норма', 'Единица на нормата', 'Третирана площ, дка', 'Количество', 'Мярка', 'Тонове', 'Доставчик', 'Цена', 'Единица на цената', 'Стойност, евро'], rows)
  }

  // ── редове за преглед след смяна на култура ──
  const reviewLines = useMemo(() => lines.filter((l) => l.needs_review), [lines])
  const reviewBzs = useMemo(() => new Set(reviewLines.map((l) => l.planting_id)).size, [reviewLines])
  const shownReview = useMemo(() => {
    const ids = new Set(view.map((p) => p.planting_id))
    return reviewLines.filter((l) => ids.has(l.planting_id)).map((l) => l.line_id)
  }, [view, reviewLines])
  async function confirmLines(ids: string[]) {
    setBusy(true); setMsg(null); setError(null)
    const err = await confirmReview('fert_plan_line', ids)
    if (err) setError(err)
    else {
      const done = new Set(ids)
      setLines((ls) => ls.map((l) => (done.has(l.line_id) ? { ...l, needs_review: false, review_reason: null } : l)))
      setMsg(`Потвърдени редове: ${ids.length}.`)
    }
    setBusy(false)
  }

  const pickerItems = [...[
    { key: 'company', label: 'Фирма' },
    { key: 'base', label: 'Стопанска база' },
    { key: 'crop', label: 'Култура' },
    { key: 'area', label: 'Площ, дка' },
    { key: 'potential', label: 'Потенциал' }
  ], ...stages.map((s) => ({ key: 's' + s.stage_id, label: s.name_bg })),
    { key: 'n', label: 'N, кг/дка' }, { key: 'p', label: 'P₂O₅, кг/дка' }, { key: 'k', label: 'K₂O, кг/дка' },
    ...(pricesOk ? [{ key: 'cost', label: 'Стойност, евро' }, { key: 'costda', label: 'евро/дка' }] : [])]
  const COLS = 2 + pickerItems.filter((i) => vis(i.key)).length

  return (
    <>
      <div className="page-head">
        <h1>Планиране на торове</h1>
        <span className="muted">{loading ? 'Зареждане…' : `${view.length} от ${plantings.length} БЗС · ${fmtArea(totals.area)} дка · N ${fmtInt(totals.n / 1000)} т · P₂O₅ ${fmtInt(totals.p / 1000)} т · K₂O ${fmtInt(totals.k / 1000)} т${pricesOk && totalCost.cost > 0 ? ` · стойност ${fmtEuro(totalCost.cost)} евро${totalCost.missing > 0 ? ` (без ${totalCost.missing} реда без цена)` : ''}` : ''}`}</span>
      </div>

      {error && <div className="banner err" role="alert">Грешка: {error}</div>}
      {msg && <div className="banner" role="status" style={{ background: 'var(--ok-bg)', borderColor: 'var(--ok-strong-bg)', color: 'var(--ok-ink)' }}>{msg}</div>}
      <ReviewBanner count={reviewLines.length} bzs={reviewBzs} only={onlyReview} onToggle={() => setOnlyReview((v) => !v)}
        shown={shownReview.length} onConfirmShown={() => void confirmLines(shownReview)} busy={busy} />

      <div className="filters">
        <label className="field grow">Търсене (име на БЗС)
          <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <button className="btn outline" onClick={exportXlsx} disabled={lines.length === 0}>Експорт в Excel{pricesOk ? ' (с разходи)' : ''}</button>
      </div>

      {sel.size > 0 && (
        <div className="card pad seed-toolbar">
          <strong>Избрани: {selected.length} БЗС · {fmtArea(selArea)} дка</strong>
          <div className="filters">
            <button className="btn" onClick={openAssign}>Назначи тор…</button>
            <button className="btn outline" onClick={() => { setRmStage('all'); setRmProduct('all'); setRmOpen(true) }}>Премахни назначения…</button>
            <button className="btn outline" onClick={() => setSel(new Set())}>Откажи избора</button>
          </div>
          <span className="muted">Съвет: Shift + клик избира диапазон. Филтрирай по култура и база, после „избери всички показани“ от отметката в заглавието.</span>
        </div>
      )}

      {tbl.bar}
      <div className="card">
        <table className="grid" style={{ minWidth: 1500 + stages.length * 190 }}>
          <thead>
            <tr>
              <th style={{ width: 36 }}><input type="checkbox" aria-label="Избери всички показани" checked={allShownSelected} onChange={toggleAll} /></th>
              <th>{tbl.head('name')}<ColumnPicker items={pickerItems} hidden={colPrefs.hidden} onToggle={colPrefs.toggle} onShowAll={colPrefs.showAll} /></th>
              {pickerItems.filter((i) => vis(i.key)).map((i) => (
                <th key={i.key} className={['area', 'n', 'p', 'k', 'cost', 'costda'].includes(i.key) ? 'num' : undefined}>{tbl.head(i.key, i.label)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.map((p, idx) => {
              const items = linesByPlanting.get(p.planting_id) ?? []
              const on = sel.has(p.planting_id)
              const v = avByPlanting.get(p.planting_id)
              return (
                <tr key={p.planting_id} className={`row ${on ? 'open' : ''}`} onClick={(e) => pick(idx, e)}>
                  <td><input type="checkbox" checked={on} onChange={() => undefined} aria-label={`Избери ${p.field_name}`} /></td>
                  <td><span className="name">{p.field_name}</span></td>
                  {vis('company') && <td>{p.company_name ?? <span className="empty">—</span>}</td>}
                  {vis('base') && <td>{p.farm_base_name ?? <span className="empty">—</span>}</td>}
                  {vis('crop') && <td><span className="crop crop-main"><span className="dot" style={{ background: cropColor(p.crop_name) }} />{cropLabel(p.crop_name)}</span></td>}
                  {vis('area') && <td className="num">{fmtArea(p.planted_area_da)}</td>}
                  {vis('potential') && <td>{p.potential_name ?? <span className="empty">—</span>}</td>}
                  {stages.filter((s) => vis('s' + s.stage_id)).map((s) => {
                    const cell = items.filter((l) => l.stage_id === s.stage_id)
                    return (
                      <td key={s.stage_id} style={{ whiteSpace: 'normal', minWidth: 160 }}>
                        {cell.length === 0 ? <span className="empty">—</span> : cell.map((l) => {
                          const pr = prodById.get(l.product_id)
                          const noRho = pr ? rhoOf(pr) == null : false
                          return (
                            <div key={l.line_id} style={{ marginBottom: 2 }}>
                              <span className={`chip ${l.needs_review ? 'review' : noRho ? 'warn' : ''}`}
                                title={[l.needs_review ? `За преглед: ${l.review_reason ?? 'сменена култура'}` : '', noRho ? 'Липсва плътност: активните вещества не се изчисляват' : ''].filter(Boolean).join(' · ') || undefined}>
                                {l.needs_review ? `${REVIEW_ICON} ` : ''}{pr?.name ?? '?'} · {fmtRateNum(l.rate_per_da)} {UNIT_LABEL[l.unit]}{noRho ? ' ⚠' : ''}
                                {l.needs_review && <ReviewOk what={pr?.name ?? 'реда'} disabled={busy} onConfirm={() => void confirmLines([l.line_id])} />}
                              </span>
                            </div>
                          )
                        })}
                      </td>
                    )
                  })}
                  {vis('n') && <td className="num">{v ? num2(v.av.n) : <span className="empty">—</span>}{v?.missing ? ' ⚠' : ''}</td>}
                  {vis('p') && <td className="num">{v ? num2(v.av.p) : <span className="empty">—</span>}</td>}
                  {vis('k') && <td className="num">{v ? num2(v.av.k) : <span className="empty">—</span>}</td>}
                  {pricesOk && (() => {
                    const c = costBy.get(p.planting_id); const area = p.planted_area_da ?? 0; const partial = !!c && c.missing > 0
                    return (
                      <>
                        {vis('cost') && <td className="num">{c ? (c.cost > 0 || !partial ? fmtEuro(c.cost) : '—') : <span className="empty">—</span>}{partial && <> <span className="chip warn" title={`${c?.missing} назначени продукта нямат цена в офертите`}>непълна</span></>}</td>}
                        {vis('costda') && <td className="num">{c && area > 0 && (c.cost > 0 || !partial) ? fmtEuro(c.cost / area) : <span className="empty">—</span>}{partial && c && c.cost > 0 ? '+' : ''}</td>}
                      </>
                    )
                  })()}
                </tr>
              )
            })}
            {!loading && view.length === 0 && <tr><td colSpan={COLS} className="empty">Няма БЗС по тези филтри.</td></tr>}
          </tbody>
        </table>
      </div>

      <details className="card pad">
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Потребност за показаните БЗС ({summary.length} реда)</summary>
        {summary.length === 0 ? <p className="muted">Още няма назначени торове за показаните БЗС.</p> : (
          <table className="grid narrow" style={{ marginTop: 12 }}>
            <thead><tr><th>Етап</th><th>Продукт</th><th className="num">БЗС</th><th className="num">Площ, дка</th><th className="num">Количество</th><th className="num">Тонове</th>{pricesOk && <><th>Цена</th><th className="num">Стойност, евро</th></>}</tr></thead>
            <tbody>
              {summary.map((s, i) => {
                const pr = prodById.get(s.product_id)
                const rho = pr ? rhoOf(pr) : null
                return (
                  <tr key={i}>
                    <td>{stages.find((x) => x.stage_id === s.stage_id)?.name_bg}</td>
                    <td>{pr?.name ?? '?'}</td>
                    <td className="num">{s.n}</td>
                    <td className="num">{fmtArea(s.area)}</td>
                    <td className="num">{fmtInt(s.qty)} {pr?.form === 'liquid' ? 'л' : 'кг'}</td>
                    <td className="num">{rho != null ? num2((s.qty * rho) / 1000) : <span className="empty">—</span>}</td>
                    {pricesOk && (() => {
                      const price = prices.get(s.product_id)
                      const kg = pr?.form === 'solid' ? s.qty : rho != null ? s.qty * rho : NaN
                      const c = pr ? costFert({ kg, t: kg / 1000, native: s.qty, liquid: pr.form === 'liquid' }, price) : null
                      return (
                        <>
                          <td>{price ? <>{priceText(price)} <span className="muted">· {price.supplier}</span></> : <span className="chip warn">няма цена</span>}</td>
                          <td className="num">{c == null || !Number.isFinite(c) ? (price ? <span className="chip warn" title="Цената е в единица, която не може да се преобрази (липсва плътност или е л за твърд тор)">единица?</span> : '—') : fmtEuro(c)}</td>
                        </>
                      )
                    })()}
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </details>

      {/* ───── Назначи тор ───── */}
      {assignOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Назначи тор" onClick={() => !busy && setAssignOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="page-head">
              <h2>Назначи тор на {selected.length} БЗС · {fmtArea(selArea)} дка</h2>
              <button className="btn outline" onClick={() => setAssignOpen(false)} disabled={busy}>Затвори</button>
            </div>
            <div className="filters">
              <label className="field">Етап
                <select className="input" value={stageId} onChange={(e) => setStageId(Number(e.target.value))}>
                  {stages.map((s) => <option key={s.stage_id} value={s.stage_id}>{s.name_bg}</option>)}
                </select>
              </label>
              <label className="field">Вид
                <select className="input" value={catF} onChange={(e) => { setCatF(e.target.value); setLimit(40) }}>
                  <option value="">Всички</option>
                  {categories.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c] ?? c}</option>)}
                </select>
              </label>
              <label className="field grow">Търсене (име, код, производител)
                <input className="input" type="search" autoFocus value={pq} onChange={(e) => { setPq(e.target.value); setLimit(40) }} />
              </label>
            </div>

            <div className="modal-list">
              <table className="grid narrow">
                <thead><tr><th style={{ width: 28 }} /><th>Продукт</th><th>Вид</th><th>Форма</th><th className="num">N %</th><th className="num">P₂O₅ %</th><th className="num">K₂O %</th><th className="num">S %</th><th>Данни</th></tr></thead>
                <tbody>
                  {results.slice(0, limit).map((p) => (
                    <tr key={p.product_id} className={`row ${chosen === p.product_id ? 'open' : ''}`} onClick={() => { setChosen(p.product_id); setRate('') }}>
                      <td><input type="radio" name="fert-product" checked={chosen === p.product_id} onChange={() => { setChosen(p.product_id); setRate('') }} aria-label={p.name} /></td>
                      <td><span className="name">{p.name}</span></td>
                      <td>{CATEGORY_LABEL[p.category] ?? p.category}</td>
                      <td>{p.form === 'solid' ? 'твърд' : 'течен'}</td>
                      <td className="num">{p.n_pct ?? '—'}</td><td className="num">{p.p2o5_pct ?? '—'}</td><td className="num">{p.k2o_pct ?? '—'}</td><td className="num">{p.s_pct ?? '—'}</td>
                      <td><span className={`chip ${p.data_status === 'verified' ? 'ok' : 'warn'}`}>{STATUS_LABEL[p.data_status ?? ''] ?? '—'}</span></td>
                    </tr>
                  ))}
                  {results.length === 0 && <tr><td colSpan={9} className="empty">Няма продукти по това търсене.</td></tr>}
                </tbody>
              </table>
              {results.length > limit && <button className="btn outline" onClick={() => setLimit(limit + 60)}>Покажи още ({results.length - limit})</button>}
            </div>

            {chosenProduct && (
              <div className="card pad" style={{ borderColor: 'var(--accent)' }}>
                <strong>{chosenProduct.name}</strong>
                <span className="muted"> · {stages.find((s) => s.stage_id === stageId)?.name_bg}</span>
                <div className="filters" style={{ marginTop: 8 }}>
                  <label className="field">Норма на декар ({chosenProduct.form === 'solid' ? 'кг/дка' : 'л/дка'})
                    <input className="input num" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(',', '.'))} />
                  </label>
                </div>
                {rhoOf(chosenProduct) == null && (
                  <div className="chip warn" style={{ marginBottom: 8 }}>Липсва плътност за този течен продукт: количествата в л се изчисляват, но активните вещества и тоновете – не. Попълни плътността в Номенклатури.</div>
                )}
                {preview ? (
                  <div>
                    <div>Общо за {preview.count} БЗС: <strong>{fmtInt(preview.qty)} {preview.unit === 'kg_da' ? 'кг' : 'л'}</strong>
                      {preview.tons != null ? ` (${num2(preview.tons)} т)` : ''} на {fmtArea(preview.area)} дка
                      {preview.skipped > 0 ? ` · ${preview.skipped} без засета площ ще се пропуснат` : ''}</div>
                    {pricesOk && chosenProduct && (() => {
                      const price = prices.get(chosenProduct.product_id)
                      if (!price) return <div className="muted" style={{ marginTop: 6 }}>Стойност: няма цена за този продукт – добави оферта в „Торове → Оферти“.</div>
                      const kg = preview.unit === 'kg_da' ? preview.qty : preview.tons != null ? preview.tons * 1000 : NaN
                      const c = costFert({ kg, t: kg / 1000, native: preview.qty, liquid: preview.unit === 'l_da' }, price)
                      if (c == null || !Number.isFinite(c)) return <div className="muted" style={{ marginTop: 6 }}>Цената е в единица ({priceText(price)}), която не може да се приложи към това количество (липсва плътност?).</div>
                      return <div style={{ marginTop: 6 }}>Стойност: <strong>≈ {fmtEuro(c)} евро</strong> <span className="muted">({priceText(price)}{price.supplier ? ` · ${price.supplier}` : ''}) · {fmtEuro(c / (preview.area || 1))} евро/дка</span></div>
                    })()}
                    {preview.av && (
                      <div className="muted" style={{ marginTop: 4 }}>
                        Активни вещества на дка: N {num2(preview.av.n)} · P₂O₅ {num2(preview.av.p)} · K₂O {num2(preview.av.k)} · S {num2(preview.av.s)} кг.
                        Общо: N {fmtInt(preview.av.n * preview.area)} · P₂O₅ {fmtInt(preview.av.p * preview.area)} · K₂O {fmtInt(preview.av.k * preview.area)} · S {fmtInt(preview.av.s * preview.area)} кг.
                      </div>
                    )}
                    {preview.overwrite > 0 && <div className="muted" style={{ marginTop: 6 }}>За {preview.overwrite} БЗС този продукт вече е в етапа и нормата ще се презапише.</div>}
                  </div>
                ) : <div className="muted">Въведи норма, за да видиш количествата и активните вещества.</div>}
                <div className="filters" style={{ marginTop: 12 }}>
                  <button className="btn" disabled={busy || !preview || preview.count === 0} onClick={doAssign}>Назначи</button>
                  <button className="btn outline" disabled={busy} onClick={() => setAssignOpen(false)}>Отказ</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ───── Премахни ───── */}
      {rmOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Премахни назначения" onClick={() => !busy && setRmOpen(false)}>
          <div className="modal" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="page-head">
              <h2>Премахни назначения от {selected.length} БЗС</h2>
              <button className="btn outline" onClick={() => setRmOpen(false)} disabled={busy}>Затвори</button>
            </div>
            <div className="filters">
              <label className="field">Етап
                <select className="input" value={rmStage} onChange={(e) => { setRmStage(e.target.value); setRmProduct('all') }}>
                  <option value="all">Всички етапи</option>
                  {stages.map((s) => <option key={s.stage_id} value={String(s.stage_id)}>{s.name_bg}</option>)}
                </select>
              </label>
              <label className="field grow">Продукт
                <select className="input" value={rmProduct} onChange={(e) => setRmProduct(e.target.value)}>
                  <option value="all">Всички продукти</option>
                  {rmCandidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            </div>
            <div className="muted">Ще се премахнат {fmtInt(rmCount)} реда. Действието не може да се върне.</div>
            <div className="filters">
              <button className="btn" disabled={busy || rmCount === 0} onClick={doRemove}>Премахни</button>
              <button className="btn outline" disabled={busy} onClick={() => setRmOpen(false)}>Отказ</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
