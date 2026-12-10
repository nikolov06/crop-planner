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
const TOUCH_MQ = '(hover: none) and (pointer: coarse)'
const INTERACTIVE = 'button, a[href], input, select, textarea, label, summary, [role="button"], [role="checkbox"], tr.row'
const HOLD_MS = 450

export function TouchTitles() {
  const [tip, setTip] = useState<{ text: string; el: Element } | null>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const pop = useRef<HTMLDivElement>(null)
  const cur = useRef<Element | null>(null)
  cur.current = tip?.el ?? null

  useEffect(() => {
    let mq: MediaQueryList | null = null
    try { mq = window.matchMedia(TOUCH_MQ) } catch { return }
    let timer = 0, sx = 0, sy = 0, target: Element | null = null, held = false
    const titled = (t: EventTarget | null) => {
      const el = t instanceof Element ? t.closest('[title]') : null
      return el && el.getAttribute('title')?.trim() ? el : null
    }
    const show = (el: Element) => setTip({ text: el.getAttribute('title') ?? '', el })
    const cancel = () => { window.clearTimeout(timer); timer = 0 }
    const down = (e: PointerEvent) => {
      if (!mq?.matches || e.pointerType === 'mouse') return
      held = false
      target = titled(e.target)
      if (cur.current && !(e.target instanceof Node && pop.current?.contains(e.target))) {
        // докосване другаде (или пак на същия елемент) затваря
        if (target === cur.current) { setTip(null); target = null; return }
        setTip(null)
      }
      if (!target) return
      sx = e.clientX; sy = e.clientY
      const el = target
      timer = window.setTimeout(() => { held = true; show(el) }, HOLD_MS)
    }
    const move = (e: PointerEvent) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 8) { cancel(); target = null } }
    const up = (e: PointerEvent) => {
      if (!mq?.matches || e.pointerType === 'mouse') return
      const el = target
      cancel(); target = null
      if (held || !el) return
      if (!el.closest(INTERACTIVE)) show(el)
    }
    // след задържане – без клика (иначе би отворил реда / натиснал бутона) и без контекстното меню
    const click = (e: MouseEvent) => { if (held) { e.preventDefault(); e.stopPropagation(); held = false } }
    const ctx = (e: Event) => { if (mq?.matches && (held || timer)) e.preventDefault() }
    const close = () => { cancel(); setTip(null) }
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('pointermove', move, true)
    document.addEventListener('pointerup', up, true)
    document.addEventListener('pointercancel', close, true)
    document.addEventListener('click', click, true)
    document.addEventListener('contextmenu', ctx, true)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      cancel()
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('pointermove', move, true)
      document.removeEventListener('pointerup', up, true)
      document.removeEventListener('pointercancel', close, true)
      document.removeEventListener('click', click, true)
      document.removeEventListener('contextmenu', ctx, true)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [])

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
