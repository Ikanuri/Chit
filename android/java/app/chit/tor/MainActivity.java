package app.chit.tor;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.webkit.*;

/** Antarmuka Chit di WebView. WebView tidak boleh mengakses jaringan; semua lewat Tor di ChitService. */
public class MainActivity extends Activity {
    private WebView web;
    private android.widget.FrameLayout root;
    private final java.util.Map<String, Saver> savers = new java.util.concurrent.ConcurrentHashMap<>();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean pageReady;
    private PermissionRequest cameraAsk;
    private ValueCallback<Uri[]> fileAsk;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        startForegroundService(new Intent(this, ChitService.class));
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setBlockNetworkLoads(true);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100); // ukuran huruf sama dengan versi web
        s.setUseWideViewPort(true);
        web.setOverScrollMode(android.view.View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "ChitNative");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return true; // tidak pernah berpindah halaman
            }
        });
        // kamera (pindai QR) dan pemilih gambar (QR dari galeri)
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest r) {
                runOnUiThread(() -> {
                    java.util.List<String> need = new java.util.ArrayList<>();
                    for (String res : r.getResources()) {
                        String p = res.equals(PermissionRequest.RESOURCE_VIDEO_CAPTURE) ? Manifest.permission.CAMERA
                                : res.equals(PermissionRequest.RESOURCE_AUDIO_CAPTURE) ? Manifest.permission.RECORD_AUDIO : null;
                        if (p == null) {
                            r.deny();
                            return;
                        }
                        if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) need.add(p);
                    }
                    if (need.isEmpty()) r.grant(r.getResources());
                    else {
                        cameraAsk = r;
                        requestPermissions(need.toArray(new String[0]), 2);
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (fileAsk != null) fileAsk.onReceiveValue(null);
                fileAsk = cb;
                try {
                    java.util.List<String> types = new java.util.ArrayList<>();
                    for (String x : p.getAcceptTypes()) for (String y : x.split(",")) if (y.contains("/")) types.add(y.trim());
                    Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType(types.size() == 1 ? types.get(0) : "*/*")
                            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                    if (types.size() > 1) i.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
                    startActivityForResult(i, 3);
                } catch (ActivityNotFoundException e) {
                    fileAsk = null;
                    return false;
                }
                return true;
            }
        });
        // Aplikasi menghitung sendiri ruang bilah sistem dan papan ketik. Insets dihabiskan di sini supaya WebView
        // tidak ikut menghitung papan ketik lalu menggeser halaman (header chat tenggelam).
        root = new android.widget.FrameLayout(this);
        root.setBackgroundColor(0xFFFFFFFF);
        root.addView(web);
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        root.setOnApplyWindowInsetsListener((v, in) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = in.getInsets(android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout() | android.view.WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return android.view.WindowInsets.CONSUMED;
            }
            v.setPadding(in.getSystemWindowInsetLeft(), in.getSystemWindowInsetTop(), in.getSystemWindowInsetRight(), in.getSystemWindowInsetBottom());
            return in.consumeSystemWindowInsets();
        });
        setContentView(root);
        web.loadUrl("file:///android_asset/index.html");
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        if (code == 4) {
            ChitService sv = ChitService.instance;
            if (sv != null && sv.bt != null) sv.bt.start();
            web.evaluateJavascript("window.chitBt && chitBt()", null);
            return;
        }
        if (code != 2 || cameraAsk == null) return;
        boolean ok = results.length > 0;
        for (int x : results) ok &= x == PackageManager.PERMISSION_GRANTED;
        if (ok) cameraAsk.grant(cameraAsk.getResources());
        else cameraAsk.deny();
        cameraAsk = null;
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code != 3 || fileAsk == null) return;
        Uri[] picked = null;
        if (result == RESULT_OK && data != null) {
            ClipData c = data.getClipData();
            if (c != null) {
                picked = new Uri[c.getItemCount()];
                for (int i = 0; i < picked.length; i++) picked[i] = c.getItemAt(i).getUri();
            } else if (data.getData() != null) picked = new Uri[]{data.getData()};
        }
        fileAsk.onReceiveValue(picked);
        fileAsk = null;
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.chitBack ? chitBack() : false", r -> {
            if (!"true".equals(r)) moveTaskToBack(true);
        });
    }

    @Override
    protected void onStop() {
        super.onStop();
        ChitService s = ChitService.instance;
        if (s != null) s.attach(null);
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (pageReady) attach();
    }

    private void attach() {
        ChitService s = ChitService.instance;
        if (s == null) {
            handler.postDelayed(this::attach, 200);
            return;
        }
        s.attach(json -> handler.post(() -> web.evaluateJavascript("window.chitNative && chitNative(" + json + ")", null)));
    }

    private Node node() {
        ChitService s = ChitService.instance;
        return s == null ? null : s.node;
    }

    private class Bridge {
        @JavascriptInterface
        public void ready() {
            handler.post(() -> {
                pageReady = true;
                attach();
            });
        }

        @JavascriptInterface
        public void profile(String pid, String name) {
            Node n = node();
            if (n != null) n.setProfile(pid, name);
            else handler.postDelayed(() -> profile(pid, name), 200);
        }

        @JavascriptInterface
        public boolean send(String pid, String json) {
            Node n = node();
            return n != null && n.send(pid, json);
        }

        @JavascriptInterface
        public String invite() {
            Node n = node();
            return n == null ? "" : n.invite();
        }

        @JavascriptInterface
        public void join(String code) {
            Node n = node();
            if (n != null) n.join(code);
        }

        @JavascriptInterface
        public void remove(String pid) {
            Node n = node();
            if (n != null) n.remove(pid);
        }

        @JavascriptInterface
        public void retry() {
            Node n = node();
            if (n != null) n.retry();
        }

        /** Warna bilah status mengikuti tema antarmuka. */
        @JavascriptInterface
        public void theme(String color, boolean dark) {
            handler.post(() -> {
                try {
                    int c = android.graphics.Color.parseColor(color);
                    root.setBackgroundColor(c);
                    getWindow().setStatusBarColor(c);
                    getWindow().setNavigationBarColor(c);
                } catch (IllegalArgumentException ignored) {
                }
                int light = android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                android.view.View d = getWindow().getDecorView();
                d.setSystemUiVisibility(dark ? d.getSystemUiVisibility() & ~light : d.getSystemUiVisibility() | light);
            });
        }

        @JavascriptInterface
        public String saveStart(String name, String mime) {
            try {
                String id = java.util.UUID.randomUUID().toString();
                savers.put(id, new Saver(MainActivity.this, name, mime));
                return id;
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public boolean saveChunk(String id, String b64) {
            Saver s = savers.get(id);
            if (s != null && s.write(android.util.Base64.decode(b64, android.util.Base64.DEFAULT))) return true;
            savers.remove(id);
            return false;
        }

        @JavascriptInterface
        public String saveEnd(String id) {
            Saver s = savers.remove(id);
            return s == null ? "" : s.finish();
        }

        @JavascriptInterface
        public String btReport() {
            ChitService s = ChitService.instance;
            return s == null || s.bt == null ? "{}" : s.bt.report();
        }

        @JavascriptInterface
        public void btAllow() {
            if (Build.VERSION.SDK_INT >= 31 && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED)
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT}, 4));
            else startActivity(new Intent(android.provider.Settings.ACTION_BLUETOOTH_SETTINGS));
        }

        @JavascriptInterface
        public void btConnect(String address) {
            ChitService s = ChitService.instance;
            if (s != null && s.bt != null) s.bt.connect(address);
        }

        @JavascriptInterface
        public void copy(String text) {
            ClipboardManager c = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            c.setPrimaryClip(ClipData.newPlainText("Chit", text));
        }

        @JavascriptInterface
        public void share(String text) {
            startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), "Kirim kode"));
        }
    }
}
