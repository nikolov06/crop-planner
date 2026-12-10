// Оформление: височина на широката таблица и начално състояние на менюто. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initialCollapsed, initialDense, wideTableMaxHeight } from './layout.ts'

test('широка таблица: до края на прозореца, но не под минимума', () => {
  assert.equal(wideTableMaxHeight(300, 1000, 32, 360), 668)
  assert.equal(wideTableMaxHeight(300.6, 1000, 32, 360), 667)   // надолу до цял пиксел
  assert.equal(wideTableMaxHeight(800, 1000, 32, 360), 360)     // много неща над таблицата → минимумът
})

test('меню: запомненото е с предимство; без запис – свито под 1200 px', () => {
  assert.equal(initialCollapsed('1', 1920), true)
  assert.equal(initialCollapsed('0', 900), false)
  assert.equal(initialCollapsed(null, 1199), true)
  assert.equal(initialCollapsed(null, 1200), false)
  assert.equal(initialCollapsed('x', 1600), false)
})

test('плътност: запомненото е с предимство; без запис – сбит на тъч или под 1300 px', () => {
  assert.equal(initialDense('normal', 1194, true), false)
  assert.equal(initialDense('compact', 1920, false), true)
  assert.equal(initialDense(null, 1920, true), true)       // таблет с голям екран
  assert.equal(initialDense(null, 1299, false), true)
  assert.equal(initialDense(null, 1366, false), false)     // лаптоп 1366×768
  assert.equal(initialDense('x', 1600, false), false)
})
