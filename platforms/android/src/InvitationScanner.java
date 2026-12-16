package org.tugboathub.preview;

import android.app.*;
import android.hardware.Camera;
import android.view.*;
import android.widget.*;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;

/** A single, user-initiated scan. No photos, network requests or scan history. */
@SuppressWarnings("deprecation")
final class InvitationScanner extends Dialog implements SurfaceHolder.Callback {
    interface Reader{void read(String invitation);}
    private Camera camera;
    private final Reader reader;
    private volatile boolean scanning;
    InvitationScanner(Activity owner,Reader onRead){
        super(owner);
        reader=onRead;
        setTitle("Scan the invitation on your computer");
        LinearLayout content=new LinearLayout(owner);
        content.setOrientation(LinearLayout.VERTICAL);
        SurfaceView preview=new SurfaceView(owner);
        preview.getHolder().addCallback(this);
        int size=(int)(Math.min(400*owner.getResources().getDisplayMetrics().density,
            Math.min(owner.getResources().getDisplayMetrics().widthPixels,owner.getResources().getDisplayMetrics().heightPixels)*0.7));
        content.addView(preview,new LinearLayout.LayoutParams(size,size));
        Button cancel=new Button(owner);cancel.setText("Enter address instead");
        cancel.setOnClickListener(v->dismiss());
        content.addView(cancel);
        setContentView(content);
    }
    @Override public void surfaceCreated(SurfaceHolder holder){
        try{
            camera=Camera.open();
            Camera.Parameters options=camera.getParameters();
            if(options.getSupportedFocusModes().contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE)){
                options.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
                camera.setParameters(options);
            }
            int rotation=getWindow().getWindowManager().getDefaultDisplay().getRotation()*90;
            Camera.CameraInfo info=new Camera.CameraInfo();Camera.getCameraInfo(0,info);
            camera.setDisplayOrientation((info.orientation-rotation+360)%360);
            camera.setPreviewDisplay(holder);
            Camera.Size size=camera.getParameters().getPreviewSize();
            camera.setPreviewCallback((bytes,c)->{
                if(scanning||bytes==null)return;
                scanning=true;
                new Thread(()->{
                    try{
                        LuminanceSource data=new PlanarYUVLuminanceSource(bytes,size.width,size.height,0,0,size.width,size.height,false);
                        String code=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(data))).getText();
                        if(code.startsWith("hub1|")&&code.length()<240)getWindow().getDecorView().post(()->{
                            if(!isShowing())return;
                            dismiss();reader.read(code);
                        });
                    }catch(Exception ignored){}finally{scanning=false;}
                },"hub-qr").start();
            });
            camera.startPreview();
        }catch(Exception e){dismiss();reader.read("");}
    }
    @Override public void surfaceChanged(SurfaceHolder h,int format,int w,int height){}
    @Override public void surfaceDestroyed(SurfaceHolder holder){release();}
    @Override protected void onStop(){release();super.onStop();}
    private void release(){
        if(camera!=null){camera.setPreviewCallback(null);camera.release();camera=null;}
    }
}
