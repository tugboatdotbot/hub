import org.tugboathub.preview.ReleaseCheck;
import java.io.*;
import java.util.*;
import java.security.*;

public class ReleaseCheckTest {
    interface Trial {void run() throws Exception;}
    static void reject(Trial t)throws Exception{
        try{t.run();}catch(Exception wanted){return;}
        throw new AssertionError("Expected rejection");
    }
    public static void main(String[] args)throws Exception{
        String key=args[0],payload=new String(Base64.getDecoder().decode(args[1]),"UTF-8");
        ReleaseCheck.verify(key,payload,args[2]);
        reject(()->ReleaseCheck.verify(key,payload+" ",args[2]));
        String v="0.2.0-preview.32",url="https://github.com/tugboatdotbot/hub/releases/download/v"+v+"/Tugboat-Hub-"+v+"-Android.apk";
        String hash="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        if(!ReleaseCheck.newer("preview",v,20032,20031,url,2000,3,hash,1000)||
            ReleaseCheck.newer("preview",v,20032,20032,url,2000,3,hash,1000)||
            ReleaseCheck.code("0.2.0")!=20099)throw new AssertionError();
        reject(()->ReleaseCheck.newer("stable",v,20032,1,url,2000,3,hash,1000));
        reject(()->ReleaseCheck.newer("preview",v,20032,1,url,2000,3,hash,2000));
        reject(()->ReleaseCheck.newer("preview",v,20032,1,url+"?",2000,3,hash,1000));
        reject(()->ReleaseCheck.newer("preview",v,20034,1,url,2000,3,hash,1000));
        reject(()->ReleaseCheck.newer("preview",v,20032,1,url,2000,250000001,hash,1000));
        reject(()->ReleaseCheck.code("0.2.0-preview.99"));
        reject(()->ReleaseCheck.small(new ByteArrayInputStream(new byte[16385])));
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        ReleaseCheck.copy(new ByteArrayInputStream("abc".getBytes()),out,3,hash);
        for(String bad:new String[]{"ab","abd","abcd"})reject(()->ReleaseCheck.copy(new ByteArrayInputStream(bad.getBytes()),out,3,hash));
        System.out.println("Android update signature, version, freshness, download and bounds checks passed");
    }
}
