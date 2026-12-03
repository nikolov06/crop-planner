-- Внос на история 2025/26 от AgroVIR: сортове (planting_seed, source = 'agrovir') и добиви (planting_yield, source = 'agrovir_export').
-- Изисква: миграция 20261203140000_seed_history и временните таблици _m / _y (import/import_seed_history_load.sql).
-- Пуска се само от import/import_seed_history_dry.sql (ROLLBACK) или _apply.sql (COMMIT). Повторното пускане е безопасно:
-- редовете с source = 'agrovir' за сезона се трият (без архив) и се записват наново; добивите се презаписват.
--
-- Решения на собственика (03.12.2026):
--   база Търговище – не; „- УГАР(И)“ – не; група Б (отпаднали земи) – не;
--   части „X 1-1“, „X 1-2“ → БЗС „X 1“, сливат се по сорт + репродукция;
--   „[2К]“ → втора култура (field_planting.role = 'second', създава се при нужда);
--   група А – ръчно потвърдено свързване (таблица _map_a); едно БЗС от AgroVIR към няколко в базата → сортът е във всяко, добивът се дели по площ;
--   AgroVIR заменя всички стари добиви за сезона; непознатите 7 сорта се създават неактивни; „Су Елен C1 [База]“ → Су Елен, репродукция Б;
--   когато културата от файла не е основната, се търси засаждане със същата култура в БЗС (напр. КУРУ СЪРТ 2 – пшеницата е „част от полето“).

\set season_end 2026

select season_id as sid from public.season where year_end = :season_end \gset
select organization_id as org from public.organization order by created_at limit 1 \gset

-- ---------- нормализиране ----------
create or replace function pg_temp.nm(p text) returns text language sql immutable as
$$ select upper(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g')) $$;
create or replace function pg_temp.ckey(p text) returns text language sql immutable as
$$ select case when pg_temp.nm(p) like '%ЦАРЕВИЦА%' then 'ЦАРЕВИЦА' else split_part(pg_temp.nm(p), ' ', 1) end $$;

-- ---------- група А (потвърдено ръчно) ----------
create temp table _map_a (raw text, target text) on commit drop;
insert into _map_a values
  ('СЪРТА', 'СЪРТА-1'), ('СЪРТА', 'СЪРТА-2'),
  ('КАЙСИЕВА ГРАДИНА 1-1 ЛЯВА', 'КАЙСИЕВА ГРАДИНА 1 ЛЯВА'), ('КАЙСИЕВА ГРАДИНА 1-2 ЛЯВА', 'КАЙСИЕВА ГРАДИНА 1 ЛЯВА'),
  ('КАЙСИЕВА ГРАДИНА 1 ДРЯНОВЕЦ', 'КАЙСИЕВА ГРАДИНА - ДРЯНОВЕЦ'),
  ('ОКЕАНА 1-1', 'ОКЕАНА'), ('ОКЕАНА 1-2', 'ОКЕАНА'),
  ('ЦАРЕВИЧЕН БЛОК', 'ЦАРЕВИЧЕН БЛОК 1'),
  ('150-ТО КРУШОВ ПЪТ 1', '150-ТО КРУШОВ ПЪТ 1-1'), ('150-ТО КРУШОВ ПЪТ 1', '150-ТО КРУШОВ ПЪТ 1-2'),
  ('ТРАПА 1 [БЕЛ]', 'ТРАПА 1'), ('ТРАПА 2 [БЕЛ]', 'ТРАПА 2'),
  ('ДОЛНА ДЕРМЕНАРДА-1', 'ДОЛНА ДЕРМЕНАРДА 1'),
  ('ГЕРЕНСКИ ПЪТ', 'ГЕРЕНСКИ ПЪТ-1'), ('ГЕРЕНСКИ ПЪТ', 'ГЕРЕНСКИ ПЪТ-2'),
  ('БУКОВЕЦ 1', 'БУКОВЕЦ'),
  ('148-МО ГОЛЯМ ГЕРЕН 1', '148-МО ГОЛЯМ ГЕРЕН'),
  ('ЧЕНГЕНЕ ДЕРЕ 1', 'ЧЕНГЕНЕ ДЕРЕ 3');

-- ---------- БЗС за сезона ----------
create temp table _fcy on commit drop as
select f.fcy_id, f.field_id, pg_temp.nm(f.field_name) as fname, pg_temp.nm(fb.name) as base
  from public.field_crop_year f
  join public.field fl on fl.field_id = f.field_id
  left join public.farm_base fb on fb.farm_base_id = fl.current_farm_base_id
 where f.season_id = :sid;

-- ---------- свързване на имената от двата файла ----------
create temp table _names on commit drop as
select distinct pg_temp.nm(bzs) as raw, pg_temp.nm(base) as base
  from (select bzs, base from _m union all select bzs, base from _y) s
 where pg_temp.nm(base) <> 'ТЪРГОВИЩЕ' and pg_temp.nm(bzs) !~ '- УГАР';

-- кандидати: 1 група А, 2 точно име, 3 псевдоним (field_alias), 4 част „X 1-1“ → „X 1“.
-- Базата в AgroVIR е от сезона (193-ТО БОАЗА е Провадия в 2025/26, сега Белоградец): свързва се по име,
-- а базата решава само когато едно име се среща в няколко бази.
create temp table _cand on commit drop as
with n as (
  select raw, base, btrim(replace(raw, '[2К]', '')) as nm from _names
), c as (
  select n.raw, n.base, 1 as lvl, pg_temp.nm(a.target) as tname from n join _map_a a on pg_temp.nm(a.raw) = n.raw
  union all
  select n.raw, n.base, 2, n.nm from n
  union all
  select n.raw, n.base, 3, f.fname from n join public.field_alias al on pg_temp.nm(al.alias_name) = n.nm join _fcy f on f.field_id = al.field_id
  union all
  select n.raw, n.base, 4, regexp_replace(n.nm, '-\d+$', '') from n where n.nm ~ '-\d+$'
), j as (
  select c.raw, c.lvl, c.tname, f.fcy_id, f.base = c.base as same_base,
         count(*) over (partition by c.raw, c.lvl, c.tname) as n_same_name
    from c join _fcy f on f.fname = c.tname
)
select raw, lvl, fcy_id from j
 where (n_same_name = 1 or same_base)
   and lvl = (select min(j2.lvl) from j j2 where j2.raw = j.raw and (j2.n_same_name = 1 or j2.same_base));

-- части към едно БЗС (решение 03.12.2026): всички, ако сборът им е ±5 % от площта в базата;
-- иначе само частта с площ ±5 % (при равенство – „-1“, напр. БЛАТОТО = БЛАТОТО-1); останалите се пропускат.
create temp table _rawha on commit drop as
select raw, coalesce((select sum(ha) from _m where pg_temp.nm(bzs) = r.raw), (select sum(ha) from _y where pg_temp.nm(bzs) = r.raw)) as ha
  from (select distinct raw from _cand) r;
create temp table _parts on commit drop as
with p as (
  select c.raw, c.fcy_id, c.lvl, h.ha, c.raw like '%[2К]%' as is2k,
         (select sum(fp.planted_area_da) / 10 from public.field_planting fp where fp.fcy_id = c.fcy_id and fp.role = 'main') as db_ha
    from _cand c join _rawha h using (raw)
), g as (
  select p.*, count(*) filter (where not is2k) over (partition by fcy_id) as n_parts,
         sum(ha) filter (where not is2k) over (partition by fcy_id) as sum_ha
    from p
), best as (
  select distinct on (fcy_id) fcy_id, raw from g
   where not is2k and n_parts > 1 and abs(ha - db_ha) <= 0.05 * db_ha
   order by fcy_id, abs(ha - db_ha), (raw ~ '-1( |$)') desc, raw
)
select g.*,
       case when g.is2k or g.n_parts = 1 then 'единствена'
            when abs(g.sum_ha - g.db_ha) <= 0.05 * g.db_ha then 'всички части'
            when exists (select 1 from best b where b.fcy_id = g.fcy_id and b.raw = g.raw) then 'частта с площта на БЗС'
            else 'пропусната част' end as rule
  from g;

create temp table _res on commit drop as
select n.raw, n.base, n.raw like '%[2К]%' as is2k,
       (select min(lvl) from _parts c where c.raw = n.raw and c.rule <> 'пропусната част') as lvl,
       array(select distinct fcy_id from _parts c where c.raw = n.raw and c.rule <> 'пропусната част') as fcys,
       exists (select 1 from _parts c where c.raw = n.raw and c.rule = 'пропусната част') as dropped_part
  from _names n;

-- ---------- втора култура [2К]: засаждане role = 'second' (създава се, ако няма такова с културата) ----------
create temp table _new2k on commit drop as
select r.fcys[1] as fcy_id, cr.crop_id, round(sum(m.ha) * 10, 2) as area_da
  from _m m
  join _res r on r.raw = pg_temp.nm(m.bzs) and r.is2k and cardinality(r.fcys) = 1
  join public.crop cr on pg_temp.nm(cr.name_bg) = pg_temp.nm(m.crop)
 where not exists (select 1 from public.field_planting p join public.crop c2 on c2.crop_id = p.crop_id
                    where p.fcy_id = r.fcys[1] and pg_temp.ckey(c2.name_bg) = pg_temp.ckey(m.crop) and p.role = 'second')
 group by 1, 2;
insert into public.field_planting (fcy_id, role, crop_id, planted_area_da, note)
select fcy_id, 'second', crop_id, area_da, 'втора култура ([2К] в AgroVIR 2025/26)' from _new2k;

-- засаждане за ред от файла: [2К] → втората култура; иначе основната, ако културата съвпада, иначе засаждането със същата култура
create or replace function pg_temp.pick(p_fcy uuid, p_crop text, p_is2k boolean) returns uuid language sql stable as $$
  select p.planting_id from public.field_planting p join public.crop c on c.crop_id = p.crop_id
   where p.fcy_id = p_fcy and pg_temp.ckey(c.name_bg) = pg_temp.ckey(p_crop)
     and (not p_is2k or p.role = 'second')
   order by (pg_temp.nm(c.name_bg) = pg_temp.nm(p_crop)) desc, (p.role = 'main') = not p_is2k desc, p.planted_area_da desc
   limit 1
$$;

-- ---------- сортове ----------
create temp table _mv on commit drop as
select m.rn, m.bzs, pg_temp.nm(m.base) as base, m.ha, m.crop, m.rate, r.raw, r.is2k, r.fcys,
       btrim(regexp_replace(m.variety, '\s+', ' ', 'g')) as vraw
  from _m m join _res r on r.raw = pg_temp.nm(m.bzs)
 where coalesce(btrim(m.variety), '') <> '';
alter table _mv add column vname text, add column repro text;
update _mv set vname = 'Су Елен', repro = 'Б' where pg_temp.nm(vraw) = 'СУ ЕЛЕН C1 [БАЗА]';
update _mv set vname = btrim((regexp_match(vraw, '^(.*?)\s+(C1|C2|С1|С2|БАЗА)$', 'i'))[1]),
               repro = case translate(upper((regexp_match(vraw, '^(.*?)\s+(C1|C2|С1|С2|БАЗА)$', 'i'))[2]), 'С', 'C') when 'БАЗА' then 'Б'
                       else translate(upper((regexp_match(vraw, '^(.*?)\s+(C1|C2|С1|С2|БАЗА)$', 'i'))[2]), 'С', 'C') end
 where vname is null and vraw ~* '\s(C1|C2|С1|С2|БАЗА)$';
update _mv set vname = vraw where vname is null;

-- ред × засаждане (едно БЗС от AgroVIR към няколко в базата → ред за всяко)
create temp table _mp on commit drop as
select mv.*, x.fcy_id, pg_temp.pick(x.fcy_id, mv.crop, mv.is2k) as planting_id, cardinality(mv.fcys) as n_targets
  from _mv mv cross join lateral unnest(mv.fcys) as x(fcy_id);

-- сорт по култура на засаждането: точно име (app.hybrid_key) → псевдоним (variety_alias) → нов (само одобрените)
create temp table _vmatch on commit drop as
select distinct p.crop_id, mp.vname,
       coalesce(
         (select v.variety_id from public.variety v where v.crop_id = p.crop_id and app.hybrid_key(v.name) = app.hybrid_key(mp.vname)
           order by v.is_active desc, v.name limit 1),
         (select a.variety_id from public.variety_alias a where a.crop_id = p.crop_id
             and a.alias_normalized = regexp_replace(upper(mp.vname), '[\s.\-]', '', 'g') limit 1)) as variety_id
  from _mp mp join public.field_planting p on p.planting_id = mp.planting_id;

create temp table _vnew on commit drop as
select distinct crop_id, vname from _vmatch where variety_id is null;
do $$
declare v_bad text;
begin
  select string_agg(vname, ', ') into v_bad from _vnew
   where vname not in ('Абсалон', 'Леонидус', 'Солиндо', 'Сонатин', 'ЕС ФЬОН', 'DKC 6648 SC', 'DKC 6836 SC');
  if v_bad is not null then raise exception 'Непознати сортове извън одобрения списък: %', v_bad; end if;
end $$;
insert into public.variety (crop_id, name, is_active) select crop_id, vname, false from _vnew;
update _vmatch vm set variety_id = v.variety_id from public.variety v
 where vm.variety_id is null and v.crop_id = vm.crop_id and v.name = vm.vname;

-- изтриване на предишния внос (без архив) и запис
select set_config('app.archive_reason', 'skip', true);
delete from public.planting_seed ps using public.field_planting p, public.field_crop_year f
 where ps.planting_id = p.planting_id and p.fcy_id = f.fcy_id and f.season_id = :sid and ps.source = 'agrovir';
select set_config('app.archive_reason', '', true);

create temp table _seed on commit drop as
with rows as (
  select mp.planting_id, vm.variety_id, rp.reproduction_id, mp.bzs, mp.rate,
         case when mp.n_targets > 1 then p.planted_area_da else mp.ha * 10 end as area_da
    from _mp mp
    join public.field_planting p on p.planting_id = mp.planting_id
    join _vmatch vm on vm.crop_id = p.crop_id and vm.vname = mp.vname
    left join public.reproduction rp on rp.name = mp.repro
), g as (
  select planting_id, variety_id, reproduction_id, sum(area_da) as area_da,
         round(sum(rate * area_da) filter (where rate > 0) / nullif(sum(area_da) filter (where rate > 0), 0), 2) as rate_ha,
         string_agg(distinct bzs, ', ' order by bzs) as parts
    from rows group by 1, 2, 3
)
select g.*, p.planted_area_da,
       sum(g.area_da) over (partition by g.planting_id) as total_da
  from g join public.field_planting p on p.planting_id = g.planting_id;
alter table _seed add column area_final numeric;
-- сборът по сортове не може да надхвърля засятата площ: пропорционално намаление (закръгляне надолу)
update _seed set area_final = case when total_da > planted_area_da
                                   then floor(area_da * planted_area_da / total_da * 100) / 100
                                   else round(area_da, 2) end;

insert into public.planting_seed (planting_id, variety_id, reproduction_id, area_da, target_rate, source, agrovir_rate_ha, note)
select planting_id, variety_id, reproduction_id, area_final, null, 'agrovir', rate_ha,
       'AgroVIR 2025/26: ' || parts
  from _seed where area_final > 0;

-- ---------- добиви ----------
create temp table _yp on commit drop as
select y.*, r.raw, r.is2k, x.fcy_id, pg_temp.pick(x.fcy_id, y.product, r.is2k) as planting_id, cardinality(r.fcys) as n_targets
  from _y y join _res r on r.raw = pg_temp.nm(y.bzs)
  cross join lateral unnest(r.fcys) as x(fcy_id)
 where y.kind = 'добив' and y.ytype = 'Основна култура';

create temp table _yield on commit drop as
with s as (
  select yp.*, p.planted_area_da,
         p.planted_area_da / nullif(sum(p.planted_area_da) over (partition by yp.rn), 0) as share
    from _yp yp join public.field_planting p on p.planting_id = yp.planting_id
)
select planting_id,
       sum(qty_t * share) as qty_t, sum(harv_ha * share) as harv_ha,
       sum(revenue_eur * share) as revenue_eur, sum(margin_eur * share) as margin_eur,
       string_agg(distinct bzs, ', ' order by bzs) as parts
  from s group by planting_id;

create temp table _old_yield on commit drop as
select y.* from public.planting_yield y where y.planting_id in (select planting_id from _yield);

insert into public.planting_yield (planting_id, yield_kg_da, harvested_area_da, quantity_t, source, note, revenue_eur, margin_eur)
select planting_id, round(qty_t * 100 / harv_ha, 1), round(harv_ha * 10, 2), round(qty_t, 3), 'agrovir_export',
       'AgroVIR 2025/26: ' || parts, round(revenue_eur, 2), round(margin_eur, 2)
  from _yield where harv_ha > 0 and qty_t is not null
on conflict (planting_id) do update
   set yield_kg_da = excluded.yield_kg_da, harvested_area_da = excluded.harvested_area_da, quantity_t = excluded.quantity_t,
       source = excluded.source, note = excluded.note, revenue_eur = excluded.revenue_eur, margin_eur = excluded.margin_eur;
