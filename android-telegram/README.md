# Chit bergaya Telegram Android (eksperimental)

Aplikasi [Telegram untuk Android](https://github.com/TelegramMessenger/Telegram-Android) yang server-nya diganti dengan "server lokal" di dalam aplikasi: tanpa login dan tanpa nomor telepon. Pesan ke kontak dikirim langsung antar HP lewat Tor, dengan protokol dan kode undangan yang sama dengan [Chit Tor](../android/), jadi kedua aplikasi bisa saling chat. Bukan produk Telegram dan tidak berafiliasi dengannya.

## Yang berfungsi (0.2-uji)

Kode undangan/QR, pesan teks, balas dan kutip, centang (jam = menunggu di HP ini, satu = sampai, dua = dibaca), mengetik, online, notifikasi, dan antrean: pesan untuk kontak yang sedang putus terkirim saat tersambung lagi.

Belum berfungsi: foto, pesan suara, video, stiker, reaksi, panggilan, Bluetooth, grup, cerita, blokir. Pesan hanya bisa diubah sebelum terkirim, dan menghapus hanya berlaku di HP sendiri. Format teks tidak ikut terkirim. Antarmuka sebagian besar masih bahasa Inggris.

## Isi folder

- `chit.patch`: perubahan terhadap Telegram-Android commit `4a0740d` (13.4.6), termasuk `org/telegram/chit/` (server lokal, layanan Tor, layar kontak baru)
- `buildvars.py`: mematikan layanan Telegram di `BuildVars.java`
- `prepare-tor.py`: menyesuaikan pustaka tor-android untuk Gradle dan Android 8-9
- `build.sh`: mengambil sumber asli, menerapkan semuanya, merakit APK. `Node.java` disalin dari `../android/`

```sh
CHIT_KEYSTORE=~/kunci.keystore ANDROID_HOME=~/android-sdk sh android-telegram/build.sh ~/chit-build
```

Kunci memakai alias `d` dan sandi `android`, sama dengan APK Chit Tor, dan tidak disimpan di repo. Perakitan pertama mengunduh beberapa gigabyte dan bisa memakan waktu lama.

## Status pengujian

Diuji di emulator Android 9 melawan mesin Chit Tor yang asli, dengan jaringan Tor digantikan proxy tiruan. Tor sungguhan terbukti mulai dan membuat alamat `.onion`, tetapi sambungan penuhnya **belum diuji**, begitu juga pemindai kamera dan HP sungguhan.

## Lisensi

Telegram untuk Android dirilis dengan GNU GPL versi 2 atau yang lebih baru; perubahan di sini mengikutinya. tor-android: BSD 3-Clause. Huruf pada logo "Chit" memakai bentuk Nunito (SIL OFL 1.1).
