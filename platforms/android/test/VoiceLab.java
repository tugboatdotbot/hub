package org.tugboathub.preview;

import android.app.Activity;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.TextView;
import java.io.*;
import java.util.Arrays;
import org.json.JSONObject;

/** Test APK only. No microphone, network, home credentials or command dispatcher. */
public final class VoiceLab extends Activity {
    private TextView status;
    private volatile boolean stopped;
    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        status=new TextView(this);
        status.setGravity(Gravity.CENTER);
        status.setTextSize(19);
        status.setText("Checking tablet speech…\nGenerated examples only. Microphone off.");
        setContentView(status);
        new Thread(this::run,"generated-clips").start();
    }
    @Override protected void onDestroy(){stopped=true;super.onDestroy();}
    private void run(){
        try(PrintWriter output=new PrintWriter(openFileOutput("results.jsonl",MODE_PRIVATE),true)){
            long start=SystemClock.elapsedRealtime();
            WakeDetector.prepare(this);
            output.println(new JSONObject().put("loadMs",SystemClock.elapsedRealtime()-start));
            String[] files=getAssets().list("clips");
            Arrays.sort(files);
            int i=0;
            for(String file:files){
                if(stopped)return;
                byte[] pcm;
                try(InputStream in=getAssets().open("clips/"+file); ByteArrayOutputStream bytes=new ByteArrayOutputStream()){
                    byte[] buf=new byte[8192];
                    for(int n;(n=in.read(buf))!=-1;)bytes.write(buf,0,n);
                    pcm=bytes.toByteArray();
                }
                start=SystemClock.elapsedRealtime();
                String text=WakeDetector.transcribe(this,pcm);
                long ms=SystemClock.elapsedRealtime()-start;
                boolean falseWake=WakeDetector.command(pcm)!=null;
                output.println(new JSONObject().put("id",file.replace(".pcm","")).put("text",text).put("ms",ms).put("wake",falseWake));
                int count=++i;
                runOnUiThread(()->status.setText("Checking tablet speech\n"+count+" of "+files.length+" examples\nMicrophone off"));
            }
            output.println(new JSONObject().put("complete",i));
            runOnUiThread(this::finish);
        }catch(Exception|LinkageError e){
            runOnUiThread(()->status.setText("Test stopped. "+e.getClass().getSimpleName()));
        }
    }
}
