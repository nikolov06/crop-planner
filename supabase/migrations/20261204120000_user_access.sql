-- Потребители и достъп.
-- * public.user_profile – един ред за всеки потребител в auth.users; създава се автоматично от тригер.
--   Профилът сам по себе си не дава достъп: правата са в public.app_user_role (организация, роля, база).
--   Потребител без ред в app_user_role „чака одобрение“ – RLS не му показва данни на организацията.
-- * RPC admin_list_users / admin_set_user_access – екранът Номенклатури → Потребители.
-- * create_organization – вече само за администратор (или за първата организация в празна база);
--   досега всеки вписан можеше да си създаде организация и да стане администратор
--   (а оттам и на глобалните номенклатури през app.is_any_admin()).
-- * Одит на app_user_role.

-- ---------- Профил ----------
create table public.user_profile (
  user_id            uuid primary key references auth.users(id) on delete cascade,
  email              text,
  full_name          text,
  created_at         timestamptz not null default now(),
  access_updated_at  timestamptz,
  access_updated_by  uuid references auth.users(id) on delete set null
);
comment on table public.user_profile is 'Профил на потребител (създава се от тригер при нов auth.users). Без ред в app_user_role потребителят няма достъп – чака одобрение.';

alter table public.user_profile enable row level security;
-- Всеки вижда своя профил; администраторите виждат списъка през admin_list_users().
create policy user_profile_select on public.user_profile for select to authenticated
  using (user_id = auth.uid());
-- Запис само през тригерите и RPC (security definer).
revoke all on public.user_profile from anon;
revoke insert, update, delete, truncate on public.user_profile from authenticated;

-- ---------- Тригери върху auth.users ----------
-- Грешка тук не трябва да спира създаването на потребителя – само предупреждение.
create or replace function app.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    insert into public.user_profile (user_id, email, full_name)
    values (new.id, new.email, nullif(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''))
    on conflict (user_id) do update set email = excluded.email;
  exception when others then
    raise warning 'user_profile за % не е създаден: %', new.id, sqlerrm;
  end;
  return new;
end $$;

create or replace function app.sync_auth_user_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    update public.user_profile set email = new.email where user_id = new.id;
  exception when others then
    raise warning 'user_profile.email за % не е обновен: %', new.id, sqlerrm;
  end;
  return new;
end $$;

revoke all on function app.handle_new_auth_user() from public, anon, authenticated;
revoke all on function app.sync_auth_user_email() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.handle_new_auth_user();
drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row when (old.email is distinct from new.email) execute function app.sync_auth_user_email();

-- Профили за съществуващите потребители.
insert into public.user_profile (user_id, email, full_name, created_at)
select u.id, u.email, nullif(btrim(coalesce(u.raw_user_meta_data ->> 'full_name', '')), ''), coalesce(u.created_at, now())
  from auth.users u
on conflict (user_id) do nothing;

-- ---------- Одит на правата ----------
drop trigger if exists app_user_role_audit on public.app_user_role;
create trigger app_user_role_audit after insert or update or delete on public.app_user_role
  for each row execute function app.audit_row('role_id');

-- ---------- Списък с потребители за администратора ----------
-- Връща ред за всеки потребител × организация, в която викащият е администратор,
-- плюс потребителите без никакви права (чакат одобрение; organization_id е null).
-- Потребители само на чужди организации не се показват.
create or replace function public.admin_list_users()
returns table (
  user_id uuid, email text, full_name text, created_at timestamptz, last_sign_in_at timestamptz,
  organization_id uuid, organization_name text, role text, farm_base_ids uuid[]
)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'Нужен е вход в системата'; end if;
  if not app.is_any_admin() then raise exception 'Само администратор може да вижда потребителите.'; end if;

  return query
  with mine as (
    select distinct r.organization_id from public.app_user_role r where r.user_id = auth.uid() and r.role = 'admin'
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
         a.organization_id, o.name, a.role, coalesce(a.bases, '{}'::uuid[])
    from public.user_profile p
    left join auth.users u on u.id = p.user_id
    left join agg a on a.user_id = p.user_id
    left join public.organization o on o.organization_id = a.organization_id
   where a.user_id is not null
      or not exists (select 1 from public.app_user_role r where r.user_id = p.user_id)
   order by (a.user_id is null) desc, coalesce(u.email::text, p.email);
end $$;
comment on function public.admin_list_users() is 'Номенклатури → Потребители: потребителите в организациите на администратора и тези без права (чакат одобрение).';

-- ---------- Задаване на достъп ----------
-- p_role: 'admin' | 'agronomist' | 'viewer' | null (= без достъп в тази организация).
-- p_farm_base_ids: само за агроном – базите, в които редактира; празно/null = всички бази.
--   (Четенето е винаги за цялата организация – така е в RLS.)
-- p_full_name: null = без промяна; '' = изчисти.
create or replace function public.admin_set_user_access(
  p_user_id uuid, p_organization_id uuid, p_role text,
  p_farm_base_ids uuid[] default null, p_full_name text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_bases uuid[] := coalesce(p_farm_base_ids, '{}');
  v_was_admin boolean;
begin
  if auth.uid() is null then raise exception 'Нужен е вход в системата'; end if;
  if p_organization_id is null or not app.is_admin(p_organization_id) then
    raise exception 'Само администратор на организацията може да променя правата.';
  end if;
  if not exists (select 1 from public.user_profile where user_id = p_user_id) then
    raise exception 'Няма такъв потребител.';
  end if;
  if p_role is not null and p_role not in ('admin', 'agronomist', 'viewer') then
    raise exception 'Непозната роля: %', p_role;
  end if;
  -- Потребител, който вече има права само в чужда организация, не се пипа оттук.
  if exists (select 1 from public.app_user_role where user_id = p_user_id)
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

  -- Последният администратор не може да бъде махнат или понижен.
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
comment on function public.admin_set_user_access(uuid, uuid, text, uuid[], text) is 'Номенклатури → Потребители: организация, роля и бази (за агроном). null роля = без достъп.';

revoke all on function public.admin_list_users() from public, anon;
revoke all on function public.admin_set_user_access(uuid, uuid, text, uuid[], text) from public, anon;
grant execute on function public.admin_list_users() to authenticated;
grant execute on function public.admin_set_user_access(uuid, uuid, text, uuid[], text) to authenticated;

-- ---------- create_organization: само администратор (или първата организация) ----------
create or replace function public.create_organization(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_org uuid;
begin
  if auth.uid() is null then
    raise exception 'Нужен е вход в системата';
  end if;
  if exists (select 1 from public.organization) and not app.is_any_admin() then
    raise exception 'Само администратор може да създава организации.';
  end if;
  insert into public.organization (name) values (p_name) returning organization_id into v_org;
  insert into public.app_user_role (user_id, organization_id, role) values (auth.uid(), v_org, 'admin');
  return v_org;
end $$;
