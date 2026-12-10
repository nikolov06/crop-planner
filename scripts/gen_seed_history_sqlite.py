"""Генерира import/import_seed_history_sqlite_load.sql от SQLite базата за анализи (само четене): сортове 2022/23–2024/25.

Употреба (от корена на проекта):
  python3 -I scripts/gen_seed_history_sqlite.py ~/Downloads/agro_analytics_corrected_v11.sqlite import/import_seed_history_sqlite_load.sql
След това: import/import_seed_history_sqlite_dry.sql (ROLLBACK), после import/import_seed_history_sqlite_apply.sql.
Генерираният файл съдържа само данните (временна таблица _h); логиката е в scripts/seed_history_sqlite_logic.sql. Не се комитва.
"""
import sqlite3, sys

src, out = sys.argv[1], sys.argv[2]
con = sqlite3.connect('file:%s?mode=ro' % src, uri=True)
rows = con.execute("""
  select row_id, cast(substr(season, 6, 4) as int), base, field, crop, variety, reproduction, area_dka
    from field_history
   where season in ('2022/2023', '2023/2024', '2024/2025')
   order by row_id""").fetchall()


def q(v):
    if v is None:
        return 'null'
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


L = ['-- ГЕНЕРИРАН ФАЙЛ – не се редактира ръчно. Пуска се само чрез import_seed_history_sqlite_dry.sql / _apply.sql.',
     '-- Източник: %s, field_history (%d реда)' % (src.rsplit('/', 1)[-1], len(rows)),
     'create temp table _h (rn int, ye int, base text, bzs text, crop text, variety text, repro text, area_dka numeric) on commit drop;',
     'insert into _h values\n' + ',\n'.join('(%s)' % ', '.join(q(x) for x in r) for r in rows) + ';']
open(out, 'w', encoding='utf-8').write('\n'.join(L) + '\n')
print('%s: %d реда' % (out, len(rows)))
