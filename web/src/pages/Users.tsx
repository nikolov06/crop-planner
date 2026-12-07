import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useConfirm } from '../lib/confirm'

// Номенклатури → Потребители: организация, роля и бази.
// Потребителите се създават ръчно в Supabase Auth; тригер им прави профил без права („Чака одобрение“).
// Записът е само през RPC admin_set_user_access (проверява правата, последния администратор, super admin, базите).
// Super admin (app.super_admin, задава се само със SQL) вижда всички организации; администраторът – своята.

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
  is_super_admin: boolean
}
type Base = { id: string; name: string }
type Org = { organization_id: string; name: string; bases: Base[] }
type Filter = 'pending' | 'all'

const ROLE_LABEL: Record<Role, string> = { admin: 'Администратор', agronomist: 'Агроном', viewer: 'Само четене' }
const ROLE_HINT: Record<Role, string> = {
  admin: 'Вижда и редактира всичко в организацията, вкл. номенклатурите и потребителите.',
  agronomist: 'Вижда цялата организация; редактира данните в избраните бази (без отметка – във всички).',
  viewer: 'Вижда цялата организация, без да редактира.',
}

const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString('bg-BG') : '')
const SMALL = { minHeight: 32, padding: '2px 10px' } as const

export default function Users({ myUserId, isSuper = false }: { myUserId: string; isSuper?: boolean }) {
  const [rows, setRows] = useState<UserRow[]>([])
  const [orgs, setOrgs] = useState<Org[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const [filter, setFilter] = useState<Filter>('all')
  const [ask, confirmNode] = useConfirm()

  const [editing, setEditing] = useState<UserRow | null>(null)
  const [fName, setFName] = useState('')
  const [fOrg, setFOrg] = useState('')
  const [fRole, setFRole] = useState<Role>('viewer')
  const [fBases, setFBases] = useState<string[]>([])
  const [formErr, setFormErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    ;(async () => {
      const [u, o] = await Promise.all([supabase.rpc('admin_list_users'), supabase.rpc('admin_list_orgs')])
      if (cancelled) return
      const err = u.error ?? o.error
      if (err) setError(err.message)
      const list = (u.data ?? []) as UserRow[]
      setRows(list)
      setOrgs((o.data ?? []) as Org[])
      // щом има чакащи, екранът се отваря на тях
      setFilter((f) => (reload === 0 ? (list.some((r) => !r.organization_id && !r.is_super_admin) ? 'pending' : 'all') : f))
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [myUserId, reload])

  const baseName = useMemo(() => new Map(orgs.flatMap((o) => o.bases.map((b) => [b.id, b.name] as const))), [orgs])
  // super admin без роля в организация не „чака одобрение“
  const isPending = (r: UserRow) => !r.organization_id && !r.is_super_admin
  const pending = rows.filter(isPending).length
  // чакащите винаги най-отгоре
  const shown = useMemo(
    () => (filter === 'pending' ? rows.filter(isPending) : [...rows].sort((a, z) => Number(isPending(z)) - Number(isPending(a)))),
    [rows, filter],
  )

  function open(r: UserRow) {
    setEditing(r)
    setFName(r.full_name ?? '')
    setFOrg(r.organization_id ?? (orgs.length === 1 ? orgs[0].organization_id : ''))
    setFRole(r.role ?? 'viewer')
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
      p_role: fRole,
      p_farm_base_ids: fRole === 'agronomist' ? fBases : [],
      p_full_name: fName,
    })
    setSaving(false)
    if (e) { setFormErr(e.message); return }
    setInfo(`Правата на ${editing.email} са записани.`)
    setEditing(null)
    setReload((x) => x + 1)
  }

  async function revoke(r: UserRow) {
    if (!r.organization_id) return
    const self = r.user_id === myUserId
    const ok = await ask(
      `Спираш достъпа на ${r.email} до ${r.organization_name}.` +
        (self ? '\nТова си ти – след това няма да виждаш данните на организацията.' : '\nПотребителят ще може да влиза, но няма да вижда данни.'),
      { ok: 'Спри достъпа', danger: true },
    )
    if (!ok) return
    setInfo(null)
    setError(null)
    const { error: e } = await supabase.rpc('admin_set_user_access', {
      p_user_id: r.user_id, p_organization_id: r.organization_id, p_role: null,
    })
    if (e) { setError(e.message); return }
    setInfo(`Достъпът на ${r.email} до ${r.organization_name} е спрян.`)
    setReload((x) => x + 1)
  }

  // обикновен администратор не пипа super admin (базата също го спира)
  const locked = (r: UserRow) => r.is_super_admin && !isSuper
  const orgBases = orgs.find((o) => o.organization_id === fOrg)?.bases ?? []

  return (
    <>
      {confirmNode}
      <div className="page-head">
        <h2>Потребители</h2>
        <span className="muted">
          {loading ? 'Зареждане…' : `${rows.length} реда${pending ? ` · ${pending} чакат одобрение` : ''}`}
          {isSuper && ' · виждаш всички организации (super admin)'}
        </span>
      </div>
      <p className="muted" style={{ margin: 0 }}>
        Нов потребител се създава ръчно в Supabase (Authentication → Users → Add user) и се появява тук като „Чака одобрение“.
        Докато няма роля, не вижда данни.
      </p>
      <div className="filters" role="group" aria-label="Филтър">
        <button className={filter === 'pending' ? 'btn' : 'btn outline'} aria-pressed={filter === 'pending'} onClick={() => setFilter('pending')}>
          Чака одобрение ({pending})
        </button>
        <button className={filter === 'all' ? 'btn' : 'btn outline'} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
          Всички ({rows.length})
        </button>
      </div>
      {info && <div className="banner ok" role="status">{info}</div>}
      {error && <div className="banner err" role="alert">Грешка: {error}</div>}
      <div className="card">
        <table className="grid narrow">
          <thead>
            <tr>
              <th>Имейл</th><th>Име</th><th>Статус</th><th>Организация</th><th>Роля</th><th>Бази (редакция)</th>
              <th>Последен вход</th><th aria-label="Действия"></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={`${r.user_id}:${r.organization_id ?? ''}`}>
                <td>
                  {r.email}
                  {r.user_id === myUserId && <span className="muted"> (ти)</span>}
                  {r.is_super_admin && <> <span className="chip info" title="Глобален администратор (задава се само със SQL)">Super admin</span></>}
                </td>
                <td>{r.full_name ?? <span className="empty">—</span>}</td>
                <td>{r.organization_id || r.is_super_admin ? <span className="chip ok">Активен</span> : <span className="chip warn">Чака одобрение</span>}</td>
                <td>{r.organization_name ?? <span className="empty">—</span>}</td>
                <td>{r.role ? ROLE_LABEL[r.role] : <span className="empty">—</span>}</td>
                <td>
                  {r.role === 'agronomist'
                    ? (r.farm_base_ids.length ? r.farm_base_ids.map((id) => baseName.get(id) ?? '?').join(', ') : 'всички')
                    : <span className="empty">—</span>}
                </td>
                <td>{fmtDate(r.last_sign_in_at) || <span className="empty">никога</span>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {locked(r) ? (
                    <span className="muted" style={{ fontSize: 12 }}>само super admin</span>
                  ) : (
                    <span style={{ display: 'flex', gap: 6 }}>
                      <button className="btn" style={SMALL} onClick={() => open(r)}>{r.organization_id ? 'Промени' : 'Дай права'}</button>
                      {r.organization_id && (
                        <button className="btn outline" style={SMALL} onClick={() => revoke(r)}>Спри достъпа</button>
                      )}
                    </span>
                  )}
                </td>
              </tr>
            ))}
            {!loading && shown.length === 0 && !error && (
              <tr><td colSpan={8} className="empty">{filter === 'pending' ? 'Никой не чака одобрение.' : 'Няма потребители.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`Права на ${editing.email}`}>
          <div className="modal" style={{ maxWidth: 620 }}>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <h2 style={{ flex: 1 }}>{editing.organization_id ? 'Права' : 'Дай права'}: {editing.email}</h2>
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
                  {orgs.map((o) => <option key={o.organization_id} value={o.organization_id}>{o.name}</option>)}
                </select>
              </label>
              <label className="field" style={{ flex: '1 1 250px' }}>
                Роля *
                <select className="input" value={fRole} onChange={(e) => setFRole(e.target.value as Role)}>
                  {(Object.keys(ROLE_LABEL) as Role[]).map((k) => <option key={k} value={k}>{ROLE_LABEL[k]}</option>)}
                </select>
                <span className="muted" style={{ fontSize: 12 }}>{ROLE_HINT[fRole]}</span>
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
                    {!fOrg && <span className="muted">Първо избери организация.</span>}
                    {fOrg && orgBases.length === 0 && <span className="muted">Няма активни бази.</span>}
                  </span>
                  <span className="muted" style={{ fontSize: 12 }}>Без отметка = всички бази. Базите ограничават само редакцията.</span>
                </fieldset>
              )}
            </div>
            {editing.user_id === myUserId && editing.role === 'admin' && fRole !== 'admin' && !isSuper && (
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
