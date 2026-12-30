#!/usr/bin/env python3
"""Siapkan pustaka Tor untuk Gradle: nomor versi kelas diturunkan ke Java 17, kelas geoip yang datanya tidak dikemas dibuang.
Pakai: prepare-tor.py tor-android.aar hasil.aar"""
import io, struct, sys, zipfile

src, out = sys.argv[1:3]


def utf8(s):
    return b'\x01' + struct.pack('>H', len(s)) + s


# FileObserver(File) baru ada di Android 10; arahkan ke pengganti milik Chit supaya Android 8 dan 9 tidak crash
OLD, NEW = utf8(b'android/os/FileObserver'), utf8(b'org/telegram/chit/PathObserver')
patched = 0
with zipfile.ZipFile(src) as a, zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as b:
    for n in a.namelist():
        # data geoip tidak dipakai; metadata meminta compileSdk 37 padahal tidak ada API baru yang dipanggil
        if n.startswith('res/') or n.startswith('META-INF/'):
            continue
        d = b'' if n == 'R.txt' else a.read(n)
        if n == 'classes.jar':
            j = io.BytesIO()
            with zipfile.ZipFile(io.BytesIO(d)) as i, zipfile.ZipFile(j, 'w') as o:
                for m in i.namelist():
                    if m.endswith('/') or 'GeoipUtils' in m:
                        continue
                    c = i.read(m)
                    patched += c.count(OLD)
                    c = c.replace(OLD, NEW)
                    o.writestr(m, c[:6] + (61).to_bytes(2, 'big') + c[8:] if m.endswith('.class') else c)
            d = j.getvalue()
        b.writestr(n, d)
if not patched:
    sys.exit('pustaka Tor berubah: FileObserver tidak ditemukan')
