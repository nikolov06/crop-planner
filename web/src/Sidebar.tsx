// Странична навигация: разгъната (икона + етикет) или свита (само икони, ~56 px).
// Свита: tooltip с името при посочване; подменютата – изскачащо меню до иконата (flyout), лентата не се разпъва.
// Състоянието се помни за потребителя в localStorage; без запис – свита на екран < 1200 px, иначе разгъната.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { initialCollapsed } from './lib/layout'
import { ChevronRight, ChevronsLeft, ChevronsRight, LogOut, type LucideIcon } from 'lucide-react'

export type NavItem = { key: string; label: string }
export type NavEntry = { sepBefore?: boolean; icon: LucideIcon } & ({ key: string; label: string } | { group: string; label: string; children: NavItem[] })

const COLLAPSE_KEY = (uid: string) => `cp.navCollapsed.${uid}`
function readStored(uid: string): string | null {
  try { return window.localStorage.getItem(COLLAPSE_KEY(uid)) } catch { return null }
}
function writeStored(uid: string, collapsed: boolean) {
  try { window.localStorage.setItem(COLLAPSE_KEY(uid), collapsed ? '1' : '0') } catch { /* без localStorage – само за сесията */ }
}

type Anchor = { top: number; left: number; bottom: number; right: number; height: number }
const anchorOf = (el: Element): Anchor => { const r = el.getBoundingClientRect(); return { top: r.top, left: r.left, bottom: r.bottom, right: r.right, height: r.height } }

export function Sidebar({ nav, page, go, userId, email, onSignOut }: {
  nav: NavEntry[]
  page: string
  go: (key: string) => void
  userId: string
  email: string | undefined
  onSignOut: () => void
}) {
  const [collapsed, setCollapsed] = useState(() => initialCollapsed(readStored(userId), window.innerWidth))
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  const [tip, setTip] = useState<{ text: string; a: Anchor } | null>(null)
  const [fly, setFly] = useState<{ group: string; a: Anchor } | null>(null)

  useEffect(() => { setCollapsed(initialCollapsed(readStored(userId), window.innerWidth)) }, [userId])
  useEffect(() => { setFly(null); setTip(null) }, [collapsed, page])

  const toggle = () => setCollapsed((c) => { writeStored(userId, !c); return !c })

  // tooltip само в свит режим (в разгънат етикетът се вижда)
  const tipProps = (text: string) => collapsed ? {
    onPointerEnter: (e: React.PointerEvent) => { if (e.pointerType === 'mouse') setTip({ text, a: anchorOf(e.currentTarget) }) },
    onPointerLeave: () => setTip(null),
    onFocus: (e: React.FocusEvent) => setTip({ text, a: anchorOf(e.currentTarget) }),
    onBlur: () => setTip(null),
  } : {}

  const toggleLabel = collapsed ? 'Разгъни менюто' : 'Свий менюто'
  const flyEntry = fly ? nav.find((n) => 'children' in n && n.group === fly.group) : undefined

  return (
    <nav className={`sidebar${collapsed ? ' collapsed' : ''}`} aria-label="Основна навигация">
      <div className="nav-head">
        {!collapsed && <div className="brand">Crop Planner</div>}
        <button className="nav-toggle" onClick={toggle} aria-label={toggleLabel} aria-expanded={!collapsed} title={collapsed ? undefined : toggleLabel} {...tipProps(toggleLabel)}>
          {collapsed ? <ChevronsRight size={20} aria-hidden="true" /> : <ChevronsLeft size={20} aria-hidden="true" />}
        </button>
      </div>
      {nav.map((n) => {
        const Icon = n.icon
        if ('children' in n) {
          const active = n.children.some((c) => c.key === page)
          if (collapsed) {
            const isOpen = fly?.group === n.group
            return (
              <Wrap key={n.group} sep={n.sepBefore}>
                <button className="nav-item nav-group" aria-label={n.label} aria-haspopup="menu" aria-expanded={isOpen}
                  data-active={active ? 'true' : undefined} data-flyout={isOpen ? 'true' : undefined}
                  onClick={(e) => { setTip(null); setFly(isOpen ? null : { group: n.group, a: anchorOf(e.currentTarget) }) }}
                  {...(isOpen ? {} : tipProps(n.label))}>
                  <Icon className="nav-ic" size={20} aria-hidden="true" />
                </button>
              </Wrap>
            )
          }
          const open = openGroups[n.group] ?? active
          return (
            <Wrap key={n.group} sep={n.sepBefore}>
              <button className="nav-item nav-group" aria-expanded={open} data-active={active ? 'true' : undefined}
                onClick={() => setOpenGroups((g) => ({ ...g, [n.group]: !open }))}>
                <Icon className="nav-ic" size={18} aria-hidden="true" />
                <span className="nav-label">{n.label}</span>
                <ChevronRight className="nav-caret" size={16} aria-hidden="true" />
              </button>
              {/* винаги в DOM: височината се анимира (grid 0fr → 1fr); затвореното е скрито и извън Tab реда */}
              <div className="nav-collapse" data-open={open ? 'true' : undefined} aria-hidden={!open}>
                <div className="nav-children" role="group" aria-label={n.label}>
                  {n.children.map((c) => (
                    <button key={c.key} className="nav-item nav-sub" aria-current={page === c.key ? 'page' : undefined} tabIndex={open ? undefined : -1} onClick={() => go(c.key)}>{c.label}</button>
                  ))}
                </div>
              </div>
            </Wrap>
          )
        }
        return (
          <Wrap key={n.key} sep={n.sepBefore}>
            <button className="nav-item" aria-current={page === n.key ? 'page' : undefined} aria-label={collapsed ? n.label : undefined}
              onClick={() => go(n.key)} {...tipProps(n.label)}>
              <Icon className="nav-ic" size={collapsed ? 20 : 18} aria-hidden="true" />
              {!collapsed && <span className="nav-label">{n.label}</span>}
            </button>
          </Wrap>
        )
      })}
      <div className="nav-spacer" />
      {!collapsed && <div className="nav-user">{email}</div>}
      <button className="nav-item" onClick={onSignOut} aria-label={collapsed ? `Изход (${email ?? ''})` : undefined} {...tipProps(`Изход · ${email ?? ''}`)}>
        <LogOut className="nav-ic" size={collapsed ? 20 : 18} aria-hidden="true" />
        {!collapsed && <span className="nav-label">Изход</span>}
      </button>

      {tip && createPortal(<NavTip text={tip.text} a={tip.a} />, document.body)}
      {fly && flyEntry && 'children' in flyEntry && createPortal(
        <Flyout a={fly.a} title={flyEntry.label} items={flyEntry.children} page={page}
          onPick={(k) => { setFly(null); go(k) }} onClose={() => setFly(null)} />,
        document.body,
      )}
    </nav>
  )
}

function Wrap({ sep, children }: { sep?: boolean; children: ReactNode }) {
  return <div style={{ display: 'contents' }}>{sep && <div className="nav-sep" />}{children}</div>
}

/** Tooltip вдясно от иконата (или под нея, ако няма място – на тесен екран лентата е отгоре). */
function NavTip({ text, a }: { text: string; a: Anchor }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  useLayoutEffect(() => {
    const w = ref.current?.offsetWidth ?? 160, h = ref.current?.offsetHeight ?? 28
    const right = a.right + 10 + w <= window.innerWidth - 8
    setPos(right ? { top: a.top + a.height / 2 - h / 2, left: a.right + 10 } : { top: a.bottom + 6, left: Math.max(8, Math.min(a.left, window.innerWidth - w - 8)) })
  }, [a, text])
  return <div ref={ref} role="tooltip" className="tip-pop nav-tip" style={pos ?? { top: -9999, left: -9999 }}>{text}</div>
}

/** Изскачащо подменю до иконата; Escape, клик извън него или превъртане го затварят. */
function Flyout({ a, title, items, page, onPick, onClose }: {
  a: Anchor; title: string; items: NavItem[]; page: string; onPick: (k: string) => void; onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const w = el?.offsetWidth ?? 220, h = el?.offsetHeight ?? 160
    const right = a.right + 8 + w <= window.innerWidth - 8
    const left = right ? a.right + 8 : Math.max(8, Math.min(a.left, window.innerWidth - w - 8))
    const top0 = right ? a.top : a.bottom + 6
    setPos({ left, top: Math.max(8, Math.min(top0, window.innerHeight - h - 8)) })
    // клавиатура: фокус на текущия екран или на първия
    const cur = el?.querySelector<HTMLButtonElement>('[aria-current="page"]') ?? el?.querySelector<HTMLButtonElement>('button')
    cur?.focus()
  }, [a])
  useEffect(() => {
    const out = (e: PointerEvent) => {
      const t = e.target as Element | null
      if (ref.current?.contains(t)) return
      if (t?.closest?.('.sidebar .nav-group[data-flyout="true"]')) return // бутонът сам затваря
      onClose()
    }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const resize = () => onClose()
    document.addEventListener('pointerdown', out, true)
    document.addEventListener('keydown', key)
    window.addEventListener('resize', resize)
    return () => { document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', key); window.removeEventListener('resize', resize) }
  }, [onClose])
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const btns = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
    const i = btns.indexOf(document.activeElement as HTMLButtonElement)
    btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]?.focus()
  }
  return (
    <div ref={ref} className="nav-flyout" role="menu" aria-label={title} style={pos ?? { top: -9999, left: -9999 }} onKeyDown={onKey}>
      <div className="nav-flyout-title">{title}</div>
      {items.map((c) => (
        <button key={c.key} role="menuitem" className="nav-item nav-sub" aria-current={page === c.key ? 'page' : undefined} onClick={() => onPick(c.key)}>{c.label}</button>
      ))}
    </div>
  )
}
