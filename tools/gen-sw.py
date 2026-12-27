#!/usr/bin/env python3
"""Pree Khata — writes sw.js from index.html (run after every build bump: python3 tools/gen-sw.py).
The app worker stores exactly the files index.html loads, for this build only."""
import re, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
html = (root / 'index.html').read_text()
build = re.search(r"PK_BUILD = '(\d+)'", (root / 'pk-build.js').read_text()).group(1)
refs = re.findall(r'(?:src|href)="([^"#]+)"', html)
shell = ['./']
for r in refs:
    if r.startswith(('http:', 'https:', '//', 'data:', 'mailto:')): continue
    path = r.split('?')[0]
    if not (root / path).is_file(): continue
    if r not in shell: shell.append(r)
for extra in ['offline.html', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-192.png', 'icons/icon-maskable-512.png', 'icons/badge-96.png']:
    if (root / extra).is_file() and extra not in shell: shell.append(extra)
tpl = (root / 'tools' / 'sw.template.js').read_text()
out = tpl.replace("'__BUILD__'", repr(build)).replace('__SHELL__', ',\n  '.join(repr(s) for s in shell))
(root / 'sw.js').write_text(out)
print(f'sw.js: build {build}, {len(shell)} files')
