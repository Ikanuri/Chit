'use strict';
/* =========================================================================
   Chit (chat mini yang portabel): chat peer-to-peer lewat WebRTC DataChannel, satu file, tanpa server.
   Signaling dilakukan manual (salin-tempel kode). STUN publik hanya untuk
   mengetahui alamat publik; pesan tidak pernah lewat server mana pun.
   ======================================================================= */
const $ = (s, r = document) => r.querySelector(s);
const ICON = CHIT_ICONS;   // ikon asli Telegram Web A (src/assets/icons), disisipkan oleh tools/build.py
const GRADS = [['#ff885e','#ff516a'],['#ffcd6a','#ffa85c'],['#82b1ff','#665fff'],['#a0de7e','#54cb68'],['#53edd6','#28c9b7'],['#72d5fd','#2a9ef1'],['#e0a2f3','#d669ed']];

/* ---------- Keadaan & penyimpanan ---------- */
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
let S;
try { S = JSON.parse(localStorage.getItem('chit_v1') || localStorage.getItem('obrolan_v1')) } catch (_) {}
S = S || { me: { name: '', pid: uid() + uid() }, chats: [], dark: matchMedia('(prefers-color-scheme: dark)').matches };
const save = () => { try { localStorage.setItem('chit_v1', JSON.stringify(S)) } catch (_) {} };
const conns = {};            // pid -> koneksi aktif
let cur = null;              // pid chat yang sedang dibuka
let filter = '';
const typKind = {};          // pid -> 'voice' | 'round' bila sedang merekam
const typText = pid => ({ voice: 'sedang merekam suara', round: 'sedang merekam video' })[typKind[pid]] || 'sedang mengetik';
const typing = {};           // pid -> timeout

const chatOf = pid => S.chats.find(c => c.pid === pid);
const isOpen = pid => !!(conns[pid] && conns[pid].open);
const grad = pid => GRADS[[...pid].reduce((a, c) => a + c.charCodeAt(0), 0) % GRADS.length];
const initials = n => (n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const fmtTime = t => new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false }).replace('.', ':');
function fmtDay(t) {
  const d = new Date(t), n = new Date(), s = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((s(n) - s(d)) / 864e5);
  if (diff === 0) return 'Hari ini'; if (diff === 1) return 'Kemarin';
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric' });
}
function fmtList(t) {
  const d = new Date(t), n = new Date();
  if (d.toDateString() === n.toDateString()) return fmtTime(t);
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
}
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const k in attrs || {}) {
    if (k === 'class') e.className = attrs[k]; else if (k === 'html') e.innerHTML = attrs[k];
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]); else e.setAttribute(k, attrs[k]);
  }
  for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
/* ---------- Tampilan ----------
   Markup dan nama kelas di bagian ini mengikuti Telegram Web A (GPL-3.0-or-later); gayanya ada di upstream.css. */
const icon = (name, cls) => el('i', { class: 'icon icon-' + name + (cls ? ' ' + cls : ''), html: ICON[name] || '' });
const mkRipple = () => el('div', { class: 'ripple-container' });
const isMobile = () => innerWidth <= 600;
const REM = 16;
const AV_SIZE = { 'size-small': 2.125 * REM, 'size-medium': 2.75 * REM, 'size-large': 3.375 * REM, 'size-giant': 5.625 * REM };
function avatar(pid, name, cls = 'size-large') {
  const col = grad(pid)[1];
  return el('div', { class: 'Avatar no-photo ' + cls, style: `--_size:${AV_SIZE[cls] || 54}px;--color-user:${col}` },
    el('div', { class: 'inner' }, el('span', { class: 'letters' }, initials(name))));
}
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }

/* Riak (RippleEffect.tsx): gelombang dari titik sentuh, 700 ms. */
document.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  for (let n = e.target; n && n.nodeType === 1; n = n.parentElement) {
    const rc = n.querySelector(':scope > .ripple-container');
    if (!rc) continue;
    const r = n.getBoundingClientRect(), size = n.offsetWidth / 2;
    const w = el('div', { class: 'ripple-wave', style: `left:${e.clientX - r.x - size / 2}px;top:${e.clientY - r.y - size / 2}px;width:${size}px;height:${size}px;` });
    rc.append(w); setTimeout(() => w.remove(), 700);
    break;
  }
});

/* ---------- Daftar chat (berkunci; urutan baru dianimasikan dengan FLIP) ---------- */
const rowEls = new Map();   // pid -> elemen baris
function tickEl(m) {
  const read = m.st === 'read', two = m.st === 'delivered' || read;
  return el('div', { class: 'MessageOutgoingStatus' + (read ? ' is-read' : '') }, icon(m.st === 'pending' ? 'clock' : two ? 'dcheck' : 'check'));
}
function chatBadge(c) {
  const open = !!c.unread;
  return el('div', { class: 'ChatBadge_transition' + (open ? ' open shown' : '') }, open ? el('div', { class: 'ChatBadge_badge ChatBadge_unread' }, c.unread) : null);
}
function rowContent(c) {
  const last = c.msgs.at(-1), on = isOpen(c.pid), typ = !!typing[c.pid];
  const preview = typ ? el('span', { class: 'typing-status' }, typText(c.pid) + '…') : last ? (last.out ? 'Kamu: ' : '') + last.text.replace(/\s+/g, ' ') : 'Belum ada pesan';
  return [
    el('div', { class: 'status status-clickable' }, el('div', { class: 'avatar-wrapper' }, avatar(c.pid, c.name, 'size-large'),
      el('div', { class: 'avatar-badge-wrapper' }, el('div', { class: 'avatar-online avatar-badge' + (on ? ' avatar-online-shown' : '') })))),
    el('div', { class: 'info' },
      el('div', { class: 'info-row' }, el('div', { class: 'title' }, el('h3', { class: 'fullName' }, c.name)), el('div', { class: 'separator' }),
        last ? el('div', { class: 'LastMessageMeta' }, last.out ? tickEl(last) : null, el('span', { class: 'time' }, fmtList(last.ts))) : null),
      el('div', { class: 'subtitle' }, el('div', { class: 'last-message', dir: 'auto' }, preview), chatBadge(c)))
  ];
}
function makeRow(c) {
  const btn = el('div', { class: 'ListItem-button', role: 'button', tabindex: 0, onclick: () => openChat(c.pid), onkeydown: e => { if (e.key === 'Enter') openChat(c.pid); } });
  if (!isMobile()) btn.append(mkRipple());
  btn.append(...rowContent(c));
  return el('div', { class: 'ListItem Chat chat-item-clickable' + (isMobile() ? '' : ' has-ripple'), 'data-pid': c.pid }, btn);
}
const CHAT_H = 72;   // CHAT_HEIGHT_PX di Telegram Web A: baris diposisikan absolut dengan top = indeks * tinggi
function renderList() {
  const outer = $('#chatlist');
  let box = outer.querySelector(':scope > .cl-inner');
  if (!box) { box = el('div', { class: 'cl-inner', style: 'position:relative' }); outer.prepend(box); }
  const list = S.chats.filter(c => c.name.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => (b.msgs.at(-1)?.ts || b.created) - (a.msgs.at(-1)?.ts || a.created));
  outer.querySelector('.empty-list')?.remove();
  const before = new Map([...rowEls].map(([k, e]) => [k, e.getBoundingClientRect().top]));
  const keep = new Set(list.map(c => c.pid));
  for (const [k, e] of rowEls) if (!keep.has(k)) { e.remove(); rowEls.delete(k); }
  list.forEach((c, i) => {
    let row = rowEls.get(c.pid);
    if (!row) { row = makeRow(c); rowEls.set(c.pid, row); }
    else { const b = row.firstChild, rc = b.querySelector(':scope > .ripple-container'); b.replaceChildren(...(rc ? [rc] : []), ...rowContent(c)); }
    row.classList.toggle('selected', c.pid === cur);
    row.style.top = i * CHAT_H + 'px';
    if (box.children[i] !== row) box.insertBefore(row, box.children[i] || null);
  });
  box.style.height = list.length * CHAT_H + 'px';
  if (!list.length) {
    outer.append(el('div', { class: 'empty-list', style: 'white-space:pre-line' }, S.chats.length ? 'Tidak ditemukan.' : 'Belum ada chat.\nKetuk tombol pensil untuk menyambungkan dengan seseorang.'));
    return;
  }
  rowEls.forEach((e, k) => {            // FLIP: baris yang berpindah meluncur ke tempat barunya
    if (!before.has(k)) return;
    const dy = before.get(k) - e.getBoundingClientRect().top;
    if (!dy) return;
    e.style.transition = 'none'; e.style.transform = `translateY(${dy}px)`;
    requestAnimationFrame(() => requestAnimationFrame(() => { e.style.transition = 'transform .2s ease-out'; e.style.transform = ''; }));
  });
}

/* ---------- Header chat ---------- */
function renderHeader() {
  const c = chatOf(cur); if (!c) return;
  const on = isOpen(cur), typ = !!typing[cur];
  $('#callBtn').hidden = $('#vidBtn').hidden = !on;
  const st = typ ? el('span', { class: 'status typing' }, typText(cur), el('span', { class: 'dots' }, el('i'), el('i'), el('i')))
    : el('span', { class: 'status' }, el('span', { class: 'user-status' + (on ? ' online' : '') }, on ? 'online' : 'tidak tersambung'));
  $('#mtitle').replaceChildren(avatar(c.pid, c.name, 'size-medium'),
    el('div', { class: 'info' }, el('div', { class: 'title' }, el('h3', { class: 'fullName' }, c.name)), st));
}

/* ---------- Animasi ketik per huruf ----------
   Diadaptasi dari smooth_demo.html milik pemilik repo (SmoothTextEditingController di aplikasi The POS):
   huruf baru muncul dari skala 50% + transparan + turun 10% tinggi font, huruf yang dihapus mengecil + memudar,
   huruf lain bergeser mulus, kursor ikut meluncur (320 ms easeOutQuint). Teks asli textarea tetap sumber
   kebenaran (transparan); cermin hanya untuk tampilan. Cermin aktif selama teks satu baris, muat di lebar kolom
   (maks. 48 karakter) dan bukan komposisi IME; selebihnya kolom memakai teks aslinya sehingga multi-baris tetap jalan. */
function smoothInput(ta) {
  if (ta.__sm || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  ta.__sm = true;
  const DUR = 320, EASE = 'cubic-bezier(.22,1,.36,1)', MAXG = 48;
  const desc = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
  const host = ta.parentNode;
  const inner = el('span', { class: 'sm-in' }), mir = el('span', { class: 'sm-mir' }, inner);
  const caret = el('span', { class: 'sm-caret off' }), meas = el('span', { class: 'sm-meas' });
  host.append(mir, caret, meas); mir.style.display = 'none';
  let chars = [], prev = '', on = false, composing = false, advFont = '', advCache = {};
  const tx = n => { const v = getComputedStyle(n).translate; return !v || v === 'none' ? 0 : parseFloat(v) || 0; };
  function adv(ch) {
    const cs = getComputedStyle(ta);
    if (cs.font !== advFont) { advFont = cs.font; advCache = {}; }
    let w = advCache[ch];
    if (w === undefined) { meas.style.font = cs.font; meas.style.letterSpacing = cs.letterSpacing; meas.textContent = ch; w = advCache[ch] = meas.getBoundingClientRect().width; }
    return w;
  }
  const textW = (v, n = v.length) => { let w = 0; for (let i = 0; i < n && i < v.length; i++) w += adv(v[i]); return w; };
  function contentW() { const cs = getComputedStyle(ta); return ta.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0); }
  const fits = v => !v.includes('\n') && v.length <= MAXG && textW(v) <= contentW() - 2;
  function place() {
    const cs = getComputedStyle(ta);
    const pl = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.borderLeftWidth) || 0), pt = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.borderTopWidth) || 0);
    Object.assign(mir.style, { left: ta.offsetLeft + 'px', top: ta.offsetTop + 'px', width: ta.offsetWidth + 'px', height: ta.offsetHeight + 'px', font: cs.font, letterSpacing: cs.letterSpacing, paddingLeft: pl + 'px', paddingTop: pt + 'px', color: getComputedStyle(host).color });
    const fs = parseFloat(cs.fontSize) || 16, lh = parseFloat(cs.lineHeight) || fs * 1.3, ch = Math.round(fs * 1.2);
    Object.assign(caret.style, { height: ch + 'px', top: ta.offsetTop + pt + (lh - ch) / 2 + 'px', left: ta.offsetLeft + pl + 'px' });
  }
  const caretIndex = () => { try { return ta.selectionStart == null ? prev.length : ta.selectionStart; } catch (_) { return prev.length; } };
  function updateCaret() {
    let collapsed = true; try { collapsed = ta.selectionStart === ta.selectionEnd; } catch (_) {}
    const show = on && document.activeElement === ta && collapsed;
    caret.classList.toggle('off', !show);
    if (show) caret.style.transform = 'translateX(' + textW(prev, Math.min(caretIndex(), prev.length)) + 'px)';
  }
  const mk = ch => el('span', { class: 'sm-ch' }, ch);
  function fullRebuild(v) { inner.textContent = ''; chars = []; for (const c of v) { const n = mk(c); chars.push(n); inner.append(n); } prev = v; }
  function activate(v) { on = true; ta.classList.add('sm-hide'); mir.style.display = ''; place(); fullRebuild(v); updateCaret(); }
  function deactivate() { if (!on) return; on = false; ta.classList.remove('sm-hide'); mir.style.display = 'none'; caret.classList.add('off'); inner.textContent = ''; chars = []; prev = ''; }
  function refresh() { const v = desc.get.call(ta); if (!composing && fits(v)) { if (!on) activate(v); else if (v !== prev) fullRebuild(v); } else deactivate(); updateCaret(); }

  function animateDiff(prevV, curV) {
    let a = 0; const minLen = Math.min(prevV.length, curV.length);
    while (a < minLen && prevV[a] === curV[a]) a++;
    let b = 0; while (b < minLen - a && prevV[prevV.length - 1 - b] === curV[curV.length - 1 - b]) b++;
    const oldCh = chars.slice();
    const oldLeft = oldCh.map(n => n.offsetLeft + tx(n));                       // posisi lama + geseran yang sedang berjalan
    oldCh.forEach(n => { if (n.__flip) { n.__flip.cancel(); n.__flip = null; } });
    const ghosts = oldCh.slice(a, prevV.length - b).map((g, i) => {
      g.getAnimations().forEach(an => an.cancel());
      g.className = 'sm-ghost'; g.style.width = ''; g.style.left = oldLeft[a + i] + 'px'; g.style.top = '0px';
      g.style.height = inner.offsetHeight + 'px'; g.style.lineHeight = inner.offsetHeight + 'px';
      return g;
    });
    const created = [], next = oldCh.slice(0, a);
    for (let i = a; i < curV.length - b; i++) { const n = mk(curV[i]); n.style.width = '0px'; next.push(n); created.push(n); }
    next.push(...oldCh.slice(prevV.length - b));
    inner.textContent = ''; inner.append(...next, ...ghosts);
    chars = next; prev = curV;
    const fs = parseFloat(getComputedStyle(ta).fontSize) || 16, opt = { duration: DUR, easing: EASE, fill: 'both' };
    created.forEach(n => {                                                     // huruf baru: lebar slot 0 -> lebar huruf, muncul dari skala 50%
      const an = n.animate([{ width: '0px', opacity: 0, transform: `translateY(${fs * .1}px) scale(.5)` }, { width: adv(n.textContent) + 'px', opacity: 1, transform: 'none' }], opt);
      an.onfinish = () => { n.style.width = ''; an.cancel(); };
    });
    const suf = oldCh.length - b;                                              // huruf di kanan titik edit bergeser mulus (FLIP)
    for (let k = 0; k < b; k++) { const n = oldCh[suf + k], d = oldLeft[suf + k] - n.offsetLeft; if (Math.abs(d) > .5) n.__flip = n.animate([{ translate: d + 'px 0' }, { translate: '0 0' }], opt); }
    ghosts.forEach(g => { const an = g.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${fs * .1}px) scale(.5)` }], opt); an.onfinish = () => g.remove(); });
  }
  ta.addEventListener('input', e => {
    const cur = desc.get.call(ta);
    if (composing || e.isComposing || !fits(cur)) { deactivate(); return; }
    if (!on) { activate(cur); return; }                                        // dari teks biasa: tanpa animasi
    place(); if (cur !== prev) animateDiff(prev, cur);
    updateCaret(); requestAnimationFrame(updateCaret);
  });
  ta.addEventListener('compositionstart', () => { composing = true; deactivate(); });
  ta.addEventListener('compositionend', () => { composing = false; requestAnimationFrame(refresh); });
  for (const t of ['focus', 'blur', 'keyup', 'click', 'select', 'mouseup', 'touchend']) ta.addEventListener(t, () => requestAnimationFrame(() => { place(); updateCaret(); }));
  document.addEventListener('selectionchange', () => { if (document.activeElement === ta) updateCaret(); });
  Object.defineProperty(ta, 'value', { get: () => desc.get.call(ta), set: v => { desc.set.call(ta, v); requestAnimationFrame(refresh); }, configurable: true });   // diubah lewat kode: sinkron tanpa animasi
  if (window.ResizeObserver) new ResizeObserver(() => { place(); refresh(); }).observe(ta);
  addEventListener('resize', () => { place(); updateCaret(); });
  ta.__smPlace = place;
  refresh(); setTimeout(refresh, 100);
}

/* ---------- Composer ---------- */
function renderComposer() {
  const c = chatOf(cur), box = $('#composer'), off = $('#offline'); if (!c) return;
  const on = isOpen(cur);
  box.hidden = !on; off.hidden = on;
  if (!on && rec) cancelRec();
  if (!on) {
    off.replaceChildren(el('div', { class: 'messaging-disabled-inner' }, el('span', {}, 'Tidak tersambung'),
      el('button', { class: 'Button tiny primary has-ripple', type: 'button', onclick: () => openHandshake(cur) }, mkRipple(), 'Sambungkan ulang')));
    return;
  }
  if ($('#inp')) return;                  // jangan hancurkan input saat sedang mengetik
  const ta = el('textarea', { id: 'inp', class: 'form-control allow-selection', rows: 1, placeholder: ' ', enterkeyhint: 'send', 'aria-label': 'Pesan' });
  const ph = el('span', { class: 'placeholder-text', 'aria-hidden': 'true' }, 'Pesan');
  const emo = el('button', { class: 'Button composer-action-button symbol-menu-button translucent round smaller has-ripple', type: 'button', 'aria-label': 'Emoji', title: 'Emoji' }, icon('smile'), mkRipple());
  const send = el('button', { class: 'Button send main-button default secondary round click-allowed has-ripple', id: 'sendBtn', type: 'button', 'aria-label': 'Kirim', disabled: '' }, icon('send', 'icon-new-send'), icon('mic', 'cm-mic'), icon('round', 'cm-round'), mkRipple());
  const att = el('button', { class: 'Button composer-action-button translucent round smaller has-ripple', id: 'attBtn', type: 'button', 'aria-label': 'Lampirkan', title: 'Lampirkan' }, icon('attach'), mkRipple());
  const grow = () => {
    ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 160) + 'px';
    syncMain(); ph.classList.toggle('hidden', !!ta.value);
  };
  let lastTyp = 0;
  ta.addEventListener('input', () => { grow(); if (Date.now() - lastTyp > 2500) { lastTyp = Date.now(); sendRaw(cur, { t: 'typing' }); } });
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer:coarse)').matches) { e.preventDefault(); go(); } });
  const go = () => { const v = ta.value.trim(); if (!v) return; sendText(v); ta.value = ''; grow(); ta.focus(); };
  wireMain(send, go);
  att.addEventListener('click', () => openAttach(att));
  ta.addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); previewFiles(f, false); } });
  box.replaceChildren(el('div', { class: 'composer-wrapper' }, el('div', { class: 'ComposerEmbeddedMessage', id: 'replyBox' }), el('div', { class: 'message-input-wrapper' },
    el('div', { id: 'message-input-text' }, el('div', { class: 'input-scroller' }, el('div', { class: 'input-scroller-content' }, ta, ph))), el('div', { class: 'composer-action-buttons' }, emo, att))), send);
  syncMain();
  emo.addEventListener('click', () => openEmoji(emo, e => { ta.focus(); ta.setRangeText(e, ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }));
  smoothInput(ta);
}

/* ---------- Daftar pesan (berkunci: hanya pesan baru yang dianimasikan) ---------- */
const msgEls = new Map(), dayEls = new Map();
let msgsFor = null, unreadMark = null;   // unreadMark: { pid, id } pesan pertama yang belum dibaca saat chat dibuka
const dividerEl = el('div', { class: 'unread-divider local-action-message' }, el('span', {}, 'Pesan belum dibaca'));
const APPENDIX = own => {
  const path = own ? 'M6 17H0V0c.193 2.84.876 5.767 2.05 8.782.904 2.325 2.446 4.485 4.625 6.48A1 1 0 016 17z' : 'M3 17h6V0c-.193 2.84-.876 5.767-2.05 8.782-.904 2.325-2.446 4.485-4.625 6.48A1 1 0 003 17z';
  return `<svg width="9" height="20" class="svg-appendix"><defs><filter x="-50%" y="-14.7%" width="200%" height="141.2%" filterUnits="objectBoundingBox" id="messageAppendix${own ? 'O' : 'I'}"><feOffset dy="1" in="SourceAlpha" result="so"/><feGaussianBlur stdDeviation="1" in="so" result="sb"/><feColorMatrix values="0 0 0 0 0.0621962482 0 0 0 0 0.138574144 0 0 0 0 0.185037364 0 0 0 0.15 0" in="sb"/></filter></defs><g class="appendix-parts" fill="none" fill-rule="evenodd"><path d="${path}" fill="#000" filter="url(#messageAppendix${own ? 'O' : 'I'})"/><path d="${path}" fill="${own ? '#E1FFC7' : '#FFF'}" class="corner"/></g></svg>`;
};
function msgEl(m) {
  const own = m.out;
  const meta = el('span', { class: 'MessageMeta', dir: 'ltr' }, el('span', { class: 'message-time' }, fmtTime(m.ts)), own ? tickEl(m) : null);
  const text = bodyText(m), k = m.media?.k, bare = k && !text;
  const inner = el('div', { class: 'content-inner' }, m.re ? embedEl(m.re, msgsFor || cur, false) : null, k ? mediaEl(m) : null,
    bare ? meta : el('div', { class: 'text-content clearfix with-meta' + (own ? ' with-outgoing-icon' : ''), dir: 'auto' }, text, meta));
  const content = el('div', { class: 'message-content has-shadow has-solid-background' + (k ? ' cm-has cm-k-' + k + (bare ? ' cm-bare' : '') : ' text') + (m.re ? ' cm-re' : '') }, inner);
  const row = el('div', { class: 'Message message-list-item allow-selection' + (own ? ' own' : ''), id: 'message-' + m.id, 'data-message-id': m.id },
    el('div', { class: 'message-content-wrapper can-select-text' }, content));
  row.addEventListener('contextmenu', e => { e.preventDefault(); clearTimeout(pressT); if (!menuEl) msgMenu(m, row, e); });
  wireSwipe(row, m);
  let pressT; row.addEventListener('touchstart', e => { const t = e.touches[0]; pressT = setTimeout(() => { if (!menuEl) msgMenu(m, row, t); }, 520); }, { passive: true });
  for (const ev of ['touchend', 'touchmove', 'touchcancel']) row.addEventListener(ev, () => clearTimeout(pressT), { passive: true });
  return row;
}
function patchMsg(row, m, first, last) {
  row.classList.toggle('first-in-group', first); row.classList.toggle('last-in-group', last); row.classList.toggle('last-in-list', false);
  const content = row.querySelector('.message-content'), has = !!content.querySelector('.svg-appendix');
  if (last !== has) { if (last) content.insertAdjacentHTML('beforeend', APPENDIX(m.out)); else content.querySelector('.svg-appendix').remove(); }
  content.classList.toggle('has-appendix', last);
  const meta = content.querySelector('.MessageMeta'), old = meta.querySelector('.MessageOutgoingStatus');
  if (m.out) { const t = tickEl(m); if (!old) meta.append(t); else if (old.className !== t.className || old.innerHTML !== t.innerHTML) old.replaceWith(t); }
}
function renderMsgs(stick = true) {
  const c = chatOf(cur), sc = $('#msgs'), wrap = $('#wrap'); if (!c) return;
  const fresh = msgsFor !== cur;
  if (fresh) { wrap.textContent = ''; msgEls.clear(); dayEls.clear(); msgsFor = cur; }
  const near = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 140;
  const ids = new Set(c.msgs.map(m => m.id));
  for (const [id, e] of msgEls) if (!ids.has(id)) { e.remove(); msgEls.delete(id); }
  const days = [];
  c.msgs.forEach((m, i) => { const d = fmtDay(m.ts); const g = days.at(-1); if (g && g.d === d) g.items.push(i); else days.push({ d, items: [i] }); });
  for (const [d, e] of dayEls) if (!days.some(x => x.d === d)) { e.remove(); dayEls.delete(d); }
  let added = false, usedDivider = false;
  days.forEach((g, gi) => {
    let grp = dayEls.get(g.d);
    if (!grp) { grp = el('div', { class: 'message-date-group' }, el('div', { class: 'sticky-date' }, el('span', { class: 'sticky-date-text' }, g.d))); dayEls.set(g.d, grp); }
    if (wrap.children[gi] !== grp) wrap.insertBefore(grp, wrap.children[gi] || null);
    let pos = 1;                                                              // anak ke-0 adalah tanggal
    g.items.forEach((idx) => {
      const m = c.msgs[idx], p = c.msgs[idx - 1], n = c.msgs[idx + 1];
      if (unreadMark && unreadMark.pid === cur && unreadMark.id === m.id) { if (grp.children[pos] !== dividerEl) grp.insertBefore(dividerEl, grp.children[pos] || null); pos++; usedDivider = true; }
      const first = !p || p.out !== m.out || fmtDay(p.ts) !== g.d, last = !n || n.out !== m.out || fmtDay(n.ts) !== g.d;
      let row = msgEls.get(m.id);
      if (!row) {
        row = msgEl(m); msgEls.set(m.id, row);
        if (fresh) row.classList.add('open', 'shown');
        else { row.classList.add('is-just-added', 'just-mounted'); added = true; requestAnimationFrame(() => requestAnimationFrame(() => row.classList.add('open', 'shown'))); }
      }
      patchMsg(row, m, first, last);
      if (grp.children[pos] !== row) grp.insertBefore(row, grp.children[pos] || null);
      pos++;
    });
  });
  if (!usedDivider) dividerEl.remove();
  wrap.querySelectorAll('.last-in-list').forEach(e => e.classList.remove('last-in-list'));
  wrap.querySelector('.message-date-group:last-child > .Message:last-child')?.classList.add('last-in-list');
  if (stick || near) { sc.style.scrollBehavior = fresh ? 'auto' : 'smooth'; sc.scrollTop = sc.scrollHeight; if (fresh) sc.style.scrollBehavior = ''; }
  else if (added) { downUnread++; }
  updateDown();
}

/* Tombol gulir ke bawah dengan penghitung pesan baru */
let downUnread = 0;
function updateDown() {
  const sc = $('#msgs'), far = sc.scrollHeight - sc.scrollTop - sc.clientHeight > 220;
  if (!far) downUnread = 0;
  $('#fabDown').classList.toggle('revealed', far);
  const b = $('#downBadge'); b.hidden = !downUnread; b.textContent = downUnread;
}

function setLeftOpen(open) {
  const m = $('#Main');
  if (m.classList.contains('left-column-open') === open) return;
  m.classList.add('left-column-animating'); m.classList.toggle('left-column-open', open);
  clearTimeout(setLeftOpen.t); setLeftOpen.t = setTimeout(() => m.classList.remove('left-column-animating'), 450);
}
function render() {
  renderList();
  const has = cur && chatOf(cur);
  $('#chatview').hidden = !has;
  $('#empty').hidden = !!has;
  setLeftOpen(!has);
  if (has) { renderHeader(); renderComposer(); }
}
function openChat(pid) {
  const switching = cur !== pid;
  cur = pid; const c = chatOf(pid); c.unread = 0; downUnread = 0;
  if (switching) { cancelRec(); stopPlayer(); reply = null; $('#composer').replaceChildren(); msgsFor = null; }
  const firstUnread = c.msgs.find(m => !m.out && !m.seen);
  if (switching) unreadMark = firstUnread ? { pid, id: firstUnread.id } : null;
  render(); renderMsgs(true); markRead(pid); save();
  if (switching) { const l = $('#msgs'); l.classList.remove('chit-fade'); void l.offsetWidth; l.classList.add('chit-fade'); }   // pudar saat berganti chat
  if (!matchMedia('(pointer:coarse)').matches) $('#inp')?.focus();
}
function closeChat() { cancelRec(); stopPlayer(); reply = null; $('#composer').replaceChildren(); cur = null; msgsFor = null; unreadMark = null; render(); }
function markRead(pid) {
  const c = chatOf(pid); if (!c) return;
  const ids = c.msgs.filter(m => !m.out && !m.seen && (!m.media || m.media.done)).map(m => { m.seen = true; return m.id; });
  if (ids.length) sendRaw(pid, { t: 'ack', ids, read: true });
}

/* Menu konteks pesan: salin / hapus (lokal) */
function msgMenu(m, row, ev) {
  const text = bodyText(m), sel = selectionIn(row), has = m.media && ready(m) && m.media.k !== 'voice', pid = cur;
  row.classList.add('has-menu-open');
  openMenu(null, [
    { icon: 'reply', label: 'Balas', fn: () => replyTo(m) },
    ...(sel ? [{ icon: 'quote', label: 'Kutip yang dipilih', fn: () => replyTo(m, sel) }] : /\s/.test(text.trim()) ? [{ icon: 'quote', label: 'Kutip sebagian', fn: () => openQuote(m) }] : []),
    ...(text ? [{ icon: 'copy', label: 'Salin teks', fn: async () => { try { await navigator.clipboard.writeText(sel ? sel.text : text); toast('Tersalin'); } catch (_) { toast('Gagal menyalin'); } } }] : []),
    ...(has ? [{ icon: 'download', label: 'Simpan', fn: () => saveMedia(m, pid) }] : []),
    { icon: 'del', label: 'Hapus di sini', danger: true, fn: () => removeMsg(m) },
  ], false, { x: ev.clientX, y: ev.clientY }, () => row.classList.remove('has-menu-open'));
}

/* ---------- Kirim / terima ---------- */
function sendRaw(pid, obj) { const c = conns[pid]; if (c && c.open && c.dc.readyState === 'open') { try { c.dc.send(JSON.stringify(obj)); return true } catch (_) {} } return false; }
function sendText(text) {
  const c = chatOf(cur); if (!c) return;
  const m = { id: uid(), out: true, text, ts: Date.now(), st: 'pending', re: reply || undefined };
  if (sendRaw(cur, { t: 'msg', id: m.id, text, ts: m.ts, re: wireRe(m.re) })) m.st = 'sent'; else { toast('Tidak tersambung'); return; }
  setReply(null);
  c.msgs.push(m); save(); renderList(); renderMsgs(true);
}
function onData(conn, d) {
  if (d.t === 'hello') {
    const pid = String(d.pid || '').slice(0, 64), name = String(d.name || 'Tanpa nama').slice(0, 40);
    if (!pid || pid === S.me.pid) { conn.pc.close(); return; }
    conn.pid = pid; conns[pid] = conn; conn.polite = S.me.pid > pid;   // yang sopan mengalah saat dua offer bertabrakan
    let c = chatOf(pid);
    if (!c) { c = { pid, name, msgs: [], unread: 0, created: Date.now() }; S.chats.push(c); } else c.name = name;
    save(); sendRaw(pid, { t: 'caps', media: 1 });
    if (hs && hs.conn === conn) { closeModal(); }
    toast(name + ' tersambung');
    openChat(pid);
    return;
  }
  const pid = conn.pid; if (!pid) return; const c = chatOf(pid); if (!c) return;
  if (d.t === 'sdp') { onSdp(conn, d.d); return; }
  if (CALL_MSG.has(d.t)) { onCallMsg(pid, d); return; }
  if (d.t === 'caps') { c.caps = !!d.media; save(); flushMedia(pid); return; }
  if (d.t === 'fack') { onFack(pid, d); return; }
  if (d.t === 'file') { onFile(pid, d); return; }
  if (d.t === 'fcancel') { const x = c.msgs.find(q => !q.out && q.id === String(d.id) && q.media && !q.media.done); if (x) { delete rx[pid + ':' + x.id]; c.msgs = c.msgs.filter(q => q !== x); if (!x.seen && c.unread) c.unread--; save(); renderList(); if (cur === pid) renderMsgs(false); } return; }
  if (d.t === 'msg') {
    const media = d.media ? cleanMedia(d.media) : null; if (d.media && !media) return;
    const old = c.msgs.find(x => x.id === String(d.id));                       // pengirim melanjutkan transfer yang terputus
    if (old) { if (!old.out && old.media) answerHead(pid, old); return; }
    const m = { id: String(d.id).slice(0, 40), out: false, text: String(d.text).slice(0, 4000), ts: Date.now(), seen: false, re: cleanRe(d.re) };
    if (media) {
      m.media = media; m.cap = d.cap ? String(d.cap).slice(0, 1000) : undefined; m.text = mediaLabel(media, m.cap);
      c.msgs.push(m); clearTimeout(typing[pid]); delete typing[pid]; answerHead(pid, m);
      if (cur === pid && !document.hidden) { renderMsgs(false); renderHeader(); } else { c.unread = (c.unread || 0) + 1; if (document.hidden) document.title = '● Chit'; }
      save(); renderList(); return;
    }
    c.msgs.push(m); clearTimeout(typing[pid]); delete typing[pid];
    if (cur === pid && !document.hidden) { m.seen = true; sendRaw(pid, { t: 'ack', ids: [m.id], read: true }); renderMsgs(false); renderHeader(); }
    else { c.unread = (c.unread || 0) + 1; sendRaw(pid, { t: 'ack', ids: [m.id], read: false }); if (document.hidden) document.title = '● Chit'; }
    save(); renderList();
  } else if (d.t === 'ack') {
    let ch = false;
    for (const m of c.msgs) if (m.out && (d.ids || []).includes(m.id)) { const nx = d.read ? 'read' : 'delivered'; if (m.st !== 'read') { m.st = nx; ch = true; } }
    if (ch) { save(); renderList(); if (cur === pid) renderMsgs(false); }
  } else if (d.t === 'typing') {
    clearTimeout(typing[pid]); typKind[pid] = d.k; typing[pid] = setTimeout(() => { delete typing[pid]; renderList(); if (cur === pid) renderHeader(); }, 3000);
    renderList(); if (cur === pid) renderHeader();
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { document.title = 'Chit'; if (cur) { markRead(cur); const c = chatOf(cur); if (c) { c.unread = 0; save(); renderList(); } } } });

/* ---------- Panggilan suara/video ---------- */
let call = null;   // { pid, video, state: 'calling' | 'incoming' | 'active', stream, t0, timer, timeout }
const CALL_MSG = new Set(['call', 'accept', 'reject', 'busy', 'hangup']);
let incomingEl = null;
async function onSdp(c, d) {
  const pc = c.pc, collision = d.type === 'offer' && (c.making || pc.signalingState !== 'stable');
  if (!c.polite && collision) return;                    // pihak tidak sopan mengabaikan offer yang bertabrakan
  try { await pc.setRemoteDescription(d); if (d.type === 'offer') { await pc.setLocalDescription(); sendRaw(c.pid, { t: 'sdp', d: pc.localDescription.toJSON() }); } }
  catch (e) { console.warn('sdp', e); }
}
async function getMedia(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Mikrofon/kamera tidak tersedia di mode ini. Buka file lewat file:/// atau HTTPS.');
  try { return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { facingMode: 'user', width: { ideal: 640 } } : false }); }
  catch (e) { throw new Error(e.name === 'NotAllowedError' ? 'Izin mikrofon/kamera ditolak' : 'Mikrofon/kamera tidak bisa dibuka'); }
}
const mmss = ms => { const t = Math.floor(ms / 1000); return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); };
function callUI() {
  const box = $('#call');
  if (!call || call.state === 'incoming') { box.hidden = true; return; }
  const c = chatOf(call.pid);
  box.hidden = false; box.classList.toggle('audio', !call.video);
  $('#cname').textContent = c?.name || '';
  $('#cstat').textContent = call.state === 'calling' ? 'Memanggil…' : mmss(Date.now() - call.t0);
  $('#cav').replaceChildren(avatar(call.pid, c?.name || ''));
  if ($('#lv').srcObject !== call.stream) $('#lv').srcObject = call.stream;
  $('#cCam').hidden = !call.video;
}
function attachMedia() {
  const conn = conns[call.pid]; if (!conn) return;
  call.stream.getTracks().forEach(t => conn.pc.addTrack(t, call.stream));
  call.t0 = Date.now(); call.timer = setInterval(callUI, 1000); callUI();
}
async function startCall(video) {
  if (call) return toast('Sedang dalam panggilan'); cancelRec(); stopPlayer();
  const pid = cur; if (!pid || !isOpen(pid)) return toast('Tidak tersambung');
  const c = call = { pid, video, state: 'calling', stream: null };   // dipasang sebelum minta izin agar panggilan masuk bersamaan terdeteksi
  try { c.stream = await getMedia(video); } catch (e) { if (call === c) call = null; return toast(e.message); }
  if (call !== c || !isOpen(pid)) { c.stream.getTracks().forEach(t => t.stop()); if (call === c) call = null; return; }
  if (c.mutual) { c.state = 'active'; sendRaw(pid, { t: 'accept' }); attachMedia(); return; }   // lawan bicara menelepon duluan
  sendRaw(pid, { t: 'call', video }); callUI();
  c.timeout = setTimeout(() => { if (call === c && c.state === 'calling') { sendRaw(pid, { t: 'hangup' }); endCall('Tidak dijawab'); } }, 45000);
}
function showIncoming() {
  const c = chatOf(call.pid);
  incomingEl = mountDialog([el('h2', {}, c?.name || 'Panggilan masuk'),
    el('div', { style: 'display:flex;justify-content:center;margin:.25rem 0 .75rem' }, avatar(call.pid, c?.name || '', 'size-giant')),
    el('p', { style: 'text-align:center' }, call.video ? 'Panggilan video masuk…' : 'Panggilan suara masuk…'),
    el('div', { class: 'dialog-buttons' },
      el('button', { class: 'Button smaller primary', type: 'button', onclick: acceptCall }, 'Terima'),
      el('button', { class: 'Button smaller danger', type: 'button', onclick: () => { sendRaw(call.pid, { t: 'reject' }); endCall(); } }, 'Tolak'))], 'confirm');
  navigator.vibrate?.([300, 200, 300]);
}
async function acceptCall() {
  const c = call; if (!c || c.state !== 'incoming') return;
  let stream; try { stream = await getMedia(c.video); } catch (e) { toast(e.message); sendRaw(c.pid, { t: 'reject' }); return endCall(); }
  if (call !== c) { stream.getTracks().forEach(t => t.stop()); return; }
  closeDialog(incomingEl); incomingEl = null;
  c.stream = stream; c.state = 'active'; sendRaw(c.pid, { t: 'accept' }); attachMedia();
}
function onCallMsg(pid, d) {
  if (d.t === 'call') {
    if (call && call.pid === pid && call.state === 'calling') {     // saling menelepon bersamaan: langsung tersambung
      clearTimeout(call.timeout);
      if (call.stream) { call.state = 'active'; sendRaw(pid, { t: 'accept' }); attachMedia(); } else call.mutual = true;
      return;
    }
    if (call) { sendRaw(pid, { t: 'busy' }); return; }
    call = { pid, video: !!d.video, state: 'incoming' }; showIncoming(); return;
  }
  if (!call || call.pid !== pid) return;
  const name = chatOf(pid)?.name || 'Lawan bicara';
  if (d.t === 'accept' && call.state === 'calling') { clearTimeout(call.timeout); call.state = 'active'; attachMedia(); }
  else if (d.t === 'reject') endCall(name + ' menolak panggilan');
  else if (d.t === 'busy') endCall(name + ' sedang dalam panggilan lain');
  else if (d.t === 'hangup') endCall('Panggilan berakhir');
}
function endCall(msg) {
  const c = call; if (!c) return; call = null;
  clearInterval(c.timer); clearTimeout(c.timeout); closeDialog(incomingEl); incomingEl = null;
  c.stream?.getTracks().forEach(t => t.stop());
  const conn = conns[c.pid];
  if (conn) { try { conn.pc.getSenders().forEach(s => { if (s.track) conn.pc.removeTrack(s); }); } catch (_) {} conn.remote = new MediaStream(); }
  $('#rv').srcObject = null; $('#lv').srcObject = null; $('#call').hidden = true;
  $('#cMic').classList.remove('off'); $('#cCam').classList.remove('off');
  if (msg) toast(msg);
}

/* ---------- WebRTC & signaling manual ---------- */
// Tanpa internet (mode offline di jaringan lokal) STUN dilewati supaya kode langsung jadi.
const rtcCfg = () => ({ iceServers: navigator.onLine ? [{ urls: 'stun:stun.l.google.com:19302' }] : [] });
let hs = null;               // handshake yang sedang berlangsung
function newConn() {
  const pc = new RTCPeerConnection(rtcCfg()), c = { pc, dc: null, pid: null, open: false };
  pc.addEventListener('connectionstatechange', () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') dropConn(c); });
  c.remote = new MediaStream();
  pc.addEventListener('track', e => { if (!c.remote.getTracks().includes(e.track)) c.remote.addTrack(e.track); const rv = $('#rv'); if (rv.srcObject !== c.remote) rv.srcObject = c.remote; rv.play().catch(() => {}); });
  // Negosiasi ulang (menambah/menghapus audio-video) dikirim lewat DataChannel yang sudah terbuka.
  pc.addEventListener('negotiationneeded', async () => {
    if (!c.open || !c.pid) return;                 // negosiasi awal dilakukan manual lewat kode
    try { c.making = true; await pc.setLocalDescription(); sendRaw(c.pid, { t: 'sdp', d: pc.localDescription.toJSON() }); }
    catch (e) { console.warn('negosiasi', e); } finally { c.making = false; }
  });
  return c;
}
function wireDC(c, dc) {
  c.dc = dc;
  dc.onopen = () => { c.open = true; clearTimeout(c.timer); dc.send(JSON.stringify({ t: 'hello', pid: S.me.pid, name: S.me.name })); render(); };
  dc.onclose = () => dropConn(c);
  dc.onmessage = e => { try { onData(c, JSON.parse(e.data)); } catch (_) {} };
}
function dropConn(c) {
  const was = c.open; c.open = false;
  if (call && call.pid === c.pid) endCall('Koneksi terputus');
  if (c.pid && conns[c.pid] === c) { delete conns[c.pid]; if (was) toast((chatOf(c.pid)?.name || 'Lawan bicara') + ' terputus'); }
  render();
}
/* Status koneksi yang ramah dibaca + deteksi gagal menembus jaringan (NAT/CGNAT). */
const ICE_TEXT = { new: 'Menunggu pihak lain…', checking: 'Memeriksa jalur jaringan…', connected: 'Jalur jaringan terbuka, menyiapkan chat…', completed: 'Jalur jaringan terbuka, menyiapkan chat…', disconnected: 'Koneksi terputus sementara…', failed: 'Gagal menembus jaringan', closed: 'Koneksi ditutup' };
const FAIL_HELP = 'Tidak bisa tersambung langsung. Penyebab paling umum: salah satu perangkat memakai data seluler (CGNAT) atau jaringan kantor/kampus. Coba kedua perangkat di Wi-Fi yang sama, lalu ulangi dari awal.';
function watchConn(c, say, onFail, waitText, passive) {
  const pc = c.pc;
  const upd = () => {
    if (c.open) return;
    const s = pc.iceConnectionState;
    if (s === 'failed') { say(FAIL_HELP, 'err'); onFail(); return; }
    // Sisi penerima hanya menunggu teman menempelkan balasan, jadi status ICE awalnya tidak berarti apa-apa baginya.
    say(waitText && (passive || s === 'new') ? waitText : ICE_TEXT[s] || s, !passive && (s === 'connected' || s === 'completed') ? 'ok' : '');
    // Penghitung waktu baru jalan setelah pemeriksaan dimulai, bukan saat menunggu teman menempel kode.
    if (s === 'checking' && !c.timer) c.timer = setTimeout(() => { if (!c.open && overlay) { say('Belum tersambung setelah 20 detik. ' + FAIL_HELP, 'err'); onFail(); } }, 20000);
  };
  pc.addEventListener('iceconnectionstatechange', upd); upd();
}
const friendly = e => /wrong state/i.test(e.message) ? 'Kode balasan ini sudah pernah dipakai. Tekan "Mulai ulang" untuk membuat undangan baru.'
  : /parse|SessionDescription|Invalid|fingerprint/i.test(e.message) ? 'Kode tidak cocok. Pastikan kode berasal dari undangan yang sama dan disalin utuh.' : e.message;
const gathered = pc => new Promise(res => {
  if (pc.iceGatheringState === 'complete') return res();
  const done = () => { pc.removeEventListener('icegatheringstatechange', ck); res(); };
  const ck = () => pc.iceGatheringState === 'complete' && done();
  pc.addEventListener('icegatheringstatechange', ck); setTimeout(done, 5000);
});
const b64 = u8 => { let s = ''; u8.forEach(b => s += String.fromCharCode(b)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
/* ---------- Kode pairing ringkas (CHT2) ----------
   SDP mentah ±560 karakter, padahal lawan bicara hanya butuh: kredensial ICE, sidik jari DTLS,
   dan daftar alamat kandidat. Semuanya dikemas biner lalu base64url; sisanya disusun ulang dari kerangka. */
const CAND_TYPES = ['host', 'srflx', 'relay', 'prflx'];
function ip6bytes(a) {
  const [h, t] = a.split('%')[0].split('::');
  const hp = h ? h.split(':') : [], tp = t ? t.split(':') : [];
  const parts = [...hp, ...Array(a.includes('::') ? 8 - hp.length - tp.length : 0).fill('0'), ...tp], out = [];
  parts.forEach(x => { const v = parseInt(x || '0', 16); out.push(v >> 8, v & 255); });
  return out;
}
const ip6str = b => { const w = []; for (let i = 0; i < 16; i += 2) w.push(((b[i] << 8) | b[i + 1]).toString(16)); return w.join(':'); };
function pack(desc) {
  const sdp = desc.sdp, g = re => (re.exec(sdp) || [])[1];
  const ufrag = g(/a=ice-ufrag:(\S+)/), pwd = g(/a=ice-pwd:(\S+)/), fp = g(/a=fingerprint:sha-256 (\S+)/), setup = g(/a=setup:(\S+)/);
  if (!ufrag || !pwd || !fp) throw new Error('SDP tidak lengkap');
  const enc = new TextEncoder(), u = enc.encode(ufrag), pw = enc.encode(pwd);
  const out = [1, (desc.type === 'answer' ? 1 : 0) | (setup === 'active' ? 2 : setup === 'passive' ? 4 : 0), u.length, ...u, pw.length, ...pw, ...fp.split(':').map(x => parseInt(x, 16))];
  const body = []; let n = 0;
  for (const m of sdp.matchAll(/a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ (\w+)/g)) {
    if (n >= 6 || /^fe80/i.test(m[1])) continue;
    const typ = Math.max(0, CAND_TYPES.indexOf(m[3])), port = +m[2]; let kind, bytes;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(m[1])) { kind = 0; bytes = m[1].split('.').map(Number); }
    else if (/^[0-9a-f-]{36}\.local$/i.test(m[1])) { kind = 2; bytes = m[1].slice(0, 36).replace(/-/g, '').match(/../g).map(x => parseInt(x, 16)); }  // nama mDNS dari browser
    else if (m[1].includes(':')) { kind = 1; bytes = ip6bytes(m[1]); }
    else continue;
    body.push(kind | (typ << 2), ...bytes, port >> 8, port & 255); n++;
  }
  return 'CHT2.' + b64(new Uint8Array([...out, n, ...body]));
}
function unpack(u8) {
  let i = 0; if (u8[i++] !== 1) throw new Error('Versi kode tidak dikenal');
  const fl = u8[i++], type = fl & 1 ? 'answer' : 'offer', setup = fl & 2 ? 'active' : fl & 4 ? 'passive' : 'actpass', dec = new TextDecoder();
  let n = u8[i++]; const ufrag = dec.decode(u8.slice(i, i + n)); i += n;
  n = u8[i++]; const pwd = dec.decode(u8.slice(i, i + n)); i += n;
  const fp = [...u8.slice(i, i + 32)].map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(':'); i += 32;
  const cnt = u8[i++], pref = { host: 126, srflx: 100, prflx: 110, relay: 0 }, lines = [];
  for (let k = 0; k < cnt; k++) {
    const h = u8[i++], kind = h & 3, typ = CAND_TYPES[(h >> 2) & 3]; let addr;
    if (kind === 0) { addr = [...u8.slice(i, i + 4)].join('.'); i += 4; }
    else if (kind === 1) { addr = ip6str(u8.slice(i, i + 16)); i += 16; }
    else { const x = [...u8.slice(i, i + 16)].map(b => b.toString(16).padStart(2, '0')).join(''); addr = `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}.local`; i += 16; }
    const port = (u8[i] << 8) | u8[i + 1]; i += 2;
    const prio = ((pref[typ] << 24) | ((65535 - k) << 8) | 255) >>> 0;
    lines.push(`a=candidate:${k + 1} 1 udp ${prio} ${addr} ${port} typ ${typ}${typ === 'host' ? '' : ' raddr 0.0.0.0 rport 0'}`);
  }
  if (i > u8.length) throw new Error('Kode terpotong');
  const sdp = ['v=0', 'o=- ' + Math.floor(Math.random() * 1e15) + ' 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=extmap-allow-mixed', 'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0', ...lines, 'a=ice-ufrag:' + ufrag, 'a=ice-pwd:' + pwd, 'a=fingerprint:sha-256 ' + fp,
    'a=setup:' + setup, 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144', ''].join('\r\n');
  return { type, sdp };
}
async function encode(desc) { return pack(desc); }
async function decode(code) {
  code = code.replace(/\s+/g, '');
  let m = /^(?:CHT|OBR)2\.([\w-]+)$/.exec(code); if (m) return unpack(unb64(m[1]));
  m = /^OBR1([ZP])\.(.+)$/.exec(code); if (!m) throw new Error('Kode tidak valid');   // format lama tetap bisa dibaca
  let u8 = unb64(m[2]);
  if (m[1] === 'Z') u8 = new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  return JSON.parse(new TextDecoder().decode(u8));
}
async function makeOffer() {
  const c = newConn(); wireDC(c, c.pc.createDataChannel('chat'));
  await c.pc.setLocalDescription(await c.pc.createOffer()); await gathered(c.pc);
  hs = { conn: c }; return encode(c.pc.localDescription);
}
async function makeAnswer(code) {
  const offer = await decode(code); if (offer.type !== 'offer') throw new Error('Ini bukan kode undangan');
  const c = newConn(); c.pc.addEventListener('datachannel', e => wireDC(c, e.channel));
  await c.pc.setRemoteDescription(offer);
  await c.pc.setLocalDescription(await c.pc.createAnswer()); await gathered(c.pc);
  hs = { conn: c }; return encode(c.pc.localDescription);
}
async function applyAnswer(code) {
  const ans = await decode(code); if (ans.type !== 'answer') throw new Error('Ini bukan kode balasan');
  await hs.conn.pc.setRemoteDescription(ans);
}

/* ---------- QR: buat dan pindai (semuanya di perangkat, tanpa internet) ---------- */
function qrCanvas(text) {
  const q = qrcode(0, 'M'); q.addData(text, 'Byte'); q.make();
  const n = q.getModuleCount(), sc = 6, qz = 4, size = (n + qz * 2) * sc, c = document.createElement('canvas');
  c.width = c.height = size; c.className = 'qr';
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, size, size); x.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect((k + qz) * sc, (r + qz) * sc, sc, sc);
  return c;
}
/* Cadangan: foto QR dengan kamera bawaan HP (input file + capture). Tidak butuh konteks aman maupun internet,
   jadi tetap jalan untuk halaman yang dibuka dari pengelola file (content://) atau saat offline. */
async function decodeQRFromFile(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (_) { try { bmp = await createImageBitmap(file); } catch (_) { return null; } }
  const ok = t => t && /^(CHT|OBR)/.test(t.trim()) ? t.trim() : null;
  if (window.BarcodeDetector) { try { const r = ok((await new BarcodeDetector({ formats: ['qr_code'] }).detect(bmp))[0]?.rawValue); if (r) { bmp.close?.(); return r; } } catch (_) {} }
  const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
  for (const max of [1200, 800, 1800, 500]) {              // foto 12 MP lambat; kadang lebih terbaca bila diperkecil
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k); cx.drawImage(bmp, 0, 0, cv.width, cv.height);
    let t = null; try { t = ok(jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height)?.data); } catch (_) {}
    if (t) { bmp.close?.(); return t; }
    await new Promise(r => setTimeout(r));
  }
  bmp.close?.(); return null;
}
function photoQR() {
  return new Promise(resolve => {
    const inp = el('input', { type: 'file', accept: 'image/*', capture: 'environment', style: 'position:fixed;left:-9999px;opacity:0' });
    let done = false; const end = v => { if (done) return; done = true; inp.remove(); resolve(v); };
    inp.addEventListener('cancel', () => end(null));
    inp.addEventListener('change', async () => {
      const f = inp.files && inp.files[0]; if (!f) return end(null);
      toast('Membaca QR dari foto…');
      const text = await decodeQRFromFile(f);
      if (!text) toast('QR tidak terbaca. Dekatkan kamera, pastikan terang dan tidak miring, lalu coba lagi.');
      end(text);
    });
    document.body.append(inp); inp.click();
  });
}

async function scanQR() {
  if (!navigator.mediaDevices?.getUserMedia) { toast('Kamera langsung tidak tersedia di mode ini; membuka kamera bawaan…'); return photoQR(); }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } } }); }
  catch (e) { toast((e.name === 'NotAllowedError' ? 'Izin kamera ditolak' : 'Kamera langsung tidak bisa dibuka') + '; membuka kamera bawaan…'); return photoQR(); }
  return new Promise(resolve => {
    const v = el('video', { playsinline: '', autoplay: '' }); v.muted = true; v.srcObject = stream;
    const box = el('div', { class: 'scan' }, v, el('div', { class: 'frame' }), el('div', { class: 'cap' }, 'Arahkan kamera ke QR temanmu'), el('button', { class: 'Button smaller translucent', onclick: () => end(null) }, 'Batal'));
    document.body.append(box); document.body.classList.add('is-scanning');                     // dialog pairing disembunyikan agar tidak menutupi kamera
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(null); } };
    document.addEventListener('keydown', onKey, true);
    const det = window.BarcodeDetector ? new BarcodeDetector({ formats: ['qr_code'] }) : null;   // bawaan browser bila ada
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    let done = false, timer;
    const end = t => { if (done) return; done = true; clearTimeout(timer); document.removeEventListener('keydown', onKey, true); stream.getTracks().forEach(k => k.stop()); box.remove(); document.body.classList.remove('is-scanning'); resolve(t); };
    const tick = async () => {
      if (done) return;
      if (v.videoWidth) {
        let text;
        if (det) { try { text = (await det.detect(v))[0]?.rawValue; } catch (_) {} }
        if (!text) {                                                                           // cadangan: jsQR yang tertanam
          const k = Math.min(1, 640 / v.videoWidth); cv.width = Math.round(v.videoWidth * k); cv.height = Math.round(v.videoHeight * k);
          cx.drawImage(v, 0, 0, cv.width, cv.height);
          try { text = jsQR(cx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height)?.data; } catch (_) {}
        }
        if (text && /^(CHT|OBR)/.test(text.trim())) return end(text.trim());
      }
      timer = setTimeout(tick, 150);
    };
    v.play().catch(() => {}); tick();
  });
}

/* ---------- Modal (struktur dan animasi Modal.tsx: masuk dari atas, keluar ke bawah, 200 ms) ---------- */
let overlay = null;
function mountDialog(kids, cls = '') {
  let header = null;
  if (kids[0] && kids[0].tagName === 'H2') header = el('div', { class: 'modal-header' }, el('div', { class: 'modal-title' }, kids.shift().textContent));
  const dialog = el('div', { class: 'modal-dialog' }, header, el('div', { class: 'modal-content custom-scroll' }, kids));
  const m = el('div', { class: 'Modal opacity-transition fast not-open ' + cls, role: 'dialog', 'aria-modal': 'true' },
    el('div', { class: 'modal-container' }, el('div', { class: 'modal-backdrop', onmousedown: () => m.dispatchEvent(new CustomEvent('dismiss')) }), dialog));
  $('#portal').append(m);
  requestAnimationFrame(() => requestAnimationFrame(() => { m.classList.remove('not-open'); m.classList.add('open', 'shown'); }));
  return m;
}
function closeDialog(m) {
  if (!m) return;
  m.classList.remove('open'); m.classList.add('closing', 'not-open');
  setTimeout(() => m.remove(), 220);
}
function closeModal() {
  if (!overlay) return;
  const m = overlay; overlay = null; hs = null; closeDialog(m);
}
function modal(...kids) {
  if (overlay) { overlay.remove(); overlay = null; }
  hs = null;
  overlay = mountDialog(kids);
  overlay.addEventListener('dismiss', closeModal);
  return overlay;
}
function copyBtn(getText) {
  return el('button', { class: 'Button smaller translucent', type: 'button', onclick: async e => { try { await navigator.clipboard.writeText(getText()); } catch (_) { const t = $('textarea.out', overlay); t.select(); document.execCommand('copy'); } e.target.textContent = 'Tersalin ✓'; setTimeout(() => e.target.textContent = 'Salin', 1500); } }, 'Salin');
}
function openHandshake(reconnectPid) {
  let mode = 'create';
  const body = el('div'), segC = el('button', { class: 'on' }, 'Buat undangan'), segA = el('button', {}, 'Terima undangan');
  const status = el('div', { class: 'hs-status' });
  const say = (t, c = '') => { status.className = 'hs-status ' + c; status.textContent = t; };
  const restart = el('button', { class: 'Button smaller translucent', hidden: '', onclick: () => { try { hs?.conn.pc.close(); } catch (_) {} openHandshake(reconnectPid); } }, 'Mulai ulang');
  const showFail = () => { restart.hidden = false; };
  const setMode = m => { if (hs && !hs.conn.open) { try { hs.conn.pc.close(); } catch (_) {} } mode = m; segC.classList.toggle('on', m === 'create'); segA.classList.toggle('on', m === 'accept'); hs = null; draw(); };
  segC.onclick = () => setMode('create'); segA.onclick = () => setMode('accept');
  function draw() {
    body.textContent = ''; say(''); restart.hidden = true;
    const hint = el('div', { class: 'hs-status' }), qr = el('div');
    if (mode === 'create') {
      const out = el('textarea', { class: 'field out', readonly: '', placeholder: 'Kode undangan akan muncul di sini' });
      const inp = el('textarea', { class: 'field', placeholder: 'Tempel kode balasan di sini' });
      const gen = el('button', { class: 'Button smaller primary' }, 'Buat kode'), conn = el('button', { class: 'Button smaller primary', disabled: '' }, 'Sambungkan'), scan = el('button', { class: 'Button smaller translucent', disabled: '' }, 'Pindai QR'), foto = el('button', { class: 'Button smaller translucent', disabled: '' }, 'Foto QR');
      const cp = copyBtn(() => out.value); cp.hidden = true;
      gen.onclick = async () => {
        gen.disabled = true; hint.textContent = 'Membuat kode… (maks. 5 detik)';
        try { out.value = await makeOffer(); qr.replaceChildren(qrCanvas(out.value)); hint.textContent = `Kode ${out.value.length} karakter. Tunjukkan QR atau kirim kodenya, lalu pindai/tempel balasannya di langkah 2.`; inp.disabled = false; conn.disabled = false; scan.disabled = foto.disabled = false; cp.hidden = false; }
        catch (e) { hint.textContent = ''; say(e.message, 'err'); gen.disabled = false; }
      };
      conn.onclick = async () => {
        if (!hs || hs.applied) return;               // sebuah undangan hanya boleh menerima satu balasan
        conn.disabled = true; scan.disabled = foto.disabled = true;
        try { await applyAnswer(inp.value); hs.applied = true; inp.disabled = true; hint.textContent = ''; watchConn(hs.conn, say, showFail, 'Menyambungkan…'); }
        catch (e) { say(friendly(e), 'err'); if (/wrong state/i.test(e.message)) showFail(); else { conn.disabled = false; scan.disabled = foto.disabled = false; } }
      };
      scan.onclick = async () => { const t = await scanQR(); if (t && !conn.disabled) { inp.value = t; conn.click(); } };
      foto.onclick = async () => { const t = await photoQR(); if (t && !conn.disabled) { inp.value = t; conn.click(); } };
      body.append(el('div', { class: 'step' }, el('i', {}, '1'), 'Buat undangan dan kirim ke temanmu'), out, qr, el('div', { class: 'row' }, cp, gen),
        el('div', { class: 'step' }, el('i', {}, '2'), 'Pindai atau tempel kode balasan darinya'), inp, el('div', { class: 'row' }, scan, foto, conn), hint, status);
      inp.disabled = true;
    } else {
      const inp = el('textarea', { class: 'field', placeholder: 'Tempel kode undangan di sini' });
      const out = el('textarea', { class: 'field out', readonly: '', placeholder: 'Kode balasan akan muncul di sini' });
      const mk = el('button', { class: 'Button smaller primary' }, 'Buat balasan'), scan = el('button', { class: 'Button smaller translucent' }, 'Pindai QR'), foto = el('button', { class: 'Button smaller translucent' }, 'Foto QR'), cp = copyBtn(() => out.value); cp.hidden = true;
      mk.onclick = async () => {
        mk.disabled = true; scan.disabled = foto.disabled = true; hint.textContent = 'Membuat balasan… (maks. 5 detik)';
        try { out.value = await makeAnswer(inp.value); qr.replaceChildren(qrCanvas(out.value)); inp.disabled = true; cp.hidden = false; hint.textContent = 'Tunjukkan QR ini atau kirim kodenya ke temanmu. Koneksi terbentuk otomatis setelah ia memindai/menempelkannya.'; watchConn(hs.conn, say, showFail, 'Menunggu temanmu memindai/menempelkan balasan…', true); }
        catch (e) { hint.textContent = ''; say(friendly(e), 'err'); mk.disabled = false; scan.disabled = foto.disabled = false; }
      };
      scan.onclick = async () => { const t = await scanQR(); if (t && !mk.disabled) { inp.value = t; mk.click(); } };
      foto.onclick = async () => { const t = await photoQR(); if (t && !mk.disabled) { inp.value = t; mk.click(); } };
      body.append(el('div', { class: 'step' }, el('i', {}, '1'), 'Pindai atau tempel kode undangan'), inp, el('div', { class: 'row' }, scan, foto, mk),
        el('div', { class: 'step' }, el('i', {}, '2'), 'Tunjukkan atau kirim balik kode balasan ini'), out, qr, el('div', { class: 'row' }, cp), hint, status);
    }
  }
  modal(el('h2', {}, reconnectPid ? 'Sambungkan ulang' : 'Chat baru'),
    el('p', {}, 'Tanpa server: kedua pihak bertukar kode sekali lewat chat apa pun (WhatsApp, email, dll.), lalu pesan mengalir langsung antar perangkat.'),
    el('div', { class: 'seg' }, segC, segA), body, el('div', { class: 'row' }, restart, el('button', { class: 'Button smaller translucent', onclick: closeModal }, 'Tutup')));
  draw();
}

/* ---------- Menu (Menu.tsx: membesar dari skala .85, 150 ms; menutup 200 ms) ---------- */
let menuEl = null;
function closeMenu() {
  const m = menuEl; if (!m) return; menuEl = null;
  m.bubble.classList.remove('open'); m.bubble.classList.add('closing');
  if (m.onClose) m.onClose();
  setTimeout(() => m.root.remove(), 220);
}
function openMenu(anchor, items, alignRight, point, onClose) {
  closeMenu();
  const bubble = el('div', { class: 'bubble menu-container custom-scroll', role: 'menu' });
  for (const it of items) {
    const row = el('div', { class: 'MenuItem compact has-ripple' + (it.danger ? ' destructive' : ''), role: 'menuitem', tabindex: 0,
      onclick: () => { closeMenu(); it.fn(); }, onkeydown: e => { if (e.key === 'Enter') { closeMenu(); it.fn(); } } },
      mkRipple(), icon(it.icon), el('span', { class: 'menu-item-name' }, it.label), it.sw != null ? el('label', { class: 'Switcher' }, el('input', it.sw ? { type: 'checkbox', checked: '' } : { type: 'checkbox' }), el('span', { class: 'widget' })) : null);
    bubble.append(row);
  }
  const root = el('div', { class: 'Menu compact in-portal' }, el('div', { class: 'backdrop', onmousedown: e => { e.stopPropagation(); closeMenu(); }, oncontextmenu: e => { e.preventDefault(); closeMenu(); } }), bubble);
  const r = anchor ? anchor.getBoundingClientRect() : null;
  let x = point ? point.x : alignRight ? r.right : r.left, y = point ? point.y : r.bottom - 8;
  root.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:0;height:0;`;
  bubble.classList.add('top', alignRight ? 'right' : 'left');
  $('#portal').append(root);
  const w = bubble.offsetWidth, h = bubble.offsetHeight;               // jaga agar tidak keluar layar
  if (!alignRight && x + w > innerWidth - 8) { bubble.classList.replace('left', 'right'); alignRight = true; }
  if (alignRight && x - w < 8) { x = Math.min(innerWidth - w - 8, Math.max(8, x - w)) + w; root.style.left = x + 'px'; }
  if (y + h + 8 > innerHeight) { bubble.classList.replace('top', 'bottom'); }
  bubble.style.transformOrigin = (bubble.classList.contains('bottom') ? 'bottom ' : 'top ') + (bubble.classList.contains('right') ? 'right' : 'left');
  requestAnimationFrame(() => requestAnimationFrame(() => bubble.classList.add('open')));
  menuEl = { root, bubble, onClose };
}

/* Panel emoji sederhana (Chit tidak membawa pemilih emoji Telegram) */
const EMOJI = '😀😁😂🤣😊😍😘😎🤔😅😭😡👍👎👏🙏💪🎉🔥✨❤️💔😴🤗😇🙄😬😱🤝👌✌️🙌🥳🤩😢😋😜🤪🧐🥰😏👀💯✅❌⭐🌹☕🍕🎂🚀'.match(/\p{Extended_Pictographic}(?:️)?/gu);
function openEmoji(anchor, onPick) {
  closeMenu();
  const bubble = el('div', { class: 'bubble menu-container custom-scroll emoji-panel', role: 'menu' }, el('div', { class: 'emoji-grid' }, EMOJI.map(e => el('button', { class: 'emoji-btn', type: 'button', onclick: () => { closeMenu(); onPick(e); } }, e))));
  const root = el('div', { class: 'Menu compact in-portal' }, el('div', { class: 'backdrop', onmousedown: ev => { ev.stopPropagation(); closeMenu(); } }), bubble);
  const r = anchor.getBoundingClientRect();
  root.style.cssText = `position:fixed;left:${r.right}px;top:${r.top - 8}px;width:0;height:0;`;
  bubble.classList.add('bottom', 'right'); bubble.style.transformOrigin = 'bottom right';
  $('#portal').append(root);
  requestAnimationFrame(() => requestAnimationFrame(() => bubble.classList.add('open')));
  menuEl = { root, bubble };
}

function applyTheme() {
  document.documentElement.className = (S.dark ? 'theme-dark' : 'theme-light') + (document.documentElement.classList.contains('has-pattern') ? ' has-pattern' : '');
  $('meta[name=theme-color]').content = S.dark ? '#212121' : '#ffffff';
  requestAnimationFrame(() => $('#inp')?.__smPlace?.());
}

function askName(first) {
  const inp = el('input', { class: 'field', placeholder: 'Namamu', maxlength: 40, value: S.me.name });
  const ok = () => { const v = inp.value.trim(); if (!v) return inp.focus(); S.me.name = v; save(); closeModal(); if (first) toast('Halo, ' + v + '!'); };
  inp.addEventListener('keydown', e => e.key === 'Enter' && ok());
  modal(el('h2', {}, first ? 'Selamat datang' : 'Ubah namamu'), el('p', {}, 'Nama ini terlihat oleh lawan bicara saat tersambung.'), inp, el('div', { class: 'row' }, first ? null : el('button', { class: 'Button smaller translucent', onclick: closeModal }, 'Batal'), el('button', { class: 'Button smaller primary', onclick: ok }, 'Simpan')));
  setTimeout(() => inp.focus(), 50);
}
function about() {
  modal(el('h2', {}, 'Tentang Chit'), el('p', { style: 'white-space:pre-line' },
    'Chat itu besar; Chit adalah versi minimnya: satu file, tanpa server, bisa dibawa ke mana saja.\n\nChat, panggilan suara/video, dan pairing QR peer-to-peer lewat WebRTC. Tidak ada server yang menyimpan atau meneruskan pesan atau media; hanya STUN publik untuk mengetahui alamat publikmu (dilewati saat offline).\n\nBatasan: kedua pihak harus online bersamaan, riwayat hanya tersimpan di perangkat ini, dan jaringan tertentu (CGNAT/kantor) dapat menghalangi koneksi langsung. Pindah jaringan memutus koneksi, gunakan "Sambungkan ulang". Kamera/mikrofon butuh file:/// atau HTTPS.'),
    el('div', { class: 'row' }, el('button', { class: 'Button smaller primary', onclick: closeModal }, 'Mengerti')));
}

/* ---------- Pasang event ---------- */
const searchEl = $('#q'), searchBox = $('#searchBox'), menuIcon = $('#menuIcon');
function syncSearch() {
  const focused = document.activeElement === searchEl;
  searchBox.classList.toggle('has-focus', focused);
  menuIcon.classList.toggle('state-back', focused || !!searchEl.value);   // hamburger berubah menjadi panah kembali
  $('#searchClear').hidden = !searchEl.value;
}
function resetSearch() { searchEl.value = ''; filter = ''; searchEl.blur(); renderList(); syncSearch(); }
searchEl.addEventListener('focus', syncSearch); searchEl.addEventListener('blur', syncSearch);
searchEl.addEventListener('input', e => { filter = e.target.value; renderList(); syncSearch(); });
searchEl.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); resetSearch(); } });
$('#searchClear').onclick = () => { searchEl.value = ''; filter = ''; renderList(); searchEl.focus(); syncSearch(); };

$('#menuBtn').onclick = e => {
  if (menuIcon.classList.contains('state-back')) { resetSearch(); return; }
  openMenu(e.currentTarget, [
    { icon: 'plus', label: 'Chat baru', fn: () => openHandshake() },
    { icon: 'moon', label: 'Mode gelap', sw: S.dark, fn: () => { S.dark = !S.dark; save(); applyTheme(); } },
    { icon: 'edit', label: 'Ubah namaku', fn: () => askName(false) },
    { icon: 'info', label: 'Tentang', fn: about }]);
};
$('#moreBtn').onclick = e => openMenu(e.currentTarget, [
  { icon: 'link', label: 'Sambungkan ulang', fn: () => openHandshake(cur) },
  { icon: 'del', label: 'Hapus chat', danger: true, fn: () => {
    const c = chatOf(cur); if (!c) return;
    const dlg = mountDialog([el('h2', {}, 'Hapus chat?'), el('p', {}, 'Riwayat chat dengan ' + c.name + ' dihapus dari perangkat ini.'),
      el('div', { class: 'dialog-buttons' },
        el('button', { class: 'Button smaller danger', type: 'button', onclick: () => { closeDialog(dlg); conns[cur]?.pc.close(); c.msgs.forEach(m => dropMedia(c.pid, m)); S.chats = S.chats.filter(x => x !== c); save(); closeChat(); } }, 'Hapus'),
        el('button', { class: 'Button smaller translucent', type: 'button', onclick: () => closeDialog(dlg) }, 'Batal'))], 'confirm');
    dlg.addEventListener('dismiss', () => closeDialog(dlg));
  } }], true);
$('#fab').onclick = () => openHandshake();
$('#backBtn').onclick = closeChat;
$('#callBtn').onclick = () => startCall(false); $('#vidBtn').onclick = () => startCall(true);
$('#cMic').onclick = e => { const t = call?.stream?.getAudioTracks()[0]; if (t) { t.enabled = !t.enabled; e.currentTarget.classList.toggle('off', !t.enabled); } };
$('#cCam').onclick = e => { const t = call?.stream?.getVideoTracks()[0]; if (t) { t.enabled = !t.enabled; e.currentTarget.classList.toggle('off', !t.enabled); } };
$('#cEnd').onclick = () => { if (call) { sendRaw(call.pid, { t: 'hangup' }); endCall(); } };
$('#downBtn').onclick = () => { const sc = $('#msgs'); sc.style.scrollBehavior = 'smooth'; sc.scrollTop = sc.scrollHeight; downUnread = 0; updateDown(); };
$('#msgs').addEventListener('scroll', updateDown, { passive: true });
document.addEventListener('keydown', e => { if (e.key === 'Escape') { if (closeViewer()) return; if (rec) cancelRec(); else if (overlay) closeModal(); else if (menuEl) closeMenu(); else if (cur) closeChat(); } });
addEventListener('beforeunload', () => Object.values(conns).forEach(c => c.pc.close()));

// Ikon pada tombol statis, riak pada semua tombol berriak
const putIcons = { '#backBtn': ['arrow-left'], '#callBtn': ['phone'], '#vidBtn': ['video'], '#moreBtn': ['more'], '#cMic': ['mic'], '#cCam': ['video'], '#cEnd': ['hangup'],
  '#fab': ['new-chat-filled', 'close'], '#searchClear': ['close'], '#downBtn': ['down'] };
for (const [sel, names] of Object.entries(putIcons)) $(sel).append(...names.map(n => icon(n)));
document.querySelectorAll('.Button.has-ripple').forEach(b => b.append(mkRipple()));
$('#searchIcon').innerHTML = ICON.search;
// Kelas platform dan tinggi layar, seperti Telegram Web A
const UA = navigator.userAgent;
document.body.classList.toggle('is-ios', /iPad|iPhone|iPod/.test(UA));
document.body.classList.toggle('is-android', /Android/.test(UA));
/* Papan ketik layar sentuh bisa hanya mengecilkan "visual viewport" lalu menggeser halaman ke atas, sehingga header chat
   hilang. Karena itu tinggi dan posisi #Main mengikuti bagian layar yang benar-benar terlihat. */
const vv = window.visualViewport;
const setVh = () => {
  if (vv && vv.scale > 1.01) return;                                     // sedang diperbesar dengan cubitan
  const sc = $('#msgs'), near = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 140, rs = document.documentElement.style;
  if (scrollY && !overlay) scrollTo(0, 0);
  rs.setProperty('--vh', (vv ? vv.height : innerHeight) * 0.01 + 'px'); rs.setProperty('--vv-top', (vv ? vv.offsetTop : 0) + 'px');
  if (near && cur) { sc.style.scrollBehavior = 'auto'; sc.scrollTop = sc.scrollHeight; sc.style.scrollBehavior = ''; }
};
setVh(); addEventListener('resize', setVh); vv?.addEventListener('resize', setVh); vv?.addEventListener('scroll', setVh);
if (matchMedia('(prefers-reduced-motion: reduce)').matches) document.body.classList.add('no-page-transitions', 'no-message-sending-animations', 'no-context-menu-animations', 'no-message-composer-animations');

// Variabel CSS yang di Telegram Web A diisi JavaScript saat berjalan
{
  const rs = document.documentElement.style;
  rs.setProperty('--message-text-size', '16px'); rs.setProperty('--composer-text-size', '16px'); rs.setProperty('--message-meta-height', '20px');
  document.documentElement.dataset.messageTextSize = '16';
  const probe = el('div', { style: 'overflow:scroll;width:100px;height:100px;position:absolute;top:-9999px' }); document.body.append(probe);
  rs.setProperty('--scrollbar-width', (probe.offsetWidth - probe.clientWidth) + 'px'); probe.remove();
}
// Pola latar (pattern.svg) dikompres di dalam berkas; diurai sekali saat mulai. Tanpa DecompressionStream latar tetap berupa gradasi.
(async () => {
  try {
    if (!window.DecompressionStream) return;
    const bin = Uint8Array.from(atob(CHIT_PATTERN_GZ), c => c.charCodeAt(0));
    const svg = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).blob();
    document.documentElement.style.setProperty('--chit-pattern', 'url("' + URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })) + '")');
    document.documentElement.classList.add('has-pattern');
  } catch (_) {}
})();
// Daftar pesan menyisakan ruang sebesar footer (composer atau bilah offline), yang tingginya bisa berubah
if (window.ResizeObserver) new ResizeObserver(() => {
  const sc = $('#msgs'), near = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 140;
  document.documentElement.style.setProperty('--footer-h', $('#footer').offsetHeight + 'px');
  if (near) { sc.style.scrollBehavior = 'auto'; sc.scrollTop = sc.scrollHeight; }
}).observe($('#footer'));

/* ---------- Mulai ---------- */
applyTheme(); render();
if (!S.me.name) askName(true);
