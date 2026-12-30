# Chit

**Chat mini yang portabel.** Chat itu besar; Chit adalah versi minimnya: **satu file HTML**, tanpa server pesan, tanpa akun, bisa dibawa ke mana saja.

Pesan, panggilan suara/video, dan pairing QR berjalan **langsung antar perangkat** lewat WebRTC. Tidak ada server yang menyimpan atau meneruskan pesanmu.

Tampilannya mengikuti [Telegram Web A](https://github.com/Ajaxy/telegram-tt): stylesheet, animasi, dan struktur markup-nya diambil dari sana (lihat [Lisensi](#lisensi)). Chit bukan produk Telegram dan tidak berafiliasi dengannya.

## Fitur

- Chat peer-to-peer (WebRTC DataChannel), terenkripsi di jalur koneksinya (DTLS)
- Panggilan suara dan video, dengan bisukan mikrofon dan matikan kamera
- Pairing tanpa server: tukar **kode ringkas (±100 karakter)**, **pindai QR** dengan kamera, atau **Foto QR** dengan kamera bawaan HP (tetap jalan offline dan dari file `content://`)
- Antarmuka ala Telegram Web A: kolom kiri berbentuk pulau kaca, header melayang, balon pesan dengan ekor, riak (ripple) 700 ms, menu dan dialog beranimasi, transisi layar geser di HP, urutan chat yang bergeser halus, tombol gulir ke bawah dengan penghitung pesan baru, mode terang dan gelap
- Animasi ketik per huruf di kolom pesan (huruf masuk dari skala 50%, huruf terhapus mengecil, kursor meluncur); otomatis kembali ke teks biasa untuk pesan multi-baris atau panjang
- Centang terkirim/terbaca, indikator mengetik, badge pesan belum dibaca, pencarian chat, menu pesan (salin, hapus di perangkat ini)
- Pesan suara, pesan video bulat, foto, video, dan file (maks. 50 MB); transfer yang terputus dilanjutkan saat tersambung lagi
- Balas pesan (geser ke kiri) dan kutip sebagian teks
- Riwayat tersimpan di perangkat (`localStorage`; isi media di IndexedDB)
- Satu file (`index.html`), tanpa dependensi saat berjalan; pembuat dan pembaca QR sudah tertanam sehingga bisa dipakai tanpa internet di jaringan lokal

## Cara pakai

1. Buka halaman Chit di dua perangkat.
2. Perangkat A: tombol pensil → **Buat kode**. Tunjukkan QR-nya, atau kirim kodenya lewat chat apa pun.
3. Perangkat B: **Terima undangan** → **Pindai QR** atau tempel kodenya → balasan dibuat otomatis.
4. Perangkat A memindai/menempelkan balasan itu. Koneksi terbentuk dan chat terbuka.

Kalau koneksi putus, buka chat-nya lalu pilih **Sambungkan ulang**.

## Batasan yang perlu diketahui

- **Kedua pihak harus online bersamaan.** Tidak ada yang menyimpan pesan untuk yang sedang offline.
- **Jaringan bisa menghalangi koneksi langsung.** Data seluler (CGNAT) dan jaringan kantor/kampus sering menggagalkannya. Tanpa server relay (TURN), tidak ada jalan keluar; Chit menampilkan status koneksi dan penyebab umumnya.
- **Kamera dan mikrofon butuh konteks aman.** Buka lewat HTTPS (misalnya GitHub Pages) atau `http://localhost`. Halaman yang dibuka dari pengelola file Android (`content://`) tidak bisa memakai kamera langsung atau call; untuk pairing, tombol **Foto QR** memakai kamera bawaan dan tetap bisa (belum diuji di HP sungguhan).
- **Tab di latar belakang bisa ditangguhkan** oleh browser HP, sehingga koneksi atau panggilan terputus saat layar mati.
- **Pindah jaringan memutus koneksi** (misalnya Wi-Fi ke data seluler); lakukan sambung ulang.
- Untuk menemukan alamat publik, Chit memakai server STUN publik Google (`stun.l.google.com`). Server itu tidak menerima isi pesan. STUN dilewati saat browser mendeteksi tidak ada internet.
- Composer memakai `textarea` sederhana, bukan editor teks kaya seperti aslinya. Kutipan di layar sentuh dipilih per kata.
- Media hanya bisa dikirim bila kedua pihak memakai versi Chit yang mendukungnya.

## Status pengujian

Diuji otomatis dengan dua browser Chromium: jabat tangan, pesan, centang, QR dengan kamera palsu, panggilan dengan perangkat media palsu, urutan chat, tombol gulir, indikator mengetik, pengiriman media dengan perangkat palsu, balas dan kutip, tampilan terang/gelap, dan tata letak desktop dan mobile (lewat screenshot). **Belum diuji:** jaringan dan HP sungguhan, kamera asli, Firefox dan Safari, jalur `BarcodeDetector` bawaan browser (Chit memakai jsQR sebagai cadangan), dan perbandingan piksel dengan aplikasi Telegram yang sebenarnya.

Dalam pengujian otomatis, jabat tangan sesekali (kira-kira 1 dari 10 proses uji terpisah) tidak menghasilkan koneksi dalam 20 detik; penyebabnya belum diketahui dan tidak berhasil direproduksi dalam pengujian berulang.

## Membangun `index.html`

`index.html` dihasilkan dari bagian-bagian di `src/`. Edit `src/`, lalu:

```sh
python3 tools/build.py                 # menyatukan src/ menjadi index.html (tanpa dependensi)
```

Untuk memperbarui stylesheet yang disalin dari Telegram Web A:

```sh
git clone https://github.com/Ajaxy/telegram-tt /path/ke/telegram-tt
npm install sass postcss
python3 tools/gen-theme.py /path/ke/telegram-tt      # src/theme.css dari themes.json + DESIGN.md
node tools/build-css.js /path/ke/telegram-tt          # src/upstream.css: SCSS dikompilasi lalu dipangkas
python3 tools/build.py
```

`tools/build-css.js` hanya mempertahankan aturan CSS yang kelasnya dipakai di `src/app.js`, `src/media.js`, `src/body.html`, atau `src/used-extra.txt`. Versi upstream yang dipakai: commit `96f6294` (2026-12-07).

## Aplikasi Android

Folder [`android/`](android/) berisi versi eksperimental yang menyambung lewat Tor atau Bluetooth, sehingga pairing cukup sekali. Versi web tidak bergantung padanya.

Ada juga percobaan [`android-telegram/`](android-telegram/): antarmuka Telegram Android asli dengan server lokal, belum bisa tersambung ke HP lain.

## Lisensi

Chit dirilis dengan **GNU General Public License versi 3 atau yang lebih baru** (GPL-3.0-or-later); lihat [LICENSE](LICENSE). Pilihan ini diperlukan karena Chit memuat stylesheet, variabel tema, dan struktur markup dari [Telegram Web A](https://github.com/Ajaxy/telegram-tt) (hak cipta Alexander Zinchuk, GPL-3.0-or-later). Siapa pun yang membagikan Chit atau turunannya wajib menyertakan kode sumbernya dengan lisensi yang sama.

Nama dan logo Telegram bukan bagian dari lisensi itu dan tidak dipakai. Dari Telegram Web A ikut disalin: 31 ikon SVG, pola doodle latar (`pattern.svg`) dan dua gradasi latar. Font Roboto (Apache-2.0) dan Nunito (SIL OFL 1.1) disematkan sebagai subset latin. Semuanya tertanam di `index.html` (sekitar 920 KB), jadi tetap satu berkas dan bisa dipakai offline.

Pembuat QR ([qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), MIT) dan pembaca QR ([jsQR](https://github.com/cozmo/jsQR), Apache-2.0) tertanam di dalamnya; lihat [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
