-- Преразход (презастъпване) по обработваемо поле – отделно за слети и за редови култури.
--
-- Ефективен преразход на ред в planting_seed (приоритет):
--   1. ръчно зададен на реда (planting_seed.overage_pct)                          → 'manual'
--   2. на обработваемото поле на БЗС според типа на културата (crop.seeding_method):
--        solid (слети – пшеница, ечемик, рапица)  → work_field.overlap_solid_pct
--        row   (редови – слънчоглед, царевица, сорго) → work_field.overlap_row_pct  → 'work_field'
--   3. default на културата (crop.seed_overage_pct), иначе 0                       → 'crop'
-- БЗС без обработваемо поле или с празна колона за типа → default на културата.
-- Нищо не е записано като изчислена стойност: количествата се смятат в v_seed_calc
-- (и в web/src/lib/seedcalc.ts), затова няма преизчисляване на съществуващи планове.

-- =====================================================================
-- 1. Колони в work_field
-- =====================================================================
alter table public.work_field
  add column overlap_solid_pct numeric(5,2),
  add column overlap_row_pct   numeric(5,2),
  add constraint work_field_overlap_solid_pct_range check (overlap_solid_pct between 0 and 50),
  add constraint work_field_overlap_row_pct_range   check (overlap_row_pct between 0 and 50);

comment on column public.work_field.overlap_solid_pct is 'Преразход (презастъпване) за слетите култури (пшеница, ечемик, рапица), %, 0–50. Празно = default на културата (crop.seed_overage_pct). Ръчният % на реда в planting_seed е с предимство.';
comment on column public.work_field.overlap_row_pct is 'Преразход (презастъпване) за редовите култури (слънчоглед, царевица, сорго), %, 0–50. Празно = default на културата (crop.seed_overage_pct). Ръчният % на реда в planting_seed е с предимство.';
comment on column public.planting_seed.overage_pct is 'Ръчен преразход за реда, %; празно = преразходът на обработваемото поле според типа на културата (work_field.overlap_solid_pct / overlap_row_pct), иначе crop.seed_overage_pct.';

-- =====================================================================
-- 2. v_seed_calc: ефективен преразход + източник
--    Същите колони в същия ред; нови колони накрая:
--    overage_source ('manual' | 'work_field' | 'crop'), work_field_id, work_field_name.
-- =====================================================================
create or replace view public.v_seed_calc with (security_invoker = true) as
with base as (
  select
    ps.planting_seed_id, ps.organization_id, ps.planting_id, ps.variety_id, ps.batch_id,
    ps.area_da, ps.target_rate, ps.rate_kg_da_manual,
    ctx.season_id, ctx.farm_base_id, ctx.crop_id, ctx.crop_name,
    cr.seeding_method, cr.rate_basis, cr.convert_to_kg, cr.order_unit,
    coalesce(ps.overage_pct, wfp.pct, cr.seed_overage_pct, 0) as overage_pct,
    case when ps.overage_pct is not null then 'manual'
         when wfp.pct is not null then 'work_field'
         else 'crop' end as overage_source,
    wf.work_field_id, wf.name as work_field_name,
    coalesce(ps.tkw_g, b.tkw_g, v.tkw_g)::numeric(6,2) as tkw_g,
    coalesce(ps.germination_pct, b.germination_pct, v.germination_pct)::numeric(5,2) as germination_pct,
    case when ps.tkw_g is not null then 'bzs' when b.tkw_g is not null then 'batch' when v.tkw_g is not null then 'variety' end as tkw_source,
    case when ps.germination_pct is not null then 'bzs' when b.germination_pct is not null then 'batch' when v.germination_pct is not null then 'variety' end as germ_source,
    coalesce(b.seeds_per_pack, v.seeds_per_pack, cr.default_seeds_per_pack) as seeds_per_pack,
    coalesce(cr.rate_rounding_step, app.setting_num(ps.organization_id, 'seed_rate_rounding_step', 1)) as step
  from public.planting_seed ps
  join public.v_planting_context ctx on ctx.planting_id = ps.planting_id
  join public.crop cr on cr.crop_id = ctx.crop_id
  join public.field f on f.field_id = ctx.field_id
  left join public.work_field wf on wf.work_field_id = f.work_field_id
  cross join lateral (select case cr.seeding_method
                               when 'solid' then wf.overlap_solid_pct
                               when 'row'   then wf.overlap_row_pct
                             end as pct) wfp
  left join public.seed_batch b on b.batch_id = ps.batch_id
  left join public.variety v on v.variety_id = ps.variety_id
),
calc as (
  select base.*,
    case when seeding_method = 'solid' and germination_pct is not null
         then ceil(target_rate / (germination_pct / 100.0)) end as total_seeds_m2,
    -- рапица (слята, поръчка в торби): семената без закръгляне нагоре; МХЗ не е нужна за торбите
    case when seeding_method = 'solid' and order_unit = 'packs' and germination_pct is not null
         then target_rate / (germination_pct / 100.0) end as seeds_m2_exact
  from base
),
calc2 as (
  select calc.*,
    case when total_seeds_m2 is not null and tkw_g is not null then total_seeds_m2 * tkw_g / 1000 end as raw_kg_da
  from calc
),
calc3 as (
  select calc2.*,
    case when raw_kg_da is not null then round(raw_kg_da / step) * step end as rate_kg_da_calc
  from calc2
),
calc4 as (
  select calc3.*,
    case when order_unit = 'kg' then coalesce(rate_kg_da_manual, rate_kg_da_calc) else rate_kg_da_calc end as rate_kg_da
  from calc3
)
select
  planting_seed_id, organization_id, planting_id, variety_id, batch_id, season_id, farm_base_id, crop_id, crop_name,
  seeding_method, rate_basis, order_unit, area_da, target_rate, overage_pct, step as rounding_step,
  tkw_g, germination_pct, seeds_per_pack,
  total_seeds_m2, raw_kg_da, rate_kg_da, rate_kg_da * 10 as rate_kg_ha,
  coalesce(case order_unit
    when 'kg'    then rate_kg_da is null
    when 'packs' then seeds_per_pack is null or (seeding_method = 'solid' and seeds_m2_exact is null)
  end, false) as missing_batch_data,
  case when order_unit = 'kg' and rate_kg_da is not null then rate_kg_da * area_da * (1 + overage_pct / 100) end as need_kg,
  case when order_unit = 'kg' and rate_kg_da is not null then rate_kg_da * area_da * (1 + overage_pct / 100) / 1000 end as need_t,
  case seeding_method
    when 'solid' then coalesce(seeds_m2_exact, total_seeds_m2) * 1000 * area_da * (1 + overage_pct / 100)
    when 'row'   then target_rate * area_da * (1 + overage_pct / 100)
  end as seeds_total,
  case when order_unit = 'packs' and seeds_per_pack is not null then
    (case seeding_method
       when 'solid' then seeds_m2_exact * 1000 * area_da
       when 'row'   then target_rate * area_da
     end) * (1 + overage_pct / 100) / seeds_per_pack
  end as packs,
  rate_kg_da_calc,
  (order_unit = 'kg' and rate_kg_da_manual is not null) as rate_is_manual,
  tkw_source, germ_source,
  case when order_unit = 'kg' and rate_kg_da is not null then rate_kg_da * area_da / 1000 end as need_t_base,
  case when order_unit = 'packs' and seeds_per_pack is not null then
    (case seeding_method
       when 'solid' then seeds_m2_exact * 1000 * area_da
       when 'row'   then target_rate * area_da
     end) / seeds_per_pack
  end as packs_base,
  case when order_unit = 'packs' and seeds_m2_exact is not null and tkw_g is not null then round(seeds_m2_exact * tkw_g / 1000, 2) end as rate_kg_da_info,
  -- нови колони (20261208120000)
  overage_source, work_field_id, work_field_name
from calc4;
comment on view public.v_seed_calc is 'Качество: БЗС → партида → сорт. Слети: брой семена/м² = CEILING(кълняеми / кълняемост); кг/дка = ROUND(брой × МХЗ / 1000) или ръчната. need_t/packs са С преразход (за заявка); need_t_base/packs_base – без. Редови: торби = сем./дка × дка / семена в торба. Рапица: сем./дка = кълняеми / кълняемост × 1000 (без закръгляне), торби = сем./дка × дка / семена в торба – нужна е само кълняемостта; кг/дка само информативно (rate_kg_da_info, иска МХЗ). Преразход: ръчен на реда → обработваемо поле (слети/редови според културата) → културата → 0; overage_source = manual | work_field | crop.';
