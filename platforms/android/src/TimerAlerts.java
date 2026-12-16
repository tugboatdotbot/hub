package org.tugboathub.preview;

import android.app.*;
import android.content.*;
import android.media.*;
import android.os.*;
import org.json.*;
import java.util.*;

/** Mirror only timers created by this screen. Keep no spoken words or
 * household data in Android notifications. Reconcile to each host snapshot. */
public final class TimerAlerts extends BroadcastReceiver {
    private static final String CHANNEL="kitchen-timers";
    private static SharedPreferences prefs(Context c){return c.getSharedPreferences("timers",Context.MODE_PRIVATE);}
    private static PendingIntent alarm(Context c,String id){
        Intent intent=new Intent(c,TimerAlerts.class).setAction(id);
        return PendingIntent.getBroadcast(c,0,intent,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    }
    static boolean exact(Context c){return Build.VERSION.SDK_INT<31||c.getSystemService(AlarmManager.class).canScheduleExactAlarms();}
    static boolean enabled(Context c){
        NotificationManager manager=c.getSystemService(NotificationManager.class);
        NotificationChannel channel=manager.getNotificationChannel(CHANNEL);
        return manager.areNotificationsEnabled()&&(channel==null||channel.getImportance()!=NotificationManager.IMPORTANCE_NONE);
    }
    private static void cancel(Context c,String id){
        c.getSystemService(AlarmManager.class).cancel(alarm(c,id));
        c.getSystemService(NotificationManager.class).cancel(id,1);
        prefs(c).edit().remove(id).apply();
    }
    static synchronized void clear(Context c){
        for(String id:prefs(c).getAll().keySet())cancel(c,id);
    }
    static synchronized void sync(Context c,JSONObject result)throws Exception{
        if(result==null||!result.has("t"))return;
        JSONArray timers=result.optJSONArray("timers");
        boolean snapshot=timers!=null;
        if(!snapshot){
            if(!result.has("timer"))return;
            timers=new JSONArray().put(result.getJSONObject("timer"));
        }
        if(!enabled(c))return;
        Set<String> missing=new HashSet<>(prefs(c).getAll().keySet());
        long now=result.getLong("t");
        for(int i=0;i<timers.length();i++){
            JSONObject timer=timers.getJSONObject(i);
            String id=timer.optString("id","");
            if(!id.matches("[0-9a-f-]{36}"))continue;
            missing.remove(id);
            long due=timer.getLong("dueAt");
            if(prefs(c).getLong(id,0)==-due)continue;
            if(due<=now){notifyDue(c,id,due);continue;}
            if(prefs(c).getLong(id,0)==due && PendingIntent.getBroadcast(c,0,new Intent(c,TimerAlerts.class).setAction(id),
                PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_NO_CREATE)!=null)continue;
            AlarmManager manager=c.getSystemService(AlarmManager.class);
            long at=SystemClock.elapsedRealtime()+due-now;
            PendingIntent alarm=alarm(c,id);
            if(exact(c))manager.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP,at,alarm);
            else manager.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP,at,alarm);
            prefs(c).edit().putLong(id,due).apply();
        }
        if(snapshot)for(String id:missing)cancel(c,id);
    }
    private static void notifyDue(Context c,String id,long due){
        if(!enabled(c))return;
        NotificationManager manager=c.getSystemService(NotificationManager.class);
        NotificationChannel channel=new NotificationChannel(CHANNEL,"Kitchen timers",NotificationManager.IMPORTANCE_HIGH);
        channel.setSound(android.provider.Settings.System.DEFAULT_ALARM_ALERT_URI,
            new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
        manager.createNotificationChannel(channel);
        PendingIntent open=PendingIntent.getActivity(c,0,new Intent(c,HubActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        manager.notify(id,1,new Notification.Builder(c,CHANNEL).setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setCategory(Notification.CATEGORY_ALARM).setContentTitle("Kitchen timer").setContentText("Time’s up. Open Hub to check.")
            .setContentIntent(open).setAutoCancel(true).build());
        prefs(c).edit().putLong(id,-due).apply();
    }
    @Override public void onReceive(Context c,Intent intent){
        synchronized(TimerAlerts.class){
            String id=intent.getAction();
            long due=prefs(c).getLong(id,0);
            if(due>0)notifyDue(c,id,due);
        }
    }
}
