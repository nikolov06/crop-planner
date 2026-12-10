import type { PlanModule } from './cropchange'

// Екран „Архив“: етикети и извличане на стойностите от snapshot.row.

export type ArchiveReason = 'crop_change' | 'manual_delete' | 'bulk_delete' | 'field_deleted'
export const REASON_LABEL: Record<ArchiveReason, string> = {
  crop_change: 'Смяна на култура',
  manual_delete: 'Ръчно изтриване',
  bulk_delete: 'Масово премахване',
  field_deleted: 'Изтрито БЗС',
}

export type ArchiveRow = {
  archive_id: string
  module: PlanModule
  reason: ArchiveReason
  planting_id: string
  farm_base_id: string | null
  field_name: string | null
  isak_number: string | null
  item_name: string | null
  stage_label: string | null
  crop_at_archive: string | null
  crop_change_event_id: string | null
  archived_at: string
  archived_by: string | null
  restored_at: string | null
  restored_by: string | null
  snapshot: { row?: Record<string, unknown>; labels?: Record<string, unknown> } | null
}

const UNIT: Record<string, string> = { kg_da: 'кг/дка', l_da: 'л/дка', ml_da: 'мл/дка', g_da: 'г/дка' }

const num = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

/** Площ, норма и единица на архивирания ред (според модула). */
export function planValues(module: PlanModule, row: Record<string, unknown> | undefined): { area: number | null; rate: number | null; unit: string } {
  const r = row ?? {}
  switch (module) {
    case 'seed': return { area: num(r.area_da), rate: num(r.target_rate), unit: 'норма (сем.)' }
    case 'fertilizer': return { area: num(r.treated_area_da), rate: num(r.rate_per_da), unit: UNIT[String(r.unit)] ?? String(r.unit ?? '') }
    case 'ppp': return { area: num(r.area_da), rate: num(r.dose_per_da), unit: UNIT[String(r.dose_unit)] ?? String(r.dose_unit ?? '') }
  }
}

/** Полета от реда за детайла: първо четимите, после техническите. */
export const FIELD_LABEL: Record<string, string> = {
  area_da: 'Площ, дка', treated_area_da: 'Третирана площ, дка', target_rate: 'Норма', rate_per_da: 'Норма', dose_per_da: 'Доза',
  unit: 'Единица', dose_unit: 'Единица', overage_pct: '% Презастъпване', tkw_g: 'Маса 1000 сем., г', germination_pct: 'Кълняемост, %',
  rate_kg_da_manual: 'Ръчна норма, кг/дка', addon: 'Добавка', seed_origin: 'Произход', source: 'Източник',
  period_from: 'Период от', period_to: 'Период до', note: 'Бележка', created_at: 'Създаден', updated_at: 'Последна промяна',
}

/** Възможно ли е възстановяване и защо не. */
export function restoreState(a: Pick<ArchiveRow, 'restored_at' | 'crop_at_archive'>, currentCrop: string | null | undefined):
  'restored' | 'gone' | 'crop' | 'ok' {
  if (a.restored_at) return 'restored'
  if (currentCrop === null) return 'gone'
  if (currentCrop !== undefined && currentCrop !== a.crop_at_archive) return 'crop'
  return 'ok'
}

const pad = (n: number) => String(n).padStart(2, '0')
export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
/** Локална дата yyyy-mm-dd – за филтъра „период“. */
export function localDay(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
