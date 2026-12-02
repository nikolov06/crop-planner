// Групиране в „Планиране семена“ и подсумите. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildGroups, isGroupMode, qtyText, totals, type ItemQty } from './seedgroup.ts'

type P = { id: string; base: string; breeder: string; q: ItemQty }
const Q = (area: number, unit: 'packs' | 't' | null, need: number | null, ov: number | null, value: number | null): ItemQty =>
  ({ area, unit, need, withOverage: ov, value, noPrice: unit != null && ov != null && value == null })
const items: P[] = [
  { id: 'a', base: 'ПРОВАДИЯ', breeder: 'Limagrain', q: Q(100, 'packs', 1.4, 1.5, 300) },
  { id: 'b', base: 'ПРОВАДИЯ', breeder: 'Corteva / Pioneer', q: Q(50, 'packs', 0.7, 0.8, null) },  // без цена
  { id: 'c', base: 'ЯНКОВО', breeder: 'Limagrain', q: Q(200, 't', 4.12, 4.24, 2120) },
  { id: 'd', base: 'ЯНКОВО', breeder: '— без сорт', q: Q(30, null, null, null, null) },
  { id: 'e', base: 'ЯНКОВО', breeder: 'Limagrain', q: Q(10, 'packs', null, null, null) },           // липсват данни
]

test('подсуми: торби и т поотделно, без цена и липсващи данни се броят', () => {
  const t = totals(items.map((x) => x.q))
  assert.deepEqual([t.n, t.area, t.need, t.withOverage, t.value, t.noPrice, t.missing],
    [5, 390, { packs: 2.1, t: 4.12 }, { packs: 2.3, t: 4.24 }, 2420, 1, 1])
})

test('База → Селекционер: две нива, „— без …“ накрая, подсумите по нива', () => {
  const g = buildGroups(items, [(x) => x.base, (x) => x.breeder], (x) => x.q)
  assert.deepEqual(g.map((x) => [x.label, x.tot.n, x.tot.area]), [['ПРОВАДИЯ', 2, 150], ['ЯНКОВО', 3, 240]])
  assert.deepEqual(g[1].children.map((x) => [x.label, x.tot.n]), [['Limagrain', 2], ['— без сорт', 1]])
  assert.deepEqual(g[1].children[0].items.map((x) => x.id), ['c', 'e'])
  assert.notEqual(g[0].key, g[1].children[0].key)
})

test('Селекционер → База и „Без“', () => {
  const g = buildGroups(items, [(x) => x.breeder, (x) => x.base], (x) => x.q)
  assert.deepEqual(g.map((x) => x.label), ['Corteva / Pioneer', 'Limagrain', '— без сорт'])
  assert.deepEqual(g[1].children.map((x) => [x.label, x.tot.withOverage]), [['ПРОВАДИЯ', { packs: 1.5, t: 0 }], ['ЯНКОВО', { packs: 0, t: 4.24 }]])
  assert.deepEqual(buildGroups(items, [], (x) => x.q), [])
})

test('запомненото групиране се проверява; текст за смесени мерни единици', () => {
  assert.equal(isGroupMode('base_breeder'), true)
  assert.equal(isGroupMode('нещо'), false)
  const f = (v: number, d: 1 | 2) => v.toFixed(d).replace('.', ',')
  assert.equal(qtyText({ packs: 2.3, t: 4.24 }, f), '4,24 т · 2,3 торби')
  assert.equal(qtyText({ packs: 0, t: 0 }, f), '')
})
