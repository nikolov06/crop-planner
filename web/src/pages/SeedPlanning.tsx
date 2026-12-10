import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { WideTableContainer } from '../lib/WideTable'
import { DensityToggle } from '../lib/density'
import { FileInput, FileSpreadsheet, Undo2 } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { fmtArea, fmtInt, cropColor, cropLabel } from '../lib/format'
import { ColumnPicker, useHiddenCols } from '../lib/columns'
import { useTable } from '../lib/tablehead'
import type { ColDef } from '../lib/tablefilter'
import { OVERAGE_MODE_LABEL, calcRow, overageMark, round1, round2, type Calc, type Crop, type Variety, type Batch, type Overage, type OverageMode, type SeedPrice, type Source } from '../lib/seedcalc'
import { canEditOrg, loadSeedData, loadSeasons, saveOverageMode, seedLine, type Planting, type PSeed, type Repro, type SeedLine } from '../lib/seeddata'
import { bold, downloadXlsxBook, red, type Cell } from '../lib/xlsx'
import { useConfirm } from '../lib/confirm'
import { Tip } from '../lib/Tip'
import SeedImport from './SeedImport'
import { OIL_TYPES, herbLabel, planMatchAll, sortForPlan, type Breeder } from '../lib/seedtech'
import { GROUP_MODES, buildGroups, isGroupMode, qtyText, totals as groupTotals, type Group, type GroupMode, type ItemQty, type Totals } from '../lib/seedgroup'

// търсенето, „Само без сорт“ и групирането се помнят в браузъра; филтрите и сортирането в колоните – в useTable('seeds')
const VIEW_KEY = 'crop-planner.seeds.view.v1'
type SavedView = { q: string; onlyEmpty: boolean; group: GroupMode }
function loadView(): Partial<SavedView> {
  try { const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}'); return v && typeof v === 'object' ? v : {} } catch { return {} }
}
const str = (x: unknown) => (typeof x === 'string' ? x : '')
const POT_RANK: Record<string, number> = { 'лоша': 1, 'средна': 2, 'добра': 3, 'много добра': 4 }

// заглавията в таблицата (по-кратки от имената в избора на колони) и подсказките им
const NUM_COLS = new Set(['area', 'tkw', 'germ', 'gsm', 'seeds', 'rate', 'ovpct', 'need', 'withov', 'ovdiff', 'price', 'value', 'eurda'])
const HEAD_LABEL: Record<string, string> = { base: 'База', oil: 'Масло', herb: 'Херб. техн.', tkw: 'Маса 1000 сем., г', germ: 'Кълняемост, %', gsm: 'Кълняеми сем./м²', seeds: 'Сем./м²', plan: 'План. техн.', ovpct: '% Презастъпване', ovdiff: 'Разлика поле − култура' }
const HEAD_TITLE: Record<string, string> = {
  plan: 'Планирана технология на БЗС (тип масло)', oil: 'Тип масло на назначения хибрид', herb: 'Хербицидна технология на назначения хибрид',
  breeder: 'Селекционер на назначения хибрид (от сорта)', tkw: 'Маса на 1000 семена (абсолютна маса), г', germ: 'Лабораторна кълняемост на партидата, %', gsm: 'Брой кълняеми семена на м² (норма на сеитба)',
  seeds: 'Брой семена/м² = CEILING(кълняеми ÷ кълняемост)', ovpct: 'Презастъпване: Р = ръчен за реда, П = от обработваемото поле (слети / редови, само в режим „По поле“), К = default на културата', need: 'Без презастъпване', withov: 'Нужда × (1 + презастъпване %) – от нея е заявката',
  price: 'Избраната оферта за сорта и сезона', value: 'С презастъпване × цена',
  ovdiff: 'Колко повече (+) или по-малко (−) е „С презастъпване“ в режим „По поле“ спрямо „По култура“ (т / торби). Ръчният % на реда е еднакъв и в двата режима → 0.',
}
// режимът на преразхода за сезона – обяснение за потвърждението и подсказката
const MODE_TEXT: Record<OverageMode, string> = {
  work_field: 'ръчен % на реда → % на обработваемото поле (слети / редови) → default на културата',
  crop: 'ръчен % на реда → default на културата (процентите на полетата не участват)',
}

type LastImport = { import_id: string; created_at: string; rows_applied: number; file_name: string | null }

// bg-BG: запетая за десетични, интервал за хиляди
const nf = (d: number) => new Intl.NumberFormat('bg-BG', { minimumFractionDigits: d, maximumFractionDigits: d })
const NF = [nf(0), nf(1), nf(2)]
const fmtN = (v: number | null | undefined, d: 0 | 1 | 2) => (v == null ? '' : NF[d].format(v))
const fmtQ = (v: number | null | undefined, packs: boolean) => fmtN(v, packs ? 1 : 2)
const fmtMaybe = (v: number | null | undefined) => (v == null ? '' : new Intl.NumberFormat('bg-BG', { maximumFractionDigits: 2 }).format(v))
const UNIT_TEXT: Record<SeedPrice['unit'], string> = { pack: 'торба', t: 'т', kg: 'кг' }
const SRC_TEXT: Record<Exclude<Source, null>, string> = { bzs: 'за това БЗС', batch: 'от партидата', variety: 'от сорта' }
const EMPTY = '__empty'
const uniq = (xs: (string | null | undefined)[]) => Array.from(new Set(xs.filter((x): x is string => !!x)))
const parseNum = (s: string) => { const t = s.replace(/\s/g, '').replace(',', '.'); return t === '' ? null : Number(t) }
const OV_MAX = 50
// маркер Р / П / К до % презастъпване (tooltip – откъде е)
function OvMark({ o }: { o: Overage }) {
  const m = overageMark(o)
  return <Tip text={m.title} className={`ov-mark ov-${o.source}`}>{m.letter}</Tip>
}
const ovSourceText = (o: Overage) => (o.source === 'manual' ? 'ръчно' : o.source === 'work_field' ? `обработваемо поле ${o.workField ?? ''} – ${o.kind === 'solid' ? 'слети' : 'редови'}` : 'default на културата')

// клетка, която се редактира с клик: Enter/излизане записва, Esc отказва; празно = връща стойността по подразбиране
function EditCell({ value, display, onSave, disabled, title, label, allowZero }: {
  value: number | null; display: ReactNode; onSave: (v: number | null) => Promise<void>; disabled?: boolean; title?: string; label: string
  /** 0 е валидна стойност (напр. презастъпване) */
  allowZero?: boolean
}) {
  const [edit, setEdit] = useState(false)
  const [text, setText] = useState('')
  if (disabled) return <span title={title}>{display}</span>
  const start = () => { setText(value == null ? '' : String(value).replace('.', ',')); setEdit(true) }
  if (!edit) {
    return (
      <span role="button" tabIndex={0} title={title ? `${title} · клик за промяна` : 'Клик за промяна'} style={{ cursor: 'text', display: 'inline-block', minWidth: 28 }}
        onClick={(e) => { e.stopPropagation(); start() }}
        onKeyDown={(e) => { if (e.key === 'Enter') start() }}>
        {display === '' || display == null ? <span className="empty">·</span> : display}
      </span>
    )
  }
  const commit = async () => {
    setEdit(false)
    const v = parseNum(text)
    if (v != null && (allowZero ? !(v >= 0) : !(v > 0))) return
    if (v === value) return
    await onSave(v)
  }
  return (
    <input className="input cell-in" autoFocus inputMode="decimal" aria-label={label} value={text}
      onClick={(e) => e.stopPropagation()} onChange={(e) => setText(e.target.value)}
      onBlur={() => void commit()} onKeyDown={(e) => { if (e.key === 'Enter') void commit(); if (e.key === 'Escape') setEdit(false) }} />
  )
}

export default function SeedPlanning() {
  const colPrefs = useHiddenCols('seeds', ['ovdiff'])
  const vis = colPrefs.vis
  const pickerItems = [
    { key: 'company', label: 'Фирма' }, { key: 'base', label: 'Стопанска база' }, { key: 'crop', label: 'Култура' }, { key: 'area', label: 'Площ, дка' }, { key: 'potential', label: 'Потенциал' },
    { key: 'plan', label: 'Планирана техн.' }, { key: 'variety', label: 'Сорт / хибрид' }, { key: 'oil', label: 'Масло (хибрид)' }, { key: 'herb', label: 'Херб. техн. (хибрид)' }, { key: 'breeder', label: 'Селекционер' }, { key: 'repro', label: 'Размножение' }, { key: 'origin', label: 'Произход' },
    { key: 'tkw', label: 'Маса 1000 сем., г' }, { key: 'germ', label: 'Кълняемост, %' }, { key: 'gsm', label: 'Кълняеми сем./м²' }, { key: 'seeds', label: 'Семена/м²' },
    { key: 'rate', label: 'Норма' }, { key: 'ovpct', label: '% Презастъпване' }, { key: 'need', label: 'Нужда' }, { key: 'withov', label: 'С презастъпване' }, { key: 'ovdiff', label: 'Разлика (поле − култура)' },
    { key: 'price', label: 'Цена' }, { key: 'value', label: 'Стойност EUR' }, { key: 'eurda', label: 'EUR/дка' },
  ]
  const shownCols = pickerItems.filter((i) => vis(i.key)).length + 2
  const [plantings, setPlantings] = useState<Planting[]>([])
  const [crops, setCrops] = useState<Crop[]>([])
  const [varieties, setVarieties] = useState<Variety[]>([])
  const [batches, setBatches] = useState<Batch[]>([])
  const [repros, setRepros] = useState<Repro[]>([])
  const [pseeds, setPseeds] = useState<PSeed[]>([])
  const [prices, setPrices] = useState<Map<string, SeedPrice>>(new Map())
  const [pricesOk, setPricesOk] = useState(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  // режим на преразхода за сезона (организацията на БЗС); ok = false – миграцията още не е приложена
  const [ovMode, setOvMode] = useState<{ mode: OverageMode; ok: boolean; orgId: string | null; seasonId: number | null; season: string; canEdit: boolean }>(
    { mode: 'crop', ok: false, orgId: null, seasonId: null, season: '', canEdit: false })
  const [busy, setBusy] = useState(false)

  const [saved] = useState(loadView)
  const [q, setQ] = useState(str(saved.q))
  const [onlyEmpty, setOnlyEmpty] = useState(saved.onlyEmpty === true)
  const [group, setGroup] = useState<GroupMode>(isGroupMode(saved.group) ? saved.group : 'none')
  const [closedG, setClosedG] = useState<Set<string>>(new Set())
  const [breeders, setBreeders] = useState<Breeder[]>([])
  useEffect(() => {
    const v: SavedView = { q, onlyEmpty, group }
    try { localStorage.setItem(VIEW_KEY, JSON.stringify(v)) } catch { /* без localStorage */ }
  }, [q, onlyEmpty, group])
  const [bulkPlan, setBulkPlan] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())

  const [varietyId, setVarietyId] = useState('')
  const [batchId, setBatchId] = useState('')
  const [reproF, setReproF] = useState('') // Размножение (отделно от партидата)
  const [rate, setRate] = useState('')
  const [packInput, setPackInput] = useState('')
  const [qTkw, setQTkw] = useState('')
  const [qGerm, setQGerm] = useState('')
  const [qRate, setQRate] = useState('')
  const [qOv, setQOv] = useState('')
  const [importOpen, setImportOpen] = useState(false)
  const [lastImport, setLastImport] = useState<LastImport | null>(null)
  const [confirm, confirmNode] = useConfirm()

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const seasons = await loadSeasons()
      const sid = seasons.find((s) => s.is_current)?.season_id ?? seasons[0]?.season_id
      if (sid == null) throw new Error('Няма текущ сезон.')
      const d = await loadSeedData(sid)
      const li = await supabase.from('seed_import').select('import_id,created_at,rows_applied,file_name')
        .eq('season_id', sid).is('undone_at', null).order('created_at', { ascending: false }).limit(1)
      setLastImport(!li.error ? ((li.data ?? [])[0] as LastImport | undefined) ?? null : null)
      setCrops(d.crops); setVarieties(d.varieties); setBatches(d.batches); setRepros(d.repros); setPseeds(d.pseeds)
      setPlantings(d.plantings); setPrices(d.prices); setPricesOk(d.pricesOk); setBreeders(d.breeders)
      const orgId = d.plantings[0]?.organization_id ?? null
      setOvMode({ mode: d.overage.modeFor(orgId), ok: d.overage.ok, orgId, seasonId: sid, season: seasons.find((s) => s.season_id === sid)?.label ?? '',
        canEdit: orgId != null && d.overage.ok && await canEditOrg(orgId) })
    } catch (e) {
      setError((e as Error).message)
    }
    setLoading(false)
  }
  useEffect(() => { void load() }, [])

  const cropById = useMemo(() => new Map(crops.map((c) => [c.crop_id, c])), [crops])
  const breederName = useMemo(() => new Map(breeders.map((b) => [b.breeder_id, b.name])), [breeders])
  // планирана технология има смисъл само за култури с хибриди с тип масло (засега слънчоглед)
  const techCrops = useMemo(() => new Set(varieties.filter((v) => v.oil_type).map((v) => v.crop_id)), [varieties])
  const varById = useMemo(() => new Map(varieties.map((v) => [v.variety_id, v])), [varieties])
  const batchById = useMemo(() => new Map(batches.map((b) => [b.batch_id, b])), [batches])
  const reproById = useMemo(() => new Map(repros.map((r) => [r.reproduction_id, r.name])), [repros])
  const seedsByPlanting = useMemo(() => {
    const m = new Map<string, PSeed[]>()
    for (const s of pseeds) m.set(s.planting_id, [...(m.get(s.planting_id) ?? []), s])
    return m
  }, [pseeds])
  // селекционер(и) на назначените хибриди (само за четене, от сорта)
  const breedersOf = (p: Planting) => uniq((seedsByPlanting.get(p.planting_id) ?? []).map((r) => {
    const id = varById.get(r.variety_id)?.breeder_id
    return id != null ? breederName.get(id) : null
  }))
  const originByBatch = useMemo(() => {
    const m = new Map<string, string>()
    for (const s of pseeds) if (s.batch_id && s.seed_origin && !m.has(s.batch_id)) m.set(s.batch_id, s.seed_origin)
    return m
  }, [pseeds])

  // сметките за всяко БЗС (един или няколко реда семена)
  const linesByPlanting = useMemo(() => {
    const m = new Map<string, SeedLine[]>()
    for (const p of plantings) {
      const crop = cropById.get(p.crop_id)
      const rows = seedsByPlanting.get(p.planting_id) ?? []
      if (!crop || rows.length === 0) continue
      m.set(p.planting_id, rows.map((r) => seedLine(crop, r, r.batch_id ? batchById.get(r.batch_id) : undefined, varById.get(r.variety_id), prices.get(r.variety_id), p.work_field, p.overage_mode)))
    }
    return m
  }, [plantings, cropById, seedsByPlanting, batchById, varById, prices])

  // разлика „поле − култура“ за БЗС (сбор на редовете му); null – липсват данни
  const diffOf = (ls: SeedLine[] | undefined): number | null => {
    if (!ls?.length || ls.some((l) => l.diff == null)) return null
    return Math.round(ls.reduce((a, l) => a + (l.diff as number), 0) * 100) / 100
  }
  type Sum = { need: number | null; withOverage: number | null; value: number | null; noPrice: boolean; mismatch: boolean; missing: boolean }
  const sumFor = (ls: SeedLine[] | undefined): Sum | null => {
    if (!ls || ls.length === 0) return null
    const packs = ls[0].unit === 'packs'
    const r = (x: number) => (packs ? round1(x) : Math.round(x * 100) / 100)
    let need = 0, ov = 0, value = 0, any = false, missing = false, noPrice = false, mismatch = false
    for (const l of ls) {
      if (l.need == null || l.withOverage == null) { missing = true; continue }
      need += l.need; ov += l.withOverage; any = true
      if (l.value == null) noPrice = true; else value += l.value
      if (l.mismatch) mismatch = true
    }
    return { need: any ? r(need) : null, withOverage: any ? r(ov) : null, value: any && !noPrice ? Math.round(value * 100) / 100 : null, noPrice, mismatch, missing }
  }

  // партида = произход · МХЗ · кълняемост (размножението е отделно поле; показва се в етикета само когато не е избрано)
  const batchLabel = (b: Batch, withRepro = false) =>
    [withRepro && b.reproduction_id != null ? reproById.get(b.reproduction_id) : null, originByBatch.get(b.batch_id),
      b.tkw_g ? `Маса 1000 сем. ${fmtMaybe(b.tkw_g)} г` : null, b.germination_pct ? `кълняемост ${fmtMaybe(b.germination_pct)}%` : null].filter(Boolean).join(' · ') || 'без данни'

  // колоните: стойност за филтъра (както се вижда в таблицата) и за сортирането
  const repro0 = (r: PSeed) => { const b = r.batch_id ? batchById.get(r.batch_id) : undefined; return b?.reproduction_id != null ? reproById.get(b.reproduction_id) : null }
  const cols = useMemo<ColDef<Planting>[]>(() => {
    const vsOf = (p: Planting) => (seedsByPlanting.get(p.planting_id) ?? []).map((r) => varById.get(r.variety_id))
    const calc = (p: Planting) => {
      const ls = linesByPlanting.get(p.planting_id)
      return { ls, l0: ls?.[0], c: ls?.[0]?.calc, crop: cropById.get(p.crop_id), single: (ls?.length ?? 0) === 1, s: sumFor(ls) }
    }
    const t = (key: string, label: string, get: ColDef<Planting>['get'], extra?: Partial<ColDef<Planting>>): ColDef<Planting> => ({ key, label, kind: 'text', get, ...extra })
    const n = (key: string, label: string, get: (p: Planting) => number | null | undefined): ColDef<Planting> => ({ key, label, kind: 'num', get })
    return [
      t('name', 'Наименование', (p) => p.field_name),
      t('company', 'Фирма', (p) => p.company_name),
      t('base', 'Стопанска база', (p) => p.farm_base_name),
      t('crop', 'Култура', (p) => p.crop_name, { fmt: cropLabel }),
      n('area', 'Площ, дка', (p) => p.planted_area_da),
      t('potential', 'Потенциал', (p) => p.potential_name, { order: (a, b) => (POT_RANK[a] ?? 9) - (POT_RANK[b] ?? 9), sortGet: (p) => (p.potential_name ? POT_RANK[p.potential_name] ?? 9 : null) }),
      t('plan', 'Планирана техн.', (p) => p.planned_oil_type),
      t('variety', 'Сорт / хибрид', (p) => vsOf(p).map((v) => v?.name)),
      t('oil', 'Масло (хибрид)', (p) => vsOf(p).map((v) => v?.oil_type)),
      t('herb', 'Херб. техн. (хибрид)', (p) => vsOf(p).map((v) => herbLabel(v?.herbicide_tech))),
      t('breeder', 'Селекционер', (p) => breedersOf(p)),
      t('repro', 'Размножение', (p) => (seedsByPlanting.get(p.planting_id) ?? []).map(repro0)),
      t('origin', 'Произход', (p) => (seedsByPlanting.get(p.planting_id) ?? []).map((r) => r.seed_origin)),
      n('tkw', 'Маса 1000 сем., г', (p) => calc(p).c?.tkw),
      n('germ', 'Кълняемост, %', (p) => calc(p).c?.germ),
      n('gsm', 'Кълняеми сем./м²', (p) => { const x = calc(p); return x.l0 && x.crop?.seeding_method === 'solid' ? Number(x.l0.ps.target_rate) : null }),
      n('seeds', 'Семена/м²', (p) => { const x = calc(p); return x.single && x.c?.totalSeedsM2 != null ? x.c.totalSeedsM2 : null }),
      n('rate', 'Норма', (p) => { const x = calc(p); return !x.l0 || !x.single ? null : x.crop?.order_unit === 'kg' ? x.c?.kgDa : x.crop?.seeding_method === 'solid' ? x.c?.kgDaInfo : Number(x.l0.ps.target_rate) }),
      n('ovpct', '% Презастъпване', (p) => { const ls = calc(p).ls; return ls?.length && ls.every((l) => l.calc.overagePct === ls[0].calc.overagePct) ? ls[0].calc.overagePct : null }),
      n('need', 'Нужда', (p) => calc(p).s?.need),
      n('withov', 'С презастъпване', (p) => calc(p).s?.withOverage),
      n('ovdiff', 'Разлика (поле − култура)', (p) => diffOf(calc(p).ls)),
      n('price', 'Цена', (p) => calc(p).l0?.price?.price),
      n('value', 'Стойност EUR', (p) => calc(p).s?.value),
      n('eurda', 'EUR/дка', (p) => { const v = calc(p).s?.value; return v != null && (p.planted_area_da ?? 0) > 0 ? v / (p.planted_area_da as number) : null }),
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedsByPlanting, varById, batchById, reproById, breederName, linesByPlanting, cropById])

  // търсенето и „Само без сорт“ са преди филтрите в колоните
  const pre = useMemo(() => {
    const n = q.trim().toLowerCase()
    return plantings.filter((p) => {
      if (onlyEmpty && (seedsByPlanting.get(p.planting_id)?.length ?? 0) > 0) return false
      return !n || p.field_name.toLowerCase().includes(n)
    })
  }, [plantings, q, onlyEmpty, seedsByPlanting])
  const tbl = useTable('seeds', cols, pre, { hidden: colPrefs.hidden, search: { active: q.trim() !== '', clear: () => setQ('') }, extraActive: onlyEmpty, totalOverride: plantings.length })
  const view = tbl.view

  // ---- избор ----
  const selected = plantings.filter((p) => sel.has(p.planting_id))
  const selCrops = Array.from(new Set(selected.map((p) => p.crop_id)))
  const selCrop = selCrops.length === 1 ? cropById.get(selCrops[0]) : undefined
  const allShownSelected = view.length > 0 && view.every((p) => sel.has(p.planting_id))
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const toggleAll = () => setSel((s) => {
    const n = new Set(s)
    if (allShownSelected) view.forEach((p) => n.delete(p.planting_id)); else view.forEach((p) => n.add(p.planting_id))
    return n
  })

  const isPacks = selCrop?.order_unit === 'packs'
  const effectivePack = (varietyId ? varById.get(varietyId)?.seeds_per_pack : null) ?? selCrop?.default_seeds_per_pack ?? 0
  const packSize = packInput !== '' ? Number(packInput) : effectivePack
  // неактивните сортове не се предлагат за ново назначаване (вече назначените остават видими в таблицата)
  const cropVarieties = selCrop ? varieties.filter((v) => v.crop_id === selCrop.crop_id && (v.is_active !== false || v.variety_id === varietyId)) : []
  // избраните БЗС с една и съща планирана технология → първо хибридите със същия тип масло
  const selPlans = uniq(selected.map((p) => p.planned_oil_type))
  const selPlan = selPlans.length === 1 && selected.every((p) => p.planned_oil_type) ? selPlans[0] : null
  const varGroups = sortForPlan(cropVarieties, selPlan)
  const varBatches = batches.filter((b) => b.variety_id === varietyId)
  const reproOptions = Array.from(new Set(varBatches.map((b) => b.reproduction_id).filter((x): x is number => x != null)))
    .map((id) => ({ id: String(id), name: reproById.get(id) ?? String(id) })).sort((a, b) => a.name.localeCompare(b.name, 'bg'))
  const shownBatches = reproF ? varBatches.filter((b) => String(b.reproduction_id) === reproF) : varBatches

  async function apply() {
    if (!selCrop || !varietyId || !(Number(rate) > 0)) return
    setBusy(true); setMsg(null); setError(null)
    const ids = selected.map((p) => p.planting_id)
    const origin = batchId ? originByBatch.get(batchId) ?? null : null
    // смяна на сорта: старите редове се махат без архив (културата не се сменя)
    const del = selSeedIds.length
      ? await supabase.rpc('delete_plan_rows', { p_module: 'seed', p_ids: selSeedIds, p_reason: 'skip' })
      : { error: null }
    if (del.error) { setError(del.error.message); setBusy(false); return }
    const rows = selected.filter((p) => (p.planted_area_da ?? 0) > 0).map((p) => ({
      organization_id: p.organization_id,
      planting_id: p.planting_id,
      variety_id: varietyId,
      batch_id: batchId || null,
      area_da: p.planted_area_da,
      target_rate: Number(rate),
      seed_origin: origin,
    }))
    const ins = await supabase.from('planting_seed').insert(rows)
    if (ins.error) { setError(ins.error.message); setBusy(false); return }
    setMsg(`Записано за ${rows.length} БЗС.`)
    setSel(new Set()); setRate(''); setBatchId(''); setReproF('')
    await load()
    setBusy(false)
  }

  // масово: МХЗ, кълняемост, кълняеми/м² (норма) за избраните БЗС с назначен сорт; празно поле = без промяна
  const selSeedIds = selected.flatMap((p) => (seedsByPlanting.get(p.planting_id) ?? []).map((s) => s.planting_seed_id))
  async function applyQuality() {
    const patch: Record<string, number> = {}
    const t = parseNum(qTkw), g = parseNum(qGerm), r = parseNum(qRate)
    if (t != null) { if (!(t > 0)) return setError('Маса 1000 сем. трябва да е число над 0.'); patch.tkw_g = t }
    if (g != null) { if (!(g > 0 && g <= 100)) return setError('Кълняемостта трябва да е между 0 и 100 %.'); patch.germination_pct = g }
    if (r != null) { if (!(r > 0)) return setError('Нормата трябва да е число над 0.'); patch.target_rate = r }
    const o = parseNum(qOv)
    if (o != null) { if (!(o >= 0 && o <= OV_MAX)) return setError(`% Презастъпване трябва да е между 0 и ${OV_MAX}.`); patch.overage_pct = round2(o) }
    if (Object.keys(patch).length === 0 || selSeedIds.length === 0) return
    setBusy(true); setMsg(null); setError(null)
    const u = await supabase.from('planting_seed').update(patch).in('planting_seed_id', selSeedIds).select('planting_seed_id')
    if (u.error) setError(u.error.message)
    else { setMsg(`Зададено за ${u.data?.length ?? 0} реда семена.`); setQTkw(''); setQGerm(''); setQRate(''); setQOv(''); await load() }
    setBusy(false)
  }
  async function resetSelected(what: 'quality' | 'manual' | 'overage') {
    if (selSeedIds.length === 0) return
    setBusy(true); setMsg(null); setError(null)
    const patch = what === 'quality' ? { tkw_g: null, germination_pct: null } : what === 'manual' ? { rate_kg_da_manual: null } : { overage_pct: null }
    const u = await supabase.from('planting_seed').update(patch).in('planting_seed_id', selSeedIds).select('planting_seed_id')
    if (u.error) setError(u.error.message)
    else { setMsg(what === 'quality' ? `Масата на 1000 семена и кълняемостта се взимат от партидата/сорта за ${u.data?.length ?? 0} реда.` : what === 'manual' ? `Върнати изчислените норми за ${u.data?.length ?? 0} реда.` : `Ръчното презастъпване е изчистено за ${u.data?.length ?? 0} реда – отново от обработваемото поле / културата.`); await load() }
    setBusy(false)
  }

  // редакция в клетка (само за БЗС с един ред семена)
  async function patchSeed(ps: PSeed, patch: Partial<PSeed>) {
    setError(null)
    const u = await supabase.from('planting_seed').update(patch).eq('planting_seed_id', ps.planting_seed_id).select('*')
    if (u.error) { setError(u.error.message); return }
    if (!u.data?.length) { setError('Не е записано – вероятно нямаш права за това БЗС.'); return }
    const row = u.data[0] as PSeed
    setPseeds((all) => all.map((s) => (s.planting_seed_id === row.planting_seed_id ? row : s)))
  }

  // планирана технология (плана на БЗС за сезона): в клетка или масово за избраните
  async function savePlan(ids: string[], v: string) {
    if (ids.length === 0) return
    setError(null)
    const u = await supabase.from('field_planting').update({ planned_oil_type: v || null }).in('planting_id', ids).select('planting_id')
    if (u.error) { setError(u.error.message); return }
    const done = new Set((u.data ?? []).map((x: { planting_id: string }) => x.planting_id))
    if (done.size < ids.length) setError(`Записано за ${done.size} от ${ids.length} БЗС – за останалите вероятно нямаш права.`)
    setPlantings((ps) => ps.map((p) => (done.has(p.planting_id) ? { ...p, planned_oil_type: v || null } : p)))
    return done.size
  }
  async function applyBulkPlan() {
    setBusy(true); setMsg(null)
    const ids = selected.filter((p) => techCrops.has(p.crop_id)).map((p) => p.planting_id)
    const skipped = selected.length - ids.length
    if (ids.length === 0) { setError('Сред избраните няма БЗС с култура, за която има технология (напр. слънчоглед).'); setBusy(false); return }
    const ok = await confirm(`${bulkPlan === EMPTY ? 'Да изчистя' : `Да задам „${bulkPlan}“ като`} планираната технология за ${ids.length} БЗС?${skipped ? `\n${skipped} БЗС от други култури се пропускат.` : ''}`, { ok: bulkPlan === EMPTY ? 'Изчисти' : 'Задай' })
    if (!ok) { setBusy(false); return }
    const n = await savePlan(ids, bulkPlan === EMPTY ? '' : bulkPlan)
    if (n != null) { setMsg(`Планираната технология е ${bulkPlan === EMPTY ? 'изчистена' : `„${bulkPlan}“`} за ${n} БЗС${skipped ? ` (${skipped} от други култури – пропуснати)` : ''}.`); setBulkPlan('') }
    setBusy(false)
  }

  async function undoImport() {
    if (!lastImport) return
    const when = new Date(lastImport.created_at).toLocaleString('bg-BG')
    const ok = await confirm(`Да отменя ли импорта от ${when} (${lastImport.file_name ?? 'таблица'}, ${lastImport.rows_applied} БЗС)?\nСортовете и нормите на тези БЗС ще се върнат както бяха преди импорта.`, { ok: 'Отмени импорта', danger: true })
    if (!ok) return
    setBusy(true); setMsg(null); setError(null)
    const res = await supabase.rpc('undo_seed_import', { p_import_id: lastImport.import_id })
    if (res.error) setError(res.error.message)
    else { setMsg(`Импортът е отменен: върнати ${res.data} БЗС.`); await load() }
    setBusy(false)
  }

  async function savePack() {
    if (!varietyId || !(packSize > 0)) return
    setBusy(true); setMsg(null); setError(null)
    const up = await supabase.from('variety').update({ seeds_per_pack: packSize }).eq('variety_id', varietyId)
    if (up.error) setError(up.error.message)
    else { setMsg(`Запазени ${fmtInt(packSize)} семена в торба за „${varById.get(varietyId)?.name}“.`); setPackInput(''); await load() }
    setBusy(false)
  }

  async function clearSeeds() {
    if (selected.length === 0) return
    setBusy(true); setMsg(null); setError(null)
    // изчистването е премахване на план → в архива
    const del = selSeedIds.length
      ? await supabase.rpc('delete_plan_rows', { p_module: 'seed', p_ids: selSeedIds, p_reason: selSeedIds.length > 1 ? 'bulk_delete' : 'manual_delete' })
      : { error: null }
    if (del.error) setError(del.error.message)
    else { setMsg(`Изчистени семена за ${selected.length} БЗС.`); setSel(new Set()); await load() }
    setBusy(false)
  }

  // ---- суми за показаните ----
  const totals = useMemo(() => {
    let area = 0, t = 0, packs = 0, value = 0, noPrice = 0, missing = 0
    for (const p of view) {
      area += p.planted_area_da ?? 0
      const ls = linesByPlanting.get(p.planting_id)
      const s = sumFor(ls)
      if (s?.missing) missing++
      if (!s || s.withOverage == null) continue
      if (ls?.[0]?.unit === 'packs') packs += s.withOverage; else t += s.withOverage
      if (s.value != null) value += s.value; else noPrice++
    }
    return { area, t, packs, value, noPrice, missing }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, linesByPlanting])

  // ---- групиране ----
  const qtyOf = (p: Planting): ItemQty => {
    const ls = linesByPlanting.get(p.planting_id)
    const s = sumFor(ls)
    return { area: p.planted_area_da ?? 0, unit: ls?.[0]?.unit ?? null, need: s?.need ?? null, withOverage: s?.withOverage ?? null, value: s?.value ?? null, noPrice: !!s && s.withOverage != null && s.value == null }
  }
  const groupKeyFns = (m: GroupMode): ((p: Planting) => string)[] => {
    const base = (p: Planting) => p.farm_base_name ?? '— без база'
    const br = (p: Planting) => ((seedsByPlanting.get(p.planting_id)?.length ?? 0) === 0 ? '— без сорт' : breedersOf(p).join(', ') || '— без селекционер')
    return m === 'base' ? [base] : m === 'breeder' ? [br] : m === 'base_breeder' ? [base, br] : m === 'breeder_base' ? [br, base] : []
  }
  const groups = useMemo(() => buildGroups(view, groupKeyFns(group), qtyOf),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [view, group, linesByPlanting, seedsByPlanting, varById, breederName])
  const totText = (t: Totals) => [`${t.n} БЗС`, `${fmtArea(t.area)} дка`,
    qtyText(t.need, (v, d) => fmtN(v, d)) && `нужда ${qtyText(t.need, (v, d) => fmtN(v, d))}`,
    qtyText(t.withOverage, (v, d) => fmtN(v, d)) && `с презастъпване ${qtyText(t.withOverage, (v, d) => fmtN(v, d))}`,
    t.anyValue ? `${fmtN(t.value, 2)} EUR` : ''].filter(Boolean).join(' · ')
  const toggleG = (k: string) => setClosedG((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })

  const isSolid = selCrop?.seeding_method === 'solid'
  const rateLabel = selCrop ? (isSolid ? 'Норма, кълняеми семена/м²' : 'Норма, семена/дка') : 'Норма'
  const preview = useMemo(() => {
    if (!selCrop || !(Number(rate) > 0)) return null
    const b = batchId ? batchById.get(batchId) : undefined
    const area = selected.reduce((s, p) => s + (p.planted_area_da ?? 0), 0)
    const v = varietyId ? varById.get(varietyId) : undefined
    const vv = v ? { ...v, seeds_per_pack: packSize > 0 ? packSize : v.seeds_per_pack } : undefined
    const c0 = calcRow(selCrop, { area_da: area, target_rate: Number(rate), overage_pct: null }, b, vv)
    // „с презастъпване“ – по БЗС, защото презастъпването зависи от обработваемото поле
    const per = selected.filter((p) => (p.planted_area_da ?? 0) > 0)
      .map((p) => calcRow(selCrop, { area_da: p.planted_area_da as number, target_rate: Number(rate), overage_pct: null }, b, vv, p.work_field, p.overage_mode))
    const sum = (k: 't' | 'packs') => (per.length === 0 || per.some((x) => x[k] == null) ? c0[k] : per.reduce((s, x) => s + (x[k] as number), 0))
    const c: Calc = { ...c0, t: sum('t'), packs: sum('packs') }
    return { area, c }
  }, [selCrop, rate, batchId, selected, batchById, varietyId, packSize, varById])

  // ---- клетки ----
  const priceText = (p: SeedPrice) => `${fmtN(p.price, 2)} /${UNIT_TEXT[p.unit]}`
  const priceTitle = (p: SeedPrice) => `${p.supplier ?? ''}${p.own ? ' · вътрешна цена' : ''}${p.offers && p.offers > 1 ? ` · ${p.offers} оферти` : ''}`
  const qtyUnit = (packs: boolean) => <span className="muted"> {packs ? 'торби' : 'т'}</span>

  // ефектът от „По поле“ спрямо „По култура“ за показаните БЗС (т и торби поотделно)
  const diffTotal = useMemo(() => {
    let t = 0, packs = 0
    for (const p of view) for (const l of linesByPlanting.get(p.planting_id) ?? []) { if (l.diff == null) continue; if (l.unit === 'packs') packs += l.diff; else t += l.diff }
    const f = (v: number, d: 0 | 1 | 2) => `${v > 0 ? '+' : ''}${fmtN(Math.round(v * 100) / 100, d)}`
    return [t ? `${f(t, 2)} т` : '', packs ? `${f(packs, 1)} торби` : ''].filter(Boolean).join(', ')
  }, [view, linesByPlanting])

  async function switchOverage(m: OverageMode) {
    if (!ovMode.orgId || ovMode.seasonId == null || m === ovMode.mode) return
    const ok = await confirm(`Количествата за сезон ${ovMode.season} ще се преизчислят по „${OVERAGE_MODE_LABEL[m]}“:\n${MODE_TEXT[m]}.\n\nРъчният % на реда остава с предимство. Засяга планирането, рекапитулацията и заявката за целия сезон.`, { ok: `Превключи на „${OVERAGE_MODE_LABEL[m]}“` })
    if (!ok) return
    setBusy(true); setMsg(null); setError(null)
    const err = await saveOverageMode(ovMode.orgId, ovMode.seasonId, m)
    if (err) setError(`Режимът не е сменен: ${err}`)
    else { setMsg(`Преразходът за сезон ${ovMode.season} е „${OVERAGE_MODE_LABEL[m]}“.`); await load() }
    setBusy(false)
  }

  function exportXlsx() {
    const headers = ['БЗС', 'Фирма', 'Стопанска база', 'Култура', 'Потенциал', 'Площ, дка', 'Планирана технология', 'Сорт / хибрид', 'Тип масло (хибрид)', 'Херб. техн. (хибрид)', 'Селекционер', 'Добавка', 'Размножение', 'Произход',
      'Маса 1000 сем., г', 'Кълняемост, %', 'Кълняеми сем./м²', 'Семена/м²', 'Норма', 'Ед. норма', 'Ръчна норма', '% Презастъпване', 'Презастъпване от', 'Нужда', 'С презастъпване', 'Ед. количество', 'Разлика поле − култура',
      'Доставчик', 'Цена EUR без ДДС', 'Ед. цена', 'Стойност EUR', 'EUR/дка', 'Забележка']
    const rowsFor = (p: Planting): Cell[][] => {
      const out: Cell[][] = []
      const crop = cropById.get(p.crop_id)
      const ls = linesByPlanting.get(p.planting_id) ?? []
      const head: Cell[] = [p.field_name, p.company_name, p.farm_base_name, p.crop_name, p.potential_name ?? null]
      if (ls.length === 0 || !crop) { out.push([...head, p.planted_area_da, p.planned_oil_type ?? null, ...Array(headers.length - head.length - 2).fill(null)]); return out }
      for (const l of ls) {
        const b = l.ps.batch_id ? batchById.get(l.ps.batch_id) : undefined
        const kg = crop.order_unit === 'kg'
        const solid = crop.seeding_method === 'solid'
        const area = ls.length > 1 ? Number(l.ps.area_da) : p.planted_area_da
        const v = varById.get(l.ps.variety_id)
        const mis = planMatchAll(p.planned_oil_type, [v?.oil_type]) === 'mismatch'
        out.push([...head, area, p.planned_oil_type ?? null,
          v?.name ?? '', mis ? red(v?.oil_type ?? '') : v?.oil_type ?? null, herbLabel(v?.herbicide_tech), v?.breeder_id != null ? breederName.get(v.breeder_id) ?? null : null, l.ps.addon ?? null, b?.reproduction_id != null ? reproById.get(b.reproduction_id) ?? null : null, l.ps.seed_origin,
          l.calc.tkw, l.calc.germ, solid ? Number(l.ps.target_rate) : null, l.calc.totalSeedsM2 == null ? null : round1(l.calc.totalSeedsM2),
          kg ? l.calc.kgDa : solid ? l.calc.kgDaInfo : Number(l.ps.target_rate), kg ? 'кг/дка' : solid ? 'кг/дка (инф.)' : 'сем./дка',
          l.calc.manual, l.calc.overagePct, ovSourceText(l.calc.overage), l.need ?? (l.calc.missing ? red('липсват данни') : null), l.withOverage ?? (l.calc.missing ? red('липсват данни') : null), l.unit === 'packs' ? 'торби' : 'т', l.diff,
          l.price?.supplier ?? null, l.price?.price ?? null, l.price ? UNIT_TEXT[l.price.unit] : null, l.value,
          l.value != null && area ? Math.round((l.value / Number(area)) * 100) / 100 : null,
          l.calc.missing ? red(`липсват данни${l.calc.missingWhat.length ? `: ${l.calc.missingWhat.join(', ')}` : ''}`) : null])
      }
      return out
    }
    const iNeed = headers.indexOf('Нужда'), iOv = headers.indexOf('С презастъпване'), iU = headers.indexOf('Ед. количество'), iVal = headers.indexOf('Стойност EUR'), iNote = headers.indexOf('Забележка')
    const subRow = (g: Group<Planting>): Cell[] => {
      const r: Cell[] = Array(headers.length).fill(null)
      const q = (x: { packs: number; t: number }): Cell => (x.packs && x.t ? qtyText(x, (v, d) => fmtN(v, d)) : x.packs ? bold(x.packs) : x.t ? bold(x.t) : null)
      r[0] = bold(`${'  '.repeat(g.level)}${g.label} – общо (${g.tot.n} БЗС)`)
      r[4] = bold(Math.round(g.tot.area * 100) / 100)
      r[iNeed] = q(g.tot.need); r[iOv] = q(g.tot.withOverage)
      r[iU] = (g.tot.withOverage.packs && !g.tot.withOverage.t ? 'торби' : g.tot.withOverage.t && !g.tot.withOverage.packs ? 'т' : null)
      r[iVal] = g.tot.anyValue ? bold(g.tot.value) : null
      r[iNote] = [g.tot.missing ? `${g.tot.missing} БЗС: липсват данни` : '', g.tot.noPrice ? `${g.tot.noPrice} БЗС без цена` : ''].filter(Boolean).join('; ') || null
      return r
    }
    const rows: Cell[][] = []
    const walk = (g: Group<Planting>) => {
      rows.push(subRow(g))
      if (g.children.length) g.children.forEach(walk); else g.items.forEach((p) => rows.push(...rowsFor(p)))
    }
    if (group === 'none') view.forEach((p) => rows.push(...rowsFor(p)))
    else { groups.forEach(walk); rows.push([]); rows.push(subRow({ key: 'all', label: 'ОБЩО', level: 0, items: view, children: [], tot: groupTotals(view.map(qtyOf)) })) }
    downloadXlsxBook(`планиране_семена_${new Date().toISOString().slice(0, 10)}.xlsx`, [{
      name: 'Планиране семена', headers, rows,
      headRows: [[`Сезон ${ovMode.season} · Преразход: ${OVERAGE_MODE_LABEL[ovMode.mode]} (${MODE_TEXT[ovMode.mode]})`]],
    }])
  }

  const renderRow = (p: Planting) => {
              const rows = seedsByPlanting.get(p.planting_id) ?? []
              const r0 = rows[0]
              const crop = cropById.get(p.crop_id)
              const b0 = r0?.batch_id ? batchById.get(r0.batch_id) : undefined
              const ls = linesByPlanting.get(p.planting_id)
              const l0 = ls?.[0]
              const c = l0?.calc
              const s = sumFor(ls)
              const single = rows.length === 1
              const solid = crop?.seeding_method === 'solid'
              const kg = crop?.order_unit === 'kg'
              const packs = l0?.unit === 'packs'
              const v0 = r0 ? varById.get(r0.variety_id) : undefined
              const dflt = (field: 'tkw_g' | 'germination_pct') => {
                const bv = b0?.[field]; const vv = v0?.[field]
                return bv != null ? `партида: ${fmtMaybe(bv)}` : vv != null ? `сорт: ${fmtMaybe(vv)}` : 'няма стойност по подразбиране'
              }
              const qualityCell = (field: 'tkw_g' | 'germination_pct', val: number | null | undefined, src: Source) => (
                <EditCell value={r0?.[field] ?? null} label={field === 'tkw_g' ? 'Маса 1000 сем., г' : 'Кълняемост, %'} disabled={!single}
                  title={src ? `${SRC_TEXT[src]}${src === 'bzs' ? ` (по подразбиране – ${dflt(field)}); празно връща подразбиращата се` : ''}` : dflt(field)}
                  display={val == null ? '' : <span className={src === 'bzs' ? 'own-val' : undefined}>{fmtMaybe(val)}</span>}
                  onSave={(v) => patchSeed(r0, { [field]: v } as Partial<PSeed>)} />
              )
              const price = l0?.price
              const sameVariety = !!ls && ls.every((l) => l.ps.variety_id === l0?.ps.variety_id)
              const vs = rows.map((r) => varById.get(r.variety_id))
              const oils = uniq(vs.map((v) => v?.oil_type)), herbs = uniq(vs.map((v) => v?.herbicide_tech))
              const pm = planMatchAll(p.planned_oil_type, rows.map((r) => varById.get(r.variety_id)?.oil_type))
              return (
                <tr key={p.planting_id} className={`row ${sel.has(p.planting_id) ? 'open' : ''}`} onClick={() => toggle(p.planting_id)}>
                  <td onClick={(e) => e.stopPropagation()}><label className="chk-hit"><input type="checkbox" checked={sel.has(p.planting_id)} onChange={() => toggle(p.planting_id)} aria-label={`Избери ${p.field_name}`} /></label></td>
                  <td><span className="name"><span className="name-text" title={p.field_name}>{p.field_name}</span></span></td>
                  {vis('company') && (<td>{p.company_name ?? <span className="empty">—</span>}</td>)}
                  {vis('base') && (<td>{p.farm_base_name ?? <span className="empty">—</span>}</td>)}
                  {vis('crop') && (<td><span className="crop crop-main"><span className="dot" style={{ background: cropColor(p.crop_name) }} />{cropLabel(p.crop_name)}</span></td>)}
                  {vis('area') && (<td className="num">{fmtArea(p.planted_area_da)}</td>)}
                  {vis('potential') && (<td>{p.potential_name ?? <span className="empty">—</span>}</td>)}
                  {vis('plan') && (<td>{p.planned_oil_type ?? <span className="empty">—</span>}</td>)}
                  {vis('variety') && (<td>{pm === 'mismatch' && <span className="chip warn" style={{ marginRight: 4 }} title={`Планирано ${p.planned_oil_type}, хибридът е ${oils.join(', ')}`}>не отговаря на плана ({p.planned_oil_type})</span>}{r0 ? <>{v0?.name ?? '—'}{r0.addon ? <span className="muted"> + {r0.addon}</span> : null}{rows.length > 1 && <> <span className="chip" title="Няколко сорта на това БЗС – редакцията в клетка е само за БЗС с един сорт">+{rows.length - 1}</span></>}</> : <span className="empty">—</span>}</td>)}
                  {vis('oil') && (<td>{oils.length ? oils.join(', ') : <span className="empty">—</span>}</td>)}
                  {vis('herb') && (<td>{herbs.length ? herbs.map((h) => herbLabel(h)).join(', ') : <span className="empty">—</span>}</td>)}
                  {vis('breeder') && (<td>{breedersOf(p).join(', ') || <span className="empty">—</span>}</td>)}
                  {vis('repro') && (<td>{r0 && b0?.reproduction_id != null && reproById.get(b0.reproduction_id) ? reproById.get(b0.reproduction_id) : <span className="empty">—</span>}</td>)}
                  {vis('origin') && (<td>{r0?.seed_origin ?? <span className="empty">—</span>}</td>)}
                  {vis('tkw') && (<td className="num" onClick={(e) => e.stopPropagation()}>{r0 ? qualityCell('tkw_g', c?.tkw, c?.tkwSource ?? null) : ''}</td>)}
                  {vis('germ') && (<td className="num" onClick={(e) => e.stopPropagation()}>{r0 ? qualityCell('germination_pct', c?.germ, c?.germSource ?? null) : ''}</td>)}
                  {vis('gsm') && (<td className="num" onClick={(e) => e.stopPropagation()}>{r0 && solid
                    ? <EditCell value={Number(r0.target_rate)} label="Кълняеми сем./м²" disabled={!single} display={fmtN(Number(r0.target_rate), 0)} onSave={async (v) => { if (v != null) await patchSeed(r0, { target_rate: v }) }} />
                    : ''}</td>)}
                  {vis('seeds') && (<td className="num">{single && c?.totalSeedsM2 != null ? fmtN(c.totalSeedsM2, 0) : ''}</td>)}
                  {vis('rate') && (<td className="num" onClick={(e) => e.stopPropagation()}>{!r0 || !crop ? '' : !single ? <span className="muted">няколко</span>
                    : kg ? (
                      c?.kgDa == null ? <span className="chip err" title={`Липсва: ${c?.missingWhat.join(', ') || 'Маса 1000 сем., кълняемост'} – въведи ги (или ръчна норма)`}>липсват данни</span> : (
                        <>
                          <EditCell value={c.manual ? c.kgDa : null} label="Ръчна норма кг/дка"
                            title={c.manual ? `Ръчна норма; изчислената е ${fmtMaybe(c.kgDaCalc)} кг/дка` : 'Изчислена; въведи стойност за ръчна норма (1 знак)'}
                            display={<span className={c.manual ? 'manual manual-bg' : undefined}>{c.manual ? fmtN(c.kgDa, 1) : fmtN(c.kgDa, 0)}</span>}
                            onSave={(v) => patchSeed(r0, { rate_kg_da_manual: v == null ? null : round1(v) })} />
                          <span className="muted"> кг/дка</span>
                          {c.manual && <button className="reset-btn" title={`Върни изчислената (${c.kgDaCalc == null ? 'няма данни' : fmtMaybe(c.kgDaCalc)})`} aria-label="Върни изчислената норма" onClick={() => void patchSeed(r0, { rate_kg_da_manual: null })}>↺</button>}
                        </>
                      ))
                    : solid ? (c?.kgDaInfo != null ? <span title="Само за информация – количеството се смята в торби през семената">{fmtN(c.kgDaInfo, 2)}<span className="muted"> кг/дка (инф.)</span></span> : (c?.missing ? <span className="chip err" title={`Липсва: ${c.missingWhat.join(', ')} – за торбите е нужна кълняемостта`}>липсват данни</span> : <span className="muted" title="кг/дка е само информативен – иска маса на 1000 семена">—</span>))
                    : <><EditCell value={Number(r0.target_rate)} label="Норма семена/дка" display={fmtN(Number(r0.target_rate), 0)} onSave={async (v) => { if (v != null) await patchSeed(r0, { target_rate: v }) }} /><span className="muted"> сем./дка</span></>}
                  </td>)}
                  {vis('ovpct') && (<td className="num" onClick={(e) => e.stopPropagation()}>{!r0 || !c ? '' : !single ? (ls && ls.every((l) => l.calc.overagePct === c.overagePct) ? <>{fmtMaybe(c.overagePct)} <OvMark o={c.overage} /></> : <span className="muted">няколко</span>) : (
                    <>
                      <EditCell value={r0.overage_pct ?? null} label="Ръчно % презастъпване" allowZero
                        title={c.overage.source === 'manual' ? 'Ръчно въведен за този ред; празно връща презастъпването на обработваемото поле / културата' : `${overageMark(c.overage).title}; въведи стойност за ръчно презастъпване`}
                        display={<span className={c.overage.source === 'manual' ? 'manual manual-bg' : undefined}>{fmtMaybe(c.overagePct)}</span>}
                        onSave={async (v) => { if (v != null && v > OV_MAX) { setError(`% Презастъпване трябва да е между 0 и ${OV_MAX}.`); return } await patchSeed(r0, { overage_pct: v == null ? null : round2(v) }) }} />
                      {' '}<OvMark o={c.overage} />
                      {c.overage.source === 'manual' && <button className="reset-btn" title="Изчисти ръчното презастъпване – отново от обработваемото поле / културата" aria-label="Изчисти ръчното презастъпване" onClick={() => void patchSeed(r0, { overage_pct: null })}>↺</button>}
                    </>
                  )}</td>)}
                  {vis('need') && (<td className="num">{s?.need != null ? <>{fmtQ(s.need, packs)}{qtyUnit(packs)}</> : (s?.missing ? <span className="chip err" title={c?.missingWhat.length ? `Липсва: ${c.missingWhat.join(', ')}` : undefined}>липсват данни</span> : '')}</td>)}
                  {vis('withov') && (<td className="num" title={c ? `Презастъпване ${fmtMaybe(c.overagePct)} % – ${ovSourceText(c.overage)}` : undefined}>{s?.withOverage != null ? <>{fmtQ(s.withOverage, packs)}{qtyUnit(packs)}</> : (s?.missing ? <span className="chip err" title={c?.missingWhat.length ? `Липсва: ${c.missingWhat.join(', ')}` : undefined}>липсват данни</span> : '')}</td>)}
                  {vis('ovdiff') && (<td className="num">{(() => { const d = diffOf(ls); return d == null ? '' : <span className={d === 0 ? 'muted' : undefined}>{d > 0 ? '+' : ''}{fmtQ(d, packs)}{qtyUnit(packs)}</span> })()}</td>)}
                  {vis('price') && (<td className="num">{!l0 ? '' : price && sameVariety ? <span title={priceTitle(price)}>{priceText(price)}</span> : <span className="chip warn" title="Няма избрана оферта за сорта и сезона (Планиране семена → Оферти)">—</span>}</td>)}
                  {vis('value') && (<td className="num">{!l0 ? '' : s?.mismatch ? <span className="chip warn" title="Цената е за торба, а количеството е в т (или обратно) – не се превръща">мерна единица</span> : s?.value != null ? fmtN(s.value, 2) : s?.noPrice ? '—' : ''}</td>)}
                  {vis('eurda') && (<td className="num">{s?.value != null && (p.planted_area_da ?? 0) > 0 ? fmtN(s.value / (p.planted_area_da as number), 2) : ''}</td>)}
                </tr>
              )
  }
  const renderGroup = (g: Group<Planting>): ReactNode => {
    const open = !closedG.has(g.key)
    return (
      <Fragment key={g.key}>
        <tr className={g.level === 0 ? 'lvl-base' : 'lvl-crop'} style={{ cursor: 'pointer' }} onClick={() => toggleG(g.key)}>
          <td colSpan={shownCols} style={{ paddingLeft: 8 + g.level * 18 }}>
            {open ? '▾' : '▸'} {g.label}
            <span className="muted" style={{ fontWeight: 400, marginLeft: 10 }}>{totText(g.tot)}</span>
            {g.tot.missing > 0 && <span className="chip err" style={{ marginLeft: 6 }} title="Тези БЗС нямат кълняемост, маса на 1000 семена или семена в торба и не влизат в сумите">{g.tot.missing} БЗС: липсват данни</span>}
            {g.tot.noPrice > 0 && <span className="chip warn" style={{ marginLeft: 6 }} title="БЗС без избрана оферта – стойността е непълна">{g.tot.noPrice} без цена</span>}
          </td>
        </tr>
        {open && (g.children.length ? g.children.map(renderGroup) : g.items.map(renderRow))}
      </Fragment>
    )
  }

  return (
    <>
      <div className="page-head">
        <h1>Планиране семена</h1>
        <span className="page-sum-wrap">
        <span className="muted page-sum">
          {loading ? 'Зареждане…' : `${view.length} от ${plantings.length} БЗС · ${fmtArea(totals.area)} дка · с презастъпване ${fmtN(totals.t, 2)} т и ${fmtN(totals.packs, 1)} торби · ${fmtN(totals.value, 2)} EUR${totals.noPrice ? ` (+ ${totals.noPrice} БЗС без цена)` : ''}`}
        </span>
        {!loading && totals.missing > 0 && <span className="chip err" title="Тези БЗС нямат кълняемост, маса на 1000 семена или семена в торба и не влизат в сумите">{totals.missing} БЗС: липсват данни</span>}
        </span>
      </div>

      {error && <div className="banner err" role="alert">Грешка: {error}</div>}
      {msg && <div className="banner" role="status" style={{ background: 'var(--ok-bg)', borderColor: 'var(--ok-strong-bg)', color: 'var(--ok-ink)' }}>{msg}</div>}
      {!pricesOk && <div className="banner">Цените на семената не се заредиха – колоните с цени са празни.</div>}

      <div className="filters toolbar">
        <label className="field grow"><span className="field-lbl">Търсене (име на БЗС)</span>
          <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Търсене…" aria-label="Търсене (име на БЗС)" />
        </label>
        {tbl.clearBtn}
        <label className="field"><span className="field-lbl">Групирай по</span>
          <select className="input" aria-label="Групирай по" value={group} onChange={(e) => { setGroup(e.target.value as GroupMode); setClosedG(new Set()) }}>
            {GROUP_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </label>
        <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
          <input type="checkbox" checked={onlyEmpty} onChange={(e) => setOnlyEmpty(e.target.checked)} /> Само без сорт
        </label>
        <DensityToggle />
        <span className={`density ov-mode${ovMode.canEdit ? '' : ' ro'}`} role="group" aria-label="Преразход за сезона"
          title={!ovMode.ok ? 'Режимът на преразхода още не е наличен в базата – смята се по поле' : `Преразход за сезон ${ovMode.season}: ${MODE_TEXT[ovMode.mode]}${ovMode.canEdit ? '' : ' (само за четене – смяната е за администратор или агроном без ограничение по база)'}${diffTotal ? ` · „По поле“ спрямо „По култура“: ${diffTotal}` : ''}`}>
          <span className="ov-mode-lbl">Преразход:</span>
          {(['work_field', 'crop'] as const).map((m) => (
            <button key={m} type="button" className={ovMode.mode === m ? 'on' : undefined} aria-pressed={ovMode.mode === m}
              disabled={!ovMode.ok || !ovMode.canEdit || busy || ovMode.mode === m} onClick={() => void switchOverage(m)}>{OVERAGE_MODE_LABEL[m]}</button>
          ))}
        </span>
        <button className="btn outline btn-ic" onClick={() => setImportOpen(true)} title="Импорт от таблица" aria-label="Импорт от таблица">
          <FileInput size={16} aria-hidden="true" /><span className="btn-text">Импорт</span>
        </button>
        {lastImport && (
          <button className="btn outline btn-ic" disabled={busy} onClick={() => void undoImport()} aria-label="Отмени последния импорт"
            title={`Отмени последния импорт: ${new Date(lastImport.created_at).toLocaleString('bg-BG')} · ${lastImport.rows_applied} БЗС`}>
            <Undo2 size={16} aria-hidden="true" /><span className="btn-text">Отмени</span>
          </button>
        )}
        <button className="btn outline btn-ic" onClick={exportXlsx} disabled={loading || view.length === 0} title="Експорт в Excel" aria-label="Експорт в Excel">
          <FileSpreadsheet size={16} aria-hidden="true" /><span className="btn-text">Excel</span>
        </button>
      </div>
      {importOpen && (
        <SeedImport
          defaults={{ crop: tbl.one('crop'), company: tbl.one('company'), base: tbl.one('base') }}
          onClose={() => setImportOpen(false)}
          onDone={(m) => { setImportOpen(false); setMsg(m); void load() }}
        />
      )}
      {confirmNode}

      {sel.size > 0 && (
        <div className="card pad seed-toolbar">
          <strong>Избрани: {selected.length} БЗС · {fmtArea(selected.reduce((s, p) => s + (p.planted_area_da ?? 0), 0))} дка</strong>
          <div className="filters">
            <label className="field">Планирана технология за избраните
              <select className="input" value={bulkPlan} onChange={(e) => setBulkPlan(e.target.value)}>
                <option value="">— избери —</option>
                {OIL_TYPES.map((o) => <option key={o} value={o}>{o}</option>)}
                <option value={EMPTY}>Изчисти</option>
              </select>
            </label>
            <button className="btn" disabled={busy || !bulkPlan} onClick={() => void applyBulkPlan()}>Задай технологията</button>
          </div>
          {selCrops.length > 1 ? (
            <div className="banner">Избрани са различни култури. Избери БЗС само от една култура, за да им назначиш сорт или качество.</div>
          ) : (
            <>
              <div className="filters">
                <label className="field">Сорт / хибрид
                  <select className="input" value={varietyId} onChange={(e) => { setVarietyId(e.target.value); setBatchId(''); setReproF(''); setPackInput('') }}>
                    <option value="">— избери —</option>
                    {selPlan && varGroups.match.length > 0 ? (
                      <>
                        <optgroup label={`Отговарят на плана (${selPlan})`}>
                          {varGroups.match.map((v) => <option key={v.variety_id} value={v.variety_id}>{v.name}</option>)}
                        </optgroup>
                        <optgroup label="Други">
                          {varGroups.rest.map((v) => <option key={v.variety_id} value={v.variety_id}>{v.name}{v.oil_type ? ` (${v.oil_type})` : ''}</option>)}
                        </optgroup>
                      </>
                    ) : cropVarieties.map((v) => <option key={v.variety_id} value={v.variety_id}>{v.name}</option>)}
                  </select>
                </label>
                <label className="field">Размножение
                  <select className="input" value={reproF} onChange={(e) => { setReproF(e.target.value); setBatchId('') }} disabled={!varietyId}>
                    <option value="">— всички —</option>
                    {reproOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                </label>
                <label className="field grow">Партида (произход · маса 1000 сем. · кълняемост)
                  <select className="input" value={batchId} onChange={(e) => setBatchId(e.target.value)} disabled={!varietyId}>
                    <option value="">Без партида</option>
                    {shownBatches.map((b) => <option key={b.batch_id} value={b.batch_id}>{batchLabel(b, !reproF)}</option>)}
                  </select>
                </label>
                <label className="field">{rateLabel}
                  <input className="input num" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value.replace(',', '.'))} />
                </label>
                {isPacks && (
                  <label className="field">Семена в торба
                    <input className="input num" inputMode="numeric" value={packInput !== '' ? packInput : String(effectivePack || '')}
                      onChange={(e) => setPackInput(e.target.value.replace(/\D/g, ''))} />
                  </label>
                )}
                {isPacks && varietyId && (
                  <button className="btn outline" disabled={busy || !(packSize > 0)} onClick={savePack}>Запази за хибрида</button>
                )}
                <button className="btn" disabled={busy || !varietyId || !(Number(rate) > 0)} onClick={apply}>Приложи сорта</button>
                <button className="btn outline" disabled={busy} onClick={clearSeeds}>Изчисти семената</button>
                <button className="btn outline" onClick={() => setSel(new Set())}>Откажи избора</button>
              </div>
              {preview && !preview.c.missing && (
                <div className="muted">
                  Преглед за избраните: {isSolid && preview.c.totalSeedsM2 != null ? `${fmtInt(preview.c.totalSeedsM2)} семена/м²` : ''}
                  {preview.c.kgDa != null ? ` · ${fmtN(preview.c.kgDa, 0)} кг/дка · нужда ${fmtN(preview.c.needT, 2)} т, с презастъпване ${fmtN(preview.c.t, 2)} т` : ''}
                  {preview.c.packs != null ? `${isSolid ? ' · ' : ''}нужда ${fmtN(preview.c.needPacks, 1)} торби, с презастъпване ${fmtN(preview.c.packs, 1)}` : ''}
                </div>
              )}
              {preview?.c.missing && <div className="muted">Липсва: {preview.c.missingWhat.join(', ') || 'кълняемост, маса 1000 сем. или семена в торба'} – въведи ги по-долу или в сорта/партидата.</div>}

              <div className="filters" style={{ borderTop: '1px solid var(--border, #e3e3e3)', paddingTop: 10 }}>
                <span className="muted" style={{ alignSelf: 'center' }}>Качество и презастъпване за избраните ({selSeedIds.length} реда със сорт); празно = без промяна:</span>
                <label className="field">Маса 1000 сем., г<input className="input num" inputMode="decimal" value={qTkw} onChange={(e) => setQTkw(e.target.value)} /></label>
                <label className="field">Кълняемост, %<input className="input num" inputMode="decimal" value={qGerm} onChange={(e) => setQGerm(e.target.value)} /></label>
                <label className="field">{isSolid ? 'Кълняеми сем./м²' : 'Норма, сем./дка'}<input className="input num" inputMode="decimal" value={qRate} onChange={(e) => setQRate(e.target.value)} /></label>
                <label className="field" title="Ръчно презастъпване за избраните редове, 0–50 %. Без него – от обработваемото поле (слети / редови), иначе от културата.">% Презастъпване<input className="input num" inputMode="decimal" value={qOv} onChange={(e) => setQOv(e.target.value)} /></label>
                <button className="btn" disabled={busy || selSeedIds.length === 0 || (!qTkw.trim() && !qGerm.trim() && !qRate.trim() && !qOv.trim())} onClick={() => void applyQuality()}>Задай</button>
                <button className="btn outline" disabled={busy || selSeedIds.length === 0} onClick={() => void resetSelected('overage')} title="Изчисти ръчното презастъпване – отново от обработваемото поле (слети / редови), иначе от културата">Изчисти презастъпването</button>
                <button className="btn outline" disabled={busy || selSeedIds.length === 0} onClick={() => void resetSelected('quality')} title="Маса на 1000 семена и кълняемост отново от партидата, иначе от сорта">Маса 1000 сем./кълняемост по подразбиране</button>
                {selCrop?.order_unit === 'kg' && <button className="btn outline" disabled={busy || selSeedIds.length === 0} onClick={() => void resetSelected('manual')}>Върни изчислените норми</button>}
              </div>
            </>
          )}
        </div>
      )}

      <WideTableContainer bottomGap={40}>
        <table className="grid">
          <thead>
            <tr>
              <th><label className="chk-hit"><input type="checkbox" aria-label="Избери всички показани" checked={allShownSelected} onChange={toggleAll} /></label></th>
              <th>{tbl.head('name')}<ColumnPicker items={pickerItems} hidden={colPrefs.hidden} onToggle={colPrefs.toggle} onShowAll={colPrefs.showAll} /></th>
              {pickerItems.filter((i) => vis(i.key)).map((i) => (
                <th key={i.key} className={NUM_COLS.has(i.key) ? 'num' : undefined} title={HEAD_TITLE[i.key]}>{tbl.head(i.key, HEAD_LABEL[i.key] ?? i.label, HEAD_TITLE[i.key])}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {group === 'none' ? view.map(renderRow) : groups.map(renderGroup)}
            {!loading && view.length === 0 && <tr><td colSpan={shownCols} className="empty">Няма БЗС по тези филтри.</td></tr>}
          </tbody>
        </table>
      </WideTableContainer>
      <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>
        Масата на 1000 семена, кълняемостта и нормата се променят с клик в клетката. <span className="own-val">Синьо с пунктир</span> = въведено за това БЗС (празно връща стойността от партидата/сорта).
        {' '}<span className="manual manual-bg">Синя норма</span> = ръчна; ↺ връща изчислената. Торби с 1 знак, тонове с 2 знака; заявката е от „С презастъпване“.
        {' '}Презастъпване: <span className="ov-mark ov-manual">Р</span> ръчен (↺ го изчиства), <span className="ov-mark ov-work_field">П</span> от обработваемото поле (слети / редови) – само в режим „По поле“, <span className="ov-mark ov-crop">К</span> default на културата. Режимът „Преразход“ е за целия сезон на организацията.
      </div>
    </>
  )
}
