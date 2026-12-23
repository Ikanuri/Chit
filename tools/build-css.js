#!/usr/bin/env node
/*
 * Chit: mengompilasi stylesheet Telegram Web A (telegram-tt, GPL-3.0-or-later) dan memangkas aturan yang tidak
 * dipakai Chit, menjadi src/upstream.css.
 *
 * Pemakaian:
 *   npm install sass postcss            (di folder mana pun; atur NODE_PATH bila perlu)
 *   git clone https://github.com/Ajaxy/telegram-tt /path/ke/telegram-tt
 *   node tools/build-css.js /path/ke/telegram-tt
 *
 * Aturan CSS dipertahankan bila SEMUA kelas/id pada salah satu selektornya muncul sebagai kata di src/app.js,
 * src/body.html, atau src/used-extra.txt. Selebihnya dibuang.
 */
const fs = require('fs');
const path = require('path');
const sass = require('sass');
const postcss = require('postcss');
const autoprefixer = require('autoprefixer');
const smoothCornersModule = require('postcss-smooth-corners');
const smoothCorners = smoothCornersModule.default || smoothCornersModule;

const upstream = process.argv[2];
if (!upstream) { console.error('Beri path ke checkout telegram-tt'); process.exit(1); }
const R = path.join(upstream, 'src') + '/';
const SRC = path.join(__dirname, '..', 'src');

// Urutan penting: gaya global (variabel tema) lebih dulu, lalu komponen.
const FILES = [
  'styles/index.scss',
  'components/ui/RippleEffect.scss', 'components/ui/Transition.scss', 'components/ui/Button.scss',
  'components/ui/ListItem.scss', 'components/ui/MenuItem.scss', 'components/ui/Menu.scss',
  'components/ui/Modal.scss', 'components/ui/Switcher.scss', 'components/ui/SearchInput.scss', 'components/ui/Notification.scss',
  'components/common/Avatar.scss', 'components/common/LastMessageMeta.scss', 'components/common/FullNameTitle.module.scss',
  'components/common/TypingStatus.module.scss',
  'components/main/Main.scss', 'components/left/LeftColumn.scss', 'components/left/NewChatButton.scss', 'components/left/main/LeftMain.scss',
  'components/left/main/LeftMainHeader.scss', 'components/left/main/Chat.scss', 'components/left/main/ChatBadge.module.scss',
  'components/middle/MiddleColumn.scss', 'components/middle/MiddleHeader.scss', 'components/middle/MessageList.scss',
  'components/middle/message/Message.scss', 'components/middle/message/MessageMeta.scss',
  'components/middle/ScrollDownButton.module.scss', 'components/middle/FloatingActionButtons.module.scss',
  'components/common/Composer.scss',
  'components/common/PeerColorWrapper.module.scss', 'components/common/embedded/EmbeddedMessage.scss',
  'components/middle/composer/ComposerEmbeddedMessage.scss', 'components/middle/composer/VoiceRecordBar.module.scss',
  'components/middle/composer/RoundVideoRecorder.module.scss', 'components/common/Audio.scss', 'components/middle/message/RoundVideo.scss',
];

function words(file) {
  return new Set((fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '').match(/[A-Za-z_][\w-]*/g) || []);
}
const used = new Set([...words(path.join(SRC, 'app.js')), ...words(path.join(SRC, 'media.js')), ...words(path.join(SRC, 'body.html')), ...words(path.join(SRC, 'used-extra.txt'))]);

// CSS Modules: aplikasi asli menghasilkan nama kelas ber-hash; di sini tiap kelas lokal diberi awalan nama modul
// (mis. .badge menjadi .ChatBadge_badge). Kelas di dalam :global(...) tidak diubah.
function scopeModule(part, prefix) {
  part = part.replace(/:global\(((?:[^()]|\([^()]*\))*)\)/g, (m, x) => '\u0001' + x.replace(/\./g, '\u0003') + '\u0002');
  part = part.replace(/\.([A-Za-z_][\w-]*)/g, '.' + prefix + '_$1');
  return part.replace(/\u0003/g, '.').replace(/[\u0001\u0002]/g, '');
}

let css = '';
for (const f of FILES) {
  try {
    let part = sass.compile(R + f, { loadPaths: [R + 'styles', R + 'components'], style: 'expanded', quietDeps: true, logger: sass.Logger.silent }).css;
    if (f.endsWith('.module.scss')) part = scopeModule(part, path.basename(f, '.module.scss'));
    css += part + '\n';
  } catch (e) { console.error('GAGAL kompilasi', f, String(e.message).split('\n')[0]); process.exit(1); }
}
css = css.replace(/:global\(([^()]*(?:\([^()]*\))?[^()]*)\)/g, '$1');   // CSS modules -> kelas biasa

// Kelas/id dalam selektor, tidak menghitung isi :not() / :where() / :is() / :has()
function tokens(sel) {
  let s = sel, prev;
  do { prev = s; s = s.replace(/:(?:not|where|is|has)\([^()]*\)/g, ''); } while (s !== prev);
  s = s.replace(/\[[^\]]*\]/g, '');
  return [...s.matchAll(/[.#]([A-Za-z_][\w-]*)/g)].map(m => m[1]);
}
const keepSel = sel => !/view-transition/.test(sel) && tokens(sel).every(t => used.has(t));

const root = postcss.parse(css);
root.walkAtRules('font-face', r => r.remove());
function prune(container) {
  container.each(node => {
    if (node.type === 'rule') {
      if (node.parent && node.parent.type === 'atrule' && /keyframes$/.test(node.parent.name)) return;
      const keep = node.selectors.filter(keepSel);
      if (!keep.length) node.remove(); else node.selectors = keep;
    } else if (node.type === 'atrule' && /^(media|supports|layer|container)$/.test(node.name)) {
      if (node.nodes) { prune(node); if (!node.nodes.length) node.remove(); }
    }
  });
}
prune(root);

// @keyframes: hanya yang dirujuk
const names = new Set();
root.walkDecls(d => { if (/^(-webkit-)?animation(-name)?$/.test(d.prop)) d.value.split(/[\s,]+/).forEach(w => names.add(w)); });
root.walkAtRules(/keyframes$/, r => { if (!names.has(r.params)) r.remove(); });
root.walkComments(c => c.remove());

const header = '/* Bagian dari Telegram Web A (https://github.com/Ajaxy/telegram-tt), Hak cipta Alexander Zinchuk,\n * GPL-3.0-or-later. Dikompilasi dari SCSS lalu dipangkas oleh tools/build-css.js. Lihat LICENSE. */\n';
// Tahap PostCSS yang sama dengan build aslinya (postcss.config.ts): radius squircle dan prefiks vendor (Safari/iOS).
postcss([
  smoothCorners({ props: /^--border-radius-(modal|island|menu|list-item|forum-avatar)$/ }),
  autoprefixer({ overrideBrowserslist: ['last 2 Chrome versions', 'last 2 Firefox versions', 'iOS >= 14', 'Safari >= 14', 'Android >= 9'] }),
]).process(root.toString(), { from: undefined }).then(res => {
  const out = header + res.css.replace(/\n{2,}/g, '\n');
  fs.writeFileSync(path.join(SRC, 'upstream.css'), out);
  console.log('src/upstream.css', (out.length / 1024).toFixed(0) + ' KB');
});
