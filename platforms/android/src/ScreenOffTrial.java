package org.tugboathub.preview;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.*;
import android.util.Base64;
import android.widget.Toast;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.json.JSONObject;

// One explicit session. No boot receiver, restart, auto-renewal or stored
// recordings. Arm from a visible activity. Listen only while the display is off.
public final class ScreenOffTrial extends Service {
    private static final String CHANNEL="hub-speech";
    private static final int NOTICE=51;
    private static final long LIMIT=15*60*1000;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private PowerManager power;
    private PowerManager.WakeLock lock;
    private VoiceCapture capture;
    private HomeLink home;
    private long deadline;
    private volatile boolean active;
    private boolean afterName;
    private boolean registered, listening;
    private LocalSpeaker speaker;
    private static ScreenOffTrial running;
    static boolean armed(){return running!=null&&running.active;}
    static void end(){if(running!=null)running.finish();}
    private boolean permission(String name){return checkSelfPermission(name)==PackageManager.PERMISSION_GRANTED;}
    private boolean allowed(){
        NotificationManager manager=getSystemService(NotificationManager.class);
        NotificationChannel channel=manager.getNotificationChannel(CHANNEL);
        return permission(Manifest.permission.RECORD_AUDIO)&&manager.areNotificationsEnabled()
            &&channel!=null&&channel.getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }
    @Override public IBinder onBind(Intent intent){return null;}
    private Notification notice(String line){
        PendingIntent stop=PendingIntent.getService(this,0,new Intent(this,ScreenOffTrial.class).setAction("stop"),
            PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(this,CHANNEL).setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Tugboat Hub · screen-off trial").setContentText(line)
            .setDeleteIntent(stop).setOnlyAlertOnce(true).setOngoing(true).setVisibility(Notification.VISIBILITY_PUBLIC)
            .addAction(new Notification.Action.Builder((android.graphics.drawable.Icon)null,"Stop",stop).build()).build();
    }
    private final BroadcastReceiver monitor=new BroadcastReceiver(){
        @Override public void onReceive(Context context,Intent intent){
            if(Intent.ACTION_SCREEN_OFF.equals(intent.getAction())&&!power.isInteractive())listen();
            else if(Intent.ACTION_SCREEN_ON.equals(intent.getAction()))finish();
        }
    };
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent==null||!"arm".equals(intent.getAction())||active){finish();return START_NOT_STICKY;}
        try{
            power=getSystemService(PowerManager.class);
            if(!power.isInteractive())throw new IllegalStateException();
            SharedPreferences p=getSharedPreferences("screen",MODE_PRIVATE);
            home=new HomeLink(p,p.getString("address",""),p.getString("local",""),p.getString("pin",""),p.getString("credential",""),null);
            home.timers(this);
            if(!home.origin.equals(intent.getStringExtra("home")))throw new IllegalStateException();
            NotificationManager manager=getSystemService(NotificationManager.class);
            manager.createNotificationChannel(new NotificationChannel(CHANNEL,"Hands-free listening",NotificationManager.IMPORTANCE_LOW));
            if(!allowed())throw new IllegalStateException();
            startForeground(NOTICE,notice("Ready. Turn the screen off to listen for Hey Tugboat."));
            if(intent.getBooleanExtra("replies",false))speaker=new LocalSpeaker(this);
            active=true;running=this;
            deadline=SystemClock.elapsedRealtime()+LIMIT;
            handler.postDelayed(this::finish,LIMIT);
            IntentFilter filter=new IntentFilter(Intent.ACTION_SCREEN_OFF);filter.addAction(Intent.ACTION_SCREEN_ON);
            if(Build.VERSION.SDK_INT>=33)registerReceiver(monitor,filter,Context.RECEIVER_NOT_EXPORTED);
            else registerReceiver(monitor,filter);
            registered=true;
            Toast.makeText(this,"Ready for 15 minutes. Turn the screen off to start.",Toast.LENGTH_LONG).show();
        }catch(Exception e){
            Toast.makeText(this,"Check pairing and microphone and notification permissions.",Toast.LENGTH_LONG).show();
            finish();
        }
        return START_NOT_STICKY;
    }
    private void listen(){
        if(listening||!active)return;
        long left=deadline-SystemClock.elapsedRealtime();
        if(left<=0||!allowed()){finish();return;}
        listening=true;
        lock=power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"TugboatHub:VoiceTrial");
        lock.acquire(left);
        getSystemService(NotificationManager.class).notify(NOTICE,notice("Listening for Hey Tugboat. Wake the screen to stop."));
        handler.postDelayed(this::next,550);
    }
    private boolean stillOff(){return active&&!power.isInteractive()&&SystemClock.elapsedRealtime()<deadline;}
    private void next(){
        if(!stillOff()||!allowed()){finish();return;}
        if(speaker!=null&&speaker.busy()){handler.postDelayed(this::next,400);return;}
        capture=new VoiceCapture(this,!afterName,null);
        afterName=false;
        capture.start((audio,error)->{
            capture=null;
            if(!stillOff()){finish();return;}
            if("Wake".equals(error)){afterName=true;if(speaker!=null)speaker.read("Yes?");handler.postDelayed(this::next,300);return;}
            if("No speech detected.".equals(error)){next();return;}
            if(error!=null){finish();return;}
            new Thread(()->process(audio),"screen-off-speech").start();
        });
    }
    private void process(String audio){
        try{
            JSONObject transcript=post("/api/speech",Base64.decode(audio,Base64.NO_WRAP)).optJSONObject("result");
            if(transcript==null){handler.post(this::next);return;}
            String phrase=transcript.optString("text","").trim();
            String reply="";
            if(!phrase.isEmpty()&&stillOff()){
                JSONObject result=ask(phrase);
                String kind=result.optString("kind");
                reply=("timer".equals(kind)||"list".equals(kind))?result.optString("message"):"Please repeat that in Hub and confirm with Go.";
            }
            final String answer=reply;
            handler.post(()->{
                if(!stillOff()){finish();return;}
                if(speaker!=null&&!answer.isEmpty())speaker.read(answer);
                handler.postDelayed(this::next,answer.isEmpty()?100:900);
            });
        }catch(Exception e){handler.post(this::finish);}
    }
    // The trial has no WebView polling for grants. Read the current choice
    // for every wake. Never retry a failed AI turn against the local parser.
    private JSONObject ask(String phrase)throws Exception{
        JSONObject state=hub("home",new JSONObject()).optJSONObject("ask");
        String id=UUID.randomUUID().toString();
        JSONObject params=new JSONObject().put("text",phrase).put("requestId",id);
        if(state==null||!state.optBoolean("enabled"))
            return hub("voiceShortcut",params).getJSONObject("result");
        String key=state.getString("key");
        JSONObject plan=hub("interpretAsk",params.put("key",key).put("mode","speech")).getJSONObject("result");
        if(!plan.optBoolean("auto"))return plan;
        // Only an unambiguous timer or shopping addition can be automatic
        // in speech mode. Each post also checks that the trial is still active.
        JSONObject receipt=new JSONObject().put("key",key).put("requestId",id).put("ticket",plan.getString("ticket"));
        return hub("commitAsk",receipt).getJSONObject("result");
    }
    private JSONObject hub(String action,JSONObject params)throws Exception{
        JSONObject msg=new JSONObject().put("action",action).put("params",params);
        return post("/api/hub",msg.toString().getBytes(StandardCharsets.UTF_8));
    }
    private JSONObject post(String path,byte[] body)throws Exception{
        if(!stillOff())throw new IOException();
        HomeLink.Result result=home.request(path,body);
        if(!stillOff())throw new IOException();
        if(result.code==422&&path.equals("/api/speech"))return new JSONObject();
        if(result.code!=200)throw new IOException();
        return result.json();
    }
    private void finish(){
        active=false;
        if(running==this)running=null;
        if(capture!=null){capture.cancel();capture=null;}
        handler.removeCallbacksAndMessages(null);
        if(home!=null){home.close();home=null;}
        if(speaker!=null){speaker.close();speaker=null;}
        if(lock!=null&&lock.isHeld())lock.release();
        if(registered){unregisterReceiver(monitor);registered=false;}
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }
    @Override public void onDestroy(){finish();super.onDestroy();}
}
