-- Режим на преразхода (презастъпването) за сезона: „По поле“ / „По култура“.
--
--   work_field („По поле“):   ръчен % на реда → % на обработваемото поле (слети / редови) → default на културата → 0
--   crop       („По култура“): ръчен % на реда → default на културата → 0   (процентите на полетата се игнорират)
-- Ръчният % на реда печели и в двата режима. Без запис за сезона режимът е 'crop' – количествата не се
-- променят, докато собственикът не превключи (днес процентите по полета още не са внесени).
--
-- Настройката е за организация × сезон (не лична): public.season е обща за всички организации
-- (без organization_id, редакция само за администратор), затова режимът е в отделна таблица и се пази
-- с app.can_edit(организацията) – агроном с ограничение по база не може да го смени (засяга цялата организация).
-- Промяна – само през RPC public.set_seed_overage_mode; таблицата няма политики за запис.
--
-- v_seed_calc: старите колони са същите на същите места; нова колона накрая – overage_mode.
-- overage_source отразява реалния източник (при 'crop' никога не е 'work_field').

-- =====================================================================
-- 1. Настройка за сезона
-- =====================================================================
create table public.season_org_setting (
  organization_id uuid not null references public.organization(organization_id) on delete cascade,
  season_id       smallint not null references public.season(season_id) on delete cascade,
  overage_mode    text not null default 'crop' check (overage_mode in ('work_field', 'crop')),
  updated_by      uuid default auth.uid(),
  updated_at      timestamptz not null default now(),
  primary key (organization_id, season_id)
);
comment on table public.season_org_setting is 'Настройки на организацията за сезона. overage_mode: work_field = ръчен → обработваемо поле → култура; crop = ръчен → култура. Без ред = crop. Пише се само през set_seed_overage_mode.';
comment on column public.season_org_setting.overage_mode is 'Режим на преразхода в Планиране семена: work_field („По поле“) или crop („По култура“, по подразбиране).';

alter table public.season_org_setting enable row level security;
create policy season_org_setting_select on public.season_org_setting for select to authenticated
  using (organization_id in (select app.user_org_ids()));
-- без политики за insert / update / delete: само през RPC (security definer)
grant select on public.season_org_setting to authenticated;

-- =====================================================================
-- 2. RPC: смяна на режима (само app.can_edit на организацията)
-- =====================================================================
create or replace function public.set_seed_overage_mode(p_organization_id uuid, p_season_id smallint, p_mode text)
returns text
language plpgsql security definer set search_path = '' as $$
begin
  if p_mode is null or p_mode not in ('work_field', 'crop') then
    raise exception 'Непознат режим на преразхода: % (очаквано work_field или crop)', p_mode using errcode = '22023';
  end if;
  if not app.can_edit(p_organization_id) then
    raise exception 'Нямаш права да сменяш режима на преразхода за тази организация' using errcode = '42501';
  end if;
  if not exists (select 1 from public.season s where s.season_id = p_season_id) then
    raise exception 'Няма сезон %', p_season_id using errcode = '22023';
  end if;
  insert into public.season_org_setting (organization_id, season_id, overage_mode, updated_by, updated_at)
  values (p_organization_id, p_season_id, p_mode, auth.uid(), now())
  on conflict (organization_id, season_id)
  do update set overage_mode = excluded.overage_mode, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  return p_mode;
end $$;
comment on function public.set_seed_overage_mode(uuid, smallint, text) is 'Сменя режима на преразхода за организация × сезон (work_field | crop). Само с app.can_edit на организацията.';
revoke all on function public.set_seed_overage_mode(uuid, smallint, text) from public, anon;
grant execute on function public.set_seed_overage_mode(uuid, smallint, text) to authenticated;

-- =====================================================================
-- 3. v_seed_calc: режимът от сезона на реда
--    Същите колони в същия ред; нова колона накрая: overage_mode.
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
    om.mode as overage_mode,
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
  left join public.season_org_setting sos on sos.organization_id = ps.organization_id and sos.season_id = ctx.season_id
  cross join lateral (select coalesce(sos.overage_mode, 'crop') as mode) om
  -- % на полето се взима само в режим „По поле“
  cross join lateral (select case when om.mode = 'work_field' then
                               case cr.seeding_method
                                 when 'solid' then wf.overlap_solid_pct
                                 when 'row'   then wf.overlap_row_pct
                               end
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
  overage_source, work_field_id, work_field_name,
  -- нова колона (20261210120000)
  overage_mode
from calc4;
comment on view public.v_seed_calc is 'Качество: БЗС → партида → сорт. Слети: брой семена/м² = CEILING(кълняеми / кълняемост); кг/дка = ROUND(брой × МХЗ / 1000) или ръчната. need_t/packs са С преразход (за заявка); need_t_base/packs_base – без. Редови: торби = сем./дка × дка / семена в торба. Рапица: сем./дка = кълняеми / кълняемост × 1000 (без закръгляне), торби = сем./дка × дка / семена в торба – нужна е само кълняемостта; кг/дка само информативно (rate_kg_da_info, иска МХЗ). Преразход според режима на сезона (season_org_setting.overage_mode, по подразбиране crop): work_field = ръчен на реда → обработваемо поле (слети/редови според културата) → културата → 0; crop = ръчен на реда → културата → 0. overage_source = manual | work_field | crop (реалният източник).';
