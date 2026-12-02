// Технология на хибрида (тип масло, хербицидна технология) и планирана технология на БЗС.
// Разпознаването от името е същото като SQL функцията app.guess_variety_tech (миграция variety_technology).
// Без React и без Supabase – за да се тества с node --test.

export type OilType = 'Lin' | 'HO'
export type HerbTech = 'CLP' | 'CL' | 'SX' | 'CONV'
export const OIL_TYPES: OilType[] = ['Lin', 'HO']
export const HERB_TECHS: HerbTech[] = ['CLP', 'CL', 'SX', 'CONV']
export const HERB_LABEL: Record<HerbTech, string> = { CLP: 'CLP', CL: 'CL', SX: 'SX', CONV: 'Конвенционален' }
export const herbLabel = (h: string | null | undefined) => (h ? HERB_LABEL[h as HerbTech] ?? h : null)

/** Само слънчогледът има автоматично разпознаване; за другите култури полетата се попълват ръчно. */
export const isSunflower = (cropName: string | null | undefined) => (cropName ?? '').trim().toUpperCase() === 'СЛЪНЧОГЛЕД'

// отделна дума: преди и след нея няма буква или цифра (латиница или кирилица)
const word = (alts: string) => new RegExp(`(^|[^0-9A-Za-zА-Яа-яЁё])(${alts})(?=$|[^0-9A-Za-zА-Яа-яЁё])`, 'i')
const RE_HO = word('HO')
const RE_CLP = word('CLP|CPL')
const RE_CL = word('CL')
const RE_SX = word('SX|EXP|HTS|SU|SH')
const RE_EXPRESS = /express/i
const RE_CLEARFIELD_PLUS = /clearfield\s*plus/i
// Pioneer: P64 HE… = HO + Express, P64 LE… = Lin + Express, P64 LP… = Lin + Clearfield Plus
const RE_PIONEER = /^\s*P\s*64\s*(HE|LE|LP)/i

/** „HO / SX“, „Lin / CLP“, „HO“ от колоната technology на сорта. */
export function parseTechnology(t: string | null | undefined): { oil: OilType | null; herb: HerbTech | null } {
  const [a, b] = (t ?? '').split('/').map((x) => x.trim().toUpperCase())
  const oil: OilType | null = a === 'HO' ? 'HO' : a === 'LIN' ? 'Lin' : null
  const herb: HerbTech | null = b === 'CLP' || b === 'CL' || b === 'SX' ? b
    : b && (b.startsWith('CONV') || b.startsWith('КОНВ')) ? 'CONV' : null
  return { oil, herb }
}

/** Тип масло и хербицидна технология на сорт: попълнената колона technology е с предимство, после правилата по името. */
export function guessVarietyTech(cropName: string | null | undefined, name: string, technology?: string | null): { oil_type: OilType | null; herbicide_tech: HerbTech | null } {
  if (!isSunflower(cropName)) return { oil_type: null, herbicide_tech: null }
  const t = parseTechnology(technology)
  const pio = RE_PIONEER.exec(name)?.[1]?.toUpperCase()
  const oil: OilType = t.oil ?? (RE_HO.test(name) || pio === 'HE' ? 'HO' : 'Lin')
  const herb: HerbTech = t.herb ?? (
    RE_CLP.test(name) || RE_CLEARFIELD_PLUS.test(name) || pio === 'LP' ? 'CLP'
      : RE_CL.test(name) ? 'CL'
        : RE_SX.test(name) || RE_EXPRESS.test(name) || pio === 'HE' || pio === 'LE' ? 'SX'
          : 'CONV')
  return { oil_type: oil, herbicide_tech: herb }
}

/** Планирана технология срещу типа масло на назначения хибрид. */
export type PlanMatch = 'none' | 'ok' | 'mismatch' | 'unknown'
export function planMatch(planned: string | null | undefined, hybridOil: string | null | undefined): PlanMatch {
  if (!planned) return 'none'
  if (!hybridOil) return 'unknown'
  return planned === hybridOil ? 'ok' : 'mismatch'
}
/** Няколко хибрида на едно БЗС: разминаване, ако поне един не отговаря. */
export function planMatchAll(planned: string | null | undefined, oils: (string | null | undefined)[]): PlanMatch {
  if (!planned || oils.length === 0) return 'none'
  const ms = oils.map((o) => planMatch(planned, o))
  return ms.includes('mismatch') ? 'mismatch' : ms.includes('unknown') ? 'unknown' : 'ok'
}

/** Хибридите със същия тип масло като плана – първи (запазва подредбата вътре в групите). */
export function sortForPlan<T extends { oil_type?: string | null }>(items: T[], planned: string | null | undefined): { match: T[]; rest: T[] } {
  if (!planned) return { match: [], rest: items }
  return { match: items.filter((v) => v.oil_type === planned), rest: items.filter((v) => v.oil_type !== planned) }
}

/** Технология от импортния файл: Lin / HO (и обичайните изписвания); '' = няма; null = непозната стойност. */
export function parseOilType(raw: string | null | undefined): OilType | '' | null {
  const s = (raw ?? '').toLowerCase().replace(/[\s.\-_]/g, '')
  if (s === '') return ''
  if (['lin', 'linoleic', 'линолов', 'линолеинов', 'лин', 'l'].includes(s)) return 'Lin'
  if (['ho', 'higholeic', 'високоолеинов', 'олеинов', 'во', 'h'].includes(s)) return 'HO'
  return null
}
