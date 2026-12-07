-- СУХА ПРОБА (ROLLBACK) на 20261207120000_super_admin.sql
-- Пуска се от корена на проекта (паролата от .env.local като PGPASSWORD):
--   psql -P pager=off -X -v ON_ERROR_STOP=1 "$(cat supabase/.temp/pooler-url)" -f supabase/pending/20261207120000_super_admin_dry.sql
-- Super admin е nikolov06@gmail.com (от миграцията); обикновеният admin е временен тестов потребител.
\set ON_ERROR_STOP on
\pset pager off
begin;

\ir ../migrations/20261207120000_super_admin.sql

\echo ''
\echo '== 1. Super admin след миграцията'
select u.email, s.note from app.super_admin s join auth.users u on u.id = s.user_id;

\echo ''
\echo '== 3. Списък, както го вижда nikolov06@gmail.com (super admin)'
select set_config('request.jwt.claim.sub', (select id::text from auth.users where email = 'nikolov06@gmail.com'), true) as _ \gset
set local role authenticated;
select email, organization_name as org, role, is_super_admin as super,
       case when organization_id is null then 'чака одобрение' else 'активен' end as status
  from public.admin_list_users() where email not like 'dry-%';
reset role;

\echo ''
\echo '== 2. Проверки'
do $$
declare
  v_admin uuid := gen_random_uuid();   -- временен обикновен admin на KristeraAgro
  v_org   uuid := (select organization_id from public.organization where name = 'KristeraAgro');
  v_base  uuid := (select farm_base_id from public.farm_base where name = 'ПРОВАДИЯ');
  v_super uuid := (select user_id from app.super_admin s join auth.users u on u.id = s.user_id where lower(u.email) = 'nikolov06@gmail.com');
  v_u1    uuid := gen_random_uuid();   -- нов, чака одобрение
  v_u2    uuid := gen_random_uuid();   -- втори нов
  v_org2  uuid;
  v_n     int;
  v_ok    boolean;
  v_msg   text;
begin
  if v_super is null then raise exception '0: миграцията не записа nikolov06@gmail.com като super admin'; end if;
  if (select count(*) from app.super_admin) <> 1 then raise exception '0: super admin трябва да е точно един'; end if;
  raise notice 'OK 0: super admin = nikolov06@gmail.com (и единствен)';
  insert into auth.users (id, email) values (v_admin, 'dry-admin@example.invalid');
  insert into public.app_user_role (user_id, organization_id, role) values (v_admin, v_org, 'admin');  -- като postgres
  insert into auth.users (id, email) values (v_u1, 'dry-u1@example.invalid'), (v_u2, 'dry-u2@example.invalid');

  -- 2.1 таблицата не се вижда и не се пише през API ролите
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  begin perform 1 from app.super_admin; v_ok := false; exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then raise exception '2.1: authenticated чете app.super_admin'; end if;
  begin insert into app.super_admin (user_id) values (v_admin); v_ok := false; exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then raise exception '2.1: admin си дава super admin'; end if;
  reset role;
  set local role anon;
  begin perform 1 from app.super_admin; v_ok := false; exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then raise exception '2.1: anon чете app.super_admin'; end if;
  reset role;
  raise notice 'OK 2.1: app.super_admin – без достъп за authenticated/anon (само SQL)';

  -- 2.2 my_is_super_admin
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  if public.my_is_super_admin() then raise exception '2.2: admin е super'; end if;
  perform set_config('request.jwt.claim.sub', v_super::text, true);
  if not public.my_is_super_admin() then raise exception '2.2: super не е super'; end if;
  reset role;
  raise notice 'OK 2.2: my_is_super_admin – admin false, super true';

  -- 2.3 обикновен admin не създава организации; super admin създава (и става неин администратор)
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  begin perform public.create_organization('Проба admin'); v_ok := false; exception when others then v_ok := true; v_msg := sqlerrm; end;
  if not v_ok then raise exception '2.3: admin създаде организация'; end if;
  perform set_config('request.jwt.claim.sub', v_super::text, true);
  v_org2 := public.create_organization(' Проба super ');
  reset role;
  if (select name from public.organization where organization_id = v_org2) <> 'Проба super' then raise exception '2.3: име'; end if;
  raise notice 'OK 2.3: admin → „%“; super създаде „Проба super“', v_msg;

  -- 2.4 super вижда всички: чакащите, KristeraAgro и новата организация
  select count(*) into v_n from public.organization;   -- като postgres, без RLS
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_super::text, true);
  if (select count(distinct organization_id) from public.admin_list_orgs()) <> v_n then raise exception '2.4: орг. ≠ %', v_n; end if;
  if not exists (select 1 from public.admin_list_users() where user_id = v_u1 and organization_id is null) then raise exception '2.4: не вижда чакащ'; end if;
  if not exists (select 1 from public.admin_list_users() where user_id = v_admin and organization_id = v_org) then raise exception '2.4: не вижда KristeraAgro'; end if;
  if not exists (select 1 from public.admin_list_users() where user_id = v_super and organization_id = v_org2 and is_super_admin) then raise exception '2.4: бадж'; end if;
  reset role;
  raise notice 'OK 2.4: super вижда всички организации и чакащите; is_super_admin = true';

  -- 2.5 admin вижда само своята организация + чакащите; не вижда „Проба super“
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  if exists (select 1 from public.admin_list_users() where organization_id = v_org2) then raise exception '2.5: admin вижда чужда орг.'; end if;
  if exists (select 1 from public.admin_list_orgs() where organization_id = v_org2) then raise exception '2.5: admin_list_orgs'; end if;
  if not exists (select 1 from public.admin_list_users() where user_id = v_u1) then raise exception '2.5: не вижда чакащ'; end if;
  select count(*) into v_n from public.admin_list_users() where organization_id is null;
  reset role;
  raise notice 'OK 2.5: admin – само KristeraAgro + % чакащи', v_n;

  -- 2.6 super назначава администратор в KristeraAgro и го сваля
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_super::text, true);
  perform public.admin_set_user_access(v_u1, v_org, 'admin');
  if not exists (select 1 from public.app_user_role where user_id = v_u1 and organization_id = v_org and role = 'admin') then raise exception '2.6: не е admin'; end if;
  perform public.admin_set_user_access(v_u1, v_org, 'agronomist', array[v_base]);
  perform public.admin_set_user_access(v_u1, v_org, null);
  if exists (select 1 from public.app_user_role where user_id = v_u1) then raise exception '2.6: не е свален'; end if;
  reset role;
  raise notice 'OK 2.6: super назначава и сваля администратор';

  -- 2.7 последният администратор е защитен и за super
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_super::text, true);
  begin perform public.admin_set_user_access(v_super, v_org2, 'viewer'); v_ok := false; exception when others then v_ok := true; v_msg := sqlerrm; end;
  if not v_ok then raise exception '2.7: super свали последния admin'; end if;
  reset role;
  raise notice 'OK 2.7: super → „%“', v_msg;

  -- 2.8 обикновен admin не пипа super admin (нито през RPC, нито директно в таблицата)
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_super::text, true);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  begin perform public.admin_set_user_access(v_super, v_org, null); v_ok := false; exception when others then v_ok := true; v_msg := sqlerrm; end;
  if not v_ok then raise exception '2.8: admin махна super'; end if;
  begin delete from public.app_user_role where user_id = v_super; v_ok := false; exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then raise exception '2.8: директен delete'; end if;
  begin insert into public.app_user_role (user_id, organization_id, role) values (v_u2, v_org, 'admin'); v_ok := false; exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then raise exception '2.8: директен insert заобикаля RPC'; end if;
  reset role;
  if not exists (select 1 from public.app_user_role where user_id = v_super and organization_id = v_org) then raise exception '2.8: ролята на super изчезна'; end if;
  raise notice 'OK 2.8: admin → „%“; директен запис в app_user_role – отказан', v_msg;

  -- 2.9 тригерът пази super и вътре в RPC-то (admin, който е и в двете организации, не може да го свали от втората)
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  begin
    update public.app_user_role set role = 'viewer' where user_id = v_super; -- RLS/права: 0 реда или отказ
    get diagnostics v_n = row_count; v_ok := v_n = 0;
  exception when insufficient_privilege then v_ok := true; end;
  if not v_ok then raise exception '2.9: update на super'; end if;
  reset role;
  raise notice 'OK 2.9: директен update на ролята на super – отказан';

  -- 2.10 admin продължава да раздава права в своята организация (вкл. администратор)
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  perform public.admin_set_user_access(v_u2, v_org, 'admin');
  perform public.admin_set_user_access(v_u2, v_org, 'viewer');
  begin perform public.admin_set_user_access(v_u2, v_org2, 'viewer'); v_ok := false; exception when others then v_ok := true; end;
  if not v_ok then raise exception '2.10: admin дава права в чужда орг.'; end if;
  reset role;
  raise notice 'OK 2.10: admin – права само в своята организация';

  -- 2.11 super дава права в друга организация на потребител, който вече е в KristeraAgro
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_super::text, true);
  perform public.admin_set_user_access(v_u2, v_org2, 'agronomist');
  select count(distinct organization_id) into v_n from public.app_user_role where user_id = v_u2;
  if v_n <> 2 then raise exception '2.11: орг. %', v_n; end if;
  reset role;
  raise notice 'OK 2.11: super – потребител в две организации';

  -- 2.12 глобални номенклатури: super без admin роля редактира; viewer не
  delete from public.app_user_role where user_id = v_super;   -- като postgres: super без никаква роля
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_super::text, true);
  update public.crop set name_bg = name_bg where crop_id = (select crop_id from public.crop limit 1);
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception '2.12: super не редактира crop'; end if;
  perform set_config('request.jwt.claim.sub', v_u2::text, true);   -- viewer + agronomist, не admin
  update public.crop set name_bg = name_bg where crop_id = (select crop_id from public.crop limit 1);
  get diagnostics v_n = row_count;
  if v_n <> 0 then raise exception '2.12: viewer редактира crop'; end if;
  reset role;
  raise notice 'OK 2.12: глобални номенклатури – super да, неадмин не';

  -- 2.13 super без роля се вижда само от super
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  if exists (select 1 from public.admin_list_users() where user_id = v_super) then raise exception '2.13: admin вижда super без роля'; end if;
  perform set_config('request.jwt.claim.sub', v_super::text, true);
  if not exists (select 1 from public.admin_list_users() where user_id = v_super and is_super_admin) then raise exception '2.13: super не вижда себе си'; end if;
  reset role;
  raise notice 'OK 2.13: super без роля – скрит от обикновен admin';

  -- 2.14 чакащ потребител – без данни и без админски RPC
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_u1::text, true);
  select count(*) into v_n from public.field; if v_n <> 0 then raise exception '2.14: field %', v_n; end if;
  begin perform public.admin_list_users(); v_ok := false; exception when others then v_ok := true; end;
  if not v_ok then raise exception '2.14: admin_list_users'; end if;
  begin perform public.admin_list_orgs(); v_ok := false; exception when others then v_ok := true; end;
  if not v_ok then raise exception '2.14: admin_list_orgs'; end if;
  reset role;
  raise notice 'OK 2.14: чакащ – 0 полета, без админски RPC';
end $$;


rollback;
\echo ''
\echo 'ПРОБАТА Е УСПЕШНА (ROLLBACK) – нищо не е записано.'
