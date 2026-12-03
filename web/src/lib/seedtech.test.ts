// Технология на хибрида и планирана технология на БЗС. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { guessBreeder, guessVarietyTech, parseOilType, parseTechnology, planMatch, planMatchAll, sortForPlan, type Breeder } from './seedtech.ts'
import { breederTotals, buildSeedRecap, buildSeedRecapByBreeder, oilSubtotals, orderLines, type RecapInput } from './seedrecap.ts'

const SF = 'СЛЪНЧОГЛЕД'
const g = (name: string, technology?: string | null) => {
  const r = guessVarietyTech(SF, name, technology)
  return `${r.oil_type}/${r.herbicide_tech}`
}

test('разпознаване – примерите от заданието (само ясни правила)', () => {
  assert.equal(g('LG 50.540 CLP HO'), 'HO/CLP')
  assert.equal(g('LG 50.479 SX'), 'null/SX')              // Lin не се извежда от името
  assert.equal(g('LG 50.479 SX', 'Lin / SX'), 'Lin/SX')   // а от колоната technology
  assert.equal(g('СИ Капричио AR HO'), 'HO/null')         // без „Конвенционален“ по подразбиране
  assert.equal(g('P64 LE 162+Артемид', 'Lin / SX'), 'Lin/SX')
})

test('без предположения: префиксите на Pioneer и „VO“ не значат нищо', () => {
  assert.equal(g('P64 HE188'), 'null/null')
  assert.equal(g('P64LE136'), 'null/null')
  assert.equal(g('P64LP130'), 'null/null')
  assert.equal(g('Експерто CL VO'), 'null/CL')
  assert.equal(g('ТАЛЕНТО'), 'null/null')
  assert.equal(g('LG 50.459 SH HO'), 'HO/null')           // SH не е правило
})

test('ясни означения: CLP / CPL / Clearfield Plus / CL / SX / SU / HTS / EXP / Express', () => {
  assert.equal(g('АКОРДИС CPL'), 'null/CLP')
  assert.equal(g('Оазис CLP'), 'null/CLP')
  assert.equal(g('P64LP170 Clearfield Plus'), 'null/CLP')
  assert.equal(g('DELICIO CLP HO'), 'HO/CLP')
  assert.equal(g('Субео Exp VO'), 'null/SX')
  assert.equal(g('СУМИКО HTS'), 'null/SX')
  assert.equal(g('ЕС ЦЕЙЛОН SU'), 'null/SX')
  assert.equal(g('Some Express hybrid'), 'null/SX')
})

test('отделна дума: HO/CL вътре в друга дума не се броят', () => {
  assert.equal(g('HORIZON 1'), 'null/null')
  assert.equal(g('CLAUDIO'), 'null/null')
  assert.equal(g('SUMIKO'), 'null/null')
})

test('колоната technology е с предимство; липсващата част идва от правилата', () => {
  assert.equal(g('СИ ДИЕГО CLP', 'HO / CLP'), 'HO/CLP')
  assert.equal(g('Сулиано HTS', 'HO / SX'), 'HO/SX')
  assert.equal(g('СИ Капричио AR HO', 'HO'), 'HO/null')
  assert.deepEqual(parseTechnology('Lin / CLP'), { oil: 'Lin', herb: 'CLP' })
  assert.deepEqual(parseTechnology('нещо'), { oil: null, herb: null })
})

const BR: Breeder[] = [
  { breeder_id: 1, name: 'Limagrain', prefixes: ['LG'], aliases: ['LG', 'Limagrain'] },
  { breeder_id: 2, name: 'Corteva / Pioneer', prefixes: ['P64', 'PT'], aliases: ['Pioneer', 'Corteva'] },
  { breeder_id: 3, name: 'Syngenta', prefixes: ['СИ', 'SY'], aliases: ['Syngenta'] },
  { breeder_id: 4, name: 'Bayer / Dekalb', prefixes: ['DKC'], aliases: ['Bayer', 'Dekalb'] },
  { breeder_id: 5, name: 'Lidea', prefixes: ['LID', 'ES', 'ЕС'], aliases: ['Lidea', 'Euralis'] },
]
test('селекционер: стар текст → префикс → празно', () => {
  assert.equal(guessBreeder('Pioneer', 'P 0900 FAO 580', BR), 2)   // текстът е с предимство
  assert.equal(guessBreeder('Bayer', 'ДК Ексбъри', BR), 4)
  assert.equal(guessBreeder(null, 'LG 50.479 SX', BR), 1)
  assert.equal(guessBreeder(null, 'P64LE136', BR), 2)              // префикс с цифра накрая – и без интервал
  assert.equal(guessBreeder(null, 'СИ Мичиган CLP', BR), 3)
  assert.equal(guessBreeder('', 'DKC 5810 FAO 590', BR), 4)
  assert.equal(guessBreeder(null, 'ЕС БЕЛФИС CLP', BR), 5)
  assert.equal(guessBreeder(null, 'ES Novamis', BR), 5)
  assert.equal(guessBreeder(null, 'LID 50.53', BR), 5)
  assert.equal(guessBreeder(null, 'Сулиано HTS', BR), null)        // не гадаем
  assert.equal(guessBreeder(null, 'LGA 1', BR), null)              // LG + буква не е LG
  assert.equal(guessBreeder(null, 'ESTRELLA', BR), null)
  assert.equal(guessBreeder('Непозната', 'Хибрид', BR), null)
})

test('други култури: без автоматично попълване', () => {
  assert.deepEqual(guessVarietyTech('ЦАРЕВИЦА', 'P 0900 FAO 580 SX HO'), { oil_type: null, herbicide_tech: null })
  assert.deepEqual(guessVarietyTech('РАПИЦА', 'Хибрид CL'), { oil_type: null, herbicide_tech: null })
})

test('маркер за разминаване с плана', () => {
  assert.equal(planMatch(null, 'HO'), 'none')
  assert.equal(planMatch('HO', 'HO'), 'ok')
  assert.equal(planMatch('HO', 'Lin'), 'mismatch')
  assert.equal(planMatch('Lin', null), 'unknown')
  assert.equal(planMatchAll('HO', ['HO', 'Lin']), 'mismatch')
  assert.equal(planMatchAll('HO', ['HO', null]), 'unknown')
  assert.equal(planMatchAll('HO', []), 'none')
})

test('избор на хибрид: първо със същия тип масло', () => {
  const vs = [{ n: 'a', oil_type: 'Lin' }, { n: 'b', oil_type: 'HO' }, { n: 'c', oil_type: null }, { n: 'd', oil_type: 'HO' }]
  const r = sortForPlan(vs, 'HO')
  assert.deepEqual(r.match.map((x) => x.n), ['b', 'd'])
  assert.deepEqual(r.rest.map((x) => x.n), ['a', 'c'])
  assert.deepEqual(sortForPlan(vs, null).rest.map((x) => x.n), ['a', 'b', 'c', 'd'])
})

test('технология от импорта', () => {
  assert.equal(parseOilType('HO'), 'HO')
  assert.equal(parseOilType(' lin '), 'Lin')
  assert.equal(parseOilType('Високоолеинов'), 'HO')
  assert.equal(parseOilType(''), '')
  assert.equal(parseOilType('CLP'), null)
})

test('рекапитулация: подсуми Lin / HO по база от редовете Сорт × База', () => {
  const r = (variety: string, oil: string, area: number, ov: number, planned: string | null = null): RecapInput => ({
    company: 'Ф', base: 'Б', crop: SF, varietyId: variety, variety, unit: 'packs', area, rate: 7000, rateUnit: 'сем./дка',
    need: ov, withOverage: ov, oil, herb: 'SX', planned,
  })
  const tree = buildSeedRecap([
    r('A', 'Lin', 100, 2.3), r('A', 'Lin', 50, 1.2, 'HO'), // 3,5 → 4 торби
    r('B', 'HO', 80, 1.1, 'HO'),                           // 1,1 → 2 торби
    r('C', 'HO', 20, 0.4),                                 // 0,4 → 1 торба
  ], new Map([['A', { price: 100, unit: 'pack' as const }], ['B', { price: 200, unit: 'pack' as const }]]))
  const crop = tree.children[0].children[0]
  const st = oilSubtotals(crop)
  assert.deepEqual(st.map((x) => [x.oil, x.area, x.order.packs, x.value, x.priceMissing]), [
    ['Lin', 150, 4, 400, false],
    ['HO', 100, 3, 400, true], // C няма цена
  ])
  const ol = orderLines(tree)
  assert.deepEqual(ol.map((l) => [l.variety, l.oil, l.planned]), [['A', 'Lin', ['HO']], ['B', 'HO', ['HO']], ['C', 'HO', []]])
})

test('рекапитулация: „По селекционер“ – сума на редовете Сорт × База (за заявка, стойност)', () => {
  const r = (base: string, variety: string, breeder: string | null, ov: number): RecapInput => ({
    company: 'Ф', base, crop: SF, varietyId: variety, variety, unit: 'packs', area: 100, rate: 7000, rateUnit: 'сем./дка',
    need: ov, withOverage: ov, breeder,
  })
  const tree = buildSeedRecap([
    r('Б1', 'A', 'Limagrain', 1.2), r('Б1', 'A', 'Limagrain', 1.2),   // 2,4 → 3 торби
    r('Б2', 'A', 'Limagrain', 0.3),                                    // 0,3 → 1 торба
    r('Б1', 'P', 'Corteva / Pioneer', 2.0),                            // 2 торби, без цена
    r('Б1', 'X', null, 1.0),
  ], new Map([['A', { price: 100, unit: 'pack' as const }]]))
  assert.deepEqual(breederTotals(tree).map((b) => [b.breeder, b.varieties, b.bzs, b.area, b.order.packs, b.value, b.priceMissing]), [
    ['Corteva / Pioneer', 1, 1, 100, 2, null, true],
    ['Limagrain', 1, 3, 300, 4, 400, false],
    [null, 1, 1, 100, 1, null, true],
  ])
})

test('рекапитулация по селекционер: сортът сумира закръглените Сорт × База; общото = по база', () => {
  const r = (base: string, variety: string, breeder: string | null, ov: number): RecapInput => ({
    company: 'Ф', base, crop: SF, varietyId: variety, variety, unit: 'packs', area: 100, rate: 7000, rateUnit: 'сем./дка',
    need: ov, withOverage: ov, breeder,
  })
  const rows = [r('Б1', 'A', 'Limagrain', 1.2), r('Б1', 'A', 'Limagrain', 1.2), r('Б2', 'A', 'Limagrain', 0.3), r('Б1', 'P', 'Corteva / Pioneer', 2.0), r('Б2', 'X', null, 0.4)]
  const prices = new Map([['A', { price: 100, unit: 'pack' as const }]])
  const byBase = buildSeedRecap(rows, prices)
  const byBr = buildSeedRecapByBreeder(rows, prices, false)
  assert.deepEqual(byBr.children.map((b) => b.label), ['Corteva / Pioneer', 'Limagrain', '— без селекционер'])
  const a = byBr.children[1].children[0].children[0]
  assert.deepEqual([a.label, a.n, a.order.packs, a.value], ['A', 3, 4, 400])        // 3 (Б1: 2,4→3) + 1 (Б2: 0,3→1), не ceil(2,7)=3
  assert.deepEqual(byBr.order, byBase.order)
  assert.equal(byBr.value, byBase.value)
  const withBase = buildSeedRecapByBreeder(rows, prices, true)
  assert.deepEqual(withBase.children[1].children.map((b) => [b.label, b.order.packs]), [['Б1', 3], ['Б2', 1]])
  assert.deepEqual(withBase.order, byBase.order)
})

test('A.I.R.: етикет и в списъка на технологиите', async () => {
  const m = await import('./seedtech.ts')
  assert.equal(m.herbLabel('AIR'), 'A.I.R.')
  assert.ok(m.HERB_TECHS.includes('AIR'))
})
