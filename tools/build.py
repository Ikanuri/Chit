#!/usr/bin/env python3
"""Merakit index.html dari bagian-bagian di src/ (tanpa dependensi).

    python3 tools/build.py

Urutan: head.html, <style> (font + gradasi tertanam, upstream.css, theme.css, chit.css), body.html,
library tertanam (vendor/), aset tertanam (ikon dan pola, dibuat dari src/assets), app.js.
Aset di src/assets diambil dari Telegram Web A (GPL-3.0-or-later); lihat THIRD_PARTY_NOTICES.md.
"""
import base64
import gzip
import json
import os
import re

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'src')


def read(*p):
    with open(os.path.join(SRC, *p), encoding='utf-8') as f:
        return f.read()


def raw(*p):
    with open(os.path.join(SRC, *p), 'rb') as f:
        return f.read()


def b64(data):
    return base64.b64encode(data).decode()


def squeeze(css):
    """Pemadatan CSS ringan: buang komentar dan spasi di sekitar tanda baca struktural."""
    css = re.sub(r'/\*[\s\S]*?\*/', lambda m: m.group(0) if 'GPL' in m.group(0) else '', css)
    css = re.sub(r'\s+', ' ', css)
    css = re.sub(r'\s*([{};,>])\s*', r'\1', css)
    return css.replace(';}', '}').strip()


# ---- aset tertanam ----------------------------------------------------------------------------------------------
LATIN = ('U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,'
         'U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD')
fonts_css = ''.join(
    '@font-face{font-family:%s;font-style:normal;font-weight:%s;font-display:swap;'
    'src:url(data:font/woff2;base64,%s) format("woff2");unicode-range:%s}' % (fam, w, b64(raw('assets', 'fonts', f)), LATIN)
    for fam, w, f in (('Roboto', 400, 'Roboto-400-latin.woff2'), ('Roboto', 500, 'Roboto-500-latin.woff2'),
                      ('Nunito', 800, 'Nunito-800-latin.woff2')))
grad_css = (':root{--chit-grad-light:url(data:image/png;base64,%s);--chit-grad-dark:url(data:image/png;base64,%s)}'
            % (b64(raw('assets', 'wallpaper-gradient-light.png')), b64(raw('assets', 'wallpaper-gradient-dark.png'))))

icon_map = json.loads(read('icons.map.json'))
icons = {}
for key, name in icon_map.items():
    svg = read('assets', 'icons', name + '.svg')
    icons[key] = '<svg viewBox="0 0 32 32">' + re.search(r'<svg[^>]*>([\s\S]*)</svg>', svg).group(1).strip() + '</svg>'
pattern_gz = b64(gzip.compress(raw('assets', 'pattern.svg'), 9, mtime=0))
assets_js = ('/* Dibuat oleh tools/build.py dari src/assets (ikon dan pola Telegram Web A, GPL-3.0-or-later) */\n'
             'const CHIT_ICONS = %s;\nconst CHIT_PATTERN_GZ = "%s";' % (json.dumps(icons, separators=(',', ':')), pattern_gz))

# ---- rakit ------------------------------------------------------------------------------------------------------
upstream = read('upstream.css')
header = re.match(r'\s*(/\*[\s\S]*?\*/)', upstream).group(1)
style = (header + '\n' + fonts_css + grad_css + '\n' + squeeze(upstream) + '\n' + squeeze(read('theme.css'))
         + '\n' + squeeze(read('chit.css')))

out = [
    read('head.html').rstrip('\n'),
    '<style>\n' + style + '\n</style>',
    '</head>',
    '<body>',
    read('body.html').rstrip('\n'),
    '<script>\n' + read('vendor', 'qrcode.js').rstrip('\n') + '\n</script>',
    '<script>\n' + read('vendor', 'jsQR.js').rstrip('\n') + '\n</script>',
    '<script>\n' + assets_js + '\n</script>',
    '<script>\n' + read('media.js').rstrip('\n') + '\n</script>',
    '<script>\n' + read('app.js').rstrip('\n') + '\n</script>',
    '</body>',
    '</html>',
]
html = '\n'.join(out) + '\n'
with open(os.path.join(ROOT, 'index.html'), 'w', encoding='utf-8') as f:
    f.write(html)
print('index.html', round(len(html) / 1024), 'KB')
