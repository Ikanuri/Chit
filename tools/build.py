#!/usr/bin/env python3
"""Merakit index.html dari bagian-bagian di src/ (tanpa dependensi).

    python3 tools/build.py

Urutan: head.html, <style> (upstream.css + theme.css + chit.css), body.html, library tertanam (vendor/), app.js.
"""
import os
import re

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'src')


def read(*p):
    with open(os.path.join(SRC, *p), encoding='utf-8') as f:
        return f.read()


def squeeze(css):
    """Pemadatan CSS ringan: buang komentar dan spasi di sekitar tanda baca struktural."""
    css = re.sub(r'/\*[\s\S]*?\*/', lambda m: m.group(0) if 'GPL' in m.group(0) else '', css)
    css = re.sub(r'\s+', ' ', css)
    css = re.sub(r'\s*([{};,>])\s*', r'\1', css)
    return css.replace(';}', '}').strip()


upstream = read('upstream.css')
header = re.match(r'\s*(/\*[\s\S]*?\*/)', upstream).group(1)
style = header + '\n' + squeeze(upstream) + '\n' + squeeze(read('theme.css')) + '\n' + squeeze(read('chit.css'))

out = [
    read('head.html').rstrip('\n'),
    '<style>\n' + style + '\n</style>',
    '</head>',
    '<body>',
    read('body.html').rstrip('\n'),
    '<script>\n' + read('vendor', 'qrcode.js').rstrip('\n') + '\n</script>',
    '<script>\n' + read('vendor', 'jsQR.js').rstrip('\n') + '\n</script>',
    '<script>\n' + read('app.js').rstrip('\n') + '\n</script>',
    '</body>',
    '</html>',
]
html = '\n'.join(out) + '\n'
for m in re.finditer(r'</script', html):
    pass
with open(os.path.join(ROOT, 'index.html'), 'w', encoding='utf-8') as f:
    f.write(html)
print('index.html', round(len(html) / 1024), 'KB')
