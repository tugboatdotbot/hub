package org.tugboathub.preview;

import android.content.*;
import android.net.nsd.*;
import android.os.*;
import android.util.Base64;
import android.webkit.*;
import java.io.*;
import java.net.*;
import java.security.*;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.*;
import org.json.JSONObject;

/** Only this client can use the credential. No WebView SSL exceptions, public
 * address fetches, automatic POST replay or credential-bearing redirects. */
final class HomeLink {
    static String address(String value){
        String parsed=HomeAddress.parse(value.replaceFirst("^https://",""));
        return parsed==null||parsed.startsWith("http://127.")?null:parsed.substring(7);
    }
    static String print(X509Certificate leaf)throws CertificateException{
        try{
            StringBuilder s=new StringBuilder();
            for(byte b:MessageDigest.getInstance("SHA-256").digest(leaf.getEncoded()))
                s.append(String.format(Locale.US,"%02x",b&255));
            return s.toString();
        }catch(Exception e){throw new CertificateException(e);}
    }
    static String shortId(String pin){
        return pin.substring(0,16).toUpperCase(Locale.US).replaceAll("(.{4})(?!$)","$1 ");
    }
    static final class Trust implements X509TrustManager{
        final String pin;
        String seen,local;
        Trust(String pin){this.pin=pin;}
        public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
        public void checkClientTrusted(X509Certificate[] chain,String auth)throws CertificateException{throw new CertificateException();}
        public void checkServerTrusted(X509Certificate[] chain,String auth)throws CertificateException{
            if(chain==null||chain.length!=1)throw new CertificateException();
            X509Certificate leaf=chain[0];
            leaf.checkValidity();
            try{leaf.verify(leaf.getPublicKey());}catch(Exception e){throw new CertificateException(e);}
            seen=print(leaf);
            local=leaf.getSubjectX500Principal().getName().replaceFirst("^CN=","");
            if(!seen.equals(pin))throw new CertificateException("Different home");
        }
        SSLSocketFactory factory()throws Exception{
            SSLContext ssl=SSLContext.getInstance("TLS");
            ssl.init(null,new TrustManager[]{this},null);
            return ssl.getSocketFactory();
        }
    }
    // Read an untrusted candidate for comparison. Abort the handshake and
    // send no HTTP request or pairing code until the owner verifies it.
    static Trust probe(String address)throws Exception{
        Trust candidate=new Trust("");
        URL url=new URL("https://"+address);
        try(SSLSocket socket=(SSLSocket)candidate.factory().createSocket()){
            socket.connect(new InetSocketAddress(url.getHost(),url.getPort()),3000);
            socket.setSoTimeout(3000);
            try{socket.startHandshake();}catch(SSLException e){if(candidate.seen==null)throw e;}
        }
        if(candidate.seen==null)throw new IOException();
        return candidate;
    }

    final String pin,origin;
    private final String token,local;
    private final TabletHome tablet;
    private final SharedPreferences prefs;
    private Context context;
    void timers(Context c){context=c.getApplicationContext();}
    private volatile String endpoint;
    private volatile boolean closed;
    private final SSLSocketFactory sockets;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService pool=Executors.newFixedThreadPool(4);
    private NsdManager nsd;
    private NsdManager.DiscoveryListener listener;
    interface Status {void change(String state);}
    private final Status status;
    private WebMessagePort port;
    HomeLink(Context c,SharedPreferences p,Status callback){this(c,p,callback,false);}
    HomeLink(Context c,SharedPreferences p,Status callback,boolean demo){
        // Only real homes have a context for scheduling Android alarms.
        context=demo?null:c.getApplicationContext();prefs=p;status=callback;
        tablet=new TabletHome(c.getApplicationContext(),demo);
        pin=demo?UUID.randomUUID().toString().replace("-",""):prefs.getString("tabletId","");
        if(!pin.matches("[0-9a-f]{32}"))throw new IllegalStateException();
        origin="https://hub-"+pin+".invalid";
        sockets=null;token=local=null;
    }
    HomeLink(SharedPreferences p,String addr,String name,String fingerprint,String credential,Status callback)throws Exception{
        tablet=null;
        prefs=p;pin=fingerprint;token=credential;status=callback;
        endpoint=address(addr);
        if(endpoint==null||!pin.matches("[0-9a-f]{64}"))throw new IOException();
        lan=endpoint;homePort=new URL("https://"+endpoint).getPort();
        local=address(name+":"+homePort);
        if(pin.equals(prefs.getString("awayHome","")))away=HomeAddress.tailAddress(prefs.getString("awayIp",""),homePort);
        origin="https://hub-"+pin.substring(0,32)+".invalid";
        sockets=new Trust(pin).factory();
    }

    private volatile String away,lan;
    private int homePort;
    private int routeCheck;
    boolean usingAway(){return endpoint!=null&&endpoint.equals(away);}
    String awayIp(){return away==null?"":away.split(":")[0];}
    void disableAway(){
        routeCheck++;
        away=null;
        endpoint=lan;
        prefs.edit().remove("awayIp").remove("awayHome").apply();
    }
    void tryAway(String ip,Status answer){
        String target=HomeAddress.tailAddress(ip,homePort);
        if(target==null){answer.change("Enter just the PC’s Tailscale IPv4 address, starting with 100.");return;}
        int check=++routeCheck;
        pool.execute(()->{
            boolean ok=false;
            try{ok=send(target,"/hub",null).code==200;}catch(Exception ignored){}
            final boolean confirmed=ok;
            main.post(()->{
                if(closed||routeCheck!=check)return;
                if(confirmed){
                    away=target;
                    endpoint=target;
                    prefs.edit().putString("awayIp",ip.trim()).putString("awayHome",pin).apply();
                    signal("Found");
                }
                answer.change(confirmed?"Connected to this home over Tailscale. Saved.":
                    "Couldn’t verify your home. Check Tailscale on both devices and the PC address.");
            });
        });
    }
    // Probe a pinned, read-only resource on the other route. Never replay
    // a command or speech upload after an uncertain network result.
    private void fallback(String previous){
        String target=previous.equals(away)?lan:away;
        if(target==null||target.equals(previous))return;
        try{pool.execute(()->{
            try{
                Result check=send(target,"/hub",null);
                main.post(()->{
                    if(closed||!previous.equals(endpoint)||!(target.equals(away)||target.equals(lan)))return;
                    if(check.code==200){endpoint=target;signal("Found");}
                    else if(check.code==401)signal("Revoked");
                });
            }catch(Exception ignored){}
        });}catch(RejectedExecutionException ignored){}
    }
    // Never update the saved address on the strength of an advertisement.
    void discover(Context context){
        if(tablet!=null)return;
        timers(context);
        nsd=context.getSystemService(NsdManager.class);
        listener=new NsdManager.DiscoveryListener(){
            public void onDiscoveryStarted(String s){}
            public void onDiscoveryStopped(String s){}
            public void onStartDiscoveryFailed(String s,int code){}
            public void onStopDiscoveryFailed(String s,int code){}
            public void onServiceLost(NsdServiceInfo s){}
            public void onServiceFound(NsdServiceInfo s){
                if(closed||!s.getServiceName().equalsIgnoreCase("Tugboat-"+pin.substring(0,16)))return;
                try{nsd.resolveService(s,new NsdManager.ResolveListener(){
                    public void onResolveFailed(NsdServiceInfo s,int code){}
                    public void onServiceResolved(NsdServiceInfo found){
                        if(closed||found.getHost()==null)return;
                        String addr=address(found.getHost().getHostAddress()+":"+found.getPort());
                        if(addr!=null&&!addr.equals(endpoint))verify(addr);
                    }
                });}catch(RuntimeException ignored){}
            }
        };
        try{nsd.discoverServices("_tugboathub._tcp.",NsdManager.PROTOCOL_DNS_SD,listener);}
        catch(RuntimeException ignored){}
    }
    private volatile long nextLookup;
    private void verify(String addr){
        try{pool.execute(()->{
            try{
                Result out=send(addr,"/hub",null);
                if(out.code==200&&!closed){
                    lan=addr;endpoint=addr;
                    prefs.edit().putString("address",addr).apply();
                    signal("Found");
                }else if(out.code==401)signal("Revoked");
            }catch(Exception ignored){}
        });}catch(RejectedExecutionException ignored){}
    }
    void close(){
        closed=true;
        if(nsd!=null)try{nsd.stopServiceDiscovery(listener);}catch(RuntimeException ignored){}
        if(port!=null)port.close();
        pool.shutdownNow();
        if(tablet!=null)tablet.close();
    }
    private void signal(String s){main.post(()->{if(!closed&&status!=null)status.change(s);});}
    static final class Result{
        int code;
        String type,version;
        byte[] data;
        JSONObject json()throws Exception{return new JSONObject(new String(data,"UTF-8"));}
    }
    private Result send(String addr,String path,byte[] body)throws Exception{
        if(closed||!path.startsWith("/")||path.startsWith("//"))throw new IOException();
        String base="https://"+addr;
        HttpsURLConnection c=(HttpsURLConnection)new URL(base+path).openConnection(Proxy.NO_PROXY);
        try{
            c.setSSLSocketFactory(sockets);
            c.setHostnameVerifier((host,session)->{
                try{return pin.equals(print((X509Certificate)session.getPeerCertificates()[0]));}
                catch(Exception e){return false;}
            });
            c.setUseCaches(false);c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(3500);c.setReadTimeout(body==null?6000:22000);
            if(!token.isEmpty())c.setRequestProperty("Authorization","Bearer "+token);
            if(body!=null){
                c.setRequestMethod("POST");c.setDoOutput(true);c.setFixedLengthStreamingMode(body.length);
                c.setRequestProperty("Origin",base);
                c.setRequestProperty("Content-Type",path.equals("/api/speech")?"audio/pcm":"application/json");
                try(OutputStream stream=c.getOutputStream()){
                    if(closed)throw new IOException();
                    stream.write(body);
                }
            }
            Result out=new Result();
            out.code=c.getResponseCode();
            if(out.code>=300&&out.code<400)throw new IOException();
            out.type=c.getHeaderField("Content-Type");
            out.version=c.getHeaderField("X-Hub-Build");
            ByteArrayOutputStream bytes=new ByteArrayOutputStream();
            try(InputStream in=out.code>=400?c.getErrorStream():c.getInputStream()){
                // The lightweight tree mesh is 5.12 MB. Keep all other limits intact.
                int limit=path.equals("/shell/hub-art/jacaranda_tree/jacaranda_tree.bin")?5500000:5000000;
                byte[] buf=new byte[8192];int n;
                while(in!=null&&(n=in.read(buf))!=-1){
                    if(closed||bytes.size()+n>limit)throw new IOException();
                    bytes.write(buf,0,n);
                }
            }
            out.data=bytes.toByteArray();
            return out;
        }finally{c.disconnect();}
    }
    Result request(String path,byte[] body)throws Exception{
        String current=endpoint;
        try{
            if(closed)throw new IOException();
            Result result=tablet==null?send(current,path,body):tablet.request(path,body);
            if(!closed&&context!=null&&path.equals("/api/hub")&&result.code==200&&result.type.startsWith("application/json")){
                try{
                    JSONObject data=result.json().optJSONObject("result");
                    TimerAlerts.sync(context,data);
                    if(data!=null&&data.has("timer"))signal("Timer started");
                }
                catch(Exception ignored){signal("Timer warning");}
            }
            if(result.code==401){if(context!=null)TimerAlerts.clear(context);signal("Revoked");}
            else if(path.equals("/api/hub")&&result.code==200)signal("Connected");
            return result;
        }catch(Exception e){
            if(!closed && tablet==null && SystemClock.elapsedRealtime()>nextLookup){
                nextLookup=SystemClock.elapsedRealtime()+6000;
                if(away!=null)fallback(current);
                if(local!=null)verify(local);
            }
            signal(e instanceof SSLException&&away==null?"Changed":"Reconnecting");
            throw e;
        }
    }
    boolean allows(String url){
        return url.startsWith(origin+"/")&&!url.contains("\\");
    }
    static WebResourceResponse error(int code){
        return new WebResourceResponse("text/plain","UTF-8",code,"Unavailable",Collections.emptyMap(),
            new ByteArrayInputStream(new byte[0]));
    }
    WebResourceResponse resource(String url){
        if(!allows(url))return error(403);
        String path=url.substring(origin.length());
        if(!path.matches("/(hub|(kit|shell|shared|icons)/[A-Za-z0-9._/?=&-]+)"))return error(403);
        try{
            Result r=request(path,null);
            if(r.code!=200)return error(r.code);
            Map<String,String> headers=new HashMap<>();
            headers.put("Cache-Control","no-store");
            // Only the bundled scene may fetch its own small mesh and textures.
            // The top-level page still has no direct network or device access.
            boolean scene=path.split("\\?",2)[0].equals("/shell/hub-art/meadow2.html");
            String policy="default-src 'self'; object-src 'none'; base-uri 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; ";
            headers.put("Content-Security-Policy",policy+(scene?
                "connect-src "+origin+"/shell/hub-art/; frame-src 'none'":
                "connect-src 'none'; frame-src "+origin+"/shell/hub-art/meadow2.html"));
            return new WebResourceResponse(r.type.split(";")[0],"UTF-8",200,"OK",headers,new ByteArrayInputStream(r.data));
        }catch(Exception e){return error(503);}
    }

    // A message port bound to the top-level, exact origin carries only the
    // two allowed API calls. No generic network or microphone interface.
    void attach(WebView view){
        if(port!=null)port.close();
        WebMessagePort[] ports=view.createWebMessageChannel();
        port=ports[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
            @Override public void onMessage(WebMessagePort channel,WebMessage message){
                if(closed||channel!=port||message.getData()==null||message.getData().length()>800000)return;
                pool.execute(()->{
                    JSONObject response=new JSONObject();
                    try{
                        JSONObject m=new JSONObject(message.getData());
                        String path=m.getString("path");
                        response.put("id",m.getInt("id"));
                        if(!path.matches("/api/(hub|speech)"))throw new IOException();
                        byte[] payload=path.equals("/api/speech")?Base64.decode(m.getString("body"),Base64.NO_WRAP):m.getString("body").getBytes("UTF-8");
                        Result out=request(path,payload);
                        response.put("code",out.code).put("type",out.type).put("version",out.version)
                            .put("body",Base64.encodeToString(out.data,Base64.NO_WRAP));
                    }catch(Exception ignored){}
                    main.post(()->{if(!closed&&port==channel)channel.postMessage(new WebMessage(response.toString()));});
                });
            }
        });
        view.postWebMessage(new WebMessage("hub-link",new WebMessagePort[]{ports[1]}),android.net.Uri.parse(origin));
    }
}
