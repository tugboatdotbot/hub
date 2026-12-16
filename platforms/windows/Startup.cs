// Windows invokes this entry point only when the user enables the Store
// startup task. Missing saved homes should never be created at sign-in.
using System;
using System.Diagnostics;
using System.IO;

class Startup {
    static void Main(){
        var data=Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"),"Tugboat Hub","Home","household.sqlite3");
        if(!File.Exists(data))return;
        var folder=AppDomain.CurrentDomain.BaseDirectory;
        Process.Start(new ProcessStartInfo(Path.Combine(folder,"Tugboat Hub.exe"),"--sign-in"){
            WorkingDirectory=folder,UseShellExecute=false
        });
    }
}
