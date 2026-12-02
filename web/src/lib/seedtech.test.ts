// Технология на хибрида и планирана технология на БЗС. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { guessVarietyTech, parseOilType, parseTechnology, planMatch, planMatchAll, sortForPlan } from './seedtech.ts'
import { buildSeedRecap, oilSubtotals, orderLines, type RecapInput } from './seedrecap.ts'

const SF = 'СЛЪНЧОГЛЕД'
const g = (name: string, technology?: string | null) => {
  const r = guessVarietyTech(SF, name, technology)
  return `${r.oil_type}/${r.herbicide_tech}`
}

test('разпознаване от името – примерите от заданието', () => {
  assert.equal(g('LG 50.540 CLP HO'), 'HO/CLP')
  assert.equal(g('LG 50.479 SX'), 'Lin/SX')
  assert.equal(g('СИ Капричио AR HO'), 'HO/CONV')
  // в базата е „Lin / SX“: LE при Pioneer е Express
  assert.equal(g('P64 LE 162+Артемид'), 'Lin/SX')
  assert.equal(g('P64 LE 162+Артемид', 'Lin / SX'), 'Lin/SX')
})

test('разпознаване: Pioneer HE / LE / LP, със и без интервали', () => {
  assert.equal(g('P64 HE188'), 'HO/SX')
  assert.equal(g('P 64 HE 133'), 'HO/SX')
  assert.equal(g('P64LE136'), 'Lin/SX')
  assert.equal(g('P64LP130'), 'Lin/CLP')
  assert.equal(g('P64LP170 Clearfield Plus'), 'Lin/CLP')
})

test('разпознаване: CLP / CPL / CL / Express / EXP / HTS / SU / SH', () => {
  assert.equal(g('АКОРДИС CPL'), 'Lin/CLP')
  assert.equal(g('Оазис CLP'), 'Lin/CLP')
  assert.equal(g('DELICIO CLP HO'), 'HO/CLP')
  assert.equal(g('Експерто CL VO'), 'Lin/CL') // VO не е признак – HO се задава ръчно
  assert.equal(g('Субео Exp VO'), 'Lin/SX')
  assert.equal(g('СУМИКО HTS'), 'Lin/SX')
  assert.equal(g('ЕС ЦЕЙЛОН SU'), 'Lin/SX')
  assert.equal(g('LG 50.459 SH HO'), 'HO/SX')
  assert.equal(g('Some Express hybrid'), 'Lin/SX')
  assert.equal(g('ТАЛЕНТО'), 'Lin/CONV')
  assert.equal(g('LID 50.53'), 'Lin/CONV')
})

test('отделна дума: HO/CL вътре в друга дума не се броят', () => {
  assert.equal(g('HORIZON 1'), 'Lin/CONV')
  assert.equal(g('CLAUDIO'), 'Lin/CONV')
  assert.equal(g('SUMIKO'), 'Lin/CONV')
})

test('колоната technology е с предимство; липсващата част идва от правилата', () => {
  assert.equal(g('СИ ДИЕГО CLP', 'HO / CLP'), 'HO/CLP')
  assert.equal(g('Сулиано HTS', 'HO / SX'), 'HO/SX')
  assert.equal(g('СИ Капричио AR HO', 'HO'), 'HO/CONV')
  assert.deepEqual(parseTechnology('Lin / CLP'), { oil: 'Lin', herb: 'CLP' })
  assert.deepEqual(parseTechnology('нещо'), { oil: null, herb: null })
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
