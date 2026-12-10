// Обвивка за широки таблици (Сеитбооборот → Списък БЗС, Планиране семена; после Торове, ПРЗ, Архив):
// - плъзгач и горе над таблицата, синхронизиран с долния (scrollLeft в двете посоки);
//   показва се само когато таблицата е по-широка от контейнера;
// - контейнерът е висок до края на прозореца и превърта вертикално вътре – долният плъзгач винаги се вижда;
// - заковани заглавен ред и първите две колони (чекбокс + име) – CSS в styles.css (.wt-…);
// - ширината и височината се обновяват при resize, скриване/показване на колони и смяна на данните (ResizeObserver);
// - плътност „Нормален / Сбит“ (lib/density.tsx) – клас wt-dense; на тъч екран горният плъзгач се крие (CSS).
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { wideTableMaxHeight } from './layout'
import { useDense } from './density'

export function WideTableContainer({ children, bottomGap = 24, minHeight = 360, className }: {
  children: ReactNode
  /** място под таблицата (бележки, отстъп на страницата), px */
  bottomGap?: number
  /** под тази височина контейнерът не се свива (страницата превърта), px */
  minHeight?: number
  className?: string
}) {
  const top = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const syncing = useRef<'top' | 'main' | null>(null)
  const [wide, setWide] = useState(false)
  const [innerW, setInnerW] = useState(0)
  const [maxH, setMaxH] = useState<number | null>(null)
  const [scrolled, setScrolled] = useState({ x: false, y: false })
  const dense = useDense()

  const measure = useCallback(() => {
    const el = scroll.current
    if (!el) return
    const sw = el.scrollWidth, cw = el.clientWidth
    setWide(sw > cw + 1)
    setInnerW(sw)
    // видимата ширина – за разгънатите редове (детайл), заковани вляво (.detail-sticky); без нов рендер
    el.style.setProperty('--wt-vw', `${cw}px`)
    const docTop = el.getBoundingClientRect().top + window.scrollY
    setMaxH(wideTableMaxHeight(docTop, window.innerHeight, bottomGap, minHeight))
  }, [bottomGap, minHeight])

  useLayoutEffect(() => { measure() })

  useEffect(() => {
    const el = scroll.current
    if (!el) return
    const ro = new ResizeObserver(() => measure())
    ro.observe(el)
    // таблицата (колони, данни) и страницата над контейнера (банери, лента „Избрани“)
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    const page = el.closest('main') ?? el.parentElement?.parentElement
    if (page) ro.observe(page)
    window.addEventListener('resize', measure)
    return () => { ro.disconnect(); window.removeEventListener('resize', measure) }
  }, [measure])

  // горният плъзгач се появява/скрива → изравни позицията му с долния
  useEffect(() => {
    if (wide && top.current && scroll.current) top.current.scrollLeft = scroll.current.scrollLeft
  }, [wide, innerW])

  const onTop = () => {
    if (syncing.current === 'main') { syncing.current = null; return }
    if (!top.current || !scroll.current) return
    if (scroll.current.scrollLeft !== top.current.scrollLeft) {
      syncing.current = 'top'
      scroll.current.scrollLeft = top.current.scrollLeft
    }
  }
  const onMain = () => {
    const el = scroll.current
    if (!el) return
    setScrolled((s) => (s.x === el.scrollLeft > 0 && s.y === el.scrollTop > 0 ? s : { x: el.scrollLeft > 0, y: el.scrollTop > 0 }))
    if (syncing.current === 'top') { syncing.current = null; return }
    if (top.current && top.current.scrollLeft !== el.scrollLeft) {
      syncing.current = 'main'
      top.current.scrollLeft = el.scrollLeft
    }
  }

  return (
    <div className={`card wt${dense ? ' wt-dense' : ''}${className ? ` ${className}` : ''}`}>
      <div ref={top} className="wt-top" hidden={!wide} onScroll={onTop} aria-hidden="true">
        <div style={{ width: innerW }} />
      </div>
      <div ref={scroll} className={`wt-scroll${scrolled.x ? ' wt-sx' : ''}${scrolled.y ? ' wt-sy' : ''}`}
        style={maxH != null ? { maxHeight: maxH } : undefined} onScroll={onMain}>
        {children}
      </div>
    </div>
  )
}
