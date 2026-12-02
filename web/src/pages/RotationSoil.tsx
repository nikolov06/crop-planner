import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useConfirm } from '../lib/confirm'
import { isManual, mixText, sharedConfirmText, typeChange, type SoilTypeRef, type WorkFieldSoil } from '../lib/soil'

// Почва в „Сеитбооборот“: стойностите са на ниво обработваемо поле (work_field); всяко БЗС показва тези на своето поле.
// Редакцията (след отключване „Почва“) записва в обработваемото поле; при няколко БЗС в полето – потвърждение.

export type SoilKind = 'type' | 'tex' | 'dep'
type Opt = { id: number; name: string }
export type SoilRowLike = { field_id: string; field_name: string; work_field_id?: string | null; work_field_name: string | null }

export function useSoil(rows: SoilRowLike[], report: (m: string | null, isErr: boolean) => void) {
  const [byWf, setByWf] = useState<Map<string, WorkFieldSoil>>(new Map())
  const [types, setTypes] = useState<SoilTypeRef[]>([])
  const [tex, setTex] = useState<Opt[]>([])
  const [dep, setDep] = useState<Opt[]>([])
  const [ok, setOk] = useState(false)
  const [ask, confirmNode] = useConfirm()

  const load = useCallback(async () => {
    const [v, t, x, d] = await Promise.all([
      supabase.from('v_work_field_soil').select('*').limit(5000),
      supabase.from('soil_type').select('soil_type_id,name_bg,texture_class_id,depth_class_id').eq('is_active', true).order('name_bg'),
      supabase.from('soil_texture_class').select('texture_class_id,name_bg').eq('is_active', true).order('sort_order'),
      supabase.from('soil_depth_class').select('depth_class_id,name_bg').eq('is_active', true).order('sort_order'),
    ])
    if (v.error || t.error || x.error || d.error) { setOk(false); return } // миграцията още не е приложена – колоните остават празни
    setByWf(new Map(((v.data ?? []) as WorkFieldSoil[]).map((s) => [s.work_field_id, s])))
    setTypes((t.data ?? []) as SoilTypeRef[])
    setTex(((x.data ?? []) as { texture_class_id: number; name_bg: string }[]).map((r) => ({ id: r.texture_class_id, name: r.name_bg })))
    setDep(((d.data ?? []) as { depth_class_id: number; name_bg: string }[]).map((r) => ({ id: r.depth_class_id, name: r.name_bg })))
    setOk(true)
  }, [])
  useEffect(() => { void load() }, [load])

  const soilOf = (r: SoilRowLike) => (r.work_field_id ? byWf.get(r.work_field_id) : undefined)
  const textOf = (r: SoilRowLike, k: SoilKind) => {
    const s = soilOf(r)
    if (!s) return ''
    return (k === 'type' ? s.soil_type : k === 'tex' ? s.mechanical_composition : s.soil_depth) ?? ''
  }

  async function refresh(wfId: string) {
    const x = await supabase.from('v_work_field_soil').select('*').eq('work_field_id', wfId)
    if (!x.error && x.data?.[0]) setByWf((m) => new Map(m).set(wfId, x.data[0] as WorkFieldSoil))
  }
  async function confirmShared(r: SoilRowLike) {
    const n = rows.filter((x) => x.work_field_id && x.work_field_id === r.work_field_id).length
    const t = sharedConfirmText(n, r.work_field_name ?? 'обработваемото поле')
    return t ? ask(`${t}\nСтойността е на обработваемото поле и важи за всички БЗС в него.`, { ok: 'Промени' }) : true
  }

  async function save(r: SoilRowLike, k: SoilKind, value: string) {
    const s = soilOf(r)
    if (!r.work_field_id || !s) return
    const id = Number(value)
    if (!id) return
    if ((k === 'type' && id === s.soil_type_id) || (k === 'tex' && id === s.mechanical_composition_id) || (k === 'dep' && id === s.soil_depth_id)) return
    if (!(await confirmShared(r))) return
    let patch: Record<string, number>
    if (k === 'type') {
      const nt = types.find((t) => t.soil_type_id === id)
      if (!nt) return
      let overwrite = false
      if (s.mechanical_composition_manual || s.soil_depth_manual) {
        overwrite = await ask(`Механичният състав или дълбочината на „${r.work_field_name}“ са ръчно коригирани.\nДа се презапишат ли от новия тип почва?`, { ok: 'Презапиши' })
      }
      patch = typeChange(s, nt, overwrite).patch
    } else patch = k === 'tex' ? { mechanical_composition_id: id } : { soil_depth_id: id }
    // през set_work_field_soil: агроном на базата може, ако всички БЗС в полето са в неговата база
    const x = await supabase.rpc('set_work_field_soil', {
      p_work_field_id: r.work_field_id,
      p_soil_type_id: patch.soil_type_id ?? s.soil_type_id,
      p_mechanical_composition_id: patch.mechanical_composition_id ?? s.mechanical_composition_id,
      p_soil_depth_id: patch.soil_depth_id ?? s.soil_depth_id,
    })
    if (x.error) return report(x.error.message, true)
    if (!x.data) return report('Не е записано – обработваемото поле не е намерено.', true)
    await refresh(r.work_field_id)
    report(null, false)
  }

  async function reset(r: SoilRowLike) {
    if (!r.work_field_id) return
    if (!(await confirmShared(r))) return
    const x = await supabase.rpc('reset_work_field_soil', { p_work_field_id: r.work_field_id })
    if (x.error) return report(x.error.message, true)
    if (!x.data) return report('Не е върнато – няма карта за полето или нямаш права.', true)
    await refresh(r.work_field_id)
    report(`„${r.work_field_name}“: почвата е върната към картата.`, false)
  }

  return { ok, soilOf, textOf, types, tex, dep, save, reset, confirmNode, version: byWf }
}
export type SoilApi = ReturnType<typeof useSoil>

const MANUAL_STYLE = { marginLeft: 4 }
const curIdOf = (s: WorkFieldSoil, k: SoilKind) => (k === 'type' ? s.soil_type_id : k === 'tex' ? s.mechanical_composition_id : s.soil_depth_id)
export function SoilCell({ sa, r, k, edit }: { sa: SoilApi; r: SoilRowLike; k: SoilKind; edit: boolean }) {
  const s = sa.soilOf(r)
  if (!sa.ok) return <span className="empty">—</span>
  if (!r.work_field_id || !s) return <span className="empty" title="БЗС няма обработваемо поле">няма данни</span>
  // обработваемо поле, което го няма в картата: „няма данни“, но след отключване се попълва ръчно
  const noMap = !s.has_map
  const val = k === 'type' ? s.soil_type : k === 'tex' ? s.mechanical_composition : s.soil_depth
  const curId = k === 'type' ? s.soil_type_id : k === 'tex' ? s.mechanical_composition_id : s.soil_depth_id
  const manual = noMap ? curIdOf(s, k) != null : k === 'type' ? s.soil_type_manual : k === 'tex' ? s.mechanical_composition_manual : s.soil_depth_manual
  const mapVal = k === 'type' ? s.map_soil_type : k === 'tex' ? s.map_mechanical_composition : s.map_soil_depth
  const opts = k === 'type' ? sa.types.map((t) => ({ id: t.soil_type_id, name: t.name_bg })) : k === 'tex' ? sa.tex : sa.dep
  const mix = k === 'type' && s.soil_is_mixed ? mixText(s.soils) : ''
  const title = [`Обработваемо поле: ${s.work_field_name}`, noMap && 'Няма данни от почвената карта – попълва се ръчно', mix && `По картата: ${mix}`,
    manual && !noMap && `Ръчно коригирано; по картата: ${mapVal ?? '—'}`].filter(Boolean).join('\n')
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }} title={title}>
      {edit ? (
        <select className="input fi" style={k === 'type' ? { maxWidth: 240 } : undefined} aria-label={`${k === 'type' ? 'Тип почва' : k === 'tex' ? 'Механичен състав' : 'Дълбочина'} ${r.field_name}`}
          value={curId ?? ''} onChange={(e) => void sa.save(r, k, e.target.value)}>
          {curId == null && <option value="">—</option>}
          {opts.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      ) : <span className={k === 'type' ? 'soil-name' : undefined}>{val ?? <span className="empty">{noMap ? 'няма данни' : '—'}</span>}</span>}
      {k === 'type' && s.soil_is_mixed && <span className="chip" style={MANUAL_STYLE} title={`Смесено поле – ${mix}`}>смесено</span>}
      {manual && <span className="chip warn" style={MANUAL_STYLE} title={noMap ? 'Попълнено ръчно – няма данни от картата' : `По картата: ${mapVal ?? '—'}`}>{noMap ? 'ръчно (без карта)' : 'ръчно'}</span>}
      {edit && k === 'type' && !noMap && isManual(s) && (
        <button className="reset-btn" title="Върни към картата (тип, механичен състав и дълбочина)" aria-label={`Върни към картата ${r.field_name}`}
          onClick={(e) => { e.stopPropagation(); void sa.reset(r) }}>↺</button>
      )}
    </span>
  )
}
