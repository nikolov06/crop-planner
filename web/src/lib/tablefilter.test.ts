// Филтър и сортиране по колони. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EMPTY, applyTable, cycleSort, filterRows, parseState, rangeExpr, sortRows, valueCounts, type ColDef } from './tablefilter.ts'

type R = { name: string; crop: string | null; area: number | null; vars: string[] }
const rows: R[] = [
  { name: 'Б 10', crop: 'ПШЕНИЦА', area: 120, vars: ['Авеню'] },
  { name: 'А 2', crop: 'СЛЪНЧОГЛЕД', area: null, vars: ['P64LE162', 'LG 50.479'] },
  { name: 'Б 9', crop: null, area: 50, vars: [] },
  { name: 'Я 1', crop: 'ПШЕНИЦА', area: 300, vars: ['Софру'] },
]
const cols: ColDef<R>[] = [
  { key: 'name', label: 'БЗС', kind: 'text', get: (r) => r.name },
  { key: 'crop', label: 'Култура', kind: 'text', get: (r) => r.crop },
  { key: 'area', label: 'Площ', kind: 'num', get: (r) => r.area },
  { key: 'vars', label: 'Сорт', kind: 'text', get: (r) => r.vars },
]
const names = (xs: R[]) => xs.map((r) => r.name)

test('сортиране: текст по азбуката с числата по стойност, празните накрая и в двете посоки', () => {
  assert.deepEqual(names(sortRows(rows, cols[0], 'asc')), ['А 2', 'Б 9', 'Б 10', 'Я 1'])
  assert.deepEqual(names(sortRows(rows, cols[0], 'desc')), ['Я 1', 'Б 10', 'Б 9', 'А 2'])
  assert.deepEqual(names(sortRows(rows, cols[2], 'asc')), ['Б 9', 'Б 10', 'Я 1', 'А 2'])
  assert.deepEqual(names(sortRows(rows, cols[2], 'desc')), ['Я 1', 'Б 10', 'Б 9', 'А 2'])
  assert.deepEqual(names(sortRows(rows, cols[1], 'desc')), ['А 2', 'Б 10', 'Я 1', 'Б 9'])
})

test('филтър: избрани стойности, (празни), няколко стойности в клетка, число', () => {
  assert.deepEqual(names(filterRows(rows, cols, { crop: { vals: ['ПШЕНИЦА'] } })), ['Б 10', 'Я 1'])
  assert.deepEqual(names(filterRows(rows, cols, { crop: { vals: [EMPTY] } })), ['Б 9'])
  assert.deepEqual(names(filterRows(rows, cols, { vars: { vals: ['LG 50.479'] } })), ['А 2'])
  assert.deepEqual(names(filterRows(rows, cols, { area: { num: '>100' } })), ['Б 10', 'Я 1'])
  assert.deepEqual(names(filterRows(rows, cols, { area: { num: 'празно' } })), ['А 2'])
  assert.deepEqual(names(filterRows(rows, cols, { area: { num: 'abc' } })), names(rows), 'неразпознато условие не филтрира')
  assert.deepEqual(names(filterRows(rows, cols, { crop: { vals: [] } })), [], 'нищо избрано = нищо не минава')
})

test('скрита колона: филтърът ѝ не важи', () => {
  const st = { sort: null, filters: { crop: { vals: ['ПШЕНИЦА'] } } }
  assert.equal(applyTable(rows, cols, st).length, 2)
  assert.equal(applyTable(rows, cols, st, new Set(['crop'])).length, 4)
})

test('броячи на стойностите и „(празни)“ накрая', () => {
  assert.deepEqual(valueCounts(rows, cols[1]).map((v) => `${v.label}:${v.n}`), ['ПШЕНИЦА:2', 'СЛЪНЧОГЛЕД:1', '(празни):1'])
})

test('клик върху заглавието: възходящо → низходящо → без; „от / до“; запомнено състояние', () => {
  assert.deepEqual(cycleSort(null, 'a'), { key: 'a', dir: 'asc' })
  assert.deepEqual(cycleSort({ key: 'a', dir: 'asc' }, 'a'), { key: 'a', dir: 'desc' })
  assert.equal(cycleSort({ key: 'a', dir: 'desc' }, 'a'), null)
  assert.deepEqual(cycleSort({ key: 'a', dir: 'desc' }, 'b'), { key: 'b', dir: 'asc' })
  assert.equal(rangeExpr('10', '20'), '10-20')
  assert.equal(rangeExpr('10', ''), '>=10')
  assert.equal(rangeExpr('', '5'), '<=5')
  assert.deepEqual(parseState('{"sort":{"key":"x","dir":"desc"},"filters":{"a":{"vals":["1"]},"b":{"num":">0"},"c":5}}'),
    { sort: { key: 'x', dir: 'desc' }, filters: { a: { vals: ['1'] }, b: { num: '>0' } } })
  assert.deepEqual(parseState('повредено'), { sort: null, filters: {} })
})
