-- СУХА ПРОБА (ROLLBACK) на 20261204120000_user_access.sql
-- Пуска се от корена на проекта:
--   psql -P pager=off -v ON_ERROR_STOP=1 "$(cat supabase/.temp/pooler-url)" -f supabase/pending/20261204120000_user_access_dry.sql > /tmp/user_access_dry.txt 2>&1
\set ON_ERROR_STOP on
\pset pager off
begin;

\ir ../migrations/20261204120000_user_access.sql

\echo ''
\echo '== 1. Профили: всички потребители от auth.users имат профил'
select (select count(*) from auth.users) as "auth.users", (select count(*) from public.user_profile) as "профили",
       (select count(*) from auth.users u where not exists (select 1 from public.user_profile p where p.user_id = u.id)) as "без профил";

\echo ''
\echo '== 2. Списък за администратора (като nikolov06@gmail.com)'
select set_config('request.jwt.claim.sub', (select id::text from auth.users where email = 'nikolov06@gmail.com'), true) as _ \gset
set local role authenticated;
select email, organization_name as org, role, cardinality(farm_base_ids) as bases,
       case when organization_id is null then 'чака одобрение' else 'активен' end as status
  from public.admin_list_users();
reset role;

\echo ''
\echo '== 3. Проверки (тригер, права, защити)'
do $$
declare
  v_admin uuid := (select id from auth.users where email = 'nikolov06@gmail.com');
  v_org uuid := (select organization_id from public.organization where name = 'KristeraAgro');
  v_new uuid := gen_random_uuid();
  v_base uuid := (select farm_base_id from public.farm_base where name = 'ПРОВАДИЯ');
  v_n int;
  v_ok boolean;
begin
  -- 3.1 нов потребител → профил без права
  insert into auth.users (id, email, raw_user_meta_data) values (v_new, 'dry-run-test@example.invalid', '{"full_name":"Тест Тестов"}');
  if not exists (select 1 from public.user_profile where user_id = v_new and full_name = 'Тест Тестов') then raise exception '3.1: няма профил'; end if;
  if exists (select 1 from public.app_user_role where user_id = v_new) then raise exception '3.1: има роля'; end if;
  raise notice 'OK 3.1: нов потребител → профил, без роля';

  -- 3.2 смяна на имейла се отразява в профила
  update auth.users set email = 'dry-run-test2@example.invalid' where id = v_new;
  if (select email from public.user_profile where user_id = v_new) <> 'dry-run-test2@example.invalid' then raise exception '3.2'; end if;
  raise notice 'OK 3.2: имейлът се синхронизира';

  -- 3.3 без роля: RLS не показва данни, admin_list_users и create_organization са забранени
  perform set_config('request.jwt.claim.sub', v_new::text, true);
  set local role authenticated;
  select count(*) into v_n from public.field;            if v_n <> 0 then raise exception '3.3: field %', v_n; end if;
  select count(*) into v_n from public.v_rotation_list;  if v_n <> 0 then raise exception '3.3: v_rotation_list %', v_n; end if;
  select count(*) into v_n from public.app_user_role;    if v_n <> 0 then raise exception '3.3: app_user_role %', v_n; end if;
  select count(*) into v_n from public.user_profile;     if v_n <> 1 then raise exception '3.3: собствен профил %', v_n; end if;
  begin perform public.admin_list_users(); v_ok := false; exception when others then v_ok := true; end;
  if not v_ok then raise exception '3.3: admin_list_users позволен без роля'; end if;
  begin perform public.create_organization('Хакерска'); v_ok := false; exception when others then v_ok := true; end;
  if not v_ok then raise exception '3.3: create_organization позволен без роля'; end if;
  begin perform public.admin_set_user_access(v_new, v_org, 'admin'); v_ok := false; exception when others then v_ok := true; end;
  if not v_ok then raise exception '3.3: сам си дава роля'; end if;
  reset role;
  raise notice 'OK 3.3: без роля – 0 реда; без админски RPC; без create_organization';

  -- 3.4 администраторът дава агроном за ПРОВАДИЯ
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  perform public.admin_set_user_access(v_new, v_org, 'agronomist', array[v_base], ' Иван Тестов ');
  select count(*) into v_n from public.app_user_role where user_id = v_new and role = 'agronomist' and farm_base_id = v_base;
  if v_n <> 1 then raise exception '3.4: ред %', v_n; end if;
  if (select farm_base_ids from public.admin_list_users() where user_id = v_new) <> array[v_base] then raise exception '3.4: списък'; end if;
  reset role;
  if (select full_name from public.user_profile where user_id = v_new) <> 'Иван Тестов' then raise exception '3.4: име'; end if;
  if not exists (select 1 from public.audit_log where table_name = 'app_user_role' and new_values ->> 'user_id' = v_new::text) then raise exception '3.4: одит'; end if;
  raise notice 'OK 3.4: агроном за една база, име, одит';

  -- 3.5 агрономът вече вижда данни
  perform set_config('request.jwt.claim.sub', v_new::text, true);
  set local role authenticated;
  select count(*) into v_n from public.field; if v_n = 0 then raise exception '3.5: не вижда полета'; end if;
  reset role;
  raise notice 'OK 3.5: агрономът вижда % БЗС', v_n;

  -- 3.6 смяна на viewer маха базите; null маха достъпа
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  perform public.admin_set_user_access(v_new, v_org, 'viewer', array[v_base]);
  if (select count(*) from public.app_user_role where user_id = v_new and role = 'viewer' and farm_base_id is null) <> 1 then raise exception '3.6: viewer'; end if;
  perform public.admin_set_user_access(v_new, v_org, null);
  if exists (select 1 from public.app_user_role where user_id = v_new) then raise exception '3.6: достъпът не е махнат'; end if;
  reset role;
  raise notice 'OK 3.6: viewer без бази; null маха достъпа';

  -- 3.7 последният администратор не може да се понижи
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  begin perform public.admin_set_user_access(v_admin, v_org, 'viewer'); v_ok := false; exception when others then v_ok := true; end;
  if not v_ok then raise exception '3.7: последният админ е понижен'; end if;
  reset role;
  raise notice 'OK 3.7: последният администратор е защитен';

  -- 3.8 чужда база се отказва
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  set local role authenticated;
  begin perform public.admin_set_user_access(v_new, v_org, 'agronomist', array[gen_random_uuid()]); v_ok := false; exception when others then v_ok := true; end;
  if not v_ok then raise exception '3.8: приета непозната база'; end if;
  reset role;
  raise notice 'OK 3.8: непозната база се отказва';
end $$;

rollback;
\echo ''
\echo 'ПРОБАТА Е УСПЕШНА (ROLLBACK) – нищо не е записано.'
