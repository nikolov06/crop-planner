"""Генерира import/import_overlap_load.sql от попълнения шаблон за презастъпването по обработваеми полета (xlsx, само четене).

Употреба (от корена на проекта):
  python3 -I scripts/gen_overlap_import.py <попълнен.xlsx> import/import_overlap_load.sql
След това: import/import_overlap_dry.sql (отчет + ROLLBACK), после – само след изрично „да“ – import/import_overlap_apply.sql.
Генерираният файл съдържа данни и не се комитва.

Чете листа „Презастъпване“ (иначе първия лист), заглавния ред – по „Обработваемо поле“, а колоните за % – по „слет“ и „редов“.
Ключът е само името на обработваемото поле; База, Землище, Площ и БЗС се игнорират.
Стойностите се записват както са (текст) – проверката (число 0–50, десетична запетая) и мачването са в
scripts/overlap_import_logic.sql, за да влязат в отчета на сухата проба.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import xlsxlite as X

SHEET = 'Презастъпване'


def norm_head(h):
    return ' '.join(str(h or '').lower().split())


def raw(v):
    """Стойност от клетка → текст за SQL (числата без шум от плаващата запетая)."""
    if v is None:
        return None
    if isinstance(v, float):
        return ('%.6f' % v).rstrip('0').rstrip('.')
    if isinstance(v, int):
        return str(v)
    s = str(v).strip()
    return s or None


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    src, out = sys.argv[1], sys.argv[2]
    sheets = X.read(src)
    rows = dict(sheets).get(SHEET) or sheets[0][1]
    hi = next((i for i, r in enumerate(rows) if any('обработваемо поле' in norm_head(c) for c in r)), None)
    if hi is None:
        sys.exit('Не намирам заглавен ред с „Обработваемо поле“.')
    head = [norm_head(c) for c in rows[hi]]
    def find(pred, what):
        idx = [i for i, h in enumerate(head) if pred(h)]
        if len(idx) != 1:
            sys.exit(f'Колона „{what}“: намерени {len(idx)} (заглавия: {rows[hi]}).')
        return idx[0]
    c_name = find(lambda h: 'обработваемо поле' in h, 'Обработваемо поле')
    c_solid = find(lambda h: 'слет' in h, '% Презастъпване слети')
    c_row = find(lambda h: 'редов' in h, '% Презастъпване редови')

    vals = []
    for i, r in enumerate(rows[hi + 1:], start=hi + 2):  # номер на реда в Excel
        get = lambda c: r[c] if c < len(r) else None
        name, s, w = raw(get(c_name)), raw(get(c_solid)), raw(get(c_row))
        if name is None and s is None and w is None:
            continue
        vals.append(f'({i}, {X.q(name)}, {X.q(s)}, {X.q(w)})')

    with open(out, 'w', encoding='utf-8') as f:
        f.write(f'-- Генерирано от scripts/gen_overlap_import.py от {os.path.basename(src)} – не се комитва.\n')
        f.write('create temp table _overlap_in (row_no int primary key, name text, solid_raw text, row_raw text) on commit drop;\n')
        if vals:
            f.write('insert into _overlap_in (row_no, name, solid_raw, row_raw) values\n  ' + ',\n  '.join(vals) + ';\n')
    print(f'Записан: {out} – {len(vals)} реда от „{SHEET if SHEET in dict(sheets) else sheets[0][0]}“.')


if __name__ == '__main__':
    main()
