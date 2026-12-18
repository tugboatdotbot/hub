package org.tugboathub.preview;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.*;
import android.speech.RecognizerIntent;
import android.view.*;
import android.view.inputmethod.EditorInfo;
import android.webkit.*;
import android.widget.*;
import java.io.ByteArrayInputStream;
import java.util.*;
import org.json.JSONObject;

/** A tablet home or a linked screen. Private TLS credentials never enter WebView. */
public final class HubActivity extends Activity {
    private static final int INK=0xff203f3e, PAPER=0xfff7f6ef, LIGHT=0xffe7eade, WARM=0xfff7d695;
    private static final int DICTATE=6;
    private final Handler main=new Handler(Looper.getMainLooper());
    private SharedPreferences prefs;
    private String base, route, speechPage;
    private int document, speechDocument;
    private LinearLayout root, toolbar;
    private WebView browser;
    private TextView status;
    private Button speak, menuButton;
    private DirectUpdates direct;
    private void updateBadge(){
        if(menuButton!=null)menuButton.setText(!demoMode()&&direct!=null&&direct.ready()?"Tablet Menu •":"Tablet Menu");
    }
    private boolean foreground, disconnected;
    private final Runnable retry=()->{if(foreground&&disconnected&&browser!=null)browser.reload();};

    @Override public void onCreate(Bundle saved){
        super.onCreate(saved);
        prefs=getSharedPreferences("screen",MODE_PRIVATE);
        root=new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(INK);
        root.setOnApplyWindowInsetsListener((v,i)->{
            if(Build.VERSION.SDK_INT>=30){
                Insets edges=i.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(edges.left,edges.top,edges.right,edges.bottom);
            }
            return i;
        });
        if(Build.VERSION.SDK_INT>=30)getWindow().setDecorFitsSystemWindows(false);
        setContentView(root);
        if(Build.VERSION.SDK_INT>=33)SystemBack.register(this);
        direct=DirectUpdates.create(this,this::updateBadge);
        reconnect();
    }
    private HomeLink link;
    private final TabletBackup backup=new TabletBackup(this,this::openTablet);
    private void openTablet(){
        joining++;
        String id=prefs.getString("tabletId",UUID.randomUUID().toString().replace("-",""));
        prefs.edit().putString("tabletId",id).putBoolean("tabletHome",true).apply();
        reconnect();
    }
    private boolean hasTablet(){return prefs.contains("tabletId")||TabletHome.saved(this);}
    private boolean demoMode(){return prefs.getBoolean("offlineDemo",false);}
    private boolean tabletHome(){return demoMode()||prefs.getBoolean("tabletHome",false);}
    private void offerDemo(boolean enter){
        boolean demo=demoMode();
        String action=demo?(enter?"Reset demo":"Exit demo"):"Start demo";
        String detail=demo?(enter?"Discard demo changes and start again with fresh examples?":
            "Discard demo changes and return to setup or your own home? Your saved listening settings will apply again."):
            "Try a fictional household without a connection. The lights are simulated. Changes disappear when you reset, exit or restart Hub. Your own home stays saved.";
        new AlertDialog.Builder(this).setTitle(demo?action+"?":"Try the offline demo?")
            .setMessage(detail).setNegativeButton("Cancel",null)
            .setPositiveButton(action,(d,w)->{
                if(demo||browser==null||disconnected){switchDemo(enter);return;}
                whenClear(()->switchDemo(true));
            }).show();
    }
    private void switchDemo(boolean enter){
        joining++;
        discardBrowser();
        if(link!=null){link.close();link=null;}
        if(speaker!=null)speaker.stop();
        // Remember the mode across restarts. Never show the real home on a
        // demo restart, or share its database, credentials or alarm schedule.
        prefs.edit().putBoolean("offlineDemo",enter).apply();
        if(direct!=null){if(enter)direct.pause();else if(foreground)direct.resume();}
        reconnect();
    }
    private void chooseTablet(){
        boolean resume=hasTablet();
        new AlertDialog.Builder(this).setTitle(resume?"Open your tablet home?":"Create a home on this tablet?")
            .setMessage("Widgets, shopping and calendar entries stay inside this app. No computer or account needed. Speech works offline in English. This home is separate from a linked PC. Use Menu → Back up tablet home before clearing storage or uninstalling. Both erase this home.")
            .setNegativeButton("Cancel",null).setPositiveButton(resume?"Open home":"Create home",(d,w)->openTablet()).show();
    }
    private int joining;
    private String saved(){return prefs.getString("address",prefs.getString("origin","").replace("http://",""));}
    private void reconnect(){
        if(demoMode()){
            link=new HomeLink(this,prefs,this::connection,true);
            open(link.origin,"/hub");
            return;
        }
        String pin=prefs.getString("pin",""),token=prefs.getString("credential","");
        if(tabletHome()&&token.isEmpty()){
            if(!TabletHome.supported(this)){
                connect(saved());notice("Tablet home unavailable on this device. Your data is still saved.");return;
            }
            link=new HomeLink(this,prefs,this::connection);
            open(link.origin,"/hub");
            return;
        }
        if(!pin.isEmpty()&&!token.isEmpty()){
            try{
                link=new HomeLink(prefs,saved(),prefs.getString("local",""),pin,token,this::connection);
                link.discover(this);
                open(link.origin,"/hub");
                return;
            }catch(Exception ignored){}
        }
        connect(saved());
    }
    private void connection(String state){
        if(browser==null)return;
        if(state.equals("Timer started")){
            if(!TimerAlerts.enabled(this))notice("Timer running. For alerts while asleep, use Menu → Timer alerts.");
            else if(!TimerAlerts.exact(this))notice("For on-time alerts, use Menu → Timer alerts.");
            return;
        }
        if(state.equals("Timer warning")){notice("Keep Hub visible and check Timer alerts in Menu.");return;}
        if(state.equals("Revoked")){
            forgetListening();
            prefs.edit().remove("credential").apply();
            connect(saved());
            notice("Access removed. Pair again in More → Access on the home computer.");
        }else if(state.equals("Changed")){
            homeReady=false;forgetListening();cancelMic();
            status.setText("Home ID changed. No request sent. Check More → Access on the PC or use Menu to change address.");
            status.setVisibility(View.VISIBLE);
        }else if(state.equals("Reconnecting")){
            homeReady=false;resumeListening=remembered();cancelMic();
            status.setText(tabletHome()?"Reopening your tablet home…":"Reconnecting… Check Wi-Fi and that your home computer is awake.");
            status.setVisibility(View.VISIBLE);
        }else if(state.equals("Found")&&disconnected)main.post(retry);
        else if(state.equals("Connected")&&!disconnected){
            homeReady=true;
            if(!usingMic&&!waitingForScreen)status.setVisibility(View.GONE);
            restoreListening();
        }
    }
    private TextView instructions;
    private void identify(String address){
        final int ticket=++joining;
        instructions.setText("Checking for a protected Hub…");
        new Thread(()->{
            try{
                HomeLink.Trust candidate=HomeLink.probe(address);
                main.post(()->{
                    if(ticket!=joining||!foreground)return;
                    String known=prefs.getString("pin","");
                    if(!known.isEmpty()&&!candidate.seen.equals(known)){
                        instructions.setText("Different home ID. Check the PC. To change homes, forget the old one first.");
                        return;
                    }
                    if(!known.isEmpty()&&prefs.contains("credential")){
                        prefs.edit().putString("address",address).apply();
                        reconnect();return;
                    }
                    EditText digits=new EditText(this);
                    digits.setInputType(android.text.InputType.TYPE_CLASS_NUMBER);
                    digits.setHint("Six-digit code");digits.setContentDescription("Six-digit code");
                    digits.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
                    digits.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(6)});
                    instructions.setText("Use More → Access → Link a screen on the PC.");
                    new AlertDialog.Builder(this).setTitle("Check the home ID")
                      .setMessage(HomeLink.shortId(candidate.seen)+"\n\nOnly enter the six digits if this ID matches the one on your computer.")
                      .setView(digits).setNegativeButton("Cancel",null)
                      .setPositiveButton("Pair",(d,w)->join(address,candidate.local,candidate.seen,digits.getText().toString())).show();
                });
            }catch(Exception e){main.post(()->{if(ticket==joining)instructions.setText("No encrypted Hub here. Check the PC address, Wi-Fi and firewall, then try again.");});}
        },"hub-check").start();
    }
    private void join(String address,String local,String pin,String code){
        if(!code.matches("[0-9]{6}")||HomeLink.address(address)==null||!pin.matches("[a-f0-9]{64}")||
           !pin.equals(prefs.getString("pin",pin))){
            instructions.setText("Check the invitation. To change homes, forget the old one first.");return;
        }
        final int ticket=++joining;
        instructions.setText("Verifying home and connecting…");
        new Thread(()->{
            try{
                HomeLink home=new HomeLink(prefs,address,local,pin,"",null);
                HomeLink.Result response;
                try{response=home.request("/pair",new JSONObject().put("code",code).toString().getBytes("UTF-8"));}
                finally{home.close();}
                JSONObject data=response.json();
                String key=data.optString("token","");
                main.post(()->{
                    if(ticket!=joining)return;
                    if(!key.matches("[a-zA-Z0-9_-]{32}")){
                        instructions.setText(data.optString("error","Open a new invitation on the PC."));return;
                    }
                    forgetListening();
                    prefs.edit().remove("awayHome").remove("awayIp").remove("origin").remove("tabletHome").putString("pin",pin).putString("address",address)
                        .putString("local",local).putString("credential",key).apply();
                    reconnect();
                });
            }catch(Exception e){main.post(()->{if(ticket==joining)instructions.setText("Couldn’t verify the home. Check Wi-Fi and scan a fresh code.");});}
        },"hub-pair").start();
    }
    private void scan(){
        if(checkSelfPermission(android.Manifest.permission.CAMERA)!=android.content.pm.PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{android.Manifest.permission.CAMERA},11);return;
        }
        new InvitationScanner(this,code->{
            String[] fields=code.split("[|]",-1);
            if(fields.length!=5||!fields[0].equals("hub1")){instructions.setText("Scan the current code on the PC or enter the address.");return;}
            join(fields[1],fields[2],fields[3],fields[4]);
        }).show();
    }
    private int dp(float n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private TextView label(String s,int size,int color){
        TextView v=new TextView(this);
        v.setText(s); v.setTextSize(size); v.setTextColor(color);
        v.setPadding(0,dp(5),0,dp(6));
        return v;
    }
    private GradientDrawable shape(int color,int border){
        GradientDrawable g=new GradientDrawable();
        g.setColor(color);g.setCornerRadius(dp(14));g.setStroke(dp(1),border);
        return g;
    }
    private Button button(String text,int bg,int ink,View.OnClickListener click){
        Button b=new Button(this);
        b.setAllCaps(false);b.setText(text);b.setTextColor(ink);b.setTextSize(16);
        b.setPadding(dp(5),0,dp(5),0);b.setMinWidth(0);b.setMinimumWidth(0);
        b.setMinHeight(dp(48));b.setBackground(shape(bg,bg));
        b.setOnClickListener(click);return b;
    }
    private void lightBars(boolean on){
        if(Build.VERSION.SDK_INT>=30){
            WindowInsetsController controller=getWindow().getInsetsController();
            if(controller!=null){
                int mask=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(on?mask:0,mask);
            }
        }
    }
    private void connect(String previous){
        joining++;
        discardBrowser();
        if(link!=null){link.close();link=null;}
        root.removeAllViews();
        root.setBackgroundColor(PAPER);
        lightBars(true);
        getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        ScrollView scroll=new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout center=new LinearLayout(this);
        center.setOrientation(LinearLayout.VERTICAL);center.setGravity(Gravity.CENTER);
        // Measure before positioning. Changing padding in onLayout clipped
        // the first frame on a wide tablet until the keyboard appeared.
        LinearLayout box=new LinearLayout(this){
            @Override protected void onMeasure(int width,int height){
                int available=MeasureSpec.getSize(width);
                super.onMeasure(MeasureSpec.makeMeasureSpec(Math.min(available,dp(510)),MeasureSpec.EXACTLY),height);
            }
        };
        box.setOrientation(LinearLayout.VERTICAL);box.setPadding(dp(24),dp(22),dp(24),dp(22));
        center.addView(box,new LinearLayout.LayoutParams(-1,-2));
        scroll.addView(center);
        root.addView(scroll,new LinearLayout.LayoutParams(-1,-1));
        TextView title=label("Tugboat Hub",34,INK);
        title.setTypeface(Typeface.SERIF);box.addView(title);
        if(TabletHome.supported(this)&&prefs.getString("credential","").isEmpty()){
            box.addView(label("Use this tablet on its own",22,INK));
            box.addView(label("Keep your home and voice requests on this tablet. No PC needed.",17,INK));
            box.addView(button(hasTablet()?"Open tablet home":"Create a home on this tablet",INK,PAPER,v->chooseTablet()),new LinearLayout.LayoutParams(-1,dp(54)));
            if(!hasTablet())box.addView(button("Restore a tablet backup",LIGHT,INK,v->backup.pick(false)),new LinearLayout.LayoutParams(-1,dp(50)));
        }
        if(TabletHome.supported(this))box.addView(button("Try offline demo",LIGHT,INK,v->offerDemo(true)),new LinearLayout.LayoutParams(-1,dp(50)));
        box.addView(label("Link this screen",22,INK));
        box.addView(label("On your home computer, allow linked screens. Open the saved home and choose More → Access → Link a screen.",17,INK));
        box.addView(button("Scan QR code",INK,PAPER,v->scan()),new LinearLayout.LayoutParams(-1,dp(52)));
        box.addView(label("Or enter the home address",15,INK));
        EditText address=new EditText(this);
        address.setHint("192.168.1.12:8841");address.setText(previous);address.setTextColor(INK);
        address.setHintTextColor(0xff667871);address.setSingleLine(true);
        address.setInputType(android.text.InputType.TYPE_CLASS_TEXT|android.text.InputType.TYPE_TEXT_VARIATION_URI);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);address.setContentDescription("Home address");
        address.setBackground(shape(Color.WHITE,0xffb4c4be));
        address.setPadding(dp(14),dp(11),dp(14),dp(11));
        address.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        box.addView(address);
        TextView note=instructions=label("Encrypted Wi-Fi · Check the home ID on the next screen.",15,INK);
        box.addView(note);
        Button go=button("Connect to Hub",INK,PAPER,v->{
            String origin=HomeLink.address(address.getText().toString());
            if(origin==null){note.setText("Enter a local address and port, without a code. For example, 192.168.1.12:8841.");note.setTextColor(0xff983916);return;}
            identify(origin);
        });
        address.setOnEditorActionListener((v,id,e)->{if(id==EditorInfo.IME_ACTION_GO){go.performClick();return true;}return false;});
        box.addView(go,new LinearLayout.LayoutParams(-1,dp(52)));
        if(direct!=null)box.addView(button("About & updates",PAPER,INK,v->updates()));
        if(!previous.isEmpty())box.addView(button("Forget this home",PAPER,INK,v->forget()));
    }
    private AlertDialog diagnostics;
    private TextView checkResult;
    private ProgressBar meter;
    private volatile int practice;
    private String media(){
        android.media.AudioManager output=getSystemService(android.media.AudioManager.class);
        int stream=android.media.AudioManager.STREAM_MUSIC;
        int level=output.getStreamVolume(stream);
        String route=output.isBluetoothA2dpOn()?"Bluetooth":output.isWiredHeadsetOn()?"Headset":"Device";
        if(Build.VERSION.SDK_INT>=33)try{
            for(android.media.AudioDeviceInfo d:output.getAudioDevicesForAttributes(
                new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_MEDIA).build())){
                int type=d.getType();
                route=type==2?"Tablet speaker":type==8||type==26?"Bluetooth":d.getProductName().toString();
                break;
            }
        }catch(RuntimeException ignored){}
        return route+" · Media "+level+" / "+output.getStreamMaxVolume(stream)+(level==0||output.isStreamMute(stream)?" · Muted. Turn up media volume.":"");
    }
    private void stopCheck(){
        practice++;
        if(recorder!=null){recorder.cancel();recorder=null;}
        if(speaker!=null)speaker.stop();
        if(browser!=null)browser.evaluateJavascript("window.hubVoice?.cancel()",null);
        if(meter!=null)meter.setProgress(0);
    }
    private void checkVoice(){
        if(ScreenOffTrial.armed()){notice("Stop the screen-off trial first.");return;}
        cancelMic();
        LinearLayout controls=new LinearLayout(this);
        controls.setOrientation(LinearLayout.VERTICAL);
        controls.setPadding(dp(20),dp(8),dp(20),dp(10));
        TextView route=label(media(),16,INK);
        controls.addView(route);
        controls.addView(button("Hear voice",INK,PAPER,v->{
            stopCheck();route.setText(media());readUntil=SystemClock.elapsedRealtime()+60000;
            int id=practice;
            browser.evaluateJavascript("(()=>{let b=document.getElementById('hear-voice');if(!b||b.hidden)return false;b.click();return true})()",ok->{
                if(id!=practice)return;
                if("true".equals(ok)){checkResult.setText("Testing selected voice…");pollSpeaker(id);}
                else{read("Hello. Your kitchen speaker is ready.");checkResult.setText("Using the offline tablet voice.");}
            });
        }));
        controls.addView(label(tabletHome()?"Try “What time is it?” Practice stays on this tablet and never runs the request.":"Try “Add milk to the shopping list.” Practice sends one recording to the home PC. It never runs the request.",15,INK));
        meter=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
        controls.addView(meter);
        controls.addView(button("Practice with microphone",INK,PAPER,v->{
            stopCheck();
            if(checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)!=android.content.pm.PackageManager.PERMISSION_GRANTED){
                requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO},12);return;
            }
            practiceMic();
        }));
        if(!tabletHome())controls.addView(button("Test wake word without microphone",PAPER,INK,v->{stopCheck();testWake(++practice);}));
        controls.addView(button("Stop",LIGHT,INK,v->{stopCheck();checkResult.setText("Stopped.");}));
        checkResult=label("Choose a test. Choose a reply voice in More → Voice.",16,INK);
        controls.addView(checkResult);
        ScrollView scroll=new ScrollView(this);scroll.addView(controls);
        diagnostics=new AlertDialog.Builder(this).setTitle("Check voice").setView(scroll).setPositiveButton("Done",null).create();
        diagnostics.setOnDismissListener(d->{stopCheck();diagnostics=null;resumeListening=remembered();restoreListening();});
        diagnostics.show();
    }
    private void pollSpeaker(int id){
        if(id!=practice)return;
        browser.evaluateJavascript("document.getElementById('reply-state')?.textContent",result->{
            if(id!=practice)return;
            checkResult.setText(result.replace("\"",""));
            if(result.contains("…"))main.postDelayed(()->pollSpeaker(id),400);
        });
    }
    private void practiceMic(){
        if(diagnostics==null||!diagnostics.isShowing())return;
        int id=++practice;
        checkResult.setText("Listening… Pause to finish.");
        recorder=new VoiceCapture(this,false,peak->main.post(()->{if(id==practice)meter.setProgress(Math.min(100,peak/120));}));
        recorder.start((clip,error)->{
            if(id!=practice)return;
            recorder=null;meter.setProgress(0);
            if(error!=null){checkResult.setText(error);return;}
            checkResult.setText(tabletHome()?"Checking recognition on this tablet…":"Checking recognition on the PC…");
            new Thread(()->recognize(id,android.util.Base64.decode(clip,android.util.Base64.NO_WRAP),false),"hub-check").start();
        });
    }
    private void checkMessage(int id,String message){main.post(()->{if(id==practice)checkResult.setText(message);});}
    private void recognize(int id,byte[] pcm,boolean test){
        try{
            if(id!=practice)return;
            long start=SystemClock.elapsedRealtime();
            HomeLink.Result r=link.request("/api/speech",pcm);
            if(r.code!=200){checkMessage(id,r.json().optString("error","Check speech setup on the PC."));return;}
            String words=r.json().getJSONObject("result").getString("text");
            checkMessage(id,(test?"Wake detected. ":"")+"Heard “"+words+"” · "+(SystemClock.elapsedRealtime()-start)+" ms. Nothing saved.");
        }catch(Exception e){checkMessage(id,"Recognition unavailable. Check Wi-Fi and local voice setup.");}
    }
    private void testWake(int id){
        checkResult.setText("Testing with a generated request. Microphone off…");
        new Thread(()->{
            try{
                WakeDetector.prepare(this);
                for(boolean wake:new boolean[]{false,true}){
                    if(id!=practice)return;
                    String phrase=(wake?"Hey Tugboat, ":"")+"add milk to the shopping list.";
                    JSONObject data=new JSONObject().put("action","speakReply").put("params",new JSONObject().put("text",phrase).put("voice","heart"));
                    HomeLink.Result r=link.request("/api/hub",data.toString().getBytes("UTF-8"));
                    if(r.code!=200){checkMessage(id,"Enable kitchen controls and install the PC reply voices for this test.");return;}
                    // Hub returns mono, 24 kHz, signed 16-bit WAV. Feed the
                    // same 16 kHz detector used on the microphone path.
                    byte[] pcm=new byte[(r.data.length-44)/6*4+32000];
                    for(int i=0;i<pcm.length-32000;i+=2){
                        int n=44+i/4*6+i%4;pcm[i]=r.data[n];pcm[i+1]=r.data[n+1];
                    }
                    byte[] result=WakeDetector.command(pcm);
                    if(!wake&&result!=null){checkMessage(id,"Detected a false wake. Use Speak.");return;}
                    if(wake){
                        if(result==null||result.length==0){checkMessage(id,"Missed the test phrase. Use Speak.");return;}
                        recognize(id,result,true);
                    }
                }
            }catch(Exception|LinkageError e){checkMessage(id,"Check the local model and the PC connection.");}
        },"hub-wake-check").start();
    }
    // Real native controls stay above the painting. The page cannot turn on
    // the microphone or impersonate a tap by sending a message.
    private Button tool(String title,int width,View.OnClickListener action){
        Button b=button(title,INK,PAPER,action);
        b.setBackground(shape(0xe01b342b,0x70ffffff));
        b.setTypeface(Typeface.DEFAULT,Typeface.BOLD);
        b.setTextSize(15);
        if(Build.VERSION.SDK_INT>=26)b.setAutoSizeTextTypeUniformWithConfiguration(12,15,1,android.util.TypedValue.COMPLEX_UNIT_SP);
        LinearLayout.LayoutParams size=new LinearLayout.LayoutParams(dp(width),dp(48));
        size.setMarginStart(dp(6));
        toolbar.addView(b,size);
        return b;
    }
    private void open(String origin,String path){
        discardBrowser();
        root.removeAllViews();root.setBackgroundColor(INK);
        lightBars(false);
        base=origin;
        toolbar=new LinearLayout(this);
        toolbar.setOrientation(LinearLayout.HORIZONTAL);
        speak=tool("Speak",78,v->beginSpeech(false));
        menuButton=tool("Tablet Menu",direct==null?112:122,v->menu(v));
        tool("More",68,v->more(true)).setContentDescription("More & settings");
        updateBadge();
        status=label("Connecting…",15,WARM);
        status.setGravity(Gravity.CENTER);status.setOnClickListener(v->{if(disconnected&&browser!=null)browser.reload();});
        root.addView(status);
        final WebView screen=new WebView(this);
        browser=screen;
        FrameLayout layer=new FrameLayout(this);
        root.addView(layer,new LinearLayout.LayoutParams(-1,0,1));
        layer.addView(screen,new FrameLayout.LayoutParams(-1,-1));
        FrameLayout.LayoutParams position=new FrameLayout.LayoutParams(-2,-2,Gravity.END|Gravity.TOP);
        position.setMargins(0,dp(14),dp(14),0);
        layer.addView(toolbar,position);
        screen.setBackgroundColor(PAPER);
        WebSettings config=screen.getSettings();
        config.setUserAgentString(config.getUserAgentString()+" TugboatHubScreen/3 HubPainting/1 HubVoice/1 HubConversation/2 HubWidget/1 HubStop/1 HubReport/1");
        config.setMediaPlaybackRequiresUserGesture(false);
        final HomeLink transport=link;
        config.setJavaScriptEnabled(true);config.setDomStorageEnabled(true);
        config.setAllowFileAccess(false);config.setAllowContentAccess(false);
        config.setGeolocationEnabled(false);config.setSupportMultipleWindows(false);
        config.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptCookie(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(screen,false);
        screen.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){
                if(!transport.allows(r.getUrl().toString()))return true;
                return !r.getUrl().getPath().equals(r.isForMainFrame()?"/hub":"/shell/hub-art/meadow2.html");
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                String url=r.getUrl().toString();
                if(url.startsWith("data:")||url.startsWith("blob:"+origin+"/"))return null;
                return r.getMethod().equals("GET")?transport.resource(url):HomeLink.error(403);
            }
            @Override public void onReceivedHttpError(WebView v,WebResourceRequest r,WebResourceResponse response){
                if(r.isForMainFrame()&&response.getStatusCode()!=401)onReceivedError(v,r,null);
            }
            @Override public void onPageStarted(WebView v,String url,Bitmap icon){
                if(v!=browser)return;
                detachReport();
                pageReady=false;homeReady=false;resumeListening=false;
                stopMic();readUntil=0;startAfterPermission=false;resumeTrial=false;waitingPermission=false;ScreenOffTrial.end();
                if(speaker!=null)speaker.stop();
                document++;disconnected=false;main.removeCallbacks(retry);
                status.setVisibility(View.VISIBLE);
                status.setText("Connecting…");
            }
            @Override public void onPageFinished(WebView v,String url){
                if(v!=browser||disconnected||!transport.allows(url))return;
                transport.attach(v);
                v.setAlpha(1f);
                status.setVisibility(View.GONE);
                attachReplies(v);
                if(report==null&&(url.equals(base+"/hub")||url.equals(base+"/hub#jobs")))
                    report=new ReportTools(HubActivity.this,v,base,transport,tabletHome());
                CookieManager.getInstance().flush();
                status.setText(tabletHome()?"On this tablet":"Connected · Encrypted Wi-Fi");
                pageReady=true;resumeListening=remembered();restoreListening();
            }
            @Override public void onReceivedError(WebView v,WebResourceRequest r,WebResourceError e){
                if(v!=browser||!r.isForMainFrame())return;
                pageReady=false;homeReady=false;cancelMic();
                disconnected=true;
                v.setAlpha(0f);
                status.setText(tabletHome()?"Couldn’t open this home. Check free storage. Tap to retry.":"Home unavailable. Check Wi-Fi and the home computer.\nRetrying automatically. Tap here to retry now or use Menu to change address.");
                status.setVisibility(View.VISIBLE);
                main.removeCallbacks(retry);main.postDelayed(retry,6000);
            }
            @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail){
                if(v==browser){if(demoMode())switchDemo(true);else connect(saved());}
                return true;
            }
        });
        if(prefs.getBoolean("awake",false))getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        navigate(path);
    }
    private void navigate(String path){
        route="/wall".equals(path)||"/".equals(path)?path:"/hub";
        browser.loadUrl(base+route);
    }
    private void updates(){
        if(direct!=null){direct.show(tabletHome(),hasTablet(),()->backup.pick(true));return;}
        String id=getPackageName(),version="unknown";
        boolean play=false;
        try{
            android.content.pm.PackageManager pm=getPackageManager();
            version=pm.getPackageInfo(id,0).versionName;
            String source=Build.VERSION.SDK_INT>=30?pm.getInstallSourceInfo(id).getInstallingPackageName():
                pm.getInstallerPackageName(id);
            play="com.android.vending".equals(source);
        }catch(android.content.pm.PackageManager.NameNotFoundException|SecurityException ignored){}
        String info=play?"Google Play manages app updates. Open the listing to check for a newer version.":
            "This copy was installed outside Google Play. Open a newer APK from the same builder and choose Update. If Android refuses, keep this app installed.";
        if(hasTablet())info+="\n\nBack up your tablet home before switching apps. Uninstalling or clearing storage erases the local home.";
        if(!tabletHome())info+="\n\nYour linked home stays on the computer. The computer and the Android app update separately.";
        AlertDialog.Builder dialog=new AlertDialog.Builder(this).setTitle("Tugboat Hub "+version)
            .setMessage(info).setNegativeButton("Close",null);
        if(tabletHome())dialog.setNeutralButton("Back up",(d,w)->backup.pick(true));
        if(play)dialog.setPositiveButton("Google Play",(d,w)->{
            try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse("market://details?id="+id)).setPackage("com.android.vending"));}
            catch(ActivityNotFoundException|SecurityException e){notice("Open Google Play and search for Tugboat Hub.");}
        });
        dialog.show();
    }
    private void awaySettings(){
        final HomeLink home=link;
        LinearLayout box=new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(22),dp(10),dp(22),dp(10));
        box.addView(label("Connect this tablet and your home PC to Tailscale. Enter the PC’s Tailscale IP. Hub will check the same paired home and use this route now and when home Wi-Fi is unavailable.",16,INK));
        EditText ip=new EditText(this);
        ip.setSingleLine(true);ip.setHint("100.x.x.x");
        ip.setInputType(android.text.InputType.TYPE_CLASS_PHONE);
        ip.setText(home.awayIp());
        box.addView(ip);
        TextView result=label(home.usingAway()?"Using Tailscale":home.awayIp().isEmpty()?"Off":"Saved · Using home Wi-Fi",16,INK);
        box.addView(result);
        Button test=button("Test and save",INK,PAPER,v->{
            v.setEnabled(false);result.setText("Checking this home…");
            home.tryAway(ip.getText().toString(),message->{result.setText(message);v.setEnabled(true);});
        });
        box.addView(test);
        AlertDialog.Builder dialog=new AlertDialog.Builder(this).setTitle("Away from home").setView(box).setPositiveButton("Done",null);
        dialog.setNeutralButton("Turn off",(d,w)->{if(link==home)home.disableAway();});
        dialog.show();
    }
    private void more(boolean toggle){
        if(browser==null||disconnected||!pageReady){notice("Open your home to use More.");return;}
        WebView current=browser;
        current.evaluateJavascript("window.hubScreen?.more("+toggle+")",result->{
            if(browser==current&&"false".equals(result))notice("Close the open dialog to use More.");
        });
    }
    // Also guard older paired PCs. Read only a boolean, never the draft.
    private void whenClear(Runnable action){
        if(browser==null)return;
        if(disconnected){action.run();return;}
        WebView current=browser;
        int page=document;
        current.evaluateJavascript("!!(document.querySelector('dialog[open],#hub-report[data-draft],#widget-draft:not([hidden]),#duration[data-draft]')"
            + "||['words','grocery','task','widget-idea'].some(id=>document.getElementById(id)?.value))",result->{
            if(current!=browser||page!=document||!foreground)return;
            if("false".equals(result))action.run();
            else notice("Finish your draft or close the open dialog first.");
        });
    }
    private void menu(View anchor){
        PopupMenu popup=new PopupMenu(this,anchor);
        boolean awake=prefs.getBoolean("awake",false);
        popup.getMenu().add(demoMode()?"Offline demo · Sample family":tabletHome()?"Home on this tablet":"Connected home · "+HomeLink.shortId(link.pin)).setEnabled(false);
        popup.getMenu().add("More & settings").setEnabled(pageReady&&!disconnected)
            .setOnMenuItemClickListener(v->{more(false);return true;});
        popup.getMenu().add("Check voice").setEnabled(!reportOpen()).setOnMenuItemClickListener(v->{checkVoice();return true;});
        boolean stop=wake||remembered()||reportWake;
        popup.getMenu().add(stop?"Stop listening":"Listen for Hey Tugboat").setOnMenuItemClickListener(v->{
            if(stop)endListening();else beginSpeech(true);
            return true;
        });
        if(demoMode()){
            popup.getMenu().add("Reset demo").setOnMenuItemClickListener(v->{offerDemo(true);return true;});
            popup.getMenu().add("Exit demo").setOnMenuItemClickListener(v->{offerDemo(false);return true;});
            popup.show();return;
        }
        popup.getMenu().add("Keep screen awake").setCheckable(true).setChecked(awake).setOnMenuItemClickListener(v->{
            prefs.edit().putBoolean("awake",!awake).apply();
            if(awake)getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            return true;
        });
        if(!tabletHome())popup.getMenu().add(ScreenOffTrial.armed()?"Stop screen-off trial":"Screen-off trial (15 min)")
            .setEnabled(!reportOpen()||ScreenOffTrial.armed()).setOnMenuItemClickListener(v->{offerTrial();return true;});
        String alerts=!TimerAlerts.enabled(this)?"Off":TimerAlerts.exact(this)?"On":"May be delayed";
        popup.getMenu().add("Timer alerts · "+alerts).setOnMenuItemClickListener(v->{
            if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED)
                requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},14);
            else if(Build.VERSION.SDK_INT>=31&&!TimerAlerts.exact(this)){
                try{startActivity(new Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,Uri.parse("package:"+getPackageName())));}
                catch(ActivityNotFoundException e){notice("Open Android settings → Alarms and reminders.");}
            }else startActivity(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getPackageName()));
            return true;
        });
        popup.getMenu().add(direct!=null&&direct.ready()?"About & updates · Update available":"About & updates").setOnMenuItemClickListener(v->{updates();return true;});
        popup.getMenu().add("Reload").setOnMenuItemClickListener(v->{whenClear(()->browser.reload());return true;});
        if(TabletHome.supported(this)){
            popup.getMenu().add("Offline demo").setOnMenuItemClickListener(v->{offerDemo(true);return true;});
        }
        if(tabletHome()){
            popup.getMenu().add("Back up tablet home").setOnMenuItemClickListener(v->{
                new AlertDialog.Builder(this).setTitle("Back up this tablet home?")
                    .setMessage("Choose where to save the encrypted file. Keep the recovery code separately. You can restore it on a tablet before creating a home.")
                    .setNegativeButton("Cancel",null).setPositiveButton("Choose location",(d,i)->backup.pick(true)).show();
                return true;
            });
            popup.getMenu().add("Link a different home").setOnMenuItemClickListener(v->{
                whenClear(()->{
                    new AlertDialog.Builder(this).setTitle("Leave this tablet home?")
                        .setMessage("Your installed widgets and data will stay here. Unfinished changes and timer alerts will close. A linked home is separate.")
                        .setNegativeButton("Stay",null).setPositiveButton("Choose home",(d,w)->{
                            forgetListening();prefs.edit().remove("tabletHome").apply();
                            TimerAlerts.clear(this);connect(saved());
                        }).show();
                });
                return true;
            });
        }else{
            popup.getMenu().add("Away from home").setOnMenuItemClickListener(v->{awaySettings();return true;});
            popup.getMenu().add("Change home address").setOnMenuItemClickListener(v->{whenClear(()->connect(saved()));return true;});
            popup.getMenu().add("Forget this home").setOnMenuItemClickListener(v->{whenClear(this::forget);return true;});
        }
        popup.show();
    }
    private void forget(){
        new AlertDialog.Builder(this).setTitle("Forget this home?").setMessage("This clears Hub addresses and pairing cookies from this app. Remove this device from the home computer too.")
            .setNegativeButton("Keep",null).setPositiveButton("Forget",(d,w)->{
                String id=prefs.getString("tabletId",null);
                discardBrowser();TimerAlerts.clear(this);prefs.edit().clear().putString("tabletId",id).apply();
                WebStorage.getInstance().deleteAllData();
                CookieManager.getInstance().removeAllCookies(ok->{CookieManager.getInstance().flush();connect("");});
            }).show();
    }
    private ReportTools report;
    private boolean reportWake,reportFollow;
    private boolean reportOpen(){return report!=null&&report.open();}
    boolean reportReady(ReportTools tools){
        return tools==report&&pageReady&&voicePage()&&browser.getUrl().startsWith(base+"/hub")&&
            !ScreenOffTrial.armed()&&diagnostics==null&&!getSystemService(KeyguardManager.class).isKeyguardLocked();
    }
    void beginReport(){
        // Pause this foreground session without changing the saved choice.
        reportWake=wake;
        reportFollow=allowFollow;
        resumeListening=remembered();
        cancelMic();
        if(speaker!=null)speaker.stop();
    }
    void endReport(){
        resumeListening=remembered()||reportWake;
        restoreListening();
    }
    void reportRecording(boolean active){
        if(speak!=null&&!usingMic)speak.setText(active?"Stop":"Speak");
    }
    private void detachReport(){
        if(report!=null)report.close();
        report=null;reportWake=false;
    }
    private VoiceCapture recorder;
    private boolean wake, usingMic, waitingPermission, startAfterPermission;
    private int turn;
    private WebMessagePort replies;
    private LocalSpeaker speaker;
    private long readUntil;
    private void notice(String text){Toast.makeText(this,text,Toast.LENGTH_SHORT).show();}
    private boolean voicePage(){
        if(browser==null||disconnected||!foreground)return false;
        String page=browser.getUrl();
        return (base+"/hub").equals(page)||(base+"/hub#jobs").equals(page)||(base+"/catalog#create").equals(page);
    }
    private boolean samePage(){
        return voicePage() && document==speechDocument && speechPage!=null && speechPage.equals(browser.getUrl());
    }
    private void attachReplies(WebView view){
        if(replies!=null)replies.close();
        WebMessagePort[] ports=view.createWebMessageChannel();
        replies=ports[0];
        replies.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
            @Override public void onMessage(WebMessagePort port,WebMessage message){
                if(port!=replies||!voicePage()||SystemClock.elapsedRealtime()>readUntil)return;
                String text=message.getData();
                if(text==null||text.length()>480)return;
                if(text.isEmpty()){if(speaker!=null)speaker.stop();return;}
                read(text);
            }
        });
        view.postWebMessage(new WebMessage("hub-replies",new WebMessagePort[]{ports[1]}),Uri.parse(base));
    }
    private void read(String text){
        if(speaker==null)speaker=new LocalSpeaker(this);
        WebMessagePort port=replies;
        speaker.onPlayback=()->{
            if(port!=null&&port==replies&&voicePage())port.postMessage(new WebMessage("started"));
        };
        speaker.read(text);
    }
    private static final int OFF=8;
    private boolean resumeTrial, trialReplies;
    // Only the native menu can arm a trial. Recheck the page after every
    // permission dialog so navigating or changing homes cancels the request.
    private void offerTrial(){
        if(ScreenOffTrial.armed()){ScreenOffTrial.end();return;}
        if(!voicePage()||!browser.getUrl().startsWith(base+"/hub")){notice("Open Hub first.");return;}
        cancelMic();
        if(speaker!=null)speaker.stop();
        speechPage=browser.getUrl();speechDocument=document;
        int id=turn;
        browser.evaluateJavascript("!window.hubVoice?.local?0:!window.hubKitchen?1:document.getElementById('read-replies').checked?3:2",state->{
            if(id!=turn||!samePage())return;
            if("1".equals(state)){notice("On the home computer, choose More → Access → Allow kitchen controls.");return;}
            if(!"2".equals(state)&&!"3".equals(state)){notice("This trial needs local speech on the home computer.");return;}
            new AlertDialog.Builder(this).setTitle("Listen with the screen off?")
                .setMessage("While the screen is off, the tablet checks for Hey Tugboat locally. After a match, the command goes to the paired PC over encrypted Wi-Fi. When ChatGPT for Ask is on for this screen, each request goes to ChatGPT as text. Tell people nearby.\n\nTimers and shopping additions can run automatically. Repeat other requests on screen to confirm.\n\nWake the screen or use Stop in the notification to end. Ends after 15 minutes.")
                .setNegativeButton("Cancel",null).setPositiveButton("Start trial",(d,w)->{
                    if(id!=turn||!samePage())return;
                    trialReplies="3".equals(state);
                    if(!trialAllowed()){
                        waitingPermission=true;
                        requestPermissions(Build.VERSION.SDK_INT>=33?
                            new String[]{android.Manifest.permission.RECORD_AUDIO,android.Manifest.permission.POST_NOTIFICATIONS}:
                            new String[]{android.Manifest.permission.RECORD_AUDIO},OFF);
                    }else armTrial();
                }).show();
        });
    }
    private boolean trialAllowed(){
        return checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)==android.content.pm.PackageManager.PERMISSION_GRANTED
            &&(Build.VERSION.SDK_INT<33||checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)==android.content.pm.PackageManager.PERMISSION_GRANTED);
    }
    private void armTrial(){
        if(!samePage()||usingMic||!trialAllowed())return;
        try{
            startForegroundService(new Intent(this,ScreenOffTrial.class).setAction("arm")
                .putExtra("home",base).putExtra("replies",trialReplies));
        }catch(RuntimeException e){notice("Could not start. Keep Hub open and check permissions.");}
    }
    @Override protected void onUserLeaveHint(){
        ScreenOffTrial.end();
        super.onUserLeaveHint();
    }
    // A remembered choice belongs to one native pairing or one tablet home.
    // Never restore a recording, a conversation, or a turn without the wake word.
    private boolean pageReady, homeReady, resumeListening, pendingRemember, waitingForScreen;
    private boolean remembered(){
        return !demoMode()&&link!=null&&link.pin.equals(prefs.getString("handsFreeHome",""));
    }
    private void forgetListening(){
        resumeListening=false;reportWake=false;
        if(demoMode())return;
        prefs.edit().remove("handsFreeHome").remove("handsFreeFollow").apply();
    }
    private void endListening(){
        if(wake||remembered()||reportWake)forgetListening();
        if(report!=null)report.cancel();
        cancelMic();
    }
    private boolean canRestore(){
        return resumeListening&&pageReady&&homeReady&&(remembered()||reportWake)&&voicePage()&&!reportOpen()&&
            (base+"/hub").equals(browser.getUrl())&&hasWindowFocus()&&
            !getSystemService(KeyguardManager.class).isKeyguardLocked()&&
            !usingMic&&!waitingPermission&&!startAfterPermission&&!resumeTrial&&diagnostics==null&&
            !ScreenOffTrial.armed()&&checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)==android.content.pm.PackageManager.PERMISSION_GRANTED;
    }
    private void restoreListening(){
        if(!canRestore())return;
        int ticket=turn;
        // HomeLink may announce the first response before the page applies it.
        // A later successful home poll can retry after loading or a draft.
        browser.evaluateJavascript("!!(window.hubVoice?.local && hubVoice.conversation===2 && "+
            "typeof window.hubKitchen==='boolean' && !document.hidden && document.getElementById('offline')?.hidden && "+
            "!hubVoice.busy() && !document.querySelector('dialog[open]') && "+
            "document.querySelector('#words:enabled:not([readonly])')?.value.trim()==='')",ok->{
            if(ticket!=turn||!"true".equals(ok)||!canRestore())return;
            speechPage=browser.getUrl();speechDocument=document;
            WakeDetector.warm(this);
            boolean saved=remembered();
            boolean follow=reportWake?reportFollow:prefs.getBoolean("handsFreeFollow",false);
            reportWake=false;
            requestMic(true,follow,saved);
        });
    }
    @Override public void onWindowFocusChanged(boolean focused){
        super.onWindowFocusChanged(focused);
        if(focused)restoreListening();
    }
    private void stopMic(){
        turn++;
        wake=false;usingMic=false;afterName=false;allowFollow=false;nextFollow=false;waitingForScreen=false;
        if(recorder!=null){recorder.cancel();recorder=null;}
        if(speak!=null)speak.setText("Speak");
        if(status!=null&&!disconnected)status.setVisibility(View.GONE);
    }
    private void cancelMic(){
        if(usingMic&&browser!=null)browser.evaluateJavascript("window.hubVoice?.cancel()",null);
        if(usingMic&&speaker!=null)speaker.stop();
        stopMic();
    }
    private void beginSpeech(boolean handsFree){
        if(reportOpen()){
            if(report.busy())report.cancel();
            else notice("Use Dictate in your report.");
            return;
        }
        if(ScreenOffTrial.armed()){notice("Stop the screen-off trial in Menu first.");return;}
        if(usingMic||waitingForScreen){endListening();return;}
        if(!voicePage() || (handsFree&&!browser.getUrl().startsWith(base+"/hub"))){
            notice(handsFree?"Open Hub first.":"Open Hub or the applet editor first.");return;
        }
        final int request=++turn;
        speechPage=browser.getUrl();speechDocument=document;
        browser.evaluateJavascript("window.HUB_VOICE_LOCKED?'off':window.hubVoice ? (hubVoice.local?(hubVoice.conversation===2?'kitchen':hubVoice.conversation?'conversation':'home'):'android') : 'missing'",mode->{
            if(request!=turn||!samePage())return;
            boolean conversation="\"conversation\"".equals(mode);
            boolean kitchen="\"kitchen\"".equals(mode);
            if(kitchen||conversation||"\"home\"".equals(mode)){
                if(tabletHome()||handsFree)WakeDetector.warm(this);
                String consent=demoMode()?"demoVoice":tabletHome()?"tabletVoice":"localVoice";
                if(handsFree||!prefs.getBoolean(consent,false)){
                    String description=handsFree?
                        "While Hub is visible, the tablet listens locally for “Hey Tugboat”. Say your request together with the name, or wait for “Yes?”. Commands go to the paired PC over encrypted Wi-Fi. Tap Stop to end.":
                        "Tap Speak to send one short recording to the paired PC over encrypted Wi-Fi. Hub does not save recordings.";
                    CheckBox follow=new CheckBox(this);
                    CheckBox remember=new CheckBox(this);
                    remember.setText("Resume when Hub opens\nRemember both choices on this tablet after restarts and updates. Stop turns this off.");
                    if(tabletHome())description=handsFree?
                        "While Hub is visible, listen for “Hey Tugboat”. Speech is recognized on this tablet. Tap Stop to end.":
                        "Tap Speak for one request. Speech stays on this tablet. Hub does not save recordings.";
                    if(!tabletHome()&&!demoMode())description+=" With ChatGPT for Ask on, each request and follow-up goes to ChatGPT as text with recent turns.";
                    follow.setText(kitchen?
                        "Keep talking\nStart within six seconds after each reply. Anyone nearby can ask questions, start simple timers, add groceries or edit a widget preview without the name. Say “Install this widget” to confirm. The next phrase goes to the PC. Say “Thanks” or pause to go back to “Hey Tugboat”.":
                        conversation?
                        "Keep talking\nStart within six seconds after each reply. The next phrase goes to the PC, even if someone else speaks. Without the name, Hub only answers weather, time, date or timer questions. Say “That’s all” or pause to return to “Hey Tugboat”.":
                        "Allow one follow-up after weather, time, date or timers. The next phrase starting within six seconds goes to the PC even without the name. Only questions on these topics can be answered without it.");
                    if(tabletHome())follow.setText(follow.getText().toString().replace("The next phrase goes to the PC.","Speech stays on this tablet."));
                    AlertDialog.Builder dialog=new AlertDialog.Builder(this).setTitle(handsFree?"Listen for Hey Tugboat?":"Use local voice?");
                    description+="\n\nSimple timers and shopping additions run automatically on approved screens. Check other requests before sending.";
                    if(handsFree){
                        ScrollView scroll=new ScrollView(this);
                        LinearLayout box=new LinearLayout(this);
                        box.setOrientation(LinearLayout.VERTICAL);
                        box.setPadding(dp(22),dp(12),dp(22),dp(6));
                        TextView text=new TextView(this);
                        text.setText(description);text.setTextSize(16);
                        text.setPadding(0,0,0,dp(12));
                        box.addView(text);box.addView(follow);
                        if(kitchen&&!demoMode())box.addView(remember);
                        scroll.addView(box);dialog.setView(scroll);
                    }else dialog.setMessage(description);
                    dialog.setNegativeButton("Cancel",null).setPositiveButton(handsFree?"Listen":"Speak",(d,w)->{
                            if(request!=turn||!samePage())return;
                            if(!handsFree)prefs.edit().putBoolean(consent,true).apply();
                            requestMic(handsFree,handsFree&&follow.isChecked(),handsFree&&kitchen&&remember.isChecked());
                        }).show();
                }else requestMic(false,false,false);
            }else if("\"off\"".equals(mode))notice("Set up local voice on the home computer first.");
            // An incomplete page has not told us which speech provider is allowed.
            else if(!"\"android\"".equals(mode))notice("Hub is still opening. Wait for the clock, then tap Speak again.");
            else if(handsFree)notice("Hands-free needs a home computer with local speech.");
            else androidDictation();
        });
    }
    private static final int MIC=7;
    private boolean pendingWake, pendingFollow, afterName, allowFollow, nextFollow;
    private void microphoneOff(){
        if(isFinishing()||isDestroyed())return;
        new AlertDialog.Builder(this).setTitle("Microphone access is off")
            .setMessage("In Android settings, choose Permissions, then Microphone. Return to Hub and tap Speak or Practice again. You can also type in Ask.")
            .setNegativeButton("Close",null)
            .setPositiveButton("Open app settings",(d,w)->{
                Intent details=new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package",getPackageName(),null));
                try{startActivity(details);}
                catch(ActivityNotFoundException|SecurityException e){notice("Open Hub’s app permissions in Android settings.");}
            }).show();
    }
    private void requestMic(boolean handsFree,boolean follow,boolean remember){
        if(checkSelfPermission(android.Manifest.permission.RECORD_AUDIO)!=android.content.pm.PackageManager.PERMISSION_GRANTED){
            waitingPermission=true;pendingWake=handsFree;pendingFollow=follow;pendingRemember=remember;
            requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO},MIC);
            return;
        }
        if(!samePage()||reportOpen())return;
        if(handsFree){
            resumeListening=false;
            if(remember&&!demoMode())prefs.edit().putString("handsFreeHome",link.pin).putBoolean("handsFreeFollow",follow).apply();
            else forgetListening();
        }
        waitingForScreen=false;wake=handsFree;usingMic=true;allowFollow=handsFree&&follow;
        if(speaker!=null)speaker.stop();
        speak.setText("Stop");
        recordNext(++turn);
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results){
        super.onRequestPermissionsResult(code,permissions,results);
        if(code==14){
            if(!TimerAlerts.enabled(this))notice("Alerts off. Keep Hub open.");
            else if(!TimerAlerts.exact(this))notice("Open Timer alerts again to allow precise alarms.");
            return;
        }
        if(code==12){
            if(results.length>0&&results[0]==android.content.pm.PackageManager.PERMISSION_GRANTED)practiceMic();
            else if(diagnostics!=null&&diagnostics.isShowing()){
                checkResult.setText("Microphone access is off. Tap Practice again after allowing it.");
                microphoneOff();
            }
            return;
        }
        if(code==11){
            if(results.length>0&&results[0]==android.content.pm.PackageManager.PERMISSION_GRANTED)scan();
            else instructions.setText("Camera off. Enter the PC address below.");
            return;
        }
        if(code==OFF&&waitingPermission){
            waitingPermission=false;
            if(results.length==0||!trialAllowed()){notice("Trial needs microphone and notification permissions.");return;}
            resumeTrial=true;main.post(this::resumeMic);return;
        }
        if(code!=MIC||!waitingPermission)return;
        waitingPermission=false;
        if(results.length==0||results[0]!=android.content.pm.PackageManager.PERMISSION_GRANTED){
            if(browser!=null&&speechDocument==document)microphoneOff();
            return;
        }
        startAfterPermission=true;
        main.post(this::resumeMic);
    }
    private void resumeMic(){
        if(!foreground)return;
        if(resumeTrial){resumeTrial=false;armTrial();return;}
        if(!startAfterPermission)return;
        startAfterPermission=false;
        if(samePage())requestMic(pendingWake,pendingFollow,pendingRemember);
    }
    private void recordNext(int id){
        if(id!=turn)return;
        if(!samePage()){stopMic();return;}
        if(speaker!=null&&speaker.busy()){
            main.postDelayed(()->recordNext(id),350);return;
        }
        final boolean follow=wake&&allowFollow&&nextFollow;
        nextFollow=false;
        browser.evaluateJavascript("window.hubVoice?.begin("+wake+","+follow+")",value->{
            if(id!=turn)return;
            // Zero means the page could not accept this turn. Let the next
            // successful home poll restore only remembered listening. Drop
            // the previous name and follow-up before we wait for the UI.
            if("0".equals(value)&&wake&&samePage()&&remembered()){
                stopMic();
                resumeListening=true;waitingForScreen=true;
                speak.setText("Stop");
                status.setText("Listening paused · Finish or close to resume");
                status.setVisibility(View.VISIBLE);
                return;
            }
            if(!samePage()||value==null||!value.matches("[1-9][0-9]*")){stopMic();return;}
            readUntil=SystemClock.elapsedRealtime()+120000;
            final boolean gate=wake&&!afterName&&!follow;
            final String listening=follow?"Listening… No name needed · Tap Stop to end":
                afterName?"Listening for one command…":
                wake?(allowFollow?"Listening for Hey Tugboat · Keep talking on · Tap Stop to end":"Listening for Hey Tugboat · Tap Stop to end"):"Listening… Pause when done, or tap Stop.";
            // Quiet wake windows reopen the recorder about every six seconds.
            // Keep the existing Stop and listening indicator steady between
            // windows. Initial setup, follow-ups and manual Speak still show progress.
            boolean preparing=gate&&!WakeDetector.ready();
            boolean continuing=gate&&!preparing&&status.getVisibility()==View.VISIBLE&&
                listening.contentEquals(status.getText());
            if(!continuing){
                status.setText(preparing?"Preparing voice…":"Opening microphone…");
                status.setVisibility(View.VISIBLE);
            }
            final VoiceCapture current=new VoiceCapture(this,gate,null);
            recorder=current;
            current.onPreview(!tabletHome(),(pcm,elapsed)->{
                if(id==turn&&recorder==current&&samePage())
                    browser.evaluateJavascript("window.hubVoice?.preview?.("+value+",'"+pcm+"',"+elapsed+")",null);
            });
            afterName=false;
            recorder.start(()->{
                if(id==turn&&samePage()&&!listening.contentEquals(status.getText()))status.setText(listening);
            },(audio,error)->{
                if(id!=turn)return;
                recorder=null;
                if(!samePage()){stopMic();return;}
                if(error!=null){
                    if(wake&&"Wake".equals(error)){
                        afterName=true;
                        browser.evaluateJavascript("window.hubVoice?.fail("+value+",'Ready')",null);
                        status.setText("Ready · Say your command");
                        browser.evaluateJavascript("document.getElementById('read-replies')?.checked",enabled->{
                            if(turn!=id||!samePage())return;
                            if("true".equals(enabled))read("Yes?");
                            main.postDelayed(()->recordNext(id),350);
                        });
                        return;
                    }
                    browser.evaluateJavascript("window.hubVoice?.fail("+value+","+JSONObject.quote(error)+")",null);
                    if(wake&&error.equals("No speech detected."))main.postDelayed(()->recordNext(id),100);
                    else {notice(error);stopMic();}
                    return;
                }
                status.setText(tabletHome()?"Transcribing on this tablet…":"Transcribing at home…");
                browser.evaluateJavascript("window.hubVoice?.audio("+value+",'"+audio+"',"+(wake&&!follow)+","+(SystemClock.elapsedRealtime()-current.endOfSpeech)+")",null);
                main.postDelayed(()->awaitWords(id),150);
            });
        });
    }
    private void awaitWords(int id){
        if(id!=turn)return;
        if(!samePage()){stopMic();return;}
        browser.evaluateJavascript("window.hubVoice?.stopRequested?.() ? 'stop' : window.hubVoice?.busy() ? (window.hubVoice.phase?.() || 'busy') : (window.hubVoice?.canFollow?.() ? 'follow' : 'idle')",state->{
            if(id!=turn)return;
            if("\"stop\"".equals(state)){endListening();notice("Listening stopped.");return;}
            boolean speaking=speaker!=null&&speaker.busy();
            if(!speaking&&("\"idle\"".equals(state)||"\"follow\"".equals(state))){
                nextFollow=allowFollow&&"\"follow\"".equals(state);
                if(wake)main.postDelayed(()->recordNext(id),nextFollow?80:350);
                else stopMic();
                return;
            }
            if(!disconnected){
                if(speaking||"\"speaking\"".equals(state))status.setText("Speaking…");
                else if("\"review\"".equals(state))status.setText("Listening paused · Review or close");
                else if("\"thinking\"".equals(state))status.setText("Thinking…");
                else if("\"preparing\"".equals(state))status.setText("Preparing reply…");
            }
            main.postDelayed(()->awaitWords(id),allowFollow?100:200);
        });
    }
    private void androidDictation(){
        new AlertDialog.Builder(this).setTitle("Use Android dictation?")
            .setMessage("Android’s speech service may send audio for processing. Simple timers and shopping additions run automatically. Check other requests before sending.")
            .setNegativeButton("Cancel",null).setPositiveButton("Speak",(d,w)->{
                if(!samePage())return;
                Intent intent=new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS,1);
                try{startActivityForResult(intent,DICTATE);}
                catch(ActivityNotFoundException|SecurityException e){notice("Speech unavailable. Type or use the keyboard microphone.");}
            }).show();
    }
    private String recognized;
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(backup.result(request,result,data))return;
        if(request!=DICTATE||result!=RESULT_OK||data==null)return;
        ArrayList<String> words=data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        if(words==null||words.isEmpty()||words.get(0)==null)return;
        recognized=words.get(0);
        main.post(this::finishAndroid);
    }
    private void finishAndroid(){
        if(!foreground||recognized==null)return;
        String line=recognized;recognized=null;
        if(!samePage())return;
        readUntil=SystemClock.elapsedRealtime()+120000;
        String code="(()=>{const s="+JSONObject.quote(line)+";if(window.hubVoice){const id=hubVoice.begin();if(id)hubVoice.receive(id,s);return;}"
            +"const f=document.querySelector('#words,form.compose textarea');if(!f)return;"
            +"const v=(f.value+' '+s).trim();if(v.length<=f.maxLength){f.value=v;f.dispatchEvent(new Event('input',{bubbles:true}));f.focus();}})()";
        browser.evaluateJavascript(code,null);
    }
    private void discardBrowser(){
        detachReport();
        pageReady=false;homeReady=false;resumeListening=false;
        stopMic();ScreenOffTrial.end();resumeTrial=false;recognized=null;waitingPermission=false;startAfterPermission=false;
        if(replies!=null){replies.close();replies=null;}
        main.removeCallbacks(retry);disconnected=false;speechPage=null;
        if(browser==null)return;
        WebView old=browser;browser=null;
        if(old.getParent() instanceof ViewGroup)((ViewGroup)old.getParent()).removeView(old);
        old.destroy();
    }
    // Android 16 no longer calls onBackPressed for apps targeting API 36.
    // Keep the platform callback type out of classes loaded on older tablets.
    private static final class SystemBack {
        static void register(HubActivity activity){
            activity.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,activity::navigateBack);
        }
    }
    @Override public void onBackPressed(){navigateBack();}
    private void navigateBack(){
        if(browser==null){super.onBackPressed();return;}
        if(reportOpen())report.cancel();
        // Back cancels push-to-talk. Navigating while listening for the wake
        // word must not act like Stop and forget the household's choice.
        if(usingMic&&!wake){endListening();return;}
        final WebView page=browser;
        final int current=document;
        page.evaluateJavascript("window.hubScreen?.back()",closed->{
            if(!foreground||page!=browser||current!=document||"true".equals(closed))return;
            if(page.canGoBack())page.goBack();else HubActivity.super.onBackPressed();
        });
    }
    @Override protected void onResume(){
        super.onResume();foreground=true;resumeListening=remembered();
        if(direct!=null&&!demoMode()){direct.resume();updateBadge();}
        main.post(this::resumeMic);
        main.post(this::finishAndroid);
        if(browser!=null){browser.onResume();if(disconnected)main.post(retry);else main.post(this::restoreListening);}
    }
    @Override protected void onPause(){
        if(direct!=null)direct.pause();
        reportWake=false;
        if(report!=null)report.cancel();
        cancelMic();
        if(speaker!=null)speaker.stop();
        if(diagnostics!=null)stopCheck();
        foreground=false;main.removeCallbacks(retry);
        if(browser!=null){browser.onPause();CookieManager.getInstance().flush();}
        super.onPause();
    }
    @Override protected void onDestroy(){
        if(direct!=null)direct.destroy();
        discardBrowser();
        if(speaker!=null)speaker.close();
        joining++;
        if(link!=null)link.close();
        super.onDestroy();
    }
}
