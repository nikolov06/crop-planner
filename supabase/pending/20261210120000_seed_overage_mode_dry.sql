-- СУХА ПРОБА (ROLLBACK) на migrations/20261210120000_seed_overage_mode.sql.
-- Пуска се от корена на проекта:
--   psql "$(cat supabase/.temp/pooler-url)" -f supabase/pending/20261210120000_seed_overage_mode_dry.sql
-- Спира при първата грешка; при успех накрая пише „ПРОБАТА Е УСПЕШНА“ и връща всичко (ROLLBACK).
\set ON_ERROR_STOP on
begin;

-- ---------- Преди миграцията: какво има днес ----------
create temp table _calc_before as select * from public.v_seed_calc;
create temp table _need_before as select * from public.v_seed_need;
create temp table _cols_before as
  select table_name, ordinal_position, column_name, data_type, numeric_precision, numeric_scale
    from information_schema.columns
   where table_schema = 'public' and table_name in ('v_seed_calc', 'v_seed_need');

\echo
\echo '== Днес (преди миграцията) =='
select overage_source, count(*) as redove from _calc_before group by 1 order by 1;
select count(*) filter (where overlap_solid_pct is not null) as poleta_s_sleti_pct,
       count(*) filter (where overlap_row_pct is not null)   as poleta_s_redovi_pct,
       count(*) as obrabotvaemi_poleta
  from public.work_field;

-- ---------- Миграцията ----------
\ir ../migrations/20261210120000_seed_overage_mode.sql

-- ---------- 0а. Старите колони са същите (на същите места), новата е накрая ----------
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
  if v_new is distinct from 'overage_mode' then raise exception 'Неочаквани нови колони: %', v_new; end if;
  raise notice 'OK: старите колони са същите; нова накрая: %', v_new;
end $$;

-- ---------- 0б. Без настройка (= 'crop') и без % по полета – всичко е като днес, ред по ред ----------
do $$
declare d1 int; d2 int; d3 int; d4 int; n_mode int; n_wf_pct int;
begin
  select count(*) into n_wf_pct from public.work_field where overlap_solid_pct is not null or overlap_row_pct is not null;
  select count(*) into d1 from (
    select * from _calc_before except
    select planting_seed_id, organization_id, planting_id, variety_id, batch_id, season_id, farm_base_id, crop_id, crop_name,
           seeding_method, rate_basis, order_unit, area_da, target_rate, overage_pct, rounding_step, tkw_g, germination_pct, seeds_per_pack,
           total_seeds_m2, raw_kg_da, rate_kg_da, rate_kg_ha, missing_batch_data, need_kg, need_t, seeds_total, packs,
           rate_kg_da_calc, rate_is_manual, tkw_source, germ_source, need_t_base, packs_base, rate_kg_da_info,
           overage_source, work_field_id, work_field_name
      from public.v_seed_calc) x;
  select count(*) into d2 from _calc_before;
  select count(*) into d3 from public.v_seed_calc;
  select count(*) into d4 from (select * from _need_before except select * from public.v_seed_need) x;
  select count(*) into n_mode from public.v_seed_calc where overage_mode <> 'crop';
  if d1 > 0 or d2 <> d3 or d4 > 0 then
    raise exception 'v_seed_calc/v_seed_need се различават от днешните: % реда, брой % → %, need % (обработваеми полета с %% днес: %)', d1, d2, d3, d4, n_wf_pct;
  end if;
  if n_mode > 0 then raise exception '% реда не са в режим crop', n_mode; end if;
  raise notice 'OK: % реда в v_seed_calc – идентични ред по ред (всички колони); всички в режим „crop“; v_seed_need без промяна', d3;
end $$;

-- ---------- Тестови данни: по един ред на култура, на различни БЗС ----------
create temp table _pick as
select distinct on (k.role) k.role, v.planting_seed_id, v.planting_id, v.organization_id, v.season_id, ctx.field_id, v.crop_name
  from (values ('W', 'ПШЕНИЦА'), ('S', 'СЛЪНЧОГЛЕД'), ('C', 'ЦАРЕВИЦА'), ('R', 'РАПИЦА'), ('P', 'ЕЧЕМИК'), ('N', 'СОРГО')) k(role, crop)
  join public.v_seed_calc v on v.crop_name = k.crop
  join public.v_planting_context ctx on ctx.planting_id = v.planting_id
  join public.planting_seed ps on ps.planting_seed_id = v.planting_seed_id
 where not ctx.is_locked and ps.overage_pct is null
   and v.season_id = (select season_id from public.season where is_current)
 order by k.role, v.planting_seed_id;

do $$
declare n int; nf int; no int;
begin
  select count(*), count(distinct field_id), count(distinct organization_id) into n, nf, no from _pick;
  if n < 4 or nf <> n or no <> 1 then raise exception 'Тестовите редове: % реда, % БЗС, % организации (нужни ≥ 4 на различни БЗС, една организация)', n, nf, no; end if;
  raise notice 'OK: тестови редове (текущ сезон) – %', (select string_agg(role || '=' || crop_name, ', ' order by role) from _pick);
end $$;

insert into public.work_field (organization_id, name, overlap_solid_pct, overlap_row_pct)
select organization_id, 'ZZ_PROBA_DVATA', 4.25, 2.5 from _pick limit 1;
insert into public.work_field (organization_id, name, overlap_solid_pct, overlap_row_pct)
select organization_id, 'ZZ_PROBA_SAMO_SLETI', 6, null from _pick limit 1;
update public.field set work_field_id = (select work_field_id from public.work_field where name = 'ZZ_PROBA_DVATA')
 where field_id in (select field_id from _pick where role in ('W', 'S', 'R'));
update public.field set work_field_id = (select work_field_id from public.work_field where name = 'ZZ_PROBA_SAMO_SLETI')
 where field_id in (select field_id from _pick where role = 'C');
update public.field set work_field_id = null where field_id in (select field_id from _pick where role = 'N');

-- default на културата за всяка роля (за очакваните стойности)
create temp table _crop_def as
select p.role, coalesce(cr.seed_overage_pct, 0)::numeric as def
  from _pick p join public.crop cr on cr.name_bg = p.crop_name;

create function pg_temp.chk(p_role text, p_pct numeric, p_src text, p_mode text, p_msg text) returns void language plpgsql as $$
declare r record;
begin
  if not exists (select 1 from _pick where role = p_role) then raise notice 'пропуснато (няма ред): %', p_msg; return; end if;
  select v.* into r from public.v_seed_calc v where v.planting_seed_id = (select planting_seed_id from _pick where role = p_role);
  if r.overage_pct is distinct from p_pct or r.overage_source is distinct from p_src or r.overage_mode is distinct from p_mode then
    raise exception 'FAIL %: очаквано % %% / % / %, получено % %% / % / %', p_msg, p_pct, p_src, p_mode, r.overage_pct, r.overage_source, r.overage_mode;
  end if;
  if r.need_t_base is not null and abs(r.need_t - r.need_t_base * (1 + p_pct / 100)) > 1e-9 then
    raise exception 'FAIL %: need_t % ≠ need_t_base % × (1 + %%)', p_msg, r.need_t, r.need_t_base;
  end if;
  if r.packs_base is not null and abs(r.packs - r.packs_base * (1 + p_pct / 100)) > 1e-9 then
    raise exception 'FAIL %: packs % ≠ packs_base % × (1 + %%)', p_msg, r.packs, r.packs_base;
  end if;
  raise notice 'OK: % → % %% (%, режим %)', p_msg, r.overage_pct, r.overage_source, r.overage_mode;
end $$;
create function pg_temp.def(p_role text) returns numeric language sql as $$ select def from _crop_def where role = p_role $$;

\echo
\echo '== 1. Режим „По култура“ (без настройка): % на полетата се игнорират =='
select pg_temp.chk('W', pg_temp.def('W'), 'crop', 'crop', '1. пшеница, поле с 4,25 % → default на културата');
select pg_temp.chk('S', pg_temp.def('S'), 'crop', 'crop', '1. слънчоглед, поле с 2,5 % → default на културата');
select pg_temp.chk('C', pg_temp.def('C'), 'crop', 'crop', '1. царевица → default');
select pg_temp.chk('N', pg_temp.def('N'), 'crop', 'crop', '1. сорго, без поле → default');

-- ---------- 2. Смяна на режима през RPC – като потребител ----------
create temp table _users as
select r.user_id, r.role, r.farm_base_id from public.app_user_role r where r.organization_id = (select organization_id from _pick limit 1);
grant select on _users to authenticated;
grant select on _pick to authenticated;

create function pg_temp.as_user(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
end $$;

do $$
declare v_admin uuid; v_res text; ok boolean;
begin
  select user_id into v_admin from _users where role = 'admin' limit 1;
  if v_admin is null then raise exception 'Няма администратор в организацията'; end if;

  -- 2а. без роля в организацията → отказ
  perform pg_temp.as_user(gen_random_uuid());
  set local role authenticated;
  ok := false;
  begin
    perform public.set_seed_overage_mode((select organization_id from _pick limit 1), (select season_id from _pick limit 1), 'work_field');
  exception when insufficient_privilege then ok := true;
  end;
  reset role;
  if not ok then raise exception 'FAIL 2а: потребител без роля смени режима'; end if;
  raise notice 'OK: 2а. без роля → отказ';

  -- 2б. директен запис в таблицата (без RPC) → отказ от RLS дори за администратор
  perform pg_temp.as_user(v_admin);
  set local role authenticated;
  ok := false;
  begin
    insert into public.season_org_setting (organization_id, season_id, overage_mode)
    values ((select organization_id from _pick limit 1), (select season_id from _pick limit 1), 'work_field');
  exception when insufficient_privilege then ok := true;
  end;
  reset role;
  if not ok then raise exception 'FAIL 2б: директен запис в season_org_setting е приет'; end if;
  raise notice 'OK: 2б. директен запис → отказ (само през RPC)';

  -- 2в. непознат режим → отказ
  perform pg_temp.as_user(v_admin);
  set local role authenticated;
  ok := false;
  begin
    perform public.set_seed_overage_mode((select organization_id from _pick limit 1), (select season_id from _pick limit 1), 'field');
  exception when invalid_parameter_value then ok := true;
  end;
  reset role;
  if not ok then raise exception 'FAIL 2в: непознат режим е приет'; end if;
  raise notice 'OK: 2в. непознат режим → отказ';

  -- 2г. администратор → „По поле“
  perform pg_temp.as_user(v_admin);
  set local role authenticated;
  v_res := public.set_seed_overage_mode((select organization_id from _pick limit 1), (select season_id from _pick limit 1), 'work_field');
  reset role;
  if v_res <> 'work_field' then raise exception 'FAIL 2г: %', v_res; end if;
  raise notice 'OK: 2г. администратор смени режима на „По поле“';
end $$;

-- 2д. агроном с ограничение по база (ако има) → отказ: настройката е за цялата организация
do $$
declare v_ag uuid; ok boolean;
begin
  select user_id into v_ag from _users where role = 'agronomist' and farm_base_id is not null limit 1;
  if v_ag is null then raise notice 'пропуснато 2д: няма агроном с ограничение по база'; return; end if;
  perform pg_temp.as_user(v_ag);
  set local role authenticated;
  ok := false;
  begin
    perform public.set_seed_overage_mode((select organization_id from _pick limit 1), (select season_id from _pick limit 1), 'crop');
  exception when insufficient_privilege then ok := true;
  end;
  reset role;
  if not ok then raise exception 'FAIL 2д: агроном с база смени режима'; end if;
  raise notice 'OK: 2д. агроном с ограничение по база → отказ';
end $$;

\echo
\echo '== 3. Режим „По поле“: ръчен → поле → култура =='
select pg_temp.chk('W', 4.25, 'work_field', 'work_field', '3. пшеница → слети % на полето');
select pg_temp.chk('S', 2.50, 'work_field', 'work_field', '3. слънчоглед → редови % на полето');
select pg_temp.chk('R', 4.25, 'work_field', 'work_field', '3. рапица → слети %');
select pg_temp.chk('C', pg_temp.def('C'), 'crop', 'work_field', '3. царевица, поле само със слети % → default на културата');
select pg_temp.chk('N', pg_temp.def('N'), 'crop', 'work_field', '3. сорго без поле → default');
-- редова култура на поле само със слети % → default на културата (и когато в сезона няма царевица)
update public.field set work_field_id = (select work_field_id from public.work_field where name = 'ZZ_PROBA_SAMO_SLETI')
 where field_id in (select field_id from _pick where role = 'S');
select pg_temp.chk('S', pg_temp.def('S'), 'crop', 'work_field', '3. слънчоглед, поле само със слети % → default на културата');
update public.field set work_field_id = (select work_field_id from public.work_field where name = 'ZZ_PROBA_DVATA')
 where field_id in (select field_id from _pick where role = 'S');

-- 3б. другите сезони остават „По култура“
do $$
declare n int;
begin
  select count(*) into n from public.v_seed_calc
   where season_id <> (select season_id from _pick limit 1) and overage_mode <> 'crop';
  if n > 0 then raise exception 'FAIL 3б: % реда от други сезони не са в режим crop', n; end if;
  raise notice 'OK: 3б. другите сезони остават „По култура“';
end $$;

\echo
\echo '== 4. Ръчният % печели и в двата режима =='
update public.planting_seed set overage_pct = 7 where planting_seed_id = (select planting_seed_id from _pick where role = 'W');
select pg_temp.chk('W', 7.00, 'manual', 'work_field', '4. „По поле“: ръчен 7 %');
update public.season_org_setting set overage_mode = 'crop';
select pg_temp.chk('W', 7.00, 'manual', 'crop', '4. „По култура“: ръчен 7 %');
update public.planting_seed set overage_pct = null where planting_seed_id = (select planting_seed_id from _pick where role = 'W');
select pg_temp.chk('W', pg_temp.def('W'), 'crop', 'crop', '4. „По култура“, без ръчен → default (полето се игнорира)');

\echo
\echo '== 4б. Няма запис за организация × сезон → coalesce = crop =='
update public.season_org_setting set overage_mode = 'work_field';
select pg_temp.chk('W', 4.25, 'work_field', 'work_field', '4б. преди изтриването: „По поле“ от полето');
delete from public.season_org_setting;
select pg_temp.chk('W', pg_temp.def('W'), 'crop', 'crop', '4б. записът изтрит → режим crop, default на културата');
do $$
declare n int;
begin
  select count(*) into n from public.v_seed_calc where overage_mode is distinct from 'crop' or overage_source = 'work_field';
  if n > 0 then raise exception 'FAIL 4б: без записи % реда не са crop / ползват полето', n; end if;
  raise notice 'OK: 4б. без нито един запис в season_org_setting всички редове са crop, полето не се ползва';
end $$;

-- ---------- 5. Права и зависимости ----------
do $$
declare n int;
begin
  if not has_table_privilege('authenticated', 'public.v_seed_calc', 'SELECT') then raise exception 'authenticated загуби SELECT върху v_seed_calc'; end if;
  if not has_table_privilege('authenticated', 'public.season_org_setting', 'SELECT') then raise exception 'authenticated няма SELECT върху season_org_setting'; end if;
  if has_function_privilege('anon', 'public.set_seed_overage_mode(uuid, smallint, text)', 'EXECUTE') then raise exception 'anon може да вика set_seed_overage_mode'; end if;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename = 'season_org_setting';
  if n <> 1 then raise exception 'season_org_setting: % политики (очаквано 1 – само четене)', n; end if;
  raise notice 'OK: 5. права – четене за организацията, запис само през RPC, anon без достъп';
end $$;

\echo
\echo 'ПРОБАТА Е УСПЕШНА – връщам всичко (ROLLBACK)'
rollback;
