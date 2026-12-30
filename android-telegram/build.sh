#!/bin/sh
# Merakit Chit bergaya Telegram. Hasil: <folder kerja>/chit-telegram.apk
# Pakai: CHIT_KEYSTORE=/path/kunci.keystore ANDROID_HOME=/path/sdk sh build.sh <folder kerja> [abi]
# Butuh: JDK 17+, git, python3, zip; SDK platform 36, build-tools 36.0.0, NDK 27.2.12479018, CMake 3.22.1.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${1:?sebutkan folder kerja}; ABI=${2:-arm64-v8a}
: "${CHIT_KEYSTORE:?isi CHIT_KEYSTORE dengan path kunci tanda tangan}" "${ANDROID_HOME:?isi ANDROID_HOME}"
UPSTREAM=https://github.com/TelegramMessenger/Telegram-Android.git
COMMIT=4a0740dc2a41e53bbb563eee9dafdcf3999bb8d7
mkdir -p "$WORK"; WORK=$(cd "$WORK" && pwd); SRC=$WORK/telegram
export CHIT_KEYSTORE=$(realpath "$CHIT_KEYSTORE")

if [ ! -d "$SRC/.git" ]; then
  git clone "$UPSTREAM" "$SRC"
  git -C "$SRC" checkout -q "$COMMIT"
  git -C "$SRC" submodule update --init --recursive
fi
if [ ! -d "$SRC/TMessagesProj/src/main/java/org/telegram/chit" ]; then
  git -C "$SRC" apply --binary "$HERE/chit.patch"
  python3 "$HERE/buildvars.py" "$SRC"
fi

(cd "$SRC" && ./gradlew :TMessagesProj_AppStandalone:assembleAfatDebug \
  -Pandroid.injected.build.abi="$ABI" -Pandroid.injected.testOnly=false)

# Buang sisa pustaka ABI lain (tanpa libtmessages aplikasinya akan crash), lalu tanda tangani ulang
BT=$ANDROID_HOME/build-tools/36.0.0
cp "$SRC/TMessagesProj_AppStandalone/build/intermediates/apk/afat/debug/app.apk" "$WORK/strip.apk"
for a in armeabi-v7a arm64-v8a x86 x86_64; do
  [ "$a" = "$ABI" ] || zip -qd "$WORK/strip.apk" "lib/$a/*" || true
done
"$BT/zipalign" -f -p 4 "$WORK/strip.apk" "$WORK/aligned.apk"
"$BT/apksigner" sign --ks "$CHIT_KEYSTORE" --ks-pass pass:android --key-pass pass:android \
  --out "$WORK/chit-telegram.apk" "$WORK/aligned.apk"
rm "$WORK/strip.apk" "$WORK/aligned.apk"
"$BT/apksigner" verify "$WORK/chit-telegram.apk" && ls -l "$WORK/chit-telegram.apk"
