// Оформление: височина на широката таблица и начално състояние на менюто. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initialCollapsed, wideTableMaxHeight } from './layout.ts'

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
