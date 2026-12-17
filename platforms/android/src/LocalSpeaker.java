package org.tugboathub.preview;

import android.content.Context;
import android.os.*;
import android.speech.tts.TextToSpeech;
import android.widget.Toast;

// Select only a locally installed English voice. Never switch to a network voice.
final class LocalSpeaker {
    private final Context context;
    private TextToSpeech tts;
    private String pending;
    private boolean ready;
    private final Handler main=new Handler(Looper.getMainLooper());
    private String utterance;
    Runnable onPlayback;
    private void done(String id,boolean failed){
        main.post(()->{
            if(id==null||!id.equals(utterance))return;
            utterance=null;
            if(failed)Toast.makeText(context,"Couldn’t play the tablet voice. Check media output.",Toast.LENGTH_SHORT).show();
        });
    }
    LocalSpeaker(Context context){this.context=context.getApplicationContext();}
    boolean busy(){return pending!=null||utterance!=null||(tts!=null&&tts.isSpeaking());}
    void read(String line){
        if(line.isEmpty()){stop();return;}
        if(tts!=null){
            if(ready){
                String id=utterance=java.util.UUID.randomUUID().toString();
                if(tts.speak(line,TextToSpeech.QUEUE_FLUSH,null,id)==TextToSpeech.ERROR)done(id,true);
                main.postDelayed(()->{if(id.equals(utterance)){tts.stop();done(id,true);}},45000);
            }else pending=line;
            return;
        }
        pending=line;
        tts=new TextToSpeech(context,result->new Handler(Looper.getMainLooper()).post(()->{
            if(tts==null)return;
            tts.setOnUtteranceProgressListener(new android.speech.tts.UtteranceProgressListener(){
                public void onStart(String id){
                    main.post(()->{if(id!=null&&id.equals(utterance)&&onPlayback!=null)onPlayback.run();});
                }
                public void onDone(String id){done(id,false);}
                public void onError(String id){done(id,true);}
                public void onStop(String id,boolean interrupted){done(id,false);}
            });
            if(result==TextToSpeech.SUCCESS&&tts.getVoices()!=null){
                for(android.speech.tts.Voice voice:tts.getVoices()){
                    if(!voice.isNetworkConnectionRequired()&&"en".equals(voice.getLocale().getLanguage())
                        &&tts.setVoice(voice)==TextToSpeech.SUCCESS){ready=true;break;}
                }
            }
            String words=pending;pending=null;
            if(words==null)return;
            if(ready)read(words);
            else {close();Toast.makeText(context,"No offline English voice available.",Toast.LENGTH_SHORT).show();}
        }));
    }
    void stop(){pending=null;utterance=null;if(tts!=null)tts.stop();}
    void close(){stop();if(tts!=null){tts.shutdown();tts=null;}}
}
