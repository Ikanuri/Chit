/* =========================================================================
   Media Chit: foto, video, file, pesan suara, pesan video bulat, serta balasan dan kutipan.
   Bubble, bar perekam, dan gambar gelombang mengikuti Telegram Web A (GPL-3.0-or-later).
   Isi media disimpan di IndexedDB; riwayat (localStorage) hanya menyimpan keterangannya.
   ======================================================================= */
const CHUNK = 16 * 1024;                 // ukuran potongan; cukup kecil untuk batas satu bingkai di semua jalur
const TX_WINDOW = 16;                    // potongan yang boleh belum dikonfirmasi penerima
const MAX_FILE = 50 * 1024 * 1024;
const MAX_ROUND_MS = 60000, MIN_REC_MS = 700;
const MEDIA_LABEL = { voice: '🎤 Pesan suara', round: '📹 Pesan video', photo: '📷 Foto', video: '🎬 Video', file: '📎 ' };
const mediaLabel = (x, cap) => x.k === 'file' ? MEDIA_LABEL.file + x.name : cap ? MEDIA_LABEL[x.k].split(' ')[0] + ' ' + cap : MEDIA_LABEL[x.k];
const fmtSize = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1).replace('.', ',') + ' MB';
const fmtDur = ms => { const t = Math.max(0, Math.round(ms / 1000)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
const clampN = (v, lo, hi, def) => Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : def;

/* ---------- Penyimpanan isi media ---------- */
const Media = (() => {
  const mem = new Map(), urls = new Map();   // mem: cadangan bila IndexedDB ditolak browser
  let dbp = null;
  const db = () => dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('chit_media', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('blob');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const run = async (mode, f) => { const t = (await db()).transaction('blob', mode), rq = f(t.objectStore('blob')); return new Promise((res, rej) => { t.oncomplete = () => res(rq.result); t.onerror = t.onabort = () => rej(t.error); }); };
  const key = (pid, m) => (m.out ? 'o:' : 'i:') + pid + ':' + m.id;
  return {
    async put(pid, m, blob) { const k = key(pid, m); try { await run('readwrite', s => s.put(blob, k)); } catch (_) { mem.set(k, blob); } },
    async get(pid, m) { const k = key(pid, m); if (mem.has(k)) return mem.get(k); try { return await run('readonly', s => s.get(k)); } catch (_) { return undefined; } },
    async del(pid, m) { const k = key(pid, m); mem.delete(k); const u = urls.get(k); if (u) { urls.delete(k); u.then(x => x && URL.revokeObjectURL(x)); } try { await run('readwrite', s => s.delete(k)); } catch (_) {} },
    url(pid, m) { const k = key(pid, m); if (!urls.has(k)) urls.set(k, this.get(pid, m).then(b => { if (!b) urls.delete(k); return b ? URL.createObjectURL(b) : null; })); return urls.get(k); },
  };
})();
const dropMedia = (pid, m) => {
  if (!m.media) return;
  if (tx[pid]?.m === m) endTx(pid);
  if (m.out && !m.media.up) sendRaw(pid, { t: 'fcancel', id: m.id });
  delete rx[pid + ':' + m.id]; if (player?.m === m) stopPlayer(); Media.del(pid, m);
};

/** Keterangan media dari lawan bicara tidak dipercaya: hanya bentuk yang dikenal yang diteruskan. */
function cleanMedia(x) {
  if (!x || typeof x !== 'object' || !Object.hasOwn(MEDIA_LABEL, x.k)) return null;
  const size = Math.floor(+x.size); if (!(size > 0 && size <= MAX_FILE)) return null;
  const mime = /^(image|video|audio)\/[\w.+-]{1,60}$/.test(x.mime) ? x.mime : 'application/octet-stream';
  const o = { k: x.k, size, mime, name: String(x.name || 'file').replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '_').slice(-120) };
  if (x.w && x.h) { o.w = clampN(x.w, 1, 20000, 1); o.h = clampN(x.h, 1, 20000, 1); }
  if (x.dur) o.dur = clampN(x.dur, 0, 864e5, 0);
  if (Array.isArray(x.wave)) o.wave = x.wave.slice(0, 64).map(v => Math.round(clampN(v, 0, 31, 0)));
  if (typeof x.th === 'string' && x.th.length < 6000 && /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(x.th)) o.th = x.th;
  return o;
}
const chunksOf = x => Math.ceil(x.size / CHUNK);

/* ---------- Transfer ----------
   Pengirim mengirim keterangan ('msg' + media), penerima menjawab 'fack' berisi jumlah potongan yang sudah ia punya.
   Karena itu melanjutkan setelah terputus cukup dengan mengirim keterangan yang sama sekali lagi. */
const tx = {}, rx = {}, prog = new Map();
const mediaHead = m => ({ t: 'msg', id: m.id, ts: m.ts, text: m.text, cap: m.cap, media: (({ k, size, mime, name, w, h, dur, wave, th }) => ({ k, size, mime, name, w, h, dur, wave, th }))(m.media), re: wireRe(m.re) });
function endTx(pid) { const t = tx[pid]; if (t) { clearTimeout(t.timer); delete tx[pid]; } }
async function flushMedia(pid) {
  const c = chatOf(pid);
  if (tx[pid] || !c || !c.caps || !isOpen(pid)) return;
  const m = c.msgs.find(x => x.out && x.media && !x.media.up && !x.media.fail); if (!m) return;
  const t = tx[pid] = { pid, m, total: chunksOf(m.media), acked: -1, next: 0, tries: 0 };
  t.blob = await Media.get(pid, m);
  if (tx[pid] !== t) return;
  if (!t.blob) { m.media.fail = true; endTx(pid); save(); refreshMsg(m); return flushMedia(pid); }
  sendRaw(pid, mediaHead(m)); armTx(t);
}
function armTx(t) {
  clearTimeout(t.timer);
  t.timer = setTimeout(() => {              // tidak ada kemajuan: ulangi dari potongan terakhir yang dikonfirmasi
    if (tx[t.pid] !== t) return;
    if (++t.tries > 4) return endTx(t.pid);   // dicoba lagi saat tersambung ulang
    t.acked = -1; sendRaw(t.pid, mediaHead(t.m)); armTx(t);
  }, 25000);
}
async function fillTx(t) {
  if (t.busy) return; t.busy = true;
  try {
    while (tx[t.pid] === t && t.acked >= 0 && t.next < t.total && t.next - t.acked < TX_WINDOW) {
      const i = t.next, u8 = new Uint8Array(await t.blob.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer());
      if (tx[t.pid] !== t || t.next !== i) continue;
      if (!sendRaw(t.pid, { t: 'file', id: t.m.id, i, d: btoa(String.fromCharCode.apply(null, u8)) })) break;
      t.next++;
    }
  } finally { t.busy = false; }
}
function onFack(pid, d) {
  const t = tx[pid]; if (!t || t.m.id !== d.id) return;
  const n = d.gone ? t.total : Math.floor(+d.n); if (!(n >= 0 && n <= t.total)) return;
  if (t.acked < 0) { t.acked = t.next = n; t.tries = 0; } else if (n > t.acked) { t.acked = n; t.next = Math.max(t.next, n); t.tries = 0; } else return;
  setProg(t.m, t.acked / t.total);
  if (t.acked === t.total) {
    t.m.media.up = true; if (t.m.st === 'pending') t.m.st = 'sent';
    endTx(pid); prog.delete(t.m); save(); refreshMsg(t.m); renderList(); if (cur === pid) renderMsgs(false);
    return flushMedia(pid);
  }
  armTx(t); fillTx(t);
}
async function onFile(pid, d) {
  const c = chatOf(pid), id = String(d.id), m = c?.msgs.find(x => !x.out && x.id === id && x.media), k = pid + ':' + id;
  if (!m) { sendRaw(pid, { t: 'fack', id, gone: true }); return; }
  const total = chunksOf(m.media);
  if (m.media.done) { sendRaw(pid, { t: 'fack', id, n: total }); return; }
  const r = rx[k] ||= { parts: [], n: 0 };
  if (r.saving) return;
  for (const o in rx) if (o !== k && o.startsWith(pid + ':')) delete rx[o];   // pengirim mengirim satu per satu
  if (d.i === r.n) {
    let u8; try { u8 = Uint8Array.from(atob(d.d), ch => ch.charCodeAt(0)); } catch (_) { return; }
    if (u8.length !== (r.n < total - 1 ? CHUNK : m.media.size - (total - 1) * CHUNK)) return;
    r.parts.push(u8); r.n++; setProg(m, r.n / total);
  }
  if (r.n === total) {
    r.saving = true; await Media.put(pid, m, new Blob(r.parts, { type: m.media.mime }));
    delete rx[k]; prog.delete(m); m.media.done = true;
    const read = cur === pid && !document.hidden; if (read) m.seen = true;
    save(); refreshMsg(m);
    sendRaw(pid, { t: 'fack', id, n: total }); sendRaw(pid, { t: 'ack', ids: [id], read });
  } else sendRaw(pid, { t: 'fack', id, n: r.n });
}
/** Dipanggil onData untuk pesan yang sudah ada (pengirim melanjutkan) maupun baru. */
function answerHead(pid, m) { const total = chunksOf(m.media); sendRaw(pid, { t: 'fack', id: m.id, n: m.media.done ? total : rx[pid + ':' + m.id]?.n || 0 }); if (m.media.done) sendRaw(pid, { t: 'ack', ids: [m.id], read: !!m.seen }); }
function setProg(m, p) { prog.set(m, p); const e = msgEls.get(m.id)?.querySelector('.cm-prog'); if (e) paintProg(e, m, p); }
function paintProg(e, m, p) { e.style.setProperty('--p', Math.max(.03, p)); const s = msgEls.get(m.id)?.querySelector('.cm-size'); if (s) s.textContent = fmtSize(m.media.size * p) + ' / ' + fmtSize(m.media.size); }
function refreshMsg(m) { const o = msgEls.get(m.id)?.querySelector('.cm-media'); if (o) o.replaceWith(mediaEl(m)); }

function sendMedia(kind, blob, info = {}, cap = '') {
  const c = chatOf(cur); if (!c) return false;
  if (!isOpen(cur)) { toast('Tidak tersambung'); return false; }
  if (!c.caps) { toast('Aplikasi Chit temanmu perlu diperbarui untuk menerima media'); return false; }
  if (!blob.size) { toast('File kosong'); return false; }
  if (blob.size > MAX_FILE) { toast('Terlalu besar. Maksimal ' + fmtSize(MAX_FILE)); return false; }
  const media = { k: kind, size: blob.size, mime: (blob.type || 'application/octet-stream').split(';')[0], name: info.name || kind, ...info };
  const m = { id: uid(), out: true, text: mediaLabel(media, cap), cap: cap || undefined, ts: Date.now(), st: 'pending', media, re: takeReply() };
  const pid = cur; c.msgs.push(m); save();
  Media.put(pid, m, blob).then(() => { renderList(); if (cur === pid) renderMsgs(true); if (tx[pid]) sendRaw(pid, mediaHead(m)); else flushMedia(pid); });
  return true;
}

/* ---------- Bubble media ---------- */
const canvasThumb = (src, w, h) => { try { const s = 40 / Math.max(w, h), cv = el('canvas', { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) }); cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height); return cv.toDataURL('image/jpeg', .6); } catch (_) { return undefined; } };
const progEl = m => el('div', { class: 'cm-prog', style: '--p:' + Math.max(.03, prog.get(m) || 0), html: '<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="21" pathLength="1"/></svg>' }, icon(m.out ? 'close' : 'download'));
const ready = m => m.out || m.media.done;
const busy = m => !m.media.fail && (m.out ? !m.media.up : !m.media.done);
function mediaEl(m) {
  const x = m.media, pid = msgsFor || cur;
  const cancel = e => { if (!m.out) return; e.stopPropagation(); removeMsg(m); };
  const spin = () => { const p = progEl(m); p.addEventListener('click', cancel); return p; };
  if (x.k === 'voice') return voiceEl(m, pid, spin);
  if (x.k === 'round') return roundEl(m, pid, spin);
  if (x.k === 'photo' || x.k === 'video') {
    const w = x.w || 4, h = x.h || 3, ratio = Math.min(2.2, Math.max(.55, w / h));
    const box = el('div', { class: 'cm-media cm-photo', style: `--ar:${ratio};--w:${Math.max(160, Math.min(w, 340, 420 * ratio))}px`, role: 'button', 'aria-label': x.k === 'photo' ? 'Foto' : 'Video' });
    if (x.th) box.append(el('img', { class: 'cm-th', src: x.th, alt: '' }));
    if (ready(m)) Media.url(pid, m).then(u => {
      if (!u) { box.append(el('span', { class: 'cm-gone' }, 'Isi media tidak ada lagi')); return; }
      const f = el(x.k === 'photo' ? 'img' : 'video', x.k === 'photo' ? { src: u, alt: 'Foto', class: 'cm-full', draggable: 'false' } : { src: u + '#t=0.1', class: 'cm-full', preload: 'metadata', playsinline: '', muted: '' });
      f.addEventListener(x.k === 'photo' ? 'load' : 'loadeddata', () => f.classList.add('on')); const th = box.querySelector('.cm-th'); if (th) th.after(f); else box.prepend(f);
    });
    if (busy(m)) box.append(spin()); else if (x.k === 'video') box.append(el('div', { class: 'cm-play' }, icon('play')));
    if (x.k === 'video' && x.dur) box.append(el('span', { class: 'cm-dur' }, fmtDur(x.dur)));
    box.addEventListener('click', () => { if (!menuEl && ready(m)) openViewer(m, pid); });
    return box;
  }
  const ext = (x.name.match(/\.([a-z0-9]{1,4})$/i) || [, 'file'])[1];
  const f = el('div', { class: 'cm-media cm-file', role: 'button' }, busy(m) ? spin() : el('div', { class: 'cm-ficon' }, icon(m.out ? 'document' : 'download'), el('b', {}, ext)),
    el('div', { class: 'cm-finfo' }, el('div', { class: 'cm-fname', dir: 'auto' }, x.name), el('div', { class: 'cm-size' }, x.fail ? 'Gagal dikirim' : fmtSize(x.size))));
  f.addEventListener('click', () => { if (!menuEl && ready(m)) saveMedia(m, pid); });
  return f;
}
async function saveMedia(m, pid) {
  const b = await Media.get(pid, m); if (!b) return toast('Isi media tidak ada lagi');
  const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'video/webm': '.webm', 'video/mp4': '.mp4', 'audio/webm': '.webm', 'audio/mp4': '.m4a' }[m.media.mime] || '';
  const name = m.media.k === 'file' || /\.\w{2,4}$/.test(m.media.name) ? m.media.name : 'chit-' + new Date(m.ts).toISOString().slice(0, 19).replace(/[:T]/g, '-') + ext;
  saveBlob(name, b);
}
/** Diganti oleh lapisan APK, karena WebView tidak bisa mengunduh blob. */
let saveBlob = (name, b) => { const u = URL.createObjectURL(new Blob([b], { type: 'application/octet-stream' })), a = el('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); };

/* Penampil layar penuh */
let viewer = null;
function closeViewer() { if (!viewer) return false; const v = viewer; viewer = null; v.classList.remove('open'); setTimeout(() => v.remove(), 220); return true; }
async function openViewer(m, pid) {
  const u = await Media.url(pid, m); if (!u) return toast('Isi media tidak ada lagi');
  stopPlayer(); closeViewer();
  const v = el('div', { class: 'cm-view', role: 'dialog', 'aria-label': 'Penampil media' }, m.media.k === 'photo' ? el('img', { src: u, alt: 'Foto' }) : el('video', { src: u, controls: '', autoplay: '', playsinline: '' }),
    el('div', { class: 'cm-vbar' }, el('button', { class: 'Button smaller translucent round', type: 'button', 'aria-label': 'Tutup', onclick: closeViewer }, icon('close')),
      el('div', { class: 'cm-vinfo' }, el('b', {}, m.out ? 'Kamu' : chatOf(pid)?.name || ''), el('span', {}, fmtDay(m.ts) + ' ' + fmtTime(m.ts))),
      el('button', { class: 'Button smaller translucent round', type: 'button', 'aria-label': 'Simpan', onclick: () => saveMedia(m, pid) }, icon('download'))),
    m.cap ? el('div', { class: 'cm-vcap', dir: 'auto' }, m.cap) : null);
  v.addEventListener('click', e => { if (e.target === v || e.target.tagName === 'IMG') closeViewer(); });
  document.body.append(v); viewer = v; requestAnimationFrame(() => requestAnimationFrame(() => v.classList.add('open')));
}

/* ---------- Pemutar pesan suara dan video bulat ---------- */
let player = null;     // { m, a (audio/video), stop() }
function stopPlayer() { const p = player; player = null; if (p) { p.a.pause(); p.stop(); } }
/* renderWaveform (waveform.ts): batang 2 px berjarak 4 px, bagian yang belum diputar 50% */
function drawWave(cv, spikes, progress, color) {
  const W = spikes.length * 4, H = 23, dpr = Math.min(3, devicePixelRatio || 1);
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + 'px'; cv.style.height = H + 'px'; }
  const g = cv.getContext('2d'), peak = Math.max(1, ...spikes), path = new Path2D();
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); g.fillStyle = color;
  spikes.forEach((s, i) => { const h = Math.max(2, H * s / peak); path.roundRect ? path.roundRect(i * 4, (H - h) / 2, 2, h, 1) : path.rect(i * 4, (H - h) / 2, 2, h); });
  for (const [a, b, al] of [[0, progress * W, 1], [progress * W, W, .5]]) { g.save(); g.beginPath(); g.rect(a, 0, b - a, H); g.clip(); g.globalAlpha = al; g.fill(path); g.restore(); }
}
/* Rekaman MediaRecorder tidak mencantumkan durasi; memaksa pencarian ke ujung membuat browser menghitungnya. */
const fixDuration = a => new Promise(res => {
  const ok = () => { if (a.duration !== Infinity) return res(); const done = () => { a.removeEventListener('durationchange', done); clearTimeout(t); a.currentTime = 0; res(); }, t = setTimeout(done, 1500); a.addEventListener('durationchange', done); a.currentTime = 1e101; };
  if (a.readyState >= 1) ok(); else { a.addEventListener('loadedmetadata', ok, { once: true }); a.addEventListener('error', res, { once: true }); }
});
function voiceEl(m, pid, spin) {
  const x = m.media, spikes = x.wave?.length ? x.wave : Array(24).fill(2);
  const cv = el('canvas', { class: 'waveform-canvas' }), dur = el('p', { class: 'voice-duration' + (!m.out && !m.heard ? ' unread' : '') }, el('span', {}, fmtDur(x.dur || 0)));
  const btn = el('button', { class: 'Button toggle-play smaller primary round has-ripple', type: 'button', 'aria-label': 'Putar pesan suara' }, icon('play', 'cm-i1'), icon('pause', 'cm-i2'), mkRipple());
  const root = el('div', { class: 'cm-media Audio' + (m.out ? ' own' : '') }, el('div', { class: 'toogle-play-wrapper' }, btn, busy(m) ? spin() : null),
    el('div', { class: 'content' }, el('div', { class: 'waveform-wrapper' }, el('div', { class: 'waveform' }, cv)), dur));
  const paint = p => drawWave(cv, spikes, p, getComputedStyle(root).getPropertyValue('--cm-accent').trim() || '#3390ec');
  requestAnimationFrame(() => paint(0));
  async function play(from) {
    if (!ready(m)) return;
    if (player?.m === m) { const a = player.a; if (from != null) a.currentTime = from * total(a); if (a.paused || from != null) a.play(); else a.pause(); return; }
    stopPlayer();
    const u = await Media.url(pid, m); if (!u) return toast('Isi media tidak ada lagi');
    const a = new Audio(u), me = player = { m, a, stop: () => { root.classList.remove('playing'); paint(0); dur.firstChild.textContent = fmtDur(x.dur || 0); } };
    const tick = () => { if (player !== me) return; paint(Math.min(1, a.currentTime / total(a))); dur.firstChild.textContent = fmtDur(a.currentTime * 1000) + ' / ' + fmtDur(x.dur || 0); if (!a.paused) requestAnimationFrame(tick); };
    a.onplay = () => { root.classList.add('playing'); tick(); }; a.onpause = () => root.classList.remove('playing');
    a.onended = () => { if (player === me) stopPlayer(); }; a.onerror = () => { if (player === me) { stopPlayer(); toast('Format suara ini tidak bisa diputar di sini'); } };
    await fixDuration(a); if (player !== me) return;
    if (from) a.currentTime = from * total(a);
    a.play().catch(() => {}); if (!m.out && !m.heard) { m.heard = true; dur.classList.remove('unread'); save(); }
  }
  const total = a => Number.isFinite(a.duration) && a.duration > 0 ? a.duration : (x.dur || 1000) / 1000;
  btn.addEventListener('click', e => { e.stopPropagation(); play(); });
  cv.addEventListener('click', e => { const r = cv.getBoundingClientRect(); play((e.clientX - r.left) / r.width); });
  return root;
}
const roundIO = window.IntersectionObserver ? new IntersectionObserver(es => es.forEach(e => { const v = e.target; if (player?.a === v) return; if (e.isIntersecting) v.play().catch(() => {}); else v.pause(); }), { threshold: .3 }) : null;
function roundEl(m, pid, spin) {
  const x = m.media, vid = el('video', { playsinline: '', loop: '', preload: 'auto' }); vid.muted = true;
  const ring = el('div', { class: 'cm-ring', html: '<svg viewBox="0 0 240 240"><circle class="progress-circle" cx="120" cy="120" r="117" pathLength="1" transform="rotate(-90 120 120)" stroke-dasharray="1" stroke-dashoffset="1"/></svg>' });
  const dur = el('span', { class: 'cm-dur' }, el('span', {}, fmtDur(x.dur || 0)), icon('mic'));
  const root = el('div', { class: 'cm-media RoundVideo', role: 'button', 'aria-label': 'Pesan video' }, el('div', { class: 'video-wrapper' }, x.th ? el('img', { class: 'cm-th', src: x.th, alt: '' }) : null, vid), ring, dur, busy(m) ? spin() : null);
  if (ready(m)) Media.url(pid, m).then(u => { if (!u) return; vid.src = u; if (roundIO) roundIO.observe(vid); else vid.play().catch(() => {}); });
  const circle = ring.querySelector('circle'), len = () => Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : (x.dur || 1000) / 1000;
  root.addEventListener('click', () => {      // seperti Telegram: pratinjau berjalan tanpa suara, ketuk untuk memutar dengan suara
    if (menuEl || !ready(m) || !vid.src) return;
    if (player?.m === m) { if (vid.paused) vid.play(); else vid.pause(); return; }
    stopPlayer();
    const me = player = { m, a: vid, stop: () => { root.classList.remove('playing'); vid.muted = true; vid.loop = true; circle.setAttribute('stroke-dashoffset', 1); dur.firstChild.textContent = fmtDur(x.dur || 0); if (vid.isConnected) vid.play().catch(() => {}); } };
    vid.loop = false; vid.muted = false; vid.currentTime = 0; root.classList.add('playing');
    const tick = () => { if (player !== me) return; circle.setAttribute('stroke-dashoffset', 1 - Math.min(1, vid.currentTime / len())); dur.firstChild.textContent = fmtDur(vid.currentTime * 1000); requestAnimationFrame(tick); };
    vid.onended = () => { if (player === me) stopPlayer(); }; vid.play().catch(() => {}); tick();
  });
  return root;
}

/* ---------- Memilih dan mengirim lampiran ---------- */
function pickFiles(accept) {
  const i = el('input', { type: 'file', multiple: '', style: 'display:none', id: 'cmPick' }); if (accept) i.accept = accept;
  i.onchange = () => { const f = [...i.files]; i.remove(); if (f.length) previewFiles(f, !accept); };
  i.addEventListener('cancel', () => i.remove());
  document.body.append(i); i.click();
}
async function loadImage(file) {
  if (window.createImageBitmap) try { const b = await createImageBitmap(file, { imageOrientation: 'from-image' }); return { src: b, w: b.width, h: b.height }; } catch (_) {}
  const u = URL.createObjectURL(file), im = new Image(); im.src = u; try { await im.decode(); } finally { setTimeout(() => URL.revokeObjectURL(u), 5000); } return { src: im, w: im.naturalWidth, h: im.naturalHeight };
}
/** Foto dikecilkan ke 1600 px dan ditulis ulang sebagai JPEG; data EXIF (termasuk lokasi) ikut hilang. */
async function shrinkPhoto(file) {
  const im = await loadImage(file), s = Math.min(1, 1600 / Math.max(im.w, im.h)), w = Math.round(im.w * s), h = Math.round(im.h * s);
  const cv = el('canvas', { width: w, height: h }), g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(im.src, 0, 0, w, h);
  const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', .85)); if (!blob) throw new Error('gambar tidak terbaca');
  return { blob, info: { w, h, th: canvasThumb(cv, w, h), name: 'foto.jpg' } };
}
const videoInfo = file => new Promise(res => {
  const u = URL.createObjectURL(file), v = el('video', { preload: 'auto', playsinline: '' }); v.muted = true;
  const end = i => { clearTimeout(t); URL.revokeObjectURL(u); res(i); }, t = setTimeout(() => end({}), 4000);
  v.onloadeddata = () => { v.currentTime = Math.min(.1, (v.duration || 1) / 2); }; v.onerror = () => end({});
  v.onseeked = () => end({ w: v.videoWidth, h: v.videoHeight, dur: Number.isFinite(v.duration) ? v.duration * 1000 : 0, th: canvasThumb(v, v.videoWidth, v.videoHeight) });
  v.src = u;
});
const isPhoto = f => /^image\/(jpeg|png|webp|gif|bmp|avif|heic|heif)$/.test(f.type), isVideo = f => /^video\//.test(f.type);
function previewFiles(files, asFile) {
  files = files.slice(0, 10); const visual = files.every(f => isPhoto(f) || isVideo(f)); if (!visual) asFile = true;
  const urls = [], cap = el('input', { class: 'form-control cm-cap', placeholder: 'Tambahkan keterangan…', maxlength: 1000, 'aria-label': 'Keterangan' });
  const body = el('div', { class: 'cm-prev custom-scroll' });
  const draw = () => body.replaceChildren(...files.map(f => {
    if (!asFile) { const u = URL.createObjectURL(f); urls.push(u); return isPhoto(f) ? el('img', { src: u, alt: f.name }) : el('video', { src: u + '#t=0.1', muted: '', playsinline: '', preload: 'metadata' }); }
    return el('div', { class: 'cm-file' }, el('div', { class: 'cm-ficon' }, icon('document')), el('div', { class: 'cm-finfo' }, el('div', { class: 'cm-fname' }, f.name), el('div', { class: 'cm-size' }, fmtSize(f.size))));
  }));
  const sw = visual ? el('label', { class: 'cm-asfile' }, el('span', {}, 'Kirim sebagai file asli', el('small', {}, 'Tidak dikecilkan; data lokasi foto ikut terkirim')), el('span', { class: 'Switcher' }, el('input', { type: 'checkbox', ...(asFile ? { checked: '' } : {}), onchange: e => { asFile = e.target.checked; draw(); } }), el('span', { class: 'widget' }))) : null;
  const send = el('button', { class: 'Button smaller primary', type: 'button', id: 'cmSend', onclick: async () => {
    send.disabled = true; send.textContent = 'Menyiapkan…'; const text = cap.value.trim();
    for (let i = 0; i < files.length; i++) {
      const f = files[i], c = i === files.length - 1 ? text : '';
      try {
        if (f.size > MAX_FILE && (asFile || !isPhoto(f))) { toast(f.name + ' terlalu besar. Maksimal ' + fmtSize(MAX_FILE)); continue; }
        if (asFile) sendMedia('file', f, { name: f.name }, c);
        else if (f.type === 'image/gif') { const im = await loadImage(f); sendMedia('photo', f, { w: im.w, h: im.h, th: canvasThumb(im.src, im.w, im.h), name: f.name }, c); }
        else if (isPhoto(f)) { const p = await shrinkPhoto(f); sendMedia('photo', p.blob, p.info, c); }
        else sendMedia('video', f, { ...await videoInfo(f), name: f.name }, c);
      } catch (_) { sendMedia('file', f, { name: f.name }, c); }      // format yang tidak dikenali browser dikirim apa adanya
    }
    closeModal();
  } }, 'Kirim');
  draw();
  modal(el('h2', {}, files.length > 1 ? `Kirim ${files.length} ${visual ? 'media' : 'file'}` : asFile ? 'Kirim file' : isPhoto(files[0]) ? 'Kirim foto' : 'Kirim video'), body, cap, sw,
    el('div', { class: 'row' }, el('button', { class: 'Button smaller translucent', type: 'button', onclick: closeModal }, 'Batal'), send));
  overlay.classList.add('cm-attach');
  cap.addEventListener('keydown', e => { if (e.key === 'Enter') send.click(); });
}
const openAttach = btn => { const r = btn.getBoundingClientRect(); openMenu(btn, [
  { icon: 'photo', label: 'Foto atau video', fn: () => pickFiles('image/*,video/*') },
  { icon: 'document', label: 'File', fn: () => pickFiles('') },
  ...(canRecord() ? [{ icon: 'round', label: 'Pesan video', fn: () => startRec('round', true) }] : []),
], true, { x: r.right, y: r.top - 8 }); };

/* ---------- Perekam pesan suara dan video bulat ---------- */
let rec = null, recMode = 'voice';
try { if (localStorage.getItem('chit_rec') === 'round') recMode = 'round'; } catch (_) {}
const canRecord = () => !!(window.MediaRecorder && navigator.mediaDevices?.getUserMedia);
const recMime = v => (v ? ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'] : ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']).find(t => MediaRecorder.isTypeSupported(t));
const recMs = r => r.acc + (r.on ? performance.now() - r.t0 : 0);
async function startRec(mode, locked) {
  if (rec) return; if (call) return toast('Sedang dalam panggilan'); if (!chatOf(cur)?.caps) return toast('Aplikasi Chit temanmu perlu diperbarui untuk menerima media');
  stopPlayer();
  const r = rec = { mode, locked, pid: cur, chunks: [], peaks: [], acc: 0, on: false };
  recUI(r);
  try {
    r.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 }, video: mode === 'round' ? { facingMode: 'user', width: { ideal: 400 }, height: { ideal: 400 }, aspectRatio: { ideal: 1 }, frameRate: { ideal: 30, max: 30 } } : false });
  } catch (e) { if (rec === r) cancelRec(); return toast(e.name === 'NotAllowedError' ? 'Izin mikrofon/kamera ditolak' : 'Mikrofon/kamera tidak bisa dibuka'); }
  if (rec !== r) { r.stream.getTracks().forEach(t => t.stop()); return; }      // dilepas atau dibatalkan sebelum siap
  const mime = recMime(mode === 'round');
  r.mr = new MediaRecorder(r.stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 24000, videoBitsPerSecond: 450000 });
  r.mr.ondataavailable = e => { if (e.data.size) r.chunks.push(e.data); };
  try {
    r.ctx = new AudioContext(); r.ctx.resume(); const an = r.ctx.createAnalyser(); an.fftSize = 1024; r.ctx.createMediaStreamSource(new MediaStream(r.stream.getAudioTracks())).connect(an);
    const buf = new Uint8Array(1024); r.meter = setInterval(() => { if (!r.on) return; an.getByteTimeDomainData(buf); let p = 0; for (const v of buf) p = Math.max(p, Math.abs(v - 128)); r.peaks.push(p); }, 60);
  } catch (_) {}
  if (r.video) { r.video.srcObject = r.stream; r.video.play().catch(() => {}); r.circle.classList.add('ready'); }
  r.mr.start(1000); r.t0 = performance.now(); r.on = true; navigator.vibrate?.(15);
  const say = () => sendRaw(r.pid, { t: 'typing', k: mode }); say(); r.say = setInterval(() => r.on && say(), 2500);
  const tick = () => {
    if (rec !== r) return; const ms = recMs(r);
    r.time.textContent = fmtDur(Math.floor(ms / 1000) * 1000) + ',' + Math.floor(ms / 100) % 10; drawLive(r);
    if (r.ring) { r.ring.setAttribute('stroke-dashoffset', 1 - Math.min(1, ms / MAX_ROUND_MS)); if (ms >= MAX_ROUND_MS && r.on) { lockRec(r); pauseRec(r); } }
    requestAnimationFrame(tick);
  }; tick();
}
function drawLive(r) {
  const cv = r.wave, w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(3, devicePixelRatio || 1); if (!w) return;
  if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext('2d'), n = Math.floor(w / 4), p = r.peaks.slice(-n); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = getComputedStyle(cv).color;
  p.forEach((v, i) => { const s = Math.max(2, Math.min(1, v / 70) * 22); g.fillRect(w - (p.length - i) * 4, (h - s) / 2, 2, s); });
}
function pauseRec(r) { if (!r.on) return; r.acc = recMs(r); r.on = false; r.mr.pause(); r.root.classList.add('paused'); r.video?.pause(); }
function resumeRec(r) { if (r.on || !r.mr || r.mode === 'round' && r.acc >= MAX_ROUND_MS) return; r.mr.resume(); r.t0 = performance.now(); r.on = true; r.root.classList.remove('paused'); r.video?.play(); }
function lockRec(r) { if (r.locked) return; r.locked = true; r.root.classList.add('locked'); $('#sendBtn')?.classList.remove('holding'); document.body.classList.remove('cm-holding'); syncMain(); }
function recUI(r) {
  r.time = el('span', { class: 'VoiceRecordBar_timer' }, '0:00,0'); r.wave = el('canvas', { class: 'VoiceRecordBar_waveform' });
  r.root = el('div', { class: 'VoiceRecordBar_root voice-record-bar' + (r.locked ? ' locked' : ''), id: 'recBar' },
    el('button', { class: 'Button round translucent VoiceRecordBar_sideButton cm-rdel', type: 'button', 'aria-label': 'Batalkan rekaman', onclick: cancelRec }, icon('del', 'VoiceRecordBar_deleteIcon')),
    el('div', { class: 'VoiceRecordBar_pill' }, el('span', { class: 'VoiceRecordBar_control' }, el('i', { class: 'cm-dot' })), r.wave, el('span', { class: 'cm-slide' }, '‹ Geser untuk batal'), r.time),
    el('button', { class: 'Button round translucent VoiceRecordBar_sideButton cm-rpause', type: 'button', 'aria-label': 'Jeda atau lanjutkan', onclick: () => r.on ? pauseRec(r) : resumeRec(r) }, icon('pause', 'cm-i1'), icon('mic', 'cm-i2')));
  $('.message-input-wrapper').append(r.root); $('#composer').classList.add('recording');
  if (r.mode === 'round') {
    r.video = el('video', { playsinline: '', class: 'RoundVideoRecorder_video' }); r.video.muted = true;
    r.circle = el('div', { class: 'RoundVideoRecorder_root', id: 'recRound' }, r.video, el('div', { class: 'cm-ring', html: '<svg viewBox="0 0 240 240"><circle class="cm-recring" cx="120" cy="120" r="117" pathLength="1" transform="rotate(-90 120 120)" stroke-dasharray="1" stroke-dashoffset="1"/></svg>' }));
    r.shade = el('div', { class: 'cm-shade' }); r.ring = r.circle.querySelector('circle');
    $('#MiddleColumn').append(r.shade, r.circle); requestAnimationFrame(() => requestAnimationFrame(() => { r.circle.classList.add('open'); r.shade.classList.add('open'); }));
  }
  syncMain();
}
function closeRec(r) {
  clearInterval(r.meter); clearInterval(r.say); r.stream?.getTracks().forEach(t => t.stop()); r.ctx?.close().catch(() => {});
  r.root.remove(); $('#composer').classList.remove('recording'); document.body.classList.remove('cm-holding');
  const b = $('#sendBtn'); if (b) { b.classList.remove('holding'); b.style.transform = ''; }
  if (r.circle) { r.circle.classList.remove('open'); r.shade.classList.remove('open'); setTimeout(() => { r.circle.remove(); r.shade.remove(); }, 360); }
  syncMain();
}
function cancelRec() { const r = rec; if (!r) return; rec = null; if (r.mr && r.mr.state !== 'inactive') { r.mr.ondataavailable = null; r.mr.stop(); } closeRec(r); }
async function finishRec() {
  const r = rec; if (!r) return; const ms = recMs(r);
  if (!r.mr || ms < MIN_REC_MS) { cancelRec(); return toast(r.mode === 'round' ? 'Tahan untuk merekam video, lepas untuk mengirim' : 'Tahan untuk merekam suara, lepas untuk mengirim'); }
  const info = { dur: Math.round(ms) };
  if (r.video?.videoWidth) { const s = Math.min(r.video.videoWidth, r.video.videoHeight), cv = el('canvas', { width: 80, height: 80 }); cv.getContext('2d').drawImage(r.video, (r.video.videoWidth - s) / 2, (r.video.videoHeight - s) / 2, s, s, 0, 0, 80, 80); info.th = canvasThumb(cv, 80, 80); info.w = info.h = s; }
  if (r.mode === 'voice') { const n = Math.round(Math.min(44, 20 + ms / 700)), k = r.peaks, top = Math.max(1, ...k); info.wave = Array.from({ length: n }, (_, i) => { const s = k.slice(Math.floor(i * k.length / n), Math.max(Math.floor(i * k.length / n) + 1, Math.floor((i + 1) * k.length / n))); return Math.round(Math.max(0, ...s) / top * 31); }); }
  rec = null;
  await new Promise(res => { r.mr.onstop = res; r.mr.stop(); }); closeRec(r);
  if (cur !== r.pid) return;
  sendMedia(r.mode, new Blob(r.chunks, { type: (r.mr.mimeType || '').split(';')[0] || (r.mode === 'round' ? 'video/webm' : 'audio/webm') }), { ...info, name: r.mode === 'round' ? 'pesan-video' : 'pesan-suara' });
}
/** Tombol utama: kirim bila ada teks; selain itu mikrofon/kamera. Tahan = rekam, lepas = kirim, geser kiri = batal, geser atas = kunci. */
function syncMain() {
  const b = $('#sendBtn'), ta = $('#inp'); if (!b || !ta) return;
  const has = !!ta.value.trim(), mode = has || rec?.locked ? 'send' : canRecord() ? recMode : 'send';
  b.dataset.mode = mode; b.disabled = mode === 'send' && !has && !rec; b.classList.toggle('ready', !b.disabled);
  b.setAttribute('aria-label', mode === 'send' ? 'Kirim' : mode === 'round' ? 'Rekam pesan video' : 'Rekam pesan suara');
}
function wireMain(b, sendText) {
  let hold, sx, sy, press = false;
  b.addEventListener('contextmenu', e => e.preventDefault());
  b.addEventListener('mousedown', e => e.preventDefault());           // papan ketik tidak menutup saat tombol disentuh
  b.addEventListener('pointerdown', e => {
    if (e.button || b.dataset.mode === 'send') return;
    press = true; sx = e.clientX; sy = e.clientY; b.setPointerCapture(e.pointerId);
    hold = setTimeout(() => { hold = null; b.classList.add('holding'); document.body.classList.add('cm-holding'); startRec(recMode, false); }, 220);
  });
  b.addEventListener('pointermove', e => {
    if (!press || !rec || rec.locked) return; const dx = Math.min(0, e.clientX - sx), dy = Math.min(0, e.clientY - sy);
    if (dx < -110) { press = false; cancelRec(); navigator.vibrate?.(20); return; }
    if (dy < -70) { press = false; b.style.transform = ''; lockRec(rec); navigator.vibrate?.(15); return; }
    b.style.transform = Math.abs(dx) > Math.abs(dy) ? `translateX(${dx}px)` : `translateY(${dy}px)`; rec.root.style.setProperty('--slide', dx / 2 + 'px');
  });
  const up = e => {
    if (!press) return; press = false; b.style.transform = '';
    if (hold) {
      clearTimeout(hold); hold = null; if (e.type !== 'pointerup') return;
      if (e.pointerType === 'mouse') { startRec(recMode, true); return; }
      recMode = recMode === 'voice' ? 'round' : 'voice'; try { localStorage.setItem('chit_rec', recMode); } catch (_) {} syncMain();
      toast(recMode === 'round' ? 'Tahan untuk merekam video' : 'Tahan untuk merekam suara'); return;
    }
    if (rec && !rec.locked) { if (e.type === 'pointerup') finishRec(); else cancelRec(); }
  };
  b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
  let wasRec = false; b.addEventListener('pointerdown', () => { wasRec = !!rec?.locked; }, true);
  b.addEventListener('click', e => { if (rec?.locked && (wasRec || !e.detail)) { finishRec(); return; } if (b.dataset.mode === 'send' && !rec) sendText(); else if (!e.detail && !rec) startRec(recMode, true); });
}

/* ---------- Balas dan kutip ---------- */
const QUOTE_MAX = 1024;
let reply = null;                     // { id, out, text, q, off }
const bodyText = m => m.media ? m.cap || '' : m.text;
const takeReply = () => { const r = reply; setReply(null); return r || undefined; };
const wireRe = r => r ? { id: r.id, own: r.out, text: r.text, q: r.q, off: r.off } : undefined;
function cleanRe(x) { if (!x || typeof x !== 'object' || !x.id) return undefined; return { id: String(x.id).slice(0, 40), out: !x.own, text: String(x.text || '').slice(0, QUOTE_MAX), ...(x.q ? { q: true, off: clampN(x.off, 0, 4000, 0) } : {}) }; }
const reName = (r, pid) => r.out ? 'Kamu' : chatOf(pid)?.name || 'Tanpa nama';
function embedEl(r, pid, composer) {
  const o = chatOf(pid)?.msgs.find(x => x.id === r.id), th = !r.q && o?.media?.th;
  const e = el('div', { class: 'EmbeddedMessage PeerColorWrapper_root PeerColorWrapper_withBar no-selection' + (r.q ? ' is-quote' : '') + (composer ? ' inside-input' : '') + (th ? ' with-thumb' : '') }, mkRipple(),
    th ? el('img', { class: 'embedded-thumb' + (o.media.k === 'round' ? ' round' : ''), src: th, alt: '' }) : null,
    el('div', { class: 'message-text' }, el('p', { class: 'embedded-text-wrapper' + (r.q && !composer ? ' multiline' : ''), dir: 'auto' }, r.text),
      el('div', { class: 'message-title' }, el('span', { class: 'embedded-sender-wrapper' }, el('span', { class: 'embedded-sender' }, composer ? (r.q ? 'Kutipan dari ' : 'Balas ke ') + reName(r, pid) : reName(r, pid))))), r.q ? icon('quote', 'cm-q') : null);
  if (!composer) e.addEventListener('click', ev => { ev.stopPropagation(); if (!menuEl) jumpTo(r); });
  return e;
}
function jumpTo(r) {
  const row = msgEls.get(r.id); if (!row) return toast('Pesan aslinya sudah tidak ada');
  row.scrollIntoView({ block: 'center', behavior: 'smooth' }); row.classList.add('focused'); setTimeout(() => row.classList.remove('focused'), 1600);
  if (!r.q || !window.Highlight || !CSS.highlights) return;
  const node = row.querySelector('.text-content')?.firstChild, s = node?.data || ''; let at = s.startsWith(r.text, r.off) ? r.off : s.indexOf(r.text); if (at < 0) return;
  const g = new Range(); g.setStart(node, at); g.setEnd(node, at + r.text.length); CSS.highlights.set('chit-quote', new Highlight(g)); setTimeout(() => CSS.highlights.delete('chit-quote'), 2200);
}
function setReply(r) {
  reply = r; const box = $('#replyBox'); if (!box) return;
  if (r) { box.replaceChildren(el('div', { class: 'ComposerEmbeddedMessage_inner' }, el('div', { class: 'embedded-left-icon' }, icon('reply')), embedEl(r, cur, true),
    el('button', { class: 'Button round translucent embedded-cancel', type: 'button', 'aria-label': 'Batal membalas', onclick: () => setReply(null) }, icon('close')))); }
  box.classList.toggle('open', !!r);
}
function replyTo(m, quote) {
  if (!isOpen(cur)) return toast('Tidak tersambung');
  cancelRec(); setReply({ id: m.id, out: m.out, text: (quote ? quote.text : bodyText(m) || m.text).slice(0, quote ? QUOTE_MAX : 200), ...(quote ? { q: true, off: quote.off } : {}) }); $('#inp')?.focus();
}
/** Bagian teks yang sedang diseleksi di dalam bubble (tetikus). */
function selectionIn(row) {
  const s = getSelection(), n = row.querySelector('.text-content')?.firstChild; if (!s.rangeCount || s.isCollapsed || !n) return null;
  const g = s.getRangeAt(0); if (g.startContainer !== n) return null;
  const end = g.endContainer === n ? g.endOffset : n.data.length, raw = n.data.slice(g.startOffset, end), text = raw.trim();
  return text ? { text, off: g.startOffset + raw.indexOf(text) } : null;
}
/** Pemilih kutipan untuk layar sentuh: ketuk kata awal lalu kata akhir, atau seret. */
function openQuote(m) {
  const src = bodyText(m), words = []; let a = -1, b = -1, drag = false, fresh = true;
  const box = el('div', { class: 'cm-quote custom-scroll', id: 'quoteText', dir: 'auto' });
  for (const g of src.matchAll(/\S+|\s+/g)) if (/\S/.test(g[0])) { const w = el('span', { 'data-w': words.length }, g[0]); words.push({ w, s: g.index, e: g.index + g[0].length }); box.append(w); } else box.append(g[0]);
  const ok = el('button', { class: 'Button smaller primary', type: 'button', id: 'quoteOk', disabled: '', onclick: () => { const lo = words[Math.min(a, b)].s, hi = words[Math.max(a, b)].e; closeModal(); replyTo(m, { text: src.slice(lo, hi), off: lo }); } }, 'Kutip');
  const paint = () => { const lo = Math.min(a, b), hi = Math.max(a, b); words.forEach((x, i) => { x.w.classList.toggle('on', a >= 0 && i >= lo && i <= hi); x.w.classList.toggle('first', i === lo); x.w.classList.toggle('last', i === hi); });
    ok.disabled = a < 0; };
  const at = e => { const t = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('#quoteText [data-w]'); return t ? +t.dataset.w : -1; };
  box.addEventListener('pointerdown', e => { const i = at(e); if (i < 0) return; if (a < 0 || !fresh) { a = b = i; fresh = true; } else { b = i; fresh = false; } drag = true; paint(); });
  box.addEventListener('pointermove', e => { if (!drag) return; const i = at(e); if (i >= 0 && i !== b) { b = i; fresh = false; paint(); } });
  for (const t of ['pointerup', 'pointercancel']) box.addEventListener(t, () => { drag = false; });
  modal(el('h2', {}, 'Kutip sebagian'), el('p', {}, 'Ketuk kata pertama lalu kata terakhir, atau seret di atas teks.'), box,
    el('div', { class: 'row' }, el('button', { class: 'Button smaller translucent', type: 'button', onclick: closeModal }, 'Batal'), ok));
  requestAnimationFrame(() => { if (box.scrollHeight > box.clientHeight + 2) box.style.touchAction = 'pan-y'; });
}
/** Geser bubble ke kiri untuk membalas, seperti di Telegram. */
function wireSwipe(row, m) {
  let sx, sy, dx = 0, mode = 0; const arrow = el('div', { class: 'cm-swipe' }, icon('reply'));
  row.addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; mode = e.touches.length > 1 ? 2 : 0; }, { passive: true });
  row.addEventListener('touchmove', e => {
    if (mode === 2) return; const x = e.touches[0].clientX - sx, y = e.touches[0].clientY - sy;
    if (!mode) { if (Math.abs(x) < 10 && Math.abs(y) < 10) return; mode = x < 0 && Math.abs(x) > Math.abs(y) * 1.4 && isOpen(cur) ? 1 : 2; if (mode === 2) return; row.append(arrow); row.classList.add('cm-swiping'); }
    const was = dx <= -52; dx = Math.max(-84, Math.min(0, x + 10)); row.style.setProperty('--sx', dx + 'px'); row.style.setProperty('--sp', Math.min(1, -dx / 52)); if (!was && dx <= -52) navigator.vibrate?.(10);
  }, { passive: true });
  const end = e => { if (mode !== 1) return; mode = 0; row.classList.remove('cm-swiping'); row.style.setProperty('--sx', '0px'); row.style.setProperty('--sp', 0); setTimeout(() => arrow.remove(), 220); if (e.type === 'touchend' && dx <= -52) replyTo(m); };
  row.addEventListener('touchend', end); row.addEventListener('touchcancel', end);
  row.addEventListener('dblclick', e => { if (matchMedia('(pointer:fine)').matches && !e.target.closest('.cm-media,.EmbeddedMessage')) { getSelection().removeAllRanges(); replyTo(m); } });
}
function removeMsg(m) {
  const pid = cur, c = chatOf(pid); if (!c) return; dropMedia(pid, m); msgEls.get(m.id)?.classList.remove('open');
  setTimeout(() => { c.msgs = c.msgs.filter(x => x !== m); save(); if (cur === pid) renderMsgs(false); renderList(); flushMedia(pid); }, 200);
}
