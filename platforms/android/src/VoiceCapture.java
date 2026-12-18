package org.tugboathub.preview;

import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;

// Started only by native controls or an explicitly armed short trial. A page cannot request microphone access.
final class VoiceCapture {
    interface Listener { void result(String pcm,String error); }
    interface Level { void update(int peak); }
    private final android.content.Context context;
    private final boolean wake;
    private final Level level;
    VoiceCapture(android.content.Context owner,boolean gate,Level meter){
        context=owner.getApplicationContext();wake=gate;level=meter;
    }
    interface Preview { void send(String pcm,long elapsed); }
    private Preview preview;
    private boolean renew;
    private volatile boolean checking;
    void onPreview(boolean allowRenewal,Preview callback){renew=allowRenewal;preview=callback;}
    long endOfSpeech;
    private volatile boolean canceled, finished;
    void cancel(){ canceled=true; }
    void start(Listener listener){start(null,listener);}
    void start(Runnable ready,Listener listener){
        new Thread(()->{
            AudioRecord input=null;
            String audio=null, error=null;
            try{
                if(wake)WakeDetector.prepare(context);
                final int mono=AudioFormat.CHANNEL_IN_MONO,format=AudioFormat.ENCODING_PCM_16BIT;
                int min=AudioRecord.getMinBufferSize(16000,mono,format);
                if(min<=0)throw new IllegalStateException();
                if(canceled)return;
                input=new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION,16000,mono,format,Math.max(8192,min*2));
                if(input.getState()!=AudioRecord.STATE_INITIALIZED)throw new IllegalStateException();
                input.startRecording();
                if(input.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)throw new IllegalStateException();
                if(ready!=null)new Handler(Looper.getMainLooper()).post(()->{if(!canceled)ready.run();});
                short[] frame=new short[320];
                Utterance phrase=new Utterance(renew);
                while(!canceled){
                    int length=input.read(frame,0,frame.length,AudioRecord.READ_BLOCKING);
                    if(length<=0)throw new IllegalStateException();
                    if(level!=null){
                        int peak=0;
                        for(int i=0;i<length;i++)peak=Math.max(peak,Math.abs((int)frame[i]));
                        level.update(peak);
                    }
                    Utterance.Result state=phrase.accept(frame,length);
                    if(state==Utterance.Result.MORE){
                        if(preview!=null&&phrase.canPreview()){
                            Preview callback=preview;
                            byte[] partial=phrase.preview();
                            // Skip a renewal if the previous gate is still
                            // running. Never delay or overlap the next check.
                            if(checking)continue;
                            checking=true;
                            long end=android.os.SystemClock.elapsedRealtime()-480;
                            // Never block the microphone on a wake check. A wake
                            // candidate cannot leave the tablet without a match.
                            new Thread(()->{
                                try{
                                    byte[] data=wake?WakeDetector.command(partial):partial;
                                    if(data==null||data.length==0||canceled||finished)return;
                                    String encoded=Base64.encodeToString(data,Base64.NO_WRAP);
                                    new Handler(Looper.getMainLooper()).post(()->{
                                        if(!canceled&&!finished)callback.send(encoded,android.os.SystemClock.elapsedRealtime()-end);
                                    });
                                }catch(Exception|LinkageError ignored){/* Wait for the complete clip. */}
                                finally{checking=false;}
                            },"hub-early-recognition").start();
                        }
                        continue;
                    }
                    finished=true;
                    endOfSpeech=android.os.SystemClock.elapsedRealtime()-1400;
                    if(state==Utterance.Result.READY){
                        input.stop(); input.release(); input=null;
                        byte[] pcm=phrase.audio();
                        if(wake)pcm=WakeDetector.command(pcm);
                        if(pcm==null)error="No speech detected.";
                        else if(pcm.length==0)error="Wake";
                        else audio=Base64.encodeToString(pcm,Base64.NO_WRAP);
                    }
                    else error=state==Utterance.Result.LONG?"Please try a shorter request.":"No speech detected.";
                    break;
                }
            }catch(Exception|LinkageError e){error=wake?"Wake listening unavailable. Use Speak or Check voice.":"Microphone unavailable. Check permission or type.";}
            finally{
                finished=true;
                if(input!=null){
                    try{input.stop();}catch(RuntimeException ignored){}
                    input.release();
                }
            }
            final String clip=audio, failure=error;
            if(!canceled)new Handler(Looper.getMainLooper()).post(()->{if(!canceled)listener.result(clip,failure);});
        },"hub-utterance").start();
    }
}
