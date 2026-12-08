"""Excel шаблон за презастъпването (презастъпването) по обработваеми полета – от живата база (само четене).

Употреба (от корена на проекта; паролата е SUPABASE_DB_PASSWORD от .env.local):
  PGPASSWORD=... python3 -I scripts/gen_overlap_template.py import/preraz_obrabotvaemi_poleta.xlsx
Проба преди миграция 20261208120000_work_field_overlap (зарежда я временно в транзакция и прави ROLLBACK):
  PGPASSWORD=... python3 -I scripts/gen_overlap_template.py <файл.xlsx> --with-pending-migration

Лист „Презастъпване“: Обработваемо поле (латиница) | База | Землище | Площ, дка | БЗС | % Презастъпване слети | % Презастъпване редови.
Ключ при импорта е само името на обработваемото поле; База, Землище, Площ и БЗС са за справка (импортът ги игнорира).
База, БЗС и Площ са за текущия сезон (v_planting_context / v_work_field_season); Землище – от БЗС в полето.
Генерираният файл съдържа данни и не се комитва (import/ и *.xlsx са в .gitignore).
"""
import csv, io, os, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import xlsxlite as X

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIGRATION = 'supabase/migrations/20261208120000_work_field_overlap.sql'
SHEET = 'Презастъпване'
HEAD = ['Обработваемо поле (латиница)', 'База', 'Землище', 'Площ, дка', 'БЗС', '% Презастъпване слети', '% Презастъпване редови']

QUERY = """
copy (
  with s as (select season_id, label from public.season where is_current)
  select w.name,
         (select string_agg(distinct x.farm_base_name, ', ' order by x.farm_base_name)
            from public.v_planting_context x join public.field f on f.field_id = x.field_id
           where f.work_field_id = w.work_field_id and x.season_id = s.season_id and x.role = 'main') as bases,
         (select string_agg(distinct st.name, ', ' order by st.name)
            from public.field f join public.settlement st on st.settlement_id = f.settlement_id
           where f.work_field_id = w.work_field_id) as settlements,
         ws.bzs_area_da,
         (select string_agg(e->>'field_name', ', ' order by e->>'field_name') from jsonb_array_elements(ws.bzs) e) as bzs,
         w.overlap_solid_pct, w.overlap_row_pct, s.label as season
    from public.work_field w
   cross join s
    left join public.v_work_field_season ws on ws.work_field_id = w.work_field_id and ws.season_id = s.season_id
   order by 2 nulls last, w.name
) to stdout with (format csv, header true);
"""


def fetch(with_migration):
    url = open(os.path.join(ROOT, 'supabase/.temp/pooler-url')).read().strip()
    if not os.environ.get('PGPASSWORD'):
        sys.exit('Липсва PGPASSWORD (SUPABASE_DB_PASSWORD от .env.local).')
    sql = '\\set ON_ERROR_STOP on\nbegin;\nset transaction read only;\n' if not with_migration else '\\set ON_ERROR_STOP on\nbegin;\n'
    if with_migration:
        sql += f"\\ir {os.path.join(ROOT, MIGRATION)}\n"
    sql += QUERY + 'rollback;\n'
    r = subprocess.run(['psql', '-X', '-q', url], input=sql, capture_output=True, text=True)
    if r.returncode != 0:
        sys.exit('psql: ' + r.stderr.strip())
    rows = list(csv.DictReader(io.StringIO(r.stdout)))
    if not rows:
        sys.exit('Няма обработваеми полета (или няма текущ сезон).')
    return rows


def num(v):
    if v in (None, ''):
        return None
    f = float(v)
    return int(f) if f.is_integer() else f


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if len(args) != 1:
        sys.exit(__doc__)
    out = args[0]
    rows = fetch('--with-pending-migration' in sys.argv)
    season = rows[0]['season']

    data = [[(h, X.INPUT_HEADER if i >= 5 else X.HEADER) for i, h in enumerate(HEAD)]]
    for r in rows:
        area = num(r['bzs_area_da'])
        data.append([r['name'], r['bases'] or None, r['settlements'] or None, (area, X.NUM2) if area is not None else None,
                     (r['bzs'] or None, X.WRAP) if r['bzs'] else None,
                     (num(r['overlap_solid_pct']), X.INPUT), (num(r['overlap_row_pct']), X.INPUT)])
    n = len(data)
    msg = 'Стойността трябва да е число между 0 и 50 (десетична запетая). Празно = без промяна.'
    pre = {
        'rows': data, 'widths': [30, 18, 26, 11, 40, 14, 14], 'freeze_rows': 1, 'autofilter': True,
        'validations': [X.decimal_validation(f'F2:G{n}', 0, 50, '% Презастъпване', msg)],
    }

    filled = sum(1 for r in rows if r['overlap_solid_pct'] or r['overlap_row_pct'])
    ins = [[('Презастъпване по обработваеми полета – указания', X.HEADER)], [],
           [(f'Сезон за База, Площ и БЗС: {season}. Обработваеми полета: {len(rows)}; с попълнен % към момента: {filled}.', X.WRAP)], [],
           [('Какво се попълва', X.HEADER)],
           [('• Само двете жълти колони в листа „Презастъпване“: „% Презастъпване слети“ и „% Презастъпване редови“.', X.WRAP)],
           [('• Слети култури: пшеница, ечемик, рапица. Редови култури: слънчоглед, царевица, сорго.', X.WRAP)],
           [('• Стойности от 0 до 50 (%). Десетична запетая, напр. 2,5. Знакът % не се пише.', X.WRAP)],
           [('• Празна клетка = без промяна (остава сегашната стойност; ако няма – важи стойността по подразбиране на културата).', X.WRAP)],
           [('• 0 = нула презастъпване (валидна стойност, не е същото като празно).', X.WRAP)],
           [('• Попълнете и двата процента за всяко поле, което обработвате – при импорта се показват полетата с попълнен само единия.', X.WRAP)],
           [], [('Какво не се пипа', X.HEADER)],
           [('• Колоната „Обработваемо поле (латиница)“ е ключът – не я променяйте, не добавяйте и не трийте редове.', X.WRAP)],
           [('• „База“, „Землище“, „Площ, дка“ и „БЗС“ са само за ориентация – при импорта не се четат.', X.WRAP)],
           [('• Не преименувайте листа „Презастъпване“ и заглавията на колоните.', X.WRAP)],
           [], [('Как се ползва', X.HEADER)],
           [('При планиране на семена за всяко БЗС се взима процентът на обработваемото поле според културата (слята или редова). '
             'Ръчно зададен процент на реда в „Планиране семена“ е с предимство.', X.WRAP)]]
    X.write(out, [(SHEET, pre), ('Инструкции', {'rows': ins, 'widths': [110]})])
    print(f'Записан: {out} – {len(rows)} обработваеми полета (сезон {season}), с попълнен %: {filled}.')


if __name__ == '__main__':
    main()
