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
    private static View toolbarButton(View view,String text){
        if(view instanceof android.widget.TextView&&text.contentEquals(((android.widget.TextView)view).getText()))return view;
        if(view instanceof ViewGroup){
            ViewGroup box=(ViewGroup)view;
            for(int i=0;i<box.getChildCount();i++){
                View found=toolbarButton(box.getChildAt(i),text);
                if(found!=null)return found;
            }
        }
        return null;
    }
    // Only for a disposable offline emulator. The page tries its real begin()
    // but withholds every valid turn ID, so native capture never starts.
    private void wakeResume(Activity activity)throws Exception{
        SharedPreferences prefs=activity.getSharedPreferences("screen",0);
        String home=prefs.getString("tabletId","");
        if(home.isEmpty()||prefs.contains("handsFreeHome")||prefs.contains("handsFreeFollow")||
           activity.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)!=android.content.pm.PackageManager.PERMISSION_GRANTED)
            throw new IOException("Use an emulator home without remembered listening and with mic permission");
        js("window.wordsField=document.getElementById('words');window.tries=[];window.accepted=[];"+
           "window.nativeBegin=hubVoice.begin;hubVoice.begin=(wake,follow)=>{"+
           "tries.push([wake,follow]);if(window.blockNext){window.blockNext();window.blockNext=null;}"+
           "const id=nativeBegin(wake,follow);if(!id)return id;"+
           "accepted.push([wake,follow]);hubVoice.cancel();return null;};true");
        waitFor("window.nativeBegin && hubVoice.local && hubVoice.conversation===2 && !document.hidden");
        try{
            for(String kind:new String[]{"setup","draft","dialog","stop"}){
                String block=kind.equals("draft")?"wordsField.value='Do not send this draft'":
                    kind.equals("dialog")?"window.blocker=document.createElement('dialog');document.body.append(blocker);blocker.showModal()":
                    "wordsField.readOnly=true";
                js("tries=[];accepted=[];window.blockNext=()=>{"+block+"};true");
                prefs.edit().putString("handsFreeHome",home).putBoolean("handsFreeFollow",true).apply();
                runOnMainSync(()->{callActivityOnPause(activity);callActivityOnResume(activity);});
                waitFor("tries.length===1&&!window.blockNext");
                SystemClock.sleep(4750);
                if(!"true".equals(js("tries.length===1&&accepted.length===0")))
                    throw new IOException("Unexpected retry during "+kind);
                if(kind.equals("draft")&&!"true".equals(js("wordsField.value==='Do not send this draft'")))
                    throw new IOException("Edited text changed");
                report("PASS waiting during "+kind);
                if(kind.equals("stop")){
                    runOnMainSync(()->{
                        View stop=toolbarButton(activity.getWindow().getDecorView(),"Stop");
                        if(stop!=null)stop.performClick();
                    });
                    if(prefs.contains("handsFreeHome"))throw new IOException("Stop did not forget listening");
                }
                js("wordsField.readOnly=false;wordsField.value='';window.blocker?.remove();true");
                if(kind.equals("stop")){
                    SystemClock.sleep(4900);
                    if(!"true".equals(js("tries.length===1&&accepted.length===0")))throw new IOException("Stop was undone");
                    report("PASS explicit Stop survived another home poll");
                }else{
                    waitFor("accepted.length===1");
                    if(!"true".equals(js("tries.length===2&&accepted[0][0]&&!accepted[0][1]"))||
                       !prefs.getBoolean("handsFreeFollow",false)||!home.equals(prefs.getString("handsFreeHome","")))
                        throw new IOException("Expected fresh wake gate with original choices after "+kind);
                    report("PASS fresh wake after "+kind);
                }
            }
        }finally{
            prefs.edit().remove("handsFreeHome").remove("handsFreeFollow").commit();
        }
    }
    // Exercise Android's actual dispatch as well as the legacy entry point.
    // Calling hubScreen.back() from a browser test alone misses OS regressions.
    private void menuBack(Activity activity)throws Exception{
        SharedPreferences prefs=activity.getSharedPreferences("screen",0);
        String remembered=prefs.getString("handsFreeHome","");
        boolean follow=prefs.getBoolean("handsFreeFollow",false);
        js("document.getElementById('later')?.click();document.getElementById('shop').click();"+
            "document.getElementById('grocery').value='Rosemary';true");
        String shopping="!document.getElementById('shopping').hidden&&document.getElementById('grocery').value==='Rosemary'";
        waitFor(shopping);
        for(boolean legacy:new boolean[]{false,true}){
            runOnMainSync(()->toolbarButton(activity.getWindow().getDecorView(),"More").performClick());
            waitFor("!document.getElementById('tools').hidden");
            if(legacy)runOnMainSync(activity::onBackPressed);
            else sendKeyDownUpSync(KeyEvent.KEYCODE_BACK);
            waitFor("!document.hidden&&"+shopping);
            if(!remembered.equals(prefs.getString("handsFreeHome",""))||follow!=prefs.getBoolean("handsFreeFollow",false))
                throw new IOException("Back changed the remembered voice mode");
        }
    }
    // Go through the real WebView and Android approval dialogs. Only the test
    // APK can substitute generated audio at the end of the capture step.
    private static Object member(Object target,String name)throws Exception{
        java.lang.reflect.Field field=target.getClass().getDeclaredField(name);
        field.setAccessible(true);
        return field.get(target);
    }
    // Cancelling the Android dialog sends the page its reply before the
    // underlying window can accept a second tap. Scripted clicks can race it.
    private void tapReport(String id)throws Exception{
        boolean[] focused={false};
        for(int n=0;n<100;n++){
            runOnMainSync(()->focused[0]=view.hasWindowFocus());
            if(focused[0]){
                js("byId('"+id+"').click();true");
                return;
            }
            SystemClock.sleep(50);
        }
        throw new IOException("No Android window focus before "+id);
    }
    private void reportPrompt(Activity activity,String label,boolean accept)throws Exception{
        String pcm=accept&&label.equals("Dictate")?Base64.encodeToString(sample("add"),Base64.NO_WRAP):null;
        for(int n=0;n<100;n++){
            boolean[] handled={false};
            runOnMainSync(()->{
                try{
                    Object tools=member(activity,"report");
                    if(tools==null)return;
                    AlertDialog dialog=(AlertDialog)member(tools,"prompt");
                    if(dialog==null||!dialog.isShowing())return;
                    if(!label.contentEquals(dialog.getButton(AlertDialog.BUTTON_POSITIVE).getText()))
                        throw new AssertionError("Expected "+label+" confirmation");
                    if(!accept)dialog.cancel();
                    else if(pcm==null)dialog.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
                    else{
                        int id=(Integer)member(tools,"request");
                        dialog.dismiss();
                        java.lang.reflect.Method m=tools.getClass().getDeclaredMethod("transcribe",int.class,String.class);
                        m.setAccessible(true);
                        view.post(new Runnable(){
                            int retries=30;
                            public void run(){
                                if(!view.hasWindowFocus()&&retries-- > 0){view.postDelayed(this,50);return;}
                                try{m.invoke(tools,id,pcm);}catch(Exception e){throw new AssertionError(e);}
                            }
                        });
                    }
                    handled[0]=true;
                }catch(Exception e){throw new AssertionError(e);}
            });
            if(handled[0])return;
            SystemClock.sleep(100);
        }
        throw new IOException("No "+label+" prompt (accept="+accept+")");
    }
    // Use the same gate as Menu → Reload. A harmless marker stands in for
    // reloading so the test can reopen the form and verify the kept image.
    private void reloadGate(Activity activity,boolean expected)throws Exception{
        java.lang.reflect.Method gate=activity.getClass().getDeclaredMethod("whenClear",Runnable.class);
        gate.setAccessible(true);
        CountDownLatch allowed=new CountDownLatch(1);
        runOnMainSync(()->{
            try{gate.invoke(activity,(Runnable)allowed::countDown);}
            catch(Exception e){throw new AssertionError(e);}
        });
        js("true"); // Wait for the WebView's preceding draft check.
        if(allowed.await(expected?3:1,TimeUnit.SECONDS)!=expected)
            throw new IOException("Unexpected Reload gate, expected allowed="+expected);
    }
    // Separate instrumentation launches exercise persistence in the same
    // offline tablet home without sharing state with a PC or a demo.
    private void painting(Activity activity,boolean reopen)throws Exception{
        js("window.byId=id=>document.getElementById(id);byId('later')?.click();"+
            "window.choose=(id,title)=>[...byId(id).querySelectorAll('button')].find(b=>b.textContent===title).click();"+
            "window.onWall=()=>{const b=byId('wall-widget-open'),r=b.getBoundingClientRect();"+
            "return r.height>0&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};true");
        if(!reopen){
            if(!"true".equals(js("!document.querySelector('#widgets article')")))throw new IOException("Use an empty tablet home");
            js("document.querySelector('#dock [data-open=today]').click();byId('open-widgets').click();"+
                "choose('widgets','New checklist');true");
            waitFor("!testDraft.hidden&&testDraft.querySelectorAll('[role=checkbox]').length===2");
            js("choose('widget-draft','Edit details');byId('widget-editor').querySelector('input').value='Beach bag';"+
                "byId('widget-editor').querySelector('textarea').value='Towel\\nSunscreen';true");
            reloadGate(activity,false);
            js("choose('widget-editor','Update preview');true");
            waitFor("testDraft.querySelector('h3').textContent==='Beach bag'&&!byId('widget-editor')");
            js("testDraft.querySelector('[role=checkbox]').click();true");
            waitFor("testDraft.querySelector('[aria-checked=true]')&&!document.querySelector('#widgets article')");
            js("choose('widget-draft','Install widget');true");
            waitFor("testDraft.hidden&&!byId('widgets').hidden&&document.querySelectorAll('#widgets [aria-checked=false]').length===2");
            js("choose('widgets','Pin on this screen');byId('dismiss').click();true");
            waitFor("onWall()&&byId('wall-progress').textContent==='0/2'");
            js("byId('wall-widget-open').click();true");
            waitFor("!byId('widgets').hidden&&document.activeElement.textContent==='Beach bag'");
            js("document.querySelector('#widgets [role=checkbox]').click();true");
            waitFor("document.querySelectorAll('#widgets [aria-checked=true]').length===1");
            js("byId('dismiss').click();true");
        }
        waitFor("onWall()&&byId('wall-title').textContent==='Beach bag'&&byId('wall-progress').textContent==='1/2'");
        if(!"true".equals(js("!(/Towel|Sunscreen/.test(byId('wall-widget').textContent))&&"+
            "!!JSON.parse(localStorage.getItem('hub.widgetDisplay.v1'))?.pin&&"+
            "!(/Beach bag|Towel|Sunscreen/.test(localStorage.getItem('hub.widgetDisplay.v1')))")))
            throw new IOException("Unexpected task data on the painting or in the pin");
        if(reopen){
            js("byId('wall-widget-hide').click();true");
            waitFor("byId('wall-widget').hidden");
            js("document.querySelector('#dock [data-open=today]').click();byId('open-widgets').click();true");
            waitFor("document.querySelectorAll('#widgets [aria-checked=true]').length===1&&"+
                "document.querySelector('#widgets article button[aria-pressed=false]')");
        }
        // finish() forcibly kills the host process. Simulate leaving the app
        // normally first, giving WebView time to flush its deferred storage.
        runOnMainSync(()->activity.moveTaskToBack(true));
        SystemClock.sleep(6000);
        report(reopen?"PASS tablet restart, exact progress and unpin without deleting":"PASS editor reload guard, preview-only tap, fresh install, pin, open and progress");
    }
    private void feedback(Activity activity)throws Exception{
        // No microphone permission. A command-shaped transcription must stay in the form.
        if(activity.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)==android.content.pm.PackageManager.PERMISSION_GRANTED)
            throw new IOException("Use the fresh emulator without microphone permission");
        js("window.byId=id=>document.getElementById(id);byId('later')?.click();"+
            "window.callHub=(action,params={})=>fetch('/api/hub',{method:'POST',body:JSON.stringify({action,params})});"+
            "window.dataHub=(...args)=>callHub(...args).then(r=>r.json());"+
            "dataHub('home').then(r=>window.initial=r);true");
        waitFor("window.initial?.feedback?.manage&&!initial.feedback.enabled&&!byId('feedback-open').hidden&&byId('report-bug').hidden");
        js("dataHub('feedbackSet',{enabled:true}).then(()=>window.dispatchEvent(new Event('online')));true");
        waitFor("!byId('report-bug').hidden");
        runOnMainSync(()->toolbarButton(activity.getWindow().getDecorView(),"More").performClick());
        waitFor("!byId('tools').hidden");
        js("byId('report-bug').click();true");
        waitFor("byId('hub-report').open&&!byId('report-dictate').disabled&&!byId('report-capture').hidden");
        tapReport("report-dictate");
        reportPrompt(activity,"Dictate",false);
        waitFor("byId('report-dictate').textContent==='Dictate'&&!byId('report-text').value");
        tapReport("report-dictate");
        reportPrompt(activity,"Dictate",true);
        waitFor("byId('report-text').value.length>0&&!byId('report-save').disabled");
        report("Offline dictation heard "+js("byId('report-text').value"));
        js("byId('report-text').value='Check the fictional sunscreen label';byId('report-text').dispatchEvent(new Event('input'));true");
        tapReport("report-capture");
        reportPrompt(activity,"Capture",false);
        waitFor("byId('report-preview').hidden&&!byId('report-capture').disabled&&!byId('report-save').disabled");
        tapReport("report-capture");
        reportPrompt(activity,"Capture",true);
        waitFor("!byId('report-preview').hidden&&byId('report-preview').width>0&&!byId('report-save').disabled");
        js("byId('report-actions').children[1].click();true");
        waitFor("!byId('hub-report').open&&byId('hub-report').hasAttribute('data-draft')");
        reloadGate(activity,false);
        // A report opens over the painting, so return to More to continue it.
        runOnMainSync(()->toolbarButton(activity.getWindow().getDecorView(),"More").performClick());
        waitFor("!byId('tools').hidden&&!byId('report-bug').hidden");
        tapReport("report-bug");
        waitFor("byId('hub-report').open&&!byId('report-preview').hidden&&byId('report-text').value==='Check the fictional sunscreen label'");
        js("dataHub('feedbackList').then(r=>window.unsaved=r.result.entries.length);true");
        waitFor("window.unsaved===0");
        js("byId('report-save').click();true");
        waitFor("!byId('hub-report').open");
        reloadGate(activity,true);
        report("PASS manual Reload protected a closed report with its image and was allowed after save");
        js("dataHub('feedbackList').then(r=>window.saved=r.result.entries);true");
        waitFor("window.saved?.length===1&&saved[0].hasImage&&!saved[0].image&&saved[0].text==='Check the fictional sunscreen label'");
        js("dataHub('feedbackImage',{id:saved[0].id}).then(r=>window.jpeg=r.result.image);true");
        waitFor("window.jpeg?.startsWith('data:image/jpeg;base64,/9j/')&&jpeg.length<328000");
        js("callHub('feedbackReport',{image:'A'.repeat(361000)}).then(async r=>{window.large=r.status;"+
            "window.afterLarge=await dataHub('home')});true");
        waitFor("window.large===413&&window.afterLarge?.ok&&JSON.stringify(afterLarge.result.timers)===JSON.stringify(initial.result.timers)"+
            "&&JSON.stringify(afterLarge.result.shopping)===JSON.stringify(initial.result.shopping)");
        js("dataHub('feedbackSet',{enabled:false}).then(()=>dataHub('feedbackList')).then(r=>window.remain=r.result.entries.length);true");
        waitFor("window.remain===0");
        report("PASS separate dictation, native consent, approved image, one save, 413 recovery and erase");
    }
    // Only the muted, offline emulator. Observe both Android and the
    // WebView. Never forward any unexpected audio to the home.
    private void quiet(Activity activity)throws Exception{
        SharedPreferences prefs=activity.getSharedPreferences("screen",0);
        String home=prefs.getString("tabletId","");
        if(home.isEmpty()||prefs.contains("handsFreeHome")||prefs.contains("handsFreeFollow")||prefs.contains("tabletVoice")||
            activity.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)!=android.content.pm.PackageManager.PERMISSION_GRANTED)
            throw new IOException("Use a fresh muted emulator with microphone permission");
        android.widget.TextView status=(android.widget.TextView)member(activity,"status");
        java.util.List<String> changes=new CopyOnWriteArrayList<>();
        android.text.TextWatcher watcher=new android.text.TextWatcher(){
            public void beforeTextChanged(CharSequence s,int start,int count,int after){}
            public void afterTextChanged(android.text.Editable s){}
            public void onTextChanged(CharSequence s,int start,int before,int count){changes.add(s.toString());}
        };
        js("window.quietTurns=0;window.alerts=[];window.unexpected=0;"+
           "const failed=hubVoice.fail,live=document.getElementById('voice-live');"+
           "hubVoice.fail=(id,text)=>{if(text==='No speech detected.')quietTurns++;return failed(id,text)};"+
           "hubVoice.audio=hubVoice.preview=()=>window.unexpected++;"+
           "new MutationObserver(()=>{if(!live.hidden)alerts.push(document.getElementById('voice-label').textContent)})"+
           ".observe(live,{childList:true,attributes:true,subtree:true});true");
        waitFor("window.hubKitchen&&hubVoice.local&&!document.hidden");
        try{
            prefs.edit().putString("handsFreeHome",home).putBoolean("handsFreeFollow",true).apply();
            runOnMainSync(()->{status.addTextChangedListener(watcher);callActivityOnPause(activity);callActivityOnResume(activity);});
            waitFor("window.quietTurns>=2");
            waitFor("document.body.dataset.voicePhase==='wake'");
            SystemClock.sleep(500);
            String banner="Listening for Hey Tugboat · Keep talking on · Tap Stop to end";
            int first=changes.indexOf(banner);
            if(first<0||!banner.equals(changes.get(changes.size()-1)))throw new IOException("Missing active indicator "+changes);
            boolean stable=changes.subList(first,changes.size()).stream().allMatch(banner::equals);
            boolean silent="true".equals(js("alerts.length===0&&!unexpected"));
            report("After initial ready: "+changes.subList(first,changes.size())+" Web alerts: "+js("alerts"));
            runOnMainSync(()->toolbarButton(activity.getWindow().getDecorView(),"Stop").performClick());
            waitFor("!hubVoice.busy()");
            if(prefs.contains("handsFreeHome"))throw new IOException("Stop did not clear listening");
            prefs.edit().putBoolean("tabletVoice",true).apply();
            js("alerts=[];true");
            runOnMainSync(()->toolbarButton(activity.getWindow().getDecorView(),"Speak").performClick());
            waitFor("alerts.includes('No speech detected.')&&!hubVoice.busy()&&!unexpected");
            if(!changes.contains("Listening… Pause when done, or tap Stop."))throw new IOException("Missing manual indicator");
            report("PASS manual Speak retained the microphone indicator and the silence alert");
            if(!stable||!silent)throw new IOException("Quiet hands-free flashed");
        }finally{
            runOnMainSync(()->status.removeTextChangedListener(watcher));
            prefs.edit().remove("handsFreeHome").remove("handsFreeFollow").remove("tabletVoice").commit();
        }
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
                if(step.equals("painting")||step.equals("painting-reopen")){
                    painting(activity,step.equals("painting-reopen"));
                    result.putString("stream","\nPASS offline "+step+"\n");finish(Activity.RESULT_OK,result);return;
                }
                if(step.equals("quiet")){
                    quiet(activity);
                    result.putString("stream","\nPASS offline quiet\n");finish(Activity.RESULT_OK,result);return;
                }
                if(step.equals("feedback")){
                    feedback(activity);
                    result.putString("stream","\nPASS offline feedback\n");finish(Activity.RESULT_OK,result);return;
                }
                if(step.equals("prepare")){
                    // Before consent, the model can load but capture must stay off.
                    String permission=android.Manifest.permission.RECORD_AUDIO;
                    if(app.checkSelfPermission(permission)==android.content.pm.PackageManager.PERMISSION_GRANTED||
                       app.getSharedPreferences("screen",0).getBoolean("tabletVoice",false))
                        throw new IOException("Use a fresh emulator without microphone permission or previous consent");
                    long start=SystemClock.elapsedRealtime();
                    runOnMainSync(()->toolbarButton(activity.getWindow().getDecorView(),"Speak").performClick());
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
                if(step.equals("back")){
                    menuBack(activity);
                    result.putString("stream","\nPASS offline back\n");finish(Activity.RESULT_OK,result);return;
                }
                if(step.equals("resume")){
                    wakeResume(activity);
                    result.putString("stream","\nPASS offline resume\n");finish(Activity.RESULT_OK,result);return;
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
