package app.chit.tor;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.*;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.UUID;

/** Bluetooth klasik (RFCOMM) antar HP yang sudah dipasangkan; protokolnya sama dengan jalur Tor. */
@SuppressLint("MissingPermission")
class Bt {
    private static final UUID SERVICE = UUID.fromString("7a3c1e52-6c1f-4f0e-9d3a-6b1b2c9e4a11");
    private final Context ctx;
    private final Node node;
    private final Node.Events events;
    private BluetoothServerSocket server;

    Bt(Context ctx, Node node, Node.Events events) {
        this.ctx = ctx;
        this.node = node;
        this.events = events;
    }

    private BluetoothAdapter adapter() {
        BluetoothManager m = ctx.getSystemService(BluetoothManager.class);
        return m == null ? null : m.getAdapter();
    }

    private boolean permitted() {
        return Build.VERSION.SDK_INT < 31 || ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
    }

    /** Aman dipanggil berkali-kali; mulai menerima sambungan bila sudah bisa. */
    synchronized void start() {
        BluetoothAdapter a = adapter();
        if (server != null || a == null || !permitted() || !a.isEnabled()) return;
        try {
            final BluetoothServerSocket s = a.listenUsingRfcommWithServiceRecord("Chit", SERVICE);
            server = s;
            new Thread(() -> {
                try {
                    while (true) {
                        BluetoothSocket c = s.accept();
                        node.attach(c.getInputStream(), c.getOutputStream(), c, false);
                    }
                } catch (Exception e) {
                    synchronized (Bt.this) {
                        if (server == s) server = null; // misalnya Bluetooth dimatikan
                    }
                    try {
                        s.close();
                    } catch (Exception ignored) {
                    }
                }
            }).start();
        } catch (Exception e) {
            events.notice("Bluetooth tidak bisa menerima sambungan: " + e.getMessage());
        }
    }

    synchronized void stop() {
        try {
            if (server != null) server.close();
        } catch (Exception ignored) {
        }
        server = null;
    }

    /** Hasil tes modul Bluetooth dan daftar perangkat yang sudah dipasangkan. */
    String report() {
        JSONObject o = new JSONObject();
        JSONArray list = new JSONArray();
        try {
            BluetoothAdapter a = adapter();
            o.put("supported", a != null);
            o.put("permitted", permitted());
            o.put("enabled", a != null && a.isEnabled());
            start();
            synchronized (this) {
                o.put("listening", server != null);
            }
            if (a != null && permitted() && a.isEnabled())
                for (BluetoothDevice d : a.getBondedDevices())
                    list.put(new JSONObject().put("name", String.valueOf(d.getName())).put("address", d.getAddress()));
            o.put("devices", list);
        } catch (Exception e) {
            try {
                o.put("error", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {
            }
        }
        return o.toString();
    }

    void connect(String address) {
        new Thread(() -> {
            BluetoothSocket s = null;
            try {
                BluetoothAdapter a = adapter();
                events.notice("Menyambung lewat Bluetooth…");
                s = a.getRemoteDevice(address).createRfcommSocketToServiceRecord(SERVICE);
                s.connect();
                node.attach(s.getInputStream(), s.getOutputStream(), s, true);
            } catch (Exception e) {
                try {
                    if (s != null) s.close();
                } catch (Exception ignored) {
                }
                events.notice("Bluetooth gagal. Pastikan Chit terbuka di HP teman dan keduanya sudah dipasangkan.");
            }
        }).start();
    }
}
