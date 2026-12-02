// Ред на колоните. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { moveKey, orderCols } from './colorder.ts'

const C = ['company', 'base', 'soil', 'area', 'crop'].map((key) => ({ key }))
const k = (xs: { key: string }[]) => xs.map((x) => x.key)

test('без запомнен ред – редът по подразбиране', () => {
  assert.deepEqual(k(orderCols(C, [])), ['company', 'base', 'soil', 'area', 'crop'])
})
test('запомненият ред се спазва; нови колони отиват накрая', () => {
  assert.deepEqual(k(orderCols(C, ['soil', 'company', 'base'])), ['soil', 'company', 'base', 'area', 'crop'])
  assert.deepEqual(k(orderCols(C, ['crop', 'стара-колона', 'company'])), ['crop', 'company', 'base', 'soil', 'area'])
})
test('преместване: стрелки и влачене', () => {
  assert.deepEqual(moveKey(['a', 'b', 'c', 'd'], 'c', 0), ['c', 'a', 'b', 'd'])
  assert.deepEqual(moveKey(['a', 'b', 'c', 'd'], 'a', 3), ['b', 'c', 'd', 'a'])
  assert.deepEqual(moveKey(['a', 'b'], 'a', -1), ['a', 'b'])
  assert.deepEqual(moveKey(['a', 'b'], 'x', 0), ['a', 'b'])
})
