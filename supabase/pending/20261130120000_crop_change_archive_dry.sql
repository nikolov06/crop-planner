-- СУХА ПРОБА (ROLLBACK) на migrations/20261130120000_crop_change_archive.sql
-- (миграцията е в pending/, докато няма „да, push“; тогава се мести в migrations/).
-- Пуска се от корена на проекта:
--   psql "$(cat supabase/.temp/pooler-url)" -f supabase/pending/20261130120000_crop_change_archive_dry.sql
-- Създава собствени тестови данни (база „ТЕСТ архив (проба)“, 11 БЗС „ТЕСТ-АРХ-…“, сортове и продукти „ТЕСТ …“)
-- и проверява сценариите. Спира при първата грешка; при успех пише „ПРОБАТА Е УСПЕШНА“ и връща всичко (ROLLBACK).
\set ON_ERROR_STOP on
\pset pager off
begin;

\ir ../migrations/20261130120000_crop_change_archive.sql

-- =====================================================================
-- Тестови данни (като собственик на базата, без RLS). Идентификаторите са в настройки test.*
-- =====================================================================
do $$
declare
  v_org uuid; v_uid uuid; v_season smallint; v_sun uuid; v_corn uuid; v_fb uuid;
  v_var_sun uuid; v_var_corn uuid; v_fp uuid; v_p1 uuid; v_p2 uuid; v_p3 uuid;
  v_osn smallint; v_veg smallint; v_field uuid; v_fcy uuid; v_pl uuid; v_pls uuid[] := '{}';
begin
  select organization_id into v_org from public.organization order by created_at limit 1;
  select user_id into v_uid from public.app_user_role where organization_id = v_org and role = 'admin' and farm_base_id is null limit 1;
  if v_uid is null then raise exception 'Няма администратор за организацията – пробата има нужда от него'; end if;
  select season_id into v_season from public.season where is_current;
  select crop_id into v_sun  from public.crop where name_bg = 'СЛЪНЧОГЛЕД';
  select crop_id into v_corn from public.crop where name_bg = 'ЦАРЕВИЦА';
  select stage_id into v_osn from public.fertilization_stage where name_bg = 'Основно';
  select stage_id into v_veg from public.fertilization_stage where name_bg = 'Вегетационно 1';

  insert into public.farm_base (organization_id, name) values (v_org, 'ТЕСТ архив (проба)') returning farm_base_id into v_fb;
  insert into public.variety (crop_id, name, seeds_per_pack) values (v_sun, 'ТЕСТ хибрид слънчоглед', 150000) returning variety_id into v_var_sun;
  insert into public.variety (crop_id, name, seeds_per_pack) values (v_corn, 'ТЕСТ хибрид царевица', 80000) returning variety_id into v_var_corn;
  insert into public.fertilizer_product (code, name, category, form, n_pct) values ('ТЕСТ-АРХ', 'ТЕСТ тор', 'mineral', 'solid', 30) returning product_id into v_fp;
  insert into public.stage_product (organization_id, stage_id, product_id, farm_base_id, unit) values
    (v_org, v_osn, v_fp, v_fb, 'kg_da'), (v_org, v_veg, v_fp, v_fb, 'kg_da');
  insert into public.prz_product (source, trade_name) values ('bfsa', 'ТЕСТ ХЕРБИЦИД САМО СЛЪНЧОГЛЕД') returning prz_product_id into v_p1;
  insert into public.prz_product (source, trade_name) values ('bfsa', 'ТЕСТ ФУНГИЦИД ОБЩ') returning prz_product_id into v_p2;
  insert into public.prz_product (source, trade_name) values ('own',  'ТЕСТ ПРИЛЕПИТЕЛ') returning prz_product_id into v_p3;
  insert into public.prz_use (prz_product_id, crop_id, dose_min, dose_max, dose_unit) values
    (v_p1, v_sun, 100, 200, 'ml_da'), (v_p2, v_sun, 50, 100, 'ml_da'), (v_p2, v_corn, 50, 100, 'ml_da');

  -- 11 БЗС със слънчоглед: № 0 за единична смяна, № 1–10 за масова
  for i in 0..10 loop
    insert into public.field (organization_id, current_farm_base_id) values (v_org, v_fb) returning field_id into v_field;
    insert into public.field_crop_year (organization_id, field_id, season_id, field_name, isak_number)
    values (v_org, v_field, v_season, 'ТЕСТ-АРХ-' || lpad(i::text, 2, '0'), '99999-' || i) returning fcy_id into v_fcy;
    insert into public.field_planting (organization_id, fcy_id, role, crop_id, planted_area_da)
    values (v_org, v_fcy, 'main', v_sun, 100) returning planting_id into v_pl;
    v_pls := v_pls || v_pl;
    insert into public.planting_seed (organization_id, planting_id, variety_id, area_da, target_rate) values (v_org, v_pl, v_var_sun, 100, 6000);
    insert into public.fert_plan_line (organization_id, planting_id, stage_id, product_id, rate_per_da, unit) values
      (v_org, v_pl, v_osn, v_fp, 20, 'kg_da'), (v_org, v_pl, v_veg, v_fp, 15, 'kg_da');
    insert into public.planting_prz (organization_id, planting_id, prz_product_id, stage, dose_per_da, dose_unit, area_da) values
      (v_org, v_pl, v_p1, 't1', 150, 'ml_da', 100),          -- само за слънчоглед → архив
      (v_org, v_pl, v_p3, 't1', 50,  'ml_da', 100),          -- прилепител с архивиран продукт → архив
      (v_org, v_pl, v_p2, 't2', 80,  'ml_da', 100),          -- и за царевица → запази
      (v_org, v_pl, v_p3, 't2', 50,  'ml_da', 100),          -- прилепител със запазен продукт → запази
      (v_org, v_pl, v_p3, 'corrective', 50, 'ml_da', 100);   -- прилепител сам → запази
  end loop;

  -- № 11: коктейли за проверка 9 и остарял прозорец (проверка 11); не е в test.pls
  insert into public.field (organization_id, current_farm_base_id) values (v_org, v_fb) returning field_id into v_field;
  insert into public.field_crop_year (organization_id, field_id, season_id, field_name, isak_number)
  values (v_org, v_field, v_season, 'ТЕСТ-АРХ-11', '99999-11') returning fcy_id into v_fcy;
  insert into public.field_planting (organization_id, fcy_id, role, crop_id, planted_area_da)
  values (v_org, v_fcy, 'main', v_sun, 100) returning planting_id into v_pl;
  insert into public.planting_prz (organization_id, planting_id, prz_product_id, stage, dose_per_da, dose_unit, area_da) values
    (v_org, v_pl, v_p1, 't1', 150, 'ml_da', 100),          -- (а) единственият регистров продукт → архив
    (v_org, v_pl, v_p3, 't1', 50,  'ml_da', 100),          --     ⇒ прилепителят → архив
    (v_org, v_pl, v_p1, 't2', 150, 'ml_da', 100),          -- (б) един регистров → архив,
    (v_org, v_pl, v_p2, 't2', 80,  'ml_da', 100),          --     друг → запази
    (v_org, v_pl, v_p3, 't2', 50,  'ml_da', 100),          --     ⇒ прилепителят → запази
    (v_org, v_pl, v_p3, 'corrective', 50, 'ml_da', 100);   -- (в) сам ⇒ запази
  perform set_config('test.pl_ck', v_pl::text, true);

  -- № 12: импорт на сортове, записан преди миграцията (prev_rows без needs_review / review_reason) – проверка 12
  declare
    x public.planting_seed%rowtype; y public.planting_seed%rowtype; v_imp uuid;
  begin
    insert into public.field (organization_id, current_farm_base_id) values (v_org, v_fb) returning field_id into v_field;
    insert into public.field_crop_year (organization_id, field_id, season_id, field_name, isak_number)
    values (v_org, v_field, v_season, 'ТЕСТ-АРХ-12', '99999-12') returning fcy_id into v_fcy;
    insert into public.field_planting (organization_id, fcy_id, role, crop_id, planted_area_da)
    values (v_org, v_fcy, 'main', v_sun, 100) returning planting_id into v_pl;
    insert into public.planting_seed (organization_id, planting_id, variety_id, area_da, target_rate)
    values (v_org, v_pl, v_var_sun, 100, 6000) returning * into x;
    -- „импортът“ замени реда X с Y (без архив, както прави apply_seed_import)
    perform set_config('app.archive_reason', 'skip', true);
    delete from public.planting_seed where planting_seed_id = x.planting_seed_id;
    perform set_config('app.archive_reason', '', true);
    insert into public.planting_seed (organization_id, planting_id, variety_id, area_da, target_rate)
    values (v_org, v_pl, v_var_sun, 100, 6500) returning * into y;
    insert into public.seed_import (organization_id, season_id, file_name, rows_in_file, rows_applied, created_by)
    values (v_org, v_season, 'ТЕСТ импорт преди миграцията', 1, 1, v_uid) returning import_id into v_imp;
    insert into public.seed_import_item (import_id, organization_id, planting_id, source_name, variety_id, target_rate, new_seed_id, new_updated_at, prev_rows)
    values (v_imp, v_org, v_pl, 'ТЕСТ-АРХ-12', v_var_sun, 6500, y.planting_seed_id, y.updated_at,
            jsonb_build_array(to_jsonb(x) - 'needs_review' - 'review_reason'));
    perform set_config('test.pl_imp', v_pl::text, true);
    perform set_config('test.imp', v_imp::text, true);
    perform set_config('test.seed_x', x.planting_seed_id::text, true);
  end;

  -- активно CNP за слънчоглед на БЗС № 0 – проверка 10
  declare v_cnp uuid; v_asg uuid;
  begin
    insert into public.cnp (organization_id, name, crop_id, season_id, farm_base_id)
    values (v_org, 'ТЕСТ CNP слънчоглед', v_sun, v_season, v_fb) returning cnp_id into v_cnp;
    insert into public.cnp_assignment (organization_id, planting_id, cnp_id)
    values (v_org, v_pls[1], v_cnp) returning assignment_id into v_asg;
    perform set_config('test.asg', v_asg::text, true);
  end;

  perform set_config('test.org', v_org::text, true);
  perform set_config('test.uid', v_uid::text, true);
  perform set_config('test.sun', v_sun::text, true);
  perform set_config('test.corn', v_corn::text, true);
  perform set_config('test.var_corn', v_var_corn::text, true);
  perform set_config('test.p1', v_p1::text, true);
  perform set_config('test.pls', v_pls::text, true);
  raise notice 'Тестови данни: 11 БЗС, всяко с 1 сорт, 2 торови реда, 5 ПРЗ реда';
end $$;

-- 0. Колони и настройки
do $$
begin
  if (select count(*) from public.fertilization_stage where keep_on_crop_change) <> 2 then
    raise exception 'keep_on_crop_change трябва да е true за точно 2 етапа (Основно, Предсеитбено)';
  end if;
  if not exists (select 1 from pg_proc where proname = 'apply_seed_import'
                  and prosrc like '%set_config(''app.archive_reason'', ''skip'', true)%') then
    raise exception 'apply_seed_import не задава app.archive_reason = skip';
  end if;
  if not exists (select 1 from pg_proc where proname = 'undo_seed_import'
                  and prosrc like '%set_config(''app.archive_reason'', ''skip'', true)%') then
    raise exception 'undo_seed_import не задава app.archive_reason = skip';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname in ('public', 'app') and exists (select 1 from unnest(p.proconfig) c where c like 'app.%')) then
    raise exception 'Има функция със SET app.* на ниво функция (не е разрешено в Supabase)';
  end if;
  raise notice 'OK 0: етапи за запазване, импортът и отмяната са без архив';
end $$;

-- =====================================================================
-- Оттук – като вписан администратор (през RLS)
-- =====================================================================
set local role authenticated;
do $$
begin
  perform set_config('request.jwt.claim.sub', current_setting('test.uid'), true);
  perform set_config('request.jwt.claims', json_build_object('sub', current_setting('test.uid'), 'role', 'authenticated')::text, true);
end $$;

-- 9. Прилепител (source = 'own') следва коктейла си
do $$
declare
  v_pl uuid := current_setting('test.pl_ck')::uuid;
  r record; n int := 0;
begin
  for r in select * from public.get_crop_change_impact(array[v_pl], current_setting('test.corn')::uuid) where module = 'ppp' loop
    n := n + 1;
    if (r.stage_code, r.item_name, r.suggested_action) not in (
        ('t1', 'ТЕСТ ХЕРБИЦИД САМО СЛЪНЧОГЛЕД', 'archive'),
        ('t1', 'ТЕСТ ПРИЛЕПИТЕЛ', 'archive'),                -- (а)
        ('t2', 'ТЕСТ ХЕРБИЦИД САМО СЛЪНЧОГЛЕД', 'archive'),
        ('t2', 'ТЕСТ ФУНГИЦИД ОБЩ', 'keep'),
        ('t2', 'ТЕСТ ПРИЛЕПИТЕЛ', 'keep'),                   -- (б)
        ('corrective', 'ТЕСТ ПРИЛЕПИТЕЛ', 'keep')) then      -- (в)
      raise exception '9: неочаквано предложение: % / % → % (%)', r.stage_code, r.item_name, r.suggested_action, r.suggestion_note;
    end if;
  end loop;
  if n <> 6 then raise exception '9: очаквани 6 реда ПРЗ, а са %', n; end if;
  raise notice 'OK 9: прилепител – (а) всички регистрови за архив ⇒ архив; (б) поне един запазен ⇒ запази; (в) сам ⇒ запази';
end $$;

-- 11. Остарял модален прозорец
do $$
declare
  v_pl uuid := current_setting('test.pl_ck')::uuid;
  v_corn uuid := current_setting('test.corn')::uuid;
  v_arch jsonb; v_keep jsonb; v_new uuid; v_gone uuid;
begin
  select coalesce(jsonb_object_agg(module, ids), '{}') into v_arch from (select module, jsonb_agg(source_id) ids
    from public.get_crop_change_impact(array[v_pl], v_corn) where suggested_action = 'archive' group by module) x;
  select coalesce(jsonb_object_agg(module, ids), '{}') into v_keep from (select module, jsonb_agg(source_id) ids
    from public.get_crop_change_impact(array[v_pl], v_corn) where suggested_action = 'keep' group by module) x;

  -- (а) ред, добавен след отварянето на прозореца
  insert into public.planting_prz (organization_id, planting_id, prz_product_id, stage, dose_per_da, dose_unit, area_da)
  select organization_id, planting_id, (select prz_product_id from public.prz_product where trade_name = 'ТЕСТ ФУНГИЦИД ОБЩ'),
         'corrective', 80, 'ml_da', 100
    from public.field_planting where planting_id = v_pl
  returning planting_prz_id into v_new;
  begin
    perform public.change_planting_crop(array[v_pl], v_corn, v_arch, v_keep, null);
    raise exception 'ОЧАКВАН_ОТКАЗ_ЛИПСВА';
  exception when others then
    if sqlerrm not like 'Не е избрано действие за всички планирани редове%ТЕСТ-АРХ-11%Отвори прозореца отново.' then
      raise exception '11а: неочаквана грешка: %', sqlerrm;
    end if;
  end;
  delete from public.planting_prz where planting_prz_id = v_new;

  -- (б) ред, изтрит след отварянето на прозореца
  select planting_prz_id into v_gone from public.planting_prz where planting_id = v_pl and stage = 'corrective';
  delete from public.planting_prz where planting_prz_id = v_gone;
  begin
    perform public.change_planting_crop(array[v_pl], v_corn, v_arch, v_keep, null);
    raise exception 'ОЧАКВАН_ОТКАЗ_ЛИПСВА';
  exception when others then
    if sqlerrm not like 'Подаден е ред, който не е от сменяните БЗС%Отвори прозореца отново.' then
      raise exception '11б: неочаквана грешка: %', sqlerrm;
    end if;
  end;

  if (select crop_id from public.field_planting where planting_id = v_pl) <> current_setting('test.sun')::uuid
     or exists (select 1 from public.crop_change_event where planting_id = v_pl)
     or exists (select 1 from public.plan_archive where planting_id = v_pl and reason = 'crop_change') then
    raise exception '11: след отказа има частична промяна';
  end if;
  raise notice 'OK 11: остарял прозорец (нов или изтрит ред) – отказ с ясно съобщение, нищо не е променено';
end $$;

-- 1. Единична смяна слънчоглед → царевица (семена + торене + ПРЗ)
do $$
declare
  v_pl uuid := (current_setting('test.pls')::uuid[])[1];
  v_corn uuid := current_setting('test.corn')::uuid;
  v_arch jsonb; v_keep jsonb; v_n int; r record;
begin
  -- 1а. предложенията
  for r in select * from public.get_crop_change_impact(array[v_pl], v_corn) loop
    if (r.module, coalesce(r.stage_code, ''), r.item_name, r.suggested_action) not in (
        ('seed', '', 'ТЕСТ хибрид слънчоглед', 'archive'),
        ('fertilizer', (select stage_id::text from public.fertilization_stage where name_bg = 'Основно'), 'ТЕСТ тор', 'keep'),
        ('fertilizer', (select stage_id::text from public.fertilization_stage where name_bg = 'Вегетационно 1'), 'ТЕСТ тор', 'archive'),
        ('ppp', 't1', 'ТЕСТ ХЕРБИЦИД САМО СЛЪНЧОГЛЕД', 'archive'),
        ('ppp', 't1', 'ТЕСТ ПРИЛЕПИТЕЛ', 'archive'),
        ('ppp', 't2', 'ТЕСТ ФУНГИЦИД ОБЩ', 'keep'),
        ('ppp', 't2', 'ТЕСТ ПРИЛЕПИТЕЛ', 'keep'),
        ('ppp', 'corrective', 'ТЕСТ ПРИЛЕПИТЕЛ', 'keep')) then
      raise exception 'Неочаквано предложение: % / % / % → % (%)', r.module, r.stage_code, r.item_name, r.suggested_action, r.suggestion_note;
    end if;
  end loop;
  if (select count(*) from public.get_crop_change_impact(array[v_pl], v_corn)) <> 8 then raise exception '1а: очаквани 8 засегнати реда'; end if;
  -- смяна към същата култура не засяга нищо (смяна само на сорт)
  if exists (select 1 from public.get_crop_change_impact(array[v_pl], current_setting('test.sun')::uuid)) then
    raise exception '1а: при същата култура не трябва да има засегнати редове';
  end if;
  raise notice 'OK 1а: 8 засегнати реда с правилните предложения; същата култура → 0';

  -- 1б. непълен избор → отказ
  begin
    perform public.change_planting_crop(array[v_pl], v_corn, '{}'::jsonb, '{}'::jsonb, null);
    raise exception 'ОЧАКВАН_ОТКАЗ_ЛИПСВА';
  exception when others then
    if sqlerrm not like 'Не е избрано действие%' then raise exception '1б: неочаквана грешка: %', sqlerrm; end if;
  end;
  -- семена за запазване → отказ
  select jsonb_build_object('seed', jsonb_agg(source_id)) into v_keep from public.get_crop_change_impact(array[v_pl], v_corn) where module = 'seed';
  begin
    perform public.change_planting_crop(array[v_pl], v_corn, '{}'::jsonb, v_keep, null);
    raise exception 'ОЧАКВАН_ОТКАЗ_ЛИПСВА';
  exception when others then
    if sqlerrm not like 'Семената не могат да се запазят%' then raise exception '1б: неочаквана грешка: %', sqlerrm; end if;
  end;
  raise notice 'OK 1б: непълен избор и запазване на семена се отказват';

  -- 1в. смяната с предложенията
  select coalesce(jsonb_object_agg(module, ids), '{}') into v_arch from (select module, jsonb_agg(source_id) ids
    from public.get_crop_change_impact(array[v_pl], v_corn) where suggested_action = 'archive' group by module) x;
  select coalesce(jsonb_object_agg(module, ids), '{}') into v_keep from (select module, jsonb_agg(source_id) ids
    from public.get_crop_change_impact(array[v_pl], v_corn) where suggested_action = 'keep' group by module) x;
  v_n := public.change_planting_crop(array[v_pl], v_corn, v_arch, v_keep, 'проба');
  if v_n <> 1 then raise exception '1в: очаквана 1 смяна, а са %', v_n; end if;
  if (select crop_id from public.field_planting where planting_id = v_pl) <> v_corn then raise exception '1в: културата не е сменена'; end if;
  if (select count(*) from public.crop_change_event where planting_id = v_pl) <> 1 then raise exception '1в: очаквано 1 събитие'; end if;
  if (select count(*) from public.plan_archive a join public.crop_change_event e using (crop_change_event_id)
       where a.planting_id = v_pl and a.reason = 'crop_change' and a.crop_at_archive = current_setting('test.sun')::uuid) <> 4 then
    raise exception '1в: очаквани 4 архивирани реда с причина crop_change, събитие и стара култура';
  end if;
  if (select count(*) from public.planting_seed where planting_id = v_pl) <> 0 then raise exception '1в: семената не са махнати'; end if;
  if (select count(*) from public.fert_plan_line where planting_id = v_pl and needs_review and review_reason = 'Сменена култура: СЛЪНЧОГЛЕД → ЦАРЕВИЦА') <> 1
  or (select count(*) from public.planting_prz where planting_id = v_pl and needs_review and review_reason = 'Сменена култура: СЛЪНЧОГЛЕД → ЦАРЕВИЦА') <> 3 then
    raise exception '1в: запазените редове не са маркирани за преглед';
  end if;
  if exists (select 1 from public.plan_archive where planting_id = v_pl and (snapshot->'labels'->>'field_name') is distinct from 'ТЕСТ-АРХ-00') then
    raise exception '1в: snapshot няма името на БЗС';
  end if;
  raise notice 'OK 1в: единична смяна – 4 в архива, 4 запазени с needs_review, 1 събитие';
end $$;

-- 2. Масова смяна на 10 БЗС
do $$
declare
  v_pls uuid[] := (current_setting('test.pls')::uuid[])[2:11];
  v_corn uuid := current_setting('test.corn')::uuid;
  v_arch jsonb; v_keep jsonb; v_n int;
begin
  if (select count(*) from public.get_crop_change_impact(v_pls, v_corn)) <> 80 then raise exception '2: очаквани 80 засегнати реда'; end if;
  select coalesce(jsonb_object_agg(module, ids), '{}') into v_arch from (select module, jsonb_agg(source_id) ids
    from public.get_crop_change_impact(v_pls, v_corn) where suggested_action = 'archive' group by module) x;
  select coalesce(jsonb_object_agg(module, ids), '{}') into v_keep from (select module, jsonb_agg(source_id) ids
    from public.get_crop_change_impact(v_pls, v_corn) where suggested_action = 'keep' group by module) x;
  -- БЗС № 0 е вече царевица – пропуска се
  v_n := public.change_planting_crop((current_setting('test.pls')::uuid[]), v_corn, v_arch, v_keep, null);
  if v_n <> 10 then raise exception '2: очаквани 10 смени, а са %', v_n; end if;
  if (select count(*) from public.plan_archive where planting_id = any(v_pls) and reason = 'crop_change') <> 40 then raise exception '2: очаквани 40 реда в архива'; end if;
  if (select count(*) from public.crop_change_event where planting_id = any(v_pls)) <> 10 then raise exception '2: очаквани 10 събития'; end if;
  if (select count(*) from public.field_planting where planting_id = any(v_pls) and crop_id = v_corn) <> 10 then raise exception '2: не всички са царевица'; end if;
  raise notice 'OK 2: масова смяна на 10 БЗС – 40 в архива, 10 събития, № 0 е пропуснато';
end $$;

-- 10. CNP се деактивира; запазените торови редове са за преглед
do $$
declare
  v_pls uuid[] := current_setting('test.pls')::uuid[];
  a record;
begin
  select * into a from public.cnp_assignment where assignment_id = current_setting('test.asg')::uuid;
  if a.is_active or a.replaced_at is null
     or a.crop_change_event_id is distinct from (select crop_change_event_id from public.crop_change_event where planting_id = v_pls[1]) then
    raise exception '10: CNP не е деактивирано правилно (is_active=%, replaced_at=%, event=%)', a.is_active, a.replaced_at, a.crop_change_event_id;
  end if;
  if (select count(*) from public.fert_plan_line where planting_id = any(v_pls)) <> 11
     or exists (select 1 from public.fert_plan_line where planting_id = any(v_pls)
                 and not (needs_review and review_reason = 'Сменена култура: СЛЪНЧОГЛЕД → ЦАРЕВИЦА')) then
    raise exception '10: запазените торови редове (11 × Основно) не са всички с needs_review';
  end if;
  raise notice 'OK 10: CNP – is_active=false, replaced_at и crop_change_event_id; 11 запазени торови реда с needs_review';
end $$;

-- 3. Ръчно изтриване → архив с manual_delete / bulk_delete; смяна на сорт → без архив
do $$
declare
  v_pls uuid[] := current_setting('test.pls')::uuid[];
  v_id uuid; v_id2 uuid; v_seed uuid;
begin
  -- директно DELETE (както от екрана през PostgREST)
  select planting_prz_id into v_id from public.planting_prz where planting_id = v_pls[2] and stage = 'corrective';
  delete from public.planting_prz where planting_prz_id = v_id;
  if not exists (select 1 from public.plan_archive where source_id = v_id and reason = 'manual_delete' and module = 'ppp') then
    raise exception '3: директното изтриване не е в архива с manual_delete';
  end if;
  -- масово премахване
  select line_id into v_id2 from public.fert_plan_line where planting_id = v_pls[3] limit 1;
  if public.delete_plan_rows('fertilizer', array[v_id2], 'bulk_delete') <> 1 then raise exception '3: delete_plan_rows не изтри реда'; end if;
  if not exists (select 1 from public.plan_archive where source_id = v_id2 and reason = 'bulk_delete' and crop_change_event_id is null) then
    raise exception '3: масовото премахване не е в архива с bulk_delete';
  end if;
  -- смяна на сорт: семената се трият без архив
  insert into public.planting_seed (organization_id, planting_id, variety_id, area_da, target_rate)
  values (current_setting('test.org')::uuid, v_pls[4], current_setting('test.var_corn')::uuid, 100, 7000) returning planting_seed_id into v_seed;
  perform public.delete_plan_rows('seed', array[v_seed], 'skip');
  if exists (select 1 from public.plan_archive where source_id = v_seed) then raise exception '3: смяната на сорт е архивирана'; end if;
  begin
    perform public.delete_plan_rows('ppp', array[v_id], 'skip');
    raise exception 'ОЧАКВАН_ОТКАЗ_ЛИПСВА';
  exception when others then
    if sqlerrm not like 'Без архив може да се трият само семена%' then raise exception '3: неочаквана грешка: %', sqlerrm; end if;
  end;
  raise notice 'OK 3: ръчно → manual_delete, масово → bulk_delete, смяна на сорт → без архив';
end $$;

-- 4. Възстановяване след връщане на старата култура; 5. отказ при грешна култура
do $$
declare
  v_pls uuid[] := current_setting('test.pls')::uuid[];
  v_sun uuid := current_setting('test.sun')::uuid;
  v_arch jsonb; v_keep jsonb; v_seed_arch uuid; v_p1_arch uuid; v_other uuid;
begin
  -- 5. БЗС № 1 е царевица – семената от слънчоглед не се възстановяват
  select archive_id into v_other from public.plan_archive where planting_id = v_pls[2] and module = 'seed';
  begin
    perform public.restore_from_archive(v_other);
    raise exception 'ОЧАКВАН_ОТКАЗ_ЛИПСВА';
  exception when others then
    if sqlerrm not like '%сега е ЦАРЕВИЦА, а редът е архивиран при СЛЪНЧОГЛЕД. Върни културата СЛЪНЧОГЛЕД%' then
      raise exception '5: неочаквана грешка: %', sqlerrm;
    end if;
  end;
  raise notice 'OK 5: възстановяване при грешна култура – отказ с ясно съобщение';

  -- 4. БЗС № 0: обратно към слънчоглед, после възстановяване
  select coalesce(jsonb_object_agg(module, ids), '{}') into v_arch from (select module, jsonb_agg(source_id) ids
    from public.get_crop_change_impact(array[v_pls[1]], v_sun) where suggested_action = 'archive' group by module) x;
  select coalesce(jsonb_object_agg(module, ids), '{}') into v_keep from (select module, jsonb_agg(source_id) ids
    from public.get_crop_change_impact(array[v_pls[1]], v_sun) where suggested_action = 'keep' group by module) x;
  perform public.change_planting_crop(array[v_pls[1]], v_sun, v_arch, v_keep, null);

  select archive_id into v_seed_arch from public.plan_archive where planting_id = v_pls[1] and module = 'seed' and reason = 'crop_change';
  perform public.restore_from_archive(v_seed_arch);
  if (select count(*) from public.planting_seed where planting_id = v_pls[1] and not needs_review) <> 1 then raise exception '4: семената не са възстановени'; end if;
  if (select restored_at is null or restored_by is null from public.plan_archive where archive_id = v_seed_arch) then raise exception '4: restored_at/by не са попълнени'; end if;

  select archive_id into v_p1_arch from public.plan_archive
   where planting_id = v_pls[1] and module = 'ppp' and item_name = 'ТЕСТ ХЕРБИЦИД САМО СЛЪНЧОГЛЕД';
  perform public.restore_from_archive(v_p1_arch);
  if not exists (select 1 from public.planting_prz where planting_id = v_pls[1] and prz_product_id = current_setting('test.p1')::uuid) then
    raise exception '4: ПРЗ не е възстановен';
  end if;

  -- повторно възстановяване → отказ
  begin
    perform public.restore_from_archive(v_seed_arch);
    raise exception 'ОЧАКВАН_ОТКАЗ_ЛИПСВА';
  exception when others then
    if sqlerrm not like 'Редът вече е възстановен%' then raise exception '4: неочаквана грешка: %', sqlerrm; end if;
  end;
  raise notice 'OK 4: след връщане на слънчогледа семената и хербицидът са възстановени; повторно – отказ';
end $$;

-- 6. Изтриване на БЗС → field_deleted; възстановяването отказва
do $$
declare
  v_pl uuid := (current_setting('test.pls')::uuid[])[6];
  v_field uuid; v_left int; v_arch uuid;
begin
  select y.field_id into v_field from public.field_planting p join public.field_crop_year y using (fcy_id) where p.planting_id = v_pl;
  select (select count(*) from public.planting_seed where planting_id = v_pl) + (select count(*) from public.fert_plan_line where planting_id = v_pl)
       + (select count(*) from public.planting_prz where planting_id = v_pl) into v_left;
  delete from public.field where field_id = v_field;
  if (select count(*) from public.plan_archive where planting_id = v_pl and reason = 'field_deleted' and field_name = 'ТЕСТ-АРХ-05') <> v_left then
    raise exception '6: очаквани % реда с field_deleted', v_left;
  end if;
  select archive_id into v_arch from public.plan_archive where planting_id = v_pl and reason = 'field_deleted' limit 1;
  begin
    perform public.restore_from_archive(v_arch);
    raise exception 'ОЧАКВАН_ОТКАЗ_ЛИПСВА';
  exception when others then
    if sqlerrm not like '%вече не съществува%' then raise exception '6: неочаквана грешка: %', sqlerrm; end if;
  end;
  raise notice 'OK 6: изтрито БЗС – % реда с field_deleted, възстановяването отказва', v_left;
end $$;

-- 12. Отмяна на импорт, записан преди миграцията (prev_rows без needs_review)
do $$
declare
  v_pl uuid := current_setting('test.pl_imp')::uuid;
  v_n int;
begin
  v_n := public.undo_seed_import(current_setting('test.imp')::uuid);
  if v_n <> 1 then raise exception '12: очакван 1 отменен ред, а са %', v_n; end if;
  if (select count(*) from public.planting_seed
       where planting_id = v_pl and planting_seed_id = current_setting('test.seed_x')::uuid
         and target_rate = 6000 and not needs_review and review_reason is null) <> 1
     or (select count(*) from public.planting_seed where planting_id = v_pl) <> 1 then
    raise exception '12: предишният ред не е върнат както беше';
  end if;
  if exists (select 1 from public.plan_archive where planting_id = v_pl) then raise exception '12: отмяната е архивирала редове'; end if;
  if (select undone_at from public.seed_import where import_id = current_setting('test.imp')::uuid) is null then
    raise exception '12: импортът не е отбелязан като отменен';
  end if;
  raise notice 'OK 12: отмяна на стар импорт – предишният ред е върнат с needs_review=false, без архив';
end $$;

-- 7. Права: архивът не се пише и трие директно
do $$
declare v_n int;
begin
  update public.plan_archive set restored_at = now();
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception '7: архивът се променя директно'; end if;
  delete from public.plan_archive;
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception '7: архивът се трие директно'; end if;
  begin
    perform public.purge_plan_archive();
    raise exception 'ОЧАКВАН_ОТКАЗ_ЛИПСВА';
  exception when insufficient_privilege then null;
  end;
  if not exists (select 1 from public.org_users() where user_id = current_setting('test.uid')::uuid and email is not null) then
    raise exception '7: org_users() не връща текущия потребител';
  end if;
  raise notice 'OK 7: plan_archive – без директен запис/триене; purge_plan_archive не е за потребители; org_users() работи';
end $$;

reset role;

-- 8. Чистене на архива: записи от минал сезон се трият, от текущия остават
do $$
declare v_prev smallint; v_cnt int; v_left int;
begin
  select season_id into v_prev from public.season
   where year_end < (select year_end from public.season where is_current) order by year_end desc limit 1;
  if v_prev is null then raise notice 'ПРОПУСНАТО 8: няма минал сезон'; return; end if;
  select count(*) into v_cnt from public.plan_archive;
  update public.plan_archive set season_id = v_prev
   where archive_id in (select archive_id from public.plan_archive where field_name = 'ТЕСТ-АРХ-09');
  perform public.purge_plan_archive();
  if exists (select 1 from public.plan_archive where season_id = v_prev) then raise exception '8: миналият сезон не е изчистен'; end if;
  select count(*) into v_left from public.plan_archive;
  if v_left = 0 or v_left >= v_cnt then raise exception '8: изчистено е грешно (% → %)', v_cnt, v_left; end if;
  if not exists (select 1 from pg_trigger where tgname = 'season_current_purge') then raise exception '8: липсва тригерът на season'; end if;
  raise notice 'OK 8: purge_plan_archive – % → % реда', v_cnt, v_left;
end $$;

-- 13. Сесийните променливи app.* не остават след RPC-тата (пулирани връзки)
-- 13а. В кода на функциите всяко set_config('app.…') е с is_local = true
do $$
declare v_bad text;
begin
  select string_agg(p.oid::regprocedure::text || ': ' || m[1], '; ') into v_bad
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace and n.nspname in ('public', 'app')
    cross join lateral regexp_matches(p.prosrc, '(set_config\(\s*''app\.[^;]*\))', 'g') m
   where m[1] !~ ',\s*true\s*\)$';
  if v_bad is not null then raise exception '13а: set_config без is_local = true: %', v_bad; end if;
  raise notice 'OK 13а: всички set_config(''app.…'') са с is_local = true';
end $$;

-- 13б. След всички RPC-та в тази транзакция променливите са празни
do $$
begin
  if coalesce(current_setting('app.archive_reason', true), '') <> ''
     or coalesce(current_setting('app.crop_change_event_id', true), '') <> '' then
    raise exception '13б: след RPC-тата остана app.archive_reason = „%“, app.crop_change_event_id = „%“',
      current_setting('app.archive_reason', true), current_setting('app.crop_change_event_id', true);
  end if;
  raise notice 'OK 13б: след RPC-тата app.archive_reason и app.crop_change_event_id са празни';
end $$;

rollback;

-- 13в. В нова транзакция на същата връзка – празни
begin;
do $$
begin
  if coalesce(current_setting('app.archive_reason', true), '') <> ''
     or coalesce(current_setting('app.crop_change_event_id', true), '') <> '' then
    raise exception '13в: в нова транзакция app.archive_reason = „%“', current_setting('app.archive_reason', true);
  end if;
  raise notice 'OK 13в: в нова транзакция app.archive_reason и app.crop_change_event_id са празни';
  raise notice 'ПРОБАТА Е УСПЕШНА';
end $$;
rollback;
