package org.tugboathub.preview;

import java.net.URI;
import java.util.Locale;

/** Normalize the authority only. HomeLink always uses TLS. No credentials or codes in saved URLs. */
public final class HomeAddress {
    private static boolean local(String host){
        if(host.matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.local"))return true;
        if(!host.matches("(?:[0-9]{1,3}\\.){3}[0-9]{1,3}"))return false;
        String[] parts=host.split("\\.");
        for(String part:parts)if(Integer.parseInt(part)>255 || (part.length()>1&&part.startsWith("0")))return false;
        int a=Integer.parseInt(parts[0]), b=Integer.parseInt(parts[1]);
        return host.equals("127.0.0.1") || a==10 || (a==172&&b>=16&&b<=31) || (a==192&&b==168);
    }
    // Separate from pairing. Only an existing home may use its second route.
    // Keep the linked port and require a plain Tailscale IPv4 address.
    public static String tailAddress(String raw,int port){
        if(raw==null||port<1024||port>65535)return null;
        String ip=raw.trim();
        if(!ip.matches("100\\.(?:6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\\.(?:0|[1-9][0-9]{0,2})\\.(?:0|[1-9][0-9]{0,2})"))return null;
        String[] parts=ip.split("\\.");
        if(Integer.parseInt(parts[2])>255||Integer.parseInt(parts[3])>255||
           ip.equals("100.100.100.100")||ip.startsWith("100.100.0."))return null;
        return ip+":"+port;
    }
    public static String parse(String raw){
        try {
            String value=raw.trim().toLowerCase(Locale.ROOT);
            URI u=new URI(value.startsWith("http://")?value:"http://"+value);
            String host=u.getHost();
            int port=u.getPort()==-1?8841:u.getPort();
            if(host==null || !local(host) || port<1024 || port>65535 ||
                u.getUserInfo()!=null || u.getRawQuery()!=null || u.getRawFragment()!=null ||
                !u.getRawPath().matches("(/|/hub|/wall)?") ||
                !u.getRawAuthority().equals(host+(u.getPort()<0?"":":"+port)))return null;
            return "http://"+host+":"+port;
        }catch(Exception e){return null;}
    }
    public static boolean allowed(String origin,String request) {
        if(origin==null || request==null || !request.startsWith(origin+"/"))return false;
        try {
            URI u=new URI(request);
            return ("http://"+u.getRawAuthority()).equals(origin) && u.getRawUserInfo()==null;
        }catch(Exception e){return false;}
    }
}
