"""Генерира import/import_soil_pushkarov_load.sql от SQLite (само четене).

Употреба (от корена на проекта):
  python3 -I scripts/gen_soil_pushkarov.py ~/Downloads/agro_analytics_corrected_v11.sqlite import/import_soil_pushkarov_load.sql
След това: import/import_soil_pushkarov_dry.sql (ROLLBACK), после _apply.sql.
Генерираният файл съдържа данните и не се комитва (import/ е в .gitignore)."""
import sqlite3
import sys

src, out = sys.argv[1], sys.argv[2]
c = sqlite3.connect(f'file:{src}?mode=ro', uri=True)


def q(v):
    if v is None:
        return 'null'
    if isinstance(v, (int,)):
        return str(v)
    if isinstance(v, float):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


soil = c.execute("""select row_id, mapped_base, field_latin, gid, soil_code, soil_bg, texture, erosia_code, profile_cm,
                           fao_code, fao_name, soil_area_dka, share_field, field_area_dka
                      from soil_details order by row_id""").fetchall()
fs = c.execute("select base, field, soil_texture, soil_profile_cm from field_soils order by row_id").fetchall()

NORM = "regexp_replace(regexp_replace(regexp_replace(lower(btrim({x})), '[‐-―−]', '-', 'g'), '\\s*-\\s*', '-', 'g'), '\\s+', ' ', 'g')"
UNORM = "regexp_replace(upper(btrim({x})), '\\s+', ' ', 'g')"

L = []
w = L.append
w('-- ГЕНЕРИРАН ФАЙЛ – не се редактира ръчно.')
w('-- Източник: agro_analytics_corrected_v11.sqlite, soil_details (%d реда) и field_soils (%d реда, само за кръстосана проверка).' % (len(soil), len(fs)))
w('-- Пуска се само чрез import_soil_pushkarov_dry.sql (ROLLBACK) или import_soil_pushkarov_apply.sql (COMMIT).')
w('-- Свързване: field_latin + mapped_base → work_field.name (нормализирано: малки букви, интервали, тирета) + стопанска база на полетата в него. Без fuzzy.')
w('')
w('create temp table _soil_src (row_id int, base text, field_latin text, gid int, soil_code int, soil_bg text, texture text, erosia_code int,')
w('  profile_cm text, fao_code text, fao_name text, soil_area_dka double precision, share_field double precision, field_area_dka double precision) on commit drop;')
w('insert into _soil_src values')
w(',\n'.join('  (' + ', '.join(q(v) for v in r) + ')' for r in soil) + ';')
w('')
w('create temp table _fs_src (base text, bzs text, texture text, profile_cm text) on commit drop;')
w('insert into _fs_src values')
w(',\n'.join('  (' + ', '.join(q(v) for v in r) + ')' for r in fs) + ';')
w('')
w('-- обработваеми полета в Supabase: нормализирано име + стопански бази на БЗС в тях')
w('create temp table _wf on commit drop as')
w('select wf.work_field_id, wf.name, %s as nname,' % NORM.format(x='wf.name'))
w('       coalesce((select array_agg(distinct upper(btrim(fb.name))) from public.field f join public.farm_base fb on fb.farm_base_id = f.current_farm_base_id')
w('                  where f.work_field_id = wf.work_field_id), \'{}\') as bases')
w('  from public.work_field wf;')
w('')
# Ръчни съответствия: име в източника → обработваемо поле. САМО след одобрение от собственика.
MANUAL = [
    ('Белоградец', 'Kavaka 3-1', 'Kavaka 3'),
    ('Белоградец', 'Kavaka 3-2', 'Kavaka 3'),
    ('Белоградец', 'Ketelnika 2', 'Ketelnika 2 i 3'),
    ('Белоградец', 'Ketelnika 3', 'Ketelnika 2 i 3'),
] + [('Белоградец', 'Kozl RG lozq %s' % x, 'Kolz rg lozq') for x in ('1-1', '1-2', '1-3', '1-4', '1-5', '2-1', '2-2', '2-3')] + [
    ('Янково', 'Nad lozqta %d' % i, 'Nad lozqta NPP 1_15') for i in range(2, 16)] + [
    ('Провадия', 'Carevichen blok', 'Carevichen blok 1'),
    ('Провадия', 'Carevichen blok', 'Carevichen blok 2'),
    ('Провадия', '162-ro do pytq', '162-ro do pytq 1'),
    ('Провадия', '162-ro do pytq', '162-ro do pytq 2'),
    ('Провадия', '150 kr pyt 2 i 137 k', '150 krushov pyt 2'),
    ('Провадия', '150 kr pyt 2 i 137 k', '137 krushov pyt'),
    ('Янково', 'Koreneja', 'Korneja'),
    ('Търговище', 'Trapa 1 i 2 Tyr', 'Trapa 1 i 2'),
    ('Янково', 'Nasuf chair 2 linear_1, Nasuf', 'Nasuf chair 2 linear'),
]
w('-- ръчни съответствия (одобряват се от собственика; без fuzzy)')
w('create temp table _manual (base text, field_latin text, wf_name text) on commit drop;')
w('insert into _manual values')
w(',\n'.join('  (' + ', '.join(q(v) for v in r) + ')' for r in MANUAL) + ';')
w('')
w('create temp table _match on commit drop as')
w('select s.base, s.field_latin, s.nname,')
w('       (select count(*) from _wf w where w.nname = s.nname) as n_name,')
w('       (select count(*) from _wf w where w.nname = s.nname and upper(btrim(s.base)) = any(w.bases)) as n_name_base')
w('  from (select distinct base, field_latin, %s as nname from _soil_src) s;' % NORM.format(x='field_latin'))
w('')
w('-- връзки източник → обработваемо поле: точно име (+ база или друга база) или ръчно съответствие')
w('create temp table _link on commit drop as')
w("select m.base, m.field_latin, w.work_field_id, w.name as wf_name,")
w("       case when m.n_name_base = 1 then 'име + база' else 'само име (друга база)' end as how")
w('  from _match m join _wf w on w.nname = m.nname')
w(' where m.n_name = 1')
w('union all')
w("select x.base, x.field_latin, w.work_field_id, w.name, 'ръчно съответствие'")
w('  from _manual x')
w('  join _match m on m.base = x.base and m.field_latin = x.field_latin and m.n_name = 0')
w('  join _wf w on w.nname = %s;' % NORM.format(x='x.wf_name'))
w('')
w('-- ---------- запис ----------')
w("delete from public.work_field_soil_source where source = 'Пушкаров';")
w('-- обработваемо поле с едно име от източника: суровите редове както са')
w('insert into public.work_field_soil_source (work_field_id, source_name, source_base, contour_gid, soil_code, texture_raw, profile_class_raw,')
w('       soil_type_bg, fao_code, fao_name, erosia_code, share_field, soil_area_dka, field_area_dka)')
w('select k.work_field_id, s.field_latin, s.base, s.gid, s.soil_code, s.texture, s.profile_cm, s.soil_bg, s.fao_code, s.fao_name,')
w('       s.erosia_code, s.share_field, s.soil_area_dka, s.field_area_dka')
w('  from _link k join _soil_src s on s.base = k.base and s.field_latin = k.field_latin')
w(' where k.work_field_id in (select work_field_id from _link group by 1 having count(*) = 1);')
w('-- обработваемо поле с няколко имена от източника (ръчно съответствие): контурите се събират, делът се преизчислява по площ')
w('with multi as (select work_field_id from _link group by 1 having count(*) > 1),')
w('     area as (select base, field_latin, max(field_area_dka) as a from _soil_src group by 1, 2),')
w('     tot as (select k.work_field_id, sum(a.a) as total, string_agg(k.field_latin, \' + \' order by k.field_latin) as names, min(k.base) as base')
w('               from _link k join area a on a.base = k.base and a.field_latin = k.field_latin')
w('              where k.work_field_id in (select work_field_id from multi) group by 1)')
w('insert into public.work_field_soil_source (work_field_id, source_name, source_base, contour_gid, soil_code, texture_raw, profile_class_raw,')
w('       soil_type_bg, fao_code, fao_name, erosia_code, share_field, soil_area_dka, field_area_dka)')
w('select k.work_field_id, t.names, t.base, s.gid, s.soil_code, min(s.texture), min(s.profile_cm), min(s.soil_bg), min(s.fao_code), min(s.fao_name),')
w('       min(s.erosia_code), sum(s.soil_area_dka) / t.total, sum(s.soil_area_dka), t.total')
w('  from _link k join _soil_src s on s.base = k.base and s.field_latin = k.field_latin')
w('  join tot t on t.work_field_id = k.work_field_id')
w(' group by k.work_field_id, t.names, t.base, t.total, s.gid, s.soil_code;')
w('')
w('-- работни стойности от доминиращия контур; ръчно коригираните (soil_edited_at) не се пипат')
w('update public.work_field wf')
w('   set mechanical_composition_id = v.dom_mechanical_composition_id,')
w('       horizon_depth_class_id    = v.dom_horizon_depth_class_id,')
w('       soil_type                 = v.dom_soil_type')
w('  from public.v_work_field_soil v')
w(' where v.work_field_id = wf.work_field_id and v.has_source and wf.soil_edited_at is null')
w('   and (wf.mechanical_composition_id, wf.horizon_depth_class_id, wf.soil_type)')
w('       is distinct from (v.dom_mechanical_composition_id, v.dom_horizon_depth_class_id, v.dom_soil_type);')
w('')
w('-- ---------- отчет ----------')
w("\\echo ''")
w("\\echo '== 1. Имена на обработваеми полета в източника'")
w("""select count(*) as "общо",
       count(*) filter (where exists (select 1 from _link k where k.base = m.base and k.field_latin = m.field_latin and k.how = 'име + база')) as "име + база",
       count(*) filter (where exists (select 1 from _link k where k.base = m.base and k.field_latin = m.field_latin and k.how = 'само име (друга база)')) as "само име (друга база)",
       count(*) filter (where exists (select 1 from _link k where k.base = m.base and k.field_latin = m.field_latin and k.how = 'ръчно съответствие')) as "ръчно",
       count(*) filter (where not exists (select 1 from _link k where k.base = m.base and k.field_latin = m.field_latin)) as "несвързани"
  from _match m;""")
w("\\echo '== 1б. По база в източника'")
w("""select m.base as "база в източника", count(*) as "имена",
       count(*) filter (where exists (select 1 from _link k where k.base = m.base and k.field_latin = m.field_latin)) as "свързани"
  from _match m group by 1 order by 1;""")
w("\\echo '== 2. Свързани само по име (базата в източника е друга)'")
w("""select k.base as "база в източника", array_to_string(w.bases, ', ') as "база в Supabase", count(*) as "имена"
  from _link k join _wf w on w.work_field_id = k.work_field_id where k.how = 'само име (друга база)' group by 1, 2 order by 1, 2;""")
w("\\echo '== 2б. РЪЧНИ СЪОТВЕТСТВИЯ – за одобрение'")
w("""select x.base as "база", x.field_latin as "име в източника", x.wf_name as "обработваемо поле",
       case when w.work_field_id is null then 'НЯМА ТАКОВА ОБР. ПОЛЕ'
            when m.n_name is distinct from 0 then 'пропуснато: името вече се свързва точно'
            when (select count(*) from _link k where k.work_field_id = w.work_field_id) > 1 then 'обединени (' || (select count(*) from _link k where k.work_field_id = w.work_field_id) || ' имена)'
            when (select count(*) from _link k where k.base = x.base and k.field_latin = x.field_latin) > 1 then 'копирано в ' || (select count(*) from _link k where k.base = x.base and k.field_latin = x.field_latin) || ' обр. полета'
            else '1:1' end as "как",
       round((select max(s.field_area_dka) from _soil_src s where s.base = x.base and s.field_latin = x.field_latin)::numeric, 1) as "площ в източника, дка"
  from _manual x
  left join _match m on m.base = x.base and m.field_latin = x.field_latin
  left join _wf w on w.nname = %s
 order by 3, 2;""" % NORM.format(x='x.wf_name'))
w("\\echo '== 2в. Несвързани имена от източника'")
w("""select m.base as "база", m.field_latin as "име в източника",
       case when m.n_name > 1 then 'повече от едно обработваемо поле' else 'няма такова име' end as "причина",
       (select count(*) from _soil_src s where s.base = m.base and s.field_latin = m.field_latin) as "контури",
       round((select max(s.field_area_dka) from _soil_src s where s.base = m.base and s.field_latin = m.field_latin)::numeric, 1) as "площ, дка"
  from _match m
 where not exists (select 1 from _link k where k.base = m.base and k.field_latin = m.field_latin)
 order by 1, 2;""")
w("\\echo '== 3. Обработваеми полета: в Supabase / с почвени данни'")
w("""select (select count(*) from public.work_field) as "обработваеми полета",
       (select count(distinct work_field_id) from public.work_field_soil_source) as "с почвени данни",
       (select count(*) from public.work_field_soil_source) as "контури",
       (select count(*) from public.v_work_field_soil where has_source and is_mixed) as "смесени (< 80 %)",
       (select count(*) from public.v_work_field_soil where has_source and (dom_mechanical_composition_id is null or dom_horizon_depth_class_id is null)) as "без превод (mapping)";""")
w("\\echo '== 4. БЗС (field) – стойност през обработваемото поле'")
w("""select count(*) as "БЗС общо",
       count(*) filter (where f.work_field_id is null) as "без обработваемо поле",
       count(*) filter (where f.work_field_id is not null and not coalesce(v.has_source, false)) as "обр. поле без почвени данни",
       count(*) filter (where v.has_source) as "получават стойност"
  from public.field f left join public.v_work_field_soil v on v.work_field_id = f.work_field_id;""")
w("\\echo '== 5. БЗС без стойност'")
w("""select fb.name as "база", coalesce(y.field_name, f.code) as "БЗС", wf.name as "обработваемо поле",
       case when f.work_field_id is null then 'няма обработваемо поле' else 'няма данни' end as "причина"
  from public.field f
  left join public.farm_base fb on fb.farm_base_id = f.current_farm_base_id
  left join public.work_field wf on wf.work_field_id = f.work_field_id
  left join public.v_work_field_soil v on v.work_field_id = f.work_field_id
  left join public.season s on s.is_current
  left join public.field_crop_year y on y.field_id = f.field_id and y.season_id = s.season_id
 where not coalesce(v.has_source, false)
 order by 4, 1, 2;""")
w("\\echo '== 6. Разпределение на доминиращия контур (работни стойности след импорта)'")
w("""select coalesce(mechanical_composition, '—') as "механичен състав", coalesce(horizon_depth_class, '—') as "дълбочина", count(*) as "обр. полета"
  from public.v_work_field_soil where has_source group by 1, 2 order by 1, 2;""")
w("\\echo '== 7. Кръстосана проверка с field_soils (БЗС + база; механичен състав на доминиращия контур на обработваемото поле)'")
w("""with fs as (
  select s.base, s.bzs, s.texture, f.field_id, f.work_field_id
    from _fs_src s
    left join public.season se on se.is_current
    left join public.field_crop_year y on %s = %s and y.season_id = se.season_id
    left join public.field f on f.field_id = y.field_id
    left join public.farm_base fb on fb.farm_base_id = f.current_farm_base_id and upper(btrim(fb.name)) = upper(btrim(s.base))
   where s.texture is not null and (f.field_id is null or fb.farm_base_id is not null)
)
select count(*) as "field_soils със стойност",
       count(*) filter (where v.has_source) as "общи",
       count(*) filter (where v.has_source and v.dom_texture_raw = fs.texture) as "съвпадат",
       count(*) filter (where v.has_source and v.dom_texture_raw <> fs.texture) as "различават се",
       count(*) filter (where fs.field_id is null) as "БЗС не е намерено"
  from fs left join public.v_work_field_soil v on v.work_field_id = fs.work_field_id;""" % (UNORM.format(x='y.field_name'), UNORM.format(x='s.bzs')))
w("\\echo '== 8. Различия с field_soils (ако има)'")
w("""select s.base as "база", s.bzs as "БЗС", s.texture as "field_soils", v.dom_texture_raw as "доминиращ контур", v.work_field_name as "обработваемо поле", round(v.dom_share::numeric * 100) as "дял, %%"
  from _fs_src s
  join public.season se on se.is_current
  join public.field_crop_year y on %s = %s and y.season_id = se.season_id
  join public.field f on f.field_id = y.field_id
  join public.farm_base fb on fb.farm_base_id = f.current_farm_base_id and upper(btrim(fb.name)) = upper(btrim(s.base))
  join public.v_work_field_soil v on v.work_field_id = f.work_field_id and v.has_source
 where s.texture is not null and v.dom_texture_raw <> s.texture
 order by 1, 2;""" % (UNORM.format(x='y.field_name'), UNORM.format(x='s.bzs')))
w('')

with open(out, 'w', encoding='utf-8') as fh:
    fh.write('\n'.join(L) + '\n')
print('ok', len(soil), len(fs))
