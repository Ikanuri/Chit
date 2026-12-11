# Rencana Chit: server pribadi, E2E, dan jangkauan luas

> Status: **hanya catatan, belum dikerjakan.** Tanggal: 2026-12-11.
> Commit lokal `bc95eab` (kesamaan tampilan dengan Telegram Web A) belum di-push ke `main`.

## Tujuan
Server pribadi + chat lewat internet + data aman, tetap berupa satu file HTML di sisi klien.

## Keputusan sejauh ini
- **Server hanya rendezvous (signaling).** Chat tetap P2P lewat WebRTC DataChannel. Server tidak menyimpan pesan.
- **Pairing sekali, sambung ulang otomatis.** Pairing pertama (QR/kode) menukar *rahasia bersama* 256-bit, disimpan per kontak.
  Ruang pertemuan diturunkan dari `HMAC(rahasia, jendela waktu)`. Pesan signaling dienkripsi dengan rahasia itu.
- **URL server bisa diatur di menu Server** (wss://, token opsional, tombol uji). Kosong = mode manual/QR seperti sekarang.
- Jalur manual dan QR tetap ada sebagai cadangan tanpa server.

## Infrastruktur yang disarankan
VPS kecil (1 vCPU/1 GB, sekitar US$4-6/bulan, cek harga terkini) dengan Docker Compose:
- **Caddy**: TLS otomatis, `wss://`.
- **Server signaling** kecil (Node `ws` atau Go), tanpa database.
- **coturn**: TURN untuk CGNAT, kredensial berumur pendek (TURN REST). Opsional, aktifkan bila ada koneksi yang gagal.
- Hardening: SSH kunci saja, firewall (443 + port TURN), update otomatis, log dimatikan/dibatasi, token + batas koneksi per IP, ruang kedaluwarsa cepat.

Alternatif:
- **Cloudflare Worker + Durable Object**: cukup untuk signaling dan titip pesan, mudah dirawat, tetapi tidak bisa TURN dan metadata ada di pihak lain.
- **Server di rumah (Pi/mini PC)**: hanya untuk signaling (lewat Cloudflare Tunnel/VPN); TURN butuh UDP sehingga tidak lewat tunnel.

## Keamanan (E2E)
- Sekarang: DTLS bawaan WebRTC, aman selama kode pairing sampai tanpa diubah.
- Belum ada: kunci identitas permanen + kode verifikasi ("safety number"), ratchet per pesan (forward secrecy), enkripsi riwayat di localStorage.
- Rencana: WebCrypto (ECDH P-256, AES-GCM, HKDF), tanpa pustaka luar. Versi sederhana dulu; X3DH + Double Ratchet penuh bila perlu.
- Server yang diretas hanya membocorkan metadata (waktu dan IP koneksi), bukan isi chat.

## Tanpa internet / jangkauan luas (riset)
- Bluetooth langsung antar HP **tidak bisa** dari halaman web (browser hanya klien GATT, tidak bisa menjadi peripheral). Bluetooth tethering atau hotspot lokal bisa, tanpa ubah kode.
- **LoRa/Meshtastic** lewat Web Bluetooth/Serial: jangkauan km, teks pendek saja, perlu node ±US$20-40. Hanya bisa diuji dengan simulasi di sini.
- **Modem audio lewat radio HT**: ±1200 bps, teks, perlu kabel dan izin frekuensi.
- **LAN nirkabel jarak jauh** (router direksional/mesh OpenWrt): Chit sudah jalan apa adanya, termasuk suara dan video.
- Push-to-talk lewat internet bisa ditambah (DataChannel/audio WebRTC).

## Pekerjaan (urutan usulan)
1. Push commit tampilan `bc95eab` ke `main` (menunggu persetujuan).
2. Klien: menu Server, rahasia bersama per kontak, enkripsi signaling, sambung ulang otomatis, "putuskan kontak".
3. `server/`: versi Node (uji lokal), `docker-compose.yml`, Caddyfile, konfigurasi coturn, README deploy; opsional versi Cloudflare Worker.
4. Uji lokal dengan dua konteks Playwright; uji dua HP di jaringan berbeda oleh pengguna.
5. Lanjutan: kunci identitas + kode verifikasi, push-to-talk, transport Meshtastic.

## Keputusan terbuka
- Penyedia VPS dan nama domain (Caddy butuh domain).
- TURN aktif sejak awal atau menunggu bukti perlu.
- Titip pesan untuk HP offline (menambah fitur, mengurangi sifat P2P murni).
- Flake jabat tangan yang tersendat sesekali (belum diketahui penyebabnya) tetap dicatat di README.
