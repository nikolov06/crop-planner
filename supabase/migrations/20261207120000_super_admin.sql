-- Super admin – глобална роля над организациите.
-- * app.super_admin – отделна таблица в схема app (извън API-то), без права за anon/authenticated:
--   задава се и се маха само със SQL (SQL Editor / psql като postgres), никога от интерфейса.
-- * Super admin: вижда и управлява всички потребители във всички организации (вкл. чакащите),
--   назначава и сваля администратори, създава организации, редактира глобалните номенклатури
--   (app.is_any_admin() вече включва super admin).
--   Данните на организациите (полета, планове…) са по ролята в app_user_role, както досега –
--   super admin може да си даде роля от Номенклатури → Потребители.
-- * Обикновен администратор не може да променя правата на super admin
--   (проверка в admin_set_user_access + тригер върху app_user_role).
-- * app_user_role се пише само през RPC (security definer): махнати са insert/update/delete
--   политиките, за да не се заобикалят проверките (последният администратор, super admin) с директен запис.
-- * Последният администратор на организация остава защитен – и за super admin.

-- ---------- Таблица ----------
create table app.super_admin (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  granted_at  timestamptz not null default now(),
  note        text
);
comment on table app.super_admin is 'Глобални super admin. Само със SQL: insert/delete като postgres. Интерфейсът и API-то нямат достъп.';
alter table app.super_admin enable row level security;  -- без политики: нищо за authenticated/anon
revoke all on table app.super_admin from public, anon, authenticated;

-- ---------- Помощни функции ----------
create or replace function app.is_super_admin(p_user uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user is not null and exists (select 1 from app.super_admin s where s.user_id = p_user)
$$;
revoke all on function app.is_super_admin(uuid) from public, anon;
grant execute on function app.is_super_admin(uuid) to authenticated;

-- За интерфейса: аз super admin ли съм?
create or replace function public.my_is_super_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_super_admin(auth.uid())
$$;
revoke all on function public.my_is_super_admin() from public, anon;
grant execute on function public.my_is_super_admin() to authenticated;

-- Глобалните номенклатури (crop, season, variety, … и глобалните app_setting) ползват is_any_admin().
create or replace function app.is_any_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_super_admin(auth.uid())
      or exists (select 1 from public.app_user_role r where r.user_id = auth.uid() and r.role = 'admin')
$$;

-- ---------- app_user_role: запис само през RPC ----------
drop policy if exists app_user_role_insert on public.app_user_role;
drop policy if exists app_user_role_update on public.app_user_role;
drop policy if exists app_user_role_delete on public.app_user_role;
revoke insert, update, delete, truncate on public.app_user_role from anon, authenticated;

-- Super admin вижда всички редове (за справка; екранът ползва admin_list_users).
drop policy if exists app_user_role_select on public.app_user_role;
create policy app_user_role_select on public.app_user_role for select to authenticated
  using (user_id = auth.uid() or app.is_admin(organization_id) or app.is_super_admin(auth.uid()));

-- Защита: правата на super admin не се пипат от потребител, който не е super admin.
-- Работи и вътре в security definer RPC; SQL без вписан потребител (auth.uid() null) не се спира.
create or replace function app.guard_super_admin_roles() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_target uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
begin
  if auth.uid() is not null
     and (app.is_super_admin(v_target) or (tg_op = 'UPDATE' and app.is_super_admin(old.user_id)))
     and not app.is_super_admin(auth.uid()) then
    raise exception 'Правата на super admin може да променя само super admin.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function app.guard_super_admin_roles() from public, anon, authenticated;

drop trigger if exists app_user_role_guard_super on public.app_user_role;
create trigger app_user_role_guard_super before insert or update or delete on public.app_user_role
  for each row execute function app.guard_super_admin_roles();

-- ---------- Организации, които мога да управлявам (с базите) ----------
create or replace function public.admin_list_orgs()
returns table (organization_id uuid, name text, bases jsonb)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Нужен е вход в системата'; end if;
  if not app.is_any_admin() then raise exception 'Само администратор може да управлява потребителите.'; end if;
  return query
  select o.organization_id, o.name,
         coalesce((select jsonb_agg(jsonb_build_object('id', f.farm_base_id, 'name', f.name) order by f.name)
                     from public.farm_base f where f.organization_id = o.organization_id and f.is_active), '[]'::jsonb)
    from public.organization o
   where app.is_super_admin(auth.uid()) or app.is_admin(o.organization_id)
   order by o.name;
end $$;
comment on function public.admin_list_orgs() is 'Номенклатури → Потребители: организациите (с активните бази), в които викащият раздава права. Super admin – всички.';
revoke all on function public.admin_list_orgs() from public, anon;
grant execute on function public.admin_list_orgs() to authenticated;

-- ---------- Списък с потребители ----------
-- Нова колона is_super_admin → различен тип на резултата → drop + create.
drop function if exists public.admin_list_users();
create function public.admin_list_users()
returns table (
  user_id uuid, email text, full_name text, created_at timestamptz, last_sign_in_at timestamptz,
  organization_id uuid, organization_name text, role text, farm_base_ids uuid[], is_super_admin boolean
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare v_super boolean := app.is_super_admin(auth.uid());
begin
  if auth.uid() is null then raise exception 'Нужен е вход в системата'; end if;
  if not app.is_any_admin() then raise exception 'Само администратор може да вижда потребителите.'; end if;

  return query
  with mine as (
    select o.organization_id from public.organization o
     where v_super or app.is_admin(o.organization_id)
  ), agg as (
    -- няколко реда за един потребител в една организация → една роля:
    -- admin > agronomist > viewer; базите са само за агроном (празно = всички бази)
    select r.user_id, r.organization_id,
           case when bool_or(r.role = 'admin') then 'admin'
                when bool_or(r.role = 'agronomist') then 'agronomist'
                else 'viewer' end as role,
           case when bool_or(r.role = 'admin') or not bool_or(r.role = 'agronomist') then '{}'::uuid[]
                when bool_or(r.role = 'agronomist' and r.farm_base_id is null) then '{}'::uuid[]
                else array_agg(distinct r.farm_base_id) filter (where r.role = 'agronomist' and r.farm_base_id is not null) end as bases
      from public.app_user_role r
     where r.organization_id in (select organization_id from mine)
     group by r.user_id, r.organization_id
  )
  select p.user_id, coalesce(u.email::text, p.email), p.full_name, coalesce(u.created_at, p.created_at), u.last_sign_in_at,
         a.organization_id, o.name, a.role, coalesce(a.bases, '{}'::uuid[]),
         exists (select 1 from app.super_admin s where s.user_id = p.user_id)
    from public.user_profile p
    left join auth.users u on u.id = p.user_id
    left join agg a on a.user_id = p.user_id
    left join public.organization o on o.organization_id = a.organization_id
   where a.user_id is not null
      -- без права (чакат одобрение) – виждат ги всички администратори, за да могат да ги одобрят
      -- super admin без роля в организация – вижда го само super admin
      or (not exists (select 1 from public.app_user_role r where r.user_id = p.user_id)
          and (v_super or not exists (select 1 from app.super_admin s where s.user_id = p.user_id)))
   order by (a.user_id is null) desc, coalesce(u.email::text, p.email), o.name;
end $$;
comment on function public.admin_list_users() is 'Номенклатури → Потребители: потребителите в организациите на администратора (super admin – всички) и тези без права (чакат одобрение).';
revoke all on function public.admin_list_users() from public, anon;
grant execute on function public.admin_list_users() to authenticated;

-- ---------- Задаване на достъп ----------
create or replace function public.admin_set_user_access(
  p_user_id uuid, p_organization_id uuid, p_role text,
  p_farm_base_ids uuid[] default null, p_full_name text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_bases uuid[] := coalesce(p_farm_base_ids, '{}');
  v_was_admin boolean;
  v_super boolean := app.is_super_admin(auth.uid());
begin
  if auth.uid() is null then raise exception 'Нужен е вход в системата'; end if;
  if p_organization_id is null or not exists (select 1 from public.organization where organization_id = p_organization_id) then
    raise exception 'Избери организация.';
  end if;
  if not (v_super or app.is_admin(p_organization_id)) then
    raise exception 'Само администратор на организацията може да променя правата.';
  end if;
  if not exists (select 1 from public.user_profile where user_id = p_user_id) then
    raise exception 'Няма такъв потребител.';
  end if;
  if p_role is not null and p_role not in ('admin', 'agronomist', 'viewer') then
    raise exception 'Непозната роля: %', p_role;
  end if;
  if app.is_super_admin(p_user_id) and not v_super then
    raise exception 'Правата на super admin може да променя само super admin.';
  end if;
  -- Обикновен администратор не пипа потребител, който вече има права само в чужда организация.
  if not v_super
     and exists (select 1 from public.app_user_role where user_id = p_user_id)
     and not exists (select 1 from public.app_user_role where user_id = p_user_id and organization_id = p_organization_id) then
    raise exception 'Потребителят има права в друга организация.';
  end if;

  if p_role is distinct from 'agronomist' then
    v_bases := '{}';
  end if;
  if exists (select 1 from unnest(v_bases) b
              where not exists (select 1 from public.farm_base f where f.farm_base_id = b and f.organization_id = p_organization_id)) then
    raise exception 'Избрана е база, която не е от тази организация.';
  end if;

  -- Последният администратор не може да бъде махнат или понижен (и от super admin).
  select exists (select 1 from public.app_user_role
                  where user_id = p_user_id and organization_id = p_organization_id and role = 'admin')
    into v_was_admin;
  if v_was_admin and p_role is distinct from 'admin'
     and not exists (select 1 from public.app_user_role
                      where organization_id = p_organization_id and role = 'admin' and user_id <> p_user_id) then
    raise exception 'Това е последният администратор на организацията – първо дай роля „Администратор“ на друг потребител.';
  end if;

  delete from public.app_user_role where user_id = p_user_id and organization_id = p_organization_id;
  if p_role is not null then
    if cardinality(v_bases) = 0 then
      insert into public.app_user_role (user_id, organization_id, role) values (p_user_id, p_organization_id, p_role);
    else
      insert into public.app_user_role (user_id, organization_id, farm_base_id, role)
      select p_user_id, p_organization_id, b, p_role from (select distinct unnest(v_bases) as b) x;
    end if;
  end if;

  update public.user_profile
     set full_name = case when p_full_name is null then full_name else nullif(btrim(p_full_name), '') end,
         access_updated_at = now(), access_updated_by = auth.uid()
   where user_id = p_user_id;
end $$;

-- ---------- create_organization: само super admin (или първата организация в празна база) ----------
create or replace function public.create_organization(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  if auth.uid() is null then
    raise exception 'Нужен е вход в системата';
  end if;
  if exists (select 1 from public.organization) and not app.is_super_admin(auth.uid()) then
    raise exception 'Само super admin може да създава организации.';
  end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null then
    raise exception 'Името на организацията е задължително.';
  end if;
  insert into public.organization (name) values (btrim(p_name)) returning organization_id into v_org;
  insert into public.app_user_role (user_id, organization_id, role) values (auth.uid(), v_org, 'admin');
  return v_org;
end $$;

-- ---------- Първоначален super admin ----------
-- Ако акаунтът още не съществува, нищо не се записва (предупреждение) – добави го по-късно със SQL:
--   insert into app.super_admin (user_id, note) select id, 'ръчно' from auth.users where lower(email) = '...';
do $$
declare v_n int;
begin
  insert into app.super_admin (user_id, note)
  select u.id, 'миграция 20261207120000' from auth.users u where lower(u.email) = 'nikolov06@agriabg.com'
  on conflict (user_id) do nothing;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise warning 'Super admin не е зададен: няма потребител nikolov06@agriabg.com в auth.users.';
  end if;
end $$;
