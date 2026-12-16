import org.tugboathub.preview.HomeAddress;
public class AddressCheck {
    public static void main(String[] args) {
        String hub="http://192.168.1.4:8841";
        for(String url:new String[]{"192.168.1.4"," 192.168.1.4:8841 ","http://192.168.1.4:8841/hub",hub+"/wall"})
            if(!hub.equals(HomeAddress.parse(url)))throw new AssertionError(url);
        for(String url:new String[]{"host.local:8481","10.0.2.2:8841","172.31.1.1:9000","127.0.0.1:8841"})
            if(HomeAddress.parse(url)==null)throw new AssertionError(url);
        for(String url:new String[]{"http://example.org","https://192.168.1.2","127.1","192.168.1.1:80","192.168.0.999",
            "file:///data","hub.local@site.test","hub.local:8000#123456","192.168.1.1?code=123456","172.32.1.1",
            "192.168.1.1\\@example.org","192.168.01.8:8881","host.local:8841/settings","host.local:8841:8080"})
            if(HomeAddress.parse(url)!=null)throw new AssertionError(url);
        for(String url:new String[]{hub+".example/hub",hub+"@external.test/hub",hub+"2/hub","file:///data","javascript:alert(1)"})
            if(HomeAddress.allowed(hub,url))throw new AssertionError(url);
        for(String url:new String[]{hub+"/",hub+"/hub",hub+"/api/hub",hub+"/wall?picture=photo",hub+"/catalog#create"})
            if(!HomeAddress.allowed(hub,url))throw new AssertionError(url);
        for(String ip:new String[]{"100.64.0.1","100.85.13.12","100.127.255.254"}){
            if(!(ip+":8481").equals(HomeAddress.tailAddress(ip,8481)))throw new AssertionError(ip);
            if(HomeAddress.parse(ip)!=null)throw new AssertionError("VPN admitted for initial pairing");
        }
        for(String ip:new String[]{"100.63.1.1","100.128.0.1","100.100.100.100","100.100.0.5","100.66.256.4",
            "100.65.02.1","100.65.0.1:80","100.65.0.1/x","8.8.8.8","example.org",""})
            if(HomeAddress.tailAddress(ip,8481)!=null)throw new AssertionError(ip);
        System.out.println("Home address checks passed.");
    }
}
