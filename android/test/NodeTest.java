import app.chit.tor.Node;
import org.json.JSONObject;
import java.io.*; import java.net.*; import java.util.*; import java.util.concurrent.*; import java.lang.reflect.*;
public class NodeTest {
  static final Map<String,Integer> ONIONS = new ConcurrentHashMap<>();
  static void pipe(InputStream i, OutputStream o, Socket x, Socket y){ new Thread(()->{ byte[] b=new byte[4096]; int n; try{ while((n=i.read(b))>0){o.write(b,0,n);o.flush();} }catch(IOException e){} try{x.close();y.close();}catch(IOException e){} }).start(); }
  static int fakeSocks() throws Exception { ServerSocket ss=new ServerSocket(0); Thread t=new Thread(()->{ while(true){ try{ Socket c=ss.accept(); new Thread(()->{ try{
      DataInputStream in=new DataInputStream(c.getInputStream()); OutputStream out=c.getOutputStream(); in.readFully(new byte[3]); out.write(new byte[]{5,0});
      in.readFully(new byte[4]); byte[] h=new byte[in.readUnsignedByte()]; in.readFully(h); in.readFully(new byte[2]); Integer port=ONIONS.get(new String(h));
      if(port==null){ out.write(new byte[]{5,4,0,1,0,0,0,0,0,0}); c.close(); return; }
      Socket d=new Socket("127.0.0.1",port); out.write(new byte[]{5,0,0,1,0,0,0,0,0,0}); pipe(in,d.getOutputStream(),c,d); pipe(d.getInputStream(),out,c,d);
    }catch(Exception e){} }).start(); }catch(IOException e){return;} } }); t.setDaemon(true); t.start(); return ss.getLocalPort(); }
  static class Peer implements Node.Events { final String[] db={"{}"}; Node node; int port; final String onion; final BlockingQueue<String> ev=new LinkedBlockingQueue<>();
    Peer(String pid,char c,int socks) throws Exception { onion=String.valueOf(c).repeat(56)+".onion"; start(pid,socks); }
    void start(String pid,int socks) throws Exception { node=new Node(new Node.Store(){ public String load(){return db[0];} public void save(String s){db[0]=s;} },this); port=node.listen(0); ONIONS.put(onion,port); node.setProfile(pid,pid.toUpperCase()); node.setTor(socks,onion); }
    public void status(String p,String n,boolean on){ ev.add("status "+p+" "+n+" "+on); }
    public void data(String p,JSONObject d){ ev.add("data "+p+" "+d.optString("t")+" "+d.optString("text")); }
    public void notice(String t){ ev.add("notice "+t); }
    String next(String prefix) throws Exception { long end=System.currentTimeMillis()+45000; String s; while((s=ev.poll(Math.max(1,end-System.currentTimeMillis()),TimeUnit.MILLISECONDS))!=null){ if(s.startsWith(prefix)) return s; } throw new AssertionError("tidak ada: "+prefix); }
  }
  static void check(boolean ok,String what){ if(!ok) throw new AssertionError(what); System.out.println("LULUS "+what); }
  public static void main(String[] x) throws Exception {
    int socks=fakeSocks(); Peer a=new Peer("aaa",'a',socks), b=new Peer("bbb",'b',socks), m=new Peer("mmm",'c',socks);
    String code=a.node.invite(); check(code.startsWith("chit-tor:"+"a".repeat(56)+":"),"format undangan");
    b.node.join(code);
    check(a.next("status bbb").endsWith("BBB true"),"A mengenali B"); check(b.next("status aaa").endsWith("AAA true"),"B mengenali A");
    check(b.node.send("aaa","{\"t\":\"msg\",\"id\":\"1\",\"text\":\"halo\\nbaris dua\"}"),"B kirim"); check(a.next("data bbb msg").contains("halo\nbaris dua"),"A menerima");
    check(a.node.send("bbb","{\"t\":\"ack\",\"ids\":[\"1\"],\"read\":true}"),"A kirim ack"); b.next("data aaa ack"); check(true,"B menerima ack");
    a.node.send("bbb","{\"t\":\"tidak-dikenal\"}"); a.node.send("bbb","{\"t\":\"hello\",\"pid\":\"x\"}"); a.node.send("bbb","{\"t\":\"msg\",\"text\":\"sesudahnya\"}");
    check(b.next("data").contains("sesudahnya"),"bingkai selain chat dibuang");
    m.node.join(code); m.next("notice Gagal"); check(true,"undangan sekali pakai: orang ketiga ditolak");
    m.node.join("chit-tor:"+"a".repeat(56)+":"+"0".repeat(32)); m.next("notice Gagal"); check(true,"rahasia salah ditolak");
    b.node.stop(); check(a.next("status bbb").endsWith("false"),"A melihat B pergi");
    b.ev.clear(); b.start("bbb",socks);
    b.next("status aaa AAA true"); a.next("status bbb BBB true"); check(true,"tersambung ulang tanpa kode, hanya dari data tersimpan");
    Thread.sleep(500); a.ev.clear(); b.ev.clear(); a.node.retry(); b.node.retry(); Thread.sleep(1000);
    check(b.node.send("aaa","{\"t\":\"msg\",\"text\":\"lagi\"}") && a.next("data bbb msg").endsWith("lagi"),"pesan setelah sambung ulang");
    a.node.remove("bbb"); b.next("status aaa AAA false"); b.node.retry(); Thread.sleep(1500); check(!b.node.send("aaa","{\"t\":\"msg\"}"),"kontak dihapus: tidak bisa masuk lagi");
    System.out.println("SEMUA LULUS"); System.exit(0);
  }
}
class BtTest {
  public static void main(String[] x) throws Exception {
    NodeTest.Peer a=new NodeTest.Peer("aaa",'a',1), b=new NodeTest.Peer("bbb",'b',1);
    java.net.ServerSocket ss=new java.net.ServerSocket(0); java.net.Socket c=new java.net.Socket("127.0.0.1",ss.getLocalPort()), s=ss.accept();
    a.node.attach(c.getInputStream(),c.getOutputStream(),c,true); b.node.attach(s.getInputStream(),s.getOutputStream(),s,false);
    NodeTest.check(a.next("status bt:bbb").endsWith("true") && b.next("status bt:aaa").endsWith("true"),"jalur jarak dekat saling mengenali");
    b.node.send("bt:aaa","{\"t\":\"msg\",\"text\":\"tanpa internet\"}"); NodeTest.check(a.next("data bt:bbb msg").endsWith("tanpa internet"),"pesan lewat jalur jarak dekat");
    a.node.send("bt:bbb","{\"t\":\"ice\"}"); b.next("data bt:aaa ice"); NodeTest.check(true,"sinyal panggilan diteruskan");
    c.close(); NodeTest.check(b.next("status bt:aaa").endsWith("false"),"putus terdeteksi");
    System.out.println("SEMUA LULUS"); System.exit(0);
  }
}
