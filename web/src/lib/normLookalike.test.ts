// Изравняване на латински/кирилски двойници, търсене и разпознаване по име. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hasMixedScript, matchByName, normLookalike, searchProducts } from './normLookalike.ts'

const P = (id: string, name: string, sub = '') => ({ id, name, sub })
const PRODS = [
  P('1', 'РАНМАН TОП', 'циазофамид'), // латинско T в базата (както в регистъра)
  P('2', 'ПРОТЕНДО 300 EK', 'тебуконазол'),
  P('3', 'ПРОТИОСТАР', 'протиоконазол'),
  P('4', 'БЕЛКАР', 'халауксифен-метил + пиклорам'),
  P('5', 'Prosaro 250 EC', 'протиоконазол + тебуконазол'),
  P('6', 'РЕВИСТАР XL', 'мефентрифлуконазол'),
]

test('normLookalike: латинските двойници → кирилица, главни, интервали', () => {
  assert.equal(normLookalike('  ранман   TОП '), 'РАНМАН ТОП')
  assert.equal(normLookalike('ABCEHKMOPTX'), 'АВСЕНКМОРТХ')
  assert.equal(normLookalike('abcehkmoptx'), 'АВСЕНКМОРТХ')
  assert.equal(normLookalike('P'), 'Р') // латинско P е Р, не П
  assert.equal(normLookalike('Prosaro'), 'РRОSАRО')
  assert.equal(normLookalike(null), '')
})

test('hasMixedScript', () => {
  assert.equal(hasMixedScript('РАНМАН TОП'), true)
  assert.equal(hasMixedScript('РАНМАН ТОП'), false)
  assert.equal(hasMixedScript('Prosaro'), false)
})

test('търсене: кирилица намира име с латински двойник и обратно', () => {
  assert.deepEqual(searchProducts(PRODS, 'ранман топ').items.map((p) => p.id), ['1'])
  assert.deepEqual(searchProducts(PRODS, 'топ').items.map((p) => p.id), ['1'])
  assert.deepEqual(searchProducts(PRODS, 'ЕК').items.map((p) => p.id), ['2']) // EK латиница в базата
  assert.deepEqual(searchProducts(PRODS, 'xl').items.map((p) => p.id), ['6']) // латиница в търсенето, X → Х и в двете
})

test('търсене: първо започващите, после съдържащите; празно → първите по азбучен ред; total', () => {
  const r = searchProducts(PRODS, 'про')
  assert.deepEqual(r.items.map((p) => p.id), ['2', '3'])
  assert.equal(r.total, 2)
  const s = searchProducts(PRODS, 'стар')
  assert.deepEqual(s.items.map((p) => p.id), ['3', '6'])
  const e = searchProducts(PRODS, '', 3)
  assert.equal(e.items.length, 3); assert.equal(e.total, 6)
  assert.equal(e.items[0].name, 'БЕЛКАР') // bg collator: кирилица преди латиница
  const lim = searchProducts(PRODS, 'а', 2)
  assert.equal(lim.items.length, 2); assert.ok(lim.total > 2)
})

test('търсене по активно вещество само при withSub (ПРЗ)', () => {
  assert.deepEqual(searchProducts(PRODS, 'тебуконазол').items.map((p) => p.id), [])
  assert.deepEqual(searchProducts(PRODS, 'тебуконазол', 50, true).items.map((p) => p.id).sort(), ['2', '5'])
})

test('разпознаване по име: точно, единствено начало, двусмислено, няма', () => {
  assert.deepEqual(matchByName(PRODS, 'ранман топ'), { kind: 'exact', item: PRODS[0] })
  assert.deepEqual(matchByName(PRODS, 'ПРОТЕНДО 300 ЕК'), { kind: 'exact', item: PRODS[1] })
  assert.deepEqual(matchByName(PRODS, 'белк'), { kind: 'prefix', item: PRODS[3] })
  const a = matchByName(PRODS, 'прот')
  assert.equal(a.kind, 'ambiguous')
  assert.equal(matchByName(PRODS, 'няма такъв').kind, 'none')
  assert.equal(matchByName(PRODS, '  ').kind, 'none')
})
