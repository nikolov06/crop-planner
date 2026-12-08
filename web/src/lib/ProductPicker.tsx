// Избор на продукт (ПРЗ, тор или сорт) с търсене. Списъкът е в portal над модала (position: fixed),
// за да не се реже от контейнери с overflow; мин. 400 px ширина, до 320 px височина.
// Търсенето е „съдържа“ без значение главни/малки и латински/кирилски двойници (normLookalike), с изчакване 250 ms;
// показват се до 50 резултата и „показани 50 от N – уточни търсенето“. Празно поле → първите 50 по азбучен ред.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { matchByName, searchProducts, type SearchItem } from './normLookalike'

const LIMIT = 50
const DEBOUNCE_MS = 250
const MIN_W = 400
const MAX_H = 320

export function ProductPicker<T extends SearchItem>({ value, prods, onChange, taken, withSub = false, label = 'Продукт' }: {
  value: string
  prods: T[]
  onChange: (id: string) => void
  /** вече избраните в другите редове – показват се бледо */
  taken?: Set<string>
  /** търси и по `sub` (за ПРЗ – активното вещество) */
  withSub?: boolean
  label?: string
}) {
  const nameOf = (id: string) => prods.find((p) => p.id === id)?.name ?? ''
  const [text, setText] = useState(() => nameOf(value))
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const [pos, setPos] = useState<{ top: number; left: number; width: number; maxH: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setText(nameOf(value)) }, [value, prods])

  // изчакване 250 ms след писането; празно – веднага
  useEffect(() => {
    if (!text.trim() || text === nameOf(value)) { setQ(''); return }
    const t = setTimeout(() => setQ(text), DEBOUNCE_MS)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, value])

  const res = useMemo(() => (open ? searchProducts(prods, q, LIMIT, withSub) : { items: [] as T[], total: 0 }), [open, prods, q, withSub])
  useEffect(() => { setHi(0) }, [q])

  // позиция под полето (или над него, ако долу няма място); следи скрол и преоразмеряване
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const r = input.current?.getBoundingClientRect()
      if (!r) return
      const vw = window.innerWidth, vh = window.innerHeight
      const width = Math.min(Math.max(r.width, MIN_W), vw - 16)
      const left = Math.max(8, Math.min(r.left, vw - width - 8))
      const below = vh - r.bottom - 8, above = r.top - 8
      const down = below >= Math.min(MAX_H, 200) || below >= above
      const maxH = Math.max(120, Math.min(MAX_H, down ? below : above))
      setPos({ top: down ? r.bottom + 2 : r.top - 2 - maxH, left, width, maxH })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place) }
  }, [open])

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [hi])

  const pick = (p: T) => { onChange(p.id); setText(p.name); setOpen(false) }
  const close = () => {
    setOpen(false)
    // написано точно име (след изравняване), но не избрано от списъка → избира се
    if (!value && text.trim()) {
      const m = matchByName(prods, text)
      if (m.kind === 'exact') pick(m.item)
    }
  }

  return (
    <>
      <input ref={input} className="input fi" placeholder="Търси… (клик – целият списък)" value={text} aria-label={label}
        role="combobox" aria-expanded={open} aria-autocomplete="list"
        onChange={(e) => { setText(e.target.value); setOpen(true); if (value) onChange('') }}
        onFocus={(e) => { e.currentTarget.select(); setOpen(true) }}
        onClick={() => setOpen(true)}
        onBlur={() => setTimeout(close, 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(h + 1, res.items.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
          else if (e.key === 'Enter' && open && res.items[hi]) { e.preventDefault(); pick(res.items[hi]) }
          else if (e.key === 'Escape') setOpen(false)
        }} />
      {open && pos && createPortal(
        <div ref={listRef} className="pp-list" role="listbox" aria-label={label}
          style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxH }}
          onMouseDown={(e) => e.preventDefault()}>
          {res.items.map((p, i) => (
            <button key={p.id} type="button" role="option" aria-selected={p.id === value} data-i={i}
              className={`pp-item${i === hi ? ' hi' : ''}${taken?.has(p.id) && p.id !== value ? ' taken' : ''}`}
              title={taken?.has(p.id) && p.id !== value ? 'Вече е в офертата' : undefined}
              onMouseEnter={() => setHi(i)} onClick={() => pick(p)}>
              <span>{p.name}</span>
              {p.sub && <span className="muted pp-sub">{p.sub}</span>}
            </button>
          ))}
          {res.total === 0 && <div className="pp-note">Няма съвпадения за „{text.trim()}“.</div>}
          {res.total > res.items.length && (
            <div className="pp-note">Показани {res.items.length} от {res.total} – уточни търсенето.</div>
          )}
        </div>,
        document.body,
      )}
    </>
  )
}

