// Червен маркер и удебелен ред в Excel. Пускане: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildXlsxBook, bold, red } from './xlsx.ts'

test('xlsx: червен маркер (s=2) и удебелен ред (s=1); празната клетка остава празна', () => {
  const bytes = buildXlsxBook([{ name: 'Заявка', headers: ['А', 'Б', 'В'], rows: [[red('липсват данни'), bold(12.5), null]] }])
  const text = new TextDecoder().decode(bytes)
  assert.match(text, /<c r="A2" s="2" t="inlineStr"><is><t xml:space="preserve">липсват данни<\/t><\/is><\/c>/)
  assert.match(text, /<c r="B2" s="1"><v>12.5<\/v><\/c>/)
  assert.doesNotMatch(text, /r="C2"/)
  assert.match(text, /<cellXfs count="3">/)
})

test('xlsx: два заглавни реда, обединени клетки, заковани колони', () => {
  const bytes = buildXlsxBook([{ name: 'Pivot', headRows: [['Култура', 'Площ', 'Основно', '']], headers: ['', '', 'АМФОС (т)', 'КАН (т)'],
    rows: [['ПШЕНИЦА', 100, 2.5, null]], merges: ['A1:A2', 'B1:B2', 'C1:D1'], freezeCols: 2 }])
  const xml = new TextDecoder().decode(bytes)
  assert.match(xml, /<pane xSplit="2" ySplit="2" topLeftCell="C3"/)
  assert.match(xml, /<mergeCells count="3"><mergeCell ref="A1:A2"\/><mergeCell ref="B1:B2"\/><mergeCell ref="C1:D1"\/><\/mergeCells>/)
  assert.match(xml, /<autoFilter ref="A2:D3"\/><mergeCells/)          // autoFilter преди mergeCells (ред по схемата)
  assert.match(xml, /<c r="C2" s="1" t="inlineStr"><is><t xml:space="preserve">АМФОС \(т\)<\/t>/)   // и вторият ред е заглавен
  assert.match(xml, /<c r="C3"><v>2.5<\/v><\/c>/)                     // числото – като число
})

test('xlsx: групиране на редовете (outline), сумата над детайлите', () => {
  const xml = new TextDecoder().decode(buildXlsxBook([{ name: 'Г', headers: ['Група', 'т'], rows: [['Сливо поле', 3], ['  Пшеница', 2], ['  Рапица', 1], ['Общо', 3]], rowLevels: [0, 1, 1, 0] }]))
  assert.match(xml, /<sheetPr><outlinePr summaryBelow="0"\/><\/sheetPr><sheetViews>/)
  assert.match(xml, /<\/sheetViews><sheetFormatPr defaultRowHeight="15" outlineLevelRow="1"\/><cols>/)
  assert.match(xml, /<row r="2">/)
  assert.match(xml, /<row r="3" outlineLevel="1">/)
  assert.match(xml, /<row r="5">/)
  const plain = new TextDecoder().decode(buildXlsxBook([{ name: 'Б', headers: ['А'], rows: [[1]] }]))
  assert.doesNotMatch(plain, /outline/)
})
