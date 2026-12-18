package org.tugboathub.preview;

import android.app.AlertDialog;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.net.Uri;
import android.util.Base64;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import org.json.JSONObject;

// The top-level Hub page can ask for a native prompt, never open a microphone
// or obtain pixels by itself. Nothing is written to storage by this channel.
final class ReportTools {
    private final HubActivity host;
    private final WebView view;
    private final HomeLink home;
    private final boolean tablet;
    private final WebMessagePort port;
    private AlertDialog prompt;
    private VoiceCapture mic;
    private int request;
    private boolean open,closed;

    ReportTools(HubActivity activity,WebView page,String origin,HomeLink transport,boolean local){
        host=activity;view=page;home=transport;tablet=local;
        WebMessagePort[] pair=page.createWebMessageChannel();
        port=pair[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
            @Override public void onMessage(WebMessagePort from,WebMessage message){
                String command=message.getData();
                if(closed||from!=port||command==null||command.length()>24)return;
                if(command.equals("close")){
                    cancel();
                    if(open){open=false;host.endReport();}
                }else if(command.equals("open")){
                    if(!open&&host.reportReady(ReportTools.this)){
                        open=true;
                        host.beginReport();
                    }
                }else if(command.matches("(capture|dictate|cancel):[1-9][0-9]{0,8}")){
                    int id=Integer.parseInt(command.substring(command.indexOf(':')+1));
                    if(command.startsWith("cancel:")){
                        if(request==id)cancel();
                    }else if(request==0){
                        request=id;
                        boolean image=command.startsWith("capture:");
                        check(id,image,()->confirm(id,image));
                    }
                }
            }
        });
        page.postWebMessage(new WebMessage("hub-report-tools",new WebMessagePort[]{pair[1]}),Uri.parse(origin));
    }

    boolean open(){return open;}
    boolean busy(){return request!=0;}
    void close(){
        cancel();open=false;closed=true;port.close();
    }
    void cancel(){
        if(request!=0)finish(request,"error","Stopped. Your report is unchanged.");
    }
    private void finish(int id,String key,String value){
        if(closed||request!=id)return;
        request=0;
        if(mic!=null){mic.cancel();mic=null;}
        if(prompt!=null){prompt.dismiss();prompt=null;}
        host.reportRecording(false);
        port.postMessage(new WebMessage("{\"id\":"+id+",\""+key+"\":"+JSONObject.quote(value)+"}"));
    }
    private boolean ready(int id){
        if(closed||id!=request)return false;
        if(!open||!host.reportReady(this)||!view.isShown()||!view.hasWindowFocus()){
            cancel();return false;
        }
        return true;
    }
    private void check(int id,boolean image,Runnable accept){
        if(!ready(id))return;
        String allowed=image?
            "document.querySelector('#hub-report.report-capturing[open]') && "+
            "(document.getElementById('surface')?.hidden || document.getElementById('today')?.hidden===false) && "+
            "!Array.from(document.querySelectorAll('input[type=password],input[autocomplete=one-time-code],.pinpad')).some(e=>e.getClientRects().length)":
            "window.HUB_LOCAL_SPEECH===true && !window.HUB_VOICE_LOCKED && "+
            "document.querySelector('#hub-report[open] #report-text:enabled:not([readonly])')";
        view.evaluateJavascript("!!(!document.hidden && !document.querySelector('dialog[open]:not(#hub-report)') && "+allowed+")",result->{
            if(!ready(id))return;
            if("true".equals(result))accept.run();
            else finish(id,"error","Report tools are unavailable on this screen.");
        });
    }
    private void confirm(int id,boolean image){
        String reason=image?"Only this Hub view will be captured. Review the image before saving.":
            (tablet?"Speech stays on this tablet.":"Audio goes to the paired home PC over encrypted Wi-Fi.")+
            " The words will go into your report for review.";
        prompt=new AlertDialog.Builder(host).setTitle(image?"Capture Hub for this report?":"Dictate this report?")
            .setMessage(reason)
            .setPositiveButton(image?"Capture":"Dictate",(dialog,which)->view.post(()->confirmed(id,image,20)))
            .setNegativeButton("Cancel",(dialog,which)->cancel())
            .setOnCancelListener(dialog->cancel()).show();
    }
    private void confirmed(int id,boolean image,int remaining){
        // Window focus returns asynchronously after a native prompt.
        if(closed||request!=id)return;
        if(!view.hasWindowFocus()&&remaining>0){
            view.postDelayed(()->confirmed(id,image,remaining-1),50);
            return;
        }
        check(id,image,()->{if(image)capture(id);else dictate(id);});
    }
    private void dictate(int id){
        if(host.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
            finish(id,"error","Allow microphone access, then tap Dictate again.");
            host.requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO},17);
            return;
        }
        host.reportRecording(true);
        mic=new VoiceCapture(host,false,null);
        mic.start(()->{
            if(ready(id))port.postMessage(new WebMessage("{\"id\":"+id+",\"listening\":true}"));
        },(audio,error)->{
            if(!ready(id))return;
            if(error!=null||audio==null){finish(id,"error","No clear speech. Try again or type.");return;}
            transcribe(id,audio);
        });
    }
    // Recheck before sending a recording, and once more before returning
    // words. A closed report can never redirect its result to another page.
    private void transcribe(int id,String audio){
        check(id,false,()->new Thread(()->{
            String words=null;
            try{
                HomeLink.Result r=home.request("/api/speech",Base64.decode(audio,Base64.NO_WRAP));
                if(r.code==200)words=r.json().getJSONObject("result").getString("text");
            }catch(Exception ignored){}
            final String text=words;
            view.post(()->check(id,false,()->{
                if(text==null||text.trim().isEmpty())finish(id,"error","Couldn’t transcribe. Try again or type.");
                else finish(id,"text",text);
            }));
        },"hub-report-dictation").start());
    }
    private void capture(int id){
        // Wait for the hidden report and backdrop to reach the renderer.
        view.postVisualStateCallback(id,new WebView.VisualStateCallback(){
            @Override public void onComplete(long ignored){
                check(id,true,()->draw(id));
            }
        });
        view.invalidate();
    }
    private void draw(int id){
        int width=view.getWidth(),height=view.getHeight();
        if(width<=0||height<=0){cancel();return;}
        float scale=Math.min(1f,1280f/Math.max(width,height));
        Bitmap screen=null;
        try{
            screen=Bitmap.createBitmap(Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale)),Bitmap.Config.ARGB_8888);
            Canvas canvas=new Canvas(screen);
            canvas.drawColor(Color.WHITE);
            canvas.scale(scale,scale);
            // Draw only this WebView. Never read the window, keyboard, other
            // apps, status bar, permission prompts or a display projection.
            view.draw(canvas);
            final Bitmap copy=screen;
            new Thread(()->{
                String data=null;
                try{
                    ByteArrayOutputStream bytes=new ByteArrayOutputStream();
                    for(int quality:new int[]{82,65,45,30}){
                        bytes.reset();
                        if(copy.compress(Bitmap.CompressFormat.JPEG,quality,bytes)&&bytes.size()<=240*1024){
                            data="data:image/jpeg;base64,"+Base64.encodeToString(bytes.toByteArray(),Base64.NO_WRAP);
                            break;
                        }
                    }
                }catch(RuntimeException ignored){}
                finally{copy.recycle();}
                final String image=data;
                view.post(()->check(id,true,()->{
                    if(image==null)finish(id,"error","Couldn’t capture this screen.");
                    else finish(id,"image",image);
                }));
            },"hub-report-image").start();
        }catch(RuntimeException error){
            if(screen!=null)screen.recycle();
            finish(id,"error","Couldn’t capture this screen.");
        }
    }
}
