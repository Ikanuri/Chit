# Chit bergaya Telegram Android (eksperimental)

Aplikasi [Telegram untuk Android](https://github.com/TelegramMessenger/Telegram-Android) yang server-nya diganti dengan "server lokal" di dalam aplikasi: tanpa login, tanpa nomor telepon, tanpa koneksi jaringan (izin internet dicabut). Bukan produk Telegram dan tidak berafiliasi dengannya.

**Versi 0.1-uji. Belum bisa tersambung ke HP lain.** Isinya satu kontak uji yang membalas otomatis.

## Isi folder

- `chit.patch`: perubahan terhadap Telegram-Android commit `4a0740d` (13.4.6), termasuk `org/telegram/chit/` (server lokal) dan ikon Chit
- `buildvars.py`: mematikan layanan Telegram di `BuildVars.java`
- `build.sh`: mengambil sumber asli, menerapkan perubahan, merakit APK

```sh
CHIT_KEYSTORE=~/kunci.keystore ANDROID_HOME=~/android-sdk sh android-telegram/build.sh ~/chit-build
```

Kunci memakai alias `d` dan sandi `android`, sama dengan APK Chit Tor, dan tidak disimpan di repo. Perakitan pertama mengunduh beberapa gigabyte dan bisa memakan waktu lama.

## Status

Dicoba di emulator Android 9 (x86_64): daftar chat, kirim pesan, centang, mengetik, balas, hapus, tab Kontak/Setelan/Profil. **Belum dicoba di HP sungguhan**, begitu juga kutip sebagian dan edit pesan.

Belum berfungsi: foto, pesan suara, video, stiker, reaksi, panggilan, grup, cerita. Antarmuka masih bahasa Inggris.

## Lisensi

Telegram untuk Android dirilis dengan GNU GPL versi 2 atau yang lebih baru; perubahan di sini mengikutinya. Huruf pada logo "Chit" memakai bentuk Nunito (SIL OFL 1.1).
