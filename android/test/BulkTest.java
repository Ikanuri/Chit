import java.io.*; import java.net.*;
class BulkTest { public static void main(String[] x) throws Exception {
  NodeTest.Peer a=new NodeTest.Peer("aaa",'a',1), b=new NodeTest.Peer("bbb",'b',1); ServerSocket ss=new ServerSocket(0); ss.setReceiveBufferSize(8192); Socket c=new Socket(); c.setSendBufferSize(8192); c.connect(ss.getLocalSocketAddress()); Socket s=ss.accept();
  InputStream slow=new FilterInputStream(s.getInputStream()){ public int read(byte[] d,int o,int n) throws IOException { try{Thread.sleep(2);}catch(InterruptedException e){} return super.read(d,o,Math.min(n,4096)); } };
  a.node.attach(c.getInputStream(),c.getOutputStream(),c,true); b.node.attach(slow,s.getOutputStream(),s,false); a.next("status"); b.next("status");
  String chunk="A".repeat(21848); long t=System.nanoTime(); for(int i=0;i<200;i++) a.node.send("bt:bbb","{\"t\":\"file\",\"text\":\""+i+"\",\"d\":\""+chunk+"\"}"); boolean sent=a.node.send("bt:bbb","{\"t\":\"msg\",\"text\":\"halo\"}"); long ms=(System.nanoTime()-t)/1000000;
  NodeTest.check(sent && ms<300,"mengirim tidak memblokir antarmuka ("+ms+" ms)"); int n=0,at=-1; for(int i=0;i<201;i++){ String e=b.next("data"); if(e.contains(" msg ")) at=n; else { if(!e.endsWith(" "+n)) throw new AssertionError("urutan "+e); n++; } }
  NodeTest.check(n==200,"200 potongan sampai berurutan"); NodeTest.check(at<20,"pesan menyalip antrean file (setelah "+at+" potongan)"); System.exit(0); } }
