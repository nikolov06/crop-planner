-- СУХА ПРОБА (ROLLBACK) на 20261203130000_hybrid_catalog.sql
-- Пуска се от корена на проекта:
--   psql -P pager=off -v ON_ERROR_STOP=1 "$(cat supabase/.temp/pooler-url)" -f supabase/pending/20261203130000_hybrid_catalog_dry.sql > /tmp/catalog_dry.txt 2>&1
\set ON_ERROR_STOP on
\pset pager off
begin;

create temp table _before on commit drop as
select v.variety_id, v.oil_type, v.herbicide_tech, b.name as breeder from public.variety v left join public.seed_breeder b on b.breeder_id = v.breeder_id;

\ir ../migrations/20261203130000_hybrid_catalog.sql

\echo ''
\echo '== 1. Каталог: хибриди / проверени псевдоними / без селекционер'
select (select count(*) from public.seed_hybrid_catalog) as "хибриди", (select count(*) from public.seed_hybrid_alias) as "псевдоними",
       (select count(*) from public.seed_hybrid_catalog where breeder_id is null) as "без селекционер",
       (select count(*) from public.seed_hybrid_catalog where herbicide_tech = 'AIR') as "A.I.R.";

\echo '== 2. Наш сорт → каноничен хибрид → масло → херб. → селекционер → източник (след миграцията)'
select v.name as "наш сорт", h.canonical_name as "каноничен", coalesce(v.oil_type, '') as "масло", coalesce(v.herbicide_tech, '') as "херб.",
       coalesce(b.name, '') as "селекционер",
       concat_ws('; ',
         case when x.oil_type is distinct from v.oil_type then 'масло ' || coalesce(x.oil_type, '—') || ' → ' || coalesce(v.oil_type, '—') end,
         case when x.herbicide_tech is distinct from v.herbicide_tech then 'херб. ' || coalesce(x.herbicide_tech, '—') || ' → ' || coalesce(v.herbicide_tech, '—') end,
         case when x.breeder is distinct from b.name then 'селекц. ' || coalesce(x.breeder, '—') || ' → ' || coalesce(b.name, '—') end) as "промяна",
       h.source_url as "източник"
  from public.variety v
  join public.seed_hybrid_catalog h on h.hybrid_id = v.catalog_hybrid_id
  left join public.seed_breeder b on b.breeder_id = v.breeder_id
  left join _before x on x.variety_id = v.variety_id
 order by v.name;

\echo '== 3. КОНФЛИКТИ: записаната стойност се различава от каталога (НЕ е презаписана)'
select v.name as "сорт", h.canonical_name as "каноничен",
       concat_ws('; ',
         case when v.oil_type is distinct from h.oil_type and h.oil_type is not null then 'масло: ' || coalesce(v.oil_type, '—') || ' ≠ каталог ' || h.oil_type end,
         case when v.herbicide_tech is distinct from h.herbicide_tech and h.herbicide_tech is not null then 'херб.: ' || coalesce(v.herbicide_tech, '—') || ' ≠ каталог ' || h.herbicide_tech end,
         case when v.breeder_id is distinct from h.breeder_id and h.breeder_id is not null then 'селекц.: различен' end) as "разлика"
  from public.variety v join public.seed_hybrid_catalog h on h.hybrid_id = v.catalog_hybrid_id
 where (v.oil_type is distinct from h.oil_type and h.oil_type is not null)
    or (v.herbicide_tech is distinct from h.herbicide_tech and h.herbicide_tech is not null)
    or (v.breeder_id is distinct from h.breeder_id and h.breeder_id is not null);

\echo '== 4. Сортове слънчоглед без съпоставка с каталога'
select count(*) as "без каталог" from public.variety v join public.crop c on c.crop_id = v.crop_id where c.name_bg = 'СЛЪНЧОГЛЕД' and v.catalog_hybrid_id is null;

-- 5. Тригер при нов сорт: каталог → правила → празно
do $$
declare v_sun uuid; r record;
begin
  select crop_id into v_sun from public.crop where name_bg = 'СЛЪНЧОГЛЕД';
  insert into public.variety (crop_id, name) values (v_sun, 'P 64 LE 280 + ТЕСТ') returning catalog_hybrid_id, oil_type, herbicide_tech, breeder_id into r;
  if r.catalog_hybrid_id is distinct from 'SF_P64LE280' or (r.oil_type, r.herbicide_tech) is distinct from ('Lin', 'SX')
     or (select name from public.seed_breeder where breeder_id = r.breeder_id) is distinct from 'Corteva / Pioneer' then
    raise exception '5: нов сорт от каталога – очаквано SF_P64LE280 Lin/SX Corteva, получено % %/% %', r.catalog_hybrid_id, r.oil_type, r.herbicide_tech, r.breeder_id;
  end if;
  insert into public.variety (crop_id, name) values (v_sun, 'СИ Капричио AR') returning catalog_hybrid_id, herbicide_tech into r;
  if r.herbicide_tech is distinct from 'AIR' then raise exception '5: A.I.R. от каталога – получено %', r.herbicide_tech; end if;
  insert into public.variety (crop_id, name) values (v_sun, 'ТЕСТ XYZ CLP HO') returning catalog_hybrid_id, oil_type, herbicide_tech into r;
  if r.catalog_hybrid_id is not null or (r.oil_type, r.herbicide_tech) is distinct from ('HO', 'CLP') then raise exception '5: без каталог – очаквано правилата HO/CLP'; end if;
  raise notice 'OK 5: нов сорт – каталог (вкл. „+ …“ и A.I.R.), иначе правилата';
end $$;

rollback;
\echo ''
\echo 'ПРОБАТА Е УСПЕШНА (ROLLBACK) – нищо не е записано.'
