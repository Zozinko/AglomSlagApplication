"""Targeted REF-06 checks, independent of the full API runner.

Uses an existing soft-migrator image offline for the actual C# reader oracle,
then Node with a Python XML adapter. Native browser smoke is a separate CUA check.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile
import zipfile
import xml.etree.ElementTree as ET

parser = argparse.ArgumentParser()
parser.add_argument("--node", default="node")
parser.add_argument("--image", default="soft-migrator")
args = parser.parse_args()
repo = Path(__file__).resolve().parents[2]
fixture = repo / "tests/fixtures/ref03/monthly-control.xlsx"
ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
q = lambda name: "{" + ns + "}" + name
with zipfile.ZipFile(fixture) as archive:
    original = {name: archive.read(name) for name in archive.namelist()}

def cell_change(address, *, value=None, formula=False, kind=None, label=None):
    def mutate(parts):
        part = "xl/worksheets/sheet5.xml"
        xml = ET.fromstring(parts[part])
        cell = xml.find(f".//{q('c')}[@r='{address}']")
        if cell is None:
            row_number = ''.join(c for c in address if c.isdigit())
            row = xml.find(f".//{q('row')}[@r='{row_number}']")
            cell = ET.SubElement(row, q('c'), {"r": address})
        for child in list(cell):
            cell.remove(child)
        if kind:
            cell.set('t', kind)
        else:
            cell.attrib.pop('t', None)
        if formula:
            ET.SubElement(cell, q('f')).text = '1+1'
        if label is not None:
            cell.set('t', 'inlineStr')
            ET.SubElement(ET.SubElement(cell, q('is')), q('t')).text = label
        elif value is not None:
            ET.SubElement(cell, q('v')).text = str(value)
        parts[part] = ET.tostring(xml, encoding='utf-8', xml_declaration=True)
    return mutate

def external(parts):
    path = 'xl/_rels/workbook.xml.rels'
    xml = ET.fromstring(parts[path])
    for relation in xml:
        if 'sheet5.xml' in relation.attrib.get('Target', ''):
            relation.set('TargetMode', 'External')
    parts[path] = ET.tostring(xml)

def dtd(parts):
    parts['xl/workbook.xml'] = parts['xl/workbook.xml'].replace(b'?>', b'?><!DOCTYPE workbook [<!ENTITY test "x">]>', 1)

cases = [(f"{month}-{proxy}", month, proxy, None) for month in ['2008-01', '2025-11', '2026-06'] for proxy in [False, True]]
cases += [(name, '2008-01', proxy, mutation) for name, proxy, mutation in [
    ('missing-cache', True, cell_change('E50', formula=True)),
    ('excel-error', True, cell_change('E20', value='#VALUE!', kind='e')),
    ('partial-proxy', True, cell_change('E293', value=20)),
    ('broken-proxy-cache', True, cell_change('E293', formula=True)),
    ('ore-total-mismatch', True, cell_change('E552', value=9999)),
    ('proxy-total-mismatch', True, cell_change('E550', value=1)),
    ('numeric-string', True, cell_change('E8', value='306', kind='str')),
    ('negative', True, cell_change('E8', value=-1)),
    ('missing-scalar', False, cell_change('E13')),
    ('zero-scalar', False, cell_change('E13', value=0)),
    ('template-label', True, cell_change('A8', label='Неверная подпись')),
    ('duplicate-month', True, cell_change('F5', value='2008-01', kind='str')),
    ('reserve', True, cell_change('E44', value=1)),
    ('external', True, external),
    ('dtd', True, dtd),
    ('malformed-xml', True, lambda parts: parts.__setitem__('xl/workbook.xml', b'<broken>')),
]]

with tempfile.TemporaryDirectory(prefix='aglom-ref06-') as temporary:
    directory = Path(temporary)
    requests = []
    for name, month, proxy, mutation in cases:
        path = directory / (name + '.xlsx')
        if mutation is None:
            path.write_bytes(fixture.read_bytes())
        else:
            parts = dict(original)
            mutation(parts)
            with zipfile.ZipFile(path, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
                for part, contents in parts.items():
                    archive.writestr(part, contents)
        requests.append({"id": name, "path": '/cases/' + path.name, "period": month, "proxy": proxy})
    build = ('dotnet build tests/frontend/BackendPreviewProbe/BackendPreviewProbe.csproj '
             '--artifacts-path /tmp/frontend-probe --ignore-failed-sources --disable-build-servers '
             '-m:1 --nologo -p:NuGetAudit=false >/tmp/frontend-build.log 2>&1 '
             '|| { cat /tmp/frontend-build.log >&2; exit 1; }; '
             'dotnet /tmp/frontend-probe/bin/BackendPreviewProbe/debug/BackendPreviewProbe.dll')
    command = ['docker', 'run', '--rm', '-i', '--network', 'none',
               '--mount', f'type=bind,src={repo},dst=/repo,readonly',
               '--mount', f'type=bind,src={directory},dst=/cases,readonly',
               '--workdir', '/repo', '--entrypoint', '/bin/sh', args.image, '-c', build]
    result = subprocess.run(command, input=json.dumps(requests), text=True, capture_output=True, timeout=180)
    if result.returncode:
        raise SystemExit(result.stderr or 'Backend oracle failed')
    oracle = json.loads(result.stdout)
    for item, request in zip(oracle['cases'], requests):
        item.update({"path": str(directory / (item['id'] + '.xlsx')), "period": request['period'], "proxy": request['proxy']})
    target = directory / 'oracle.json'
    target.write_text(json.dumps(oracle), encoding='utf-8')
    environment = dict(os.environ, FRONTEND_ORACLE_JSON=str(target))
    result = subprocess.run([args.node, '--experimental-strip-types', '--test', '--test-concurrency=1', '--test-reporter=spec',
                             'tests/frontend/workspace.test.mjs', 'tests/frontend/preview.test.mjs',
                             'tests/frontend/import-examples.test.mjs', 'tests/frontend/react-import.test.mjs'], cwd=repo, env=environment)
    raise SystemExit(result.returncode)
