/* Lapisan khusus APK: koneksi lewat Tor (bridge ChitNative) menggantikan WebRTC. */
(() => {
  const N = window.ChitNative;
  if (!N) return;
  let torText = 'Memulai Tor…', pairing = null, btPane = null;
  const profile = () => S.me.name && N.profile(S.me.pid, S.me.name);

  // Kontak yang tersambung dibuat berbentuk seperti koneksi WebRTC, sehingga app.js tidak perlu diubah
  // RTCPeerConnection asli dipakai hanya untuk panggilan; sinyalnya (sdp, ice) lewat jalur chat
  const link = pid => {
    const c = newConn();
    c.pid = pid; c.open = true; c.native = true; c.polite = S.me.pid > pid.replace(/^bt:/, ''); c.ice = [];
    c.dc = { readyState: 'open', send: s => { if (!N.send(pid, s)) throw new Error('putus'); } };
    c.pc.addEventListener('icecandidate', e => { if (e.candidate) sendRaw(pid, { t: 'ice', c: e.candidate.toJSON() }); });
    return c;
  };
  const unlink = pid => { const c = conns[pid]; if (!c) return; if (call && call.pid === pid) endCall('Koneksi terputus'); delete conns[pid]; try { c.pc.close(); } catch (_) {} };
  const addIce = c => { if (c.pc.remoteDescription) c.ice.splice(0).forEach(i => c.pc.addIceCandidate(i).catch(() => {})); };
  // Urutan sdp/ice dijaga per koneksi. Operasi pada RTCPeerConnection yang sudah ditutup tidak pernah selesai,
  // jadi antrean ini tidak boleh dipakai bersama: pesan chat selalu diproses langsung.
  const onFrame = (pid, d) => {
    const c = conns[pid];
    if (d.t === 'ice' || d.t === 'sdp') {
      if (!c) return;
      c.sig = (c.sig || Promise.resolve()).then(async () => { if (conns[pid] !== c) return; if (d.t === 'ice') c.ice.push(d.c); else await onSdp(c, d.d); addIce(c); }).catch(err => console.warn(err));
      return;
    }
    onData(c || { pid }, d);
  };
  // gagal jalur media tidak boleh memutus chat: ganti koneksi panggilan dengan yang baru
  const drop = dropConn;
  dropConn = function (c) {
    if (!c.native) return drop(c);
    if (conns[c.pid] !== c) return;
    if (call && call.pid === c.pid) { sendRaw(c.pid, { t: 'hangup' }); endCall('Panggilan gagal: jalur langsung tidak bisa ditembus'); }
    conns[c.pid] = link(c.pid);
  };
  const agree = () => new Promise(res => {
    try { if (localStorage.getItem('chit_call_ok')) return res(true); } catch (_) {}
    const end = ok => { closeDialog(dlg); if (ok) try { localStorage.setItem('chit_call_ok', '1'); } catch (_) {} res(ok); };
    const dlg = mountDialog([el('h2', {}, 'Panggilan tidak lewat Tor'), el('p', {}, 'Suara dan video berjalan langsung antar HP, sehingga alamat IP kalian saling terlihat. Chat tetap lewat Tor.'),
      el('div', { class: 'dialog-buttons' }, el('button', { class: 'Button smaller primary', type: 'button', onclick: () => end(true) }, 'Lanjutkan'), el('button', { class: 'Button smaller translucent', type: 'button', onclick: () => end(false) }, 'Batal'))], 'confirm');
    dlg.addEventListener('dismiss', () => end(false));
  });
  // jalur media belum terbentuk (sinyal hilang di jalan): negosiasi ulang, lalu menyerah dengan pesan yang jelas
  const attachCall = attachMedia;
  attachMedia = function () {
    attachCall(); const k = call, c = conns[k.pid]; let n = 0;
    const watch = setInterval(() => {
      if (call !== k || conns[k.pid] !== c || c.pc.connectionState === 'connected') return clearInterval(watch);
      if (++n > 3) { clearInterval(watch); sendRaw(k.pid, { t: 'hangup' }); endCall('Panggilan gagal: jalur langsung tidak bisa ditembus'); return; }
      if (!c.polite) c.pc.restartIce();
    }, 8000);
  };
  const start = startCall, accept = acceptCall;
  startCall = async function (v) { if (await agree()) return start(v); };
  acceptCall = async function () { const c = call; if (await agree()) return accept(); if (call === c && c) { sendRaw(c.pid, { t: 'reject' }); endCall(); } };
  $('#callBtn').onclick = () => startCall(false); $('#vidBtn').onclick = () => startCall(true);

  window.chitNative = e => {
    if (e.type === 'tor') {
      torText = e.text;
      if (pairing) pairing.update();
      const b = document.querySelector('#empty .brand span'); if (b) b.textContent = torText;
    } else if (e.type === 'notice') { toast(e.text); if (btPane && /^Bluetooth gagal/.test(e.text)) btPane(); if (pairing && !/^Menghubungi/.test(e.text)) pairing.idle?.(); }
    else if (e.type === 'status') {
      let c = chatOf(e.pid);
      const fresh = !c;
      if (!c) { c = { pid: e.pid, name: e.name || 'Tanpa nama', msgs: [], unread: 0, created: Date.now() }; S.chats.push(c); }
      else if (e.name) c.name = e.name;
      // status juga disiarkan ulang saat aplikasi dibuka kembali; koneksi yang masih hidup (panggilan, transfer) dibiarkan
      if (!e.online) unlink(e.pid); else if (!conns[e.pid]) conns[e.pid] = link(e.pid);
      if (!e.online && tx[e.pid]) endTx(e.pid);
      if (e.online) { sendRaw(e.pid, { t: 'caps', media: 1 }); flushMedia(e.pid); }
      save();
      if (e.online && (pairing || (fresh && e.pid.startsWith('bt:')))) { closeModal(); pairing = btPane = null; openChat(e.pid); toast(c.name + ' tersambung'); }
      else { if (fresh) toast(c.name + ' ditambahkan'); render(); }
    } else if (e.type === 'data' && chatOf(e.pid)) onFrame(e.pid, e.d);
  };
  window.chitBack = () => {
    const scanning = document.querySelector('.scan .Button'); if (scanning) { scanning.click(); return true; }
    if (closeViewer()) return true;
    if (rec) { cancelRec(); return true; }
    if (overlay) { btPane = null; closeModal(); pairing = null; return true; }
    if (menuEl) { closeMenu(); return true; }
    if (cur) { closeChat(); return true; }
    return false;
  };
  window.torRemove = pid => N.remove(pid);

  // Bluetooth: status modul dan daftar HP yang sudah dipasangkan di Android
  const bluetooth = () => {
    profile(); pairing = null;
    const root = el('div', { id: 'btPane' });
    const draw = () => {
      let r = {}; try { r = JSON.parse(N.btReport()); } catch (_) {}
      const ok = r.supported && r.permitted && r.enabled && r.listening, devices = r.devices || [];
      const [title, sub] = !r.supported ? ['Bluetooth tidak tersedia', 'HP ini tidak punya Bluetooth.'] : !r.permitted ? ['Perlu izin Bluetooth', 'Izinkan Chit menemukan perangkat di sekitar.']
        : !r.enabled ? ['Bluetooth mati', 'Nyalakan Bluetooth untuk chat tanpa internet.'] : !r.listening ? ['Belum siap', r.error || 'Ketuk Cek lagi.'] : ['Siap menerima sambungan', 'Buka Chit di kedua HP, jaraknya sekitar 10 meter.'];
      const list = el('div', { class: 'bt-list' }, el('div', { class: 'bt-head' }, 'HP yang sudah dipasangkan', el('button', { type: 'button', onclick: draw }, 'Muat ulang')));
      for (const d of devices) {
        const row = el('button', { class: 'bt-row', type: 'button', onclick: () => { if (list.classList.contains('wait')) return; row.classList.add('busy'); list.classList.add('wait'); row.querySelector('.go').textContent = ''; pairing = { update() {} }; N.btConnect(d.address); } },
          mkRipple(), avatar(d.address, d.name, 'size-medium'), el('span', { class: 'conn-tx' }, el('b', {}, d.name)), el('span', { class: 'go' }, 'Sambung'));
        list.append(row);
      }
      if (!devices.length) list.append(el('div', { class: 'empty' }, 'Belum ada. Pasangkan kedua HP dulu di setelan Bluetooth Android, lalu muat ulang.'));
      root.replaceChildren(el('div', { class: 'bt-hero' + (ok ? '' : ' off') }, el('u'), el('u'), el('u'), el('div', { class: 'core' }, icon('bluetooth'))), el('div', { class: 'bt-title' }, title), el('p', { class: 'bt-sub' }, sub), ...(ok ? [list] : []),
        el('div', { class: 'row' }, ok || !r.supported ? null : el('button', { class: 'Button smaller translucent', type: 'button', onclick: draw }, 'Cek lagi'), r.supported ? el('button', { class: 'Button smaller ' + (ok && devices.length ? 'translucent' : 'primary'), type: 'button', onclick: () => N.btAllow() }, r.permitted ? 'Setelan' : 'Beri izin') : null,
          el('button', { class: 'Button smaller translucent', type: 'button', onclick: () => { closeModal(); pairing = btPane = null; } }, 'Tutup')));
      pairing = null;
    };
    modal(el('h2', {}, 'Bluetooth'), root); btPane = draw; draw();
    overlay.addEventListener('dismiss', () => { pairing = btPane = null; });
  };
  window.chitBt = () => { if (btPane && overlay) btPane(); else bluetooth(); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && btPane && overlay && !document.querySelector('.bt-list.wait')) btPane(); });

  // Pemasangan: tata letak sama dengan versi web, tetapi satu kode cukup dan hanya sekali
  openHandshake = function (reconnectPid) {
    if (reconnectPid && reconnectPid.startsWith('bt:')) return bluetooth();
    if (reconnectPid) { N.retry(); toast('Mencoba lagi lewat Tor…'); return; }
    profile(); btPane = null;
    let mode = 'create', code = '', idle = null;
    const body = el('div'), segC = el('button', { class: 'on', type: 'button' }, 'Buat undangan'), segA = el('button', { type: 'button' }, 'Terima undangan'), status = el('div', { class: 'hs-status', id: 'torStatus' });
    const setMode = m => { mode = m; segC.classList.toggle('on', m === 'create'); segA.classList.toggle('on', m === 'accept'); draw(); };
    segC.onclick = () => setMode('create'); segA.onclick = () => setMode('accept');
    function draw() {
      body.textContent = ''; idle = null;
      if (mode === 'create') {
        const out = el('textarea', { class: 'field out', readonly: '', id: 'torMine', placeholder: 'Kode undangan akan muncul di sini' }), qr = el('div');
        const cp = el('button', { class: 'Button smaller translucent', type: 'button', onclick: () => { N.copy(code); toast('Tersalin'); } }, 'Salin'), sh = el('button', { class: 'Button smaller translucent', type: 'button', onclick: () => N.share(code) }, 'Bagikan');
        const show = () => { out.value = code; qr.replaceChildren(...(code ? [qrCanvas(code)] : [])); cp.hidden = sh.hidden = !code; };
        const gen = el('button', { class: 'Button smaller primary', type: 'button', onclick: () => { const c = N.invite(); if (!c) { toast('Tor belum siap, tunggu sebentar'); return; } code = c; show(); } }, 'Buat kode');
        body.append(el('div', { class: 'step' }, el('i', {}, '1'), 'Buat kode undangan'), out, qr, el('div', { class: 'row' }, cp, sh, gen), el('div', { class: 'step' }, el('i', {}, '2'), 'Minta temanmu memindai QR atau menempel kodenya. Chat terbuka sendiri.'));
        show();
      } else {
        const inp = el('textarea', { class: 'field', id: 'torTheirs', placeholder: 'Tempel kode undangan di sini' });
        const join = el('button', { class: 'Button smaller primary', type: 'button', onclick: () => { if (!inp.value.trim()) return; join.disabled = true; join.textContent = 'Menghubungi…'; idle = () => { join.disabled = false; join.textContent = 'Sambungkan'; }; N.join(inp.value); } }, 'Sambungkan');
        const got = c => { if (c) { inp.value = c; join.click(); } };
        body.append(el('div', { class: 'step' }, el('i', {}, '1'), 'Pindai atau tempel kode undangan'), inp, el('div', { class: 'row' },
          el('button', { class: 'Button smaller translucent', type: 'button', id: 'torScan', onclick: () => scanQR().then(got) }, 'Pindai QR'), el('button', { class: 'Button smaller translucent', type: 'button', id: 'torPic', onclick: () => photoQR().then(got) }, 'Foto QR'), join),
          el('div', { class: 'step' }, el('i', {}, '2'), 'Tunggu sampai tersambung, bisa sampai satu menit.'));
      }
    }
    const bt = el('button', { class: 'conn-card', type: 'button', id: 'btOpen', onclick: () => { closeModal(); bluetooth(); } }, mkRipple(), el('span', { class: 'conn-ic bt' }, icon('bluetooth')), el('span', { class: 'conn-tx' }, el('b', {}, 'Sambungkan lewat Bluetooth'), el('small', {}, 'Tanpa internet, untuk yang berdekatan')), icon('arrow-left'));
    modal(el('h2', {}, 'Chat baru'), el('p', {}, 'Tanpa server: cukup bertukar kode sekali. Setelah itu kalian tersambung sendiri lewat Tor.'),
      el('div', { class: 'seg' }, segC, segA), body, status, bt, el('div', { class: 'row' }, el('button', { class: 'Button smaller translucent', type: 'button', onclick: () => { closeModal(); pairing = null; } }, 'Tutup')));
    pairing = { update: () => { status.textContent = torText; status.classList.toggle('ok', /tersambung$/.test(torText)); }, idle: () => idle?.() };
    overlay.addEventListener('dismiss', () => { pairing = null; });
    draw(); pairing.update();
  };

  // WebView tidak bisa mengunduh blob: isinya diserahkan ke Android per potongan
  saveBlob = async (name, b) => {
    const id = N.saveStart(name, b.type || 'application/octet-stream'); if (!id) return toast('Tidak bisa menyimpan');
    for (let i = 0; i < b.size; i += 196608) { const u8 = new Uint8Array(await b.slice(i, i + 196608).arrayBuffer()); let s = ''; for (let j = 0; j < u8.length; j += 8192) s += String.fromCharCode.apply(null, u8.subarray(j, j + 8192)); if (!N.saveChunk(id, btoa(s))) return toast('Gagal menyimpan'); }
    toast(N.saveEnd(id) || 'Gagal menyimpan');
  };
  // bilah status Android mengikuti tema
  const theme = applyTheme;
  applyTheme = function () { theme(); N.theme(document.querySelector('meta[name=theme-color]').content, !!S.dark); };
  applyTheme();

  about = function () {
    modal(el('h2', {}, 'Tentang Chit (Tor)'), el('p', {}, 'Versi eksperimen. Pesan dikirim antar perangkat lewat jaringan Tor, tanpa server milik siapa pun. Kedua pihak harus aktif bersamaan. Riwayat hanya tersimpan di perangkat ini. Status: ' + torText),
      el('div', { class: 'row' }, el('button', { class: 'Button smaller primary', type: 'button', onclick: closeModal }, 'Mengerti')));
  };

  // nama bisa baru diisi atau diubah belakangan
  let sent = '';
  setInterval(() => { if (S.me.name && S.me.name !== sent) { sent = S.me.name; profile(); } }, 1000);
  profile();
  render();
  N.ready();
})();
