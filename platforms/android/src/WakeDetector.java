package org.tugboathub.preview;

import android.content.Context;
import java.io.*;
import java.util.Arrays;
import java.util.zip.*;
import org.json.*;
import org.vosk.*;

/** Runs on the capture thread. No match returns null. A name alone returns
 * an empty array to arm exactly one short follow-up recording. */
final class WakeDetector {
    private static volatile Model model;
    private static final java.util.concurrent.atomic.AtomicBoolean warming=new java.util.concurrent.atomic.AtomicBoolean();
    static boolean ready(){return model!=null;}
    // A voice tap or an opted-in foreground resume can start this work. Loading the
    // bundled model does not ask for permission or open an audio device.
    static void warm(Context owner){
        if(ready()||!warming.compareAndSet(false,true))return;
        Context app=owner.getApplicationContext();
        new Thread(()->{
            try{prepare(app);}
            catch(Exception|LinkageError ignored){/* The next request retries and reports the error. */}
            finally{warming.set(false);}
        },"hub-voice-prepare").start();
    }
    private static final String NAME="vosk-model-small-en-us-0.15";
    private static final String WORDS="[\"hey tugboat\",\"hey google\",\"hey tucker\",\"hey tom\",\"[unk]\"]";
    static synchronized void prepare(Context context)throws Exception{
        if(model!=null)return;
        File dir=new File(context.getNoBackupFilesDir(),NAME);
        File ready=new File(dir,"complete");
        if(!ready.isFile()){
            try(ZipInputStream zip=new ZipInputStream(context.getAssets().open("wake.zip"))){
                ZipEntry entry;byte[] buf=new byte[32768];
                while((entry=zip.getNextEntry())!=null){
                    if(entry.isDirectory())continue;
                    File dest=new File(context.getNoBackupFilesDir(),entry.getName());
                    if(!dest.getCanonicalPath().startsWith(dir.getCanonicalPath()+"/"))throw new IOException();
                    dest.getParentFile().mkdirs();
                    try(OutputStream out=new FileOutputStream(dest)){
                        int n;while((n=zip.read(buf))!=-1)out.write(buf,0,n);
                    }
                }
            }
            ready.createNewFile();
        }
        model=new Model(dir.getAbsolutePath());
    }
    // Decode a complete utterance with the unrestricted offline vocabulary.
    // The wake detector's tiny grammar is never used to interpret a command.
    static String transcribe(Context context,byte[] pcm)throws Exception{
        prepare(context);
        try(Recognizer recognizer=new Recognizer(model,16000)){
            StringBuilder words=new StringBuilder();
            for(int i=0;i<pcm.length;i+=8000){
                byte[] part=Arrays.copyOfRange(pcm,i,Math.min(i+8000,pcm.length));
                if(recognizer.acceptWaveForm(part,part.length))
                    words.append(new JSONObject(recognizer.getResult()).optString("text")).append(' ');
            }
            return words.append(new JSONObject(recognizer.getFinalResult()).optString("text")).toString().trim();
        }
    }
    static byte[] command(byte[] pcm)throws Exception{
        // Limit decoding to the beginning even when the request is long.
        try(Recognizer recognizer=new Recognizer(model,16000,WORDS)){
            recognizer.setWords(true);
            recognizer.acceptWaveForm(pcm,Math.min(pcm.length,32000*4));
            JSONArray words=new JSONObject(recognizer.getFinalResult()).optJSONArray("result");
            if(words==null||words.length()<2)return null;
            JSONObject first=words.getJSONObject(0),second=words.getJSONObject(1);
            if(!"hey".equals(first.getString("word"))||!"tugboat".equals(second.getString("word"))
                ||first.getDouble("conf")<0.8||second.getDouble("conf")<0.8||first.getDouble("start")>1.1
                ||second.getDouble("start")-first.getDouble("end")>0.45)return null;
            int start=(int)(second.getDouble("end")*16000);
            if(start<1||start>pcm.length/2)return null;
            if(words.length()==2||pcm.length/2-start<18000)return new byte[0];
            return Arrays.copyOfRange(pcm,start*2,pcm.length);
        }
    }
}
