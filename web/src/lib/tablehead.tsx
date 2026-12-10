import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { parseNumFilter } from './colfilter'
import {
  EMPTY, applyTable, cycleSort, filterRows, isActive, parseState, rangeExpr, valueCounts,
  type ColDef, type ColFilter, type SortDir, type SortState, type TableState,
} from './tablefilter'

// Заглавие на колона с фуния (филтър и сортиране като в Excel) + лента „Изчисти всички филтри · Филтрирани: N от M“.
// Сортирането и филтрите се помнят по екран в този браузър (cp.tbl.<екран>).

const KEY = (screen: string) => `cp.tbl.${screen}`

export type Table<R> = {
  /** филтрираните и сортирани редове */
  view: R[]
  total: number
  state: TableState
  active: boolean
  setFilter: (key: string, f: ColFilter | undefined) => void
  setSort: (s: SortState) => void
  clearAll: () => void
  /** съдържанието на <th> за колоната */
  head: (key: string, label?: ReactNode, title?: string) => ReactNode
  /** лентата над таблицата */
  bar: ReactNode
  /** брой активни филтри (колони + търсене + друг филтър) */
  activeCount: number
  /** „Изчисти всички филтри“ за реда с търсенето: икона + брой; на тесен екран текстът се скрива (CSS .btn-text) */
  clearBtn: ReactNode
  /** единствената избрана стойност в колона (или undefined) */
  one: (key: string) => string | undefined
}

/** rows може да зависи от филтрите (филтър по измерение, който стеснява сборовете – напр. култура в рекапитулация) */
export function useTable<R>(screen: string, cols: ColDef<R>[], rowsIn: R[] | ((st: TableState) => R[]), opts?: {
  hidden?: Set<string>
  /** редовете за списъка в менюто на колона, когато rows зависи от филтрите (без филтъра на самата колона) */
  optionRows?: (key: string, st: TableState) => R[]
  /** търсенето над таблицата: брои се като филтър и се чисти с „Изчисти всички филтри“ */
  search?: { active: boolean; clear: () => void }
  /** друг филтър извън колоните (напр. „Само без сорт“): само брои за „Филтрирани“ */
  extraActive?: boolean
  /** общият брой редове за „Филтрирани: N от M“ (по подразбиране – rows.length) */
  totalOverride?: number
  /** брой на показаните (когато редовете се филтрират и след таблицата, напр. групи) */
  shownOverride?: number
}): Table<R> {
  // състоянието е по ключ на екрана (напр. всяка номенклатура отделно): при смяна на ключа се зарежда запомненото за него
  const read = (k: string) => { try { return parseState(localStorage.getItem(KEY(k))) } catch { return parseState(null) } }
  const [box, setBox] = useState<{ screen: string; st: TableState }>(() => ({ screen, st: read(screen) }))
  if (box.screen !== screen) setBox({ screen, st: read(screen) })
  const state = box.screen === screen ? box.st : read(screen)
  const setState = (f: (s: TableState) => TableState) => setBox((b) => ({ screen: b.screen, st: f(b.st) }))
  useEffect(() => { if (box.screen === screen) { try { localStorage.setItem(KEY(screen), JSON.stringify(box.st)) } catch { /* без запомняне */ } } }, [screen, box])
  const hidden = opts?.hidden
  const rows = useMemo(() => (typeof rowsIn === 'function' ? rowsIn(state) : rowsIn), [rowsIn, state])
  const view = useMemo(() => applyTable(rows, cols, state, hidden), [rows, cols, state, hidden])
  const colCount = cols.filter((c) => !hidden?.has(c.key) && isActive(state.filters[c.key])).length
  const activeCount = colCount + (opts?.search?.active ? 1 : 0) + (opts?.extraActive ? 1 : 0)
  const active = activeCount > 0
  const setFilter = (key: string, f: ColFilter | undefined) => setState((s) => {
    const filters = { ...s.filters }
    if (f && (f.vals || f.num)) filters[key] = f; else delete filters[key]
    return { ...s, filters }
  })
  const setSort = (sort: SortState) => setState((s) => ({ ...s, sort }))
  const clearAll = () => { setState((s) => ({ ...s, filters: {} })); opts?.search?.clear() }
  const total = opts?.totalOverride ?? rows.length
  const shown = opts?.shownOverride ?? view.length
  const head = (key: string, label?: ReactNode, title?: string) => {
    const col = cols.find((c) => c.key === key)
    if (!col) return label ?? key
    return (
      <ColHead col={col} label={label ?? col.label} title={title} sort={state.sort?.key === key ? state.sort.dir : null}
        filter={state.filters[key]} onSort={(d) => setSort(d ? { key, dir: d } : null)} onCycle={() => setSort(cycleSort(state.sort, key))}
        onFilter={(f) => setFilter(key, f)} getOptions={() => valueCounts(filterRows(opts?.optionRows ? opts.optionRows(key, state) : rows, cols.filter((c) => !hidden?.has(c.key)), state.filters, key), col)} />
    )
  }
  const bar = (
    <div className="tbl-bar">
      <button type="button" className="btn outline tbl-clear" disabled={!active} onClick={clearAll} title={active ? 'Изчисти всички филтри' : 'Няма активен филтър'}>
        <FunnelX /> Изчисти всички филтри
      </button>
      {active && <span className="muted">Филтрирани: {shown} от {total}</span>}
    </div>
  )
  const clearBtn = (
    <span className="tbl-clear-wrap">
      <button type="button" className="btn outline tbl-clear" disabled={!active} onClick={clearAll}
        title={active ? `Изчисти всички филтри (${activeCount})` : 'Няма активен филтър'} aria-label={active ? `Изчисти всички филтри (${activeCount} активни)` : 'Изчисти всички филтри – няма активен филтър'}>
        <FunnelX /><span className="btn-text">Изчисти всички филтри</span>
        {active && <span className="tbl-clear-n" aria-hidden="true">{activeCount}</span>}
      </button>
      {active && <span className="muted tbl-shown">Филтрирани: {shown} от {total}</span>}
    </span>
  )
  const one = (key: string) => { const v = state.filters[key]?.vals; return v && v.length === 1 && v[0] !== EMPTY ? v[0] : undefined }
  return { view, total, state, active, setFilter, setSort, clearAll, head, bar, activeCount, clearBtn, one }
}

const Funnel = ({ filled }: { filled?: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
    <path d="M3 4h18l-7 8.5V19l-4 2v-8.5z" />
  </svg>
)
const FunnelX = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
    <path d="M3 4h18l-7 8.5V19l-4 2v-8.5z" /><path d="M2 2l20 20" />
  </svg>
)

type Opt = { value: string; label: string; n: number }

export function ColHead<R>({ col, label, title, sort, filter, onSort, onCycle, onFilter, getOptions }: {
  col: ColDef<R>; label: ReactNode; title?: string; sort: SortDir | null; filter: ColFilter | undefined
  onSort: (d: SortDir | null) => void; onCycle: () => void; onFilter: (f: ColFilter | undefined) => void; getOptions: () => Opt[]
}) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ top: 0, left: 0 })
  const btn = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const [opts, setOpts] = useState<Opt[]>([])
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [q, setQ] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [cond, setCond] = useState('')
  const act = isActive(filter)
  const name = typeof label === 'string' ? label : col.label

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (pop.current?.contains(e.target as Node) || btn.current?.contains(e.target as Node)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus() } }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const toggleOpen = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (open) { setOpen(false); return }
    if (btn.current) {
      const r = btn.current.getBoundingClientRect()
      setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left - 120, window.innerWidth - 330)) })
    }
    if (col.kind === 'text') {
      const o = getOptions()
      setOpts(o)
      setChosen(new Set(filter?.vals ?? o.map((x) => x.value)))
      setQ('')
    } else {
      setCond(filter?.num ?? ''); setFrom(''); setTo('')
    }
    setOpen(true)
  }

  const ql = q.trim().toLowerCase()
  const shown = opts.filter((o) => !ql || o.label.toLowerCase().includes(ql))
  const allShown = shown.length > 0 && shown.every((o) => chosen.has(o.value))
  const someShown = shown.some((o) => chosen.has(o.value))
  const flip = (v: string) => setChosen((s) => { const n = new Set(s); if (n.has(v)) n.delete(v); else n.add(v); return n })
  const flipAll = () => setChosen((s) => { const n = new Set(s); for (const o of shown) { if (allShown) n.delete(o.value); else n.add(o.value) } return n })
  const expr = cond.trim() || rangeExpr(from, to)
  const badExpr = expr !== '' && parseNumFilter(expr) == null

  // при търсене се взимат само намерените (като в Excel); всички избрани = без филтър
  const pick = (ql ? shown : opts).filter((o) => chosen.has(o.value)).map((o) => o.value)
  const apply = () => {
    if (col.kind === 'text') {
      if (pick.length === 0) return
      onFilter(pick.length === opts.length ? undefined : { vals: pick })
    } else {
      if (badExpr) return
      onFilter(expr ? { num: expr } : undefined)
    }
    setOpen(false)
  }
  const clear = () => { onFilter(undefined); setOpen(false) }
  const sortBtn = (d: SortDir, text: string) => (
    <button type="button" className={`tf-sort${sort === d ? ' on' : ''}`} onClick={() => { onSort(sort === d ? null : d); setOpen(false) }}>
      <span aria-hidden="true">{d === 'asc' ? '↑' : '↓'}</span> {text}{sort === d ? ' ✓' : ''}
    </button>
  )

  return (
    <span className="th-wrap">
      <span className="th-label" role="button" tabIndex={0} title={title ? `${title} · клик: сортиране` : 'Клик: сортиране'}
        onClick={(e) => { e.stopPropagation(); onCycle() }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onCycle() } }}>
        {label}{sort && <span className="th-arrow" aria-label={sort === 'asc' ? 'възходящо' : 'низходящо'}>{sort === 'asc' ? '↑' : '↓'}</span>}
      </span>
      <button ref={btn} type="button" className={`th-funnel${act ? ' on' : ''}`} aria-label={`Филтър и сортиране: ${name}`} aria-expanded={open} onClick={toggleOpen}
        title={act ? 'Има активен филтър' : undefined}>
        <Funnel filled={act} />
        {act && <span className="th-badge" title="Има активен филтър" aria-hidden="true">!</span>}
      </button>
      {open && createPortal(
        <div ref={pop} className="col-pop tf-pop" style={{ top: pos.top, left: pos.left }} role="dialog" aria-label={`Филтър и сортиране: ${name}`}
          onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type !== 'checkbox') { e.preventDefault(); apply() } }}>
          <div className="tf-sorts">
            {sortBtn('asc', 'Сортирай възходящо (А→Я / 0→9)')}
            {sortBtn('desc', 'Сортирай низходящо (Я→А / 9→0)')}
          </div>
          {col.kind === 'text' ? (
            <>
              <input className="input tf-search" type="search" placeholder="Търси…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus aria-label={`Търси в ${name}`} />
              <div className="col-pop-list tf-list">
                <label className="tf-all">
                  <input type="checkbox" checked={allShown} ref={(el) => { if (el) el.indeterminate = !allShown && someShown }} onChange={flipAll} />
                  <strong>{ql ? 'Избери всички намерени' : 'Избери всички'}</strong>
                </label>
                {shown.map((o) => (
                  <label key={o.value}>
                    <input type="checkbox" checked={chosen.has(o.value)} onChange={() => flip(o.value)} />
                    <span className={o.value === EMPTY ? 'tf-empty' : undefined}>{o.label}</span>
                    <span className="tf-n">{o.n}</span>
                  </label>
                ))}
                {shown.length === 0 && <span className="muted" style={{ padding: '4px 0' }}>Няма съвпадения.</span>}
              </div>
            </>
          ) : (
            <div className="tf-num">
              <div className="tf-range">
                <label>от<input className="input num" inputMode="decimal" value={from} onChange={(e) => { setFrom(e.target.value); setCond('') }} autoFocus /></label>
                <label>до<input className="input num" inputMode="decimal" value={to} onChange={(e) => { setTo(e.target.value); setCond('') }} /></label>
              </div>
              <label className="tf-cond">или условие
                <input className="input" placeholder=">0, 10-20, празно" value={cond} onChange={(e) => setCond(e.target.value)}
                  style={badExpr ? { borderColor: 'var(--danger, #c62828)' } : undefined} />
              </label>
              <span className="muted" style={{ fontSize: 12 }}>&gt;100, &lt;=50, 10-20, =12, „празно“, „непразно“</span>
            </div>
          )}
          <div className="tf-foot">
            <button type="button" className="btn outline" onClick={clear} disabled={!act}>Изчисти филтъра</button>
            <button type="button" className="btn" onClick={apply} disabled={col.kind === 'num' ? badExpr : pick.length === 0}>Приложи</button>
          </div>
        </div>,
        document.body,
      )}
    </span>
  )
}
