// Плътност на широките таблици: „Нормален“ / „Сбит“ (по-малък вертикален padding).
// Една настройка за всички екрани, помни се в този браузър (cp.density); без запис – сбит на таблет
// (тъч екран или ширина < 1300 px), иначе нормален. Логиката по подразбиране е в layout.ts (тестове в layout.test.ts).
import { useSyncExternalStore } from 'react'
import { Rows3, Rows4 } from 'lucide-react'
import { initialDense } from './layout'

const KEY = 'cp.density'
const subs = new Set<() => void>()
let dense: boolean | null = null

function read(): boolean {
  if (dense != null) return dense
  let stored: string | null = null
  try { stored = window.localStorage.getItem(KEY) } catch { /* без localStorage */ }
  let coarse = false
  try { coarse = window.matchMedia('(hover: none) and (pointer: coarse)').matches } catch { /* стар браузър */ }
  dense = initialDense(stored, window.innerWidth, coarse)
  return dense
}

export function setDense(v: boolean) {
  dense = v
  try { window.localStorage.setItem(KEY, v ? 'compact' : 'normal') } catch { /* само за сесията */ }
  subs.forEach((f) => f())
}

export function useDense(): boolean {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, read, () => false)
}

/** Превключвател „Нормален / Сбит“ (сегментиран, два бутона). */
export function DensityToggle() {
  const d = useDense()
  return (
    <span className="density" role="group" aria-label="Плътност на редовете">
      <button type="button" className={!d ? 'on' : undefined} aria-pressed={!d} onClick={() => setDense(false)} title="Нормален" aria-label="Нормален">
        <Rows3 size={16} aria-hidden="true" /><span className="btn-text">Нормален</span>
      </button>
      <button type="button" className={d ? 'on' : undefined} aria-pressed={d} onClick={() => setDense(true)} title="Сбит" aria-label="Сбит">
        <Rows4 size={16} aria-hidden="true" /><span className="btn-text">Сбит</span>
      </button>
    </span>
  )
}
