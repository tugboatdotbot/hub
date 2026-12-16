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
        System.out.println("Home address checks passed.");
    }
}
