// Почва по обработваемо поле (почвена карта 1:400 000). Без React и без Supabase – за да се тества с node --test.

export type SoilShare = { soil_type_id: number; name: string; fao_code?: string | null; share_pct: number; area_ha?: number | null }
/** ред от v_work_field_soil */
export type WorkFieldSoil = {
  work_field_id: string
  work_field_name: string
  soil_type_id: number | null; soil_type: string | null
  mechanical_composition_id: number | null; mechanical_composition: string | null
  soil_depth_id: number | null; soil_depth: string | null
  soil_is_mixed: boolean
  has_map: boolean
  map_soil_type_id: number | null; map_soil_type: string | null
  map_mechanical_composition_id: number | null; map_mechanical_composition: string | null
  map_soil_depth_id: number | null; map_soil_depth: string | null
  soil_type_manual: boolean; mechanical_composition_manual: boolean; soil_depth_manual: boolean
  soils: SoilShare[] | null
}
export type SoilTypeRef = { soil_type_id: number; name_bg: string; texture_class_id: number; depth_class_id: number }

const pct = (x: number) => `${Math.round(x)}%`
/** „Пясъци 89% · Рендзини 11%“ (по дял, най-големият първи) */
export function mixText(soils: SoilShare[] | null | undefined): string {
  return [...(soils ?? [])].sort((a, b) => b.share_pct - a.share_pct || a.name.localeCompare(b.name, 'bg'))
    .map((s) => `${s.name} ${pct(s.share_pct)}`).join(' · ')
}

/** Потвърждение, когато обработваемото поле има повече от едно БЗС; null = не е нужно. */
export function sharedConfirmText(nBzs: number, workFieldName: string): string | null {
  return nBzs > 1 ? `Ще се промени за ${nBzs} БЗС в ${workFieldName}.` : null
}

/** Смяна на типа почва: механичният състав и дълбочината идват от новия тип, освен ако са ръчно коригирани –
 *  тогава ask = true и при отказ (overwrite = false) остават. */
export function typeChange(cur: WorkFieldSoil, newType: SoilTypeRef, overwriteManual: boolean):
  { patch: { soil_type_id: number; mechanical_composition_id?: number; soil_depth_id?: number }; ask: boolean } {
  const manual = cur.mechanical_composition_manual || cur.soil_depth_manual
  const patch: { soil_type_id: number; mechanical_composition_id?: number; soil_depth_id?: number } = { soil_type_id: newType.soil_type_id }
  if (!manual || overwriteManual) { patch.mechanical_composition_id = newType.texture_class_id; patch.soil_depth_id = newType.depth_class_id }
  else {
    if (!cur.mechanical_composition_manual) patch.mechanical_composition_id = newType.texture_class_id
    if (!cur.soil_depth_manual) patch.soil_depth_id = newType.depth_class_id
  }
  return { patch, ask: manual }
}

/** има ли ръчна корекция спрямо картата */
export const isManual = (s: WorkFieldSoil | undefined) => !!s && (s.soil_type_manual || s.mechanical_composition_manual || s.soil_depth_manual)
