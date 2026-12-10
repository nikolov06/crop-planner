// Торове → Рекапитулация „По култури и етапи“. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { GROUPINGS, buildPivot, cellValue, colKey, eurPerDa, fertCost, fmtEur, fmtPerDa, fmtQty, parseGrouping, type FertLine, type PivotRow, type Stage } from './fertpivot.ts'

const STAGES: Stage[] = [
  { id: 1, name: 'Предсеитбено', order: 1 }, { id: 2, name: 'Основно', order: 2 }, { id: 3, name: 'Вегетационно 1', order: 3 },
  { id: 6, name: 'Листно', order: 6 },
]
const L = (o: Partial<FertLine>): FertLine => ({
  plantingId: 'p1', crop: 'ПШЕНИЦА', company: 'Ф1', base: 'Б1', stageId: 2, productId: 'amf', product: 'АМФОС', liquid: false,
  qtyT: 2, qtyKg: 2000, qtyNative: 2000, treated: 100, cost: 1000, ...o,
})

test('pivot: етапите по реда от номенклатурата, само планираните продукти; площта – всяко БЗС веднъж', () => {
  const lines = [
    L({}),
    L({ stageId: 3, productId: 'an', product: 'АМОНИЕВА СЕЛИТРА', qtyT: 1.5, qtyKg: 1500, qtyNative: 1500, cost: 600 }),
    L({ plantingId: 'p2', treated: 50, qtyT: 1, qtyKg: 1000, qtyNative: 1000, cost: 500 }),
    L({ plantingId: 'p3', crop: 'СЛЪНЧОГЛЕД', stageId: 6, productId: 'fol', product: 'ЛИСТЕН', liquid: true, qtyT: 0.03, qtyKg: 30, qtyNative: 25, treated: 80, cost: null }),
  ]
  const area: Record<string, number> = { p1: 120, p2: 55 }
  const pv = buildPivot(lines, STAGES, (id) => area[id])
  assert.deepEqual(pv.groups.map((g) => g.stage.name), ['Основно', 'Вегетационно 1', 'Листно'])
  assert.deepEqual(pv.cols.map((c) => c.product), ['АМФОС', 'АМОНИЕВА СЕЛИТРА', 'ЛИСТЕН'])
  assert.deepEqual(pv.rows.map((r) => r.key), ['ПШЕНИЦА', 'СЛЪНЧОГЛЕД'])
  const w = pv.rows[0]
  assert.equal(w.area, 175)             // p1 (120) + p2 (55), p1 веднъж въпреки двата реда
  assert.equal(w.plantings, 2)
  assert.equal(w.cells.get(colKey(2, 'amf'))!.qty, 3)
  assert.equal(w.t, 4.5)
  assert.equal(w.hasL, false)
  assert.equal(w.cost, 2100)
  const s = pv.rows[1]
  assert.equal(s.area, 80)              // без засята площ – третираната
  assert.equal(s.l, 25)                 // течният – в л, не се смесва с т
  assert.equal(s.t, 0)
  assert.equal(s.missing, 1)            // без цена – не е 0
  assert.equal(pv.total.area, 255)
  assert.equal(pv.total.t, 4.5)
  assert.equal(pv.total.l, 25)
  assert.equal(pv.total.cost, 2100)
  assert.equal(pv.total.missing, 1)
})

test('клетка според режима: количество, EUR, кг или л на дка', () => {
  const pv = buildPivot([
    L({ qtyT: 2.345, qtyKg: 2345, qtyNative: 2345, treated: 100 }),
    L({ plantingId: 'p3', crop: 'СЛЪНЧОГЛЕД', stageId: 6, productId: 'fol', liquid: true, qtyT: 0.0312, qtyKg: 31.2, qtyNative: 25.6, treated: 80, cost: null }),
  ], STAGES, () => null)
  const w = pv.rows[0].cells.get(colKey(2, 'amf'))
  assert.equal(cellValue(w, false, 'qty'), 2.3)
  assert.equal(cellValue(w, false, 'eur'), 1000)
  assert.equal(cellValue(w, false, 'perda'), 23.5)    // 2345 кг / 100 дка
  const f = pv.rows[1].cells.get(colKey(6, 'fol'))
  assert.equal(cellValue(f, true, 'qty'), 26)          // л без знаци
  assert.equal(cellValue(f, true, 'eur'), null)        // без цена – празно, не 0
  assert.equal(cellValue(f, true, 'perda'), 0.32)      // 25,6 л / 80 дка
  assert.equal(cellValue(undefined, false, 'qty'), null)
})

test('EUR/дка: само с площ и поне една цена', () => {
  const pv = buildPivot([L({ cost: 1000 }), L({ plantingId: 'p3', crop: 'СЛЪНЧОГЛЕД', cost: null })], STAGES, () => 200)
  assert.equal(eurPerDa(pv.rows[0]), 5)
  assert.equal(eurPerDa(pv.rows[1]), null)
})

test('стойност само по избраната оферта (като v_fert_cost)', () => {
  const solid = { qtyT: 2, qtyKg: 2000, qtyNative: 2000, liquid: false }
  const liquid = { qtyT: 0.13, qtyKg: 130, qtyNative: 100, liquid: true }
  assert.equal(fertCost(solid, { price: 500, unit: 't' }), 1000)
  assert.equal(fertCost(solid, { price: 0.5, unit: 'kg' }), 1000)
  assert.equal(fertCost(solid, { price: 2, unit: 'l' }), null)   // л за твърд тор – несъвместимо
  assert.equal(fertCost(liquid, { price: 2, unit: 'l' }), 200)
  assert.equal(fertCost(liquid, undefined), null)                // без избрана оферта – няма цена
})

test('формат: т с 1 знак, л с 0, десетична запетая, хилядите с интервал', () => {
  assert.equal(fmtQty(1234.56, false), '1\u00a0234,6')
  assert.equal(fmtQty(12345.4, true), '12\u00a0345')
  assert.equal(fmtQty(25.6, true), '26')
  assert.equal(fmtEur(5), '5,00')
  assert.equal(fmtPerDa(0.315, true), '0,32')
  assert.equal(fmtPerDa(23.45, false), '23,5')
})

// две бази × три култури, едно БЗС с два реда, един ред без цена, един течен продукт
const MIX: FertLine[] = [
  L({ plantingId: 'a1', base: 'Сливо поле', crop: 'ПШЕНИЦА', treated: 100, qtyT: 1.5, qtyKg: 1500, qtyNative: 1500, cost: 600 }),
  L({ plantingId: 'a1', base: 'Сливо поле', crop: 'ПШЕНИЦА', stageId: 3, productId: 'an', product: 'АМОНИЕВА СЕЛИТРА', treated: 100, qtyT: 2, qtyKg: 2000, qtyNative: 2000, cost: 800 }),
  L({ plantingId: 'a2', base: 'Сливо поле', crop: 'РАПИЦА', treated: 50, qtyT: 0.75, qtyKg: 750, qtyNative: 750, cost: null }),
  L({ plantingId: 'b1', base: 'Ряхово', crop: 'ПШЕНИЦА', treated: 80, qtyT: 1.2, qtyKg: 1200, qtyNative: 1200, cost: 480 }),
  L({ plantingId: 'b2', base: 'Ряхово', crop: 'СЛЪНЧОГЛЕД', stageId: 6, productId: 'fol', product: 'ЛИСТЕН', liquid: true, treated: 90, qtyT: 0.03, qtyKg: 30, qtyNative: 27, cost: 175.5 }),
]
const AREA: Record<string, number> = { a1: 110, a2: 52, b1: 81, b2: 90 }
const sum = (rows: PivotRow[], f: (r: PivotRow) => number) => rows.reduce((a, r) => a + f(r), 0)
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`)

test('групиране База → Култура: сумата на базата = сборът на културите ѝ (площ, т, л, EUR, липсващи цени, клетки)', () => {
  const pv = buildPivot(MIX, STAGES, (id) => AREA[id], 'base-crop')
  assert.deepEqual(pv.rows.map((r) => r.key), ['Ряхово', 'Сливо поле'])
  const sl = pv.rows[1]
  assert.deepEqual(sl.children!.map((r) => r.key), ['ПШЕНИЦА', 'РАПИЦА'])
  for (const g of pv.rows) {
    const ch = g.children!
    near(g.area, sum(ch, (r) => r.area))
    near(g.t, sum(ch, (r) => r.t))
    near(g.l, sum(ch, (r) => r.l))
    near(g.cost, sum(ch, (r) => r.cost))
    assert.equal(g.missing, sum(ch, (r) => r.missing))
    assert.equal(g.plantings, sum(ch, (r) => r.plantings))
    for (const [k, c] of g.cells) near(c.qty, sum(ch, (r) => r.cells.get(k)?.qty ?? 0))
  }
  assert.equal(sl.area, 162)            // a1 веднъж (два реда) + a2
  assert.equal(sl.missing, 1)           // липсващата цена на рапицата – и в сумата на базата
  assert.equal(sl.children![1].missing, 1)
})

test('Култура → База: обратното влагане; Култура / База – едно ниво без деца', () => {
  const pv = buildPivot(MIX, STAGES, (id) => AREA[id], 'crop-base')
  const wheat = pv.rows.find((r) => r.key === 'ПШЕНИЦА')!
  assert.deepEqual(wheat.children!.map((r) => r.key), ['Ряхово', 'Сливо поле'])
  near(wheat.t, sum(wheat.children!, (r) => r.t))
  assert.equal(buildPivot(MIX, STAGES, (id) => AREA[id], 'crop').rows[0].children, undefined)
  assert.deepEqual(buildPivot(MIX, STAGES, (id) => AREA[id], 'base').rows.map((r) => r.key), ['Ряхово', 'Сливо поле'])
})

test('общото е еднакво във всички групирания и = сборът на редовете от първото ниво', () => {
  const ref = buildPivot(MIX, STAGES, (id) => AREA[id], 'crop').total
  for (const g of GROUPINGS) {
    const pv = buildPivot(MIX, STAGES, (id) => AREA[id], g.key)
    for (const f of ['area', 't', 'l', 'cost', 'missing', 'plantings'] as const) {
      near(pv.total[f], ref[f])
      near(sum(pv.rows, (r) => r[f]), ref[f])
    }
    for (const [k, c] of ref.cells) near(pv.total.cells.get(k)!.qty, c.qty)
  }
  assert.equal(ref.area, 333)
  near(ref.cost, 2055.5)
  assert.equal(ref.missing, 1)
})

test('групиране от localStorage: непознато → „Култура“', () => {
  assert.equal(parseGrouping('base-crop'), 'base-crop')
  assert.equal(parseGrouping(null), 'crop')
  assert.equal(parseGrouping('x'), 'crop')
})
