package org.tugboathub.preview;

import android.content.*;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;

// Declared only in direct APKs. Android's installer gets a temporary read
// grant on one verified package. No household paths are accepted here.
public final class UpdateFile extends ContentProvider {
    static final String MIME="application/vnd.android.package-archive";
    public boolean onCreate(){return true;}
    public String getType(Uri u){return MIME;}
    public Uri insert(Uri u,ContentValues values){throw new UnsupportedOperationException();}
    public int delete(Uri u,String where,String[] args){throw new UnsupportedOperationException();}
    public int update(Uri u,ContentValues values,String where,String[] args){throw new UnsupportedOperationException();}
    private File file(Uri u){
        if(!u.getPath().matches("/[0-9a-f]{64}\\.apk"))throw new IllegalArgumentException();
        return new File(getContext().getCacheDir(),u.getLastPathSegment());
    }
    public ParcelFileDescriptor openFile(Uri u,String mode)throws FileNotFoundException{
        if(!"r".equals(mode))throw new FileNotFoundException();
        return ParcelFileDescriptor.open(file(u),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    public Cursor query(Uri u,String[] columns,String where,String[] args,String order){
        File apk=file(u);
        if(columns==null)columns=new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor cursor=new MatrixCursor(columns);
        MatrixCursor.RowBuilder row=cursor.newRow();
        for(String key:columns)row.add(OpenableColumns.SIZE.equals(key)?Long.valueOf(apk.length()):
            OpenableColumns.DISPLAY_NAME.equals(key)?"Tugboat Hub.apk":null);
        return cursor;
    }
}
