// Почва по обработваемо поле. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isManual, mixText, sharedConfirmText, typeChange, type WorkFieldSoil } from './soil.ts'

const wf = (o: Partial<WorkFieldSoil> = {}): WorkFieldSoil => ({
  work_field_id: 'w', work_field_name: '15-to nad lozq ter 3',
  soil_type_id: 36, soil_type: 'Пясъци', mechanical_composition_id: 1, mechanical_composition: 'Лек/песъчлив', soil_depth_id: 3, soil_depth: 'Дълбок (>50 см)',
  soil_is_mixed: true, has_map: true,
  map_soil_type_id: 36, map_soil_type: 'Пясъци', map_mechanical_composition_id: 1, map_mechanical_composition: 'Лек/песъчлив', map_soil_depth_id: 3, map_soil_depth: 'Дълбок (>50 см)',
  soil_type_manual: false, mechanical_composition_manual: false, soil_depth_manual: false,
  soils: [{ soil_type_id: 66, name: 'Рендзини (хумусно-карбонатни)', share_pct: 11.31 }, { soil_type_id: 36, name: 'Пясъци', share_pct: 88.69 }],
  ...o,
})
const RENDZ = { soil_type_id: 66, name_bg: 'Рендзини (хумусно-карбонатни)', texture_class_id: 3, depth_class_id: 1 }

test('смесено поле: типовете с дял, най-големият първи', () => {
  assert.equal(mixText(wf().soils), 'Пясъци 89% · Рендзини (хумусно-карбонатни) 11%')
  assert.equal(mixText(null), '')
})

test('потвърждение само при повече от едно БЗС в обработваемото поле', () => {
  assert.equal(sharedConfirmText(1, 'X'), null)
  assert.equal(sharedConfirmText(3, '15-to nad lozq ter 3'), 'Ще се промени за 3 БЗС в 15-to nad lozq ter 3.')
})

test('смяна на типа: механичен състав и дълбочина от новия тип; ръчно коригираните – само след потвърждение', () => {
  assert.deepEqual(typeChange(wf(), RENDZ, false), { patch: { soil_type_id: 66, mechanical_composition_id: 3, soil_depth_id: 1 }, ask: false })
  const manual = wf({ mechanical_composition_manual: true, mechanical_composition_id: 2 })
  assert.deepEqual(typeChange(manual, RENDZ, false), { patch: { soil_type_id: 66, soil_depth_id: 1 }, ask: true })   // отказ: ръчният остава
  assert.deepEqual(typeChange(manual, RENDZ, true), { patch: { soil_type_id: 66, mechanical_composition_id: 3, soil_depth_id: 1 }, ask: true })
  assert.equal(isManual(manual), true)
  assert.equal(isManual(wf()), false)
})
