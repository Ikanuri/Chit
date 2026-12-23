package app.chit.tor;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.*;
import java.util.concurrent.*;

/**
 * Jaringan Chit lewat Tor, tanpa ketergantungan Android (bisa diuji di JVM biasa).
 *
 * Tiap perangkat mendengarkan di 127.0.0.1; Tor memetakannya ke alamat .onion milik perangkat itu.
 * Ke kontak, kita menelepon .onion mereka lewat SOCKS5 milik Tor. Satu baris = satu JSON.
 * Penelepon mengenali penerima dari alamat .onion (dijamin Tor); penerima mengenali penelepon
 * dari rahasia 128-bit yang dibawa kode undangan.
 */
public class Node {
    public interface Events {
        void status(String pid, String name, boolean online);
        void data(String pid, JSONObject d);
        void notice(String text);
    }

    public interface Store {
        String load();
        void save(String s);
    }

    private static final int MAX_LINE = 64 * 1024;
    private static final int MAX_INBOUND = 32;
    private static final Set<String> RELAYED = new HashSet<>(Arrays.asList("msg", "ack", "typing", "call", "accept", "reject", "busy", "hangup", "sdp", "ice", "caps", "file", "fack", "fcancel"));

    private final Store store;
    private final Events events;
    private final JSONObject db;
    private final Map<String, Link> links = new HashMap<>();
    private final Set<String> dialing = new HashSet<>();
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor();
    private final Semaphore inbound = new Semaphore(MAX_INBOUND);
    private ServerSocket server;
    private volatile int socksPort;
    private volatile String onion = "";
    private volatile String myPid = "";
    private volatile String myName = "";

    public Node(Store store, Events events) {
        this.store = store;
        this.events = events;
        JSONObject j;
        try {
            j = new JSONObject(store.load());
        } catch (Exception e) {
            j = new JSONObject();
        }
        db = j;
        try {
            if (!db.has("contacts")) db.put("contacts", new JSONObject());
            if (!db.has("invites")) db.put("invites", new JSONObject());
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        myPid = db.optString("pid");
        myName = db.optString("name");
    }

    public int listen(int port) throws IOException {
        server = new ServerSocket(port, 16, InetAddress.getByName("127.0.0.1"));
        pool.execute(() -> {
            while (!server.isClosed()) {
                try {
                    Socket s = server.accept();
                    if (!inbound.tryAcquire()) {
                        close(s);
                        continue;
                    }
                    pool.execute(() -> {
                        try {
                            serve(s);
                        } finally {
                            inbound.release();
                        }
                    });
                } catch (IOException ignored) {
                }
            }
        });
        timer.scheduleWithFixedDelay(this::tick, 5, 30, TimeUnit.SECONDS);
        return server.getLocalPort();
    }

    public void stop() {
        close(server);
        timer.shutdownNow();
        synchronized (this) {
            for (Link l : links.values()) close(l.socket);
            links.clear();
        }
        pool.shutdownNow();
    }

    public void setTor(int socks, String onionAddress) {
        socksPort = socks;
        onion = onionAddress;
        retry();
    }

    public String onion() {
        return onion;
    }

    public synchronized void setProfile(String pid, String name) {
        myPid = pid;
        myName = name;
        put(db, "pid", pid);
        put(db, "name", name);
        persist();
    }

    /** Kode undangan sekali pakai; berisi alamat .onion dan rahasia. */
    public synchronized String invite() {
        if (onion.isEmpty()) return "";
        byte[] b = new byte[16];
        new SecureRandom().nextBytes(b);
        StringBuilder hex = new StringBuilder();
        for (byte x : b) hex.append(String.format("%02x", x & 255));
        JSONObject inv = db.optJSONObject("invites");
        // simpan paling banyak 5 undangan yang belum dipakai
        while (inv.length() >= 5) inv.remove(inv.keys().next());
        put(inv, hex.toString(), System.currentTimeMillis());
        persist();
        return "chit-tor:" + onion.replace(".onion", "") + ":" + hex;
    }

    public void join(String code) {
        String[] p = code.trim().split(":");
        if (p.length != 3 || !p[0].equals("chit-tor") || !p[1].matches("[a-z2-7]{56}") || !p[2].matches("[0-9a-f]{32}")) {
            events.notice("Kode undangan tidak dikenali");
            return;
        }
        String addr = p[1] + ".onion";
        if (addr.equals(onion)) {
            events.notice("Itu kode milikmu sendiri");
            return;
        }
        if (socksPort == 0) {
            events.notice("Tor belum siap, tunggu sebentar");
            return;
        }
        events.notice("Menghubungi lewat Tor, bisa sampai satu menit…");
        pool.execute(() -> {
            try {
                dial(addr, p[2], null);
            } catch (Exception e) {
                events.notice("Gagal menghubungi: " + e.getMessage());
            }
        });
    }

    public synchronized void remove(String pid) {
        db.optJSONObject("contacts").remove(pid);
        persist();
        Link l = links.remove(pid);
        if (l != null) close(l.socket);
    }

    /** Kirim bingkai dari antarmuka ke kontak. */
    public boolean send(String pid, String json) {
        Link l;
        synchronized (this) {
            l = links.get(pid);
        }
        return l != null && l.enqueue(json, pool);
    }

    public void retry() {
        timer.execute(this::tick);
    }

    /** Siarkan ulang status kontak (saat antarmuka baru dibuka). */
    public synchronized void replay() {
        JSONObject c = db.optJSONObject("contacts");
        for (Iterator<String> it = c.keys(); it.hasNext(); ) {
            String pid = it.next();
            events.status(pid, c.optJSONObject(pid).optString("name"), links.containsKey(pid));
        }
        for (Link l : links.values())
            if (l.pid.startsWith("bt:")) events.status(l.pid, l.name, true);
    }

    private void tick() {
        List<Link> alive;
        List<String[]> missing = new ArrayList<>();
        synchronized (this) {
            alive = new ArrayList<>(links.values());
            JSONObject c = db.optJSONObject("contacts");
            for (Iterator<String> it = c.keys(); it.hasNext(); ) {
                String pid = it.next();
                JSONObject k = c.optJSONObject(pid);
                if (!links.containsKey(pid) && socksPort != 0 && dialing.add(pid))
                    missing.add(new String[]{pid, k.optString("onion"), k.optString("secret")});
            }
        }
        for (Link l : alive) pool.execute(() -> l.write("{\"t\":\"ping\"}"));
        for (String[] m : missing)
            pool.execute(() -> {
                try {
                    dial(m[1], m[2], m[0]);
                } catch (Exception ignored) {
                    // kontak sedang tidak aktif; dicoba lagi pada putaran berikutnya
                } finally {
                    synchronized (this) {
                        dialing.remove(m[0]);
                    }
                }
            });
    }

    private void dial(String addr, String secret, String expectPid) throws IOException, JSONException {
        Socket s = socks(addr, 80);
        boolean adopted = false;
        try {
            s.setSoTimeout(90_000);
            OutputStream out = s.getOutputStream();
            writeLine(out, new JSONObject().put("t", "auth").put("secret", secret).put("pid", myPid).put("name", myName).put("onion", onion).toString());
            InputStream in = new BufferedInputStream(s.getInputStream());
            JSONObject ok = new JSONObject(String.valueOf(readLine(in)));
            String pid = clip(ok.optString("pid"), 64);
            if (!ok.optString("t").equals("auth-ok") || pid.isEmpty() || pid.equals(myPid)) throw new IOException("ditolak");
            if (expectPid != null && !expectPid.equals(pid)) throw new IOException("identitas berubah");
            String name = clip(ok.optString("name"), 40);
            Link l = new Link(s, s.getOutputStream(), pid, true);
            synchronized (this) {
                if (expectPid != null && !db.optJSONObject("contacts").has(expectPid)) return; // baru saja dihapus
                remember(pid, name, addr, secret);
                adopted = adopt(l, name);
            }
            if (adopted) {
                s.setSoTimeout(150_000);
                read(l, in);
            }
        } finally {
            if (!adopted) close(s);
        }
    }

    private void serve(Socket s) {
        try {
            s.setSoTimeout(90_000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            JSONObject a = new JSONObject(String.valueOf(readLine(in)));
            String pid = clip(a.optString("pid"), 64), name = clip(a.optString("name"), 40);
            String addr = a.optString("onion"), secret = a.optString("secret");
            if (!a.optString("t").equals("auth") || pid.isEmpty() || pid.equals(myPid) || !addr.matches("[a-z2-7]{56}\\.onion"))
                return;
            Link l = new Link(s, s.getOutputStream(), pid, false);
            synchronized (this) {
                JSONObject known = db.optJSONObject("contacts").optJSONObject(pid);
                boolean byContact = known != null && same(known.optString("secret"), secret);
                boolean byInvite = !byContact && db.optJSONObject("invites").has(secret);
                if (!byContact && !byInvite) return;
                if (byInvite) db.optJSONObject("invites").remove(secret);
                remember(pid, name, addr, secret);
                if (!l.write(new JSONObject().put("t", "auth-ok").put("pid", myPid).put("name", myName).toString())) return;
                if (!adopt(l, name)) return;
            }
            s.setSoTimeout(150_000);
            read(l, in);
        } catch (Exception ignored) {
        } finally {
            close(s);
        }
    }

    private void remember(String pid, String name, String addr, String secret) {
        try {
            db.optJSONObject("contacts").put(pid, new JSONObject().put("name", name).put("onion", addr).put("secret", secret));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        persist();
    }

    /**
     * Bila kedua pihak saling menelepon bersamaan, keduanya harus memilih sambungan yang sama:
     * yang ditelepon oleh pid lebih kecil. Sambungan searah yang baru menggantikan yang lama.
     */
    private boolean adopt(Link l, String name) {
        Link old = links.get(l.pid);
        if (old != null) {
            boolean preferredOutbound = myPid.compareTo(l.pid.startsWith("bt:") ? l.pid.substring(3) : l.pid) < 0;
            if (old.outbound != l.outbound && l.outbound != preferredOutbound) return false;
            close(old.socket);
        }
        l.name = name;
        links.put(l.pid, l);
        events.status(l.pid, name, true);
        return true;
    }

    private void read(Link l, InputStream in) {
        try {
            String line;
            while ((line = readLine(in)) != null) {
                JSONObject d = new JSONObject(line);
                // hanya jenis bingkai chat yang boleh sampai ke antarmuka
                if (RELAYED.contains(d.optString("t"))) events.data(l.pid, d);
            }
        } catch (Exception ignored) {
        } finally {
            close(l.socket);
            synchronized (this) {
                if (links.get(l.pid) == l) {
                    links.remove(l.pid);
                    if (l.pid.startsWith("bt:") || db.optJSONObject("contacts").has(l.pid)) events.status(l.pid, l.name, false);
                }
            }
        }
    }

    private Socket socks(String host, int port) throws IOException {
        Socket s = new Socket();
        boolean ok = false;
        try {
            s.connect(new InetSocketAddress("127.0.0.1", socksPort), 10_000);
            s.setSoTimeout(90_000);
            DataInputStream in = new DataInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();
            out.write(new byte[]{5, 1, 0});
            if (in.readByte() != 5 || in.readByte() != 0) throw new IOException("SOCKS menolak");
            byte[] h = host.getBytes(StandardCharsets.US_ASCII);
            ByteArrayOutputStream q = new ByteArrayOutputStream();
            q.write(new byte[]{5, 1, 0, 3, (byte) h.length});
            q.write(h);
            q.write(port >> 8);
            q.write(port & 255);
            out.write(q.toByteArray());
            byte[] r = new byte[4];
            in.readFully(r);
            if (r[1] != 0) throw new IOException("alamat tidak terjangkau (kode " + r[1] + ")");
            int skip = r[3] == 1 ? 4 : r[3] == 4 ? 16 : in.readUnsignedByte();
            in.readFully(new byte[skip + 2]);
            ok = true;
            return s;
        } finally {
            if (!ok) close(s);
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') return new String(b.toByteArray(), StandardCharsets.UTF_8);
            if (b.size() >= MAX_LINE) throw new IOException("baris terlalu panjang");
            b.write(c);
        }
        return null;
    }

    private static void writeLine(OutputStream out, String s) throws IOException {
        out.write((s.replace("\n", " ") + "\n").getBytes(StandardCharsets.UTF_8));
        out.flush();
    }

    private static boolean same(String a, String b) {
        return !a.isEmpty() && MessageDigest.isEqual(a.getBytes(StandardCharsets.UTF_8), b.getBytes(StandardCharsets.UTF_8));
    }

    private static String clip(String s, int n) {
        return s.length() > n ? s.substring(0, n) : s;
    }

    private static void put(JSONObject o, String k, Object v) {
        try {
            o.put(k, v);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    private synchronized void persist() {
        store.save(db.toString());
    }

    private static void close(Closeable c) {
        try {
            if (c != null) c.close();
        } catch (IOException ignored) {
        }
    }

    private static class Link {
        final Closeable socket;
        final OutputStream out;
        final String pid;
        final boolean outbound;
        String name = "";

        Link(Closeable socket, OutputStream out, String pid, boolean outbound) {
            this.socket = socket;
            this.out = out;
            this.pid = pid;
            this.outbound = outbound;
        }

        private final Deque<String> urgent = new ArrayDeque<>(), bulk = new ArrayDeque<>();
        private boolean draining, dead;

        /** Antrean tak memblokir antarmuka; potongan file mengalah pada pesan, sehingga chat tetap lancar. */
        boolean enqueue(String s, Executor pool) {
            synchronized (urgent) {
                if (dead || urgent.size() + bulk.size() > 2000) return false;
                (s.startsWith("{\"t\":\"file\"") ? bulk : urgent).add(s);
                if (draining) return true;
                draining = true;
            }
            try {
                pool.execute(this::drain);
            } catch (RejectedExecutionException e) {
                return false;
            }
            return true;
        }

        private void drain() {
            while (true) {
                String s;
                synchronized (urgent) {
                    s = urgent.isEmpty() ? bulk.poll() : urgent.poll();
                    if (s == null) {
                        draining = false;
                        return;
                    }
                }
                if (!write(s)) {
                    synchronized (urgent) {
                        dead = true;
                        draining = false;
                        urgent.clear();
                        bulk.clear();
                    }
                    return;
                }
            }
        }

        synchronized boolean write(String s) {
            try {
                writeLine(out, s);
                return true;
            } catch (IOException e) {
                close(socket);
                return false;
            }
        }
    }

    /**
     * Sambungan jarak dekat (Bluetooth) yang sudah diautentikasi oleh pemasangan perangkat di sistem.
     * Kontaknya diberi awalan "bt:" supaya tidak bisa menyamar sebagai kontak Tor, dan tidak disimpan.
     */
    public void attach(InputStream raw, OutputStream out, Closeable socket, boolean outbound) {
        pool.execute(() -> {
            try {
                InputStream in = new BufferedInputStream(raw);
                writeLine(out, new JSONObject().put("t", "hi").put("pid", myPid).put("name", myName).toString());
                JSONObject h = new JSONObject(String.valueOf(readLine(in)));
                String pid = clip(h.optString("pid"), 64);
                if (!h.optString("t").equals("hi") || pid.isEmpty() || pid.equals(myPid)) return;
                Link l = new Link(socket, out, "bt:" + pid, outbound);
                l.name = clip(h.optString("name"), 32) + " (Bluetooth)";
                synchronized (this) {
                    if (!adopt(l, l.name)) return;
                }
                read(l, in);
            } catch (Exception ignored) {
            } finally {
                close(socket);
            }
        });
    }
}
