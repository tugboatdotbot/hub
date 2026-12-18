package org.tugboathub.preview;

import android.app.*;
import android.content.*;
import android.os.*;
import android.util.Base64;
import android.view.*;
import android.webkit.WebView;
import java.io.*;
import java.util.concurrent.*;

/** Separate instrumentation APK. Run only on a disposable emulator home. */
public final class WidgetCheck extends Instrumentation {
    private WebView view;
    private String step;
    private static WebView find(View v){
        if(v instanceof WebView)return (WebView)v;
        if(v instanceof ViewGroup){
            ViewGroup g=(ViewGroup)v;
            for(int i=0;i<g.getChildCount();i++){
                WebView r=find(g.getChildAt(i));if(r!=null)return r;
            }
        }
        return null;
    }
    private static View speak(View view){
        if(view instanceof android.widget.TextView&&"Speak".contentEquals(((android.widget.TextView)view).getText()))return view;
        if(view instanceof ViewGroup){
            ViewGroup box=(ViewGroup)view;
            for(int i=0;i<box.getChildCount();i++){
                View found=speak(box.getChildAt(i));
                if(found!=null)return found;
            }
        }
        return null;
    }
    private String js(String code)throws Exception{
        BlockingQueue<String> out=new ArrayBlockingQueue<>(1);
        runOnMainSync(()->view.evaluateJavascript(code,v->out.offer(v==null?"null":v)));
        String result=out.poll(30,TimeUnit.SECONDS);
        if(result==null)throw new IOException("WebView stalled during "+code.substring(0,Math.min(44,code.length())));
        return result;
    }
    private void waitFor(String code)throws Exception{
        for(int n=0;n<150;n++){
            if("true".equals(js("Boolean("+code+")")))return;
            SystemClock.sleep(150);
        }
        throw new IOException("Missing "+code);
    }
    private byte[] sample(String name)throws Exception{
        try(InputStream in=getContext().getAssets().open(name+".pcm")){
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            byte[] b=new byte[4096];
            int n;while((n=in.read(b))!=-1)out.write(b,0,n);
            return out.toByteArray();
        }
    }
    private void report(String s){
        Bundle info=new Bundle();info.putString("stream","\n"+s+"\n");sendStatus(1,info);
    }
    private void say(String name,boolean follow)throws Exception{
        String encoded=Base64.encodeToString(sample(name),Base64.NO_WRAP);
        String id=js("hubVoice.begin(true,"+follow+")");
        if(!id.matches("[1-9][0-9]*"))throw new IOException("No turn for "+name);
        long start=SystemClock.elapsedRealtime();
        js("window.testDone=false;hubVoice.audio("+id+",'"+encoded+"',"+!follow+").finally(()=>window.testDone=true);true");
        waitFor("window.testDone");
        report(name+" heard "+js("window.heard")+" in "+(SystemClock.elapsedRealtime()-start)+" ms");
    }
    @Override public void onCreate(Bundle args){super.onCreate(args);step=args.getString("step","check");start();}
    // No speech or live credentials in this check. Seed before the upgrade,
    // then verify the same item in both the running and restored home.
    private static String query(TabletHome home,String action)throws Exception{
        byte[] input=("{\"action\":\""+action+"\",\"params\":{\"text\":\"Water the test basil\",\"requestId\":\"sample-upgrade-basil\"}}").getBytes("UTF-8");
        HomeLink.Result answer=home.request("/api/hub",input);
        if(answer.code!=200)throw new IOException("Check failed: "+action+" ("+answer.code+")");
        return new String(answer.data,"UTF-8");
    }
    private static void installCheck(Context c,boolean seed)throws Exception{
        TabletHome source=new TabletHome(c);
        try{
            if(seed)query(source,"add");
            if(!query(source,"home").contains("Water the test basil"))throw new IOException("Missing upgrade task");
            if(seed)return;
            File folder=java.nio.file.Files.createTempDirectory(c.getCacheDir().toPath(),"restore-").toFile();
            Context sandbox=new ContextWrapper(c){
                @Override public File getNoBackupFilesDir(){return folder;}
            };
            File encrypted=new File(folder,"test.tugboat");
            TabletHome copy=new TabletHome(sandbox);
            try{
                String code=source.backup(encrypted,null);
                try{
                    copy.backup(encrypted,"00000000000000000000000000000000");
                    throw new AssertionError("Accepted wrong code");
                }catch(IOException expected){}
                if(TabletHome.saved(sandbox))throw new IOException("Partial restore");
                copy.backup(encrypted,code);
                if(!query(copy,"home").contains("Water the test basil"))throw new IOException("Missing backup task");
                try{
                    copy.backup(encrypted,code);
                    throw new AssertionError("Replaced existing home");
                }catch(IOException expected){}
            }finally{copy.close();encrypted.delete();}
        }finally{source.close();}
    }
    @Override public void onStart(){
        Bundle result=new Bundle();
        try{
            Context app=getTargetContext();
            if(!Build.HARDWARE.matches("ranchu|goldfish")||
                !app.getSharedPreferences("screen",0).getBoolean("tabletHome",false))
                throw new IOException("Use a disposable emulator running a tablet home");
            if(step.equals("seed")||step.equals("restore")){
                installCheck(app,step.equals("seed"));
            }else if(step.equals("decode")){
                for(String name:new String[]{"create","name","add","negative","install","garden","count","packing","beach"})
                    report(name+" heard "+WakeDetector.transcribe(app,sample(name)));
            }else{
                Intent intent=new Intent(app,HubActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                Activity activity=startActivitySync(intent);
                runOnMainSync(()->view=find(activity.getWindow().getDecorView()));
                if(view==null)throw new IOException("No home page");
                // A navigation cancels callbacks scheduled against the blank page.
                boolean[] loaded={false};
                for(int i=0;i<150&&!loaded[0];i++){
                    SystemClock.sleep(150);
                    runOnMainSync(()->loaded[0]=view.getProgress()==100&&view.getUrl()!=null&&view.getUrl().endsWith("/hub"));
                }
                if(!loaded[0])throw new IOException("Tablet page did not load");
                waitFor("window.HUB_TABLET_HOME&&window.hubVoice&&window.hubKitchen");
                // Use the saved painting on the software-rendered emulator.
                js("document.getElementById('motion').checked && document.getElementById('motion').click();true");
                js("window.testDraft=document.getElementById('widget-draft');document.getElementById('read-replies').checked=false;"+
                   "const original=window.fetch;window.fetch=async(...args)=>{let r=await original(...args);"+
                   "if(args[0]==='/api/speech')window.heard=(await r.clone().json()).result?.text;return r;};true");
                if(step.equals("prepare")){
                    // Before consent, the model can load but capture must stay off.
                    String permission=android.Manifest.permission.RECORD_AUDIO;
                    if(app.checkSelfPermission(permission)==android.content.pm.PackageManager.PERMISSION_GRANTED||
                       app.getSharedPreferences("screen",0).getBoolean("tabletVoice",false))
                        throw new IOException("Use a fresh emulator without microphone permission or previous consent");
                    long start=SystemClock.elapsedRealtime();
                    runOnMainSync(()->speak(activity.getWindow().getDecorView()).performClick());
                    for(int i=0;i<200&&!WakeDetector.ready();i++)SystemClock.sleep(100);
                    if(!WakeDetector.ready()||app.checkSelfPermission(permission)==android.content.pm.PackageManager.PERMISSION_GRANTED)
                        throw new IOException("Voice preparation before consent failed");
                    report("Prepared in "+(SystemClock.elapsedRealtime()-start)+" ms without microphone permission");
                    byte[] pcm=sample("create");
                    start=SystemClock.elapsedRealtime();
                    String words=WakeDetector.transcribe(app,pcm);
                    report("First prepared phrase in "+(SystemClock.elapsedRealtime()-start)+" ms: "+words);
                    if(!words.contains("checklist"))throw new IOException("Test phrase missed");
                    result.putString("stream","\nPASS offline prepare\n");finish(Activity.RESULT_OK,result);return;
                }
                if(step.equals("reopen")){
                    waitFor("document.querySelector('#widgets [aria-checked=true]')");
                }else{
                    if(!"0".equals(js("document.querySelectorAll('#widgets article').length")))
                        throw new IOException("Use an empty test home");
                    say("create",false);
                    waitFor("testDraft.hidden&&document.querySelector('#words[data-voice-review]')");
                    js("document.getElementById('dismiss').click();document.querySelector('#dock [data-open=today]').click();"+
                        "document.getElementById('open-widgets').click();"+
                        "Array.from(document.querySelectorAll('#widgets button')).find(b=>b.textContent==='New checklist').click()");
                    waitFor("!testDraft.hidden&&testDraft.querySelectorAll('li').length===2");
                    say("name",false);
                    waitFor("testDraft.querySelector('h3').textContent.toLowerCase()==='summer trip'");
                    say("add",true);
                    waitFor("testDraft.querySelectorAll('li').length===3&&testDraft.textContent.includes('sunscreen')");
                    say("negative",true);
                    waitFor("!testDraft.hidden&&!document.querySelector('#widgets article')");
                    say("install",true);
                    waitFor("testDraft.hidden&&document.querySelector('#widgets article')");
                    js("document.querySelector('#widgets [role=checkbox]').click()");
                    waitFor("document.querySelector('#widgets [aria-checked=true]')");
                }
                waitFor("document.querySelectorAll('#widgets article').length===1&&document.querySelector('#widgets').textContent.toLowerCase().includes('summer trip')");
            }
            result.putString("stream","\nPASS offline "+step+"\n");finish(Activity.RESULT_OK,result);
        }catch(Throwable e){result.putString("stream","\nFAIL "+e+"\n");finish(Activity.RESULT_CANCELED,result);}
    }
}
