import { supabase } from './supabase'

// Планирани редове, запазени при смяна на културата (needs_review = true).
// Маркират се в екраните за планиране; „Потвърди“ сваля флага.

export type ReviewTable = 'fert_plan_line' | 'planting_prz'
const ID_COL: Record<ReviewTable, string> = { fert_plan_line: 'line_id', planting_prz: 'planting_prz_id' }

/** Сваля флага за преглед. Връща текст на грешката или null. */
export async function confirmReview(table: ReviewTable, ids: string[]): Promise<string | null> {
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200)
    const r = await supabase.from(table).update({ needs_review: false, review_reason: null }).in(ID_COL[table], part).select(ID_COL[table])
    if (r.error) return r.error.message
    if ((r.data?.length ?? 0) < part.length) return 'Част от редовете не са потвърдени – вероятно нямаш права или периодът е заключен.'
  }
  return null
}

export const REVIEW_ICON = '⚑'

/** Бутон „✓“ до реда за преглед. Не избира реда в таблицата. */
export function ReviewOk({ onConfirm, disabled, what }: { onConfirm: () => void; disabled?: boolean; what: string }) {
  return (
    <button className="review-ok" disabled={disabled} title="Потвърди – редът е прегледан и остава в плана"
      aria-label={`Потвърди ${what}`} onClick={(e) => { e.stopPropagation(); onConfirm() }}>✓</button>
  )
}

export function ReviewBanner({ count, bzs, only, onToggle, onConfirmShown, shown, busy }: {
  count: number; bzs: number; only: boolean; onToggle: () => void; onConfirmShown: () => void; shown: number; busy: boolean
}) {
  if (count === 0) return null
  return (
    <div className="banner" role="status" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', background: '#e6eef8', borderColor: '#b9cbe3', color: '#1f3f66' }}>
      <span style={{ flex: 1 }}>
        {REVIEW_ICON} {count} планирани реда при {bzs} БЗС са запазени при смяна на културата и чакат преглед. Задръж курсора върху реда за причината; „✓“ потвърждава реда.
      </span>
      <button className="btn outline" onClick={onToggle} disabled={busy}>{only ? 'Покажи всички БЗС' : 'Покажи само за преглед'}</button>
      {only && shown > 0 && <button className="btn" onClick={onConfirmShown} disabled={busy}>Потвърди всички показани ({shown})</button>}
    </div>
  )
}
