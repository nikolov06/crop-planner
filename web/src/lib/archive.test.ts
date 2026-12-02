// Екран „Архив“: стойности от snapshot и възможност за възстановяване. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fmtDateTime, planValues, restoreState } from './archive.ts'

test('стойности по модул', () => {
  assert.deepEqual(planValues('seed', { area_da: 100, target_rate: 6000 }), { area: 100, rate: 6000, unit: 'норма (сем.)' })
  assert.deepEqual(planValues('fertilizer', { treated_area_da: '50.5', rate_per_da: 20, unit: 'kg_da' }), { area: 50.5, rate: 20, unit: 'кг/дка' })
  assert.deepEqual(planValues('ppp', { area_da: 10, dose_per_da: 150, dose_unit: 'ml_da' }), { area: 10, rate: 150, unit: 'мл/дка' })
})

test('липсваща стойност е празна, не 0', () => {
  assert.equal(planValues('ppp', {}).rate, null)
  assert.equal(planValues('seed', undefined).area, null)
})

test('възстановяване: възстановен / изтрито БЗС / друга култура / може', () => {
  assert.equal(restoreState({ restored_at: '2026-11-30T10:00:00Z', crop_at_archive: 'a' }, 'a'), 'restored')
  assert.equal(restoreState({ restored_at: null, crop_at_archive: 'a' }, null), 'gone')
  assert.equal(restoreState({ restored_at: null, crop_at_archive: 'a' }, 'b'), 'crop')
  assert.equal(restoreState({ restored_at: null, crop_at_archive: 'a' }, 'a'), 'ok')
  assert.equal(restoreState({ restored_at: null, crop_at_archive: 'a' }, undefined), 'ok')
})

test('дата и час', () => {
  assert.equal(fmtDateTime(new Date(2026, 10, 30, 9, 5).toISOString()), '30.11.2026 09:05')
})
