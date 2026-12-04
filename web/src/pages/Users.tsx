import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'

// Номенклатури → Потребители: организация, роля и бази.
// Потребителите се създават ръчно в Supabase Auth; тригер им прави профил без права („Чака одобрение“).
// Записът е само през RPC admin_set_user_access (проверява правата, последния администратор, базите).

type Role = 'admin' | 'agronomist' | 'viewer'
type UserRow = {
  user_id: string
  email: string | null
  full_name: string | null
  created_at: string | null
  last_sign_in_at: string | null
  organization_id: string | null
  organization_name: string | null
  role: Role | null
  farm_base_ids: string[]
}
type Org = { id: string; name: string }
type Base = { id: string; name: string; org: string }

const ROLE_LABEL: Record<Role, string> = { admin: 'Администратор', agronomist: 'Агроном', viewer: 'Само четене' }
const ROLE_HINT: Record<Role, string> = {
  admin: 'Вижда и редактира всичко, вкл. номенклатурите и потребителите.',
  agronomist: 'Вижда цялата организация; редактира данните в избраните бази (без отметка – във всички).',
  viewer: 'Вижда цялата организация, без да редактира.',
}

const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString('bg-BG') : '')

export default function Users({ myUserId }: { myUserId: string }) {
  const [rows, setRows] = useState<UserRow[]>([])
  const [orgs, setOrgs] = useState<Org[]>([])
  const [bases, setBases] = useState<Base[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  const [editing, setEditing] = useState<UserRow | null>(null)
  const [fName, setFName] = useState('')
  const [fOrg, setFOrg] = useState('')
  const [fRole, setFRole] = useState<Role | ''>('')
  const [fBases, setFBases] = useState<string[]>([])
  const [formErr, setFormErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    ;(async () => {
      const [u, mine, b] = await Promise.all([
        supabase.rpc('admin_list_users'),
        // организациите, в които съм администратор
        supabase.from('app_user_role').select('organization_id, organization(name)').eq('user_id', myUserId).eq('role', 'admin'),
        supabase.from('farm_base').select('farm_base_id,name,organization_id,is_active').order('name'),
      ])
      if (cancelled) return
      const err = u.error ?? mine.error ?? b.error
      if (err) setError(err.message)
      setRows((u.data ?? []) as UserRow[])
      const om = new Map<string, string>()
      for (const r of (mine.data ?? []) as unknown as { organization_id: string; organization: { name: string } | null }[]) {
        om.set(r.organization_id, r.organization?.name ?? r.organization_id)
      }
      setOrgs([...om].map(([id, name]) => ({ id, name })).sort((a, z) => a.name.localeCompare(z.name, 'bg')))
      setBases(((b.data ?? []) as { farm_base_id: string; name: string; organization_id: string; is_active: boolean }[])
        .filter((x) => x.is_active).map((x) => ({ id: x.farm_base_id, name: x.name, org: x.organization_id })))
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [myUserId, reload])

  const baseName = useMemo(() => new Map(bases.map((b) => [b.id, b.name])), [bases])
  const pending = rows.filter((r) => !r.organization_id).length

  function open(r: UserRow) {
    setEditing(r)
    setFName(r.full_name ?? '')
    setFOrg(r.organization_id ?? (orgs.length === 1 ? orgs[0].id : ''))
    setFRole(r.role ?? '')
    setFBases(r.farm_base_ids ?? [])
    setFormErr(null)
    setInfo(null)
  }

  async function save() {
    if (!editing) return
    if (!fOrg) { setFormErr('Избери организация.'); return }
    setSaving(true)
    setFormErr(null)
    const { error: e } = await supabase.rpc('admin_set_user_access', {
      p_user_id: editing.user_id,
      p_organization_id: fOrg,
      p_role: fRole || null,
      p_farm_base_ids: fRole === 'agronomist' ? fBases : [],
      p_full_name: fName,
    })
    setSaving(false)
    if (e) { setFormErr(e.message); return }
    setInfo(fRole ? `Правата на ${editing.email} са записани.` : `Достъпът на ${editing.email} е спрян.`)
    setEditing(null)
    setReload((x) => x + 1)
  }

  const orgBases = bases.filter((b) => b.org === fOrg)

  return (
    <>
      <div className="page-head">
        <h2>Потребители</h2>
        <span className="muted">
          {loading ? 'Зареждане…' : `${rows.length} потребители${pending ? ` · ${pending} чакат одобрение` : ''}`}
        </span>
      </div>
      <p className="muted" style={{ margin: 0 }}>
        Нов потребител се създава ръчно в Supabase (Authentication → Users → Add user) и се появява тук като „Чака одобрение“.
        Докато няма роля, не вижда данни.
      </p>
      {info && <div className="banner ok" role="status">{info}</div>}
      {error && <div className="banner err" role="alert">Грешка: {error}</div>}
      <div className="card">
        <table className="grid narrow">
          <thead>
            <tr>
              <th aria-label="Действия" style={{ width: 52 }}></th>
              <th>Имейл</th><th>Име</th><th>Статус</th><th>Организация</th><th>Роля</th><th>Бази (редакция)</th>
              <th>Създаден</th><th>Последен вход</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.user_id}:${r.organization_id ?? ''}`}>
                <td>
                  <button className="btn outline" style={{ minHeight: 32, padding: '2px 8px' }} title="Права" aria-label={`Права на ${r.email}`} onClick={() => open(r)}>✎</button>
                </td>
                <td>{r.email}{r.user_id === myUserId && <span className="muted"> (ти)</span>}</td>
                <td>{r.full_name ?? <span className="empty">—</span>}</td>
                <td>{r.organization_id ? <span className="chip ok">Активен</span> : <span className="chip warn">Чака одобрение</span>}</td>
                <td>{r.organization_name ?? <span className="empty">—</span>}</td>
                <td>{r.role ? ROLE_LABEL[r.role] : <span className="empty">—</span>}</td>
                <td>
                  {r.role === 'agronomist'
                    ? (r.farm_base_ids.length ? r.farm_base_ids.map((id) => baseName.get(id) ?? '?').join(', ') : 'всички')
                    : <span className="empty">—</span>}
                </td>
                <td>{fmtDate(r.created_at)}</td>
                <td>{fmtDate(r.last_sign_in_at) || <span className="empty">никога</span>}</td>
              </tr>
            ))}
            {!loading && rows.length === 0 && !error && <tr><td colSpan={9} className="empty">Няма потребители.</td></tr>}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`Права на ${editing.email}`}>
          <div className="modal" style={{ maxWidth: 620 }}>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <h2 style={{ flex: 1 }}>Права: {editing.email}</h2>
              <button className="btn outline" onClick={() => setEditing(null)}>Затвори</button>
            </div>
            <div className="filters" style={{ alignItems: 'flex-start' }}>
              <label className="field" style={{ flex: '1 1 100%' }}>
                Име
                <input className="input" value={fName} onChange={(e) => setFName(e.target.value)} />
              </label>
              <label className="field" style={{ flex: '1 1 250px' }}>
                Организация *
                <select className="input" value={fOrg} disabled={Boolean(editing.organization_id)} onChange={(e) => { setFOrg(e.target.value); setFBases([]) }}>
                  <option value="">—</option>
                  {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </label>
              <label className="field" style={{ flex: '1 1 250px' }}>
                Роля
                <select className="input" value={fRole} onChange={(e) => setFRole(e.target.value as Role | '')}>
                  <option value="">— Без достъп —</option>
                  {(Object.keys(ROLE_LABEL) as Role[]).map((k) => <option key={k} value={k}>{ROLE_LABEL[k]}</option>)}
                </select>
                <span className="muted" style={{ fontSize: 12 }}>
                  {fRole ? ROLE_HINT[fRole] : 'Потребителят влиза, но не вижда данни.'}
                </span>
              </label>
              {fRole === 'agronomist' && (
                <fieldset className="field" style={{ flex: '1 1 100%', border: 0, padding: 0, margin: 0 }}>
                  <legend style={{ padding: 0 }}>Бази, в които редактира</legend>
                  <span style={{ display: 'flex', flexWrap: 'wrap', gap: 16, minHeight: 44, alignItems: 'center' }}>
                    {orgBases.map((b) => (
                      <label key={b.id} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <input type="checkbox" checked={fBases.includes(b.id)}
                          onChange={(e) => setFBases(e.target.checked ? [...fBases, b.id] : fBases.filter((x) => x !== b.id))} />
                        {b.name}
                      </label>
                    ))}
                    {orgBases.length === 0 && <span className="muted">Няма активни бази.</span>}
                  </span>
                  <span className="muted" style={{ fontSize: 12 }}>Без отметка = всички бази. Базите ограничават само редакцията.</span>
                </fieldset>
              )}
            </div>
            {editing.user_id === myUserId && fRole !== 'admin' && (
              <div className="banner" role="status">Сваляш собствените си администраторски права – след записа няма да виждаш този екран.</div>
            )}
            {formErr && <div className="banner err" role="alert">{formErr}</div>}
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="btn" onClick={save} disabled={saving}>{saving ? 'Записване…' : 'Запиши'}</button>
              <button className="btn outline" onClick={() => setEditing(null)} disabled={saving}>Отказ</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
