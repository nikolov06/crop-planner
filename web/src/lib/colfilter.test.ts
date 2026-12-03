// Филтър за числова колона („Планиране семена“). Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseNumFilter } from './colfilter.ts'

const pass = (f: string, vals: (number | null)[]) => vals.filter((v) => parseNumFilter(f)!(v))

test('числов филтър: сравнения, интервал, точна стойност, празно', () => {
  const vals = [null, 0, 50, 100, 150.5, 200]
  assert.deepEqual(pass('>100', vals), [150.5, 200])
  assert.deepEqual(pass('>= 100', vals), [100, 150.5, 200])
  assert.deepEqual(pass('<50', vals), [0])
  assert.deepEqual(pass('<=50', vals), [0, 50])
  assert.deepEqual(pass('100-200', vals), [100, 150.5, 200])
  assert.deepEqual(pass('200 – 100', vals), [100, 150.5, 200])
  assert.deepEqual(pass('150,5', vals), [150.5])
  assert.deepEqual(pass('=50', vals), [50])
  assert.deepEqual(pass('празно', vals), [null])
  assert.deepEqual(pass('непразно', vals), [0, 50, 100, 150.5, 200])
  assert.deepEqual(pass('1 000', [1000, 100]), [1000])
})

test('числов филтър: празен или неразпознат текст не филтрира', () => {
  assert.equal(parseNumFilter(''), null)
  assert.equal(parseNumFilter('   '), null)
  assert.equal(parseNumFilter('abc'), null)
  assert.equal(parseNumFilter('>'), null)
})
