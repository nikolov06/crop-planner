-- Технология на хибрида и планирана технология на БЗС (слънчоглед; по-късно и за други култури).
--
-- 1. variety.oil_type (Lin | HO) и variety.herbicide_tech (CLP | CL | SX | CONV) – свойства на сорта.
--    Редактират се само от администратор (RLS variety_update, както МХЗ и кълняемостта).
-- 2. app.guess_variety_tech – разпознаване от technology и името (същото като web/src/lib/seedtech.ts);
--    тригер при нов сорт (ако двете полета са празни) и еднократно попълване на съществуващите.
-- 3. field_planting.planned_oil_type (Lin | HO) – планирана технология на БЗС за сезона.
--    В плана на БЗС, не в planting_seed: съществува и без сорт, а импортът и смяната на сорта не я пипат.
-- 4. Импорт на сортове: по избор записва планираната технология; отмяната я връща.

-- ---------- 1. Сорт ----------
alter table public.variety
  add column oil_type       text check (oil_type in ('Lin', 'HO')),
  add column herbicide_tech text check (herbicide_tech in ('CLP', 'CL', 'SX', 'CONV'));
comment on column public.variety.oil_type is 'Тип масло на хибрида: Lin (линолов) или HO (високоолеинов). Празно – неприложимо или непопълнено.';
comment on column public.variety.herbicide_tech is 'Хербицидна технология: CLP (Clearfield Plus), CL (Clearfield), SX (Express), CONV (конвенционален). Празно – неприложимо.';

-- ---------- 2. Разпознаване ----------
-- Само за слънчоглед. Колоната technology („HO / SX“) е с предимство, липсващата част – от името:
--   масло:  HO като отделна дума или Pioneer P64 HE… → HO; иначе Lin
--   херб.:  CLP / CPL / Clearfield Plus / Pioneer LP → CLP; CL → CL;
--           SX / EXP / HTS / SU / SH / Express / Pioneer HE, LE → SX; иначе CONV
create or replace function app.guess_variety_tech(p_crop_name text, p_name text, p_technology text,
  out oil_type text, out herbicide_tech text)
language plpgsql immutable set search_path = '' as $$
declare
  w   constant text := '[^0-9A-Za-zА-Яа-яЁё]';
  t1  text := upper(btrim(split_part(coalesce(p_technology, ''), '/', 1)));
  t2  text := upper(btrim(split_part(coalesce(p_technology, ''), '/', 2)));
  pio text := upper((regexp_match(coalesce(p_name, ''), '^\s*P\s*64\s*(HE|LE|LP)', 'i'))[1]);
  n   text := coalesce(p_name, '');
begin
  if upper(btrim(coalesce(p_crop_name, ''))) <> 'СЛЪНЧОГЛЕД' then return; end if;
  oil_type := case when t1 = 'HO' then 'HO' when t1 = 'LIN' then 'Lin'
                   when n ~* ('(^|' || w || ')HO($|' || w || ')') or pio = 'HE' then 'HO'
                   else 'Lin' end;
  herbicide_tech := case
    when t2 in ('CLP', 'CL', 'SX') then t2
    when t2 like 'CONV%' or t2 like 'КОНВ%' then 'CONV'
    when n ~* ('(^|' || w || ')(CLP|CPL)($|' || w || ')') or n ~* 'clearfield\s*plus' or pio = 'LP' then 'CLP'
    when n ~* ('(^|' || w || ')CL($|' || w || ')') then 'CL'
    when n ~* ('(^|' || w || ')(SX|EXP|HTS|SU|SH)($|' || w || ')') or n ~* 'express' or pio in ('HE', 'LE') then 'SX'
    else 'CONV' end;
end $$;
comment on function app.guess_variety_tech(text, text, text) is 'Тип масло и херб. технология от technology и името на сорта (само слънчоглед). Същото като guessVarietyTech в web/src/lib/seedtech.ts.';

create or replace function app.variety_tech_default() returns trigger
language plpgsql set search_path = '' as $$
declare g record;
begin
  if new.oil_type is null and new.herbicide_tech is null then
    select * into g from app.guess_variety_tech((select c.name_bg from public.crop c where c.crop_id = new.crop_id), new.name, new.technology);
    new.oil_type := g.oil_type;
    new.herbicide_tech := g.herbicide_tech;
  end if;
  return new;
end $$;
create trigger variety_tech_default before insert on public.variety
  for each row execute function app.variety_tech_default();

-- еднократно за съществуващите сортове слънчоглед
update public.variety v
   set (oil_type, herbicide_tech) = (select g.oil_type, g.herbicide_tech from app.guess_variety_tech(c.name_bg, v.name, v.technology) g)
  from public.crop c
 where c.crop_id = v.crop_id and c.name_bg = 'СЛЪНЧОГЛЕД'
   and v.oil_type is null and v.herbicide_tech is null;

-- проверени от собственика (02.12.2026): „VO“ в името не е признак за тип масло; „Сумико“ е линолов Express
update public.variety v
   set oil_type = x.oil, herbicide_tech = x.herb
  from (values
    ('LG 50.549 EXP VO', 'Lin', 'SX'),
    ('Експерто CL VO',   'HO',  'CL'),
    ('Субелио Exp VO',   'HO',  'SX'),
    ('Субео Exp VO',     'HO',  'SX'),
    ('СУЛИАНО EXP VO',   'HO',  'SX'),
    ('Сумико',           'Lin', 'SX')
  ) as x(name, oil, herb), public.crop c
 where c.crop_id = v.crop_id and c.name_bg = 'СЛЪНЧОГЛЕД' and v.name = x.name;

-- „СУБЕЛИО“ без суфикс е дубликат на „Субелио Exp VO“ – деактивира се (не се трие: може да е назначен или в оферта)
update public.variety v
   set is_active = false
  from public.crop c
 where c.crop_id = v.crop_id and c.name_bg = 'СЛЪНЧОГЛЕД' and v.name = 'СУБЕЛИО';

-- ---------- 3. Планирана технология на БЗС ----------
alter table public.field_planting
  add column planned_oil_type text check (planned_oil_type in ('Lin', 'HO'));
comment on column public.field_planting.planned_oil_type is 'Планирана технология за БЗС в сезона: Lin или HO. Не зависи от назначения хибрид (разминаването се показва).';

-- ---------- 4. Импорт на сортове ----------
alter table public.seed_import_item
  add column planned_set           boolean not null default false,
  add column planned_oil_type      text,
  add column prev_planned_oil_type text;
comment on column public.seed_import_item.planned_set is 'Импортът е задал планирана технология за БЗС (отмяната връща prev_planned_oil_type).';

-- Същите функции като в 20261130120000_crop_change_archive; добавена е само планираната технология
-- (p_items[].planned_oil_type, по избор).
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
  v_plan    text;
  v_prevpl  text;
  v_planset boolean;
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

    -- планирана технология от файла (по избор): записва се в плана на БЗС; сортът не се пипа
    v_plan := nullif(trim(coalesce(it->>'planned_oil_type', '')), '');
    v_planset := v_plan is not null;
    if v_planset and v_plan not in ('Lin', 'HO') then
      raise exception '„%“: непозната технология „%“ (Lin или HO)', v_pl.field_name, v_plan;
    end if;
    v_prevpl := null;
    if v_planset then
      select p.planned_oil_type into v_prevpl from public.field_planting p where p.planting_id = v_pl.planting_id;
      update public.field_planting set planned_oil_type = v_plan
       where planting_id = v_pl.planting_id and planned_oil_type is distinct from v_plan;
    end if;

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

    insert into public.seed_import_item (import_id, organization_id, planting_id, source_name, variety_id, target_rate, addon, new_seed_id, new_updated_at, prev_rows,
                                         planned_set, planned_oil_type, prev_planned_oil_type)
    values (v_import, v_pl.organization_id, v_pl.planting_id, it->>'source_name', v_var.variety_id,
            (it->>'target_rate')::numeric, nullif(trim(it->>'addon'), ''), v_new, v_upd, v_prev,
            v_planset, v_plan, v_prevpl);
    v_n := v_n + 1;
  end loop;

  update public.seed_import set rows_applied = v_n where import_id = v_import;
  perform set_config('app.archive_reason', '', true);
  return v_import;
end $$;
revoke all on function public.apply_seed_import(smallint, jsonb, text, integer, boolean, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.apply_seed_import(smallint, jsonb, text, integer, boolean, jsonb, jsonb, jsonb) to authenticated;

-- Отмяната: както в 20261130120000_crop_change_archive + връщане на планираната технология.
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
    -- планираната технология се връща само ако импортът я е задал
    if it.planned_set then
      update public.field_planting set planned_oil_type = it.prev_planned_oil_type where planting_id = it.planting_id;
    end if;
    v_n := v_n + 1;
  end loop;

  update public.seed_import set undone_at = now(), undone_by = auth.uid() where import_id = p_import_id;
  perform set_config('app.archive_reason', '', true);
  return v_n;
end $$;
revoke all on function public.undo_seed_import(uuid) from public, anon;
grant execute on function public.undo_seed_import(uuid) to authenticated;
