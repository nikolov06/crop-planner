// Смяна на културата: какво става с планираните семена, торове и ПРЗ.
// Сървърът (get_crop_change_impact) връща засегнатите редове с предложено действие;
// тук е само изборът на потребителя и подготовката на данните за change_planting_crop.

export type PlanModule = 'seed' | 'fertilizer' | 'ppp'
export type PlanAction = 'archive' | 'keep'

export const PLAN_MODULES: { key: PlanModule; label: string }[] = [
  { key: 'seed', label: 'Семена' },
  { key: 'fertilizer', label: 'Торове' },
  { key: 'ppp', label: 'ПРЗ' },
]
export const MODULE_LABEL: Record<PlanModule, string> = { seed: 'Семена', fertilizer: 'Торове', ppp: 'ПРЗ' }

export type ImpactRow = {
  module: PlanModule
  source_id: string
  planting_id: string
  fcy_id: string
  field_name: string | null
  isak_number: string | null
  farm_base_name: string | null
  old_crop_name: string
  new_crop_name: string
  item_name: string | null
  stage_code: string | null
  stage_label: string | null
  stage_order: number
  area_da: number | null
  rate: number | null
  rate_unit: string | null
  qty: number | null
  qty_unit: string | null
  value_eur: number | null
  suggested_action: PlanAction
  suggestion_note: string | null
}

export type Choices = Record<string, PlanAction>
export type IdLists = Record<PlanModule, string[]>
export type CropChangePayload = { archive: IdLists; keep: IdLists }

export const rowKey = (r: Pick<ImpactRow, 'module' | 'source_id'>) => `${r.module}:${r.source_id}`

/** Семената винаги се архивират: сортът е за старата култура. */
export const canKeep = (r: Pick<ImpactRow, 'module'>) => r.module !== 'seed'

export function defaultChoices(rows: ImpactRow[]): Choices {
  const c: Choices = {}
  for (const r of rows) c[rowKey(r)] = canKeep(r) ? r.suggested_action : 'archive'
  return c
}

export function allArchive(rows: ImpactRow[]): Choices {
  const c: Choices = {}
  for (const r of rows) c[rowKey(r)] = 'archive'
  return c
}

const emptyLists = (): IdLists => ({ seed: [], fertilizer: [], ppp: [] })

/** Всеки ред попада точно в единия списък. Ред без избор получава предложението си. */
export function buildPayload(rows: ImpactRow[], choices: Choices): CropChangePayload {
  const archive = emptyLists(), keep = emptyLists()
  for (const r of rows) {
    const a = canKeep(r) ? choices[rowKey(r)] ?? r.suggested_action : 'archive'
    ;(a === 'keep' ? keep : archive)[r.module].push(r.source_id)
  }
  return { archive, keep }
}

export type ModuleSummary = { module: PlanModule; rows: number; archive: number; keep: number; valueArchive: number; valueKeep: number; noValue: number }

export function summarize(rows: ImpactRow[], choices: Choices): ModuleSummary[] {
  return PLAN_MODULES.map(({ key }) => {
    const s: ModuleSummary = { module: key, rows: 0, archive: 0, keep: 0, valueArchive: 0, valueKeep: 0, noValue: 0 }
    for (const r of rows) {
      if (r.module !== key) continue
      s.rows++
      const a = canKeep(r) ? choices[rowKey(r)] ?? r.suggested_action : 'archive'
      if (a === 'keep') { s.keep++; s.valueKeep += r.value_eur ?? 0 } else { s.archive++; s.valueArchive += r.value_eur ?? 0 }
      if (r.value_eur == null) s.noValue++
    }
    return s
  }).filter((s) => s.rows > 0)
}

/** Подредба в прозореца: модул → БЗС → етап → продукт. */
export function sortImpact(rows: ImpactRow[]): ImpactRow[] {
  const order: Record<PlanModule, number> = { seed: 0, fertilizer: 1, ppp: 2 }
  return [...rows].sort((a, b) =>
    order[a.module] - order[b.module]
    || (a.field_name ?? '').localeCompare(b.field_name ?? '', 'bg')
    || a.stage_order - b.stage_order
    || (a.item_name ?? '').localeCompare(b.item_name ?? '', 'bg'))
}

export type CropChangeResult = { changed: number; archived: number; kept: number }

export function resultText(r: CropChangeResult, cropName: string): string {
  const parts = [`Културата е сменена на „${cropName}“ за ${r.changed} БЗС.`]
  if (r.archived) parts.push(`В архива: ${r.archived} планирани реда.`)
  if (r.kept) parts.push(`Запазени за преглед: ${r.kept} реда (маркирани в планирането).`)
  return parts.join(' ')
}
