"""Генерира import/import_soil_table_load.sql от таблицата „Почви по полета“ (xlsx, само четене).

Употреба (от корена на проекта):
  python3 -I scripts/gen_soil_table.py ~/Downloads/Pochvi_po_obrabotvaemi_poleta_v11.xlsx import/import_soil_table_load.sql
След това: import/import_soil_table_dry.sql (ROLLBACK), после _apply.sql. Генерираният файл съдържа данните и не се комитва.

Свързване (без fuzzy): 1) името съвпада с обработваемо поле; 2) името е транслитерацията на текущо БЗС →
обработваемото поле на БЗС. Стойностите се записват в обработваемото поле; БЗС ги взима оттам.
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


src, out = sys.argv[1], sys.argv[2]
rows = read(src)[0][1]
head, data = rows[0], rows[1:]
assert [str(h).strip() for h in head[:4]] == ['Обработваемо поле (латиница)', 'Структура на почвата (текстура)', 'Почвен хоризонт / профил (см)', 'Тип почва по БГ класификация'], head
vals = []
for i, r in enumerate(data, start=2):
    r = (r + [None] * 4)[:4]
    if not r[0]:
        continue
    vals.append((i, str(r[0]).strip(), (r[1] or '').strip() or None, (str(r[2]).strip() if r[2] is not None else '') or None, (r[3] or '').strip() or None))

KEY = "regexp_replace(regexp_replace(upper(btrim({x})), '\\s*-\\s*', '-', 'g'), '\\s+', ' ', 'g')"
L = []
w = L.append
w('-- ГЕНЕРИРАН ФАЙЛ – не се редактира ръчно. Източник: %s (лист „Почви по полета“, %d реда).' % (src.split('/')[-1], len(vals)))
w('-- Пуска се само чрез import_soil_table_dry.sql (ROLLBACK) или import_soil_table_apply.sql (COMMIT).')
w('')
w('create temp table _tbl (line int, name text, texture text, profile text, soil_type text) on commit drop;')
w('insert into _tbl values')
w(',\n'.join('  (' + ', '.join(q(v) for v in r) + ')' for r in vals) + ';')
w('')
w('-- транслитерация на име на БЗС (както в таблицата: Ж=ZH, Ц=TS, Ч=CH, Ш=SH, Щ=SHT, Ъ=A, Ь=Y, Ю=YU, Я=YA, Й=Y, Х=H)')
w("""create function pg_temp.bg_lat(s text) returns text language sql immutable as $$
  select translate(
    replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(upper(s),
      'Щ', 'SHT'), 'Ж', 'ZH'), 'Ц', 'TS'), 'Ч', 'CH'), 'Ш', 'SH'), 'Ю', 'YU'), 'Я', 'YA'), 'Ъ', 'A'), 'Ь', 'Y'), 'Й', 'Y'), 'Х', 'H'),
    'АБВГДЕЗИКЛМНОПРСТУФ', 'ABVGDEZIKLMNOPRSTUF')
$$;""")
w('')
w('-- текущите БЗС: обработваемо поле и площ (правно основание, иначе засятата основна)')
w('create temp table _bzs on commit drop as')
w('select f.field_id, f.work_field_id, y.field_name, %s as k,' % KEY.format(x='pg_temp.bg_lat(y.field_name)'))
w("       coalesce(y.legal_area_dka, (select p.planted_area_da from public.field_planting p where p.fcy_id = y.fcy_id and p.role = 'main' limit 1), 0)::numeric as area")
w('  from public.field f')
w('  join public.season s on s.is_current')
w('  join public.field_crop_year y on y.field_id = f.field_id and y.season_id = s.season_id;')
w('create temp table _wf on commit drop as')
w('select wf.work_field_id, wf.name, %s as k,' % KEY.format(x='wf.name'))
w('       coalesce((select sum(b.area) from _bzs b where b.work_field_id = wf.work_field_id), 0) as area')
w('  from public.work_field wf;')
w('')
w('-- връзки: 1) пряко по име на обработваемо поле; 2) през БЗС със същото име → неговото обработваемо поле')
w('create temp table _link on commit drop as')
w("select t.line, t.name, w.work_field_id, 'обработваемо поле' as how, w.area as weight")
w('  from _tbl t join _wf w on w.k = %s;' % KEY.format(x='t.name'))
w('insert into _link')
w("select t.line, t.name, b.work_field_id, 'през БЗС', sum(b.area)")
w('  from _tbl t join _bzs b on b.k = %s' % KEY.format(x='t.name'))
w(' where b.work_field_id is not null and not exists (select 1 from _link l where l.line = t.line)')
w(' group by t.line, t.name, b.work_field_id;')
w('')
w('-- ---------- запис ----------')
w("delete from public.work_field_soil_source where source like 'Пушкаров%';")
w('with v as (')
w('  select l.work_field_id, t.texture, t.profile, t.soil_type, string_agg(t.name, \' + \' order by t.name) as names, sum(l.weight) as weight')
w('    from _link l join _tbl t on t.line = l.line')
w('   where t.texture is not null or t.profile is not null')
w('   group by 1, 2, 3, 4')
w('), tot as (select work_field_id, sum(weight) as total, count(*) as n from v group by 1)')
w('insert into public.work_field_soil_source (work_field_id, source_name, texture_raw, profile_class_raw, soil_type_bg, share_field, soil_area_dka, source)')
w("select v.work_field_id, v.names, v.texture, v.profile, v.soil_type,")
w('       case when t.n = 1 then 1 when t.total > 0 then v.weight / t.total end, v.weight, \'Пушкаров (таблица v11)\'')
w('  from v join tot t on t.work_field_id = v.work_field_id;')
w('')
w('-- работни стойности от доминиращия ред; ръчно коригираните (soil_edited_at) не се пипат')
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
w("\\echo '== 1. Редове в таблицата'")
w("""select count(*) as "редове",
       count(*) filter (where texture is null and profile is null) as "без стойност",
       count(*) filter (where exists (select 1 from _link l where l.line = t.line and l.how = 'обработваемо поле')) as "пряко (обр. поле)",
       count(*) filter (where exists (select 1 from _link l where l.line = t.line and l.how = 'през БЗС')) as "през БЗС",
       count(*) filter (where not exists (select 1 from _link l where l.line = t.line)) as "несвързани",
       count(*) filter (where (select count(distinct l.work_field_id) from _link l where l.line = t.line) > 1) as "към >1 обр. поле"
  from _tbl t;""")
w("\\echo '== 2. Несвързани редове (няма такова обработваемо поле, нито текущо БЗС с това име)'")
w("""select t.line as "ред", t.name as "име в таблицата", coalesce(t.texture, '—') as "текстура", coalesce(t.profile, '—') as "профил"
  from _tbl t where not exists (select 1 from _link l where l.line = t.line) order by t.name;""")
w("\\echo '== 3. Обработваеми полета'")
w("""select (select count(*) from public.work_field) as "общо",
       (select count(*) from public.v_work_field_soil where has_source) as "със стойност",
       (select count(*) from public.v_work_field_soil where has_source and jsonb_array_length(contours) > 1) as "с различни стойности (конфликт)",
       (select count(*) from public.v_work_field_soil where has_source and (dom_mechanical_composition_id is null or dom_horizon_depth_class_id is null)) as "без превод";""")
w("\\echo '== 4. Конфликти: едно обработваемо поле, различни стойности в таблицата (доминира по-голямата площ)'")
w("""select v.work_field_name as "обработваемо поле", e->>'source_name' as "редове в таблицата", e->>'texture_raw' as "текстура", e->>'profile_raw' as "профил",
       round((e->>'share')::numeric * 100) as "дял, %", case when e = v.contours->0 then '← работна' else '' end as " "
  from public.v_work_field_soil v cross join lateral jsonb_array_elements(v.contours) e
 where v.has_source and jsonb_array_length(v.contours) > 1
 order by 1, (e->>'share')::numeric desc;""")
w("\\echo '== 5. БЗС – стойност през обработваемото поле'")
w("""select count(*) as "БЗС (текущ сезон)",
       count(*) filter (where b.work_field_id is null) as "без обработваемо поле",
       count(*) filter (where b.work_field_id is not null and not coalesce(v.has_source, false)) as "обр. поле без стойност",
       count(*) filter (where v.has_source) as "получават стойност"
  from _bzs b left join public.v_work_field_soil v on v.work_field_id = b.work_field_id;""")
w("\\echo '== 6. БЗС без стойност'")
w("""select b.field_name as "БЗС", coalesce(w.name, '—') as "обработваемо поле",
       case when b.work_field_id is null then 'няма обработваемо поле' else 'няма данни' end as "причина"
  from _bzs b left join public.work_field w on w.work_field_id = b.work_field_id
  left join public.v_work_field_soil v on v.work_field_id = b.work_field_id
 where not coalesce(v.has_source, false) order by 3, 1;""")
w("\\echo '== 7. Разпределение (работни стойности)'")
w("""select coalesce(mechanical_composition, '—') as "механичен състав", coalesce(horizon_depth_class, '—') as "дълбочина", count(*) as "обр. полета"
  from public.v_work_field_soil where has_source group by 1, 2 order by 1, 2;""")
w('')
open(out, 'w', encoding='utf-8').write('\n'.join(L) + '\n')
print('ok', len(vals))
