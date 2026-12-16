package org.tugboathub.preview;
import android.app.*;
import android.os.*;
import android.content.*;
import java.net.*;
import java.io.*;
import java.security.cert.Certificate;
import javax.net.ssl.HttpsURLConnection;

/** Isolated mock HTTPS responses for the lab only. No production hooks. */
public class ConfirmTest extends Instrumentation {
    public void onCreate(Bundle opts){super.onCreate(opts);start();}
    public void onStart(){
        try {
            final Context tests=getContext(),app=getTargetContext();
            final String asset=new org.json.JSONObject(new org.json.JSONObject(ReleaseCheck.small(tests.getAssets().open("channel.json"))).getString("payload")).getString("url");
            URL.setURLStreamHandlerFactory(protocol->!"https".equals(protocol)?null:new URLStreamHandler(){
                protected URLConnection openConnection(URL address){
                    return new HttpsURLConnection(address){
                        public void connect(){}
                        public void disconnect(){}
                        public boolean usingProxy(){return false;}
                        public int getResponseCode(){return 200;}
                        public String getCipherSuite(){return "TEST";}
                        public Certificate[] getLocalCertificates(){return null;}
                        public Certificate[] getServerCertificates(){return null;}
                        public InputStream getInputStream()throws IOException{
                            if(address.toString().matches("https://raw[.]githubusercontent[.]com/tugboatdotbot/hub/main/platforms/github/live/(preview|stable)-android[.]json"))
                                return tests.getAssets().open("channel.json");
                            if(address.toString().equals(asset))
                                return tests.getAssets().open("update.bin");
                            throw new IOException("unrecognized test URL");
                        }
                    };
                }
            });
            Activity activity=startActivitySync(new Intent(app,HubActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            runOnMainSync(()->{
                try{
                    java.lang.reflect.Method method=HubActivity.class.getDeclaredMethod("updates");
                    method.setAccessible(true);method.invoke(activity);
                }catch(Exception e){throw new RuntimeException(e);}
            });
            Bundle msg=new Bundle();msg.putString("status","Opened isolated test fixture");sendStatus(1,msg);
            SystemClock.sleep(480000);
        }catch(Throwable t){
            Bundle result=new Bundle();result.putString("error",android.util.Log.getStackTraceString(t));finish(2,result);
        }
    }
}
