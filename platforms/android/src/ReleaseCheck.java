package org.tugboathub.preview;

import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.regex.*;
import javax.net.ssl.HttpsURLConnection;

// Trust only the key bundled with this APK. Never use the linked home or a
// web page to select the download, the signing key or the version.
public final class ReleaseCheck {
    static final long DAY=86400000L;
    static final String ROOT="https://github.com/tugboatdotbot/hub/releases/download/v";
    static final String FEED="https://raw.githubusercontent.com/tugboatdotbot/hub/main/platforms/github/live/";
    static final String ID="bot.tugboat.hub";
    private static final Pattern VERSION=Pattern.compile("(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]{0,2})\\.(0|[1-9][0-9]?)(?:-preview\\.([1-9][0-9]?))?");
    public static long code(String version){
        Matcher m=VERSION.matcher(version);
        if(!m.matches())throw new IllegalArgumentException();
        int preview=m.group(4)==null?99:Integer.parseInt(m.group(4));
        long value=Long.parseLong(m.group(1))*10000000+Long.parseLong(m.group(2))*10000+Long.parseLong(m.group(3))*100+preview;
        if((m.group(4)!=null&&preview>98)||value>2100000000L)throw new IllegalArgumentException();
        return value;
    }
    public static void verify(String publicKey,String payload,String signature)throws Exception{
        PublicKey key=KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(publicKey)));
        Signature verifier=Signature.getInstance("SHA256withECDSA");
        verifier.initVerify(key);
        verifier.update(payload.getBytes(StandardCharsets.UTF_8));
        if(!verifier.verify(Base64.getDecoder().decode(signature)))throw new GeneralSecurityException();
    }
    public static boolean newer(String channel,String version,long next,long current,String url,long expires,long bytes,String hash,long now){
        if(!("preview".equals(channel)||("stable".equals(channel)&&!version.contains("-")))||next!=code(version)||
            !url.equals(ROOT+version+"/Tugboat-Hub-"+version+"-Android.apk")||
            expires<=now||expires>now+60*DAY||bytes<1||bytes>250000000||!hash.matches("[a-f0-9]{64}"))
            throw new IllegalArgumentException();
        return next>current;
    }
    public static String small(InputStream in)throws IOException{
        try(InputStream source=in;ByteArrayOutputStream bytes=new ByteArrayOutputStream()){
            byte[] chunk=new byte[2048];
            for(int n;(n=source.read(chunk))!=-1;){
                if(bytes.size()+n>16384)throw new IOException();
                bytes.write(chunk,0,n);
            }
            return bytes.toString("UTF-8");
        }
    }
    static HttpsURLConnection open(String url,boolean asset)throws Exception{
        URL address=new URL(url);
        for(int hops=0;hops<=5;hops++){
            String host=address.getHost();
            if(!"https".equals(address.getProtocol())||address.getUserInfo()!=null||address.getPort()!=-1||
               !(asset?("github.com".equals(host)||"release-assets.githubusercontent.com".equals(host)||"objects.githubusercontent.com".equals(host)):
                 "raw.githubusercontent.com".equals(host)))throw new IOException();
            HttpsURLConnection c=(HttpsURLConnection)address.openConnection();
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(15000);c.setReadTimeout(30000);
            c.setUseCaches(false);c.setRequestProperty("Accept-Encoding","identity");
            boolean keep=false;
            try{
                int status=c.getResponseCode();
                if(status==200){keep=true;return c;}
                if(!asset||!(status==301||status==302||status==303||status==307||status==308))throw new IOException();
                address=new URL(address,c.getHeaderField("Location"));
            }finally{if(!keep)c.disconnect();}
        }
        throw new IOException();
    }
    public static void copy(InputStream in,OutputStream out,long size,String hash)throws Exception{
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        byte[] buffer=new byte[65536];
        long count=0;
        for(int n;(n=in.read(buffer))!=-1;){
            if((count+=n)>size||Thread.currentThread().isInterrupted())throw new IOException();
            digest.update(buffer,0,n);out.write(buffer,0,n);
        }
        StringBuilder actual=new StringBuilder();
        for(byte b:digest.digest())actual.append(Integer.toHexString(256+(b&255)).substring(1));
        if(count!=size||!hash.equals(actual.toString()))throw new GeneralSecurityException();
    }
}
