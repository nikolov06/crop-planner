-- СУХА ПРОБА (ROLLBACK) на migrations/20261202150000_variety_breeder.sql
-- Пуска се от корена на проекта:
--   psql -P pager=off -v ON_ERROR_STOP=1 "$(cat supabase/.temp/pooler-url)" -f supabase/pending/20261202150000_variety_breeder_dry.sql
\set ON_ERROR_STOP on
\pset pager off
begin;

-- стойностите преди миграцията (за отчета какво се променя)
create temp table _before on commit drop as select variety_id, oil_type, herbicide_tech from public.variety;

\ir ../migrations/20261202150000_variety_breeder.sql

\echo ''
\echo '== 1. СЛЪНЧОГЛЕД: сорт → тип масло → херб. технология → селекционер (след миграцията)'
select v.name as "сорт", coalesce(v.oil_type, '') as "масло", coalesce(v.herbicide_tech, '') as "херб.",
       coalesce(b.name, '') as "селекционер", coalesce(v.breeder, '') as "стар текст",
       case when (v.oil_type, v.herbicide_tech) is distinct from (x.oil_type, x.herbicide_tech)
            then 'промяна: ' || coalesce(x.oil_type, '—') || '/' || coalesce(x.herbicide_tech, '—') || ' → ' || coalesce(v.oil_type, '—') || '/' || coalesce(v.herbicide_tech, '—') else '' end as "технология",
       case when v.is_active then '' else 'неактивен' end as " "
  from public.variety v join public.crop c on c.crop_id = v.crop_id
  left join public.seed_breeder b on b.breeder_id = v.breeder_id
  left join _before x on x.variety_id = v.variety_id
 where c.name_bg = 'СЛЪНЧОГЛЕД' order by v.name;

\echo '== 2. Изчистени / променени стойности на технологията (брой сортове)'
select count(*) filter (where x.oil_type is not null and v.oil_type is null) as "масло → празно",
       count(*) filter (where x.herbicide_tech is not null and v.herbicide_tech is null) as "херб. → празно",
       count(*) filter (where x.oil_type is not null and v.oil_type is not null and x.oil_type <> v.oil_type) as "масло сменено",
       count(*) filter (where x.herbicide_tech is not null and v.herbicide_tech is not null and x.herbicide_tech <> v.herbicide_tech) as "херб. сменено"
  from public.variety v join _before x on x.variety_id = v.variety_id;

create temp table _expect (crop text, name text, breeder text, oil text, herb text) on commit drop;
insert into _expect values
  ('ПОЛИВНА ЦАРЕВИЦА', 'DKC 5810 FAO 590', 'Bayer / Dekalb', null, null),
  ('ПОЛИВНА ЦАРЕВИЦА', 'DKC 5830 FAO 580', 'Bayer / Dekalb', null, null),
  ('ПОЛИВНА ЦАРЕВИЦА', 'DKC 5911 FAO 590', 'Bayer / Dekalb', null, null),
  ('ПОЛИВНА ЦАРЕВИЦА', 'DKC 6897 FAO 700', 'Bayer / Dekalb', null, null),
  ('ПОЛИВНА ЦАРЕВИЦА', 'P 09518 FAO 600', 'Corteva / Pioneer', null, null),
  ('ПОЛИВНА ЦАРЕВИЦА', 'P 0710 FAO 560', 'Corteva / Pioneer', null, null),
  ('ПОЛИВНА ЦАРЕВИЦА', 'P 0900 FAO 580', 'Corteva / Pioneer', null, null),
  ('ПОЛИВНА ЦАРЕВИЦА', 'P 0937 FAO 580', 'Corteva / Pioneer', null, null),
  ('ПОЛИВНА ЦАРЕВИЦА', 'P 1049 FAO 600', 'Corteva / Pioneer', null, null),
  ('ПОЛИВНА ЦАРЕВИЦА', 'P1921 FAO 600', 'Corteva / Pioneer', null, null),
  ('ПОЛИВНА ЦАРЕВИЦА', 'Андромеда', 'Syngenta', null, null),
  ('ПОЛИВНА ЦАРЕВИЦА', 'Р 1069', 'Corteva / Pioneer', null, null),
  ('РАПИЦА', 'LG Амбасадор', 'Limagrain', null, null),
  ('РАПИЦА', 'LG Афродита', 'Limagrain', null, null),
  ('РАПИЦА', 'LG Армада', 'Limagrain', null, null),
  ('РАПИЦА', 'LID Инвикто', 'Lidea', null, null),
  ('РАПИЦА', 'PT 314', 'Corteva / Pioneer', null, null),
  ('РАПИЦА', 'PT 315', 'Corteva / Pioneer', null, null),
  ('РАПИЦА', 'ДК Ексбъри', 'Bayer / Dekalb', null, null),
  ('РАПИЦА', 'LID Тебо', 'Lidea', null, null),
  ('РАПИЦА', 'PT 302', 'Corteva / Pioneer', null, null),
  ('РАПИЦА', 'ДК Ексайтед', 'Bayer / Dekalb', null, null),
  ('СЛЪНЧОГЛЕД', 'LG 50.459 SH HO', 'Limagrain', 'HO', 'SX'),
  ('СЛЪНЧОГЛЕД', 'LG 50.479 SX', 'Limagrain', 'Lin', 'SX'),
  ('СЛЪНЧОГЛЕД', 'LG 50.487 CLP HO', 'Limagrain', 'HO', 'CLP'),
  ('СЛЪНЧОГЛЕД', 'LG 50.540 CLP HO', 'Limagrain', 'HO', 'CLP'),
  ('СЛЪНЧОГЛЕД', 'LG 50.550 CLP', 'Limagrain', 'Lin', 'CLP'),
  ('СЛЪНЧОГЛЕД', 'P64 LE 280', 'Corteva / Pioneer', 'Lin', 'SX'),
  ('СЛЪНЧОГЛЕД', 'P64 HE 233', 'Corteva / Pioneer', 'HO', 'SX'),
  ('СЛЪНЧОГЛЕД', 'P64 LP 430', 'Corteva / Pioneer', 'Lin', 'CLP'),
  ('СЛЪНЧОГЛЕД', 'P64 HE 244', 'Corteva / Pioneer', 'HO', 'SX'),
  ('СЛЪНЧОГЛЕД', 'P64 HE 244+АРТЕМИД', 'Corteva / Pioneer', 'HO', 'SX'),
  ('СЛЪНЧОГЛЕД', 'P64 HE 418', 'Corteva / Pioneer', 'HO', 'SX'),
  ('СЛЪНЧОГЛЕД', 'P64 LE 162+Артемид', 'Corteva / Pioneer', 'Lin', 'SX'),
  ('СЛЪНЧОГЛЕД', 'P64 LP 146', 'Corteva / Pioneer', 'Lin', 'CLP'),
  ('СЛЪНЧОГЛЕД', 'СИ ДИЕГО CLP', 'Syngenta', 'HO', 'CLP'),
  ('СЛЪНЧОГЛЕД', 'СИ Мичиган CLP', 'Syngenta', 'Lin', 'CLP'),
  ('СЛЪНЧОГЛЕД', 'Сулиано HTS', 'Syngenta', 'HO', 'SX'),
  ('СЛЪНЧОГЛЕД', 'Субео HTS', 'Syngenta', 'HO', 'SX'),
  ('СЛЪНЧОГЛЕД', 'СИ Капричио AR HO', 'Syngenta', 'HO', null),
  ('СЛЪНЧОГЛЕД', 'DELICIO CLP HO', null, 'HO', 'CLP'),
  ('СЛЪНЧОГЛЕД', 'LG 50.549 EXP VO', 'Limagrain', null, 'SX'),
  ('СЛЪНЧОГЛЕД', 'LG 50.549 SX', 'Limagrain', null, 'SX'),
  ('СЛЪНЧОГЛЕД', 'LHA62270/41 CLP', null, null, 'CLP'),
  ('СЛЪНЧОГЛЕД', 'LHE 52263/51 SX', null, null, 'SX'),
  ('СЛЪНЧОГЛЕД', 'LID 50.53', 'Lidea', null, null),
  ('СЛЪНЧОГЛЕД', 'P 64 HE 133', 'Corteva / Pioneer', null, null),
  ('СЛЪНЧОГЛЕД', 'P 64 HE 144', 'Corteva / Pioneer', null, null),
  ('СЛЪНЧОГЛЕД', 'P 64 HE 144 EXP VO', 'Corteva / Pioneer', null, 'SX'),
  ('СЛЪНЧОГЛЕД', 'P 64 LE 185', 'Corteva / Pioneer', null, null),
  ('СЛЪНЧОГЛЕД', 'P64 HE188', 'Corteva / Pioneer', null, null),
  ('СЛЪНЧОГЛЕД', 'P64 HE233 - архив', 'Corteva / Pioneer', null, null),
  ('СЛЪНЧОГЛЕД', 'P64 LE 162', 'Corteva / Pioneer', null, null),
  ('СЛЪНЧОГЛЕД', 'P64LE136', 'Corteva / Pioneer', null, null),
  ('СЛЪНЧОГЛЕД', 'P64LE168', 'Corteva / Pioneer', null, null),
  ('СЛЪНЧОГЛЕД', 'P64LP130', 'Corteva / Pioneer', null, null),
  ('СЛЪНЧОГЛЕД', 'P64LP170 Clearfield Plus', 'Corteva / Pioneer', null, 'CLP'),
  ('СЛЪНЧОГЛЕД', 'P64LP180 Clearfield Plus', 'Corteva / Pioneer', null, 'CLP'),
  ('СЛЪНЧОГЛЕД', 'P64LP464 Clearfield Plus', 'Corteva / Pioneer', null, 'CLP'),
  ('СЛЪНЧОГЛЕД', 'АКОРДИС CPL', null, null, 'CLP'),
  ('СЛЪНЧОГЛЕД', 'Експерто CL VO', null, null, 'CL'),
  ('СЛЪНЧОГЛЕД', 'ЕС БЕЛФИС CLP', 'Lidea', null, 'CLP'),
  ('СЛЪНЧОГЛЕД', 'ЕС ОАЗИС CPL', 'Lidea', null, 'CLP'),
  ('СЛЪНЧОГЛЕД', 'ЕС ЦЕЙЛОН SU', 'Lidea', null, 'SX'),
  ('СЛЪНЧОГЛЕД', 'ИН СЪН 222 CPL', null, null, 'CLP'),
  ('СЛЪНЧОГЛЕД', 'Инсън 333 CLP', null, null, 'CLP'),
  ('СЛЪНЧОГЛЕД', 'Оазис CLP', null, null, 'CLP'),
  ('СЛЪНЧОГЛЕД', 'СУБЕЛИО', null, null, null),
  ('СЛЪНЧОГЛЕД', 'Субелио Exp VO', null, null, 'SX'),
  ('СЛЪНЧОГЛЕД', 'Субео Exp VO', null, null, 'SX'),
  ('СЛЪНЧОГЛЕД', 'СУЛИАНО EXP VO', null, null, 'SX'),
  ('СЛЪНЧОГЛЕД', 'Сумико', null, null, null),
  ('СЛЪНЧОГЛЕД', 'СУМИКО HTS', null, null, 'SX'),
  ('СЛЪНЧОГЛЕД', 'СУРЕЛИ HTS', null, null, 'SX'),
  ('СЛЪНЧОГЛЕД', 'Сурест HTS', null, null, 'SX'),
  ('СЛЪНЧОГЛЕД', 'ТАЛЕНТО', null, null, null),
  ('СОРГО', 'ЕС АЛИЗЕ', 'Lidea', null, null),
  ('СОРГО', 'ЗЕЛАНДИЯ SU', 'Lidea', null, null),
  ('ЦАРЕВИЦА', 'DKC 4010 FAO 300', 'Bayer / Dekalb', null, null),
  ('ЦАРЕВИЦА', 'DKC 4109 FAO 320', 'Bayer / Dekalb', null, null),
  ('ЦАРЕВИЦА', 'DKC 4351 FAO 330', 'Bayer / Dekalb', null, null),
  ('ЦАРЕВИЦА', 'DKC 4416 FAO 330', 'Bayer / Dekalb', null, null),
  ('ЦАРЕВИЦА', 'DKC 4541 FAO 370', 'Bayer / Dekalb', null, null),
  ('ЦАРЕВИЦА', 'DKC 4709 FAO 370', 'Bayer / Dekalb', null, null),
  ('ЦАРЕВИЦА', 'DKC 4728 АЕ', 'Bayer / Dekalb', null, null),
  ('ЦАРЕВИЦА', 'DKC 4943 FAO 390', 'Bayer / Dekalb', null, null),
  ('ЦАРЕВИЦА', 'DKC 5075 FAO 450', 'Bayer / Dekalb', null, null),
  ('ЦАРЕВИЦА', 'DKC 5206 FAO 470', 'Bayer / Dekalb', null, null),
  ('ЦАРЕВИЦА', 'DKC 5092 FAO 430', 'Bayer / Dekalb', null, null),
  ('ЦАРЕВИЦА', 'DKC 4433 FAO 370', 'Bayer / Dekalb', null, null),
  ('ЦАРЕВИЦА', 'P 0937 FAO 580 ПП', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P 0710 FAO 560 ПП', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'DKC 5810 FAO 590 ПП', 'Bayer / Dekalb', null, null),
  ('ЦАРЕВИЦА', 'P 9889 FAO 450', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P0704 FAO 520', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P0900 FAO 580', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P0937 FAO 580', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P1049 FAO 600', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P8834 AQUAmax FAO 300', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P8904 AQUAmax FAO 320', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P9241 FAO 370', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P9363 FAO 340', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P9367 FAO 370', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P9415 FAO 360', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P 92440 FAO360', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P 92841 FAO370', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'P9985 FAO 425', 'Corteva / Pioneer', null, null),
  ('ЦАРЕВИЦА', 'Джемини FAO 330', 'Syngenta', null, null),
  ('ЦАРЕВИЦА', 'ЕС МИЛАДИ BOOST FAO 350', 'Syngenta', null, null),
  ('ЦАРЕВИЦА', 'МЕТОД FAO 380', 'Lidea', null, null),
  ('ЦАРЕВИЦА', 'ПАМПЛОНА', null, null, null),
  ('ЦАРЕВИЦА', 'СИ АМБАСАДОР', 'Syngenta', null, null),
  ('ЦАРЕВИЦА', 'СИ ФАБИО', 'Syngenta', null, null),
  ('ЦАРЕВИЦА', 'СИ ФАБИО FAO 440', 'Syngenta', null, null);

\echo '== 3. SQL срещу TS: селекционер (app.guess_breeder ↔ guessBreeder) и строгите правила (app.guess_variety_tech ↔ guessVarietyTech)'
select count(*) as "сравнени",
       count(*) filter (where b.name is distinct from e.breeder) as "селекционер ≠",
       count(*) filter (where (g.oil_type, g.herbicide_tech) is distinct from (e.oil, e.herb)) as "технология ≠"
  from _expect e
  join public.crop c on c.name_bg = e.crop
  join public.variety v on v.crop_id = c.crop_id and v.name = e.name
  left join public.seed_breeder b on b.breeder_id = app.guess_breeder(v.breeder, v.name)
  cross join lateral app.guess_variety_tech(c.name_bg, v.name, v.technology) g;
select e.crop as "култура", e.name as "разлика при", b.name as "SQL селекц.", e.breeder as "TS селекц.",
       g.oil_type || '/' || g.herbicide_tech as "SQL техн.", e.oil || '/' || e.herb as "TS техн."
  from _expect e
  join public.crop c on c.name_bg = e.crop
  join public.variety v on v.crop_id = c.crop_id and v.name = e.name
  left join public.seed_breeder b on b.breeder_id = app.guess_breeder(v.breeder, v.name)
  cross join lateral app.guess_variety_tech(c.name_bg, v.name, v.technology) g
 where b.name is distinct from e.breeder or (g.oil_type, g.herbicide_tech) is distinct from (e.oil, e.herb);
select count(*) as "сортове в базата извън списъка" from public.variety v
 where not exists (select 1 from _expect e join public.crop c on c.name_bg = e.crop where c.crop_id = v.crop_id and e.name = v.name);

\echo '== 4. Селекционер по култура (всички сортове)'
select c.name_bg as "култура", coalesce(b.name, '— празно') as "селекционер", count(*) as "сортове"
  from public.variety v join public.crop c on c.crop_id = v.crop_id left join public.seed_breeder b on b.breeder_id = v.breeder_id
 group by 1, 2 order by 1, 2;

\echo '== 5. „CPL“ в името (разпознава се като CLP; имената НЕ се променят)'
select v.name as "сорт", v.herbicide_tech as "херб." from public.variety v where v.name ~* '(^|[^0-9A-Za-zА-Яа-я])CPL($|[^0-9A-Za-zА-Яа-я])' order by 1;

\echo '== 6. Възможни дубликати – БЗС по сезони (нищо не се слива)'
select x.pair as "двойка", v.name as "сорт", case when v.is_active then 'да' else 'не' end as "активен",
       coalesce(s.label, '—') as "сезон", count(ps.planting_seed_id) as "БЗС"
  from (values ('Оазис', 'Оазис CLP'), ('Оазис', 'ЕС ОАЗИС CPL'), ('Ин сън / Инсън', 'ИН СЪН 222 CPL'), ('Ин сън / Инсън', 'Инсън 333 CLP'),
               ('Субелио', 'СУБЕЛИО'), ('Субелио', 'Субелио Exp VO'), ('Сумико', 'Сумико'), ('Сумико', 'СУМИКО HTS')) x(pair, name)
  join public.variety v on v.name = x.name
  left join public.planting_seed ps on ps.variety_id = v.variety_id
  left join public.field_planting p on p.planting_id = ps.planting_id
  left join public.field_crop_year y on y.fcy_id = p.fcy_id
  left join public.season s on s.season_id = y.season_id
 group by 1, 2, 3, 4 order by 1, 2, 4;

-- 7. Тригери при нов сорт
do $$
declare v_sun uuid; r record;
begin
  select crop_id into v_sun from public.crop where name_bg = 'СЛЪНЧОГЛЕД';
  insert into public.variety (crop_id, name) values (v_sun, 'LG 99.999 ТЕСТ HO') returning breeder_id, oil_type, herbicide_tech into r;
  if (select name from public.seed_breeder where breeder_id = r.breeder_id) is distinct from 'Limagrain' or r.oil_type is distinct from 'HO' or r.herbicide_tech is not null then
    raise exception 'нов сорт LG: очаквано Limagrain / HO / празно';
  end if;
  insert into public.variety (crop_id, name) values (v_sun, 'ТЕСТ без префикс') returning breeder_id, oil_type, herbicide_tech into r;
  if r.breeder_id is not null or r.oil_type is not null or r.herbicide_tech is not null then raise exception 'непознат сорт: очаквано празно'; end if;
  insert into public.variety (crop_id, name, breeder) values (v_sun, 'ХИБРИД ТЕСТ SX', 'Pioneer') returning breeder_id, herbicide_tech into r;
  if (select name from public.seed_breeder where breeder_id = r.breeder_id) is distinct from 'Corteva / Pioneer' or r.herbicide_tech is distinct from 'SX' then
    raise exception 'стар текст Pioneer: очаквано Corteva / Pioneer и SX';
  end if;
  raise notice 'OK 7: нов сорт – селекционер (текст → префикс → празно) и само ясни правила за технологията';
end $$;

rollback;
\echo ''
\echo 'ПРОБАТА Е УСПЕШНА (ROLLBACK) – нищо не е записано.'
