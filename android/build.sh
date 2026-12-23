#!/bin/sh
# Merakit Chit Tor (APK) tanpa Gradle. Hasil: android/build/chit-tor.apk
# Butuh: JDK 21+, python3, curl, unzip, zip, sha256sum (Linux x86-64).
# Antarmuka diambil dari salinan src/; berkas di src/ dan index.html tidak diubah.
# Alat Android diunduh dari Google; dengan mengunduhnya kamu menyetujui lisensi Android SDK.
set -e
P=$(cd "$(dirname "$0")" && pwd); ROOT=$(dirname "$P"); A=$P/build; O=$A/out; D=$A/dl
KEYSTORE=${KEYSTORE:-$P/debug.keystore}; KEYPASS=${KEYPASS:-android}
GOOGLE=https://dl.google.com/android; CENTRAL=${CENTRAL:-https://repo.maven.apache.org/maven2}
mkdir -p "$D"

get() { # nama sha256 url
  if [ ! -f "$D/$1" ]; then curl -fsSL -o "$D/$1.part" "$3" && mv "$D/$1.part" "$D/$1"; fi
  echo "$2  $D/$1" | sha256sum -c --quiet - || { echo "Checksum $1 tidak cocok; hapus berkasnya lalu coba lagi"; exit 1; }
}
get bt.zip bd3a4966912eb8b30ed0d00b0cda6b6543b949d5ffe00bea54c04c81e1561d88 $GOOGLE/repository/build-tools_r35_linux.zip
get pf.zip 0988cacad01b38a18a47bac14a0695f246bc76c1b06c0eeb8eb0dc825ab0c8e0 $GOOGLE/repository/platform-35_r02.zip
get r8.jar 0d4f2f68c4fcbc9434eff122f41feb6fb1d98efd2faa530cec1abacab1cea03d $GOOGLE/maven2/com/android/tools/r8/8.13.25/r8-8.13.25.jar
get lbm.aar a22b94a77789f3b34becd24082231300524011ccc83f026142c49ad60131379b $GOOGLE/maven2/androidx/localbroadcastmanager/localbroadcastmanager/1.1.0/localbroadcastmanager-1.1.0.aar
get tor.aar 85083f2e4dcffdda46849b10cda81cbfaf7e484fb0fad3c23b91ee5f7c9ab061 $CENTRAL/info/guardianproject/tor-android/0.4.9.18.1/tor-android-0.4.9.18.1.aar
get kt.jar 9c67cc79efd6b9215b49d2a4308f5f3433537376c7c88e89bdd6729bd096e61a $CENTRAL/org/jetbrains/kotlin/kotlin-stdlib/2.2.10/kotlin-stdlib-2.2.10.jar
for z in bt pf; do [ -d "$A/$z" ] || unzip -qo "$D/$z.zip" -d "$A/$z"; done
for z in tor lbm; do [ -d "$A/$z" ] || unzip -qo "$D/$z.aar" -d "$A/$z"; done
BT=$(echo "$A"/bt/*); AJ=$(echo "$A"/pf/*/android.jar)

# ---- antarmuka ----
rm -rf "$O" "$A/web"; mkdir -p "$O/cls" "$O/dex" "$O/assets" "$A/web"
cp -r "$ROOT/src" "$ROOT/tools" "$A/web/"
python3 - "$A/web/src/app.js" <<'PY'
import sys
p = sys.argv[1]; s = open(p, encoding='utf-8').read()
def sub(old, new, n):
    global s
    if s.count(old) != n: sys.exit('Penyesuaian app.js tidak cocok lagi: ' + old)
    s = s.replace(old, new)
sub('/^(CHT|OBR)/', '/^(CHT|OBR|chit-tor:)/', 2)          # pemindai QR juga menerima undangan Tor
sub('membuka kamera bawaan', 'membuka pemilih gambar', s.count('membuka kamera bawaan'))
sub('closeDialog(dlg); conns[cur]?.pc.close();', 'closeDialog(dlg); window.torRemove?.(cur); delete conns[cur];', 1)
open(p, 'w', encoding='utf-8').write(s)
PY
cat "$P/web/tor.js" >> "$A/web/src/app.js"; cat "$P/web/apk.css" >> "$A/web/src/chit.css"
python3 "$A/web/tools/build.py"
cp "$A/web/index.html" "$O/assets/"; cp "$ROOT/LICENSE" "$O/assets/LICENSE.txt"; cp "$ROOT/THIRD_PARTY_NOTICES.md" "$O/assets/"

# ---- sumber daya dan kode ----
"$BT/aapt2" compile --dir "$P/res" -o "$O/res.zip"
"$BT/aapt2" link -o "$O/base.apk" -I "$AJ" --manifest "$P/AndroidManifest.xml" -A "$O/assets" "$O/res.zip"
# GeoipUtils butuh sumber daya yang tidak dikemas. javac 21 juga tidak bisa membaca kelas Java 24, jadi ia memakai
# salinan (hanya untuk classpath) yang nomor versinya diturunkan; yang dikemas tetap kelas aslinya.
python3 - "$A/tor/classes.jar" "$O/tor.jar" "$O/tor-cp.jar" <<'PY'
import sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as i, zipfile.ZipFile(sys.argv[2], 'w') as a, zipfile.ZipFile(sys.argv[3], 'w') as b:
    for n in i.namelist():
        if n.endswith('/') or 'GeoipUtils' in n: continue
        d = i.read(n); a.writestr(n, d)
        b.writestr(n, d[:6] + (65).to_bytes(2, 'big') + d[8:] if n.endswith('.class') else d)
PY
javac -nowarn --release 11 -d "$O/cls" -cp "$AJ:$O/tor-cp.jar" "$P"/java/app/chit/tor/*.java
(cd "$O/cls" && jar cf ../app.jar .)
java -cp "$D/r8.jar" com.android.tools.r8.D8 --release --min-api 26 --lib "$AJ" --output "$O/dex" "$O/app.jar" "$O/tor.jar" "$A/lbm/classes.jar" "$D/kt.jar"

# ---- kemas dan tanda tangani ----
cp "$O/base.apk" "$O/unsigned.apk"; (cd "$O/dex" && zip -q "$O/unsigned.apk" classes*.dex)
mkdir -p "$O/pkg/lib"; cp -r "$A/tor/jni/arm64-v8a" "$A/tor/jni/armeabi-v7a" "$O/pkg/lib/"
(cd "$O/pkg" && zip -q -r -9 "$O/unsigned.apk" lib)
"$BT/zipalign" -f 4 "$O/unsigned.apk" "$O/aligned.apk"
if [ ! -f "$KEYSTORE" ]; then
  echo "Membuat kunci baru di $KEYSTORE. Simpan baik-baik: tanpa kunci yang sama, versi berikutnya tidak bisa menimpa yang terpasang."
  keytool -genkeypair -keystore "$KEYSTORE" -storepass "$KEYPASS" -keypass "$KEYPASS" -alias d -keyalg RSA -keysize 2048 -validity 3650 -dname CN=Chit
fi
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-pass "pass:$KEYPASS" --out "$A/chit-tor.apk" "$O/aligned.apk"
"$BT/apksigner" verify "$A/chit-tor.apk" && ls -l "$A/chit-tor.apk"
