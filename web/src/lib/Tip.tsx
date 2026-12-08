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
