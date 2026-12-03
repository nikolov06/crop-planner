import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { cropColor, cropLabel, fmtArea } from '../lib/format'
import { useConfirm } from '../lib/confirm'
import { downloadXlsx } from '../lib/xlsx'
import { useTable } from '../lib/tablehead'
import type { ColDef } from '../lib/tablefilter'
import { MODULE_LABEL } from '../lib/cropchange'
import {
  FIELD_LABEL, REASON_LABEL, fmtDateTime, localDay, planValues, restoreState,
  type ArchiveRow,
} from '../lib/archive'

// Архив на премахнатите планирани редове (семена, торове, ПРЗ) – само текущият сезон.
// При смяна на текущия сезон по-старите записи се изчистват (purge_plan_archive).

type Event = { crop_change_event_id: string; old_crop_id: string; new_crop_id: string; note: string | null }
type Opt = { id: string; label: string }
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

export default function Archive() {
  const [ask, confirmNode] = useConfirm()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [season, setSeason] = useState<{ season_id: number; label: string } | null>(null)
  const [rows, setRows] = useState<ArchiveRow[]>([])
  const [events, setEvents] = useState<Map<string, Event>>(new Map())
  const [crops, setCrops] = useState<Map<string, string>>(new Map())
  const [bases, setBases] = useState<Map<string, string>>(new Map())
  const [users, setUsers] = useState<Map<string, string>>(new Map())
  const [curCrop, setCurCrop] = useState<Map<string, string | null>>(new Map()) // planting_id → култура сега; null = периодът е изтрит
  const [detail, setDetail] = useState<ArchiveRow | null>(null)
  // филтри над таблицата само за това, което няма своя колона (база, потребител, период); останалите – в колоните
  const EMPTY_F = { base: '', q: '', from: '', to: '', user: '' }
  const [f, setF] = useState(EMPTY_F)

  async function load() {
    setLoading(true); setError(null)
    try {
      const s = await supabase.from('season').select('season_id,label').eq('is_current', true).limit(1)
      if (s.error) throw new Error(s.error.message)
      const cur = s.data?.[0] as { season_id: number; label: string } | undefined
      if (!cur) throw new Error('Няма текущ сезон.')
      const [ar, ev, cr, fb, us] = await Promise.all([
        fetchAll<ArchiveRow>((a, b) => supabase.from('plan_archive')
          .select('archive_id,module,reason,planting_id,farm_base_id,field_name,isak_number,item_name,stage_label,crop_at_archive,crop_change_event_id,archived_at,archived_by,restored_at,restored_by,snapshot')
          .eq('season_id', cur.season_id).order('archived_at', { ascending: false }).order('archive_id').range(a, b)),
        fetchAll<Event>((a, b) => supabase.from('crop_change_event').select('crop_change_event_id,old_crop_id,new_crop_id,note').eq('season_id', cur.season_id).order('crop_change_event_id').range(a, b)),
        supabase.from('crop').select('crop_id,name_bg'),
        supabase.from('farm_base').select('farm_base_id,name'),
        supabase.rpc('org_users'),
      ])
      if (cr.error) throw new Error(cr.error.message)
      if (fb.error) throw new Error(fb.error.message)
      // културата сега – за подсказката при възстановяване
      const pids = Array.from(new Set(ar.filter((r) => !r.restored_at).map((r) => r.planting_id)))
      const cc = new Map<string, string | null>(pids.map((id) => [id, null]))
      for (let i = 0; i < pids.length; i += 150) {
        const r = await supabase.from('field_planting').select('planting_id,crop_id').in('planting_id', pids.slice(i, i + 150))
        if (r.error) throw new Error(r.error.message)
        for (const x of (r.data ?? []) as { planting_id: string; crop_id: string }[]) cc.set(x.planting_id, x.crop_id)
      }
      setSeason(cur); setRows(ar); setCurCrop(cc)
      setEvents(new Map(ev.map((e) => [e.crop_change_event_id, e])))
      setCrops(new Map(((cr.data ?? []) as { crop_id: string; name_bg: string }[]).map((c) => [c.crop_id, c.name_bg])))
      setBases(new Map(((fb.data ?? []) as { farm_base_id: string; name: string }[]).map((b) => [b.farm_base_id, b.name])))
      setUsers(new Map((us.error ? [] : (us.data ?? []) as { user_id: string; email: string }[]).map((u) => [u.user_id, u.email])))
    } catch (e) {
      setError((e as Error).message)
    }
    setLoading(false)
  }
  useEffect(() => { void load() }, [])

  const userName = (id: string | null) => (id ? users.get(id) ?? 'непознат потребител' : '—')
  const baseName = (r: ArchiveRow) => (r.farm_base_id ? bases.get(r.farm_base_id) ?? '' : '') || String(r.snapshot?.labels?.farm_base ?? '')
  const cropName = (id: string | null | undefined) => (id ? crops.get(id) ?? '' : '')

  const opts = useMemo(() => {
    const uniq = (xs: (string | null)[]) => Array.from(new Set(xs.filter((x): x is string => !!x))).sort((a, b) => a.localeCompare(b, 'bg'))
    return {
      base: uniq(rows.map(baseName)),
      user: Array.from(new Set(rows.map((r) => r.archived_by).filter((x): x is string => !!x)))
        .map((id): Opt => ({ id, label: userName(id) })).sort((a, b) => a.label.localeCompare(b.label, 'bg')),
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, bases, users])

  const pre = useMemo(() => {
    const q = f.q.trim().toLowerCase()
    return rows.filter((r) => {
      if (f.base && baseName(r) !== f.base) return false
      if (q && !`${r.field_name ?? ''} ${r.isak_number ?? ''}`.toLowerCase().includes(q)) return false
      if (f.user && r.archived_by !== f.user) return false
      const day = localDay(r.archived_at)
      if (f.from && day < f.from) return false
      if (f.to && day > f.to) return false
      return true
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, f, bases])
  const STATE_TEXT = { restored: 'Възстановен', gone: 'БЗС/периодът вече не съществува', crop: 'Културата е сменена', ok: 'В архива' } as const
  const cols = useMemo<ColDef<ArchiveRow>[]>(() => [
    { key: 'archived', label: 'Архивиран', kind: 'text', get: (r) => localDay(r.archived_at), sortGet: (r) => r.archived_at },
    { key: 'reason', label: 'Причина', kind: 'text', get: (r) => REASON_LABEL[r.reason] },
    { key: 'module', label: 'Модул', kind: 'text', get: (r) => MODULE_LABEL[r.module] },
    { key: 'bzs', label: 'БЗС', kind: 'text', get: (r) => r.field_name },
    { key: 'crop', label: 'Култура', kind: 'text', get: (r) => cropLabel(cropName(r.crop_at_archive)) || null },
    { key: 'item', label: 'Сорт / продукт', kind: 'text', get: (r) => r.item_name },
    { key: 'stage', label: 'Етап', kind: 'text', get: (r) => r.stage_label },
    { key: 'area', label: 'Площ, дка', kind: 'num', get: (r) => planValues(r.module, r.snapshot?.row).area },
    { key: 'rate', label: 'Норма / доза', kind: 'num', get: (r) => planValues(r.module, r.snapshot?.row).rate },
    { key: 'state', label: 'Състояние', kind: 'text', get: (r) => STATE_TEXT[restoreState(r, curCrop.get(r.planting_id))] },
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [crops, curCrop])
  const extra = Object.values(f).filter(Boolean).length
  const tbl = useTable('archive', cols, pre, { search: { active: extra > 0, clear: () => setF(EMPTY_F) }, totalOverride: rows.length })
  const view = tbl.view

  async function restore(r: ArchiveRow) {
    const what = `${r.item_name ?? 'реда'}${r.stage_label ? ` (${r.stage_label})` : ''}`
    if (!await ask(`Да възстановя „${what}“ в плана на „${r.field_name ?? 'БЗС'}“?`, { ok: 'Възстанови' })) return
    setBusy(r.archive_id); setMsg(null); setError(null)
    const res = await supabase.rpc('restore_from_archive', { p_archive_id: r.archive_id })
    if (res.error) setError(`Не е възстановено: ${res.error.message}`)
    else { setMsg(`Възстановено: „${what}“ за „${r.field_name ?? ''}“ (${MODULE_LABEL[r.module]}).`); setDetail(null); await load() }
    setBusy(null)
  }

  function exportXlsx() {
    const out = view.map((r) => {
      const v = planValues(r.module, r.snapshot?.row)
      const ev = r.crop_change_event_id ? events.get(r.crop_change_event_id) : undefined
      return [
        fmtDateTime(r.archived_at), userName(r.archived_by), REASON_LABEL[r.reason], MODULE_LABEL[r.module], baseName(r) || null,
        r.field_name, r.isak_number, cropName(r.crop_at_archive) || null, ev ? cropName(ev.new_crop_id) : null,
        r.item_name, r.stage_label, v.area, v.rate, v.rate != null ? v.unit : null, ev?.note ?? null,
        r.restored_at ? fmtDateTime(r.restored_at) : null, r.restored_at ? userName(r.restored_by) : null,
      ]
    })
    downloadXlsx(`Архив_планове_${(season?.label ?? '').replace('/', '-')}.xlsx`, 'Архив', [
      'Архивиран на', 'Потребител', 'Причина', 'Модул', 'Стопанска база', 'БЗС', 'БЗС № (ИСАК)', 'Култура при архивиране', 'Нова култура',
      'Сорт / продукт', 'Етап', 'Площ, дка', 'Норма / доза', 'Единица', 'Бележка към смяната', 'Възстановен на', 'Възстановен от',
    ], out)
  }

  return (
    <>
      <div className="page-head">
        <h1>Архив на плановете</h1>
        <span className="muted">{loading ? 'Зареждане…' : `${season?.label ?? ''} · ${view.length} от ${rows.length} реда`}</span>
      </div>
      <span className="muted">
        Премахнатите планирани семена, торове и ПРЗ за текущия сезон: при смяна на култура, ръчно или масово премахване и при изтриване на БЗС.
        При смяна на текущия сезон архивът на предишния се изчиства.
      </span>

      {error && <div className="banner err" role="alert">{error}</div>}
      {msg && <div className="banner ok" role="status">{msg}</div>}

      <div className="filters">
        <label className="field grow">БЗС (име или №)
          <input className="input" type="search" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
        </label>
        <label className="field">Стопанска база
          <select className="input" value={f.base} onChange={(e) => setF({ ...f, base: e.target.value })}>
            <option value="">Всички</option>
            {opts.base.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>
        <label className="field">От дата
          <input className="input" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        </label>
        <label className="field">До дата
          <input className="input" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
        </label>
        <label className="field">Потребител
          <select className="input" value={f.user} onChange={(e) => setF({ ...f, user: e.target.value })}>
            <option value="">Всички</option>
            {opts.user.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
          </select>
        </label>
        <button className="btn outline" onClick={exportXlsx} disabled={view.length === 0}>Експорт в Excel</button>
      </div>

      {tbl.bar}
      <div className="card">
        <table className="grid" style={{ minWidth: 1300 }}>
          <thead>
            <tr>
              <th>{tbl.head('archived')}</th><th>{tbl.head('reason')}</th><th>{tbl.head('module')}</th><th>{tbl.head('bzs')}</th><th>{tbl.head('crop')}</th><th>{tbl.head('item')}</th><th>{tbl.head('stage')}</th>
              <th className="num">{tbl.head('area')}</th><th className="num">{tbl.head('rate')}</th><th>{tbl.head('state')}</th><th />
            </tr>
          </thead>
          <tbody>
            {view.map((r) => {
              const v = planValues(r.module, r.snapshot?.row)
              const ev = r.crop_change_event_id ? events.get(r.crop_change_event_id) : undefined
              const st = restoreState(r, curCrop.get(r.planting_id))
              const old = cropName(r.crop_at_archive)
              return (
                <tr key={r.archive_id}>
                  <td>{fmtDateTime(r.archived_at)}<div className="muted" style={{ fontSize: 12 }}>{userName(r.archived_by)}</div></td>
                  <td><span className={`chip ${r.reason === 'field_deleted' ? 'err' : r.reason === 'crop_change' ? 'warn' : ''}`}>{REASON_LABEL[r.reason]}</span></td>
                  <td>{MODULE_LABEL[r.module]}</td>
                  <td><span className="name">{r.field_name ?? '—'}</span><div className="muted" style={{ fontSize: 12 }}>{[r.isak_number, baseName(r)].filter(Boolean).join(' · ')}</div></td>
                  <td>
                    {old ? <span className="crop"><span className="dot" style={{ background: cropColor(old) }} />{cropLabel(old)}</span> : <span className="empty">—</span>}
                    {ev && <div className="muted" style={{ fontSize: 12 }}>→ {cropLabel(cropName(ev.new_crop_id))}</div>}
                  </td>
                  <td style={{ whiteSpace: 'normal' }}>{r.item_name ?? '?'}</td>
                  <td>{r.stage_label ?? <span className="empty">—</span>}</td>
                  <td className="num">{v.area != null ? fmtArea(v.area) : <span className="empty">—</span>}</td>
                  <td className="num">{v.rate != null ? `${fmtArea(v.rate)} ${r.module === 'seed' ? '' : v.unit}` : <span className="empty">—</span>}</td>
                  <td style={{ whiteSpace: 'normal', minWidth: 170 }}>
                    {st === 'restored' && <span className="chip ok" title={`от ${userName(r.restored_by)}`}>Възстановен {fmtDateTime(r.restored_at)}</span>}
                    {st === 'gone' && <span className="chip err">БЗС/периодът вече не съществува</span>}
                    {st === 'crop' && <span className="chip warn" title="Възстановяването е възможно само при културата към момента на архивирането">Културата сега: {cropLabel(cropName(curCrop.get(r.planting_id)))}</span>}
                    {st === 'ok' && <span className="muted">В архива</span>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="btn outline" style={{ padding: '4px 10px', fontSize: 13 }} onClick={() => setDetail(r)}>Детайл</button>{' '}
                    {st !== 'restored' && st !== 'gone' && (
                      <button className="btn" style={{ padding: '4px 10px', fontSize: 13 }} disabled={busy != null} onClick={() => void restore(r)}>
                        {busy === r.archive_id ? 'Възстановяване…' : 'Възстанови'}
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
            {!loading && view.length === 0 && (
              <tr><td colSpan={11} className="empty">{rows.length === 0 ? 'Архивът за текущия сезон е празен.' : 'Няма записи по тези филтри.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {detail && (
        <ArchiveDetail r={detail} ev={detail.crop_change_event_id ? events.get(detail.crop_change_event_id) : undefined}
          cropName={cropName} userName={userName} busy={busy != null}
          canRestore={!['restored', 'gone'].includes(restoreState(detail, curCrop.get(detail.planting_id)))}
          onRestore={() => void restore(detail)} onClose={() => setDetail(null)} />
      )}
      {confirmNode}
    </>
  )
}

function ArchiveDetail({ r, ev, cropName, userName, busy, canRestore, onRestore, onClose }: {
  r: ArchiveRow; ev: Event | undefined; cropName: (id: string | null | undefined) => string; userName: (id: string | null) => string
  busy: boolean; canRestore: boolean; onRestore: () => void; onClose: () => void
}) {
  const row = r.snapshot?.row ?? {}
  const labels = r.snapshot?.labels ?? {}
  const known = Object.keys(FIELD_LABEL).filter((k) => k in row && row[k] != null && row[k] !== '')
  const tech = Object.keys(row).filter((k) => !(k in FIELD_LABEL)).sort()
  const show = (v: unknown) => (v == null ? '—' : typeof v === 'number' ? fmtArea(v) : typeof v === 'boolean' ? (v ? 'да' : 'не') : String(v))
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Детайл от архива" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 760 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <h2 style={{ flex: 1 }}>{r.item_name ?? '?'}{r.stage_label ? ` · ${r.stage_label}` : ''}</h2>
          <button className="btn outline" onClick={onClose}>Затвори</button>
        </div>
        <div className="detail-grid">
          <div className="detail">
            <h3>Къде</h3>
            <div>{r.field_name ?? '—'}{r.isak_number ? ` · № ${r.isak_number}` : ''}</div>
            <div className="muted">{[labels.farm_base, labels.company, labels.season].filter(Boolean).map(String).join(' · ')}</div>
            <div>Култура: {cropLabel(cropName(r.crop_at_archive)) || '—'}{ev ? ` → ${cropLabel(cropName(ev.new_crop_id))}` : ''}</div>
          </div>
          <div className="detail">
            <h3>Архивиране</h3>
            <div>{REASON_LABEL[r.reason]} · {MODULE_LABEL[r.module]}</div>
            <div className="muted">{fmtDateTime(r.archived_at)} · {userName(r.archived_by)}</div>
            {ev?.note && <div>Бележка: {ev.note}</div>}
            {r.restored_at && <div className="chip ok" style={{ marginTop: 6 }}>Възстановен {fmtDateTime(r.restored_at)} · {userName(r.restored_by)}</div>}
          </div>
        </div>
        <table className="grid narrow">
          <tbody>
            {known.map((k) => <tr key={k}><td className="muted">{FIELD_LABEL[k]}</td><td>{k.endsWith('_at') ? fmtDateTime(String(row[k])) : show(row[k])}</td></tr>)}
          </tbody>
        </table>
        <details>
          <summary style={{ cursor: 'pointer' }} className="muted">Технически полета ({tech.length})</summary>
          <table className="grid narrow" style={{ marginTop: 8 }}>
            <tbody>{tech.map((k) => <tr key={k}><td className="muted"><code>{k}</code></td><td style={{ wordBreak: 'break-all' }}>{show(row[k])}</td></tr>)}</tbody>
          </table>
        </details>
        {canRestore && (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button className="btn" disabled={busy} onClick={onRestore}>Възстанови</button>
          </div>
        )}
      </div>
    </div>
  )
}
