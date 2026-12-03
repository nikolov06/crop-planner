-- Внос на история 2022/23–2024/25 от SQLite базата за анализи (field_history): сортове и репродукция
-- (planting_seed, source = 'agrovir', без норма). Добивите за тези сезони вече са в базата (history_file) и не се пипат.
-- Изисква: миграция 20261203140000_seed_history и временната таблица _h (import/import_seed_history_sqlite_load.sql).
-- Пуска се само от import/import_seed_history_sqlite_dry.sql (ROLLBACK) или _apply.sql (COMMIT). Повторното пускане е безопасно:
-- редовете с source = 'agrovir' за сезони 2023–2025 се трият (без архив) и се записват наново.
--
-- Решения на собственика (03.12.2026), както при 2025/26: Търговище – не; група А – потвърдено свързване; части → БЗС по площта (±5 %);
-- сортът се записва само в засаждане със същата култура (иначе – в отчета). Сортове: А – към съществуващ сорт; Б – копие (неактивно)
-- към другата царевица; В – нови неактивни; репродукция C3 се добавя; F1/F2/„5409“ → без репродукция.
-- SQLite е таблица „поле × сезон“ с едни и същи имена за трите сезона: името се свързва с поле веднъж, площта на частите е от 2024/25.

select organization_id as org from public.organization order by created_at limit 1 \gset

create or replace function pg_temp.nm(p text) returns text language sql immutable as
$$ select upper(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g')) $$;
create or replace function pg_temp.ckey(p text) returns text language sql immutable as
$$ select case when pg_temp.nm(p) like '%ЦАРЕВИЦА%' then 'ЦАРЕВИЦА' else split_part(pg_temp.nm(p), ' ', 1) end $$;

-- ---------- ръчно свързване на имена: група А (потвърдена за 2025/26) + група Д (предложение за SQLite, по площ) ----------
create temp table _map_a (raw text, target text, grp text) on commit drop;
insert into _map_a values
  ('СЪРТА', 'СЪРТА-1', 'А'), ('СЪРТА', 'СЪРТА-2', 'А'),
  ('КАЙСИЕВА ГРАДИНА 1-1 ЛЯВА', 'КАЙСИЕВА ГРАДИНА 1 ЛЯВА', 'А'), ('КАЙСИЕВА ГРАДИНА 1-2 ЛЯВА', 'КАЙСИЕВА ГРАДИНА 1 ЛЯВА', 'А'),
  ('КАЙСИЕВА ГРАДИНА 1 ДРЯНОВЕЦ', 'КАЙСИЕВА ГРАДИНА - ДРЯНОВЕЦ', 'А'),
  ('ОКЕАНА 1-1', 'ОКЕАНА', 'А'), ('ОКЕАНА 1-2', 'ОКЕАНА', 'А'),
  ('ЦАРЕВИЧЕН БЛОК', 'ЦАРЕВИЧЕН БЛОК 1', 'А'),
  ('150-ТО КРУШОВ ПЪТ 1', '150-ТО КРУШОВ ПЪТ 1-1', 'А'), ('150-ТО КРУШОВ ПЪТ 1', '150-ТО КРУШОВ ПЪТ 1-2', 'А'),
  ('ТРАПА 1 [БЕЛ]', 'ТРАПА 1', 'А'), ('ТРАПА 2 [БЕЛ]', 'ТРАПА 2', 'А'),
  ('ДОЛНА ДЕРМЕНАРДА-1', 'ДОЛНА ДЕРМЕНАРДА 1', 'А'),
  ('ГЕРЕНСКИ ПЪТ', 'ГЕРЕНСКИ ПЪТ-1', 'А'), ('ГЕРЕНСКИ ПЪТ', 'ГЕРЕНСКИ ПЪТ-2', 'А'),
  ('БУКОВЕЦ 1', 'БУКОВЕЦ', 'А'),
  ('148-МО ГОЛЯМ ГЕРЕН 1', '148-МО ГОЛЯМ ГЕРЕН', 'А'),
  ('ЧЕНГЕНЕ ДЕРЕ 1', 'ЧЕНГЕНЕ ДЕРЕ 3', 'А'),
  ('ТАШООЛУ', 'ТАШООЛУ 1', 'Д'),
  ('МОГИЛИТЕ', 'МОГИЛИТЕ 1', 'Д'),
  ('123-ТО ДЕРМЕН СЪРТ 2', '123-ТО ДЕРМЕН СЪРТ 2-1', 'Д'),
  ('ДО БЪРЗИЦА-1', 'ДО БЪРЗИЦА 1', 'Д'), ('ДО БЪРЗИЦА-2 - МЕН ГОРА', 'ДО БЪРЗИЦА 1', 'Д'),
  ('НОВИТЕ ЛОЗЯ 1-1', 'НОВИТЕ ЛОЗЯ-1', 'Д'), ('НОВИТЕ ЛОЗЯ 1-2', 'НОВИТЕ ЛОЗЯ-1', 'Д'),
  ('КАВАК КУРИЯ 1', 'КАВАК КУРИЯ 1-1', 'Д'), ('КАВАК КУРИЯ', 'КАВАК КУРИЯ 1-2', 'Д'),
  ('30-ТО ДО ЛАНДЖИТЕ', '30-ТО ДО ЛАНДЖИТЕ 1', 'Д');

-- ---------- полета в базата (имена от всички сезони, база по текущото поле) ----------
create temp table _allf on commit drop as
select distinct f.field_id, s.year_end as ye, pg_temp.nm(f.field_name) as fname, pg_temp.nm(fb.name) as base,
       btrim(regexp_replace(pg_temp.nm(f.field_name), '\s*\[[^]]*\]$', '')) as fname2
  from public.field_crop_year f join public.season s using (season_id)
  join public.field fl on fl.field_id = f.field_id
  left join public.farm_base fb on fb.farm_base_id = fl.current_farm_base_id;

-- имената от SQLite (без Търговище); площта е от 2024/25
create temp table _n on commit drop as
select pg_temp.nm(bzs) as raw, pg_temp.nm(base) as base, sum(area_dka) filter (where ye = 2025) as area25
  from _h where pg_temp.nm(base) <> 'ТЪРГОВИЩЕ' and pg_temp.nm(bzs) <> '' group by 1, 2;

-- кандидати: 1 точно име (2024/25, после всеки сезон), 2 псевдоним, 3 ръчно (А/Д), 4 без „- мен …“/„[БАЗА]“, 5 част → цяло.
-- Едно име в няколко бази (напр. ДО ЯЗОВИРА 1) – решава базата.
create temp table _cand on commit drop as
with r as (
  select raw, base, btrim(regexp_replace(regexp_replace(raw, '\s*-\s*МЕН\M.*$', ''), '\s*(\[[^]]*\]|- ОСЕ)$', '')) as s from _n
), c as (
  select r.raw, r.base, 1 as lvl, r.raw as tname from r where exists (select 1 from _allf a where r.raw in (a.fname, a.fname2))
  union all select r.raw, r.base, 2, a.fname from r join public.field_alias al on pg_temp.nm(al.alias_name) = r.raw
    join (select distinct field_id, fname from _allf where ye = 2025) a on a.field_id = al.field_id
  union all select r.raw, r.base, 3, m.target from r join _map_a m on m.raw = r.raw
  union all select r.raw, r.base, 4, r.s from r where r.s <> r.raw
  union all select r.raw, r.base, 5, t from r cross join lateral unnest(array[
      regexp_replace(r.s, '(\d+)-\d+$', '\1'), regexp_replace(r.s, '\s*-\s*\d+$', ''), regexp_replace(r.s, '\s+\d+$', '')]) as t
   where r.s ~ '\d$' and t <> r.s
), j as (
  select distinct c.raw, c.base, c.lvl, c.tname, a.field_id, a.base = c.base as same_base
    from c join (select distinct field_id, fname, fname2, base from _allf) a
      on a.fname = c.tname or (a.fname2 = c.tname and c.lvl in (1, 4) and a.base = c.base)
), k as (
  select j.*, count(*) over (partition by raw, base, lvl, tname) as n_same from j
), ok as (select * from k where n_same = 1 or same_base)
select distinct raw, base, lvl, field_id from ok where lvl = (select min(lvl) from ok o2 where o2.raw = ok.raw and o2.base = ok.base);

-- части към едно поле: точно име / псевдоним / ръчно – винаги; „- мен“ и части – ако сборът е ±5 % от площта в базата (2024/25),
-- иначе само частта с площта на БЗС (ако няма точно име); иначе – пропускат се (в отчета).
create temp table _parts on commit drop as
with p as (
  select c.raw, c.base, c.lvl, c.field_id, n.area25,
         (select count(distinct c2.field_id) from _cand c2 where c2.raw = c.raw and c2.base = c.base) as n_fields,
         (select sum(fp.planted_area_da) from public.field_crop_year f join public.season s using (season_id)
            join public.field_planting fp on fp.fcy_id = f.fcy_id and fp.role = 'main'
           where f.field_id = c.field_id and s.year_end = 2025) as db_da
    from _cand c join _n n using (raw, base)
), g as (
  select p.*, sum(coalesce(area25, 0)) over (partition by field_id) as sum_da,
         bool_or(lvl <= 3) over (partition by field_id) as has_exact
    from p
), best as (
  select distinct on (field_id) field_id, raw from g
   where lvl >= 4 and not has_exact and abs(area25 - db_da) <= 0.05 * db_da
   order by field_id, abs(area25 - db_da), (raw ~ '-1( |$)') desc, raw
)
select g.*,
       case when g.lvl >= 4 and g.n_fields > 1 then 'няколко полета – пропусната'
            when g.lvl <= 3 then 'точно / ръчно'
            when g.db_da is null or g.db_da = 0 then 'всички (няма площ в базата)'
            when abs(g.sum_da - g.db_da) <= 0.05 * g.db_da then 'всички части'
            when not g.has_exact and not exists (select 1 from g g2 where g2.field_id = g.field_id and g2.lvl >= 4
                                                    and abs(g2.area25 - g2.db_da) > 0.05 * g2.db_da) then 'всички части (еднаква площ)'
            when exists (select 1 from best b where b.field_id = g.field_id and b.raw = g.raw) then 'частта с площта на БЗС'
            else 'пропусната част' end as rule
  from g;

-- ---------- редове със сорт ----------
create temp table _hv on commit drop as
select h.rn, h.ye, h.bzs, pg_temp.nm(h.bzs) as raw, pg_temp.nm(h.base) as base, h.crop, btrim(regexp_replace(h.variety, '\s+', ' ', 'g')) as vraw,
       case when upper(btrim(h.repro)) in ('C1', 'С1') then 'C1' when upper(btrim(h.repro)) in ('C2', 'С2') then 'C2'
            when upper(btrim(h.repro)) in ('C3', 'С3') then 'C3' when upper(btrim(h.repro)) in ('Б', 'БАЗА') then 'Б' end as repro
  from _h h
 where pg_temp.nm(h.base) <> 'ТЪРГОВИЩЕ' and coalesce(btrim(h.variety), '') <> '';

-- засаждане: полето в сезона, същата култура (царевица = поливна царевица), основното при няколко
create or replace function pg_temp.pick(p_field uuid, p_ye int, p_crop text) returns uuid language sql stable as $$
  select p.planting_id from public.field_crop_year f join public.season s using (season_id)
    join public.field_planting p on p.fcy_id = f.fcy_id join public.crop c on c.crop_id = p.crop_id
   where f.field_id = p_field and s.year_end = p_ye and pg_temp.ckey(c.name_bg) = pg_temp.ckey(p_crop)
   order by (pg_temp.nm(c.name_bg) = pg_temp.nm(p_crop)) desc, (p.role = 'main') desc, p.planted_area_da desc nulls last
   limit 1
$$;

create temp table _hp on commit drop as
select hv.*, pt.field_id, pt.area25, pg_temp.pick(pt.field_id, hv.ye, hv.crop) as planting_id
  from _hv hv join _parts pt on pt.raw = hv.raw and pt.base = hv.base
 where pt.rule not in ('пропусната част', 'няколко полета – пропусната');

-- ---------- сортове: точно име (app.hybrid_key) → ръчно (А, Б, В) → псевдоним (variety_alias) → нов (само одобрените Б и В) ----------
create temp table _vmap (crop text, raw text, target text, grp text) on commit drop;
insert into _vmap values
  -- А: към съществуващ сорт
  ('СЛЪНЧОГЛЕД', 'P64HE144 (E-ВО) A-E', 'P 64 HE 144', 'А'),
  ('СЛЪНЧОГЛЕД', 'P64LE136 (E-Л) A-G', 'P64LE136', 'А'), ('СЛЪНЧОГЛЕД', 'P64LE136 EXPRESSSUN LIN', 'P64LE136', 'А'),
  ('СЛЪНЧОГЛЕД', 'P 64 LE 136 L', 'P64LE136', 'А'),
  ('СЛЪНЧОГЛЕД', 'P64LE168 EXPRESSSUN LIN', 'P64LE168', 'А'),
  ('СЛЪНЧОГЛЕД', 'P64LE185 EXPRESSSUN LIN', 'P 64 LE 185', 'А'), ('СЛЪНЧОГЛЕД', 'P 64 LE 185 L', 'P 64 LE 185', 'А'),
  ('СЛЪНЧОГЛЕД', 'P 64 LP 130 CLP L', 'P64LP130', 'А'), ('СЛЪНЧОГЛЕД', 'P64LP130 CLP LIN', 'P64LP130', 'А'),
  ('СЛЪНЧОГЛЕД', 'P64LP170 CLEARFIELD PLUS LIN', 'P64LP170 Clearfield Plus', 'А'),
  ('СЛЪНЧОГЛЕД', 'P64LP180 (CLP-Л) A-G', 'P64LP180 Clearfield Plus', 'А'),
  ('СЛЪНЧОГЛЕД', 'P64LP180 CLEARFIELD PLUS LIN', 'P64LP180 Clearfield Plus', 'А'),
  ('СЛЪНЧОГЛЕД', 'LG 50.459 SX HO', 'LG 50.459 SH HO', 'А'),
  ('СЛЪНЧОГЛЕД', 'LG 50.549 SX (E-Л) A-G', 'LG 50.549 SX', 'А'),
  ('СЛЪНЧОГЛЕД', 'LID 50.53 SU L', 'LID 50.53', 'А'),
  ('СЛЪНЧОГЛЕД', 'LHA62270/41 CLP VO', 'LHA62270/41 CLP', 'А'),
  ('СЛЪНЧОГЛЕД', 'АКОРДИС CLP LIN', 'АКОРДИС CPL', 'А'),
  ('СЛЪНЧОГЛЕД', 'EС ЦЕЙЛОН SU L', 'ЕС ЦЕЙЛОН SU', 'А'), ('СЛЪНЧОГЛЕД', 'ЕС ЦЕЙЛОН SU EXP LIN', 'ЕС ЦЕЙЛОН SU', 'А'),
  ('СЛЪНЧОГЛЕД', 'ЕКСПЕРТО (CL-ВО) A-E', 'Експерто CL VO', 'А'),
  ('СЛЪНЧОГЛЕД', 'ИН СЪН 222 CPL LIN', 'ИН СЪН 222 CPL', 'А'),
  ('СЛЪНЧОГЛЕД', 'ИНСЪН 333 CLP L', 'Инсън 333 CLP', 'А'),
  ('СЛЪНЧОГЛЕД', 'СУБЕЛИО (E-Л) A-E', 'СУБЕЛИО', 'А'),
  ('СЛЪНЧОГЛЕД', 'СУМИКО HTS EXP LIN', 'СУМИКО HTS', 'А'),
  ('СЛЪНЧОГЛЕД', 'LG 50.540 CLP', 'LG 50.540 CLP HO', 'А'),
  ('СЛЪНЧОГЛЕД', 'СУРЕЛИ HTS (E-Л) A-F', 'СУРЕЛИ HTS', 'А'), ('СЛЪНЧОГЛЕД', 'СУРЕЛИ HTS EXPRES TOLERANS LIN', 'СУРЕЛИ HTS', 'А'),
  ('СЛЪНЧОГЛЕД', 'СУРЕЛИ HTS L', 'СУРЕЛИ HTS', 'А'),
  ('СЛЪНЧОГЛЕД', 'СУРЕСТ HTS L', 'Сурест HTS', 'А'),
  ('СЛЪНЧОГЛЕД', 'ТАЛЕНТО (CL-ВО) A-E', 'ТАЛЕНТО', 'А'), ('СЛЪНЧОГЛЕД', 'ТАЛЕНТО CL VO', 'ТАЛЕНТО', 'А'),
  ('ПОЛИВНА ЦАРЕВИЦА', 'P 0710 AQUAMAX FAO 560', 'P 0710 FAO 560', 'А'),
  ('ЦАРЕВИЦА', 'DKC 4351 AE INS FAO 330', 'DKC 4351 FAO 330', 'А'),
  ('ЦАРЕВИЦА', 'DKC 4416 AE INS FAO 330', 'DKC 4416 FAO 330', 'А'),
  ('ЦАРЕВИЦА', 'DKC 4541 AE INS FAO 370', 'DKC 4541 FAO 370', 'А'),
  ('ЦАРЕВИЦА', 'DKC 4728 FAO 380', 'DKC 4728 АЕ', 'А'),
  ('ЦАРЕВИЦА', 'DKC 4943 S FAO 390', 'DKC 4943 FAO 390', 'А'),
  ('ЦАРЕВИЦА', 'DKC 5075 AE INS FAO 450', 'DKC 5075 FAO 450', 'А'),
  ('ЦАРЕВИЦА', 'DKC 5092 AS FAO 430', 'DKC 5092 FAO 430', 'А'),
  ('ЦАРЕВИЦА', 'DKC 5810 FAO 590', 'DKC 5810 FAO 590 ПП', 'А'),
  ('ЦАРЕВИЦА', 'P 0710 FAO 560', 'P 0710 FAO 560 ПП', 'А'),
  ('ЦАРЕВИЦА', 'P8834 AQUAMAX FAO 310', 'P8834 AQUAmax FAO 300', 'А'),
  ('ЦАРЕВИЦА', 'P9241 AQUAMAX FAO 370', 'P9241 FAO 370', 'А'),
  ('ЦАРЕВИЦА', 'P9363 FAO 320', 'P9363 FAO 340', 'А'),
  ('ЦАРЕВИЦА', 'P9415 AQUAMAX FAO 370', 'P9415 FAO 360', 'А'),
  ('ЦАРЕВИЦА', 'P9889 FAO 420', 'P 9889 FAO 450', 'А'), ('ЦАРЕВИЦА', 'P9889 AQUAMAX FAO 390/420', 'P 9889 FAO 450', 'А'),
  ('ЦАРЕВИЦА', 'P9889 FAO 421', 'P 9889 FAO 450', 'А'),
  -- Б: сортът го има към другата царевица – неактивно копие със същото име
  ('ПОЛИВНА ЦАРЕВИЦА', 'P0704 FAO 540', 'P0704 FAO 520', 'Б'),
  ('ЦАРЕВИЦА', 'DKC 5911 FAO 590', 'DKC 5911 FAO 590', 'Б'),
  ('ЦАРЕВИЦА', 'DKC 6897 FAO 700', 'DKC 6897 FAO 700', 'Б'),
  ('ЦАРЕВИЦА', 'P1921 FAO 600', 'P1921 FAO 600', 'Б'),
  -- В: нови неактивни сортове
  ('ЕЧЕМИК', 'УЕНДИ', 'Уенди', 'В'), ('ЕЧЕМИК', 'ФИЛАНТЕ', 'Филанте', 'В'), ('ЕЧЕМИК', 'ЗАНЗИБАР', 'Занзибар', 'В'),
  ('ЕЧЕМИК', 'ДАКОТА', 'Дакота', 'В'), ('ЕЧЕМИК', 'ДАКОТА F1', 'Дакота', 'В'), ('ЕЧЕМИК', 'ДАКОТА F2', 'Дакота', 'В'),
  ('ЕЧЕМИК', 'ФЪНКИ', 'Фънки', 'В'), ('ЕЧЕМИК', 'НАСЛЕДЕН', 'Наследен', 'В'),
  ('ПШЕНИЦА', 'АПИЛКО', 'Апилко', 'В'), ('ПШЕНИЦА', 'ЛАЗУЛИ', 'Лазули', 'В'), ('ПШЕНИЦА', 'АРНОВА', 'Арнова', 'В'),
  ('ПШЕНИЦА', 'МОНТЕ КРИСТО', 'Монте Кристо', 'В'),
  ('ОВЕС', 'АЛЕКСИ 1', 'Алекси 1', 'В'),
  ('СЛЪНЧОГЛЕД', 'P64LE25 (E-Л) A-G', 'P64 LE 25', 'В'), ('СЛЪНЧОГЛЕД', 'СУОМИ HTS (E-Л) A-F', 'Суоми', 'В'),
  ('СОРГО', 'ЕС АРКАН', 'ЕС Аркан', 'В'), ('СОРГО', 'ТИГРУС', 'Тигрус', 'В'),
  ('ЦАРЕВИЦА', 'P 1096 FAO 620', 'P 1096', 'В'), ('ЦАРЕВИЦА', 'DKC 4178 S (50 000) FAO 310', 'DKC 4178', 'В'),
  ('ЦАРЕВИЦА', 'СИ АНДРОМЕДА FAO 570', 'Си Андромеда', 'В');

-- търсене на сорт в една култура: точно име → ръчно (А/Б/В) → името в базата е начало на изписването (най-дългото) → псевдоним
create or replace function pg_temp.vfind(p_crop uuid, p_vraw text) returns uuid language sql stable as $$
  select coalesce(
    (select v.variety_id from public.variety v where v.crop_id = p_crop and app.hybrid_key(v.name) = app.hybrid_key(p_vraw)
      order by v.is_active desc, v.name limit 1),
    (select v.variety_id from _vmap m join public.variety v on v.crop_id = p_crop
        and (v.name = m.target or app.hybrid_key(v.name) = app.hybrid_key(m.target))
      where pg_temp.ckey(m.crop) = (select pg_temp.ckey(c.name_bg) from public.crop c where c.crop_id = p_crop)
        and m.raw = pg_temp.nm(p_vraw)
      order by (v.name = m.target) desc, v.is_active desc limit 1),
    (select v.variety_id from public.variety v
      where v.crop_id = p_crop and length(app.hybrid_key(v.name)) >= 4
        and app.hybrid_key(p_vraw) like app.hybrid_key(v.name) || '%'
        and substr(app.hybrid_key(p_vraw), length(app.hybrid_key(v.name)) + 1, 1) !~ '[0-9]'
      order by length(app.hybrid_key(v.name)) desc, v.is_active desc, v.name limit 1),
    (select a.variety_id from public.variety_alias a where a.crop_id = p_crop
        and a.alias_normalized = regexp_replace(upper(p_vraw), '[\s.\-]', '', 'g') limit 1))
$$;

create temp table _vmatch on commit drop as
select x.crop_id, x.crop_name, x.vraw, m.target, m.grp,
       pg_temp.vfind(x.crop_id, x.vraw) as variety_id,
       (select pg_temp.vfind(c2.crop_id, x.vraw) from public.crop c2
         where c2.crop_id <> x.crop_id and pg_temp.ckey(c2.name_bg) = 'ЦАРЕВИЦА' and pg_temp.ckey(x.crop_name) = 'ЦАРЕВИЦА' limit 1) as other_corn_id
  from (select distinct p.crop_id, c.name_bg as crop_name, hp.vraw
          from _hp hp join public.field_planting p using (planting_id) join public.crop c on c.crop_id = p.crop_id) x
  left join lateral (select * from _vmap m where pg_temp.ckey(m.crop) = pg_temp.ckey(x.crop_name) and m.raw = pg_temp.nm(x.vraw)
                      order by (m.crop = pg_temp.nm(x.crop_name)) desc limit 1) m on true;

-- нови (неактивни): копие на сорта от другата царевица (Б, вкл. засаждане „поливна“ при „царевица“ в SQLite) или нов от група В
alter table _vmatch add column new_name text, add column new_grp text;
update _vmatch vm set new_name = v.name, new_grp = 'Б' from public.variety v
 where vm.variety_id is null and vm.other_corn_id is not null and v.variety_id = vm.other_corn_id;
update _vmatch set new_name = target, new_grp = 'В' where variety_id is null and new_name is null and grp = 'В';

create temp table _vnew on commit drop as
select distinct crop_id, new_name as vname, new_grp as grp from _vmatch where variety_id is null and new_name is not null;
insert into public.variety (crop_id, name, is_active) select crop_id, vname, false from _vnew;
update _vmatch vm set variety_id = v.variety_id from public.variety v
 where vm.variety_id is null and vm.new_name is not null and v.crop_id = vm.crop_id and v.name = vm.new_name;

-- репродукция C3 (номенклатура)
insert into public.reproduction (name, sort_order)
select 'C3', 4 where not exists (select 1 from public.reproduction where name = 'C3');

-- ---------- запис ----------
select set_config('app.archive_reason', 'skip', true);
delete from public.planting_seed ps using public.field_planting p, public.field_crop_year f, public.season s
 where ps.planting_id = p.planting_id and p.fcy_id = f.fcy_id and f.season_id = s.season_id
   and s.year_end between 2023 and 2025 and ps.source = 'agrovir';
select set_config('app.archive_reason', '', true);

-- площ: засятата площ в базата, разделена между частите по площта им в SQLite (2024/25; без площ – поравно)
create temp table _seed on commit drop as
with r as (
  select hp.*, vm.variety_id, rp.reproduction_id, p.planted_area_da,
         count(*) over (partition by hp.planting_id) as n_rows,
         bool_and(coalesce(hp.area25, 0) > 0) over (partition by hp.planting_id) as all_area
    from _hp hp
    join public.field_planting p on p.planting_id = hp.planting_id
    join _vmatch vm on vm.crop_id = p.crop_id and vm.vraw = hp.vraw and vm.variety_id is not null
    left join public.reproduction rp on rp.name = hp.repro
), w as (
  select r.*, case when all_area then area25 else 1 end as wt from r
), s as (
  select w.*, w.planted_area_da * w.wt / sum(w.wt) over (partition by w.planting_id) as area_da from w
)
select planting_id, ye, variety_id, reproduction_id, floor(sum(area_da) * 100) / 100 as area_da,
       string_agg(distinct bzs, ', ' order by bzs) as parts, max(planted_area_da) as planted_area_da
  from s group by 1, 2, 3, 4;

insert into public.planting_seed (planting_id, variety_id, reproduction_id, area_da, target_rate, source, note)
select planting_id, variety_id, reproduction_id, area_da, null, 'agrovir',
       'История ' || (ye - 1) || '/' || right(ye::text, 2) || ' (SQLite): ' || parts
  from _seed where area_da > 0;
