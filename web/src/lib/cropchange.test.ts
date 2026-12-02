// Смяна на култура: избор архив/запази и данните за change_planting_crop. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allArchive, buildPayload, defaultChoices, rowKey, summarize, type ImpactRow } from './cropchange.ts'

const R = (module: ImpactRow['module'], id: string, suggested: ImpactRow['suggested_action'], value: number | null = 10): ImpactRow => ({
  module, source_id: id, planting_id: 'p', fcy_id: 'f', field_name: 'БЗС', isak_number: null, farm_base_name: null,
  old_crop_name: 'СЛЪНЧОГЛЕД', new_crop_name: 'ЦАРЕВИЦА', item_name: id, stage_code: null, stage_label: null, stage_order: 0,
  area_da: 100, rate: 1, rate_unit: null, qty: 1, qty_unit: null, value_eur: value, suggested_action: suggested, suggestion_note: null,
})

const rows = [R('seed', 's1', 'archive'), R('fertilizer', 'f1', 'keep'), R('fertilizer', 'f2', 'archive'), R('ppp', 'p1', 'keep', null)]

test('по подразбиране – предложенията', () => {
  const c = defaultChoices(rows)
  assert.equal(c[rowKey(rows[1])], 'keep')
  assert.equal(c[rowKey(rows[2])], 'archive')
  assert.deepEqual(buildPayload(rows, c), {
    archive: { seed: ['s1'], fertilizer: ['f2'], ppp: [] },
    keep: { seed: [], fertilizer: ['f1'], ppp: ['p1'] },
  })
})

test('семената не могат да се запазят дори при грешен избор', () => {
  const p = buildPayload(rows, { [rowKey(rows[0])]: 'keep' })
  assert.deepEqual(p.archive.seed, ['s1'])
  assert.deepEqual(p.keep.seed, [])
})

test('„Избери всички за архив“', () => {
  const p = buildPayload(rows, allArchive(rows))
  assert.deepEqual(p.keep, { seed: [], fertilizer: [], ppp: [] })
  assert.deepEqual(p.archive.fertilizer, ['f1', 'f2'])
})

test('всеки ред е точно в единия списък', () => {
  const p = buildPayload(rows, defaultChoices(rows))
  const all = [...Object.values(p.archive).flat(), ...Object.values(p.keep).flat()]
  assert.deepEqual(all.sort(), ['f1', 'f2', 'p1', 's1'])
})

test('обобщение по модул; липсваща стойност не е 0', () => {
  const s = summarize(rows, defaultChoices(rows))
  assert.deepEqual(s.map((x) => x.module), ['seed', 'fertilizer', 'ppp'])
  assert.equal(s[1].rows, 2); assert.equal(s[1].archive, 1); assert.equal(s[1].keep, 1)
  assert.equal(s[1].valueArchive, 10); assert.equal(s[1].valueKeep, 10)
  assert.equal(s[2].keep, 1); assert.equal(s[2].noValue, 1)
})
