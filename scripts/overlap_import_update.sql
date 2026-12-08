-- Импорт на презастъпването по обработваеми полета: запис от _overlap_plan + ефект върху семената за текущия сезон.
-- Ползва се от import/import_overlap_dry.sql (след това ROLLBACK) и import/import_overlap_apply.sql (COMMIT).
-- Записва само полетата, при които нещо се променя; празна клетка във файла = старата стойност остава.

create temp table _overlap_seed_before on commit drop as
select v.crop_name, v.order_unit, v.overage_source, v.need_t, v.packs
  from public.v_seed_calc v join public.season s on s.season_id = v.season_id and s.is_current
  join public.planting_seed ps on ps.planting_seed_id = v.planting_seed_id and ps.source = 'plan';

update public.work_field w
   set overlap_solid_pct = p.new_solid, overlap_row_pct = p.new_row
  from _overlap_plan p
 where w.work_field_id = p.work_field_id
   and (p.new_solid is distinct from p.old_solid or p.new_row is distinct from p.old_row);

\echo
\echo '== Ефект върху Планиране семена (текущ сезон, „С презастъпване“): ПРЕДИ | СЛЕД =='
with cur as (
  select v.crop_name, v.order_unit, v.overage_source, v.need_t, v.packs
    from public.v_seed_calc v join public.season s on s.season_id = v.season_id and s.is_current
    join public.planting_seed ps on ps.planting_seed_id = v.planting_seed_id and ps.source = 'plan'
)
select coalesce(b.crop_name, a.crop_name) as "култура",
       b.n as "редове",
       a.n_wf as "от обработваемо поле",
       coalesce(case when coalesce(b.order_unit, a.order_unit) = 'kg' then replace(round(b.t, 2)::text, '.', ',') || ' т' else replace(round(b.p, 1)::text, '.', ',') || ' торби' end, '— (липсват данни)') as "преди",
       coalesce(case when coalesce(b.order_unit, a.order_unit) = 'kg' then replace(round(a.t, 2)::text, '.', ',') || ' т' else replace(round(a.p, 1)::text, '.', ',') || ' торби' end, '— (липсват данни)') as "след"
  from (select crop_name, order_unit, count(*) n, sum(need_t) t, sum(packs) p from _overlap_seed_before group by 1, 2) b
  full join (select crop_name, order_unit, count(*) filter (where overage_source = 'work_field') n_wf, sum(need_t) t, sum(packs) p from cur group by 1, 2) a
    using (crop_name, order_unit)
 order by 1;
