// Изравняване на латинските букви, които изглеждат като кирилски (A/А, E/Е, O/О, P/Р, C/С, K/К, M/М, H/Н, T/Т, X/Х, B/В),
// за търсене и разпознаване по име. Не е транслитерация: латинското P става кирилско Р (не П).
// Ползва се от избора на продукт в Оферти и от „Постави редове от Excel“.

const LAT = 'AEOPCKMHTXB'
const CYR = 'АЕОРСКМНТХВ'
const MAP = new Map([...LAT].map((ch, i) => [ch, CYR[i]]))

/** Главни букви, латинските двойници → кирилица, един интервал, без интервали в краищата. */
export function normLookalike(s: string | null | undefined): string {
  const up = (s ?? '').toUpperCase().replace(/\s+/g, ' ').trim()
  let out = ''
  for (const ch of up) out += MAP.get(ch) ?? ch
  return out
}

/** Има ли в текста и латински, и кирилски букви. */
export const hasMixedScript = (s: string | null | undefined) => /[A-Za-z]/.test(s ?? '') && /[А-Яа-яЁё]/.test(s ?? '')

export type SearchItem = { id: string; name: string; sub: string }
export type SearchResult<T> = { items: T[]; total: number }

const byName = new Intl.Collator('bg', { sensitivity: 'base', numeric: true })

/**
 * Търсене „съдържа“ без значение главни/малки и латински/кирилски двойници – по име, а при withSub и по `sub`
 * (за ПРЗ – активното вещество). Първо имената, които започват с текста, после останалите; всяка група по азбучен ред.
 * Празен текст → първите `limit` по азбучен ред. total = всички съвпадения (за „показани 50 от N“).
 */
export function searchProducts<T extends SearchItem>(prods: T[], q: string, limit = 50, withSub = false): SearchResult<T> {
  const n = normLookalike(q)
  const sorted = (xs: T[]) => xs.sort((a, b) => byName.compare(a.name, b.name))
  if (!n) return { items: sorted([...prods]).slice(0, limit), total: prods.length }
  const starts: T[] = [], contains: T[] = []
  for (const p of prods) {
    const name = normLookalike(p.name)
    if (name.startsWith(n)) starts.push(p)
    else if (name.includes(n) || (withSub && normLookalike(p.sub).includes(n))) contains.push(p)
  }
  return { items: [...sorted(starts), ...sorted(contains)].slice(0, limit), total: starts.length + contains.length }
}

export type NameMatch<T> = { kind: 'exact' | 'prefix'; item: T } | { kind: 'ambiguous'; candidates: T[] } | { kind: 'none' }

/**
 * Разпознаване по име (за „Постави редове от Excel“): точно съвпадение след изравняването;
 * иначе единственото име, което започва с текста; няколко такива → „ambiguous“ (не се гадае).
 */
export function matchByName<T extends SearchItem>(prods: T[], name: string): NameMatch<T> {
  const n = normLookalike(name)
  if (!n) return { kind: 'none' }
  const exact = prods.filter((p) => normLookalike(p.name) === n)
  if (exact.length === 1) return { kind: 'exact', item: exact[0] }
  if (exact.length > 1) return { kind: 'ambiguous', candidates: exact }
  const pre = prods.filter((p) => normLookalike(p.name).startsWith(n))
  if (pre.length === 1) return { kind: 'prefix', item: pre[0] }
  if (pre.length > 1) return { kind: 'ambiguous', candidates: pre }
  return { kind: 'none' }
}
