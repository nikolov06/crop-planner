import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { supabase } from './supabase'
import { cropLabel, fmtArea } from './format'
import { fmtEuro } from './prices'
import {
  MODULE_LABEL, PLAN_MODULES, allArchive, buildPayload, canKeep, defaultChoices, rowKey, sortImpact, summarize,
  type Choices, type CropChangePayload, type CropChangeResult, type ImpactRow, type PlanAction,
} from './cropchange'

// Смяна на културата (единична и масова) през get_crop_change_impact → прозорец → change_planting_crop.
// Ако няма засегнати планирани редове, културата се сменя направо (без прозорец).
// run() връща null при „Отказ“; хвърля грешка, ако проверката или смяната без прозорец не успеят.

type Pending = {
  ids: string[]; cropId: string; cropName: string; rows: ImpactRow[]
  resolve: (r: CropChangeResult | null) => void
}

async function callChange(ids: string[], cropId: string, p: CropChangePayload, note: string | null): Promise<number> {
  const r = await supabase.rpc('change_planting_crop', {
    p_planting_ids: ids, p_new_crop_id: cropId, p_archive_ids: p.archive, p_keep_ids: p.keep, p_note: note,
  })
  if (r.error) throw new Error(r.error.message)
  return Number(r.data ?? 0)
}

const count = (l: Record<string, string[]>) => Object.values(l).reduce((a, x) => a + x.length, 0)

export function useCropChange(): [(plantingIds: string[], cropId: string, cropName: string) => Promise<CropChangeResult | null>, ReactNode] {
  const [pending, setPending] = useState<Pending | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = useCallback(async (plantingIds: string[], cropId: string, cropName: string) => {
    const ids = Array.from(new Set(plantingIds))
    if (ids.length === 0) return { changed: 0, archived: 0, kept: 0 }
    const imp = await supabase.rpc('get_crop_change_impact', { p_planting_ids: ids, p_new_crop_id: cropId })
    if (imp.error) throw new Error(imp.error.message)
    const rows = (imp.data ?? []) as ImpactRow[]
    if (rows.length === 0) {
      const empty = buildPayload([], {})
      return { changed: await callChange(ids, cropId, empty, null), archived: 0, kept: 0 }
    }
    setError(null)
    return new Promise<CropChangeResult | null>((resolve) => setPending({ ids, cropId, cropName, rows: sortImpact(rows), resolve }))
  }, [])

  const node = pending && (
    <CropChangeDialog
      rows={pending.rows} cropName={pending.cropName} plantings={pending.ids.length} busy={busy} error={error}
      onCancel={() => { pending.resolve(null); setPending(null) }}
      onConfirm={async (payload, note) => {
        setBusy(true); setError(null)
        try {
          const changed = await callChange(pending.ids, pending.cropId, payload, note)
          pending.resolve({ changed, archived: count(payload.archive), kept: count(payload.keep) })
          setPending(null)
        } catch (e) {
          setError((e as Error).message)
        }
        setBusy(false)
      }}
    />
  )
  return [run, node]
}

function CropChangeDialog({ rows, cropName, plantings, busy, error, onCancel, onConfirm }: {
  rows: ImpactRow[]; cropName: string; plantings: number; busy: boolean; error: string | null
  onCancel: () => void; onConfirm: (p: CropChangePayload, note: string | null) => void
}) {
  const [choices, setChoices] = useState<Choices>(() => defaultChoices(rows))
  const [note, setNote] = useState('')
  const okBtn = useRef<HTMLButtonElement>(null)
  const sums = useMemo(() => summarize(rows, choices), [rows, choices])
  const bzs = useMemo(() => new Set(rows.map((r) => r.planting_id)).size, [rows])
  const oldCrops = useMemo(() => Array.from(new Set(rows.map((r) => r.old_crop_name))), [rows])
  const set = (r: ImpactRow, a: PlanAction) => setChoices((c) => ({ ...c, [rowKey(r)]: a }))
  const archiveN = sums.reduce((a, s) => a + s.archive, 0)

  return (
    <div className="modal-backdrop modal-top" role="dialog" aria-modal="true" aria-label="Смяна на културата"
      onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onCancel() }}>
      <div className="modal" style={{ maxWidth: 1100 }}>
        <div>
          <h2>Смяна на културата → {cropLabel(cropName)}</h2>
          <p className="muted" style={{ margin: '4px 0 0' }}>
            {oldCrops.map(cropLabel).join(', ')} → {cropLabel(cropName)} · {plantings} БЗС, от тях {bzs} с планирани дейности.
            Избери какво става с всеки планиран ред. Архивираните редове се виждат в „Архив“ и могат да се възстановят, ако върнеш старата култура.
          </p>
        </div>

        <div className="tiles">
          {sums.map((s) => (
            <div key={s.module} className="card tile" style={{ padding: '10px 14px' }}>
              <span className="muted" style={{ fontSize: 13 }}>{MODULE_LABEL[s.module]}</span>
              <span className="tile-n">{s.rows}</span>
              <span style={{ fontSize: 13 }}>
                архив {s.archive}{s.valueArchive > 0 ? ` (${fmtEuro(s.valueArchive)} €)` : ''} · запази {s.keep}{s.valueKeep > 0 ? ` (${fmtEuro(s.valueKeep)} €)` : ''}
              </span>
              {s.noValue > 0 && <span className="muted" style={{ fontSize: 12 }}>{s.noValue} без цена в офертите</span>}
            </div>
          ))}
        </div>

        {PLAN_MODULES.filter((m) => rows.some((r) => r.module === m.key)).map((m) => {
          const list = rows.filter((r) => r.module === m.key)
          return (
            <section key={m.key} style={{ display: 'grid', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
                <h3 style={{ margin: 0, fontSize: 15 }}>{m.label} <span className="muted">({list.length})</span></h3>
                {m.key === 'seed'
                  ? <span className="muted" style={{ fontSize: 13 }}>Сортовете са за старата култура – винаги се архивират.</span>
                  : <>
                      <button className="linkish" style={{ fontSize: 13 }} disabled={busy} onClick={() => setChoices((c) => ({ ...c, ...Object.fromEntries(list.map((r) => [rowKey(r), 'archive' as const])) }))}>всички за архив</button>
                      <button className="linkish" style={{ fontSize: 13 }} disabled={busy} onClick={() => setChoices((c) => ({ ...c, ...Object.fromEntries(list.map((r) => [rowKey(r), r.suggested_action])) }))}>по предложението</button>
                    </>}
              </div>
              <div className="modal-list" style={{ maxHeight: 300 }}>
                <table className="grid">
                  <thead>
                    <tr>
                      <th>БЗС</th><th>{m.key === 'seed' ? 'Сорт / хибрид' : 'Продукт'}</th>{m.key !== 'seed' && <th>Етап</th>}
                      <th className="num">Площ, дка</th><th className="num">Норма</th><th className="num">Количество</th><th className="num">Стойност, €</th>
                      <th style={{ minWidth: 220 }}>Действие</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((r) => {
                      const a = canKeep(r) ? choices[rowKey(r)] ?? r.suggested_action : 'archive'
                      const changed = a !== r.suggested_action
                      return (
                        <tr key={rowKey(r)}>
                          <td><span className="name">{r.field_name ?? '—'}</span>{r.farm_base_name && <div className="muted" style={{ fontSize: 12 }}>{r.farm_base_name}</div>}</td>
                          <td style={{ whiteSpace: 'normal' }}>{r.item_name ?? '?'}</td>
                          {m.key !== 'seed' && <td>{r.stage_label ?? '—'}</td>}
                          <td className="num">{fmtArea(r.area_da)}</td>
                          <td className="num">{r.rate != null ? `${fmtArea(r.rate)} ${r.rate_unit ?? ''}` : '—'}</td>
                          <td className="num">{r.qty != null ? `${fmtArea(r.qty)} ${r.qty_unit ?? ''}` : <span className="empty">—</span>}</td>
                          <td className="num">{r.value_eur != null ? fmtEuro(r.value_eur) : <span className="empty" title="Няма цена в офертите">—</span>}</td>
                          <td style={{ whiteSpace: 'normal' }}>
                            {canKeep(r) ? (
                              <div className="seg" role="radiogroup" aria-label={`Действие за ${r.item_name ?? ''}, ${r.field_name ?? ''}`}>
                                <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center', fontSize: 13 }}>
                                  <input type="radio" checked={a === 'archive'} disabled={busy} onChange={() => set(r, 'archive')} /> Архивирай и премахни
                                </label>
                                <label style={{ display: 'inline-flex', gap: 4, alignItems: 'center', fontSize: 13 }}>
                                  <input type="radio" checked={a === 'keep'} disabled={busy} onChange={() => set(r, 'keep')} /> Запази
                                </label>
                              </div>
                            ) : <span style={{ fontSize: 13 }}>Архивирай и премахни</span>}
                            {r.suggestion_note && (
                              <div className="muted" style={{ fontSize: 12 }}>
                                {changed ? 'Предложено: ' + (r.suggested_action === 'keep' ? 'запази' : 'архив') + ' · ' : ''}{r.suggestion_note}
                              </div>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )
        })}

        <label className="field grow" style={{ flex: 'none' }}>
          Бележка (по избор)
          <input className="input" value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} placeholder="Напр. „пресяване след измръзване“" />
        </label>

        {error && <div className="banner err" role="alert">Смяната не е направена: {error}</div>}

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="btn outline" disabled={busy} onClick={() => setChoices(allArchive(rows))}>Избери всички за архив</button>
          <span style={{ flex: 1 }} />
          <button className="btn outline" disabled={busy} onClick={onCancel}>Отказ</button>
          <button ref={okBtn} className="btn" disabled={busy} onClick={() => onConfirm(buildPayload(rows, choices), note.trim() || null)}>
            {busy ? 'Записване…' : `Потвърди${archiveN ? ` (${archiveN} в архива)` : ''}`}
          </button>
        </div>
      </div>
    </div>
  )
}
