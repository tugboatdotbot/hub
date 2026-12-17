import org.tugboathub.preview.Utterance;
import java.util.Arrays;

public class UtteranceCheck {
    public static void main(String[] args){
        for(String line:new String[]{"timer for 2 minutes","Hey Tugboat","Hey Tugboats add milk","He said Hey Tugboat, add milk"})
            if(!Utterance.afterWake(line).isEmpty())throw new AssertionError(line);
        for(String prefix:new String[]{"Hey Tugboat, ","Hey, Tug Boat! ","hey tug-boat "})
            if(!Utterance.afterWake(prefix+"add milk").equals("add milk"))throw new AssertionError(prefix);
        short[] blank=new short[320],word=new short[320];
        Arrays.fill(word,(short)0x1234);
        Utterance u=new Utterance();
        for(int i=0;i<299;i++)expect(u,blank,Utterance.Result.MORE);
        expect(u,blank,Utterance.Result.QUIET);
        u=new Utterance();
        for(int i=0;i<299;i++)expect(u,blank,Utterance.Result.MORE);
        for(int i=0;i<100;i++)expect(u,word,Utterance.Result.MORE);
        for(int i=0;i<69;i++)expect(u,blank,Utterance.Result.MORE);
        expect(u,blank,Utterance.Result.READY);
        u=new Utterance();
        for(int i=0;i<299;i++)expect(u,blank,Utterance.Result.MORE);
        expect(u,word,Utterance.Result.MORE);
        expect(u,blank,Utterance.Result.QUIET);
        u=new Utterance();
        for(int i=0;i<220;i++)expect(u,blank,Utterance.Result.MORE);
        for(int i=0;i<25;i++)expect(u,word,Utterance.Result.MORE);
        for(int i=0;i<69;i++)expect(u,blank,Utterance.Result.MORE);
        expect(u,blank,Utterance.Result.READY);
        byte[] pcm=u.audio();
        if(pcm.length>80000||pcm[pcm.length-32002]!=0x34||pcm[pcm.length-32001]!=0x12)throw new AssertionError();
        u=new Utterance();
        for(int i=0;i<750;i++)expect(u,word,Utterance.Result.MORE);
        expect(u,word,Utterance.Result.LONG);
        // A 1.2 s hesitation is still the same sentence. A preview is
        // not a completed turn, even when the first part was actionable.
        u=new Utterance();
        for(int i=0;i<20;i++)expect(u,word,Utterance.Result.MORE);
        for(int i=0;i<60;i++)expect(u,blank,Utterance.Result.MORE);
        try{u.audio();throw new AssertionError("premature command");}catch(IllegalStateException expected){}
        for(int i=0;i<20;i++)expect(u,word,Utterance.Result.MORE);
        for(int i=0;i<69;i++)expect(u,blank,Utterance.Result.MORE);
        expect(u,blank,Utterance.Result.READY);
        if(u.audio().length!=150*640)throw new AssertionError("lost continuation");
        short[] fan=new short[320];
        for(int i=0;i<fan.length;i++)fan[i]=(short)(i%2==0?450:-450);
        u=new Utterance();
        for(int i=0;i<299;i++)expect(u,fan,Utterance.Result.MORE);
        expect(u,fan,Utterance.Result.QUIET);
        u=new Utterance();
        for(int i=0;i<16;i++)expect(u,fan,Utterance.Result.MORE);
        for(int i=0;i<16;i++)expect(u,word,Utterance.Result.MORE);
        for(int i=0;i<69;i++)expect(u,fan,Utterance.Result.MORE);
        expect(u,fan,Utterance.Result.READY);
        System.out.println("Android audio checks passed");
    }
    static void expect(Utterance u,short[] frame,Utterance.Result expected){
        if(u.accept(frame,frame.length)!=expected)throw new AssertionError(expected);
    }
}
