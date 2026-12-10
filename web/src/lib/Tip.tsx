// Собствен tooltip: показва се веднага при посочване с мишката, а на таблет – при докосване (второ докосване или
// докосване другаде го затваря). Рендерира се в portal (position: fixed), за да не се реже от таблицата.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function Tip({ text, children, className }: { text: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    if (!open) { setPos(null); return }
    const r = ref.current?.getBoundingClientRect(), t = tip.current?.getBoundingClientRect()
    if (!r) return
    const w = t?.width ?? 240, h = t?.height ?? 32
    const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8))
    const top = r.top - h - 6 >= 8 ? r.top - h - 6 : r.bottom + 6
    setPos({ top, left })
  }, [open])

  // на таблет: докосване извън маркера или скрол затваря
  useEffect(() => {
    if (!open) return
    const out = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const close = () => setOpen(false)
    document.addEventListener('pointerdown', out, true)
    window.addEventListener('scroll', close, true)
    return () => { document.removeEventListener('pointerdown', out, true); window.removeEventListener('scroll', close, true) }
  }, [open])

  return (
    <span ref={ref} className={className} tabIndex={0} aria-label={text}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOpen(true) }}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') setOpen(false) }}
      onPointerUp={(e) => { if (e.pointerType !== 'mouse') { e.stopPropagation(); setOpen((o) => !o) } }}
      onClick={(e) => e.stopPropagation()}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
      {children}
      {open && createPortal(
        <div ref={tip} role="tooltip" className="tip-pop" style={pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }}>{text}</div>,
        document.body,
      )}
    </span>
  )
}

// Подсказките от атрибута title на тъч устройства (там браузърът не ги показва):
// - докосване на неинтерактивен елемент с title → показва подсказката; второ докосване или докосване другаде я затваря;
// - задържане (~0,45 с) върху кой да е елемент с title (и бутон, и ред от таблица) → показва я, без да изпълни клика.
// С мишка не прави нищо – там е обикновеният title. Монтира се веднъж (App.tsx).
// Бързодействие (INP): един делегиран слушател на #root, touch слушателите са passive; при touchstart само се
// запомнят целта и координатите и тръгва таймерът – търсенето на [title], четенето на размерите и рендерът са
// едва при задържане (или при кратко докосване без движение); слушателите за затваряне – само докато подсказката е отворена.
const TOUCH_MQ = '(hover: none) and (pointer: coarse)'
const INTERACTIVE = 'button, a[href], input, select, textarea, label, summary, [role="button"], [role="checkbox"], tr.row'
const HOLD_MS = 450
const MOVE_PX = 8

function titledFrom(t: EventTarget | null): Element | null {
  const el = t instanceof Element ? t.closest('[title]') : null
  return el && el.getAttribute('title')?.trim() ? el : null
}

export function TouchTitles() {
  const [tip, setTip] = useState<{ text: string; el: Element } | null>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const pop = useRef<HTMLDivElement>(null)
  const open = useRef<Element | null>(null)
  open.current = tip?.el ?? null

  useEffect(() => {
    let coarse = false
    try { coarse = window.matchMedia(TOUCH_MQ).matches } catch { /* стар браузър */ }
    if (!coarse) return
    const root = document.getElementById('root') ?? document.body
    let timer = 0, sx = 0, sy = 0, target: EventTarget | null = null, held = false, moved = false
    const cancel = () => { if (timer) { window.clearTimeout(timer); timer = 0 } }
    const start = (e: TouchEvent) => {
      held = false; moved = false
      if (e.touches.length !== 1) { cancel(); target = null; return }
      const t = e.touches[0]
      sx = t.clientX; sy = t.clientY; target = e.target
      cancel()
      timer = window.setTimeout(() => {
        timer = 0
        const el = titledFrom(target)
        if (!el) return
        held = true
        setTip({ text: el.getAttribute('title') ?? '', el })
      }, HOLD_MS)
    }
    const move = (e: TouchEvent) => {
      if (moved || !timer) return
      const t = e.touches[0]
      if (t && Math.abs(t.clientX - sx) + Math.abs(t.clientY - sy) > MOVE_PX) { moved = true; cancel() }
    }
    const end = () => {
      const wasTimer = timer !== 0
      cancel()
      if (held || moved || !wasTimer) return
      // кратко докосване: затваря отворената подсказка; на неинтерактивен елемент с title – показва неговата
      const el = titledFrom(target)
      const cur = open.current
      if (cur && (!el || el === cur)) { setTip(null); return }
      if (el && !el.closest(INTERACTIVE)) setTip({ text: el.getAttribute('title') ?? '', el })
      else if (cur) setTip(null)
    }
    // след задържане – без клика (иначе би отворил реда / натиснал бутона) и без контекстното меню
    const click = (e: MouseEvent) => { if (held) { e.preventDefault(); e.stopPropagation(); held = false } }
    const ctx = (e: Event) => { if (held || timer) e.preventDefault() }
    const opts = { passive: true, capture: true } as const
    root.addEventListener('touchstart', start, opts)
    root.addEventListener('touchmove', move, opts)
    root.addEventListener('touchend', end, opts)
    root.addEventListener('touchcancel', cancel, opts)
    root.addEventListener('click', click, true)
    root.addEventListener('contextmenu', ctx, true)
    return () => {
      cancel()
      root.removeEventListener('touchstart', start, opts)
      root.removeEventListener('touchmove', move, opts)
      root.removeEventListener('touchend', end, opts)
      root.removeEventListener('touchcancel', cancel, opts)
      root.removeEventListener('click', click, true)
      root.removeEventListener('contextmenu', ctx, true)
    }
  }, [])

  // само докато подсказката е отворена: превъртане / смяна на размера я затваря
  useEffect(() => {
    if (!tip) return
    const close = () => setTip(null)
    window.addEventListener('scroll', close, { capture: true, passive: true })
    window.addEventListener('resize', close, { passive: true })
    return () => { window.removeEventListener('scroll', close, { capture: true }); window.removeEventListener('resize', close) }
  }, [tip])

  // размерите се четат само за един елемент – при показване
  useLayoutEffect(() => {
    if (!tip) { setPos(null); return }
    const r = tip.el.getBoundingClientRect(), t = pop.current?.getBoundingClientRect()
    const w = t?.width ?? 240, h = t?.height ?? 32
    const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8))
    const top = r.top - h - 6 >= 8 ? r.top - h - 6 : r.bottom + 6
    setPos({ top, left })
  }, [tip])

  if (!tip) return null
  return createPortal(
    <div ref={pop} role="tooltip" className="tip-pop" style={pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }}>{tip.text}</div>,
    document.body,
  )
}
