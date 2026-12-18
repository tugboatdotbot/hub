package org.tugboathub.preview;

import java.util.Arrays;
import java.util.regex.*;

// Use short frames and a rolling lead-in. Avoid uploading a long quiet room
// while waiting for a request. Never submit a truncated instruction.
public final class Utterance {
    private static final Pattern WAKE=Pattern.compile("^hey[, ]+tug[ -]?boat\\b[,.!?:\\s-]+(.+)$",Pattern.CASE_INSENSITIVE);
    public static String afterWake(String transcript){
        Matcher phrase=WAKE.matcher(transcript.trim());
        return phrase.matches()?phrase.group(1).trim():"";
    }
    private static final int RATE=16000, LEAD=RATE/2;
    private final short[] samples=new short[15*RATE];
    private int used, loud, quiet, waited;
    private static final int EARLY=RATE*48/100, END=RATE*14/10;
    private boolean started;
    private int previews,previewLoud;
    public Utterance(){this(false);}
    Utterance(boolean renew){previews=renew?2:1;}
    private long threshold=330L*330, room, low=Long.MAX_VALUE, high;

    public enum Result { MORE, READY, QUIET, LONG }
    public Result accept(short[] frame,int count) {
        if(count<=0||count>frame.length||count>LEAD)throw new IllegalArgumentException();
        if(used+count>samples.length)return Result.LONG;
        System.arraycopy(frame,0,samples,used,count);
        used+=count;
        waited+=count;
        long power=0;
        for(int i=0;i<count;i++)power+=(long)frame[i]*frame[i];
        // Only raise the threshold for a steady, moderate sound present
        // before the request. Keep the lead-in and freeze it during speech.
        if(waited-count<RATE*24/100){
            room+=power;
            low=Math.min(low,power/count);
            high=Math.max(high,power/count);
            if(waited>=RATE*24/100 && high<=low*8 && room/waited<=1000L*1000){
                threshold=Math.max(threshold,4*room/waited);
                if(threshold>330L*330){
                    started=false;
                    loud=quiet=0;
                }
            }
        }
        if(power>count*threshold){
            loud+=count;
            quiet=0;
            if(loud>=RATE*12/100)started=true;
        } else {
            quiet+=count;
            if(quiet>RATE/5&&!started)loud=0;
        }
        if(started)return quiet>=END?Result.READY:Result.MORE;
        if(used>=2*LEAD){
            System.arraycopy(samples,used-LEAD,samples,0,LEAD);
            Arrays.fill(samples,LEAD,used,(short)0);
            used=LEAD;
        }
        // An onset just inside six seconds still gets its 120 ms to
        // qualify. A quiet frame after the deadline closes the window.
        return waited>=6*RATE&&quiet>0?Result.QUIET:Result.MORE;
    }
    // Only a linked screen can renew after a mid-sentence pause. A short
    // noise or more silence cannot spend the second preview.
    boolean canPreview(){return previews>0&&started&&quiet>=EARLY&&loud-previewLoud>=RATE*12/100;}
    byte[] preview(){
        if(!canPreview())throw new IllegalStateException();
        previews--;
        previewLoud=loud;
        return clip();
    }
    public byte[] audio(){
        if(!started||quiet<END)throw new IllegalStateException();
        return clip();
    }
    private byte[] clip(){
        // Retain the same amount of trailing audio as the browser. Zero pad
        // the rest of the second expected by the local wake detector.
        int end=used-quiet;
        byte[] pcm=new byte[(end+RATE)*2];
        for(int i=0;i<end+EARLY;i++){
            pcm[2*i]=(byte)samples[i];
            pcm[2*i+1]=(byte)(samples[i]>>8);
        }
        return pcm;
    }
}
