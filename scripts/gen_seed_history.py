"""Генерира import/import_seed_history_load.sql от два експорта на AgroVIR (xlsx, само четене).

Употреба (от корена на проекта):
  python3 -I scripts/gen_seed_history.py "<Управление на блокове (БЗС-та).xlsx>" "<Доходност по блокове.xlsx>" import/import_seed_history_load.sql
След това: import/import_seed_history_dry.sql (ROLLBACK), после import/import_seed_history_apply.sql.
Генерираният файл съдържа само данните (временни таблици _m и _y); логиката е в scripts/seed_history_logic.sql.
Генерираният файл съдържа данни и не се комитва.
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from xlsxlite import read, q  # noqa: E402

mgmt_path, yield_path, out = sys.argv[1], sys.argv[2], sys.argv[3]

MGMT_HEAD = ['Бзс', 'Фирма/партньор', 'Стопанска база', 'Обработка на почвата/особеност', 'Землище', 'Потенциал',
             'Обработваема площ (ha)', 'Култура', 'Сорт', 'Сеитбена норма (m.e./ha)']
YIELD_HEAD = ['Бзс', 'Фирма/партньор', 'Стопанска база', 'Обработваема площ (ha)', 'Ожъната площ (ha)', 'Продукт']


def sheet(path, head):
    rows = read(path)[0][1]
    hi = next(i for i, r in enumerate(rows[:5]) if r and r[0] == head[0])
    got = [str(h).strip() if h is not None else '' for h in rows[hi]]
    assert got[:len(head)] == head, (path, got)
    return got, rows[hi + 1:]


L = []
w = L.append
w('-- ГЕНЕРИРАН ФАЙЛ – не се редактира ръчно. Пуска се само чрез import_seed_history_dry.sql / _apply.sql.')

# ---- Управление на блокове: БЗС, база, площ, култура, сорт, норма ----
head, rows = sheet(mgmt_path, MGMT_HEAD)
data = []
for i, r in enumerate(rows, start=1):
    r = (r + [None] * 15)[:15]
    if not r[0] or not r[7]:
        continue  # заглавия на групи (само база) и празни редове
    data.append((i, r[0], r[1], r[2], r[6], r[7], r[8], r[9]))
w('-- Източник 1: %s (%d реда с култура)' % (os.path.basename(mgmt_path), len(data)))
w('create temp table _m (rn int, bzs text, company text, base text, ha numeric, crop text, variety text, rate numeric) on commit drop;')
w('insert into _m values\n' + ',\n'.join('(%s)' % ', '.join(q(x) for x in d) for d in data) + ';')  # един INSERT – една заявка по мрежата

# ---- Доходност по блокове: добив, приход, маржинален доход ----
head, rows = sheet(yield_path, YIELD_HEAD)
ix = {h: k for k, h in reversed(list(enumerate(head)))}  # първото срещане на името
need = ['Бзс', 'Стопанска база', 'Обработваема площ (ha)', 'Ожъната площ (ha)', 'Продукт', 'Вид', 'Тип добив',
        'Количество (т)', 'Добив (т)', 'Приход (EUR)', 'Маржинален доход (EUR)']
missing = [h for h in need if h not in ix]
assert not missing, missing
ydata = []
for i, r in enumerate(rows, start=1):
    if not r or not r[0]:
        continue
    r = r + [None] * (len(head) - len(r))
    ydata.append((i,) + tuple(r[ix[h]] for h in need))
w('-- Източник 2: %s (%d реда)' % (os.path.basename(yield_path), len(ydata)))
w('create temp table _y (rn int, bzs text, base text, ha numeric, harv_ha numeric, product text, kind text, ytype text, '
  'qty_t numeric, yld_t_ha numeric, revenue_eur numeric, margin_eur numeric) on commit drop;')
w('insert into _y values\n' + ',\n'.join('(%s)' % ', '.join(q(x) for x in d) for d in ydata) + ';')

open(out, 'w', encoding='utf-8').write('\n'.join(L) + '\n')
print('%s: %d реда управление, %d реда доходност' % (out, len(data), len(ydata)))
