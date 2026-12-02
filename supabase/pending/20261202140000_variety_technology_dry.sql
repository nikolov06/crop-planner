-- СУХА ПРОБА (ROLLBACK) на migrations/20261202140000_variety_technology.sql
-- Пуска се от корена на проекта:
--   psql -P pager=off -v ON_ERROR_STOP=1 "$(cat supabase/.temp/pooler-url)" -f supabase/pending/20261202140000_variety_technology_dry.sql
-- Нищо не се записва: всичко е в една транзакция с ROLLBACK накрая.
\set ON_ERROR_STOP on
\pset pager off
begin;

\ir ../migrations/20261202140000_variety_technology.sql

\echo ''
\echo '== 1. Сортове слънчоглед след еднократното попълване'
select v.name as "сорт", coalesce(v.technology, '') as "technology", v.oil_type as "масло", v.herbicide_tech as "херб."
  from public.variety v join public.crop c on c.crop_id = v.crop_id
 where c.name_bg = 'СЛЪНЧОГЛЕД' order by v.name;

-- очаквано от web/src/lib/seedtech.ts (guess) и след ръчните стойности за „VO“ и „Сумико“ (final)
create temp table _expect (name text, guess_oil text, guess_herb text, final_oil text, final_herb text) on commit drop;
insert into _expect values
  ('LG 50.459 SH HO', 'HO', 'SX', 'HO', 'SX'),
  ('LG 50.479 SX', 'Lin', 'SX', 'Lin', 'SX'),
  ('LG 50.487 CLP HO', 'HO', 'CLP', 'HO', 'CLP'),
  ('LG 50.540 CLP HO', 'HO', 'CLP', 'HO', 'CLP'),
  ('LG 50.550 CLP', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('P64 LE 280', 'Lin', 'SX', 'Lin', 'SX'),
  ('P64 HE 233', 'HO', 'SX', 'HO', 'SX'),
  ('P64 LP 430', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('P64 HE 244', 'HO', 'SX', 'HO', 'SX'),
  ('P64 HE 244+АРТЕМИД', 'HO', 'SX', 'HO', 'SX'),
  ('P64 HE 418', 'HO', 'SX', 'HO', 'SX'),
  ('P64 LE 162+Артемид', 'Lin', 'SX', 'Lin', 'SX'),
  ('P64 LP 146', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('СИ ДИЕГО CLP', 'HO', 'CLP', 'HO', 'CLP'),
  ('СИ Мичиган CLP', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('Сулиано HTS', 'HO', 'SX', 'HO', 'SX'),
  ('Субео HTS', 'HO', 'SX', 'HO', 'SX'),
  ('СИ Капричио AR HO', 'HO', 'CONV', 'HO', 'CONV'),
  ('DELICIO CLP HO', 'HO', 'CLP', 'HO', 'CLP'),
  ('LG 50.549 EXP VO', 'Lin', 'SX', 'Lin', 'SX'),
  ('LG 50.549 SX', 'Lin', 'SX', 'Lin', 'SX'),
  ('LHA62270/41 CLP', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('LHE 52263/51 SX', 'Lin', 'SX', 'Lin', 'SX'),
  ('LID 50.53', 'Lin', 'CONV', 'Lin', 'CONV'),
  ('P 64 HE 133', 'HO', 'SX', 'HO', 'SX'),
  ('P 64 HE 144', 'HO', 'SX', 'HO', 'SX'),
  ('P 64 HE 144 EXP VO', 'HO', 'SX', 'HO', 'SX'),
  ('P 64 LE 185', 'Lin', 'SX', 'Lin', 'SX'),
  ('P64 HE188', 'HO', 'SX', 'HO', 'SX'),
  ('P64 HE233 - архив', 'HO', 'SX', 'HO', 'SX'),
  ('P64 LE 162', 'Lin', 'SX', 'Lin', 'SX'),
  ('P64LE136', 'Lin', 'SX', 'Lin', 'SX'),
  ('P64LE168', 'Lin', 'SX', 'Lin', 'SX'),
  ('P64LP130', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('P64LP170 Clearfield Plus', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('P64LP180 Clearfield Plus', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('P64LP464 Clearfield Plus', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('АКОРДИС CPL', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('Експерто CL VO', 'Lin', 'CL', 'HO', 'CL'),
  ('ЕС БЕЛФИС CLP', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('ЕС ОАЗИС CPL', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('ЕС ЦЕЙЛОН SU', 'Lin', 'SX', 'Lin', 'SX'),
  ('ИН СЪН 222 CPL', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('Инсън 333 CLP', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('Оазис CLP', 'Lin', 'CLP', 'Lin', 'CLP'),
  ('СУБЕЛИО', 'Lin', 'CONV', 'Lin', 'CONV'),
  ('Субелио Exp VO', 'Lin', 'SX', 'HO', 'SX'),
  ('Субео Exp VO', 'Lin', 'SX', 'HO', 'SX'),
  ('СУЛИАНО EXP VO', 'Lin', 'SX', 'HO', 'SX'),
  ('Сумико', 'Lin', 'CONV', 'Lin', 'SX'),
  ('СУМИКО HTS', 'Lin', 'SX', 'Lin', 'SX'),
  ('СУРЕЛИ HTS', 'Lin', 'SX', 'Lin', 'SX'),
  ('Сурест HTS', 'Lin', 'SX', 'Lin', 'SX'),
  ('ТАЛЕНТО', 'Lin', 'CONV', 'Lin', 'CONV');

\echo '== 2. SQL (app.guess_variety_tech) срещу TS (guessVarietyTech) и крайните стойности срещу очакваните'
select count(*) as "сравнени",
       count(*) filter (where (g.oil_type, g.herbicide_tech) is distinct from (e.guess_oil, e.guess_herb)) as "SQL ≠ TS",
       count(*) filter (where (v.oil_type, v.herbicide_tech) is distinct from (e.final_oil, e.final_herb)) as "крайни ≠ очаквани",
       (select count(*) from public.variety v2 join public.crop c2 on c2.crop_id = v2.crop_id
         where c2.name_bg = 'СЛЪНЧОГЛЕД' and not exists (select 1 from _expect x where x.name = v2.name)) as "сортове извън списъка"
  from _expect e
  join public.crop c on c.name_bg = 'СЛЪНЧОГЛЕД'
  join public.variety v on v.crop_id = c.crop_id and v.name = e.name
  cross join lateral app.guess_variety_tech(c.name_bg, v.name, v.technology) g;
select e.name as "разлика при", g.oil_type || '/' || g.herbicide_tech as "SQL", e.guess_oil || '/' || e.guess_herb as "TS",
       v.oil_type || '/' || v.herbicide_tech as "крайно", e.final_oil || '/' || e.final_herb as "очаквано"
  from _expect e
  join public.crop c on c.name_bg = 'СЛЪНЧОГЛЕД'
  join public.variety v on v.crop_id = c.crop_id and v.name = e.name
  cross join lateral app.guess_variety_tech(c.name_bg, v.name, v.technology) g
 where (g.oil_type, g.herbicide_tech) is distinct from (e.guess_oil, e.guess_herb)
    or (v.oil_type, v.herbicide_tech) is distinct from (e.final_oil, e.final_herb);

\echo '== 2б. „СУБЕЛИО“ – деактивиран; къде е назначен (информативно)'
select v.name as "сорт", v.is_active as "активен",
       (select count(*) from public.planting_seed s where s.variety_id = v.variety_id) as "назначен на БЗС",
       (select count(*) from public.seed_batch b where b.variety_id = v.variety_id) as "партиди",
       (select count(*) from public.offer_line o where o.variety_id = v.variety_id) as "редове в оферти"
  from public.variety v join public.crop c on c.crop_id = v.crop_id
 where c.name_bg = 'СЛЪНЧОГЛЕД' and v.name in ('СУБЕЛИО', 'Субелио Exp VO');

\echo '== 3. Други култури: попълнени тип масло / херб. технология (очаквано 0)'
select count(*) as "други култури с попълнено"
  from public.variety v join public.crop c on c.crop_id = v.crop_id
 where c.name_bg <> 'СЛЪНЧОГЛЕД' and (v.oil_type is not null or v.herbicide_tech is not null);

-- =====================================================================
-- 4. Тригер при нов сорт (като собственик)
-- =====================================================================
do $$
declare v_sun uuid; v_corn uuid; r record;
begin
  select crop_id into v_sun from public.crop where name_bg = 'СЛЪНЧОГЛЕД';
  select crop_id into v_corn from public.crop where name_bg = 'ЦАРЕВИЦА';
  insert into public.variety (crop_id, name) values (v_sun, 'P64HE999 ТЕСТ') returning oil_type, herbicide_tech into r;
  if (r.oil_type, r.herbicide_tech) is distinct from ('HO', 'SX') then raise exception 'нов сорт: очаквано HO/SX, получено %/%', r.oil_type, r.herbicide_tech; end if;
  insert into public.variety (crop_id, name, oil_type) values (v_sun, 'ТЕСТ ръчно CLP HO', 'Lin') returning oil_type, herbicide_tech into r;
  if (r.oil_type, r.herbicide_tech) is distinct from ('Lin', null) then raise exception 'ръчно зададено: очаквано Lin/празно, получено %/%', r.oil_type, r.herbicide_tech; end if;
  if v_corn is not null then
    insert into public.variety (crop_id, name) values (v_corn, 'ТЕСТ царевица SX HO') returning oil_type, herbicide_tech into r;
    if r.oil_type is not null or r.herbicide_tech is not null then raise exception 'царевица: очаквано празно'; end if;
  end if;
  begin
    insert into public.variety (crop_id, name, oil_type) values (v_sun, 'ТЕСТ грешен', 'XX');
    raise exception 'грешен тип масло е приет';
  exception when check_violation then null;
  end;
  raise notice 'OK 4: нов сорт – разпознаване; ръчно зададеното не се пипа; други култури – празно; само Lin/HO';
end $$;

-- =====================================================================
-- 5. Импорт с планирана технология и отмяна (като вписан администратор, през RLS)
-- =====================================================================
do $$
declare v_org uuid; v_uid uuid; v_season smallint; v_sun uuid; v_fb uuid; v_field uuid; v_fcy uuid; v_pl uuid; v_var uuid;
begin
  select organization_id into v_org from public.organization order by created_at limit 1;
  select user_id into v_uid from public.app_user_role where organization_id = v_org and role = 'admin' and farm_base_id is null limit 1;
  if v_uid is null then raise exception 'Няма администратор за организацията – пробата има нужда от него'; end if;
  select season_id into v_season from public.season where is_current;
  select crop_id into v_sun from public.crop where name_bg = 'СЛЪНЧОГЛЕД';
  insert into public.farm_base (organization_id, name) values (v_org, 'ТЕСТ технология (проба)') returning farm_base_id into v_fb;
  insert into public.field (organization_id, current_farm_base_id) values (v_org, v_fb) returning field_id into v_field;
  insert into public.field_crop_year (organization_id, field_id, season_id, field_name, isak_number)
  values (v_org, v_field, v_season, 'ТЕСТ-ТЕХН-01', '99998-1') returning fcy_id into v_fcy;
  insert into public.field_planting (organization_id, fcy_id, role, crop_id, planted_area_da)
  values (v_org, v_fcy, 'main', v_sun, 100) returning planting_id into v_pl;
  select variety_id into v_var from public.variety where crop_id = v_sun and name = 'P64HE999 ТЕСТ';
  perform set_config('test.uid', v_uid::text, true);
  perform set_config('test.pl', v_pl::text, true);
  perform set_config('test.var', v_var::text, true);
  perform set_config('test.season', v_season::text, true);
end $$;

set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claim.sub', current_setting('test.uid'), true);
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('test.uid'), 'role', 'authenticated')::text, true);
end $$;

do $$
declare
  v_pl uuid := current_setting('test.pl')::uuid; v_var uuid := current_setting('test.var')::uuid; v_s smallint := current_setting('test.season')::smallint;
  v_i1 uuid; v_i2 uuid; v_p text;
begin
  -- а) импорт с технология HO
  v_i1 := public.apply_seed_import(v_s, '{}'::jsonb, 'проба', 1, false,
    jsonb_build_array(jsonb_build_object('planting_id', v_pl, 'variety_id', v_var, 'target_rate', 6000, 'source_name', 'ТЕСТ-ТЕХН-01', 'planned_oil_type', 'HO')));
  select planned_oil_type into v_p from public.field_planting where planting_id = v_pl;
  if v_p is distinct from 'HO' then raise exception 'а) очаквано HO, получено %', v_p; end if;
  if not (select planned_set and prev_planned_oil_type is null from public.seed_import_item where import_id = v_i1) then raise exception 'а) seed_import_item без planned_set'; end if;

  -- б) повторен импорт без колона „Технология“ и с друга норма – планираната остава
  v_i2 := public.apply_seed_import(v_s, '{}'::jsonb, 'проба 2', 1, true,
    jsonb_build_array(jsonb_build_object('planting_id', v_pl, 'variety_id', v_var, 'target_rate', 6500, 'source_name', 'ТЕСТ-ТЕХН-01')));
  select planned_oil_type into v_p from public.field_planting where planting_id = v_pl;
  if v_p is distinct from 'HO' then raise exception 'б) повторният импорт изтри технологията (%)', v_p; end if;

  -- в) смяна на сорта директно – планираната остава
  update public.planting_seed set target_rate = 6600 where planting_id = v_pl;
  update public.planting_seed set target_rate = 6500 where planting_id = v_pl;

  -- г) непозната технология – отказ
  begin
    perform public.apply_seed_import(v_s, '{}'::jsonb, 'проба 3', 1, true,
      jsonb_build_array(jsonb_build_object('planting_id', v_pl, 'variety_id', v_var, 'target_rate', 6500, 'source_name', 'ТЕСТ-ТЕХН-01', 'planned_oil_type', 'XX')));
    raise exception 'г) приета е непозната технология';
  exception when raise_exception then
    if sqlerrm not like '%непозната технология%' then raise; end if;
  end;
  raise notice 'OK 5а–г: импортът записва технологията; повторният импорт без колона не я трие; непозната стойност – отказ';
  perform set_config('test.i1', v_i1::text, true);
  perform set_config('test.i2', v_i2::text, true);
end $$;

-- д) отмяна: първо втория (не е задавал технология – остава HO), после първия (връща празно)
do $$
declare v_pl uuid := current_setting('test.pl')::uuid; v_p text;
begin
  -- редът е пипнат в в) – връщаме updated_at, както е след втория импорт, за да мине проверката на отмяната
  update public.planting_seed s set updated_at = i.new_updated_at
    from public.seed_import_item i where i.import_id = current_setting('test.i2')::uuid and s.planting_seed_id = i.new_seed_id;
  perform public.undo_seed_import(current_setting('test.i2')::uuid);
  select planned_oil_type into v_p from public.field_planting where planting_id = v_pl;
  if v_p is distinct from 'HO' then raise exception 'д) отмяната на импорт без технология я промени (%)', v_p; end if;
  perform public.undo_seed_import(current_setting('test.i1')::uuid);
  select planned_oil_type into v_p from public.field_planting where planting_id = v_pl;
  if v_p is not null then raise exception 'д) отмяната не върна технологията (%)', v_p; end if;

  -- е) редакция от приложението (RLS за field_planting)
  update public.field_planting set planned_oil_type = 'Lin' where planting_id = v_pl;
  select planned_oil_type into v_p from public.field_planting where planting_id = v_pl;
  if v_p is distinct from 'Lin' then raise exception 'е) администраторът не може да зададе технология'; end if;
  raise notice 'OK 5д–е: отмяната връща технологията само ако импортът я е задал; редакция през RLS';
end $$;

reset role;
rollback;
\echo ''
\echo 'ПРОБАТА Е УСПЕШНА (ROLLBACK) – нищо не е записано.'
