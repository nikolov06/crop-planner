"""Четене на xlsx без външни библиотеки (само стандартната библиотека) и SQL литерали. Ползва се от генераторите за внос."""
import zipfile, re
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


# ---------- Запис на xlsx (само стандартната библиотека) ----------
# Стилове (индекс в cellXfs): 0 обикновен, 1 заглавие (удебелено, сиво, пренасяне), 2 число 0.00,
# 3 текст с пренасяне, 4 клетка за попълване (жълто), 5 заглавие на колона за попълване (удебелено, жълто).
_STYLES = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="0.00"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE7E6E6"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="0" xfId="0" applyFill="1"/>
<xf numFmtId="0" fontId="1" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>
</cellXfs>
</styleSheet>'''
HEADER, NUM2, WRAP, INPUT, INPUT_HEADER = 1, 2, 3, 4, 5


def _ref(c, r):
    s = ''
    c += 1
    while c:
        c, m = divmod(c - 1, 26)
        s = chr(65 + m) + s
    return f'{s}{r + 1}'


def _esc(s):
    return str(s).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')


def _sheet_xml(sh):
    """sh: dict(rows=[[value | (value, style)]], widths=[...], freeze_rows=int, autofilter=bool, validations=[xml])"""
    rows = sh['rows']
    out = ['<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
           '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">']
    if sh.get('freeze_rows'):
        n = sh['freeze_rows']
        out.append(f'<sheetViews><sheetView workbookViewId="0"><pane ySplit="{n}" topLeftCell="A{n + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>')
    if sh.get('widths'):
        out.append('<cols>' + ''.join(f'<col min="{i + 1}" max="{i + 1}" width="{w}" customWidth="1"/>' for i, w in enumerate(sh['widths'])) + '</cols>')
    out.append('<sheetData>')
    for r, row in enumerate(rows):
        cells = []
        for c, cell in enumerate(row):
            v, st = cell if isinstance(cell, tuple) else (cell, 0)
            a = f' s="{st}"' if st else ''
            if v is None or v == '':
                if st: cells.append(f'<c r="{_ref(c, r)}"{a}/>')
            elif isinstance(v, bool):
                cells.append(f'<c r="{_ref(c, r)}" t="b"{a}><v>{int(v)}</v></c>')
            elif isinstance(v, (int, float)):
                cells.append(f'<c r="{_ref(c, r)}"{a}><v>{v!r}</v></c>')
            else:
                cells.append(f'<c r="{_ref(c, r)}" t="inlineStr"{a}><is><t xml:space="preserve">{_esc(v)}</t></is></c>')
        out.append(f'<row r="{r + 1}">' + ''.join(cells) + '</row>')
    out.append('</sheetData>')
    if sh.get('autofilter') and rows:
        out.append(f'<autoFilter ref="A1:{_ref(len(rows[0]) - 1, len(rows) - 1)}"/>')
    if sh.get('validations'):
        out.append(f'<dataValidations count="{len(sh["validations"])}">' + ''.join(sh['validations']) + '</dataValidations>')
    out.append('</worksheet>')
    return '\n'.join(out)


def decimal_validation(sqref, lo, hi, title, msg):
    """Проверка в Excel: десетично число между lo и hi (празно е позволено)."""
    return (f'<dataValidation type="decimal" operator="between" allowBlank="1" showErrorMessage="1" '
            f'errorTitle="{_esc(title)}" error="{_esc(msg)}" sqref="{sqref}"><formula1>{lo}</formula1><formula2>{hi}</formula2></dataValidation>')


def write(path, sheets):
    """sheets: [(име, dict за _sheet_xml)] – записва xlsx файл."""
    import zipfile as _z
    n = len(sheets)
    ct = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
          '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
          '<Default Extension="xml" ContentType="application/xml"/>'
          '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
          '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
          + ''.join(f'<Override PartName="/xl/worksheets/sheet{i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' for i in range(n))
          + '</Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            '</Relationships>')
    wb = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
          + ''.join(f'<sheet name="{_esc(name)}" sheetId="{i + 1}" r:id="rId{i + 1}"/>' for i, (name, _) in enumerate(sheets))
          + '</sheets>')
    af = [(i, sh) for i, (_, sh) in enumerate(sheets) if sh.get('autofilter') and sh['rows']]
    if af:
        wb += '<definedNames>' + ''.join(
            f'<definedName name="_xlnm._FilterDatabase" localSheetId="{i}" hidden="1">\'{_esc(sheets[i][0])}\'!$A$1:${_ref(len(sh["rows"][0]) - 1, 0)[:-1]}${len(sh["rows"])}</definedName>'
            for i, sh in af) + '</definedNames>'
    wb += '</workbook>'
    wbrels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
              '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
              + ''.join(f'<Relationship Id="rId{i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i + 1}.xml"/>' for i in range(n))
              + f'<Relationship Id="rId{n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
              '</Relationships>')
    with _z.ZipFile(path, 'w', _z.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', ct)
        z.writestr('_rels/.rels', rels)
        z.writestr('xl/workbook.xml', wb)
        z.writestr('xl/_rels/workbook.xml.rels', wbrels)
        z.writestr('xl/styles.xml', _STYLES)
        for i, (_, sh) in enumerate(sheets):
            z.writestr(f'xl/worksheets/sheet{i + 1}.xml', _sheet_xml(sh))
