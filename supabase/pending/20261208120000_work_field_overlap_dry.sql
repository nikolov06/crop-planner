-- СУХА ПРОБА (ROLLBACK) на migrations/20261208120000_work_field_overlap.sql.
-- Пуска се от корена на проекта:
--   psql "$(cat supabase/.temp/pooler-url)" -f supabase/pending/20261208120000_work_field_overlap_dry.sql
-- Спира при първата грешка; при успех накрая пише „ПРОБАТА Е УСПЕШНА“ и връща всичко (ROLLBACK).
\set ON_ERROR_STOP on
begin;

-- ---------- Преди миграцията ----------
create temp table _calc_before as select * from public.v_seed_calc;
create temp table _need_before as select * from public.v_seed_need;
create temp table _cols_before as
  select table_name, ordinal_position, column_name, data_type, numeric_precision, numeric_scale
    from information_schema.columns
   where table_schema = 'public' and table_name in ('v_seed_calc', 'v_seed_need');

-- ---------- Миграцията ----------
\ir ../migrations/20261208120000_work_field_overlap.sql

-- ---------- 0а. Старите колони са същите (на същите места), новите са накрая ----------
do $$
declare d int; v_new text;
begin
  select count(*) into d from (
    select * from _cols_before except
    select table_name, ordinal_position, column_name, data_type, numeric_precision, numeric_scale
      from information_schema.columns where table_schema = 'public' and table_name in ('v_seed_calc', 'v_seed_need')) x;
  if d > 0 then raise exception 'Старите колони на v_seed_calc / v_seed_need са променени (% разлики)', d; end if;
  select string_agg(column_name, ', ' order by ordinal_position) into v_new
    from information_schema.columns c
   where table_schema = 'public' and table_name = 'v_seed_calc'
     and not exists (select 1 from _cols_before b where b.table_name = 'v_seed_calc' and b.column_name = c.column_name);
  if v_new is distinct from 'overage_source, work_field_id, work_field_name' then
    raise exception 'Неочаквани нови колони: %', v_new;
  end if;
  raise notice 'OK: старите колони са същите; нови накрая: %', v_new;
end $$;

-- ---------- 0б. Без попълнени % по полетата – всичко е като досега ----------
do $$
declare d1 int; d2 int; d3 int; d4 int; n_src int;
begin
  select count(*) into d1 from (
    select * from _calc_before except
    select planting_seed_id, organization_id, planting_id, variety_id, batch_id, season_id, farm_base_id, crop_id, crop_name,
           seeding_method, rate_basis, order_unit, area_da, target_rate, overage_pct, rounding_step, tkw_g, germination_pct, seeds_per_pack,
           total_seeds_m2, raw_kg_da, rate_kg_da, rate_kg_ha, missing_batch_data, need_kg, need_t, seeds_total, packs,
           rate_kg_da_calc, rate_is_manual, tkw_source, germ_source, need_t_base, packs_base, rate_kg_da_info
      from public.v_seed_calc) x;
  select count(*) into d2 from _calc_before;
  select count(*) into d3 from public.v_seed_calc;
  select count(*) into d4 from (select * from _need_before except select * from public.v_seed_need) x;
  if d1 > 0 or d2 <> d3 or d4 > 0 then raise exception 'v_seed_calc/v_seed_need се различават: % реда, брой % → %, need %', d1, d2, d3, d4; end if;
  select count(*) into n_src from public.v_seed_calc where overage_source <> 'crop';
  if n_src > 0 then raise exception 'Има % реда с източник различен от crop (очаквано 0 – няма ръчни и няма %% по полета)', n_src; end if;
  raise notice 'OK: % реда в v_seed_calc, идентични ред по ред; всички с източник „crop“; v_seed_need без промяна', d3;
end $$;

-- ---------- Тестови данни: по един ред на култура, на различни БЗС ----------
create temp table _pick as
select distinct on (k.role) k.role, v.planting_seed_id, v.planting_id, ctx.field_id, v.crop_name
  from (values ('W', 'ПШЕНИЦА'), ('S', 'СЛЪНЧОГЛЕД'), ('C', 'ЦАРЕВИЦА'), ('R', 'РАПИЦА'), ('P', 'ЕЧЕМИК'), ('N', 'СОРГО')) k(role, crop)
  join public.v_seed_calc v on v.crop_name = k.crop
  join public.v_planting_context ctx on ctx.planting_id = v.planting_id
 where not ctx.is_locked
 order by k.role, v.season_id desc, v.planting_seed_id;

do $$
declare n int; nf int;
begin
  select count(*), count(distinct field_id) into n, nf from _pick;
  if n <> 6 or nf <> 6 then raise exception 'Тестовите редове не са 6 на 6 различни БЗС (% реда, % БЗС)', n, nf; end if;
  raise notice 'OK: тестови редове – %', (select string_agg(role || '=' || crop_name, ', ' order by role) from _pick);
end $$;

-- обработваеми полета за пробата
insert into public.work_field (organization_id, name, overlap_solid_pct, overlap_row_pct)
select organization_id, 'ZZ_PROBA_DVATA', 4.25, 2.5 from public.planting_seed where planting_seed_id = (select planting_seed_id from _pick where role = 'W');
insert into public.work_field (organization_id, name, overlap_solid_pct, overlap_row_pct)
select organization_id, 'ZZ_PROBA_SAMO_SLETI', 6, null from public.planting_seed where planting_seed_id = (select planting_seed_id from _pick where role = 'C');

-- W, S, R → полето с двата %; C → полето само със слети; P остава на своето поле (без %); N → без обработваемо поле
update public.field set work_field_id = (select work_field_id from public.work_field where name = 'ZZ_PROBA_DVATA')
 where field_id in (select field_id from _pick where role in ('W', 'S', 'R'));
update public.field set work_field_id = (select work_field_id from public.work_field where name = 'ZZ_PROBA_SAMO_SLETI')
 where field_id = (select field_id from _pick where role = 'C');
update public.field set work_field_id = null where field_id = (select field_id from _pick where role = 'N');
do $$
begin
  if exists (select 1 from public.work_field w join public.field f on f.work_field_id = w.work_field_id
              where f.field_id = (select field_id from _pick where role = 'P')
                and (w.overlap_solid_pct is not null or w.overlap_row_pct is not null)) then
    raise exception 'Полето на P има %% – не е „поле без %%“';
  end if;
end $$;

-- помощна проверка: ефективен %, източник и име на полето за роля
create function pg_temp.chk(p_role text, p_pct numeric, p_src text, p_wf text, p_msg text) returns void language plpgsql as $$
declare r record; c record;
begin
  select v.* into r from public.v_seed_calc v where v.planting_seed_id = (select planting_seed_id from _pick where role = p_role);
  if r.overage_pct is distinct from p_pct or r.overage_source is distinct from p_src or r.work_field_name is distinct from p_wf then
    raise exception 'FAIL %: очаквано % %% / % / %, получено % %% / % / %', p_msg, p_pct, p_src, p_wf, r.overage_pct, r.overage_source, r.work_field_name;
  end if;
  -- количествата с преразход следват ефективния %
  if r.need_t_base is not null and abs(r.need_t - r.need_t_base * (1 + p_pct / 100)) > 1e-9 then
    raise exception 'FAIL %: need_t % ≠ need_t_base % × (1 + %%)', p_msg, r.need_t, r.need_t_base;
  end if;
  if r.packs_base is not null and abs(r.packs - r.packs_base * (1 + p_pct / 100)) > 1e-9 then
    raise exception 'FAIL %: packs % ≠ packs_base % × (1 + %%)', p_msg, r.packs, r.packs_base;
  end if;
  raise notice 'OK: % → % %% (%)', p_msg, r.overage_pct, r.overage_source;
end $$;

\echo
\echo '== Сценарии =='
select pg_temp.chk('W', 4.25, 'work_field', 'ZZ_PROBA_DVATA', '1. поле с двата %, пшеница → слети');
select pg_temp.chk('S', 2.50, 'work_field', 'ZZ_PROBA_DVATA', '1. поле с двата %, слънчоглед → редови');
select pg_temp.chk('C', 1.50, 'crop', 'ZZ_PROBA_SAMO_SLETI', '2. поле само със слети %, царевица → default на културата');
select pg_temp.chk('P', 3.00, 'crop', (select w.name from public.work_field w join public.field f on f.work_field_id = w.work_field_id
                                          where f.field_id = (select field_id from _pick where role = 'P')), '3. поле без %, ечемик → default');
select pg_temp.chk('N', 1.50, 'crop', null, '4. БЗС без обработваемо поле, сорго → default');

update public.planting_seed set overage_pct = 7 where planting_seed_id = (select planting_seed_id from _pick where role = 'W');
select pg_temp.chk('W', 7.00, 'manual', 'ZZ_PROBA_DVATA', '5. ръчен % на реда печели');
update public.planting_seed set overage_pct = 0 where planting_seed_id = (select planting_seed_id from _pick where role = 'S');
select pg_temp.chk('S', 0.00, 'manual', 'ZZ_PROBA_DVATA', '5. ръчен 0 % също печели');

update public.planting_seed set overage_pct = null where planting_seed_id in (select planting_seed_id from _pick where role in ('W', 'S'));
select pg_temp.chk('W', 4.25, 'work_field', 'ZZ_PROBA_DVATA', '6. изчистен ръчен % → обратно към полето');
select pg_temp.chk('S', 2.50, 'work_field', 'ZZ_PROBA_DVATA', '6. изчистен ръчен % → обратно към полето');

select pg_temp.chk('R', 4.25, 'work_field', 'ZZ_PROBA_DVATA', '7. рапица → слети %');

-- изчистен % на полето → към културата; 0 на полето е валидна стойност
update public.work_field set overlap_solid_pct = null where name = 'ZZ_PROBA_DVATA';
select pg_temp.chk('W', 3.00, 'crop', 'ZZ_PROBA_DVATA', '6б. изчистен % на полето → default на културата');
update public.work_field set overlap_solid_pct = 0 where name = 'ZZ_PROBA_DVATA';
select pg_temp.chk('W', 0.00, 'work_field', 'ZZ_PROBA_DVATA', '6в. 0 % на полето е валидна стойност');

-- ---------- 8. Стойности извън 0–50 → отказ; 0 и 50 се приемат ----------
do $$
declare v_col text; v_val numeric; ok boolean;
begin
  foreach v_col in array array['overlap_solid_pct', 'overlap_row_pct'] loop
    foreach v_val in array array[-0.01, 50.01, 100] loop
      ok := false;
      begin
        execute format('update public.work_field set %I = $1 where name = %L', v_col, 'ZZ_PROBA_DVATA') using v_val;
      exception when check_violation then ok := true;
      end;
      if not ok then raise exception 'FAIL 8: % = % е приета', v_col, v_val; end if;
    end loop;
    execute format('update public.work_field set %I = 50 where name = %L', v_col, 'ZZ_PROBA_DVATA');
    execute format('update public.work_field set %I = 0 where name = %L', v_col, 'ZZ_PROBA_DVATA');
  end loop;
  raise notice 'OK: 8. -0,01 / 50,01 / 100 → отказ (и в двете колони); 0 и 50 се приемат';
end $$;

-- ---------- 9. Права: агроном/viewer четат колоните; RLS на work_field не е пипан ----------
do $$
declare n int;
begin
  select count(*) into n from pg_policies where schemaname = 'public' and tablename = 'work_field';
  if n <> 4 then raise exception 'Политиките на work_field са % (очаквано 4)', n; end if;
  if not has_column_privilege('authenticated', 'public.work_field', 'overlap_solid_pct', 'UPDATE')
     or not has_column_privilege('authenticated', 'public.work_field', 'overlap_row_pct', 'SELECT') then
    raise exception 'authenticated няма права върху новите колони';
  end if;
  if not has_table_privilege('authenticated', 'public.v_seed_calc', 'SELECT') then
    raise exception 'authenticated загуби SELECT върху v_seed_calc';
  end if;
  raise notice 'OK: 9. правата са запазени';
end $$;

\echo
\echo 'ПРОБАТА Е УСПЕШНА – връщам всичко (ROLLBACK)'
rollback;
