// Чисти функции за оформлението (тестове в layout.test.ts).

/** Широка таблица: височината на контейнера – от горния му ръб до края на прозореца, минус `bottomGap`; поне `minHeight`. */
export function wideTableMaxHeight(docTop: number, viewport: number, bottomGap: number, minHeight: number): number {
  return Math.max(minHeight, Math.floor(viewport - docTop - bottomGap))
}

/** Под тази ширина менюто е свито по подразбиране. */
export const NARROW_PX = 1200

/** Странично меню: запомненото състояние ('1' / '0'); без запис – свито на тесен екран. */
export function initialCollapsed(stored: string | null, viewportWidth: number): boolean {
  if (stored === '1') return true
  if (stored === '0') return false
  return viewportWidth < NARROW_PX
}

/** Под тази ширина горната част на широките таблици е компактна, а редовете – сбити по подразбиране. */
export const COMPACT_PX = 1300

/** Плътност на таблиците: запомненото ('compact' / 'normal'); без запис – сбит на тъч екран или ширина < 1300 px. */
export function initialDense(stored: string | null, viewportWidth: number, coarsePointer: boolean): boolean {
  if (stored === 'compact') return true
  if (stored === 'normal') return false
  return coarsePointer || viewportWidth < COMPACT_PX
}
