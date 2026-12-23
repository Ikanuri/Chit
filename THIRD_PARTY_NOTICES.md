# Pemberitahuan pihak ketiga

`index.html` memuat bagian-bagian berikut, masing-masing dengan lisensi aslinya. Pemberitahuan hak cipta juga dipertahankan sebagai komentar di dalam `index.html`.

## Telegram Web A

- Hak cipta (c) Alexander Zinchuk
- Lisensi: GNU General Public License v3.0 atau yang lebih baru (GPL-3.0-or-later), lihat `LICENSE`
- Sumber: <https://github.com/Ajaxy/telegram-tt>, commit `96f6294` (2026-12-07)
- Yang dipakai:
  - stylesheet SCSS komponen (ripple, tombol, daftar chat, header, balon pesan, menu, dialog, pencarian, composer, transisi, kolom utama, balasan, pesan suara, video bulat, perekam), dikompilasi lalu dipangkas menjadi `src/upstream.css`;
  - variabel tema terang/gelap dari `src/styles/themes.json` dan `DESIGN.md`, menjadi `src/theme.css`;
  - struktur markup dan nama kelas komponen tersebut, serta bentuk SVG ekor balon pesan (`MessageAppendix`).
- Yang ikut disalin (GPL-3.0-or-later): 31 ikon SVG, `pattern.svg` (pola latar), dua gambar gradasi latar.
- Font: Roboto 400/500 (Apache-2.0) dan Nunito 800 (SIL OFL 1.1), subset latin.
- Yang tidak dipakai: logika aplikasi, kerangka Teact, kode MTProto, font ikon bawaan, dan nama atau logo Telegram.
- Chit bukan produk Telegram dan tidak berafiliasi dengannya.

## qrcode-generator 2.0.4

- Hak cipta (c) 2009 Kazuhiko Arase
- Lisensi: MIT, <https://opensource.org/licenses/MIT>
- Sumber: <https://github.com/kazuhikoarase/qrcode-generator>
- Fungsi: membuat QR dari kode pairing.

## jsQR 1.4.0

- Hak cipta (c) Cosmo Wolfe
- Lisensi: Apache License 2.0, <https://www.apache.org/licenses/LICENSE-2.0>
- Sumber: <https://github.com/cozmo/jsQR>
- Fungsi: membaca QR dari kamera atau foto (cadangan bila `BarcodeDetector` browser tidak tersedia).

## Khusus aplikasi Android (`android/`)

Tidak disimpan di repo ini; diunduh oleh `android/build.sh` dan ikut dikemas di dalam APK.

- tor-android 0.4.9.18.1 (Guardian Project), BSD 3-Clause, <https://github.com/guardianproject/tor-android>; memuat Tor (BSD 3-Clause, The Tor Project) beserta pustaka yang dibawanya
- AndroidX LocalBroadcastManager 1.1.0 dan Kotlin stdlib 2.2.10, Apache License 2.0

## Animasi ketik

Fungsi `smoothInput` di `src/app.js` diadaptasi dari `smooth_demo.html` (SmoothTextEditingController di aplikasi The POS) milik pemilik repositori ini. Di dalam Chit, fungsi itu ikut dirilis dengan GPL-3.0-or-later seperti seluruh berkas lainnya; pemilik hak ciptanya tetap berhak memakai versi aslinya dengan lisensi lain.
