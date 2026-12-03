// Технология на хибрида (тип масло, хербицидна технология) и планирана технология на БЗС.
// Разпознаването от името е същото като SQL функцията app.guess_variety_tech (миграция variety_technology).
// Без React и без Supabase – за да се тества с node --test.

export type OilType = 'Lin' | 'HO'
export type HerbTech = 'CLP' | 'CL' | 'SX' | 'CONV' | 'AIR'
export const OIL_TYPES: OilType[] = ['Lin', 'HO']
export const HERB_TECHS: HerbTech[] = ['CLP', 'CL', 'SX', 'CONV', 'AIR']
export const HERB_LABEL: Record<HerbTech, string> = { CLP: 'CLP', CL: 'CL', SX: 'SX', CONV: 'Конвенционален', AIR: 'A.I.R.' }
export const herbLabel = (h: string | null | undefined) => (h ? HERB_LABEL[h as HerbTech] ?? h : null)

/** Само слънчогледът има автоматично разпознаване; за другите култури полетата се попълват ръчно. */
export const isSunflower = (cropName: string | null | undefined) => (cropName ?? '').trim().toUpperCase() === 'СЛЪНЧОГЛЕД'

// отделна дума: преди и след нея няма буква или цифра (латиница или кирилица)
const word = (alts: string) => new RegExp(`(^|[^0-9A-Za-zА-Яа-яЁё])(${alts})(?=$|[^0-9A-Za-zА-Яа-яЁё])`, 'i')
const RE_HO = word('HO')
const RE_CLP = word('CLP|CPL') // „CPL“ е честа грешка за CLP
const RE_CL = word('CL')
const RE_SX = word('SX|SU|HTS|EXP')
const RE_EXPRESS = /express/i
const RE_CLEARFIELD_PLUS = /clearfield\s*plus/i

/** „HO / SX“, „Lin / CLP“, „HO“ от колоната technology на сорта. */
export function parseTechnology(t: string | null | undefined): { oil: OilType | null; herb: HerbTech | null } {
  const [a, b] = (t ?? '').split('/').map((x) => x.trim().toUpperCase())
  const oil: OilType | null = a === 'HO' ? 'HO' : a === 'LIN' ? 'Lin' : null
  const herb: HerbTech | null = b === 'CLP' || b === 'CL' || b === 'SX' ? b
    : b && (b.startsWith('CONV') || b.startsWith('КОНВ')) ? 'CONV' : null
  return { oil, herb }
}

/** Тип масло и хербицидна технология на сорт – само по ясни правила, без предположения:
 *  попълнената колона technology е с предимство; после в името: HO → HO; CLP / CPL / Clearfield Plus → CLP; CL → CL;
 *  SX / SU / HTS / EXP / Express → SX; иначе празно (попълва се ръчно). Lin не се извежда от името. */
export function guessVarietyTech(cropName: string | null | undefined, name: string, technology?: string | null): { oil_type: OilType | null; herbicide_tech: HerbTech | null } {
  if (!isSunflower(cropName)) return { oil_type: null, herbicide_tech: null }
  const t = parseTechnology(technology)
  const oil: OilType | null = t.oil ?? (RE_HO.test(name) ? 'HO' : null)
  const herb: HerbTech | null = t.herb ?? (
    RE_CLP.test(name) || RE_CLEARFIELD_PLUS.test(name) ? 'CLP'
      : RE_CL.test(name) ? 'CL'
        : RE_SX.test(name) || RE_EXPRESS.test(name) ? 'SX'
          : null)
  return { oil_type: oil, herbicide_tech: herb }
}

/** Селекционер: старият текст в variety.breeder (по псевдонимите) → префикс в името → празно. Същото като app.guess_breeder. */
export type Breeder = { breeder_id: number; name: string; short_name?: string | null; prefixes: string[]; aliases: string[]; is_active?: boolean }
export function guessBreeder(breederText: string | null | undefined, name: string, breeders: Breeder[]): number | null {
  const t = (breederText ?? '').trim().toUpperCase()
  if (t) {
    const b = [...breeders].sort((x, y) => x.breeder_id - y.breeder_id).find((x) => x.aliases.some((a) => a.trim().toUpperCase() === t))
    if (b) return b.breeder_id
  }
  const n = name.trim().toUpperCase()
  const hits = breeders.filter((b) => b.is_active !== false).flatMap((b) => b.prefixes.map((px) => ({ b, px: px.toUpperCase() })))
    .filter(({ px }) => n.startsWith(px) && (/[0-9]$/.test(px) || !/[A-ZА-ЯЁ]/i.test(n.charAt(px.length))))
    .sort((x, y) => y.px.length - x.px.length || x.b.breeder_id - y.b.breeder_id)
  return hits[0]?.b.breeder_id ?? null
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
