"""Генерира import/import_soil_load.sql от почвената карта по обработваеми полета (xlsx, само четене).

Употреба (от корена на проекта):
  python3 -I scripts/gen_soil_fao.py import/Kristera_soil_types_FAO_Mehanichen_sastav.xlsx import/import_soil_load.sql
След това: import/import_soil_dry.sql (ROLLBACK), после import/import_soil_apply.sql. Генерираният файл съдържа данни и не се комитва.

Свързване (без fuzzy): „Обработваемо поле (латиница)“ + база → work_field.name (нормализирано: малки букви, интервали, тирета)
и стопанска база на БЗС в обработваемото поле. Бази: Baza Qnkovo → ЯНКОВО, Baza Provadia → ПРОВАДИЯ,
Baza Belogradec → БЕЛОГРАДЕЦ, Baza Osenec → ОСЕНЕЦ.
"""
import sys, zipfile, re, json
import xml.etree.ElementTree as ET
NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', 'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}
def col(ref):
    n = 0
    for ch in re.match(r'[A-Z]+', ref).group(0): n = n * 26 + ord(ch) - 64
    return n - 1
def read(path):
    z = zipfile.ZipFile(path)
    ss = []
    if 'xl/sharedStrings.xml' in z.namelist():
        for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('m:si', NS):
            ss.append(''.join(t.text or '' for t in si.iter('{%s}t' % NS['m'])))
    wb = ET.fromstring(z.read('xl/workbook.xml'))
    rels = ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))
    rmap = {r.get('Id'): r.get('Target') for r in rels}
    out = []
    for s in wb.find('m:sheets', NS):
        tgt = rmap[s.get('{%s}id' % NS['r'])]
        tgt = tgt.lstrip('/'); tgt = tgt if tgt.startswith('xl/') else 'xl/' + tgt
        rows = []
        for row in ET.fromstring(z.read(tgt)).iter('{%s}row' % NS['m']):
            r = {}
            for c in row.findall('m:c', NS):
                t = c.get('t'); v = c.find('m:v', NS)
                if t == 's' and v is not None: val = ss[int(v.text)]
                elif t == 'inlineStr': val = ''.join(x.text or '' for x in c.iter('{%s}t' % NS['m']))
                elif v is not None:
                    val = v.text
                    try: f = float(val); val = int(f) if f.is_integer() else f
                    except ValueError: pass
                else: val = None
                r[col(c.get('r'))] = val
            rows.append([r.get(i) for i in range(max(r) + 1)] if r else [])
        out.append((s.get('name'), rows))
    return out


def q(v):
    if v is None or v == '':
        return 'null'
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


BASES = {'Baza Qnkovo': 'ЯНКОВО', 'Baza Provadia': 'ПРОВАДИЯ', 'Baza Belogradec': 'БЕЛОГРАДЕЦ', 'Baza Osenec': 'ОСЕНЕЦ'}
src, out = sys.argv[1], sys.argv[2]
sheets = dict(read(src))
rows = sheets['Всички почвени типове']
head = [str(h).strip() for h in rows[0]]
need = ['База', 'Обработваемо поле (латиница)', 'Площ БЗС (ха)', '1. Тип почва (БГ)', '2. Механичен състав', '3. Дълбочина на почвен профил',
        'Оригинална мощност (см)', 'FAO код', 'Мощност профил (см)', 'Площ на типа (ха)', 'Дял от БЗС (%)', 'Код почва', 'Наименование (EN)']
assert head[:13] == need, head
data = [(i, (r + [None] * 13)[:13]) for i, r in enumerate(rows[1:], start=2) if r and any(r)]
unknown = sorted({r[0] for _, r in data} - set(BASES))
assert not unknown, f'непознати бази: {unknown}'

types = {}
for _, r in data:
    t = (r[11], r[3], r[12], r[7], r[4], r[5], r[6])
    if r[11] in types and types[r[11]] != t:
        raise SystemExit(f'код {r[11]} има повече от една комбинация: {types[r[11]]} / {t}')
    types[r[11]] = t

NORM = "regexp_replace(regexp_replace(regexp_replace(lower(btrim({x})), '[‐-―−]', '-', 'g'), '\\s*-\\s*', '-', 'g'), '\\s+', ' ', 'g')"
L = []
w = L.append
w('-- ГЕНЕРИРАН ФАЙЛ – не се редактира ръчно. Източник: %s (лист „Всички почвени типове“, %d реда; %d типа почви).' % (src.split('/')[-1], len(data), len(types)))
w('-- Пуска се само чрез import_soil_dry.sql (ROLLBACK) или import_soil_apply.sql (COMMIT).')
w('')
w('create temp table _types (soil_code int, name_bg text, name_en text, fao_code text, texture text, depth text, thickness text) on commit drop;')
w('insert into _types values')
w(',\n'.join('  (' + ', '.join(q(v) for v in t) + ')' for t in sorted(types.values(), key=lambda x: x[0])) + ';')
w('-- всички редове от файла с показателите на типа – за проверката „един код = една комбинация“')
w('create temp table _type_rows (line int, soil_code int, name_bg text, name_en text, fao_code text, texture text, depth text, thickness text) on commit drop;')
w('insert into _type_rows values')
w(',\n'.join('  (' + ', '.join(q(v) for v in (i, r[11], r[3], r[12], r[7], r[4], r[5], r[6])) + ')' for i, r in data) + ';')
w('create temp table _rows (line int, base text, wf_name text, wf_area_ha numeric, soil_code int, area_ha numeric, share_pct numeric) on commit drop;')
w('insert into _rows values')
w(',\n'.join('  (' + ', '.join(q(v) for v in (i, BASES[r[0]], str(r[1]).strip(), r[2], r[11], r[9], r[10])) + ')' for i, r in data) + ';')
w('')
w('-- ---------- типове почви (нови се добавят; съществуващите не се пипат – различията са в отчета) ----------')
w('insert into public.soil_type (soil_code, name_bg, name_en, fao_code, texture_class_id, depth_class_id, thickness_raw)')
w('select t.soil_code, t.name_bg, t.name_en, t.fao_code, tc.texture_class_id, dc.depth_class_id, t.thickness')
w('  from _types t')
w('  join public.soil_texture_class tc on tc.name_bg = t.texture')
w('  join public.soil_depth_class dc on dc.name_bg = t.depth')
w('on conflict (soil_code) do nothing;')
w('')
w('-- ---------- свързване с обработваемите полета ----------')
w('create temp table _wf on commit drop as')
w('select wf.work_field_id, wf.name, %s as k,' % NORM.format(x='wf.name'))
w('       coalesce((select array_agg(distinct upper(btrim(fb.name))) from public.field f join public.farm_base fb on fb.farm_base_id = f.current_farm_base_id')
w("                  where f.work_field_id = wf.work_field_id), '{}') as bases")
w('  from public.work_field wf;')
w('create temp table _match on commit drop as')
w('select m.base, m.wf_name,')
w('       (select count(*) from _wf w where w.k = m.k) as n_name,')
w('       (select count(*) from _wf w where w.k = m.k and m.base = any(w.bases)) as n_name_base,')
w('       (select min(w.work_field_id::text)::uuid from _wf w where w.k = m.k and m.base = any(w.bases)) as work_field_id')
w('  from (select distinct base, wf_name, %s as k from _rows) m;' % NORM.format(x='wf_name'))
w("update _match set work_field_id = null where n_name_base <> 1;")
w('')
w('-- ---------- запис ----------')
w('delete from public.work_field_soil;')
w('insert into public.work_field_soil (work_field_id, soil_type_id, area_ha, share_pct)')
w('select m.work_field_id, st.soil_type_id, r.area_ha, r.share_pct')
w('  from _rows r join _match m on m.base = r.base and m.wf_name = r.wf_name')
w('  join public.soil_type st on st.soil_code = r.soil_code')
w(' where m.work_field_id is not null;')
w('-- смесено: повече от един тип по картата (за всички обработваеми полета)')
w('update public.work_field wf set soil_is_mixed = coalesce((select count(*) > 1 from public.work_field_soil s where s.work_field_id = wf.work_field_id), false)')
w(' where wf.soil_is_mixed is distinct from coalesce((select count(*) > 1 from public.work_field_soil s where s.work_field_id = wf.work_field_id), false);')
w('-- работни стойности от картата; ръчно коригираните (soil_edited_at) не се пипат')
w('update public.work_field wf')
w('   set soil_type_id = v.map_soil_type_id, mechanical_composition_id = v.map_mechanical_composition_id, soil_depth_id = v.map_soil_depth_id')
w('  from public.v_work_field_soil v')
w(' where v.work_field_id = wf.work_field_id and v.has_map and wf.soil_edited_at is null')
w('   and (wf.soil_type_id, wf.mechanical_composition_id, wf.soil_depth_id)')
w('       is distinct from (v.map_soil_type_id, v.map_mechanical_composition_id, v.map_soil_depth_id);')
w('')
w('-- ---------- отчет ----------')
w("\\echo ''")
w("\\echo '== 0. Проверка: всеки код почва има една комбинация от показатели (тип, EN, FAO, механичен състав, дълбочина, мощност)'")
w("""select count(distinct soil_code) as "кодове във файла",
       count(distinct (soil_code, name_bg, name_en, fao_code, texture, depth, thickness)) as "комбинации",
       (select count(*) from (select soil_code from _type_rows group by 1 having count(distinct (name_bg, name_en, fao_code, texture, depth, thickness)) > 1) x) as "кодове с >1 комбинация"
  from _type_rows;""")
w("\\echo '== 1. Типове почви: във файла / в номенклатурата; различия при вече съществуващ код'")
w("""select (select count(*) from _types) as "във файла", (select count(*) from public.soil_type) as "в номенклатурата",
       (select count(*) from _types t where not exists (select 1 from public.soil_type s where s.soil_code = t.soil_code)) as "без превод (не са добавени)";""")
w("""select t.soil_code as "код", t.name_bg as "във файла", s.name_bg as "в номенклатурата", t.texture || ' / ' || t.depth as "файл: състав / дълбочина",
       tc.name_bg || ' / ' || dc.name_bg as "номенклатура"
  from _types t join public.soil_type s on s.soil_code = t.soil_code
  join public.soil_texture_class tc on tc.texture_class_id = s.texture_class_id join public.soil_depth_class dc on dc.depth_class_id = s.depth_class_id
 where (t.name_bg, t.texture, t.depth) is distinct from (s.name_bg, tc.name_bg, dc.name_bg);""")
w("\\echo '== 2. Обработваеми полета от файла'")
w("""select count(*) as "във файла", count(*) filter (where work_field_id is not null) as "свързани (име + база)",
       count(*) filter (where n_name = 0) as "няма такова име", count(*) filter (where n_name > 0 and n_name_base = 0) as "името е, базата не",
       count(*) filter (where n_name_base > 1) as "повече от едно" from _match;""")
w("""select m.base as "база", count(*) as "във файла", count(*) filter (where m.work_field_id is not null) as "свързани" from _match m group by 1 order by 1;""")
w("\\echo '== 3. Несвързани обработваеми полета от файла'")
w("""select m.base as "база", m.wf_name as "обработваемо поле (файл)",
       case when m.n_name = 0 then 'няма такова име'
            when m.n_name_base = 0 then 'името е, базата не (в Supabase: ' || coalesce((select string_agg(array_to_string(w.bases, ', '), ' / ') from _wf w where w.k = %s), '—') || ')'
            else 'повече от едно' end as "причина"
  from _match m where m.work_field_id is null order by 1, 2;""" % NORM.format(x='m.wf_name'))
w("\\echo '== 4. БЗС (текущ сезон) – стойност през обработваемото поле, по бази'")
w("""select coalesce(fb.name, '— без база') as "база", count(*) as "БЗС",
       count(*) filter (where v.has_map) as "със стойност",
       count(*) filter (where f.work_field_id is null) as "без обр. поле",
       count(*) filter (where f.work_field_id is not null and not coalesce(v.has_map, false)) as "обр. поле без данни"
  from public.field f
  join public.season se on se.is_current
  join public.field_crop_year y on y.field_id = f.field_id and y.season_id = se.season_id
  left join public.farm_base fb on fb.farm_base_id = f.current_farm_base_id
  left join public.v_work_field_soil v on v.work_field_id = f.work_field_id
 group by rollup(1) order by 1 nulls last;""")
w("\\echo '== 5. БЗС без стойност (по бази; Търговище – отделно най-отдолу)'")
w("""select case when upper(coalesce(fb.name, '')) like 'ТЪРГОВИЩЕ%%' then 'ТЪРГОВИЩЕ' else coalesce(fb.name, '— без база') end as "база",
       y.field_name as "БЗС", coalesce(wf.name, '—') as "обработваемо поле",
       case when f.work_field_id is null then 'няма обработваемо поле' else 'няма данни в картата' end as "причина"
  from public.field f
  join public.season se on se.is_current
  join public.field_crop_year y on y.field_id = f.field_id and y.season_id = se.season_id
  left join public.farm_base fb on fb.farm_base_id = f.current_farm_base_id
  left join public.work_field wf on wf.work_field_id = f.work_field_id
  left join public.v_work_field_soil v on v.work_field_id = f.work_field_id
 where not coalesce(v.has_map, false)
 order by (case when upper(coalesce(fb.name, '')) like 'ТЪРГОВИЩЕ%%' then 1 else 0 end), 1, 2;""")
w("\\echo '== 6. Разпределение по обработваеми полета (работни стойности)'")
w("""select coalesce(mechanical_composition, '—') as "механичен състав", coalesce(soil_depth, '—') as "дълбочина",
       count(*) as "обр. полета", count(*) filter (where soil_is_mixed) as "от тях смесени"
  from public.v_work_field_soil where has_map group by 1, 2 order by 1, 2;""")
w('')
open(out, 'w', encoding='utf-8').write('\n'.join(L).replace('%%', '%') + '\n')
print('ok', len(data), 'реда,', len(types), 'типа')
