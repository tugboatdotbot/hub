import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.nio.file.*;

class InvitationCheck {
    public static void main(String[] args)throws Exception{
        byte[] pixels=Files.readAllBytes(Path.of("sample.gray"));
        int w=(int)Math.sqrt(pixels.length);
        LuminanceSource frame=new PlanarYUVLuminanceSource(pixels,w,w,0,0,w,w,false);
        String actual=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(frame))).getText();
        if(!Files.readString(Path.of("sample.txt")).equals(actual))throw new AssertionError("Invitation changed");
        System.out.println("Android decoded the Hub invitation including leading zeroes.");
    }
}
