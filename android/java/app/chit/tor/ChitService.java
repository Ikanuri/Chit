package app.chit.tor;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;

import org.json.JSONException;
import org.json.JSONObject;
import org.torproject.jni.TorService;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;

/** Menjalankan Tor dan Node di latar depan supaya pesan tetap masuk saat layar aplikasi ditutup. */
public class ChitService extends Service implements Node.Events {
    static final int LOCAL_PORT = 17620;
    static volatile ChitService instance;

    interface Ui {
        void emit(String json);
    }

    Node node;
    Bt bt;
    private volatile TorService tor;
    private volatile String torStatus = "Memulai Tor…";
    private Ui ui;
    private final List<String> backlog = new ArrayList<>();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wake;
    private boolean bound;

    private final ServiceConnection conn = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName n, IBinder b) {
            tor = ((TorService.LocalBinder) b).getService();
            poll.run();
        }

        @Override
        public void onServiceDisconnected(ComponentName n) {
            tor = null;
        }
    };

    private final Runnable poll = new Runnable() {
        @Override
        public void run() {
            new Thread(() -> {
                boolean done = false;
                try {
                    TorService t = tor;
                    String phase = t == null ? null : t.getInfo("status/bootstrap-phase");
                    File host = new File(getFilesDir(), "hs/hostname");
                    if (phase != null) {
                        java.util.regex.Matcher m = java.util.regex.Pattern.compile("PROGRESS=(\\d+)").matcher(phase);
                        int pct = m.find() ? Integer.parseInt(m.group(1)) : 0;
                        setStatus(pct < 100 ? "Tor menyambung " + pct + "%" : "Tor tersambung");
                        if (pct >= 100 && t.getSocksPort() > 0 && host.exists()) {
                            node.setTor(t.getSocksPort(), new String(Files.readAllBytes(host.toPath()), StandardCharsets.US_ASCII).trim());
                            setStatus("Tor tersambung");
                            done = true;
                        }
                    }
                } catch (Exception e) {
                    setStatus("Tor bermasalah: " + e.getMessage());
                }
                if (!done) handler.postDelayed(poll, 1500);
            }).start();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("tor", "Koneksi Tor", NotificationManager.IMPORTANCE_LOW));
        nm.createNotificationChannel(new NotificationChannel("msg", "Pesan", NotificationManager.IMPORTANCE_HIGH));
        Notification n = note("tor", "Chit aktif lewat Tor").setOngoing(true).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(1, n);
        wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "chit:tor");
        wake.acquire();

        final SharedPreferences sp = getSharedPreferences("node", MODE_PRIVATE);
        node = new Node(new Node.Store() {
            public String load() {
                return sp.getString("db", "{}");
            }

            public void save(String s) {
                sp.edit().putString("db", s).apply();
            }
        }, this);
        try {
            node.listen(LOCAL_PORT);
            bt = new Bt(this, node, this);
            bt.start();
            // alamat .onion permanen perangkat ini diteruskan ke Node di 127.0.0.1
            try (Writer w = new OutputStreamWriter(new FileOutputStream(TorService.getTorrc(this)), StandardCharsets.US_ASCII)) {
                w.write("HiddenServiceDir " + new File(getFilesDir(), "hs").getAbsolutePath() + "\n");
                w.write("HiddenServicePort 80 127.0.0.1:" + LOCAL_PORT + "\n");
            }
            bound = bindService(new Intent(this, TorService.class), conn, BIND_AUTO_CREATE);
        } catch (IOException e) {
            setStatus("Gagal memulai: " + e.getMessage());
        }
        instance = this;
    }

    private Notification.Builder note(String channel, String text) {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, channel).setSmallIcon(android.R.drawable.stat_notify_chat).setContentTitle("Chit")
                .setContentText(text).setContentIntent(open);
    }

    @Override
    public int onStartCommand(Intent i, int flags, int id) {
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent i) {
        return null;
    }

    @Override
    public void onDestroy() {
        instance = null;
        handler.removeCallbacks(poll);
        if (bound) unbindService(conn);
        if (bt != null) bt.stop();
        node.stop();
        if (wake.isHeld()) wake.release();
        super.onDestroy();
    }

    /* ---------- ke antarmuka ---------- */
    synchronized void attach(Ui u) {
        ui = u;
        if (u == null) return;
        emit(obj("type", "tor", "text", torStatus));
        node.replay();
        for (String s : backlog) u.emit(s);
        backlog.clear();
    }

    private synchronized void emit(JSONObject o) {
        if (ui != null) ui.emit(o.toString());
    }

    private void setStatus(String s) {
        torStatus = s;
        emit(obj("type", "tor", "text", s));
    }

    private static JSONObject obj(Object... kv) {
        JSONObject o = new JSONObject();
        try {
            for (int i = 0; i < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        return o;
    }

    @Override
    public void status(String pid, String name, boolean online) {
        emit(obj("type", "status", "pid", pid, "name", name, "online", online));
    }

    @Override
    public synchronized void data(String pid, JSONObject d) {
        JSONObject o = obj("type", "data", "pid", pid, "d", d);
        if (ui != null) {
            ui.emit(o.toString());
        } else if (backlog.size() < 500) {
            backlog.add(o.toString());
            if (d.optString("t").equals("msg"))
                getSystemService(NotificationManager.class).notify(2, note("msg", "Pesan baru").setAutoCancel(true).build());
        }
    }

    @Override
    public void notice(String text) {
        emit(obj("type", "notice", "text", text));
    }
}
