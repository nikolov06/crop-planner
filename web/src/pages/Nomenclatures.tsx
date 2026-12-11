import { useEffect, useMemo, useState } from 'react'
import { useTable } from '../lib/tablehead'
import type { ColDef } from '../lib/tablefilter'
import { supabase } from '../lib/supabase'
import { downloadXlsx, type Cell } from '../lib/xlsx'
import { herbLabel } from '../lib/seedtech'
import { mixText } from '../lib/soil'
import Users from './Users'
import { ChevronRight } from 'lucide-react'

type Col = { key: string; label: string; num?: boolean; bool?: boolean; /** знаци след десетичната запетая (bg-BG); без него – както е в базата */ dec?: number; /** дълъг текст – пренася се на редове, вместо да разпъва таблицата */ wrap?: boolean }
type Opt = { value: string; label: string }
type Fk = { table: string; id: string; select: string; order: string; label: (r: Record<string, unknown>) => string }
type Field = {
  key: string
  label: string
  type: 'text' | 'num' | 'bool' | 'date' | 'select' | 'fk' | 'array' | 'longtext'
  options?: Opt[]
  fk?: Fk
  required?: boolean
  def?: string | boolean
  lockOnEdit?: boolean // не се променя при редакция (напр. ръчно зададен ключ)
  hint?: string
  /** допустим обхват за числово поле (включително) */
  range?: [number, number]
}
type Nom = {
  id: string
  label: string
  table: string
  pk: string
  order: string
  cols: Col[]
  select?: string
  fields: Field[]
  orgScoped?: boolean // таблицата иска organization_id при добавяне
  nameOf: (r: Record<string, unknown>) => string
  beforeSave?: (p: Record<string, unknown>) => Record<string, unknown>
}

const BOOL_ACTIVE = (label = 'Активен'): Field => ({ key: 'is_active', label, type: 'bool', def: true })
const cropFk: Fk = { table: 'crop', id: 'crop_id', select: 'crop_id,name_bg', order: 'name_bg', label: (r) => String(r.name_bg) }

const NOMS: Nom[] = [
  { id: 'crop', label: 'Култури', table: 'crop', pk: 'crop_id', order: 'name_bg',
    cols: [
      { key: 'name_bg', label: 'Култура' }, { key: 'name_en', label: 'Англ.' }, { key: 'crop_group', label: 'Група' },
      { key: 'culture_code', label: 'Код' }, { key: 'short_name', label: 'Кратко' }, { key: 'seeding_method', label: 'Сеитба' },
      { key: 'rate_basis', label: 'Норма по' }, { key: 'order_unit', label: 'Ед. поръчка' }, { key: 'seed_overage_pct', label: '% Презастъпване', num: true, dec: 2 },
      { key: 'default_seeds_per_pack', label: 'Семена в торба', num: true } ],
    fields: [
      { key: 'name_bg', label: 'Култура', type: 'text', required: true }, { key: 'name_en', label: 'Англ. име', type: 'text' },
      { key: 'crop_group', label: 'Група', type: 'text' }, { key: 'culture_code', label: 'Код', type: 'text' },
      { key: 'short_name', label: 'Кратко име', type: 'text' },
      { key: 'seeding_method', label: 'Сеитба', type: 'select', hint: 'Празно = култура без сеитбено планиране. „Норма по“ се определя автоматично.',
        options: [{ value: 'solid', label: 'Плътна (solid)' }, { value: 'row', label: 'Редова (row)' }] },
      { key: 'order_unit', label: 'Единица за поръчка', type: 'select', options: [{ value: 'kg', label: 'кг' }, { value: 'packs', label: 'торби' }] },
      { key: 'default_seeds_per_pack', label: 'Семена в торба (по подразбиране)', type: 'num' },
      { key: 'seed_overage_pct', label: '% Презастъпване', type: 'num', hint: 'Добавя се към нуждата от семена за заявката (напр. 3 % житни, 1,5 % слънчоглед).' }, { key: 'rate_rounding_step', label: 'Стъпка на закръгляване', type: 'num' },
      BOOL_ACTIVE() ],
    nameOf: (r) => String(r.name_bg),
    beforeSave: (p) => {
      // правилата на таблицата: solid ⇒ germ_seeds_m2 + convert_to_kg; row ⇒ seeds_da; празно ⇒ всичко празно
      if (p.seeding_method === 'solid') return { ...p, rate_basis: 'germ_seeds_m2', convert_to_kg: true }
      if (p.seeding_method === 'row') return { ...p, rate_basis: 'seeds_da', convert_to_kg: false }
      return { ...p, rate_basis: null, convert_to_kg: false, order_unit: null }
    } },
  { id: 'variety', label: 'Сортове / хибриди', table: 'variety', pk: 'variety_id', order: 'name',
    cols: [
      { key: 'name', label: 'Сорт / хибрид' }, { key: 'crop(name_bg)', label: 'Култура' }, { key: 'breeder', label: 'Селекционер' },
      { key: 'seed_breeder(name)', label: 'Селекционер' }, { key: 'seed_hybrid_catalog(canonical_name)', label: 'Каталог' }, { key: 'technology', label: 'Технология' }, { key: 'oil_type', label: 'Тип масло' }, { key: 'herb_label', label: 'Херб. техн.' }, { key: 'tkw_g', label: 'Маса 1000 сем., г', num: true }, { key: 'germination_pct', label: 'Кълняемост, %', num: true }, { key: 'seeds_eff', label: 'Семена в торба', num: true }, { key: 'is_active', label: 'Активен', bool: true } ],
    select: '*, crop(name_bg, default_seeds_per_pack), seed_breeder(name), seed_hybrid_catalog(canonical_name)',
    fields: [
      { key: 'crop_id', label: 'Култура', type: 'fk', fk: cropFk, required: true }, { key: 'name', label: 'Сорт / хибрид', type: 'text', required: true },
      { key: 'breeder_id', label: 'Селекционер', type: 'fk', fk: { table: 'seed_breeder', id: 'breeder_id', select: 'breeder_id,name', order: 'name', label: (r) => String(r.name) },
        hint: 'Номенклатура „Селекционери“ (не е доставчик). При нов сорт с празно поле се попълва по префикса на името; непознат – празно.' },
      { key: 'catalog_hybrid_id', label: 'Хибрид от каталога', type: 'fk', fk: { table: 'seed_hybrid_catalog', id: 'hybrid_id', select: 'hybrid_id,canonical_name', order: 'canonical_name', label: (r) => String(r.canonical_name) },
        hint: 'Каталогът е първи източник за тип масло, херб. технология и селекционер. При нов сорт се съпоставя автоматично (точно име или проверен псевдоним).' },
      { key: 'breeder', label: 'Селекционер (стар текст)', type: 'text', hint: 'Свободен текст от вноса; ползва се само за първоначалното попълване.' },
      { key: 'technology', label: 'Технология', type: 'text' },
      { key: 'oil_type', label: 'Тип масло', type: 'select', options: [{ value: 'Lin', label: 'Lin (линолов)' }, { value: 'HO', label: 'HO (високоолеинов)' }],
        hint: 'Празно – неприложимо. При нов сорт слънчоглед с празни „Тип масло“ и „Херб. техн.“ се попълват автоматично от името (HO → HO, иначе Lin).' },
      { key: 'herbicide_tech', label: 'Херб. технология', type: 'select', options: [{ value: 'CLP', label: 'CLP' }, { value: 'CL', label: 'CL' }, { value: 'SX', label: 'SX (Express)' }, { value: 'CONV', label: 'Конвенционален' }, { value: 'AIR', label: 'A.I.R. (IMI/SU)' }],
        hint: 'Празно – неприложимо. Автоматично за нов сорт слънчоглед: CLP / CL / SX (Express, EXP, HTS) / иначе Конвенционален.' },
      { key: 'seeds_per_pack', label: 'Семена в торба', type: 'num', hint: 'Попълва се само ако се различава от стойността по подразбиране за културата.' },
      { key: 'tkw_g', label: 'Маса 1000 сем., г', type: 'num', hint: 'По подразбиране за сорта; партидата и БЗС могат да я сменят.' },
      { key: 'germination_pct', label: 'Кълняемост, %', type: 'num', hint: 'По подразбиране за сорта; партидата и БЗС могат да я сменят.' },
      BOOL_ACTIVE() ],
    nameOf: (r) => String(r.name) },
  { id: 'breeder', label: 'Селекционери', table: 'seed_breeder', pk: 'breeder_id', order: 'name',
    cols: [{ key: 'name', label: 'Селекционер' }, { key: 'short_name', label: 'Кратко име' }, { key: 'prefixes', label: 'Префикси' }, { key: 'aliases', label: 'Псевдоними' }, { key: 'is_active', label: 'Активен', bool: true }],
    fields: [{ key: 'name', label: 'Селекционер', type: 'text', required: true }, { key: 'short_name', label: 'Кратко име', type: 'text' },
      { key: 'prefixes', label: 'Префикси в името на сорта (разделени със запетая)', type: 'array', hint: 'Напр. LG или P64, PT. След префикса не следва буква (освен ако префиксът завършва на цифра).' },
      { key: 'aliases', label: 'Псевдоними (разделени със запетая)', type: 'array', hint: 'Стойности от стария текст „Селекционер“ на сорта, напр. Pioneer.' },
      BOOL_ACTIVE()],
    nameOf: (r) => String(r.name) },
  { id: 'soil_type', label: 'Типове почви', table: 'soil_type', pk: 'soil_type_id', order: 'soil_code',
    cols: [{ key: 'soil_code', label: 'Код', num: true }, { key: 'name_bg', label: 'Тип почва' }, { key: 'name_en', label: 'Англ.' }, { key: 'fao_code', label: 'FAO код' },
      { key: 'soil_texture_class(name_bg)', label: 'Механичен състав' }, { key: 'soil_depth_class(name_bg)', label: 'Дълбочина' }, { key: 'thickness_raw', label: 'Мощност (оригинал)' }, { key: 'is_active', label: 'Активен', bool: true }],
    select: '*, soil_texture_class(name_bg), soil_depth_class(name_bg)',
    fields: [{ key: 'soil_code', label: 'Код почва', type: 'num', required: true, lockOnEdit: true }, { key: 'name_bg', label: 'Тип почва', type: 'text', required: true },
      { key: 'name_en', label: 'Наименование (EN)', type: 'text' }, { key: 'fao_code', label: 'FAO код', type: 'text' },
      { key: 'texture_class_id', label: 'Механичен състав', type: 'fk', required: true, fk: { table: 'soil_texture_class', id: 'texture_class_id', select: 'texture_class_id,name_bg,sort_order', order: 'sort_order', label: (r) => String(r.name_bg) } },
      { key: 'depth_class_id', label: 'Дълбочина на профила', type: 'fk', required: true, fk: { table: 'soil_depth_class', id: 'depth_class_id', select: 'depth_class_id,name_bg,sort_order', order: 'sort_order', label: (r) => String(r.name_bg) } },
      { key: 'thickness_raw', label: 'Мощност (оригинал)', type: 'text', hint: 'Както е в картата: >50, 50-30, < 30.' }, BOOL_ACTIVE()],
    nameOf: (r) => `${r.soil_code} · ${r.name_bg}` },
  { id: 'soil_texture', label: 'Механичен състав', table: 'soil_texture_class', pk: 'texture_class_id', order: 'sort_order',
    cols: [{ key: 'name_bg', label: 'Механичен състав' }, { key: 'code', label: 'TEXTURE (картата)' }, { key: 'sort_order', label: 'Ред', num: true }, { key: 'is_active', label: 'Активен', bool: true }],
    fields: [{ key: 'name_bg', label: 'Механичен състав', type: 'text', required: true }, { key: 'code', label: 'TEXTURE в картата', type: 'text', required: true },
      { key: 'sort_order', label: 'Ред (от лек към тежък)', type: 'num', def: '0' }, BOOL_ACTIVE()],
    nameOf: (r) => String(r.name_bg) },
  { id: 'soil_depth', label: 'Дълбочина на почвения профил', table: 'soil_depth_class', pk: 'depth_class_id', order: 'sort_order',
    cols: [{ key: 'name_bg', label: 'Дълбочина' }, { key: 'code', label: 'Мощност (картата)' }, { key: 'sort_order', label: 'Ред', num: true }, { key: 'is_active', label: 'Активен', bool: true }],
    fields: [{ key: 'name_bg', label: 'Дълбочина', type: 'text', required: true }, { key: 'code', label: 'Мощност в картата', type: 'text', required: true },
      { key: 'sort_order', label: 'Ред', type: 'num', def: '0' }, BOOL_ACTIVE()],
    nameOf: (r) => String(r.name_bg) },
  { id: 'hybrid_catalog', label: 'Каталог на хибридите', table: 'seed_hybrid_catalog', pk: 'hybrid_id', order: 'canonical_name',
    cols: [{ key: 'canonical_name', label: 'Хибрид' }, { key: 'crop(name_bg)', label: 'Култура' }, { key: 'oil_type', label: 'Тип масло' }, { key: 'herb_label', label: 'Херб. техн.' },
      { key: 'seed_breeder(name)', label: 'Селекционер' }, { key: 'technology_label', label: 'Технология (производител)' }, { key: 'source_url', label: 'Източник' }, { key: 'checked_at', label: 'Проверено' }, { key: 'is_active', label: 'Активен', bool: true }],
    select: '*, crop(name_bg), seed_breeder(name)',
    fields: [{ key: 'hybrid_id', label: 'Код (напр. SF_P64LE162)', type: 'text', required: true, lockOnEdit: true },
      { key: 'canonical_name', label: 'Хибрид (каноничен)', type: 'text', required: true },
      { key: 'crop_id', label: 'Култура', type: 'fk', fk: cropFk, required: true },
      { key: 'oil_type', label: 'Тип масло', type: 'select', options: [{ value: 'Lin', label: 'Lin (линолов)' }, { value: 'HO', label: 'HO (високоолеинов)' }] },
      { key: 'herbicide_tech', label: 'Херб. технология', type: 'select', options: [{ value: 'CLP', label: 'CLP' }, { value: 'CL', label: 'CL' }, { value: 'SX', label: 'SX (Express)' }, { value: 'CONV', label: 'Конвенционален' }, { value: 'AIR', label: 'A.I.R. (IMI/SU)' }] },
      { key: 'breeder_id', label: 'Селекционер', type: 'fk', fk: { table: 'seed_breeder', id: 'breeder_id', select: 'breeder_id,name', order: 'name', label: (r) => String(r.name) } },
      { key: 'technology_label', label: 'Технология според производителя', type: 'text' },
      { key: 'source_url', label: 'Източник (URL)', type: 'text' }, { key: 'checked_at', label: 'Проверено на', type: 'date' },
      { key: 'evidence_note', label: 'Бележка', type: 'longtext' }, BOOL_ACTIVE()],
    nameOf: (r) => String(r.canonical_name) },
  { id: 'hybrid_alias', label: 'Псевдоними на хибридите', table: 'seed_hybrid_alias', pk: 'alias_id', order: 'alias_raw',
    cols: [{ key: 'alias_raw', label: 'Изписване' }, { key: 'seed_hybrid_catalog(canonical_name)', label: 'Хибрид' }, { key: 'identity_status', label: 'Статус' }],
    select: '*, seed_hybrid_catalog(canonical_name)',
    fields: [{ key: 'alias_raw', label: 'Изписване (както е във файловете)', type: 'text', required: true },
      { key: 'hybrid_id', label: 'Хибрид', type: 'fk', required: true, fk: { table: 'seed_hybrid_catalog', id: 'hybrid_id', select: 'hybrid_id,canonical_name', order: 'canonical_name', label: (r) => String(r.canonical_name) } },
      { key: 'identity_status', label: 'Статус', type: 'select', required: true, def: 'verified_name', options: [{ value: 'verified_name', label: 'Проверен (ползва се)' }, { value: 'requires_identity_review', label: 'За проверка (не се ползва)' }] }],
    nameOf: (r) => String(r.alias_raw) },
  { id: 'reproduction', label: 'Размножения', table: 'reproduction', pk: 'reproduction_id', order: 'sort_order',
    cols: [{ key: 'name', label: 'Размножение' }, { key: 'sort_order', label: 'Ред', num: true }],
    fields: [{ key: 'name', label: 'Размножение', type: 'text', required: true }, { key: 'sort_order', label: 'Ред', type: 'num', def: '0' }],
    nameOf: (r) => String(r.name) },
  { id: 'tillage', label: 'Видове обработка', table: 'tillage_type', pk: 'tillage_id', order: 'name_bg',
    cols: [{ key: 'name_bg', label: 'Обработка' }, { key: 'is_active', label: 'Активна', bool: true }],
    fields: [{ key: 'name_bg', label: 'Обработка', type: 'text', required: true }, BOOL_ACTIVE('Активна')],
    nameOf: (r) => String(r.name_bg) },
  { id: 'potential', label: 'Потенциал', table: 'potential_class', pk: 'potential_id', order: 'sort_order',
    cols: [{ key: 'potential_id', label: 'Клас', num: true }, { key: 'name_bg', label: 'Наименование' }, { key: 'sort_order', label: 'Ред', num: true }],
    fields: [
      { key: 'potential_id', label: 'Клас (номер)', type: 'num', required: true, lockOnEdit: true },
      { key: 'name_bg', label: 'Наименование', type: 'text', required: true }, { key: 'sort_order', label: 'Ред', type: 'num', required: true }],
    nameOf: (r) => String(r.name_bg) },
  { id: 'season', label: 'Стопански години', table: 'season', pk: 'season_id', order: 'year_end',
    cols: [{ key: 'label', label: 'Година' }, { key: 'start_date', label: 'Начало' }, { key: 'end_date', label: 'Край' }, { key: 'is_current', label: 'Текуща', bool: true }],
    fields: [
      { key: 'year_end', label: 'Година на прибиране (напр. 2027 за 2026/2027)', type: 'num', required: true },
      { key: 'start_date', label: 'Начало', type: 'date', required: true }, { key: 'end_date', label: 'Край', type: 'date', required: true },
      { key: 'is_current', label: 'Текуща', type: 'bool', def: false }],
    nameOf: (r) => String(r.label) },
  { id: 'settlement', label: 'Землища', table: 'settlement', pk: 'settlement_id', order: 'name',
    cols: [{ key: 'name', label: 'Землище' }, { key: 'ekatte', label: 'ЕКАТТЕ' }, { key: 'municipality', label: 'Община' }, { key: 'region', label: 'Област' }],
    fields: [
      { key: 'name', label: 'Землище', type: 'text', required: true }, { key: 'ekatte', label: 'ЕКАТТЕ', type: 'text' },
      { key: 'municipality', label: 'Община', type: 'text' }, { key: 'region', label: 'Област', type: 'text' }],
    nameOf: (r) => String(r.name) },
  { id: 'company', label: 'Фирми', table: 'company', pk: 'company_id', order: 'name', orgScoped: true,
    cols: [{ key: 'name', label: 'Фирма' }, { key: 'in_holding', label: 'В холдинга', bool: true }, { key: 'is_active', label: 'Активна', bool: true }],
    fields: [{ key: 'name', label: 'Фирма', type: 'text', required: true },
      { key: 'in_holding', label: 'В холдинга', type: 'bool', def: true, hint: 'Рекапитулация: „В холдинга“ или „Извън холдинга“.' }, BOOL_ACTIVE('Активна')],
    nameOf: (r) => String(r.name) },
  { id: 'farm_base', label: 'Стопански бази', table: 'farm_base', pk: 'farm_base_id', order: 'name', orgScoped: true,
    cols: [{ key: 'name', label: 'Стопанска база' }, { key: 'settlement(name)', label: 'Землище' }, { key: 'is_active', label: 'Активна', bool: true }],
    select: '*, settlement(name)',
    fields: [
      { key: 'name', label: 'Стопанска база', type: 'text', required: true },
      { key: 'settlement_id', label: 'Землище', type: 'fk', fk: { table: 'settlement', id: 'settlement_id', select: 'settlement_id,name,ekatte', order: 'name', label: (r) => `${r.name}${r.ekatte ? ' · ' + r.ekatte : ''}` } },
      BOOL_ACTIVE('Активна')],
    nameOf: (r) => String(r.name) },
  { id: 'work_field', label: 'Обработваеми полета', table: 'work_field', pk: 'work_field_id', order: 'name', orgScoped: true,
    cols: [{ key: 'name', label: 'Име (латиница)' },
      { key: 'overlap_solid_pct', label: '% Презастъпване слети', num: true, dec: 2 }, { key: 'overlap_row_pct', label: '% Презастъпване редови', num: true, dec: 2 },
      { key: 'soil_dom', label: 'Тип почва' }, { key: 'soil_tex', label: 'Механичен състав' }, { key: 'soil_dep', label: 'Дълбочина' },
      { key: 'soil_is_mixed', label: 'Смесено', bool: true }, { key: 'soil_mix', label: 'Почви по картата (дял)', wrap: true }],
    select: 'work_field_id,organization_id,name,overlap_solid_pct,overlap_row_pct,soil_is_mixed,dom:soil_type!work_field_dom_soil_type_fk(name_bg),tex:soil_texture_class(name_bg),dep:soil_depth_class(name_bg),soils:work_field_soil(share_pct,st:soil_type(name_bg))',
    // name_bg остава в базата, но не се показва – кирилските имена са на ниво БЗС
    fields: [{ key: 'name', label: 'Име (латиница)', type: 'text', required: true },
      { key: 'overlap_solid_pct', label: '% Презастъпване слети', type: 'num', range: [0, 50],
        hint: 'Презастъпване за слетите култури – пшеница, ечемик, рапица; 0–50. Празно = default на културата. Ръчният % на реда в Планиране семена е с предимство.' },
      { key: 'overlap_row_pct', label: '% Презастъпване редови', type: 'num', range: [0, 50],
        hint: 'Презастъпване за редовите култури – слънчоглед, царевица, сорго; 0–50. Празно = default на културата.' }],
    nameOf: (r) => String(r.name) },
  { id: 'fert_stage', label: 'Етапи на торене', table: 'fertilization_stage', pk: 'stage_id', order: 'sort_order',
    cols: [
      { key: 'name_bg', label: 'Етап' }, { key: 'name_en', label: 'Англ.' }, { key: 'method', label: 'Метод' },
      { key: 'sort_order', label: 'Ред', num: true }, { key: 'is_active', label: 'Активен', bool: true } ],
    fields: [
      { key: 'name_bg', label: 'Етап', type: 'text', required: true }, { key: 'name_en', label: 'Англ. име', type: 'text' },
      { key: 'method', label: 'Метод', type: 'select', required: true,
        options: [{ value: 'soil', label: 'Почвено' }, { value: 'foliar', label: 'Листно' }, { value: 'fertigation', label: 'Фертигация' }] },
      { key: 'sort_order', label: 'Ред', type: 'num', required: true }, BOOL_ACTIVE()],
    nameOf: (r) => String(r.name_bg) },
  { id: 'fert_product', label: 'Торове (продукти)', table: 'fertilizer_product', pk: 'product_id', order: 'name',
    cols: [
      { key: 'code', label: 'Код' }, { key: 'name', label: 'Наименование' }, { key: 'category', label: 'Категория' }, { key: 'form', label: 'Форма' },
      { key: 'n_pct', label: 'N %', num: true }, { key: 'p2o5_pct', label: 'P₂O₅ %', num: true }, { key: 'k2o_pct', label: 'K₂O %', num: true },
      { key: 's_pct', label: 'S %', num: true }, { key: 'application', label: 'Приложение' },
      { key: 'manufacturer', label: 'Производител' }, { key: 'data_status', label: 'Данни' }, { key: 'is_active', label: 'Активен', bool: true } ],
    fields: [
      { key: 'code', label: 'Код', type: 'text', required: true }, { key: 'name', label: 'Наименование', type: 'text', required: true },
      { key: 'category', label: 'Категория', type: 'select', required: true,
        options: [{ value: 'mineral', label: 'Минерален' }, { value: 'organic', label: 'Органичен' }, { value: 'foliar', label: 'Листен' },
          { value: 'specialty', label: 'Специализиран' }, { value: 'biostimulant', label: 'Биостимулатор' }] },
      { key: 'form', label: 'Форма', type: 'select', required: true, options: [{ value: 'solid', label: 'Твърд (кг)' }, { value: 'liquid', label: 'Течен (л)' }] },
      { key: 'density_kg_l', label: 'Плътност, кг/л', type: 'num', hint: 'Нужна за течните, за да се пресметнат активните вещества.' },
      { key: 'n_pct', label: 'N %', type: 'num' }, { key: 'p2o5_pct', label: 'P₂O₅ %', type: 'num' }, { key: 'k2o_pct', label: 'K₂O %', type: 'num' },
      { key: 's_pct', label: 'S %', type: 'num' }, { key: 'ca_pct', label: 'Ca %', type: 'num' }, { key: 'mg_pct', label: 'Mg %', type: 'num' },
      { key: 'b_pct', label: 'B %', type: 'num' }, { key: 'zn_pct', label: 'Zn %', type: 'num' }, { key: 'mn_pct', label: 'Mn %', type: 'num' },
      { key: 'application', label: 'Приложение', type: 'text' }, { key: 'manufacturer', label: 'Производител', type: 'text' },
      { key: 'price_per_unit', label: 'Цена за единица', type: 'num' },
      { key: 'data_status', label: 'Статус на данните', type: 'select', def: 'needs_check',
        options: [{ value: 'verified', label: 'Потвърдени' }, { value: 'needs_check', label: 'За доуточняване' }, { value: 'generic', label: 'Типов продукт' }] },
      { key: 'check_note', label: 'Бележка', type: 'longtext' }, BOOL_ACTIVE()],
    nameOf: (r) => String(r.name) },
  { id: 'prz_product', label: 'ПРЗ продукти (БАБХ)', table: 'prz_product', pk: 'prz_product_id', order: 'trade_name',
    cols: [
      { key: 'trade_name', label: 'Продукт' }, { key: 'function_groups', label: 'Функция' }, { key: 'active_substances', label: 'Активно вещество' },
      { key: 'holder', label: 'Притежател' }, { key: 'permit_text', label: 'Разрешение' }, { key: 'source', label: 'Източник' },
      { key: 'register_status', label: 'Статус' } ],
    fields: [
      { key: 'trade_name', label: 'Търговско име', type: 'text', required: true },
      { key: 'source', label: 'Източник', type: 'select', required: true, def: 'own', options: [{ value: 'own', label: 'Собствен' }, { value: 'bfsa', label: 'БАБХ' }] },
      { key: 'function_groups', label: 'Функция (разделени със запетая)', type: 'array',
        hint: 'fungicide, herbicide, insecticide, acaricide, growth_regulator, desiccant, molluscicide, rodenticide, nematicide, bactericide, repellent, fumigant, adjuvant, other' },
      { key: 'active_substances', label: 'Активно вещество', type: 'longtext' }, { key: 'holder', label: 'Притежател', type: 'text' },
      { key: 'permit_text', label: 'Разрешение (текст)', type: 'text' }, { key: 'permit_no', label: 'Номер на разрешение', type: 'text' },
      { key: 'permit_date', label: 'Дата на разрешение', type: 'date' }, { key: 'use_category', label: 'Категория на употреба', type: 'text' },
      { key: 'register_status', label: 'Статус по регистъра', type: 'text' }, { key: 'note', label: 'Бележка', type: 'longtext' }, BOOL_ACTIVE()],
    nameOf: (r) => String(r.trade_name),
    beforeSave: (p) => ({ ...p, function_groups: p.function_groups ?? [] }) },
  { id: 'prz_use', label: 'ПРЗ употреби (по култура)', table: 'prz_use', pk: 'prz_use_id', order: 'prz_use_id',
    cols: [
      { key: 'prz_product(trade_name)', label: 'Продукт' }, { key: 'crop(name_bg)', label: 'Култура' }, { key: 'dose_text', label: 'Доза (по регистър)' },
      { key: 'dose_min', label: 'Доза от', num: true }, { key: 'dose_max', label: 'Доза до', num: true }, { key: 'dose_unit', label: 'Ед.' },
      { key: 'phi_days', label: 'Карантина, дни', num: true }, { key: 'max_applications', label: 'Макс. третирания', num: true },
      { key: 'interval_days', label: 'Интервал, дни', num: true }, { key: 'bbch_from', label: 'BBCH от', num: true }, { key: 'bbch_to', label: 'BBCH до', num: true } ],
    select: '*, prz_product(trade_name), crop(name_bg)',
    fields: [
      { key: 'prz_product_id', label: 'Продукт', type: 'fk', required: true,
        fk: { table: 'prz_product', id: 'prz_product_id', select: 'prz_product_id,trade_name,permit_no', order: 'trade_name', label: (r) => `${r.trade_name}${r.permit_no ? ' · ' + r.permit_no : ''}` } },
      { key: 'crop_id', label: 'Култура (от нашите)', type: 'fk', fk: cropFk },
      { key: 'crop_text', label: 'Култура по регистър', type: 'text' }, { key: 'target_text', label: 'Вредител / цел', type: 'text' },
      { key: 'use_type', label: 'Вид употреба', type: 'text' }, { key: 'dose_text', label: 'Доза (текст)', type: 'text' },
      { key: 'dose_min', label: 'Доза от', type: 'num' }, { key: 'dose_max', label: 'Доза до', type: 'num' },
      { key: 'dose_unit', label: 'Единица', type: 'select',
        options: ['ml_da', 'g_da', 'l_da', 'kg_da', 'ml_100l', 'l_100l', 'g_100l', 'kg_1000kg', 'ml_1000kg', 'other'].map((v) => ({ value: v, label: v })) },
      { key: 'phi_text', label: 'Карантина (текст)', type: 'text' }, { key: 'phi_days', label: 'Карантина, дни', type: 'num' },
      { key: 'max_applications', label: 'Макс. третирания', type: 'num' }, { key: 'interval_days', label: 'Интервал, дни', type: 'num' },
      { key: 'bbch_from', label: 'BBCH от', type: 'num' }, { key: 'bbch_to', label: 'BBCH до', type: 'num' },
      { key: 'water_min_l_da', label: 'Вода от, л/дка', type: 'num' }, { key: 'water_max_l_da', label: 'Вода до, л/дка', type: 'num' },
      { key: 'remarks', label: 'Забележки', type: 'longtext' }],
    nameOf: (r) => `${(r['prz_product'] as { trade_name?: string } | null)?.trade_name ?? 'употреба'}${r.crop_text ? ' · ' + r.crop_text : ''}` },
  { id: 'recap_group', label: 'Групи за рекапитулация', table: 'recap_crop_group', pk: 'crop_id', order: 'recap_group',
    select: '*, crop(name_bg)',
    cols: [{ key: 'crop(name_bg)', label: 'Култура' }, { key: 'recap_group', label: 'Група' }, { key: 'in_total', label: 'В общата площ', bool: true }, { key: 'ranks', label: 'Класира се', bool: true }],
    fields: [
      { key: 'crop_id', label: 'Култура', type: 'fk', fk: cropFk, required: true, lockOnEdit: true },
      { key: 'recap_group', label: 'Група', type: 'text', required: true, hint: 'Напр. ПОЛИВНА ЦАРЕВИЦА → ЦАРЕВИЦА; НПП, ЛЮЦЕРНА, ГРАХ → ЕНП РЕАЛНО (класира се като една култура).' },
      { key: 'in_total', label: 'Влиза в общата площ', type: 'bool', def: true },
      { key: 'ranks', label: 'Класира се за ДЗЕС / ЕКОРОК', type: 'bool', def: true }],
    nameOf: (r) => `${(r['crop'] as { name_bg?: string } | null)?.name_bg ?? 'култура'} → ${r.recap_group}` },
  { id: 'eco_rule', label: 'Правила за екосхеми (ДЗЕС / ЕКОРОК)', table: 'eco_scheme_rule', pk: 'season_id', order: 'season_id',
    select: '*, season(label)',
    cols: [
      { key: 'season(label)', label: 'Година' }, { key: 'dzes_first_max', label: 'ДЗЕС I <', num: true }, { key: 'dzes_first_two_max', label: 'ДЗЕС I+II <', num: true },
      { key: 'dzes_third_min', label: 'ДЗЕС III ≥', num: true }, { key: 'ekorok_first_max', label: 'ЕКОРОК I <', num: true },
      { key: 'ekorok_first_three_max', label: 'ЕКОРОК I+II+III <', num: true }, { key: 'ekorok_fourth_min', label: 'ЕКОРОК IV ≥', num: true },
      { key: 'enp_min', label: 'ЕНП ≥', num: true }, { key: 'dzes_min_crops', label: 'ДЗЕС мин. култури', num: true }, { key: 'ekorok_min_crops', label: 'ЕКОРОК мин. култури', num: true }, { key: 'min_crops_from_dka', label: '…над дка', num: true } ],
    fields: [
      { key: 'season_id', label: 'Стопанска година', type: 'fk', required: true, lockOnEdit: true,
        fk: { table: 'season', id: 'season_id', select: 'season_id,label', order: 'year_end', label: (r) => String(r.label) } },
      { key: 'dzes_first_max', label: 'ДЗЕС: I култура – максимум (дял, 0,75 = 75 %)', type: 'num', required: true, def: '0.75' },
      { key: 'dzes_first_two_max', label: 'ДЗЕС: I+II – максимум', type: 'num', required: true, def: '0.95' },
      { key: 'dzes_third_min', label: 'ДЗЕС: III култура – минимум', type: 'num', required: true, def: '0.05' },
      { key: 'ekorok_first_max', label: 'ЕКОРОК: I култура – максимум', type: 'num', required: true, def: '0.75' },
      { key: 'ekorok_first_three_max', label: 'ЕКОРОК: I+II+III – максимум', type: 'num', required: true, def: '0.95' },
      { key: 'ekorok_fourth_min', label: 'ЕКОРОК: IV култура – минимум', type: 'num', required: true, def: '0.05' },
      { key: 'enp_min', label: 'ЕНП – минимален дял', type: 'num', required: true, def: '0.04' },
      { key: 'dzes_min_crops', label: 'ДЗЕС: минимален брой култури', type: 'num', required: true, def: '3' },
      { key: 'ekorok_min_crops', label: 'ЕКОРОК: минимален брой култури', type: 'num', required: true, def: '4' },
      { key: 'min_crops_from_dka', label: '…при обща площ над, дка', type: 'num', required: true, def: '300' }],
    nameOf: (r) => `правила ${(r['season'] as { label?: string } | null)?.label ?? ''}` },
  { id: 'div_rule', label: 'Правила за диверсификация', table: 'diversification_rule', pk: 'rule_id', order: 'rule_set',
    cols: [
      { key: 'rule_set', label: 'Набор' }, { key: 'check_type', label: 'Проверка' }, { key: 'n', label: 'N', num: true },
      { key: 'threshold_pct', label: 'Праг, %', num: true }, { key: 'message_bg', label: 'Съобщение' } ],
    fields: [
      { key: 'rule_set', label: 'Набор', type: 'text', required: true },
      { key: 'check_type', label: 'Проверка', type: 'select', required: true,
        options: [{ value: 'top_n_max', label: 'top_n_max (дял на първите N)' }, { value: 'nth_min', label: 'nth_min (минимум за N-тата)' }] },
      { key: 'n', label: 'N (1–4)', type: 'num', required: true }, { key: 'threshold_pct', label: 'Праг, %', type: 'num', required: true },
      { key: 'message_bg', label: 'Съобщение', type: 'longtext', required: true }],
    nameOf: (r) => `${r.rule_set} · ${r.check_type} ${r.n}` },
]

// Категории в списъка вляво (подменюта). USERS е отделният екран „Потребители“ (само за администратор).
// Номенклатура, която не е в никоя категория, отива в „Други“, за да не изчезне от списъка.
const USERS = 'users'
const NOM_GROUPS: { id: string; label: string; items: string[] }[] = [
  { id: 'land', label: 'Земя и стопанства', items: ['season', 'settlement', 'company', 'farm_base', 'work_field'] },
  { id: 'plant', label: 'Растителна база', items: ['crop', 'variety', 'breeder', 'hybrid_catalog', 'hybrid_alias', 'reproduction'] },
  { id: 'soil', label: 'Почви', items: ['soil_type', 'soil_texture', 'soil_depth', 'potential'] },
  { id: 'tech', label: 'Технологична карта', items: ['tillage', 'fert_stage'] },
  { id: 'stock', label: 'Продукти (материални запаси)', items: ['fert_product', 'prz_product', 'prz_use'] },
  { id: 'subsidy', label: 'Субсидии', items: ['recap_group', 'eco_rule', 'div_rule'] },
  { id: 'access', label: 'Права и потребители', items: [USERS] },
]
const NOM_BY_ID = new Map(NOMS.map((n) => [n.id, n]))
const grouped = new Set(NOM_GROUPS.flatMap((g) => g.items))
const NOM_OTHER = NOMS.filter((n) => !grouped.has(n.id)).map((n) => n.id)
const FIRST_NOM = NOM_BY_ID.get(NOM_GROUPS[0].items[0]) ?? NOMS[0]

type Named = { name_bg?: string } | null
function getVal(row: Record<string, unknown>, key: string): unknown {
  if (key === 'soil_dom') return (row.dom as Named)?.name_bg ?? null
  if (key === 'soil_tex') return (row.tex as Named)?.name_bg ?? null
  if (key === 'soil_dep') return (row.dep as Named)?.name_bg ?? null
  if (key === 'soil_mix') {
    const xs = (row.soils as { share_pct: number; st: Named }[] | null) ?? []
    return mixText(xs.map((x) => ({ soil_type_id: 0, name: x.st?.name_bg ?? '?', share_pct: Number(x.share_pct) }))) || null
  }
  if (key === 'herb_label') return herbLabel(row.herbicide_tech as string | null)
  if (key === 'seeds_eff') {
    const own = row.seeds_per_pack as number | null
    const crop = row.crop as { default_seeds_per_pack?: number | null } | null
    return own ?? crop?.default_seeds_per_pack ?? null
  }
  const m = key.match(/^(\w+)\((\w+)\)$/)
  if (m) {
    const rel = row[m[1]] as Record<string, unknown> | null
    return rel ? rel[m[2]] : null
  }
  return row[key]
}

function textOf(v: unknown, c: Col): string {
  if (c.bool) return v ? 'Да' : 'Не'
  if (v == null) return ''
  if (c.dec != null && v !== '' && !Number.isNaN(Number(v))) return new Intl.NumberFormat('bg-BG', { minimumFractionDigits: 0, maximumFractionDigits: c.dec, useGrouping: false }).format(Number(v))
  if (Array.isArray(v)) return v.join(', ')
  return String(v)
}

async function fetchAll(table: string, select: string, order: string): Promise<{ rows: Record<string, unknown>[]; error: string | null }> {
  const all: Record<string, unknown>[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from(table).select(select).order(order).range(from, from + 999)
    if (error) return { rows: all, error: error.message }
    all.push(...((data ?? []) as unknown as Record<string, unknown>[]))
    if (!data || data.length < 1000) break
  }
  return { rows: all, error: null }
}

type FormVal = string | boolean
const PAGE = 300

export default function Nomenclatures({ isAdmin = false, isSuper = false, myUserId = '' }: { isAdmin?: boolean; isSuper?: boolean; myUserId?: string }) {
  const [sel, setSel] = useState<Nom>(FIRST_NOM)
  // „Потребители“ е отделен екран (не е таблица от NOMS); вижда се само от администратор
  const [usersOpen, setUsersOpen] = useState(false)
  // разгънати категории; без избор – отворена е само тази с текущата номенклатура
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
  const [rows, setRows] = useState<Record<string, unknown>[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const [reload, setReload] = useState(0)

  // редакция / добавяне
  const [editing, setEditing] = useState<{ row: Record<string, unknown> | null } | null>(null)
  const [form, setForm] = useState<Record<string, FormVal>>({})
  const [formErr, setFormErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [fkOpts, setFkOpts] = useState<Record<string, Opt[]>>({})
  // изтриване
  const [deleting, setDeleting] = useState<Record<string, unknown> | null>(null)
  const [delErr, setDelErr] = useState<string | null>(null)
  const [busyDel, setBusyDel] = useState(false)

  const needle = q.trim().toLowerCase()
  // филтър и сортиране по колони – отделно запомнени за всяка номенклатура
  const cols = useMemo<ColDef<Record<string, unknown>>[]>(() => sel.cols.map((c) => (c.num
    ? { key: c.key, label: c.label, kind: 'num' as const, get: (r: Record<string, unknown>) => { const v = getVal(r, c.key); return v == null || v === '' ? null : Number(v) } }
    : { key: c.key, label: c.label, kind: 'text' as const, get: (r: Record<string, unknown>) => textOf(getVal(r, c.key), c) })), [sel])
  const pre = useMemo(() => (needle ? rows.filter((r) => sel.cols.some((c) => textOf(getVal(r, c.key), c).toLowerCase().includes(needle))) : rows), [rows, needle, sel])
  const tbl = useTable(`nom.${sel.id}`, cols, pre, { search: { active: needle !== '', clear: () => setQ('') }, totalOverride: rows.length })
  const shown = tbl.view
  useEffect(() => { setLimit(PAGE) }, [tbl.state])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    setRows([])
    ;(async () => {
      const res = await fetchAll(sel.table, sel.select ?? '*', sel.order)
      if (cancelled) return
      if (res.error) setError(res.error)
      setRows(res.rows)
      setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [sel, reload])

  function choose(n: Nom) {
    setUsersOpen(false)
    setSel(n)
    setQ('')
    setLimit(PAGE)
    setInfo(null)
  }

  // ---------- експорт ----------
  function exportXlsx() {
    const headers = sel.cols.map((c) => c.label)
    const data: Cell[][] = shown.map((r) =>
      sel.cols.map((c) => {
        const v = getVal(r, c.key)
        if (c.bool) return v ? 'Да' : 'Не'
        if (v == null || v === '') return null
        if (typeof v === 'number') return v
        if (c.num && !Number.isNaN(Number(v))) return Number(v)
        return textOf(v, c)
      }),
    )
    const d = new Date()
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    downloadXlsx(`${sel.label.replace(/[\\/:*?"<>|]/g, '')}_${stamp}.xlsx`, sel.label, headers, data)
    setInfo(`Експортирани редове: ${shown.length} (както са филтрирани на екрана).`)
  }

  // ---------- добавяне / редакция ----------
  async function loadFk(n: Nom) {
    for (const f of n.fields) {
      if (f.type !== 'fk' || !f.fk || fkOpts[f.fk.table]) continue
      const fk = f.fk
      const res = await fetchAll(fk.table, fk.select, fk.order)
      if (res.error) {
        setFormErr(`Списъкът „${f.label}“ не се зареди: ${res.error}`)
        continue
      }
      setFkOpts((o) => ({ ...o, [fk.table]: res.rows.map((r) => ({ value: String(r[fk.id]), label: fk.label(r) })) }))
    }
  }

  function openEditor(row: Record<string, unknown> | null) {
    const f: Record<string, FormVal> = {}
    for (const fd of sel.fields) {
      const v = row ? row[fd.key] : undefined
      if (fd.type === 'bool') f[fd.key] = row ? Boolean(v) : Boolean(fd.def ?? false)
      else if (fd.type === 'array') f[fd.key] = Array.isArray(v) ? v.join(', ') : ''
      else f[fd.key] = v == null ? (row ? '' : String(fd.def ?? '')) : fd.type === 'num' ? String(v).replace('.', ',') : String(v)
    }
    setForm(f)
    setFormErr(null)
    setEditing({ row })
    void loadFk(sel)
  }

  function fkLabelFor(fd: Field, value: FormVal): string {
    const list = fd.fk ? fkOpts[fd.fk.table] : undefined
    if (!list) return ''
    return list.find((o) => o.value === value)?.label ?? ''
  }

  async function save() {
    if (!editing) return
    const isNew = editing.row === null
    const payload: Record<string, unknown> = {}
    for (const fd of sel.fields) {
      if (!isNew && fd.lockOnEdit) continue
      const raw = form[fd.key]
      if (fd.type === 'bool') {
        payload[fd.key] = Boolean(raw)
        continue
      }
      const s = typeof raw === 'string' ? raw.trim() : ''
      if (s === '') {
        if (fd.required) return setFormErr(`Полето „${fd.label}“ е задължително.`)
        payload[fd.key] = fd.type === 'array' ? [] : null
        continue
      }
      if (fd.type === 'num') {
        const n = Number(s.replace(',', '.'))
        if (Number.isNaN(n)) return setFormErr(`„${fd.label}“ трябва да е число.`)
        if (fd.range && (n < fd.range[0] || n > fd.range[1])) return setFormErr(`„${fd.label}“ трябва да е между ${fd.range[0]} и ${fd.range[1]}.`)
        payload[fd.key] = n
      } else if (fd.type === 'array') {
        payload[fd.key] = s.split(',').map((x) => x.trim()).filter(Boolean)
      } else if (fd.type === 'fk') {
        const list = fd.fk ? fkOpts[fd.fk.table] ?? [] : []
        const hit = list.find((o) => o.value === s) ?? list.find((o) => o.label === s)
        if (!hit) return setFormErr(`„${fd.label}“: изберете стойност от списъка.`)
        payload[fd.key] = hit.value
      } else payload[fd.key] = s
    }
    let final = sel.beforeSave ? sel.beforeSave(payload) : payload
    if (isNew && sel.orgScoped) {
      const org = rows[0]?.organization_id
      if (!org) return setFormErr('Не мога да определя организацията (списъкът е празен). Добавете първия запис през импорт или SQL.')
      final = { ...final, organization_id: org }
    }
    setSaving(true)
    setFormErr(null)
    const req = isNew
      ? supabase.from(sel.table).insert(final).select()
      : supabase.from(sel.table).update(final).eq(sel.pk, String(editing.row![sel.pk])).select()
    const { data, error } = await req
    setSaving(false)
    if (error) return setFormErr(error.message)
    if (!data || data.length === 0) return setFormErr('Записът не е променен – вероятно нямате права за тази номенклатура (нужен е администратор).')
    setEditing(null)
    setInfo(isNew ? 'Записът е добавен.' : 'Промените са записани.')
    setReload((x) => x + 1)
  }

  async function confirmDelete() {
    if (!deleting) return
    setBusyDel(true)
    setDelErr(null)
    const { data, error } = await supabase.from(sel.table).delete().eq(sel.pk, String(deleting[sel.pk])).select()
    setBusyDel(false)
    if (error) {
      const fkErr = /foreign key|violates/i.test(error.message)
      return setDelErr(fkErr ? `Записът се използва другаде и не може да се изтрие. (${error.message})` : error.message)
    }
    if (!data || data.length === 0) return setDelErr('Записът не е изтрит – вероятно нямате права (нужен е администратор).')
    setDeleting(null)
    setInfo('Записът е изтрит.')
    setReload((x) => x + 1)
  }

  const visible = shown.slice(0, limit)
  const colSpan = sel.cols.length + 1

  return (
    <>
      <div className="page-head">
        <h1>Номенклатури</h1>
      </div>
      <div className="nom">
        <nav className="nom-list" aria-label="Номенклатури">
          {[...NOM_GROUPS, ...(NOM_OTHER.length ? [{ id: 'other', label: 'Други', items: NOM_OTHER }] : [])].map((g) => {
            const items = g.items.filter((id) => (id === USERS ? isAdmin : NOM_BY_ID.has(id)))
            if (items.length === 0) return null
            const active = items.some((id) => (id === USERS ? usersOpen : !usersOpen && sel.id === id))
            const open = openGroups[g.id] ?? active
            return (
              <div key={g.id} className="nom-group">
                <button className="nom-group-head" aria-expanded={open} data-active={active ? 'true' : undefined}
                  onClick={() => setOpenGroups((o) => ({ ...o, [g.id]: !open }))}>
                  <ChevronRight className="nom-caret" size={16} aria-hidden="true" />
                  <span>{g.label}</span>
                  <span className="nom-count">{items.length}</span>
                </button>
                {open && (
                  <div className="nom-group-items" role="group" aria-label={g.label}>
                    {items.map((id) => {
                      if (id === USERS) return (
                        <button key={id} className="nom-btn" aria-current={usersOpen} onClick={() => setUsersOpen(true)}>Потребители</button>
                      )
                      const n = NOM_BY_ID.get(id)!
                      return (
                        <button key={id} className="nom-btn" aria-current={!usersOpen && sel.id === id} onClick={() => choose(n)}>{n.label}</button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </nav>
        {usersOpen ? (
          <div className="nom-view"><Users myUserId={myUserId} isSuper={isSuper} /></div>
        ) : (
        <div className="nom-view">
          <div className="page-head">
            <h2>{sel.label}</h2>
            <span className="muted">
              {loading ? 'Зареждане…' : tbl.active ? `${shown.length} от ${rows.length} записа` : `${rows.length} записа`}
            </span>
          </div>
          <div className="filters">
            <label className="field grow">
              Търсене във всички колони
              <input className="input" type="search" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE) }} />
            </label>
            <button className="btn outline" onClick={exportXlsx} disabled={loading || shown.length === 0}>Експорт в Excel</button>
            <button className="btn" onClick={() => openEditor(null)} disabled={loading}>+ Добави</button>
          </div>
          {info && <div className="banner ok" role="status">{info}</div>}
          {error && <div className="banner err" role="alert">Грешка: {error}</div>}
          {tbl.bar}
          <div className="card">
            <table className="grid narrow fit">
              <thead>
                <tr>
                  <th aria-label="Действия" style={{ width: 84 }}></th>
                  {sel.cols.map((c) => <th key={c.key} className={c.num ? 'num' : ''}>{tbl.head(c.key, c.label)}</th>)}
                </tr>
              </thead>
              <tbody>
                {visible.map((r, i) => (
                  <tr key={String(r[sel.pk] ?? i)}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="btn outline" style={{ minHeight: 32, padding: '2px 8px' }} title="Редактирай" aria-label={`Редактирай ${sel.nameOf(r)}`} onClick={() => openEditor(r)}>✎</button>{' '}
                      <button className="btn outline" style={{ minHeight: 32, padding: '2px 8px', color: '#a12b2b' }} title="Изтрий" aria-label={`Изтрий ${sel.nameOf(r)}`} onClick={() => { setDelErr(null); setDeleting(r) }}>🗑</button>
                    </td>
                    {sel.cols.map((c) => {
                      const v = getVal(r, c.key)
                      return (
                        <td key={c.key} className={[c.num ? 'num' : '', c.wrap ? 'wrap' : ''].filter(Boolean).join(' ')}>
                          {c.bool ? (v ? <span className="chip ok">Да</span> : <span className="chip">Не</span>) : v == null || v === '' ? <span className="empty">—</span> : c.key === 'seeds_eff' && r.seeds_per_pack == null ? <>{String(v)} <span className="muted" title="Стойност по подразбиране за културата">(по подр.)</span></> : textOf(v, c)}
                        </td>
                      )
                    })}
                  </tr>
                ))}
                {!loading && shown.length === 0 && !error && (
                  <tr><td colSpan={colSpan} className="empty">Няма записи.</td></tr>
                )}
              </tbody>
            </table>
            {shown.length > limit && (
              <div style={{ padding: 12, textAlign: 'center' }}>
                <button className="btn outline" onClick={() => setLimit(limit + PAGE)}>Покажи още {Math.min(PAGE, shown.length - limit)} (показани {limit} от {shown.length})</button>
              </div>
            )}
          </div>
        </div>
        )}
      </div>

      {editing && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={editing.row ? 'Редакция' : 'Нов запис'}>
          <div className="modal" style={{ maxWidth: 720 }}>
            <div style={{ display: 'flex', alignItems: 'center' }}>
              <h2 style={{ flex: 1 }}>{editing.row ? `Редакция: ${sel.nameOf(editing.row)}` : `Нов запис · ${sel.label}`}</h2>
              <button className="btn outline" onClick={() => setEditing(null)}>Затвори</button>
            </div>
            <div className="filters" style={{ alignItems: 'flex-start' }}>
              {sel.fields.map((fd) => {
                const disabled = Boolean(editing.row) && fd.lockOnEdit
                const val = form[fd.key]
                const set = (v: FormVal) => setForm({ ...form, [fd.key]: v })
                const listId = `dl-${fd.key}`
                return (
                  <label key={fd.key} className="field" style={{ flex: fd.type === 'longtext' || fd.type === 'array' ? '1 1 100%' : '1 1 300px' }}>
                    {fd.label}{fd.required ? ' *' : ''}
                    {fd.type === 'bool' ? (
                      <span style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 44 }}>
                        <input type="checkbox" checked={Boolean(val)} onChange={(e) => set(e.target.checked)} /> Да
                      </span>
                    ) : fd.type === 'select' ? (
                      <select className="input" value={String(val)} onChange={(e) => set(e.target.value)}>
                        <option value="">—</option>
                        {fd.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    ) : fd.type === 'fk' ? (
                      <>
                        <input className="input" list={listId} placeholder="Започнете да пишете…" value={fkLabelFor(fd, val) || String(val)}
                          onChange={(e) => {
                            const t = e.target.value
                            const hit = (fkOpts[fd.fk!.table] ?? []).find((o) => o.label === t)
                            set(hit ? hit.value : t)
                          }} />
                        <datalist id={listId}>{(fkOpts[fd.fk!.table] ?? []).map((o) => <option key={o.value} value={o.label} />)}</datalist>
                      </>
                    ) : fd.type === 'longtext' || fd.type === 'array' ? (
                      <textarea className="input" rows={fd.type === 'array' ? 2 : 3} value={String(val)} onChange={(e) => set(e.target.value)} />
                    ) : (
                      <input className="input" type={fd.type === 'date' ? 'date' : 'text'} inputMode={fd.type === 'num' ? 'decimal' : undefined}
                        value={String(val)} disabled={disabled} onChange={(e) => set(e.target.value)} />
                    )}
                    {fd.hint && <span className="muted" style={{ fontSize: 12 }}>{fd.hint}</span>}
                  </label>
                )
              })}
            </div>
            {formErr && <div className="banner err" role="alert">{formErr}</div>}
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="btn" onClick={save} disabled={saving}>{saving ? 'Записване…' : 'Запиши'}</button>
              <button className="btn outline" onClick={() => setEditing(null)} disabled={saving}>Отказ</button>
            </div>
          </div>
        </div>
      )}

      {deleting && (
        <div className="modal-backdrop" role="alertdialog" aria-modal="true" aria-label="Потвърждение за изтриване">
          <div className="modal" style={{ maxWidth: 520 }}>
            <h2>Изтриване на запис</h2>
            <p style={{ margin: 0 }}>
              Ще изтриеш „<strong>{sel.nameOf(deleting)}</strong>“ от „{sel.label}“. Действието не може да се върне.
              Ако записът се използва другаде (например сорт в сеитбооборота), системата няма да позволи изтриването.
            </p>
            {delErr && <div className="banner err" role="alert">{delErr}</div>}
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="btn" style={{ background: '#a12b2b', borderColor: '#a12b2b' }} onClick={confirmDelete} disabled={busyDel}>
                {busyDel ? 'Изтриване…' : 'Изтрий'}
              </button>
              <button className="btn outline" onClick={() => setDeleting(null)} disabled={busyDel}>Отказ</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
