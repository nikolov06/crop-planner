-- Смяна на култура с управление на плановете + архив на премахнатите планирани редове.
-- Изисква 20261125130000_seed_import_update.
--
-- Модули: 'seed' = planting_seed, 'fertilizer' = fert_plan_line, 'ppp' = planting_prz.
-- Причини в архива: 'crop_change', 'manual_delete', 'bulk_delete', 'field_deleted'.
-- Сесийни променливи (само в транзакцията):
--   app.archive_reason       – причината; 'skip' = без архив (смяна на сорт, импорт и отмяна на импорт); празно = 'manual_delete'
--   app.crop_change_event_id – събитието за смяна на култура (само при 'crop_change')
-- Архивът пази само текущия сезон (season.is_current): purge_plan_archive() се вика при смяна на текущия сезон.

-- =====================================================================
-- 1. Колони
-- =====================================================================
alter table public.fertilization_stage add column keep_on_crop_change boolean not null default false;
comment on column public.fertilization_stage.keep_on_crop_change is 'true = при смяна на културата редовете от етапа се предлагат за запазване (основно и предсеитбено торене).';
update public.fertilization_stage set keep_on_crop_change = true where name_bg in ('Основно', 'Предсеитбено');

alter table public.planting_seed  add column needs_review boolean not null default false, add column review_reason text;
alter table public.fert_plan_line add column needs_review boolean not null default false, add column review_reason text;
alter table public.planting_prz   add column needs_review boolean not null default false, add column review_reason text;
comment on column public.planting_seed.needs_review  is 'true = редът е запазен при смяна на културата и чака потвърждение; причината е в review_reason.';
comment on column public.fert_plan_line.needs_review is 'true = редът е запазен при смяна на културата и чака потвърждение; причината е в review_reason.';
comment on column public.planting_prz.needs_review   is 'true = редът е запазен при смяна на културата и чака потвърждение; причината е в review_reason.';

-- =====================================================================
-- 2. Таблици
-- =====================================================================
-- planting_id и fcy_id без FK: събитието и архивът остават и след изтриване на БЗС/периода.
create table public.crop_change_event (
  crop_change_event_id uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organization(organization_id) on delete cascade,
  planting_id          uuid not null,
  fcy_id               uuid not null,
  season_id            smallint not null references public.season(season_id),
  old_crop_id          uuid not null references public.crop(crop_id),
  new_crop_id          uuid not null references public.crop(crop_id),
  changed_by           uuid default auth.uid(),
  changed_at           timestamptz not null default now(),
  note                 text,
  constraint crop_change_differs check (old_crop_id <> new_crop_id)
);
comment on table public.crop_change_event is 'Смяна на културата на период (засяване): стара → нова, кой и кога. Пише се само от change_planting_crop.';
create index crop_change_event_org_season on public.crop_change_event (organization_id, season_id);
create index crop_change_event_planting on public.crop_change_event (planting_id);

create table public.plan_archive (
  archive_id           uuid primary key default gen_random_uuid(),
  organization_id      uuid not null references public.organization(organization_id) on delete cascade,
  season_id            smallint references public.season(season_id),
  fcy_id               uuid,
  planting_id          uuid not null,
  module               text not null check (module in ('seed','fertilizer','ppp')),
  source_table         text not null check (source_table in ('planting_seed','fert_plan_line','planting_prz')),
  source_id            uuid not null,
  snapshot             jsonb not null,
  reason               text not null check (reason in ('crop_change','manual_delete','bulk_delete','field_deleted')),
  crop_change_event_id uuid references public.crop_change_event(crop_change_event_id) on delete set null,
  crop_at_archive      uuid references public.crop(crop_id),
  -- за филтрите и таблицата в екрана „Архив“ (копие от snapshot.labels)
  farm_base_id         uuid,
  field_name           text,
  isak_number          text,
  item_name            text,
  stage_label          text,
  archived_by          uuid default auth.uid(),
  archived_at          timestamptz not null default now(),
  restored_at          timestamptz,
  restored_by          uuid
);
comment on table public.plan_archive is 'Премахнати планирани редове (семена, торове, ПРЗ). snapshot = {row: целият ред, labels: имена на БЗС, култура, сорт/продукт, етап}. Пише се от тригера app.archive_plan_row.';
comment on column public.plan_archive.crop_at_archive is 'Културата на периода в момента на архивирането. Възстановяване само при същата култура.';
create index plan_archive_org_season on public.plan_archive (organization_id, season_id, archived_at desc);
create index plan_archive_planting on public.plan_archive (planting_id);
create index plan_archive_event on public.plan_archive (crop_change_event_id) where crop_change_event_id is not null;

alter table public.cnp_assignment add column crop_change_event_id uuid references public.crop_change_event(crop_change_event_id) on delete set null;
comment on column public.cnp_assignment.crop_change_event_id is 'Смяната на култура, при която CNP е деактивирано.';

-- =====================================================================
-- 3. RLS: четене по организация; запис само през тригера и функциите по-долу
-- =====================================================================
alter table public.crop_change_event enable row level security;
create policy crop_change_event_select on public.crop_change_event for select to authenticated
  using (organization_id in (select app.user_org_ids()));

alter table public.plan_archive enable row level security;
create policy plan_archive_select on public.plan_archive for select to authenticated
  using (organization_id in (select app.user_org_ids()));

-- =====================================================================
-- 4. Тригер: архив при изтриване на планов ред
-- =====================================================================
-- Наименуван zz_…, за да се изпълни след *_lock (BEFORE тригерите вървят по азбучен ред).
create or replace function app.archive_plan_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := nullif(current_setting('app.archive_reason', true), '');
  v_event  uuid := nullif(current_setting('app.crop_change_event_id', true), '')::uuid;
  v_row    jsonb := to_jsonb(old);
  v_module text;
  v_item   text;
  v_stage  text;
  v_ctx    record;
begin
  if v_reason = 'skip' then return old; end if;
  v_reason := coalesce(v_reason, 'manual_delete');
  if v_reason not in ('crop_change','manual_delete','bulk_delete','field_deleted') then
    raise exception 'Непозната причина за архивиране: %', v_reason;
  end if;
  if v_reason <> 'crop_change' then v_event := null; end if;

  select c.fcy_id, c.season_id, c.season_label, c.field_name, c.isak_number, c.crop_id, c.crop_name,
         c.farm_base_id, c.farm_base_name, c.company_name, c.planted_area_da
    into v_ctx
    from public.v_planting_context c where c.planting_id = old.planting_id;

  case tg_table_name
    when 'planting_seed' then
      v_module := 'seed';
      select v.name || coalesce(' + ' || nullif(v_row->>'addon', ''), '') into v_item
        from public.variety v where v.variety_id = (v_row->>'variety_id')::uuid;
    when 'fert_plan_line' then
      v_module := 'fertilizer';
      select p.name into v_item from public.fertilizer_product p where p.product_id = (v_row->>'product_id')::uuid;
      select s.name_bg into v_stage from public.fertilization_stage s where s.stage_id = (v_row->>'stage_id')::smallint;
    when 'planting_prz' then
      v_module := 'ppp';
      select p.trade_name into v_item from public.prz_product p where p.prz_product_id = (v_row->>'prz_product_id')::uuid;
      v_stage := case v_row->>'stage' when 't1' then 'Т1' when 't2' then 'Т2' when 'corrective' then 'Коригиращо'
                   when 'total_herbicide_pre' then 'Тотален хербицид преди поникване' else v_row->>'stage' end;
  end case;

  insert into public.plan_archive (organization_id, season_id, fcy_id, planting_id, module, source_table, source_id,
                                   snapshot, reason, crop_change_event_id, crop_at_archive,
                                   farm_base_id, field_name, isak_number, item_name, stage_label)
  values (old.organization_id,
          coalesce(v_ctx.season_id, (select s.season_id from public.season s where s.is_current)),
          v_ctx.fcy_id, old.planting_id, v_module, tg_table_name, (v_row->>tg_argv[0])::uuid,
          jsonb_build_object('row', v_row, 'labels', jsonb_build_object(
            'season', v_ctx.season_label, 'farm_base', v_ctx.farm_base_name, 'company', v_ctx.company_name,
            'field_name', v_ctx.field_name, 'isak_number', v_ctx.isak_number, 'crop', v_ctx.crop_name,
            'planted_area_da', v_ctx.planted_area_da, 'item', v_item, 'stage', v_stage)),
          v_reason, v_event, v_ctx.crop_id,
          v_ctx.farm_base_id, v_ctx.field_name, v_ctx.isak_number, v_item, v_stage);
  return old;
end $$;

create trigger zz_planting_seed_archive before delete on public.planting_seed
  for each row execute function app.archive_plan_row('planting_seed_id');
create trigger zz_fert_plan_line_archive before delete on public.fert_plan_line
  for each row execute function app.archive_plan_row('line_id');
create trigger zz_planting_prz_archive before delete on public.planting_prz
  for each row execute function app.archive_plan_row('planting_prz_id');

-- При изтриване на поле, годишна регистрация или период плановете се архивират с 'field_deleted',
-- докато родителските записи още съществуват (иначе каскадата трие редовете без имена на БЗС и култура).
create or replace function app.archive_plans_on_parent_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_ids  uuid[];
  v_prev text := current_setting('app.archive_reason', true);
begin
  -- отделни IF, не CASE: PL/pgSQL проверява целия израз, а old има само полетата на своята таблица
  if tg_table_name = 'field' then
    v_ids := array(select p.planting_id from public.field_planting p
                     join public.field_crop_year y on y.fcy_id = p.fcy_id where y.field_id = old.field_id);
  elsif tg_table_name = 'field_crop_year' then
    v_ids := array(select p.planting_id from public.field_planting p where p.fcy_id = old.fcy_id);
  elsif tg_table_name = 'field_planting' then
    v_ids := array[old.planting_id];
  end if;
  if coalesce(cardinality(v_ids), 0) > 0 then
    perform set_config('app.archive_reason', 'field_deleted', true);
    delete from public.planting_seed  where planting_id = any(v_ids);
    delete from public.fert_plan_line where planting_id = any(v_ids);
    delete from public.planting_prz   where planting_id = any(v_ids);
    perform set_config('app.archive_reason', coalesce(v_prev, ''), true);
  end if;
  return old;
end $$;

create trigger zz_field_archive_plans before delete on public.field
  for each row execute function app.archive_plans_on_parent_delete();
create trigger zz_fcy_archive_plans before delete on public.field_crop_year
  for each row execute function app.archive_plans_on_parent_delete();
create trigger zz_planting_archive_plans before delete on public.field_planting
  for each row execute function app.archive_plans_on_parent_delete();

-- =====================================================================
-- 5. Изтриване на планови редове от екраните (с причина)
-- =====================================================================
-- security invoker: изтриването минава през RLS. 'skip' е само за семена (смяна на сорта – без архив).
create or replace function public.delete_plan_rows(p_module text, p_ids uuid[], p_reason text default 'manual_delete')
returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  v_n    integer;
  v_want integer := (select count(distinct x) from unnest(p_ids) x);
begin
  if auth.uid() is null then raise exception 'Нужен е вход в системата'; end if;
  if p_reason not in ('manual_delete','bulk_delete','skip') then raise exception 'Непозната причина: %', p_reason; end if;
  if p_reason = 'skip' and p_module <> 'seed' then raise exception 'Без архив може да се трият само семена (смяна на сорт)'; end if;
  if v_want = 0 then return 0; end if;

  perform set_config('app.archive_reason', p_reason, true);
  perform set_config('app.crop_change_event_id', '', true);
  case p_module
    when 'seed'       then delete from public.planting_seed  where planting_seed_id = any(p_ids);
    when 'fertilizer' then delete from public.fert_plan_line where line_id          = any(p_ids);
    when 'ppp'        then delete from public.planting_prz   where planting_prz_id  = any(p_ids);
    else raise exception 'Непознат модул: %', p_module;
  end case;
  get diagnostics v_n = row_count;
  perform set_config('app.archive_reason', '', true);

  if v_n <> v_want then
    raise exception 'Изтрити са % от % реда – част от редовете липсват или нямаш права за тях. Нищо не е променено.', v_n, v_want;
  end if;
  return v_n;
end $$;
revoke all on function public.delete_plan_rows(text, uuid[], text) from public, anon;
grant execute on function public.delete_plan_rows(text, uuid[], text) to authenticated;

-- =====================================================================
-- 6. Импорт на сортове и отмяната му – без архив
-- =====================================================================
-- Същата функция като в 20261125130000_seed_import_update; добавен е само set_config('app.archive_reason', 'skip', true)
-- в началото и изчистването в края (ALTER FUNCTION … SET app.* не е разрешен в Supabase).
create or replace function public.apply_seed_import(
  p_season_id smallint, p_scope jsonb, p_file_name text, p_rows_in_file integer, p_overwrite boolean,
  p_items jsonb, p_aliases jsonb default '[]'::jsonb, p_rates jsonb default '[]'::jsonb
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_import  uuid;
  v_org     uuid;
  v_orgs    integer;
  it        jsonb;
  v_pl      record;
  v_var     record;
  v_prev    jsonb;
  v_keep    uuid;
  v_keepvar uuid;
  v_new     uuid;
  v_upd     timestamptz;
  v_n       integer := 0;
begin
  perform set_config('app.archive_reason', 'skip', true);  -- без архив: импортът сменя сорта, не културата
  if auth.uid() is null then raise exception 'Нужен е вход в системата'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Няма редове за запис'; end if;

  if (select count(*) from jsonb_array_elements(p_items) e) <>
     (select count(distinct e->>'planting_id') from jsonb_array_elements(p_items) e) then
    raise exception 'Едно и също БЗС се среща повече от веднъж в импорта';
  end if;

  select count(distinct p.organization_id), min(p.organization_id::text)::uuid into v_orgs, v_org
    from jsonb_array_elements(p_items) e
    join public.field_planting p on p.planting_id = (e->>'planting_id')::uuid;
  if v_orgs <> 1 then raise exception 'Импортът трябва да е в рамките на една организация'; end if;

  -- норми само за сортове, които са в самия импорт
  if exists (select 1 from jsonb_array_elements(coalesce(p_rates, '[]'::jsonb)) r
              where not exists (select 1 from jsonb_array_elements(p_items) e where e->>'variety_id' = r->>'variety_id')) then
    raise exception 'Норма за хибрид, който не е в импорта';
  end if;
  perform app.set_variety_default_rates(v_org, p_rates);

  -- псевдоними: през RLS на variety_alias (всеки с право за редакция)
  insert into public.variety_alias (crop_id, alias_normalized, alias_raw, variety_id)
  select v.crop_id, a->>'alias_normalized', a->>'alias_raw', v.variety_id
    from jsonb_array_elements(coalesce(p_aliases, '[]'::jsonb)) a
    join public.variety v on v.variety_id = (a->>'variety_id')::uuid
  on conflict (crop_id, alias_normalized)
    do update set variety_id = excluded.variety_id, alias_raw = excluded.alias_raw, created_by = auth.uid(), created_at = now();

  insert into public.seed_import (organization_id, season_id, scope, file_name, rows_in_file, overwrite)
  values (v_org, p_season_id, coalesce(p_scope, '{}'::jsonb), p_file_name, coalesce(p_rows_in_file, 0), coalesce(p_overwrite, false))
  returning import_id into v_import;

  for it in select * from jsonb_array_elements(p_items) loop
    select p.planting_id, p.organization_id, p.crop_id, p.role, p.planted_area_da, y.season_id, y.field_name
      into v_pl
      from public.field_planting p join public.field_crop_year y on y.fcy_id = p.fcy_id
     where p.planting_id = (it->>'planting_id')::uuid
     for update of p;
    if not found then raise exception 'БЗС (%) не е намерено или няма достъп', it->>'source_name'; end if;
    if v_pl.season_id <> p_season_id then raise exception '„%“ не е от избрания сезон', v_pl.field_name; end if;
    if v_pl.role <> 'main' then raise exception '„%“: импортът е само за основната култура', v_pl.field_name; end if;
    if coalesce(v_pl.planted_area_da, 0) <= 0 then raise exception '„%“ няма засята площ', v_pl.field_name; end if;

    select v.variety_id, v.crop_id, v.name into v_var from public.variety v where v.variety_id = (it->>'variety_id')::uuid;
    if not found then raise exception '„%“: сортът не е намерен', v_pl.field_name; end if;
    if v_var.crop_id <> v_pl.crop_id then raise exception '„%“: сортът „%“ е от друга култура', v_pl.field_name, v_var.name; end if;
    if coalesce((it->>'target_rate')::numeric, 0) <= 0 then raise exception '„%“: липсва норма', v_pl.field_name; end if;

    select coalesce(jsonb_agg(to_jsonb(s) order by s.created_at), '[]'::jsonb) into v_prev
      from public.planting_seed s where s.planting_id = v_pl.planting_id;
    if jsonb_array_length(v_prev) > 0 and not coalesce(p_overwrite, false) then
      raise exception '„%“ вече има назначен сорт (не е отметнато „Презапиши вече назначените“)', v_pl.field_name;
    end if;

    -- кой ред остава: със същия сорт, иначе най-старият
    v_keep := null; v_keepvar := null;
    select s.planting_seed_id, s.variety_id into v_keep, v_keepvar
      from public.planting_seed s
     where s.planting_id = v_pl.planting_id
     order by (s.variety_id = v_var.variety_id) desc, s.created_at, s.planting_seed_id
     limit 1;

    if v_keep is null then
      insert into public.planting_seed (organization_id, planting_id, variety_id, area_da, target_rate, addon)
      values (v_pl.organization_id, v_pl.planting_id, v_var.variety_id, v_pl.planted_area_da,
              (it->>'target_rate')::numeric, nullif(trim(it->>'addon'), ''))
      returning planting_seed_id, updated_at into v_new, v_upd;
    else
      -- първо останалите редове (сумата на площите не бива да надхвърля засятата)
      delete from public.planting_seed where planting_id = v_pl.planting_id and planting_seed_id <> v_keep;
      update public.planting_seed
         set variety_id  = v_var.variety_id,
             batch_id    = case when v_keepvar = v_var.variety_id then batch_id end,
             area_da     = v_pl.planted_area_da,
             target_rate = (it->>'target_rate')::numeric,
             addon       = nullif(trim(it->>'addon'), '')
       where planting_seed_id = v_keep
      returning planting_seed_id, updated_at into v_new, v_upd;
    end if;

    insert into public.seed_import_item (import_id, organization_id, planting_id, source_name, variety_id, target_rate, addon, new_seed_id, new_updated_at, prev_rows)
    values (v_import, v_pl.organization_id, v_pl.planting_id, it->>'source_name', v_var.variety_id,
            (it->>'target_rate')::numeric, nullif(trim(it->>'addon'), ''), v_new, v_upd, v_prev);
    v_n := v_n + 1;
  end loop;

  update public.seed_import set rows_applied = v_n where import_id = v_import;
  perform set_config('app.archive_reason', '', true);
  return v_import;
end $$;
revoke all on function public.apply_seed_import(smallint, jsonb, text, integer, boolean, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.apply_seed_import(smallint, jsonb, text, integer, boolean, jsonb, jsonb, jsonb) to authenticated;

-- Отмяната се пренаписва заради „skip“ и заради новата задължителна колона needs_review:
-- предишните редове (prev_rows) са записани без нея.
create or replace function public.undo_seed_import(p_import_id uuid) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  v_imp  record;
  it     record;
  v_n    integer := 0;
begin
  perform set_config('app.archive_reason', 'skip', true);  -- без архив: отмяната връща предишните сортове
  if auth.uid() is null then raise exception 'Нужен е вход в системата'; end if;
  select * into v_imp from public.seed_import where import_id = p_import_id for update;
  if not found then raise exception 'Импортът не е намерен'; end if;
  if v_imp.undone_at is not null then raise exception 'Импортът вече е отменен'; end if;
  if exists (select 1 from public.seed_import i
              where i.organization_id = v_imp.organization_id and i.season_id = v_imp.season_id
                and i.undone_at is null and i.created_at > v_imp.created_at) then
    raise exception 'Може да се отмени само последният импорт за сезона';
  end if;

  for it in select * from public.seed_import_item where import_id = p_import_id loop
    if (select count(*) from public.planting_seed s where s.planting_id = it.planting_id) <> 1
       or not exists (select 1 from public.planting_seed s
                       where s.planting_seed_id = it.new_seed_id
                         and (case when it.new_updated_at is null then s.updated_at = s.created_at
                                   else s.updated_at = it.new_updated_at end)) then
      raise exception 'Семената за „%“ са променяни след импорта – отмяната е спряна', coalesce(it.source_name, it.planting_id::text);
    end if;
    delete from public.planting_seed where planting_id = it.planting_id;
    insert into public.planting_seed
    select * from jsonb_populate_recordset(null::public.planting_seed,
      (select coalesce(jsonb_agg(jsonb_build_object('needs_review', false) || e), '[]'::jsonb)
         from jsonb_array_elements(it.prev_rows) e));
    v_n := v_n + 1;
  end loop;

  update public.seed_import set undone_at = now(), undone_by = auth.uid() where import_id = p_import_id;
  perform set_config('app.archive_reason', '', true);
  return v_n;
end $$;
revoke all on function public.undo_seed_import(uuid) from public, anon;
grant execute on function public.undo_seed_import(uuid) to authenticated;

-- =====================================================================
-- 7. Какво засяга смяната на културата (за модалния прозорец)
-- =====================================================================
-- Само периодите, при които културата реално се сменя. security invoker: вижда се само разрешеното от RLS.
-- Предложение: семена – винаги 'archive'; торове – 'keep' за етапи с keep_on_crop_change, иначе 'archive';
-- ПРЗ от регистъра – 'keep', ако има употреба за новата култура, иначе 'archive';
-- собствени ПРЗ (прилепители и др.) следват продуктите от регистъра в същото третиране (БЗС + етап):
-- поне един запазен → 'keep', всички за архив → 'archive'; сами в третирането → 'keep'.
create or replace function public.get_crop_change_impact(p_planting_ids uuid[], p_new_crop_id uuid)
returns table (
  module text, source_id uuid, planting_id uuid, fcy_id uuid,
  field_name text, isak_number text, farm_base_name text, old_crop_name text, new_crop_name text,
  item_name text, stage_code text, stage_label text, stage_order integer,
  area_da numeric, rate numeric, rate_unit text, qty numeric, qty_unit text, value_eur numeric,
  suggested_action text, suggestion_note text
)
language sql stable security invoker set search_path = '' as $$
with pl as (
  select c.*, nc.name_bg as new_crop_name
    from public.v_planting_context c
    cross join (select name_bg from public.crop where crop_id = p_new_crop_id) nc
   where c.planting_id = any(p_planting_ids) and c.crop_id <> p_new_crop_id
),
seed as (
  select 'seed'::text as module, s.planting_seed_id as source_id, pl.planting_id, pl.fcy_id,
         pl.field_name, pl.isak_number, pl.farm_base_name, pl.crop_name as old_crop_name, pl.new_crop_name,
         v.name || coalesce(' + ' || nullif(s.addon, ''), '') as item_name,
         null::text as stage_code, null::text as stage_label, 0 as stage_order,
         s.area_da, s.target_rate as rate,
         case k.rate_basis when 'seeds_da' then 'сем./дка' else 'кълн. сем./м²' end as rate_unit,
         case when k.order_unit = 'packs' then round(k.packs, 2) else round(k.need_t, 3) end as qty,
         case when k.order_unit = 'packs' then 'торби' else 't' end as qty_unit,
         round(case sp.price_unit when 'pack' then k.packs * sp.price
                                  when 't'    then k.need_t * sp.price
                                  when 'kg'   then k.need_kg * sp.price end, 2) as value_eur,
         'archive'::text as suggested_action,
         'Сортът е за ' || pl.crop_name as suggestion_note
    from public.planting_seed s
    join pl on pl.planting_id = s.planting_id
    join public.variety v on v.variety_id = s.variety_id
    left join public.v_seed_calc k on k.planting_seed_id = s.planting_seed_id
    left join public.v_seed_price_selected sp
      on sp.organization_id = s.organization_id and sp.season_id = pl.season_id and sp.variety_id = s.variety_id
),
fert as (
  select 'fertilizer'::text, l.line_id, pl.planting_id, pl.fcy_id,
         pl.field_name, pl.isak_number, pl.farm_base_name, pl.crop_name, pl.new_crop_name,
         p.name, st.stage_id::text, st.name_bg, st.sort_order::integer,
         l.treated_area_da, l.rate_per_da, case l.unit when 'l_da' then 'л/дка' else 'кг/дка' end,
         round(fc.quantity_t, 3), 't', fc.cost_eur,
         case when st.keep_on_crop_change then 'keep' else 'archive' end,
         case when st.keep_on_crop_change then 'Етап „' || st.name_bg || '“ не зависи от културата'
              else 'Етап „' || st.name_bg || '“ е за ' || pl.crop_name end
    from public.fert_plan_line l
    join pl on pl.planting_id = l.planting_id
    join public.fertilizer_product p on p.product_id = l.product_id
    join public.fertilization_stage st on st.stage_id = l.stage_id
    left join public.v_fert_cost fc on fc.line_id = l.line_id
),
ppp0 as (
  select r.*, p.trade_name, p.source,
         (p.source <> 'own' and exists (select 1 from public.prz_use u
                                         where u.prz_product_id = r.prz_product_id and u.crop_id = p_new_crop_id)) as allowed
    from public.planting_prz r
    join pl on pl.planting_id = r.planting_id
    join public.prz_product p on p.prz_product_id = r.prz_product_id
),
grp as (
  select g.planting_id, g.stage,
         count(*) filter (where g.source <> 'own') as n_reg,
         count(*) filter (where g.source <> 'own' and g.allowed) as n_reg_keep
    from ppp0 g group by g.planting_id, g.stage
),
ppp as (
  select 'ppp'::text, r.planting_prz_id, pl.planting_id, pl.fcy_id,
         pl.field_name, pl.isak_number, pl.farm_base_name, pl.crop_name, pl.new_crop_name,
         r.trade_name, r.stage,
         case r.stage when 't1' then 'Т1' when 't2' then 'Т2' when 'corrective' then 'Коригиращо'
                      when 'total_herbicide_pre' then 'Тотален хербицид преди поникване' else r.stage end,
         case r.stage when 'total_herbicide_pre' then 0 when 't1' then 1 when 't2' then 2 else 3 end,
         r.area_da, r.dose_per_da,
         case r.dose_unit when 'ml_da' then 'мл/дка' when 'g_da' then 'г/дка' when 'l_da' then 'л/дка' else 'кг/дка' end,
         pc.qty_total, case pc.qty_unit when 'l' then 'л' else 'кг' end, pc.cost_eur,
         case when r.source <> 'own' then case when r.allowed then 'keep' else 'archive' end
              when g.n_reg = 0 then 'keep'
              when g.n_reg_keep > 0 then 'keep' else 'archive' end,
         case when r.source <> 'own' then
                case when r.allowed then 'Разрешен за ' || pl.new_crop_name || ' по регистъра на БАБХ'
                     else 'Не е разрешен за ' || pl.new_crop_name || ' по регистъра на БАБХ' end
              when g.n_reg = 0 then 'Собствен продукт, сам в третирането'
              when g.n_reg_keep > 0 then 'Собствен продукт – в третирането има запазен продукт'
              else 'Собствен продукт – всички продукти в третирането са за архив' end
    from ppp0 r
    join pl on pl.planting_id = r.planting_id
    join grp g on g.planting_id = r.planting_id and g.stage = r.stage
    left join public.v_prz_cost pc on pc.planting_prz_id = r.planting_prz_id
)
select * from seed
union all select * from fert
union all select * from ppp
order by 5, 1, 13, 10;
$$;
revoke all on function public.get_crop_change_impact(uuid[], uuid) from public, anon;
grant execute on function public.get_crop_change_impact(uuid[], uuid) to authenticated;

-- =====================================================================
-- 8. Смяна на културата (всичко или нищо)
-- =====================================================================
-- p_archive_ids / p_keep_ids: {"seed": [uuid…], "fertilizer": [uuid…], "ppp": [uuid…]}.
-- Всеки планов ред на сменяните периоди трябва да е точно в единия списък. Семената не могат да се запазят
-- (сортът е от старата култура). Периоди, чиято култура вече е новата, се пропускат.
-- security definer: правата се проверяват изрично с app.can_edit за всеки период.
create or replace function public.change_planting_crop(
  p_planting_ids uuid[], p_new_crop_id uuid, p_archive_ids jsonb default '{}'::jsonb,
  p_keep_ids jsonb default '{}'::jsonb, p_note text default null
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_new_name text;
  v_pl       record;
  v_event    uuid;
  v_reason   text;
  v_n        integer := 0;
  v_bad      text;
begin
  if auth.uid() is null then raise exception 'Нужен е вход в системата'; end if;
  select name_bg into v_new_name from public.crop where crop_id = p_new_crop_id;
  if not found then raise exception 'Новата култура не е намерена'; end if;
  if coalesce(cardinality(p_planting_ids), 0) = 0 then raise exception 'Не са избрани БЗС'; end if;

  if to_regclass('pg_temp._ccp_pl') is not null then drop table _ccp_pl; end if;
  create temp table _ccp_pl on commit drop as
    select p.planting_id, p.organization_id, p.fcy_id, p.crop_id as old_crop_id, c.name_bg as old_crop_name,
           y.season_id, y.field_name, p.is_locked
      from public.field_planting p
      join public.field_crop_year y on y.fcy_id = p.fcy_id
      join public.crop c on c.crop_id = p.crop_id
     where p.planting_id = any(p_planting_ids) and p.crop_id <> p_new_crop_id;
  perform 1 from public.field_planting p join _ccp_pl t using (planting_id) for update of p;

  if (select count(*) from public.field_planting p where p.planting_id = any(p_planting_ids))
     <> (select count(distinct x) from unnest(p_planting_ids) x) then
    raise exception 'Част от БЗС не са намерени';
  end if;
  select string_agg(coalesce(field_name, planting_id::text), ', ') into v_bad
    from _ccp_pl where not app.can_edit(organization_id, app.planting_farm(planting_id));
  if v_bad is not null then raise exception 'Нямаш права да сменяш културата на: %', v_bad; end if;
  select string_agg(coalesce(field_name, planting_id::text), ', ') into v_bad from _ccp_pl where is_locked;
  if v_bad is not null then raise exception 'Периодът е заключен: %', v_bad; end if;

  -- избраните действия
  if to_regclass('pg_temp._ccp_act') is not null then drop table _ccp_act; end if;
  create temp table _ccp_act on commit drop as
    select m.key as module, x::uuid as source_id, 'archive'::text as action
      from jsonb_each(coalesce(p_archive_ids, '{}'::jsonb)) m, jsonb_array_elements_text(m.value) x
    union all
    select m.key, x::uuid, 'keep'
      from jsonb_each(coalesce(p_keep_ids, '{}'::jsonb)) m, jsonb_array_elements_text(m.value) x;
  if exists (select 1 from _ccp_act where module not in ('seed','fertilizer','ppp')) then
    raise exception 'Непознат модул в списъците (позволени: seed, fertilizer, ppp)';
  end if;
  if exists (select 1 from _ccp_act group by module, source_id having count(*) > 1) then
    raise exception 'Един и същ ред е подаден повече от веднъж (или и за архив, и за запазване)';
  end if;
  if exists (select 1 from _ccp_act where module = 'seed' and action = 'keep') then
    raise exception 'Семената не могат да се запазят при смяна на културата – сортът е за старата култура';
  end if;

  -- засегнатите редове
  if to_regclass('pg_temp._ccp_rows') is not null then drop table _ccp_rows; end if;
  create temp table _ccp_rows on commit drop as
    select 'seed'::text as module, s.planting_seed_id as source_id, s.planting_id from public.planting_seed s join _ccp_pl using (planting_id)
    union all select 'fertilizer', l.line_id, l.planting_id from public.fert_plan_line l join _ccp_pl using (planting_id)
    union all select 'ppp', r.planting_prz_id, r.planting_id from public.planting_prz r join _ccp_pl using (planting_id);

  if exists (select 1 from _ccp_act a where not exists (select 1 from _ccp_rows r where r.module = a.module and r.source_id = a.source_id)) then
    raise exception 'Подаден е ред, който не е от сменяните БЗС (или вече е изтрит). Отвори прозореца отново.';
  end if;
  select string_agg(distinct coalesce(p.field_name, p.planting_id::text), ', ') into v_bad
    from _ccp_rows r join _ccp_pl p using (planting_id)
   where not exists (select 1 from _ccp_act a where a.module = r.module and a.source_id = r.source_id);
  if v_bad is not null then
    raise exception 'Не е избрано действие за всички планирани редове (нови редове след отварянето на прозореца?): %. Отвори прозореца отново.', v_bad;
  end if;

  for v_pl in select * from _ccp_pl order by field_name loop
    insert into public.crop_change_event (organization_id, planting_id, fcy_id, season_id, old_crop_id, new_crop_id, note)
    values (v_pl.organization_id, v_pl.planting_id, v_pl.fcy_id, v_pl.season_id, v_pl.old_crop_id, p_new_crop_id, nullif(trim(p_note), ''))
    returning crop_change_event_id into v_event;

    -- 1. архив (докато културата е още старата – crop_at_archive е старата)
    perform set_config('app.archive_reason', 'crop_change', true);
    perform set_config('app.crop_change_event_id', v_event::text, true);
    delete from public.planting_seed s using _ccp_act a
     where a.module = 'seed' and a.action = 'archive' and s.planting_seed_id = a.source_id and s.planting_id = v_pl.planting_id;
    delete from public.fert_plan_line l using _ccp_act a
     where a.module = 'fertilizer' and a.action = 'archive' and l.line_id = a.source_id and l.planting_id = v_pl.planting_id;
    delete from public.planting_prz r using _ccp_act a
     where a.module = 'ppp' and a.action = 'archive' and r.planting_prz_id = a.source_id and r.planting_id = v_pl.planting_id;
    perform set_config('app.archive_reason', '', true);
    perform set_config('app.crop_change_event_id', '', true);

    -- 2. културата
    update public.field_planting set crop_id = p_new_crop_id where planting_id = v_pl.planting_id;

    -- 3. запазените – за преглед
    v_reason := 'Сменена култура: ' || v_pl.old_crop_name || ' → ' || v_new_name;
    update public.fert_plan_line l set needs_review = true, review_reason = v_reason
      from _ccp_act a where a.module = 'fertilizer' and a.action = 'keep' and l.line_id = a.source_id and l.planting_id = v_pl.planting_id;
    update public.planting_prz r set needs_review = true, review_reason = v_reason
      from _ccp_act a where a.module = 'ppp' and a.action = 'keep' and r.planting_prz_id = a.source_id and r.planting_id = v_pl.planting_id;

    -- 4. активното CNP е за старата култура
    update public.cnp_assignment set is_active = false, replaced_at = now(), crop_change_event_id = v_event
     where planting_id = v_pl.planting_id and is_active;

    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function public.change_planting_crop(uuid[], uuid, jsonb, jsonb, text) from public, anon;
grant execute on function public.change_planting_crop(uuid[], uuid, jsonb, jsonb, text) to authenticated;

-- =====================================================================
-- 9. Възстановяване от архива
-- =====================================================================
create or replace function public.restore_from_archive(p_archive_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  a        public.plan_archive%rowtype;
  v_row    jsonb;
  v_pl     record;
  v_label  text;
  v_crop_a text;
begin
  if auth.uid() is null then raise exception 'Нужен е вход в системата'; end if;
  select * into a from public.plan_archive where archive_id = p_archive_id for update;
  if not found or a.organization_id not in (select app.user_org_ids()) then raise exception 'Записът в архива не е намерен'; end if;
  if a.restored_at is not null then
    raise exception 'Редът вече е възстановен на %', to_char(a.restored_at at time zone 'Europe/Sofia', 'DD.MM.YYYY HH24:MI');
  end if;

  v_label := coalesce(a.field_name, 'БЗС');
  select p.planting_id, p.crop_id, c.name_bg as crop_name, p.organization_id
    into v_pl
    from public.field_planting p join public.crop c on c.crop_id = p.crop_id
   where p.planting_id = a.planting_id;
  if not found then raise exception 'БЗС/периодът „%“ вече не съществува – редът не може да се възстанови.', v_label; end if;
  if not app.can_edit(v_pl.organization_id, app.planting_farm(v_pl.planting_id)) then
    raise exception 'Нямаш права да променяш плана на „%“', v_label;
  end if;
  if v_pl.crop_id is distinct from a.crop_at_archive then
    select name_bg into v_crop_a from public.crop where crop_id = a.crop_at_archive;
    raise exception 'Културата на „%“ сега е %, а редът е архивиран при %. Върни културата %, за да го възстановиш.',
      v_label, v_pl.crop_name, coalesce(v_crop_a, '?'), coalesce(v_crop_a, '?');
  end if;

  v_row := (a.snapshot->'row') || jsonb_build_object('needs_review', false, 'review_reason', null);

  case a.module
    when 'seed' then
      if exists (select 1 from public.planting_seed where planting_seed_id = a.source_id
                    or (planting_id = a.planting_id and variety_id = (v_row->>'variety_id')::uuid)) then
        raise exception 'В плана на „%“ вече има сорт „%“ – редът не е възстановен.', v_label, a.item_name;
      end if;
      insert into public.planting_seed select * from jsonb_populate_record(null::public.planting_seed, v_row);
    when 'fertilizer' then
      if exists (select 1 from public.fert_plan_line where line_id = a.source_id
                    or (planting_id = a.planting_id and stage_id = (v_row->>'stage_id')::smallint
                        and product_id = (v_row->>'product_id')::uuid)) then
        raise exception 'В плана на „%“ вече има „%“ в етап „%“ – редът не е възстановен.', v_label, a.item_name, a.stage_label;
      end if;
      insert into public.fert_plan_line select * from jsonb_populate_record(null::public.fert_plan_line, v_row);
    when 'ppp' then
      if exists (select 1 from public.planting_prz where planting_prz_id = a.source_id
                    or (planting_id = a.planting_id and stage = v_row->>'stage'
                        and prz_product_id = (v_row->>'prz_product_id')::uuid)) then
        raise exception 'В плана на „%“ вече има „%“ в етап %– редът не е възстановен.', v_label, a.item_name, coalesce(a.stage_label || ' ', '');
      end if;
      insert into public.planting_prz select * from jsonb_populate_record(null::public.planting_prz, v_row);
  end case;

  update public.plan_archive set restored_at = now(), restored_by = auth.uid() where archive_id = p_archive_id;
  return a.source_id;
end $$;
revoke all on function public.restore_from_archive(uuid) from public, anon;
grant execute on function public.restore_from_archive(uuid) to authenticated;

-- =====================================================================
-- 10. Архивът пази само текущия сезон
-- =====================================================================
create or replace function public.purge_plan_archive() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_cur smallint;
  v_n   integer;
begin
  select year_end into v_cur from public.season where is_current;
  if v_cur is null then return 0; end if;
  delete from public.plan_archive a
   where a.season_id is null
      or a.season_id in (select s.season_id from public.season s where s.year_end < v_cur);
  get diagnostics v_n = row_count;
  delete from public.crop_change_event e
   where e.season_id in (select s.season_id from public.season s where s.year_end < v_cur);
  return v_n;
end $$;
revoke all on function public.purge_plan_archive() from public, anon, authenticated;

create or replace function app.season_current_purge() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.purge_plan_archive();
  return null;
end $$;
create trigger season_current_purge after insert or update of is_current on public.season
  for each row when (new.is_current) execute function app.season_current_purge();

-- =====================================================================
-- 11. Потребителите на организацията (имейл) – за колоната и филтъра „Потребител“ в „Архив“
-- =====================================================================
create or replace function public.org_users() returns table (user_id uuid, email text)
language sql stable security definer set search_path = '' as $$
  select distinct u.id, u.email::text
    from auth.users u
    join public.app_user_role r on r.user_id = u.id
   where r.organization_id in (select app.user_org_ids())
$$;
revoke all on function public.org_users() from public, anon;
grant execute on function public.org_users() to authenticated;
