// Данни за „Планиране семена“ и рекапитулацията: БЗС, семена, култури, сортове, партиди и избраните оферти.
import { supabase } from './supabase'
import type { Breeder } from './seedtech'
import { calcRow, overageDiff, round1, round2, seedCost, type Batch, type Calc, type Crop, type OverageMode, type QtyUnit, type SeedPrice, type Variety, type WorkFieldOverage } from './seedcalc'

export type Planting = {
  planting_id: string
  organization_id: string
  /** БЗС (field) – за обработваемото поле */
  field_id?: string
  field_name: string
  company_name: string | null
  farm_base_name: string | null
  crop_id: string
  crop_name: string
  planted_area_da: number | null
  /** потенциал на БЗС за сезона (лоша … много добра) – от v_planting_context */
  potential_name?: string | null
  /** планирана технология на БЗС (Lin | HO) – от field_planting */
  planned_oil_type?: string | null
  /** обработваемото поле на БЗС и неговото презастъпване (слети / редови); null = БЗС без поле */
  work_field?: WorkFieldOverage | null
  /** режимът на преразхода за сезона в организацията на БЗС („По поле“ / „По култура“) */
  overage_mode?: OverageMode
}
export type PSeed = {
  planting_seed_id: string
  planting_id: string
  variety_id: string
  batch_id: string | null
  area_da: number
  target_rate: number
  overage_pct: number | null
  seed_origin: string | null
  addon?: string | null
  tkw_g?: number | null
  germination_pct?: number | null
  rate_kg_da_manual?: number | null
  /** 'plan' (планиране) | 'agrovir' (история от AgroVIR, без норма) – преди миграция 20261203140000 липсва */
  source?: string
}
export type Repro = { reproduction_id: number; name: string }
export type Season = { season_id: number; label: string; is_current: boolean; year_end: number }

const PAGE = 1000
export async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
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

export async function loadSeasons(): Promise<Season[]> {
  const r = await supabase.from('season').select('season_id,label,is_current,year_end').order('year_end', { ascending: false })
  if (r.error) throw new Error(r.error.message)
  return (r.data ?? []) as Season[]
}

export async function loadSeedData(seasonId: number) {
  const [crops, varieties, batches, repros] = await Promise.all([
    fetchAll<Crop>((f, t) => supabase.from('crop').select('*').not('seeding_method', 'is', null).range(f, t)),
    fetchAll<Variety>((f, t) => supabase.from('variety').select('variety_id,crop_id,name,seeds_per_pack,default_rate,tkw_g,germination_pct,oil_type,herbicide_tech,is_active,breeder_id').order('name').order('variety_id').range(f, t)),
    fetchAll<Batch>((f, t) => supabase.from('seed_batch').select('batch_id,variety_id,reproduction_id,tkw_g,germination_pct,seeds_per_pack').order('batch_id').range(f, t)),
    fetchAll<Repro>((f, t) => supabase.from('reproduction').select('reproduction_id,name').range(f, t)),
  ])
  const withSeeding = new Set(crops.map((c) => c.crop_id))
  const plantings = (await fetchAll<Planting>((f, t) =>
    supabase.from('v_planting_context')
      .select('planting_id,organization_id,field_id,field_name,company_name,farm_base_name,crop_id,crop_name,planted_area_da,potential_name')
      .eq('season_id', seasonId).eq('role', 'main').order('field_name').order('planting_id').range(f, t)))
    .filter((p) => withSeeding.has(p.crop_id))
  const planned = await loadPlannedTech()
  const wfByField = await loadWorkFieldOverage()
  const overage = await loadOverageMode(seasonId)
  for (const p of plantings) {
    p.planned_oil_type = planned.get(p.planting_id) ?? null
    p.work_field = p.field_id ? wfByField.get(p.field_id) ?? null : null
    p.overage_mode = overage.modeFor(p.organization_id)
  }
  const ids = new Set(plantings.map((p) => p.planting_id))
  const pseeds = (await fetchAll<PSeed>((f, t) => supabase.from('planting_seed').select('*').order('planting_seed_id').range(f, t)))
    .filter((s) => ids.has(s.planting_id) && (s.source ?? 'plan') === 'plan') // историята от AgroVIR не е план
  const prices = await loadSeedPrices(seasonId)
  const breeders = await loadBreeders()
  return { crops, varieties, batches, repros, plantings, pseeds, breeders, overage, ...prices }
}

/**
 * Режим на преразхода за сезона по организация (season_org_setting). Без запис – „По култура“.
 * Преди миграция 20261210120000 таблицата липсва (ok = false) – тогава „По поле“, както смяташе v_seed_calc дотогава.
 */
export type OverageModes = { ok: boolean; byOrg: Map<string, OverageMode>; modeFor: (orgId: string | null | undefined) => OverageMode }
export async function loadOverageMode(seasonId: number): Promise<OverageModes> {
  const byOrg = new Map<string, OverageMode>()
  const r = await supabase.from('season_org_setting').select('organization_id,overage_mode').eq('season_id', seasonId)
  const ok = !r.error
  for (const x of (r.data ?? []) as { organization_id: string; overage_mode: OverageMode }[]) byOrg.set(x.organization_id, x.overage_mode)
  return { ok, byOrg, modeFor: (org) => (!ok ? 'work_field' : (org && byOrg.get(org)) || 'crop') }
}

/** Може ли текущият потребител да сменя режима за организацията (като app.can_edit без база: администратор или агроном без ограничение по база). */
export async function canEditOrg(orgId: string): Promise<boolean> {
  const u = await supabase.auth.getUser()
  const uid = u.data.user?.id
  if (!uid) return false
  const r = await supabase.from('app_user_role').select('role,farm_base_id').eq('user_id', uid).eq('organization_id', orgId)
  if (r.error) return false
  return ((r.data ?? []) as { role: string; farm_base_id: string | null }[]).some((x) => x.role === 'admin' || (x.role === 'agronomist' && x.farm_base_id == null))
}

/** Смяна на режима (RPC set_seed_overage_mode – проверява правата в базата). Връща текста на грешката или null. */
export async function saveOverageMode(orgId: string, seasonId: number, mode: OverageMode): Promise<string | null> {
  const r = await supabase.rpc('set_seed_overage_mode', { p_organization_id: orgId, p_season_id: seasonId, p_mode: mode })
  return r.error ? r.error.message : null
}

/** Селекционерите (номенклатура). Празно, ако таблицата я няма. */
export async function loadBreeders(): Promise<Breeder[]> {
  const r = await supabase.from('seed_breeder').select('breeder_id,name,short_name,prefixes,aliases,is_active').order('name')
  return r.error ? [] : ((r.data ?? []) as Breeder[])
}

/**
 * Обработваемото поле на всяко БЗС (field_id → име и презастъпване слети / редови).
 * Преди миграция 20261208120000 колоните липсват – тогава полето е без % (взима се културата).
 */
export async function loadWorkFieldOverage(): Promise<Map<string, WorkFieldOverage>> {
  type WF = { work_field_id: string; name: string; overlap_solid_pct?: number | null; overlap_row_pct?: number | null }
  const sel = (cols: string) => fetchAll<WF>((f, t) => supabase.from('work_field').select(cols).order('work_field_id').range(f, t))
  const [wfs, fields] = await Promise.all([
    sel('work_field_id,name,overlap_solid_pct,overlap_row_pct').catch(() => sel('work_field_id,name')),
    fetchAll<{ field_id: string; work_field_id: string | null }>((f, t) => supabase.from('field').select('field_id,work_field_id').order('field_id').range(f, t)),
  ])
  const num = (x: number | null | undefined) => (x == null ? null : Number(x))
  const byId = new Map(wfs.map((w) => [w.work_field_id, { name: w.name, solid: num(w.overlap_solid_pct), row: num(w.overlap_row_pct) }]))
  const out = new Map<string, WorkFieldOverage>()
  for (const f of fields) { const w = f.work_field_id ? byId.get(f.work_field_id) : undefined; if (w) out.set(f.field_id, w) }
  return out
}

/** Планирана технология на БЗС (само попълнените). */
export async function loadPlannedTech(): Promise<Map<string, string>> {
  const rows = await fetchAll<{ planting_id: string; planned_oil_type: string }>((f, t) => supabase.from('field_planting')
    .select('planting_id,planned_oil_type').not('planned_oil_type', 'is', null).order('planting_id').range(f, t))
  return new Map(rows.map((r) => [r.planting_id, r.planned_oil_type]))
}

/** Избраните оферти за семена (v_seed_price_selected) по сорт. */
export async function loadSeedPrices(seasonId: number): Promise<{ prices: Map<string, SeedPrice>; pricesOk: boolean }> {
  const prices = new Map<string, SeedPrice>()
  const r = await supabase.from('v_seed_price_selected').select('variety_id,price,price_unit,supplier_name,is_own_production,n_offers,offer_date,valid_until').eq('season_id', seasonId)
  if (r.error) return { prices, pricesOk: false }
  for (const x of (r.data ?? []) as { variety_id: string; price: number; price_unit: SeedPrice['unit']; supplier_name: string; is_own_production: boolean; n_offers: number }[]) {
    prices.set(x.variety_id, { price: Number(x.price), unit: x.price_unit, supplier: x.supplier_name, own: x.is_own_production, offers: Number(x.n_offers) })
  }
  return { prices, pricesOk: true }
}

/** Сметка за един ред от planting_seed + закръглените количества, както се виждат (торби 1 знак, т 2 знака). */
export type SeedLine = {
  ps: PSeed
  calc: Calc
  unit: QtyUnit
  need: number | null
  withOverage: number | null
  price?: SeedPrice
  value: number | null
  mismatch: boolean
  /** разлика „поле − култура“ в количеството с преразход (т / торби); null – липсват данни */
  diff: number | null
}
export function seedLine(crop: Crop, ps: PSeed, b: Batch | undefined, v: Variety | undefined, price: SeedPrice | undefined, wf?: WorkFieldOverage | null, mode?: OverageMode): SeedLine {
  const calc = calcRow(crop, ps, b, v, wf, mode)
  const unit: QtyUnit = crop.order_unit === 'packs' ? 'packs' : 't'
  const r = unit === 'packs' ? round1 : round2
  const need = unit === 'packs' ? calc.needPacks : calc.needT
  const ov = unit === 'packs' ? calc.packs : calc.t
  const withOverage = ov == null ? null : r(ov)
  const cost = seedCost(withOverage, unit, price)
  return { ps, calc, unit, need: need == null ? null : r(need), withOverage, price, value: cost.value == null ? null : round2(cost.value), mismatch: cost.mismatch,
    diff: overageDiff(crop, ps, b, v, wf).value }
}

export const rateUnitOf = (crop: Crop) => (crop.order_unit === 'kg' ? 'кг/дка' : crop.seeding_method === 'solid' ? 'к.с./м²' : 'сем./дка')
/** нормата за средната в рекапитулацията: кг/дка за житни, кълняеми/м² за рапица, сем./дка за редовите */
export const rateForAvg = (crop: Crop, l: SeedLine) => (crop.order_unit === 'kg' ? l.calc.kgDa : Number(l.ps.target_rate))

/** Нужда по сорт за сезона: сума „С презастъпване“ на БЗС (торби с 1 знак, т с 2 знака) – за сравнението на офертите. */
export type VarietyNeed = { unit: QtyUnit; qty: number | null; bzs: number; area: number; missing: number; missingWhat: string[] }
export async function loadSeedNeedByVariety(seasonId: number): Promise<Map<string, VarietyNeed>> {
  const d = await loadSeedData(seasonId)
  const cropById = new Map(d.crops.map((c) => [c.crop_id, c]))
  const varById = new Map(d.varieties.map((v) => [v.variety_id, v]))
  const batchById = new Map(d.batches.map((b) => [b.batch_id, b]))
  const plById = new Map(d.plantings.map((p) => [p.planting_id, p]))
  const out = new Map<string, VarietyNeed>()
  for (const ps of d.pseeds) {
    const p = plById.get(ps.planting_id); const crop = p ? cropById.get(p.crop_id) : undefined
    if (!p || !crop) continue
    const l = seedLine(crop, ps, ps.batch_id ? batchById.get(ps.batch_id) : undefined, varById.get(ps.variety_id), undefined, p.work_field, p.overage_mode)
    const x = out.get(ps.variety_id) ?? { unit: l.unit, qty: null, bzs: 0, area: 0, missing: 0, missingWhat: [] }
    x.bzs++; x.area += Number(ps.area_da)
    if (l.withOverage == null) { x.missing++; for (const w of l.calc.missingWhat) if (!x.missingWhat.includes(w)) x.missingWhat.push(w) }
    else x.qty = (l.unit === 'packs' ? round1 : round2)((x.qty ?? 0) + l.withOverage)
    out.set(ps.variety_id, x)
  }
  return out
}
