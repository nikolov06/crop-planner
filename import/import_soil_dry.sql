-- СУХА ПРОБА (ROLLBACK): почви по обработваеми полета (почвена карта 1:400 000).
-- Ако миграцията 20261203120000_soil_types още не е приложена, зарежда се временно в същата транзакция.
-- Пуска се от корена на проекта (след: python3 -I scripts/gen_soil_fao.py import/Kristera_soil_types_FAO_Mehanichen_sastav.xlsx import/import_soil_load.sql):
--   psql -P pager=off -v ON_ERROR_STOP=1 "$(cat supabase/.temp/pooler-url)" -f import/import_soil_dry.sql > /tmp/soil_dry.txt 2>&1
\set ON_ERROR_STOP on
\pset pager off
begin;

select to_regclass('public.work_field_soil') is null as need_mig \gset
\if :need_mig
\echo '== Миграцията 20261203120000_soil_types не е приложена – зарежда се временно (ROLLBACK накрая).'
\ir ../supabase/migrations/20261203120000_soil_types.sql
\endif

\ir import_soil_load.sql

-- 7. Проверка като вписан администратор (през RLS и set_work_field_soil): ръчна смяна → „ръчно“; „Върни към картата“
do $$
declare v_org uuid; v_uid uuid; v_wf uuid;
begin
  select organization_id into v_org from public.organization order by created_at limit 1;
  select user_id into v_uid from public.app_user_role where organization_id = v_org and role = 'admin' and farm_base_id is null limit 1;
  if v_uid is null then raise exception 'Няма администратор за организацията – пробата има нужда от него'; end if;
  select work_field_id into v_wf from public.v_work_field_soil where has_map order by work_field_name limit 1;
  perform set_config('test.uid', v_uid::text, true);
  perform set_config('test.wf', v_wf::text, true);
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'field'
              and column_name in ('horizon_depth_cm', 'mechanical_composition', 'soil_type')) then
    raise exception '7: старите колони за почва във field още съществуват';
  end if;
end $$;
set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claim.sub', current_setting('test.uid'), true);
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('test.uid'), 'role', 'authenticated')::text, true);
end $$;
do $$
declare v_wf uuid := current_setting('test.wf')::uuid; v_other smallint; r record;
begin
  select * into r from public.v_work_field_soil where work_field_id = v_wf;
  select soil_type_id into v_other from public.soil_type where soil_type_id <> r.soil_type_id order by soil_code limit 1;
  if not public.set_work_field_soil(v_wf, v_other, r.mechanical_composition_id, r.soil_depth_id) then raise exception '7: set_work_field_soil не записа'; end if;
  select * into r from public.v_work_field_soil where work_field_id = v_wf;
  if not r.soil_type_manual or r.soil_edited_by is null then raise exception '7: след смяна очаквано „ръчно коригирано“ и кой е сменил'; end if;
  perform public.reset_work_field_soil(v_wf);
  select * into r from public.v_work_field_soil where work_field_id = v_wf;
  if r.soil_type_manual or r.mechanical_composition_manual or r.soil_depth_manual or r.soil_edited_at is not null then
    raise exception '7: „Върни към картата“ не върна стойностите';
  end if;
  raise notice 'OK 7: старите колони във field са махнати; запис като администратор; „ръчно коригирано“; „Върни към картата“';
end $$;
reset role;

rollback;
\echo ''
\echo 'ПРОБАТА Е ЗАВЪРШЕНА (ROLLBACK) – нищо не е записано.'
