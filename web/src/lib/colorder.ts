// Ред на колоните в таблиците (запомнен в браузъра). Без React – за да се тества с node --test.

/** Подрежда колоните по запомнения ред; нови (още незапомнени) колони отиват накрая в реда по подразбиране. */
export function orderCols<T extends { key: string }>(items: T[], order: string[]): T[] {
  if (order.length === 0) return items
  const rank = (k: string, i: number) => { const r = order.indexOf(k); return r >= 0 ? r : 10_000 + i }
  return items.map((x, i) => ({ x, r: rank(x.key, i) })).sort((a, b) => a.r - b.r).map((y) => y.x)
}
/** Премества ключ преди/след друг (влачене) или с една позиция (стрелки). */
export function moveKey(keys: string[], key: string, to: number): string[] {
  const from = keys.indexOf(key)
  if (from < 0 || to < 0 || to >= keys.length || from === to) return keys
  const n = [...keys]; n.splice(from, 1); n.splice(to, 0, key); return n
}
