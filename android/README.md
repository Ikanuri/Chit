# Chit Tor (Android, eksperimental)

Antarmuka Chit yang sama dengan versi web, di dalam WebView, dengan jalur koneksi yang berbeda:

- **Tor:** tiap HP punya alamat `.onion` sendiri dan saling menghubungi langsung. Kode undangan cukup dipakai sekali; setelah itu kontak tersambung sendiri. Tanpa server milik siapa pun.
- **Bluetooth:** chat tanpa internet antar HP yang sudah dipasangkan di setelan Android (sekitar 10 meter).
- **Panggilan suara/video:** lewat WebRTC, **tidak lewat Tor**. Alamat IP kedua pihak saling terlihat; aplikasi meminta persetujuan dulu. Tanpa TURN, panggilan bisa gagal di jaringan CGNAT.

## Merakit

```sh
sh android/build.sh          # hasil: android/build/chit-tor.apk
```

Tidak memakai Gradle. Skrip mengunduh Android build-tools, platform, R8, dan pustaka Tor, lalu mencocokkan checksum-nya. Kunci tanda tangan dibaca dari `android/debug.keystore` (atau variabel `KEYSTORE`) dan sengaja tidak disimpan di repo. APK hanya bisa menimpa versi terpasang yang ditandatangani dengan kunci yang sama.

## Susunan

- `java/app/chit/tor/Node.java`: jaringan (undangan, autentikasi, sambung ulang), tanpa ketergantungan Android
- `ChitService.java`: layanan latar depan yang menjalankan Tor; `Bt.java`: Bluetooth; `MainActivity.java`: WebView dan jembatan; `Saver.java`: menyimpan media ke Download
- `web/tor.js`, `web/apk.css`: ditambahkan ke salinan `src/` saat merakit

## Pengujian

`test/*.java` menguji `Node` di JVM biasa (perlu `org.json`); `test/ui/*.js` menguji antarmuka hasil rakitan dengan Playwright dan jembatan tiruan.

```sh
javac -d /tmp/t -cp json.jar android/java/app/chit/tor/Node.java android/test/*.java
for t in NodeTest BtTest BulkTest; do java -cp /tmp/t:json.jar $t; done
node android/test/ui/ap-ui.js; node android/test/ui/ap-media.js; node android/test/ui/glare.js 25
```

**Belum diuji di HP sungguhan** untuk versi 0.4: Bluetooth, panggilan, media, dan perilaku papan ketik. Chat lewat Tor pada versi sebelumnya sudah dicoba di dua HP (data seluler dan Wi-Fi).
