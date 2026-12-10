// Формулите за семена (сверени с Excel сеитбооборота) и рекапитулацията. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calcRow, effectiveOverage, overageDiff, overageMark, totalSeeds, kgPerDa, seedCost, round1, type Crop, type WorkFieldOverage } from './seedcalc.ts'
import { buildSeedRecap, cropTotals, orderLines, type RecapInput } from './seedrecap.ts'

const crop = (o: Partial<Crop>): Crop => ({
  crop_id: 'c', name_bg: 'ЕЧЕМИК', seeding_method: 'solid', rate_basis: 'germ_seeds_m2', order_unit: 'kg',
  default_seeds_per_pack: null, seed_overage_pct: 3, rate_rounding_step: null, ...o,
})
const BARLEY = crop({})
const RAPE = crop({ name_bg: 'РАПИЦА', order_unit: 'packs', default_seeds_per_pack: 1_500_000, seed_overage_pct: 1.5, rate_rounding_step: 0.1 })
const SUN = crop({ name_bg: 'СЛЪНЧОГЛЕД', seeding_method: 'row', rate_basis: 'seeds_da', order_unit: 'packs', default_seeds_per_pack: 150_000, seed_overage_pct: 1.5 })

// МХЗ г | кълняемост % | кълняеми сем./м² → брой сем./м² → кг/дка
const ROWS: [number, number, number, number, number][] = [
  [42.5, 95, 500, 527, 22],
  [45.4, 91, 470, 517, 23],
  [43, 90, 470, 523, 22],
  [42.5, 95, 470, 495, 21],
  [35.1, 97, 500, 516, 18],
  [54, 95, 400, 422, 23],
]

test('шестте тестови реда от Excel', () => {
  for (const [tkw, germ, rate, seeds, kg] of ROWS) {
    assert.equal(totalSeeds(rate, germ), seeds, `${tkw}/${germ}/${rate}: сем./м²`)
    assert.equal(kgPerDa(seeds, tkw), kg, `${tkw}/${germ}/${rate}: кг/дка`)
    const c = calcRow(BARLEY, { area_da: 100, target_rate: rate, overage_pct: null, tkw_g: tkw, germination_pct: germ }, undefined)
    assert.equal(c.totalSeedsM2, seeds); assert.equal(c.kgDa, kg); assert.equal(c.missing, false)
  }
})

test('точно деление не се закръгля нагоре (470 / 94 % = 500)', () => {
  assert.equal(totalSeeds(470, 94), 500)
  assert.equal(totalSeeds(450, 90), 500)
})

test('количество: нужда без и с преразход', () => {
  const c = calcRow(BARLEY, { area_da: 88, target_rate: 500, overage_pct: null, tkw_g: 42.5, germination_pct: 95 }, undefined)
  assert.equal(c.needT, 22 * 88 / 1000)           // 1,936 → показва се 1,94
  assert.equal(c.t, 22 * 88 * 1.03 / 1000)
  assert.equal(c.overagePct, 3)
})

test('МХЗ и кълняемост: БЗС → партида → сорт', () => {
  const b = { batch_id: 'b', variety_id: 'v', reproduction_id: null, tkw_g: 45.4, germination_pct: 91, seeds_per_pack: null }
  const v = { variety_id: 'v', crop_id: 'c', name: 'Зебра', seeds_per_pack: null, tkw_g: 50, germination_pct: 80 }
  const base = { area_da: 10, target_rate: 470, overage_pct: null }
  assert.equal(calcRow(BARLEY, base, undefined, v).tkwSource, 'variety')
  const fromBatch = calcRow(BARLEY, base, b, v)
  assert.equal(fromBatch.tkwSource, 'batch'); assert.equal(fromBatch.kgDa, 23)
  const own = calcRow(BARLEY, { ...base, tkw_g: 43, germination_pct: 90 }, b, v)
  assert.equal(own.tkwSource, 'bzs'); assert.equal(own.germSource, 'bzs'); assert.equal(own.kgDa, 22)
})

test('ръчна норма кг/дка презаписва изчислената', () => {
  const c = calcRow(BARLEY, { area_da: 100, target_rate: 500, overage_pct: null, tkw_g: 35.1, germination_pct: 97, rate_kg_da_manual: 18.3 }, undefined)
  assert.equal(c.kgDaCalc, 18); assert.equal(c.kgDa, 18.3); assert.equal(c.manual, true)
  assert.equal(round1(c.needT! * 1000) / 1000, 1.83)
})

test('липсващи МХЗ/кълняемост → „липсват данни“', () => {
  const c = calcRow(BARLEY, { area_da: 10, target_rate: 500, overage_pct: null }, undefined)
  assert.equal(c.missing, true)
  assert.deepEqual(c.missingWhat, ['Маса 1000 сем.', 'кълняемост'])
  assert.equal(c.t, null)
  assert.deepEqual(calcRow(BARLEY, { area_da: 10, target_rate: 500, overage_pct: null, germination_pct: 95 }, undefined).missingWhat, ['Маса 1000 сем.'])
  assert.deepEqual(calcRow(SUN, { area_da: 10, target_rate: 6000, overage_pct: null }, undefined, undefined).missing, false)
  assert.deepEqual(calcRow({ ...SUN, default_seeds_per_pack: null }, { area_da: 10, target_rate: 6000, overage_pct: null }, undefined).missingWhat, ['семена в торба'])
})

test('рапица: торби през семената (без закръгляне нагоре), кг/дка с 2 знака само за информация', () => {
  const c = calcRow(RAPE, { area_da: 100, target_rate: 55, overage_pct: null, tkw_g: 5.2, germination_pct: 92 }, undefined)
  assert.ok(Math.abs(c.totalSeedsM2! - 59.7826087) < 1e-6)  // 55 / 0,92 – без CEILING
  assert.equal(c.kgDaInfo, 0.31)                  // 59,78 × 5,2 / 1000 = 0,311
  assert.equal(c.kgDa, null)
  assert.ok(Math.abs(c.needPacks! - 55 / 0.92 * 1000 * 100 / 1_500_000) < 1e-9)
  assert.equal(c.packs, c.needPacks! * 1.015)
})

test('рапица: 55 к.с./м², 90 %, 907 дка, 1 500 000 сем./торба → 37,0 торби без преразход; МХЗ не е нужна', () => {
  const c = calcRow(RAPE, { area_da: 907, target_rate: 55, overage_pct: null, germination_pct: 90 }, undefined)
  assert.equal(c.missing, false)
  assert.equal(round1(c.needPacks!), 37.0)        // 61 111 сем./дка × 907 ÷ 1 500 000 = 36,95
  assert.equal(round1(c.packs!), 37.5)            // × 1,015 преразход
  assert.equal(c.kgDaInfo, null)                  // без МХЗ няма информативен кг/дка
})

test('рапица без кълняемост → липсват данни (кълняемост), не 0 торби', () => {
  const c = calcRow(RAPE, { area_da: 907, target_rate: 55, overage_pct: null, tkw_g: 5 }, undefined)
  assert.equal(c.missing, true)
  assert.deepEqual(c.missingWhat, ['кълняемост'])
  assert.equal(c.packs, null); assert.equal(c.needPacks, null)
})

test('слънчоглед: сем./дка × дка ÷ семена в торба', () => {
  const c = calcRow(SUN, { area_da: 257, target_rate: 6000, overage_pct: null }, undefined)
  assert.equal(c.needPacks, 6000 * 257 / 150_000)  // 10,28
  assert.equal(round1(c.packs!), 10.4)            // × 1,015 = 10,43
})

test('мерни единици на цената: кг ↔ т се превръща, торба ↔ маса не', () => {
  assert.deepEqual(seedCost(2, 't', { price: 300, unit: 't', supplier: null }), { value: 600, mismatch: false })
  assert.deepEqual(seedCost(2, 't', { price: 0.3, unit: 'kg', supplier: null }), { value: 600, mismatch: false })
  assert.deepEqual(seedCost(41, 'packs', { price: 165, unit: 'pack', supplier: null }), { value: 6765, mismatch: false })
  assert.deepEqual(seedCost(41, 'packs', { price: 300, unit: 't', supplier: null }), { value: null, mismatch: true })
  assert.deepEqual(seedCost(2, 't', { price: 165, unit: 'pack', supplier: null }), { value: null, mismatch: true })
})

// ---------- рекапитулация ----------
const r = (o: Partial<RecapInput>): RecapInput => ({
  company: 'Ф1', base: 'Б1', crop: 'СЛЪНЧОГЛЕД', varietyId: 'v1', variety: 'Хибрид 1', unit: 'packs',
  area: 100, rate: 6000, rateUnit: 'сем./дка', need: 0, withOverage: 0, ...o,
})

test('закръгляне: 3,5 + 4,8 + 32,3 → нужда 40,6, за заявка 41', () => {
  const rows = [3.5, 4.8, 32.3].map((x) => r({ need: x, withOverage: x }))
  const tree = buildSeedRecap(rows, new Map([['v1', { price: 165, unit: 'pack' as const, supplier: 'Доставчик' }]]))
  const v = tree.children[0].children[0].children[0]
  assert.equal(v.withOverage.packs, 40.6)
  assert.equal(v.order.packs, 41)
  assert.equal(v.value, 41 * 165)
})

test('торбите на БЗС се закръглят до 1 знак преди сумата', () => {
  // 3,46 → 3,5; 4,84 → 4,8; 32,26 → 32,3 → 40,6 → 41
  const rows = [3.46, 4.84, 32.26].map((x) => r({ need: x, withOverage: x }))
  const v = buildSeedRecap(rows, new Map()).children[0].children[0].children[0]
  assert.equal(v.withOverage.packs, 40.6); assert.equal(v.order.packs, 41)
  assert.equal(v.priceMissing, true); assert.equal(v.value, null)
})

test('фирмите не делят заявката: една база, две фирми → закръгля се веднъж', () => {
  const rows = [r({ company: 'Ф1', need: 0.4, withOverage: 0.4 }), r({ company: 'Ф2', need: 0.4, withOverage: 0.4 })]
  const tree = buildSeedRecap(rows, new Map())
  assert.equal(tree.children.length, 1)
  assert.equal(tree.order.packs, 1)               // ⌈0,8⌉ = 1, не 1 + 1
  assert.equal(orderLines(tree)[0].bzs, 2)
})

test('тоталът е сума на закръглените по бази (не се закръгля отново)', () => {
  const rows = [
    r({ base: 'Б1', need: 0.3, withOverage: 0.3 }), r({ base: 'Б2', need: 0.3, withOverage: 0.3 }), r({ base: 'Б3', need: 0.3, withOverage: 0.3 }),
  ]
  const tree = buildSeedRecap(rows, new Map())
  assert.equal(tree.withOverage.packs, 0.9)
  assert.equal(tree.order.packs, 3)               // 1 + 1 + 1, не ⌈0,9⌉ = 1
  const lines = orderLines(tree)
  assert.equal(lines.length, 3); assert.equal(lines[0].order, 1)
})

test('тонове: сума с 2 знака, без закръгляне нагоре; цена в кг се превръща', () => {
  const rows = [r({ crop: 'ЕЧЕМИК', unit: 't', rate: 22, rateUnit: 'кг/дка', need: 1.936, withOverage: 1.99408 }), r({ crop: 'ЕЧЕМИК', unit: 't', rate: 23, rateUnit: 'кг/дка', area: 300, need: 6.9, withOverage: 7.107 })]
  const tree = buildSeedRecap(rows, new Map([['v1', { price: 0.31, unit: 'kg' as const, supplier: 'Собствено производство' }]]))
  const crop = tree.children[0].children[0]
  const v = crop.children[0]
  assert.equal(v.need.t, 8.84)                    // 1,94 + 6,90
  assert.equal(v.withOverage.t, 9.1)              // 1,99 + 7,11
  assert.equal(v.order.t, 9.1)
  assert.equal(v.value, 2821)                     // 9,10 т × 310 EUR/т
  assert.equal(crop.avgRate, (22 * 100 + 23 * 300) / 400)
})

test('липсващи данни в рекапитулацията: празно, не 0; частично – сумата на останалите + брой', () => {
  const RAPE_ROWS = [r({ crop: 'РАПИЦА', varietyId: 'rp', variety: 'Рапица 1', need: null, withOverage: null, missingWhat: ['кълняемост'] }),
    r({ crop: 'РАПИЦА', varietyId: 'rp', variety: 'Рапица 1', need: null, withOverage: null, missingWhat: ['кълняемост'] })]
  const tree = buildSeedRecap([...RAPE_ROWS, r({ need: 3.5, withOverage: 3.6 }), r({ need: null, withOverage: null, missingWhat: ['семена в торба'] })],
    new Map([['rp', { price: 200, unit: 'pack' as const, supplier: 'Д' }]]))
  const crops = tree.children[0].children
  const rape = crops.find((c) => c.label === 'РАПИЦА')!.children[0]
  assert.equal(rape.noQty, true); assert.equal(rape.missingQty, 2); assert.deepEqual(rape.missingWhat, ['кълняемост'])
  assert.equal(rape.value, null)                  // не 0 EUR
  assert.equal(rape.priceMissing, false)
  const sun = crops.find((c) => c.label === 'СЛЪНЧОГЛЕД')!.children[0]
  assert.equal(sun.noQty, false); assert.equal(sun.missingQty, 1); assert.equal(sun.order.packs, 4)
  assert.equal(tree.missingQty, 3); assert.equal(tree.noQty, false)
  const lines = orderLines(tree)
  const rl = lines.find((l) => l.crop === 'РАПИЦА')!
  assert.equal(rl.order, null); assert.equal(rl.need, null); assert.equal(rl.missing, 2)
})

test('Excel „Заявка“: общо по култура през базите', () => {
  const price = new Map([['v1', { price: 165, unit: 'pack' as const, supplier: 'Д' }], ['v2', { price: 300, unit: 't' as const, supplier: 'Д' }]])
  const rows = [
    r({ base: 'Б1', need: 3.4, withOverage: 3.5, area: 50 }), r({ base: 'Б2', need: 4.7, withOverage: 4.8, area: 60 }),
    r({ base: 'Б1', crop: 'ЕЧЕМИК', varietyId: 'v2', variety: 'Зебра', unit: 't', rate: 22, rateUnit: 'кг/дка', need: 1.94, withOverage: 1.99, area: 88 }),
    r({ base: 'Б2', crop: 'ЕЧЕМИК', varietyId: 'v3', variety: 'Без цена', unit: 't', rate: 22, rateUnit: 'кг/дка', need: 1, withOverage: 1.03, area: 40 }),
  ]
  const t = cropTotals(orderLines(buildSeedRecap(rows, price)))
  assert.deepEqual(t.map((x) => x.crop), ['ЕЧЕМИК', 'СЛЪНЧОГЛЕД'])
  const sun = t[1]
  assert.equal(sun.bzs, 2); assert.equal(sun.area, 110)
  assert.equal(sun.need, 8.1); assert.equal(sun.withOverage, 8.3)
  assert.equal(sun.order, 9)                      // ⌈3,5⌉ + ⌈4,8⌉ = 4 + 5 (по база, не ⌈8,3⌉)
  assert.equal(sun.value, 9 * 165); assert.equal(sun.valuePartial, false)
  const barley = t[0]
  assert.equal(barley.order, 3.02); assert.equal(barley.value, 597); assert.equal(barley.valuePartial, true)
})

// ---------- Презастъпване: ръчен → обработваемо поле (слети / редови) → култура ----------
const WHEAT = crop({ name_bg: 'ПШЕНИЦА' })
const CORN = crop({ name_bg: 'ЦАРЕВИЦА', seeding_method: 'row', rate_basis: 'seeds_da', order_unit: 'packs', default_seeds_per_pack: 50_000, seed_overage_pct: 1.5 })
const WF_BOTH: WorkFieldOverage = { name: 'Topchalyka 1 i 2', solid: 4.25, row: 2.5 }
const WF_SOLID: WorkFieldOverage = { name: 'Kaba', solid: 6, row: null }
const WF_NONE: WorkFieldOverage = { name: 'Prazno', solid: null, row: null }

test('презастъпване: поле с двата % – пшеница → слети, слънчоглед → редови', () => {
  assert.deepEqual(effectiveOverage(WHEAT, null, WF_BOTH), { pct: 4.25, source: 'work_field', workField: 'Topchalyka 1 i 2', kind: 'solid' })
  assert.deepEqual(effectiveOverage(SUN, null, WF_BOTH), { pct: 2.5, source: 'work_field', workField: 'Topchalyka 1 i 2', kind: 'row' })
})

test('презастъпване: поле само със слети % – царевица → default на културата', () => {
  const o = effectiveOverage(CORN, null, WF_SOLID)
  assert.equal(o.pct, 1.5); assert.equal(o.source, 'crop')
})

test('презастъпване: поле без % и БЗС без обработваемо поле → default на културата', () => {
  assert.equal(effectiveOverage(BARLEY, null, WF_NONE).pct, 3)
  assert.equal(effectiveOverage(BARLEY, null, WF_NONE).source, 'crop')
  assert.deepEqual(effectiveOverage(BARLEY, null, null), { pct: 3, source: 'crop', workField: null, kind: 'solid' })
  assert.equal(effectiveOverage(BARLEY, null, undefined).pct, 3)
  assert.equal(effectiveOverage(crop({ seed_overage_pct: null }), null, null).pct, 0)
})

test('презастъпване: ръчният % печели (и 0 е ръчна стойност); изчистеният връща към полето', () => {
  assert.deepEqual(effectiveOverage(WHEAT, 7, WF_BOTH), { pct: 7, source: 'manual', workField: 'Topchalyka 1 i 2', kind: 'solid' })
  assert.equal(effectiveOverage(SUN, 0, WF_BOTH).pct, 0)
  assert.equal(effectiveOverage(SUN, 0, WF_BOTH).source, 'manual')
  assert.equal(effectiveOverage(WHEAT, null, WF_BOTH).source, 'work_field')
  assert.equal(effectiveOverage(WHEAT, 0, null).source, 'manual')
})

test('презастъпване: рапица е слята → слети %; 0 на полето е валидна стойност', () => {
  assert.equal(effectiveOverage(RAPE, null, WF_BOTH).pct, 4.25)
  const o = effectiveOverage(WHEAT, null, { name: 'Nula', solid: 0, row: 0 })
  assert.equal(o.pct, 0); assert.equal(o.source, 'work_field')
})

test('презастъпване: calcRow смята „с преразход“ с % на обработваемото поле', () => {
  // пшеница: 22 кг/дка × 100 дка = 2,2 т; × 1,0425
  const w = calcRow(WHEAT, { area_da: 100, target_rate: 500, overage_pct: null, tkw_g: 42.5, germination_pct: 95 }, undefined, undefined, WF_BOTH)
  assert.equal(w.overagePct, 4.25); assert.equal(w.overage.source, 'work_field')
  assert.equal(w.needT, 2.2); assert.equal(Number(w.t!.toFixed(6)), 2.2935)
  // слънчоглед: 7000 сем./дка × 300 дка ÷ 150 000 = 14 торби; × 1,025 = 14,35
  const s = calcRow(SUN, { area_da: 300, target_rate: 7000, overage_pct: null }, undefined, undefined, WF_BOTH)
  assert.equal(s.needPacks, 14); assert.equal(Number(s.packs!.toFixed(6)), 14.35)
  // без поле – както досега (културата)
  const s0 = calcRow(SUN, { area_da: 300, target_rate: 7000, overage_pct: null }, undefined)
  assert.equal(s0.overagePct, 1.5); assert.equal(s0.overage.source, 'crop')
})

test('презастъпване: маркер Р / П / К и tooltip', () => {
  assert.deepEqual(overageMark(effectiveOverage(WHEAT, 7, WF_BOTH)), { letter: 'Р', title: 'Ръчно въведен за този ред' })
  assert.deepEqual(overageMark(effectiveOverage(SUN, null, WF_BOTH)), { letter: 'П', title: 'От обработваемо поле Topchalyka 1 i 2 – редови (2,5 %)' })
  assert.deepEqual(overageMark(effectiveOverage(RAPE, null, WF_BOTH)), { letter: 'П', title: 'От обработваемо поле Topchalyka 1 i 2 – слети (4,25 %)' })
  assert.deepEqual(overageMark(effectiveOverage(CORN, null, WF_SOLID)), { letter: 'К', title: 'Default на културата (1,5 %)' })
})

// ---------- Режим на преразхода за сезона: „По поле“ / „По култура“ ----------
test('режим „По култура“: процентите на полето се игнорират; ръчният печели и в двата режима', () => {
  assert.deepEqual(effectiveOverage(WHEAT, null, WF_BOTH, 'crop'), { pct: 3, source: 'crop', workField: 'Topchalyka 1 i 2', kind: 'solid' })
  assert.equal(effectiveOverage(SUN, null, WF_BOTH, 'crop').pct, 1.5)
  assert.equal(effectiveOverage(WHEAT, null, WF_BOTH, 'work_field').pct, 4.25)
  for (const m of ['work_field', 'crop'] as const) {
    assert.deepEqual(effectiveOverage(WHEAT, 7, WF_BOTH, m), { pct: 7, source: 'manual', workField: 'Topchalyka 1 i 2', kind: 'solid' })
    assert.equal(effectiveOverage(SUN, 0, WF_BOTH, m).source, 'manual')
  }
  // без поле или без % – двата режима дават едно и също
  assert.deepEqual(effectiveOverage(BARLEY, null, null, 'crop'), effectiveOverage(BARLEY, null, null, 'work_field'))
  assert.deepEqual(effectiveOverage(CORN, null, WF_SOLID, 'crop'), effectiveOverage(CORN, null, WF_SOLID, 'work_field'))
})

test('режим: calcRow по култура = както без поле; маркерът е К', () => {
  const inp = { area_da: 100, target_rate: 500, overage_pct: null, tkw_g: 42.5, germination_pct: 95 }
  const byCrop = calcRow(WHEAT, inp, undefined, undefined, WF_BOTH, 'crop')
  const noField = calcRow(WHEAT, inp, undefined, undefined, null)
  assert.deepEqual(byCrop.t, noField.t); assert.equal(byCrop.overagePct, 3)
  assert.equal(overageMark(byCrop.overage).letter, 'К')
})

test('разлика „поле − култура“: т с 2 знака / торби с 1 знак; 0 при ръчен %; null без данни', () => {
  // пшеница 2,2 т: по поле × 1,0425 = 2,29 т; по култура × 1,03 = 2,27 т → +0,02
  const d = overageDiff(WHEAT, { area_da: 100, target_rate: 500, overage_pct: null, tkw_g: 42.5, germination_pct: 95 }, undefined, undefined, WF_BOTH)
  assert.deepEqual(d, { unit: 't', value: 0.02 })
  // слънчоглед 14 торби: 14,35 → 14,4 (поле 2,5 %) и 14,21 → 14,2 (култура 1,5 %) → +0,2
  assert.deepEqual(overageDiff(SUN, { area_da: 300, target_rate: 7000, overage_pct: null }, undefined, undefined, WF_BOTH), { unit: 'packs', value: 0.2 })
  assert.deepEqual(overageDiff(SUN, { area_da: 300, target_rate: 7000, overage_pct: 4 }, undefined, undefined, WF_BOTH), { unit: 'packs', value: 0 })
  assert.deepEqual(overageDiff(SUN, { area_da: 300, target_rate: 7000, overage_pct: null }, undefined, undefined, null), { unit: 'packs', value: 0 })
  assert.equal(overageDiff(WHEAT, { area_da: 100, target_rate: 500, overage_pct: null }, undefined, undefined, WF_BOTH).value, null)
})
