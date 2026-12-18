package org.tugboathub.preview;

import android.content.Context;
import android.os.Build;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.concurrent.*;
import java.util.zip.*;
import org.json.JSONObject;

/** A private Hub process for a home that lives on this tablet. The WebView
 * has the same two request paths as a linked screen. No loopback listener. */
final class TabletHome {
    private final Context context;
    private final File app;
    private volatile Process child;
    private volatile boolean closed;
    private BufferedReader replies;
    private final ScheduledExecutorService watchdog=Executors.newSingleThreadScheduledExecutor();
    private final boolean demo;
    TabletHome(Context c){this(c,false);}
    TabletHome(Context c,boolean demo){
        this.demo=demo;
        context=c;
        app=new File(c.getNoBackupFilesDir(),"hub-app");
    }
    static boolean supported(Context c){
        return Build.VERSION.SDK_INT>=28 &&
            new File(c.getApplicationInfo().nativeLibraryDir,"libnode.so").canExecute();
    }
    // Install bundled source on first use and on package replacement. Never
    // extract into the data directory or use a partial extraction as ready.
    private void prepare()throws Exception{
        synchronized(TabletHome.class){
            if(closed)throw new IOException();
            String version=Long.toString(context.getPackageManager().getPackageInfo(context.getPackageName(),0).lastUpdateTime);
            File marker=new File(app,".ready");
            if(marker.isFile()&&version.equals(new String(Files.readAllBytes(marker.toPath()),StandardCharsets.UTF_8)))return;
            Files.deleteIfExists(marker.toPath());
            try(ZipInputStream zip=new ZipInputStream(context.getAssets().open("home.zip"))){
                ZipEntry e;
                byte[] buf=new byte[32768];
                while((e=zip.getNextEntry())!=null){
                    if(e.isDirectory())continue;
                    File file=new File(app,e.getName().replace('\\','/'));
                    if(!file.getCanonicalPath().startsWith(app.getCanonicalPath()+"/"))throw new IOException();
                    file.getParentFile().mkdirs();
                    try(OutputStream out=new FileOutputStream(file)){
                        int n;while((n=zip.read(buf))!=-1)out.write(buf,0,n);
                    }
                }
            }
            if(!new File(app,"tools/tablet-engine.mjs").isFile())throw new IOException();
            Files.write(marker.toPath(),version.getBytes(StandardCharsets.UTF_8));
        }
    }
    private Process launch(String... args)throws Exception{
        File data=context.getNoBackupFilesDir();
        File node=new File(context.getApplicationInfo().nativeLibraryDir,"libnode.so");
        java.util.List<String> command=new java.util.ArrayList<>();
        command.add(node.getAbsolutePath());
        java.util.Collections.addAll(command,args);
        ProcessBuilder builder=new ProcessBuilder(command).directory(app);
        builder.redirectError(new File("/dev/null"));
        builder.environment().put("HOME",data.getAbsolutePath());
        builder.environment().put("TMPDIR",context.getCacheDir().getAbsolutePath());
        builder.environment().put("TZ",java.util.TimeZone.getDefault().getID());
        return builder.start();
    }
    static boolean saved(Context c){
        return new File(c.getNoBackupFilesDir(),"tablet-home.sqlite").isFile();
    }
    String backup(File file,String code)throws Exception{
        prepare();
        if(code!=null&&saved(context))throw new IOException();
        Process job=launch("tools/transfer.mjs","tablet",code==null?"save":"restore");
        try{
            try(OutputStream out=job.getOutputStream()){
                out.write((file.getAbsolutePath()+"\n"+(code==null?"":code)+"\n").getBytes(StandardCharsets.UTF_8));
            }
            if(!job.waitFor(90,TimeUnit.SECONDS)||job.exitValue()!=0)throw new IOException();
            try(BufferedReader in=new BufferedReader(new InputStreamReader(job.getInputStream(),StandardCharsets.UTF_8))){
                String line=in.readLine();
                if(line==null||!(code==null?line.matches("[a-f0-9]{4}(-[a-f0-9]{4}){7}"):"RESTORED".equals(line)))throw new IOException();
                return line;
            }
        }finally{if(job.isAlive())job.destroyForcibly();}
    }
    private void start()throws Exception{
        child=launch("tools/tablet-engine.mjs",demo?"--demo":new File(context.getNoBackupFilesDir(),"tablet-home.sqlite").getAbsolutePath());
        if(closed){child.destroy();throw new IOException();}
        replies=new BufferedReader(new InputStreamReader(child.getInputStream(),StandardCharsets.UTF_8));
    }
    // Serialize a single line per message. Never retry a write on lost output.
    private synchronized HomeLink.Result call(byte[] body)throws Exception{
        if(closed)throw new IOException();
        if(body.length>352*1024)return tooLarge();
        String lineIn=new String(body,StandardCharsets.UTF_8);
        JSONObject request=new JSONObject(lineIn);
        if(body.length>65536){
            if(!"feedbackReport".equals(request.optString("action"))||lineIn.indexOf('\n')>=0||lineIn.indexOf('\r')>=0)
                return tooLarge();
            // Keep the compact browser JSON. Re-escaping JPEG slashes can
            // push a valid report past the engine's byte limit.
        }else lineIn=request.toString();
        if(child==null||!child.isAlive())start();
        Process current=child;
        ScheduledFuture<?> timer=watchdog.schedule(current::destroyForcibly,8,TimeUnit.SECONDS);
        try{
            OutputStream pipe=current.getOutputStream();
            pipe.write((lineIn+"\n").getBytes(StandardCharsets.UTF_8));
            pipe.flush();
            String line=replies.readLine();
            if(line==null)throw new EOFException();
            JSONObject result=new JSONObject(line);
            return json(result.getInt("status"),result);
        }catch(Exception e){
            current.destroyForcibly();
            child=null;
            throw e;
        }finally{timer.cancel(false);}
    }
    void close(){
        closed=true;
        watchdog.shutdownNow();
        Process current=child;
        if(current!=null)current.destroy();
    }
    private static HomeLink.Result json(int status,JSONObject data){
        HomeLink.Result result=new HomeLink.Result();
        result.code=status;result.type="application/json";
        result.data=data.toString().getBytes(StandardCharsets.UTF_8);
        return result;
    }
    private static HomeLink.Result tooLarge()throws Exception{
        return json(413,new JSONObject().put("ok",false).put("error","Please shorten that request."));
    }
    HomeLink.Result request(String path,byte[] body)throws Exception{
        prepare();
        if(body==null)return resource(path.split("\\?",2)[0]);
        if(path.equals("/api/hub"))return call(body);
        if(!path.equals("/api/speech")||body.length>600000||body.length%2!=0)throw new IOException();
        try{
            String text=WakeDetector.transcribe(context,body);
            if(!text.isEmpty())return json(200,new JSONObject().put("ok",true).put("result",new JSONObject().put("text",text)));
            return json(400,new JSONObject().put("ok",false).put("error","I didn’t catch that. Please try again."));
        }catch(Exception|LinkageError e){
            return json(503,new JSONObject().put("ok",false).put("error","Tablet speech is unavailable. Type in Ask or try again."));
        }
    }
    private HomeLink.Result resource(String path)throws Exception{
        String art="/shell/hub-art/";
        if(path.contains("..")||path.contains("\\")||!path.matches("/(hub|(kit|shell|shared|icons)/[A-Za-z0-9._/-]+)"))
            throw new IOException();
        String name=path.equals("/hub")?"src/shell/hub.html":
            path.equals(art+"painting.jpg")?"assets/previews/painting.jpg":
            path.startsWith(art)?"build/meadow/tablet/"+path.substring(art.length()):
            path.startsWith("/icons/")?"src/shell"+path:"src"+path;
        File file=new File(app,name);
        if(!file.getCanonicalPath().startsWith(app.getCanonicalPath()+"/")||!file.isFile())throw new IOException();
        HomeLink.Result out=new HomeLink.Result();
        out.type=name.endsWith(".js")?"text/javascript":name.endsWith(".css")?"text/css":
            name.endsWith(".html")?"text/html":name.endsWith(".jpg")?"image/jpeg":
            name.endsWith(".png")?"image/png":name.endsWith(".svg")?"image/svg+xml":
            name.endsWith(".woff2")?"font/woff2":name.endsWith(".gltf")||name.endsWith(".json")?"application/json":"application/octet-stream";
        out.code=200;
        out.data=Files.readAllBytes(file.toPath());
        if(path.equals("/hub")){
            boolean motion=new File(app,"build/meadow/tablet/meadow2.html").isFile();
            out.data=new String(out.data,StandardCharsets.UTF_8).replace("window.MEADOW_TOKEN = \"__MEADOW_TOKEN__\";",
                "window.MEADOW_PHONE=true;window.HUB_TABLET_HOME=true;window.HUB_LOCAL_SPEECH=true;window.HUB_MOTION="+motion+";")
                .getBytes(StandardCharsets.UTF_8);
        }
        return out;
    }
}
