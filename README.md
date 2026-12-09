# Chit

**Chat mini yang portabel.** Chat itu besar; Chit adalah versi minimnya: **satu file HTML**, tanpa server pesan, tanpa akun, bisa dibawa ke mana saja.

Pesan, panggilan suara/video, dan pairing QR berjalan **langsung antar perangkat** lewat WebRTC. Tidak ada server yang menyimpan atau meneruskan pesanmu.

## Fitur

- Chat peer-to-peer (WebRTC DataChannel), terenkripsi di jalur koneksinya (DTLS)
- Panggilan suara dan video, dengan bisukan mikrofon dan matikan kamera
- Pairing tanpa server: tukar **kode ringkas (±100 karakter)** atau **pindai QR**
- Centang terkirim/terbaca, indikator mengetik, badge pesan belum dibaca, pencarian chat
- Riwayat tersimpan di perangkat (`localStorage`), mode gelap
- Satu file (`index.html`), tanpa build, tanpa dependensi saat berjalan; pembuat dan pembaca QR sudah tertanam sehingga bisa dipakai tanpa internet di jaringan lokal

## Cara pakai

1. Buka halaman Chit di dua perangkat.
2. Perangkat A: tombol pensil → **Buat kode**. Tunjukkan QR-nya, atau kirim kodenya lewat chat apa pun.
3. Perangkat B: **Terima undangan** → **Pindai QR** atau tempel kodenya → balasan dibuat otomatis.
4. Perangkat A memindai/menempelkan balasan itu. Koneksi terbentuk dan chat terbuka.

Kalau koneksi putus, buka chat-nya lalu pilih **Sambungkan ulang**.

## Batasan yang perlu diketahui

- **Kedua pihak harus online bersamaan.** Tidak ada yang menyimpan pesan untuk yang sedang offline.
- **Jaringan bisa menghalangi koneksi langsung.** Data seluler (CGNAT) dan jaringan kantor/kampus sering menggagalkannya. Tanpa server relay (TURN), tidak ada jalan keluar; Chit menampilkan status koneksi dan penyebab umumnya.
- **Kamera dan mikrofon butuh konteks aman.** Buka lewat HTTPS (misalnya GitHub Pages) atau `http://localhost`. Halaman yang dibuka dari pengelola file Android (`content://`) tidak bisa memakai kamera.
- **Tab di latar belakang bisa ditangguhkan** oleh browser HP, sehingga koneksi atau panggilan terputus saat layar mati.
- **Pindah jaringan memutus koneksi** (misalnya Wi-Fi ke data seluler); lakukan sambung ulang.
- Untuk menemukan alamat publik, Chit memakai server STUN publik Google (`stun.l.google.com`). Server itu tidak menerima isi pesan. STUN dilewati saat browser mendeteksi tidak ada internet.

## Status pengujian

Diuji otomatis dengan dua browser Chromium (jabat tangan, pesan, centang, QR dengan kamera palsu, panggilan dengan perangkat media palsu). **Belum diuji:** jaringan dan HP sungguhan, kamera asli, Firefox dan Safari, dan jalur `BarcodeDetector` bawaan browser (Chit memakai jsQR sebagai cadangan).

## Pengembangan

Tidak ada langkah build. Edit `index.html`, lalu buka di browser.

## Kredit

- Tampilan mengacu pada nilai desain (warna, radius, tata letak) dari [telegram-tt / Telegram Web A](https://github.com/Ajaxy/telegram-tt), berlisensi GPL-3.0. **Kode dan aset aslinya tidak disalin**; kode Chit ditulis ulang. Chit bukan produk Telegram dan tidak berafiliasi dengannya.
- Pembuat QR: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT). Pembaca QR: [jsQR](https://github.com/cozmo/jsQR) (Apache-2.0). Lihat [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
