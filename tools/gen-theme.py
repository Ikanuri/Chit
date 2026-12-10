#!/usr/bin/env python3
"""Membuat src/theme.css (variabel tema terang/gelap) dari themes.json dan DESIGN.md milik Telegram Web A.

Di aplikasi aslinya nilai-nilai ini diisi lewat JavaScript saat dijalankan (util/theme.ts). Chit tidak
membawa kode itu, jadi nilai bawaannya diturunkan dari dokumentasi dan berkas tema upstream.

    python3 tools/gen-theme.py /path/ke/telegram-tt
"""
import json
import os
import re
import sys

up = sys.argv[1]
light, dark = {}, {}

with open(os.path.join(up, 'src/styles/themes.json'), encoding='utf-8') as f:
    for k, v in json.load(f).items():
        light[k], dark[k] = v[0], v[1]

tick = lambda s: re.findall(r'`([^`]*)`', s)
with open(os.path.join(up, 'DESIGN.md'), encoding='utf-8') as f:
    md = f.read()
sec = md[md.index('### Directional palette defaults'):md.index('### Shared message surfaces')]
for row in sec.split('\n'):
    cells = [c.strip() for c in row.strip().strip('|').split('|')]
    if len(cells) < 4 or not cells[0].startswith('<a id='):
        continue
    names = [n for n in tick(cells[0]) if n.startswith('--')]
    cols = [re.split(r'<br>', c) for c in cells[1:3]]
    vals = [[tick(x)[0] if tick(x) else None for x in col] for col in cols]
    if len(names) == 2:                       # [masuk, keluar]
        (i_l, i_d), (o_l, o_d) = vals
        for n, l, d in ((names[0], i_l, i_d), (names[1], o_l, o_d)):
            if l is not None and d is not None:
                light[n], dark[n] = l, d

light['--pattern-color'], dark['--pattern-color'] = '#4A8E3A8C', '#48576166'
# Latar pil tanggal/layanan pada wallpaper bawaan (nilai yang dihitung aplikasi asli dari wallpaper)
light['--action-message-bg'], dark['--action-message-bg'] = '#6aa15ad9', '#272727d9'

dump = lambda d: ''.join(f'{k}:{v};' for k, v in sorted(d.items()))
css = ('/* Variabel tema bawaan Telegram Web A (themes.json + DESIGN.md), GPL-3.0-or-later. Dihasilkan oleh tools/gen-theme.py */\n'
       ':root{' + dump(light) + '}\nhtml.theme-light{' + dump(light) + '}\nhtml.theme-dark{' + dump(dark) + '}\n')
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'theme.css')
with open(out, 'w', encoding='utf-8') as f:
    f.write(css)
print('src/theme.css', len(css) // 1024, 'KB;', len(light), 'variabel terang,', len(dark), 'gelap')
