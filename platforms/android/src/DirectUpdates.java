package org.tugboathub.preview;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.widget.*;
import java.io.*;
import java.util.Arrays;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

/** Available only in a signed direct build. No service, microphone, home
 * connection, WebView bridge or background install permission. */
final class DirectUpdates {
    private final Activity host;
    private final SharedPreferences prefs;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final JSONObject policy;
    private final PackageInfo installed;
    private final Runnable notify;
    private boolean active,busy,manual;
    private JSONObject offer;
    private String message="";
    private AlertDialog panel;
    private TextView status;
    private Thread worker;
    private long lastAttempt;
    private final Runnable tick=this::schedule;

    static DirectUpdates create(Activity host,Runnable notify){
        if(!ReleaseCheck.ID.equals(host.getPackageName()))return null;
        try{return new DirectUpdates(host,notify);}catch(Exception noChannel){return null;}
    }
    private DirectUpdates(Activity activity,Runnable notify)throws Exception{
        this.notify=notify;host=activity;
        policy=new JSONObject(ReleaseCheck.small(host.getAssets().open("channel.json")));
        String channel=policy.getString("channel");
        if(!("preview".equals(channel)||"stable".equals(channel))||
           !policy.getString("url").equals(ReleaseCheck.FEED+channel+"-android.json"))throw new IOException();
        installed=host.getPackageManager().getPackageInfo(host.getPackageName(),PackageManager.GET_SIGNATURES);
        prefs=host.getSharedPreferences("directUpdates",Context.MODE_PRIVATE);
        try{offer=read(prefs.getString("offer",""));}catch(Exception stale){}
        File[] old=host.getCacheDir().listFiles((dir,name)->name.matches("[0-9a-f]{64}\\.apk"));
        if(old!=null)for(File file:old)if(offer==null||!file.getName().equals(offer.optString("sha256")+".apk"))file.delete();
    }
    private JSONObject read(String json)throws Exception{
        JSONObject envelope=new JSONObject(json);
        String payload=envelope.getString("payload"),channel=policy.getString("channel");
        ReleaseCheck.verify(policy.getString("publicKey"),payload,envelope.getString("signature"));
        JSONObject e=new JSONObject(payload);
        if(!"tugboat-hub-android".equals(e.getString("product"))||!host.getPackageName().equals(e.getString("applicationId"))||
           !channel.equals(e.getString("channel")))throw new IOException();
        return ReleaseCheck.newer(channel,e.getString("version"),e.getLong("versionCode"),installed.versionCode,
            e.getString("url"),e.getLong("expires"),e.getLong("bytes"),e.getString("sha256"),System.currentTimeMillis())?e:null;
    }
    boolean ready(){return offer!=null&&offer.optLong("expires")>System.currentTimeMillis();}
    void resume(){active=true;schedule();render();}
    void pause(){active=false;main.removeCallbacks(tick);}
    void destroy(){pause();if(worker!=null)worker.interrupt();if(panel!=null)panel.dismiss();}
    private void schedule(){
        main.removeCallbacks(tick);
        if(!active||!prefs.getBoolean("automatic",false))return;
        long now=System.currentTimeMillis();
        long last=Math.max(lastAttempt,prefs.getLong("checked",0));
        long wait=last>now?0:last+ReleaseCheck.DAY-now;
        if(wait<=0&&!busy){check(false);wait=ReleaseCheck.DAY;}
        main.postDelayed(tick,Math.max(60000,wait));
    }
    private void showMessage(String text){message=text;render();}
    private boolean closed(){return host.isFinishing()||host.isDestroyed();}
    private void check(boolean requested){
        if(busy)return;
        busy=true;manual=requested;lastAttempt=System.currentTimeMillis();
        showMessage("Checking GitHub…");
        worker=new Thread(()->{
            try{
                HttpsURLConnection connection=ReleaseCheck.open(policy.getString("url"),false);
                String json;
                try{json=ReleaseCheck.small(connection.getInputStream());}finally{connection.disconnect();}
                JSONObject found=read(json);
                main.post(()->{
                    if(closed())return;
                    busy=false;offer=found;
                    prefs.edit().putLong("checked",System.currentTimeMillis()).putString("offer",json).apply();
                    notify.run();
                    showMessage(ready()?"":"You have the latest version.");
                    if(ready()&&active&&!manual&&(panel==null||!panel.isShowing()))
                        Toast.makeText(host,"Hub update available in About & updates",Toast.LENGTH_LONG).show();
                });
            }catch(Exception failed){fail("Couldn’t verify an update. Check your connection and try later.");}
        },"Hub update check");
        worker.start();
    }
    private void fail(String text){
        main.post(()->{if(!closed()){busy=false;showMessage(text);}});
    }
    void show(boolean tablet,boolean saved,Runnable backup){
        if(panel!=null&&panel.isShowing())return;
        LinearLayout box=new LinearLayout(host);
        box.setOrientation(LinearLayout.VERTICAL);
        int margin=(int)(20*host.getResources().getDisplayMetrics().density);
        box.setPadding(margin,margin/2,margin,0);
        status=new TextView(host);status.setTextSize(16);box.addView(status);
        CheckBox automatic=new CheckBox(host);automatic.setText("Check GitHub daily while Hub is open");
        automatic.setChecked(prefs.getBoolean("automatic",false));
        automatic.setOnCheckedChangeListener((button,value)->{prefs.edit().putBoolean("automatic",value).apply();schedule();});
        box.addView(automatic);
        TextView help=new TextView(host);
        help.setText("Checks contact GitHub without sending your household data. You choose when to download and install."
            +(saved?" Back up before switching apps. Uninstalling erases the tablet home.":"")
            +(!tablet?" A linked PC updates separately.":""));
        box.addView(help);
        ScrollView scroll=new ScrollView(host);scroll.addView(box);
        AlertDialog.Builder builder=new AlertDialog.Builder(host).setTitle("Tugboat Hub "+installed.versionName)
            .setView(scroll).setNegativeButton("Close",null).setPositiveButton("Check now",null);
        if(tablet)builder.setNeutralButton("Back up",(d,w)->backup.run());
        panel=builder.show();
        panel.getButton(-1).setOnClickListener(v->{if(ready())confirm();else check(true);});
        render();
    }
    private void render(){
        if(panel==null||!panel.isShowing())return;
        boolean available=ready();
        status.setText((available&&!busy?"Version "+offer.optString("version")+" is available.\n":"")
            +(message.isEmpty()&&!available?"Check for a newer Android app.":message));
        Button action=panel.getButton(-1);
        action.setText(available?"Update":"Check now");action.setEnabled(!busy);
    }
    private void confirm(){
        if(busy||!ready())return;
        if(!host.getPackageManager().canRequestPackageInstalls()){
            new AlertDialog.Builder(host).setTitle("Allow updates from Hub?")
                .setMessage("Android needs permission to open the verified installer. Allow this source, then return and tap Update. You can also download the APK from the original GitHub release page.")
                .setNegativeButton("Cancel",null).setPositiveButton("Settings",(d,w)->{
                    try{host.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+host.getPackageName())));}
                    catch(RuntimeException unavailable){showMessage("Open Android Settings → Install unknown apps → Tugboat Hub.");}
                }).show();
            return;
        }
        new AlertDialog.Builder(host).setTitle("Update Tugboat Hub?")
            .setMessage("Save any drafts first. Hub will download "+((offer.optLong("bytes")+999999)/1000000)+" MB from GitHub and check the file. Android will ask before restarting the app.")
            .setNegativeButton("Later",null).setPositiveButton("Download",(d,w)->download()).show();
    }
    private void download(){
        if(busy||!ready()){render();return;}
        busy=true;showMessage("Downloading and verifying the update…");
        JSONObject e=offer;
        worker=new Thread(()->{
            File part=null;
            try{
                part=File.createTempFile("hub-update-",".apk",host.getCacheDir());
                HttpsURLConnection c=ReleaseCheck.open(e.getString("url"),true);
                try(InputStream in=c.getInputStream();OutputStream out=new FileOutputStream(part)){
                    ReleaseCheck.copy(in,out,e.getLong("bytes"),e.getString("sha256"));
                }finally{c.disconnect();}
                PackageInfo apk=host.getPackageManager().getPackageArchiveInfo(part.getPath(),PackageManager.GET_SIGNATURES);
                if(apk==null||!installed.packageName.equals(apk.packageName)||apk.versionCode!=e.getLong("versionCode")||
                   !e.getString("version").equals(apk.versionName)||installed.signatures==null||installed.signatures.length!=1||
                   !Arrays.equals(apk.signatures,installed.signatures))throw new IOException();
                File target=new File(host.getCacheDir(),e.getString("sha256")+".apk");
                if(!part.renameTo(target))throw new IOException();
                main.post(()->{
                    if(closed())return;
                    busy=false;
                    if(!ready()){showMessage("Check again before installing.");return;}
                    if(!active||panel==null||!panel.isShowing()){showMessage("Download finished. Tap Update to retry.");return;}
                    Uri uri=Uri.parse("content://"+host.getPackageName()+".updates/"+target.getName());
                    try{
                        host.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,UpdateFile.MIME)
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
                        showMessage("Choose Update in Android. If canceled, you can retry later.");
                    }catch(RuntimeException blocked){showMessage("Android couldn’t open the installer. Keep this version installed.");}
                });
            }catch(Exception failed){fail("Download or verification failed. Your current app is unchanged.");}
            finally{if(part!=null)part.delete();}
        },"Hub update download");
        worker.start();
    }
}
