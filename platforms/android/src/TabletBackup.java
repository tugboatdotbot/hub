package org.tugboathub.preview;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.UUID;

/** Only local, native UI can choose a document or receive a recovery code. */
final class TabletBackup {
    private static final int SAVE=71,RESTORE=72;
    private final Activity activity;
    private final Runnable restored;
    private boolean working;
    TabletBackup(Activity a,Runnable done){activity=a;restored=done;}

    void pick(boolean save){
        if(working)return;
        Intent i=new Intent(save?Intent.ACTION_CREATE_DOCUMENT:Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE).setType(save?"application/octet-stream":"*/*");
        if(save)i.putExtra(Intent.EXTRA_TITLE,"Hub tablet "+new java.text.SimpleDateFormat(
            "yyyy-MM-dd HHmm",java.util.Locale.US).format(new java.util.Date())+".tugboat");
        try{activity.startActivityForResult(i,save?SAVE:RESTORE);}
        catch(ActivityNotFoundException e){message("Files unavailable","Open an Android file manager and try again.");}
    }
    boolean result(int request,int result,Intent data){
        if(request!=SAVE&&request!=RESTORE)return false;
        if(working||result!=Activity.RESULT_OK||data==null)return true;
        Uri uri=data.getData();
        if(uri==null||!"content".equals(uri.getScheme())){
            message("Choose a document","Please use Android’s file picker.");return true;
        }
        if(request==SAVE){run(uri,null);return true;}
        askCode(uri);
        return true;
    }
    private void askCode(Uri uri){
        EditText field=new EditText(activity);
        field.setHint("Recovery code");
        field.setSingleLine();
        field.setSaveEnabled(false);
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        field.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_PASSWORD);
        field.setImeOptions(android.view.inputmethod.EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        AlertDialog dialog=new AlertDialog.Builder(activity).setTitle("Restore a tablet home")
            .setMessage("Choose only your own tablet backup. Enter its 8 groups of 4 characters. Your original home stays on the old device.")
            .setView(field).setNegativeButton("Cancel",null).setPositiveButton("Restore",null).create();
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            String key=field.getText().toString().replaceAll("[-\\s]","");
            if(!key.matches("(?i)[0-9a-f]{32}")){field.setError("Enter all 32 letters and numbers.");return;}
            field.setText("");dialog.dismiss();run(uri,key);
        });
    }
    private void message(String title,String text){
        new AlertDialog.Builder(activity).setTitle(title).setMessage(text).setPositiveButton("OK",null).show();
    }
    private void run(Uri uri,String code){
        if(working)return;
        working=true;
        boolean save=code==null;
        AlertDialog progress=new AlertDialog.Builder(activity).setTitle(save?"Saving backup…":"Checking backup…")
            .setMessage("Keep Hub open until this finishes.").setCancelable(false).show();
        Context app=activity.getApplicationContext();
        new Thread(()->{
            String answer=null;
            try{answer=transfer(app,uri,code);}catch(Exception ignored){}
            final String value=answer;
            activity.runOnUiThread(()->{
                working=false;
                if(activity.isDestroyed()||activity.isFinishing())return;
                progress.dismiss();
                if(value==null){
                    if(save)message("Backup couldn’t be verified","Keep your previous copy. Check free space and save again to a new file in Downloads.");
                    else new AlertDialog.Builder(activity).setTitle("Couldn’t restore")
                        .setMessage("Use a tablet backup with the matching recovery code. Check free space and that Hub is up to date. Existing homes stay in place.")
                        .setPositiveButton("Retry code",(d,i)->askCode(uri)).setNegativeButton("Close",null).show();
                    return;
                }
                if(!save){restored.run();message("Home restored","Check your lists and widgets. Keep the backup and recovery code.");return;}
                AlertDialog done=new AlertDialog.Builder(activity).setTitle("Backup verified")
                    .setMessage("Write down this recovery code. Store it separately from the backup. You need both to restore on a new tablet.\n\n"+value+
                        "\n\nKeep a copy of the file off this tablet. The code will disappear when you close this window.")
                    .setCancelable(false).setPositiveButton("I saved the code",null).create();
                done.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                done.show();
                ((TextView)done.findViewById(android.R.id.message)).setTextIsSelectable(true);
            });
        },"tablet-backup").start();
    }
    // A document provider may be a cloud drive. Only encrypted bytes cross
    // the provider boundary. Read back the saved document before reporting success.
    private static byte[] copy(InputStream in,OutputStream out)throws Exception{
        if(in==null)throw new IOException();
        MessageDigest hash=MessageDigest.getInstance("SHA-256");
        byte[] block=new byte[65536];
        long total=0;int n;
        while((n=in.read(block))!=-1){
            total+=n;
            if(total>512L*1024*1024)throw new IOException();
            hash.update(block,0,n);
            if(out!=null)out.write(block,0,n);
        }
        if(total==0)throw new IOException();
        return hash.digest();
    }
    private static String transfer(Context c,Uri uri,String code)throws Exception{
        File temp=new File(c.getCacheDir(),UUID.randomUUID()+".tugboat");
        ContentResolver files=c.getContentResolver();
        TabletHome home=new TabletHome(c);
        try{
            if(code!=null){
                try(InputStream in=files.openInputStream(uri);OutputStream out=Files.newOutputStream(temp.toPath())){
                    copy(in,out);
                }
                return home.backup(temp,code);
            }
            String key=home.backup(temp,null);
            byte[] written;
            try(InputStream in=new FileInputStream(temp);OutputStream out=files.openOutputStream(uri,"wt")){
                if(out==null)throw new IOException();
                written=copy(in,out);
            }
            try(InputStream in=files.openInputStream(uri)){
                if(!MessageDigest.isEqual(written,copy(in,null)))throw new IOException();
            }
            return key;
        }finally{home.close();temp.delete();}
    }
}
