const { chromium } = require('playwright');
exports.OUT = require('os').tmpdir() + '/';
exports.APK = 'file://' + require('path').resolve(__dirname, '../../build/out/assets/index.html');
exports.stub = () => { window.__out = []; window.__up = true; window.__bt = { supported: true, permitted: true, enabled: true, listening: true, devices: [{ name: 'Galaxy A54 Budi', address: 'AA:BB' }, { name: 'Redmi Note Sari', address: 'CC:DD' }] }; const log = (...a) => __out.push(a), files = {};
  window.ChitNative = { ready: () => log('ready'), profile: (i, n) => log('profile', i, n), send: (pid, j) => { if (!__up) return false; log('send', pid, j); return true; }, invite: () => 'chit-tor:' + 'a'.repeat(56) + ':' + '1'.repeat(32), join: c => log('join', c), remove: pid => log('remove', pid), retry: () => log('retry'), copy() {}, share() {},
    btReport: () => JSON.stringify(__bt), btAllow: () => log('btAllow'), btConnect: a => log('bt', a), theme: (c, d) => { window.__theme = [c, d]; }, saveStart: (n, m) => { files.x = { n, m, d: '' }; window.__saved = files.x; return 'x'; }, saveChunk: (i, b) => { files[i].d += atob(b); return true; }, saveEnd: () => 'Tersimpan di Download/Chit' }; };
exports.start = async (errs, vp = { width: 390, height: 780 }) => {
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns', '--autoplay-policy=no-user-gesture-required'] });
  const open = async name => { const p = await (await b.newContext({ viewport: vp, permissions: ['camera', 'microphone'], hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage(); p.on('pageerror', e => errs.push(name + ': ' + e.message)); await p.addInitScript(exports.stub); await p.goto(exports.APK); await p.fill('.modal-dialog input', name); await p.click('.modal-dialog .Button.primary'); await p.waitForTimeout(400); return p; };
  return { b, open, ev: (p, e) => p.evaluate(e => chitNative(e), e) };
};
exports.ok = (c, n) => console.log(c ? 'LULUS ' : 'GAGAL ', n);
