// Торове → Рекапитулация „По култури и етапи“: култури × (етап → продукт), накрая „Общо“ (т, л, EUR, EUR/дка).
// Данни без нов изглед: v_fert_cost (количества по ред от плана), v_planting_context (засята площ),
// fertilization_stage (ред на етапите), v_product_price_effective с is_preferred (само избраната оферта).
// Логиката е в lib/fertpivot.ts (тестове в fertpivot.test.ts).
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { WideTableContainer } from '../lib/WideTable'
import { DensityToggle } from '../lib/density'
import { supabase } from '../lib/supabase'
import { cropColor, cropLabel, fmtDka } from '../lib/format'
import { bold, colName, downloadXlsxBook, red, type Cell, type Plain } from '../lib/xlsx'
import { useTable } from '../lib/tablehead'
import type { ColDef } from '../lib/tablefilter'
import {
  buildPivot, cellValue, eurPerDa, fertCost, fmtEur, fmtPerDa, fmtQty, round,
  type FertLine, type Mode, type PivotCell, type PivotCol, type PivotRow, type SelPrice, type Stage,
} from '../lib/fertpivot'
import { FileSpreadsheet } from 'lucide-react'

type Season = { season_id: number; label: string; is_current: boolean }
const PAGE = 1000
const MODES: { key: Mode; label: string }[] = [
  { key: 'qty', label: 'Количество' }, { key: 'eur', label: 'EUR' }, { key: 'perda', label: 'кг или л на дка' },
]
const MODE_KEY = 'cp.fertPivot.mode'

async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const all: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as T[]
    all.push(...rows)
    if (rows.length < PAGE) break
  }
  return all
}

const COLS: ColDef<FertLine>[] = [
  { key: 'crop', label: 'Култура', kind: 'text', get: (r) => r.crop, fmt: cropLabel },
  { key: 'company', label: 'Фирма', kind: 'text', get: (r) => r.company || null },
  { key: 'base', label: 'Стопанска база', kind: 'text', get: (r) => r.base || null },
]
const unitOf = (c: PivotCol, mode: Mode) => (mode === 'eur' ? 'EUR' : mode === 'perda' ? (c.liquid ? 'л/дка' : 'кг/дка') : c.liquid ? 'л' : 'т')

export default function FertRecapPivot({ tabs }: { tabs: ReactNode }) {
  const [seasons, setSeasons] = useState<Season[]>([])
  const [seasonId, setSeasonId] = useState<number | null>(null)
  const [lines, setLines] = useState<FertLine[]>([])
  const [stages, setStages] = useState<Stage[]>([])
  const [areas, setAreas] = useState<Map<string, number>>(new Map())
  const [priced, setPriced] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [mode, setModeState] = useState<Mode>(() => {
    try { const v = localStorage.getItem(MODE_KEY); return v === 'eur' || v === 'perda' ? v : 'qty' } catch { return 'qty' }
  })
  const setMode = (m: Mode) => { setModeState(m); try { localStorage.setItem(MODE_KEY, m) } catch { /* само за сесията */ } }

  useEffect(() => {
    let off = false
    supabase.from('season').select('season_id,label,is_current').order('year_end', { ascending: false }).then((r: { data: Season[] | null; error: { message: string } | null }) => {
      if (off) return
      if (r.error) return setError(r.error.message)
      const list = r.data ?? []
      setSeasons(list); setSeasonId((c) => c ?? list.find((x) => x.is_current)?.season_id ?? list[0]?.season_id ?? null)
    })
    return () => { off = true }
  }, [])

  useEffect(() => {
    if (seasonId == null) return
    let off = false
    setLoading(true)
    ;(async () => {
      try {
        const [st, raw, ctx, pr] = await Promise.all([
          supabase.from('fertilization_stage').select('stage_id,name_bg,sort_order'),
          fetchAll<Record<string, unknown>>((f, t) => supabase.from('v_fert_cost')
            .select('line_id,planting_id,crop_name,company_name,farm_base_name,stage_id,product_id,product_name,form,treated_area_da,quantity_native,quantity_kg,quantity_t')
            .eq('season_id', seasonId).order('line_id').range(f, t)),
          fetchAll<{ planting_id: string; planted_area_da: number | null }>((f, t) => supabase.from('v_planting_context')
            .select('planting_id,planted_area_da').eq('season_id', seasonId).order('planting_id').range(f, t)),
          // само избраната оферта (основна); без нея – без цена, без резервна най-ниска
          fetchAll<{ fertilizer_product_id: string; price: number; price_unit: 't' | 'kg' | 'l' }>((f, t) => supabase.from('v_product_price_effective')
            .select('fertilizer_product_id,price,price_unit').eq('season_id', seasonId).eq('is_preferred', true)
            .not('fertilizer_product_id', 'is', null).order('offer_line_id').range(f, t)),
        ])
        if (st.error) throw new Error(st.error.message)
        const prices = new Map<string, SelPrice>(pr.map((p) => [String(p.fertilizer_product_id), { price: Number(p.price), unit: p.price_unit }]))
        const out: FertLine[] = raw.map((x) => {
          const q = { qtyT: Number(x.quantity_t ?? 0), qtyKg: Number(x.quantity_kg ?? 0), qtyNative: Number(x.quantity_native ?? 0), liquid: x.form === 'liquid' }
          return {
            plantingId: String(x.planting_id), crop: String(x.crop_name ?? ''), company: String(x.company_name ?? ''), base: String(x.farm_base_name ?? ''),
            stageId: Number(x.stage_id), productId: String(x.product_id), product: String(x.product_name ?? '?'),
            ...q, treated: Number(x.treated_area_da ?? 0), cost: fertCost(q, prices.get(String(x.product_id))),
          }
        })
        if (off) return
        setStages(((st.data ?? []) as { stage_id: number; name_bg: string; sort_order: number }[]).map((s) => ({ id: s.stage_id, name: s.name_bg, order: s.sort_order })))
        setAreas(new Map(ctx.map((c) => [String(c.planting_id), Number(c.planted_area_da ?? 0)])))
        setPriced(prices.size)
        setLines(out); setError(null)
      } catch (e) {
        if (!off) setError((e as Error).message)
      }
      if (!off) setLoading(false)
    })()
    return () => { off = true }
  }, [seasonId])

  const tbl = useTable('recap.fert.pivot', COLS, lines)
  const sortDesc = tbl.state.sort?.key === 'crop' && tbl.state.sort.dir === 'desc'
  const pv = useMemo(() => buildPivot(tbl.view, stages, (id) => areas.get(id),
    (a, b) => (sortDesc ? -1 : 1) * cropLabel(a).localeCompare(cropLabel(b), 'bg')), [tbl.view, stages, areas, sortDesc])
  const seasonLabel = seasons.find((s) => s.season_id === seasonId)?.label ?? ''
  const nCols = 2 + pv.cols.length + 4

  const noPriceMark = (n: number, partial = false) => (
    <span className="chip warn pv-np" title={`${n} ${n === 1 ? 'ред' : 'реда'} без избрана оферта – не ${partial ? 'са' : 'е'} в сумата`}>{partial ? 'непълна' : 'без цена'}</span>
  )
  const cellNode = (c: PivotCell | undefined, col: PivotCol): ReactNode => {
    if (!c) return <span className="empty">—</span>
    if (mode === 'eur') {
      if (c.cost === 0 && c.missing > 0) return noPriceMark(c.missing)
      return <>{fmtEur(c.cost)}{c.missing > 0 && <> {noPriceMark(c.missing, true)}</>}</>
    }
    const v = cellValue(c, col.liquid, mode)
    if (v == null) return <span className="empty">—</span>
    return mode === 'qty' ? fmtQty(v, col.liquid) : fmtPerDa(v, col.liquid)
  }
  const totalCells = (r: PivotRow) => {
    const epd = eurPerDa(r)
    return (
      <>
        <td className="num pv-tot pv-tot-first">{r.hasT ? fmtQty(r.t, false) : <span className="empty">—</span>}</td>
        <td className="num pv-tot">{r.hasL ? fmtQty(r.l, true) : <span className="empty">—</span>}</td>
        <td className="num pv-tot">{r.cost === 0 && r.missing > 0 ? noPriceMark(r.missing) : <>{fmtEur(r.cost)}{r.missing > 0 && <> {noPriceMark(r.missing, true)}</>}</>}</td>
        <td className="num pv-tot" title={epd != null && r.missing > 0 ? 'Непълна – без редовете без избрана оферта' : undefined}>{epd != null ? fmtEur(epd) : <span className="empty">—</span>}</td>
      </>
    )
  }

  function exportXlsx() {
    const modeText = MODES.find((m) => m.key === mode)?.label ?? ''
    const top: Cell[] = ['Култура', 'Площ, дка']
    const head: string[] = ['', '']
    const merges = ['A1:A2', 'B1:B2']
    let c = 2
    for (const g of pv.groups) {
      top.push(g.stage.name, ...Array(g.cols.length - 1).fill(''))
      if (g.cols.length > 1) merges.push(`${colName(c)}1:${colName(c + g.cols.length - 1)}1`)
      for (const col of g.cols) head.push(`${col.product} (${unitOf(col, mode)})`)
      c += g.cols.length
    }
    top.push('Общо', '', '', '')
    merges.push(`${colName(c)}1:${colName(c + 3)}1`)
    head.push('т', 'л', 'EUR', 'EUR/дка')
    const line = (r: PivotRow, isTotal: boolean): Cell[] => {
      const wrap = (v: Cell): Cell => (isTotal && (v == null || typeof v !== 'object') ? bold(v as Plain) : v)
      const vals: Cell[] = [isTotal ? (tbl.active ? 'Общо (филтрирано)' : 'Общо') : cropLabel(r.crop), round(r.area, 2)]
      for (const col of pv.cols) {
        const cell = r.cells.get(col.key)
        const v = cellValue(cell, col.liquid, mode)
        vals.push(mode === 'eur' && cell && v == null ? red('без цена') : v)
      }
      vals.push(r.hasT ? round(r.t, 1) : null, r.hasL ? round(r.l, 0) : null,
        r.cost === 0 && r.missing > 0 ? red('без цена') : round(r.cost, 2), eurPerDa(r))
      return vals.map(wrap)
    }
    const rows = [...pv.rows.map((r) => line(r, false)), line(pv.total, true)]
    downloadXlsxBook(`Рекапитулация_торове_култури_етапи_${seasonLabel.replace('/', '-')}.xlsx`, [{
      name: `Култури и етапи (${modeText})`, headRows: [top], headers: head, rows, merges, freezeCols: 2,
    }])
  }

  const missingTotal = pv.total.missing
  return (
    <>
      <div className="page-head">
        <h1>Рекапитулация · торове</h1>
        <span className="muted page-sum">{loading ? 'Зареждане…' : `сезон ${seasonLabel} · ${pv.rows.length} култури · ${fmtDka(pv.total.area)} дка с план · ${pv.cols.length} продукта в ${pv.groups.length} етапа`}</span>
      </div>
      {tabs}
      {error && <div className="banner err" role="alert">Грешка при зареждане: {error}</div>}
      {!loading && missingTotal > 0 && (
        <div className="banner" role="status">
          {missingTotal} {missingTotal === 1 ? 'ред' : 'реда'} от плана нямат избрана оферта{priced === 0 ? ' (за сезона още няма избрани оферти за торове)' : ''} – стойността им не е в EUR. Избери оферта в Торове → Оферти.
        </div>
      )}

      <div className="filters toolbar">
        <label className="field"><span className="field-lbl">Сезон</span>
          <select className="input" aria-label="Сезон" value={seasonId ?? ''} onChange={(e) => setSeasonId(Number(e.target.value))}>
            {seasons.map((s) => <option key={s.season_id} value={s.season_id}>{s.label}{s.is_current ? ' (текущ)' : ''}</option>)}
          </select>
        </label>
        <span className="pv-filt" title="Филтър по фирма">{tbl.head('company')}</span>
        <span className="pv-filt" title="Филтър по стопанска база">{tbl.head('base')}</span>
        {tbl.clearBtn}
        <span className="density pv-mode" role="group" aria-label="Стойност в клетките">
          {MODES.map((m) => <button key={m.key} type="button" className={mode === m.key ? 'on' : undefined} aria-pressed={mode === m.key} onClick={() => setMode(m.key)}>{m.label}</button>)}
        </span>
        <DensityToggle />
        <button className="btn outline btn-ic" onClick={exportXlsx} disabled={pv.rows.length === 0} title="Експорт в Excel" aria-label="Експорт в Excel">
          <FileSpreadsheet size={16} aria-hidden="true" /><span className="btn-text">Excel</span>
        </button>
      </div>

      <WideTableContainer bottomGap={40}>
        <table className="grid pv">
          <thead>
            <tr className="pv-h1">
              <th aria-hidden="true" />
              <th aria-hidden="true" />
              {pv.groups.map((g) => <th key={g.stage.id} colSpan={g.cols.length} className="th-group pv-stage">{g.stage.name}</th>)}
              <th colSpan={4} className="th-group pv-stage pv-tot-first">Общо</th>
            </tr>
            <tr className="pv-h2">
              <th>{tbl.head('crop')}</th>
              <th className="num" title="Засятата площ на БЗС с план за торене">Площ, дка</th>
              {pv.cols.map((c, i) => (
                <th key={c.key} className={`num${i === 0 || pv.cols[i - 1].stageId !== c.stageId ? ' pv-first' : ''}`} title={`${c.product} – ${unitOf(c, mode)}`}>
                  <span className="pv-prod">{c.product}</span> <span className="pv-unit">{unitOf(c, mode)}</span>
                </th>
              ))}
              <th className="num pv-tot pv-tot-first">т</th><th className="num pv-tot">л</th><th className="num pv-tot">EUR</th><th className="num pv-tot">EUR/дка</th>
            </tr>
          </thead>
          <tbody>
            {pv.rows.map((r) => (
              <tr key={r.crop}>
                <td><span className="crop crop-main"><span className="dot" style={{ background: cropColor(r.crop) }} />{cropLabel(r.crop)}</span></td>
                <td className="num">{fmtDka(r.area)}</td>
                {pv.cols.map((c, i) => (
                  <td key={c.key} className={`num${i === 0 || pv.cols[i - 1].stageId !== c.stageId ? ' pv-first' : ''}`}>{cellNode(r.cells.get(c.key), c)}</td>
                ))}
                {totalCells(r)}
              </tr>
            ))}
            {!loading && lines.length === 0 && <tr><td colSpan={nCols} className="empty">Още няма план за торене за този сезон.</td></tr>}
            {!loading && lines.length > 0 && pv.rows.length === 0 && <tr><td colSpan={nCols} className="empty">Няма редове по избраните филтри.</td></tr>}
          </tbody>
          {pv.rows.length > 0 && (
            <tfoot>
              <tr className="pv-total">
                <td>{tbl.active ? 'Общо (филтрирано)' : 'Общо'}</td>
                <td className="num">{fmtDka(pv.total.area)}</td>
                {pv.cols.map((c, i) => (
                  <td key={c.key} className={`num${i === 0 || pv.cols[i - 1].stageId !== c.stageId ? ' pv-first' : ''}`}>{cellNode(pv.total.cells.get(c.key), c)}</td>
                ))}
                {totalCells(pv.total)}
              </tr>
            </tfoot>
          )}
        </table>
      </WideTableContainer>
      <p className="muted" style={{ fontSize: 13, margin: 0 }}>
        Площ = засятата площ на БЗС с план за торене. Количеството е в мерната единица на продукта: твърди – т (1 знак), течни – л. т и л не се събират.
        EUR – само по избраната оферта (Торове → Оферти); без нея – „без цена“, не 0. „кг или л на дка“ = количеството ÷ третираната площ.
      </p>
    </>
  )
}
