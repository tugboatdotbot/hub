// Per-user installation. The saved home is outside Programs and never part of a removal.
using System;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Windows.Forms;

namespace Tugboat {
    public static class Setup {
        const string Product="Tugboat Hub Preview";
        const string App="Tugboat Hub.exe";
        static readonly string Root=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs",Product);
        static readonly string Menu=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),Product+".lnk");
        static string Hash(Stream input){
            using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(input)).Replace("-","").ToLowerInvariant();
        }
        static Stream Payload(){
            var zip=Assembly.GetExecutingAssembly().GetManifestResourceStream("Payload.zip");
            if(zip==null || Hash(zip)!=Build.Digest)throw new InvalidDataException("Download the complete setup file again.");
            zip.Position=0;
            return zip;
        }
        static string Child(string parent,string relative){
            var root=Path.GetFullPath(parent).TrimEnd('\\')+"\\";
            var path=Path.GetFullPath(Path.Combine(parent,relative.Replace('/','\\')));
            if(!path.StartsWith(root,StringComparison.OrdinalIgnoreCase)||relative.Contains(":"))
                throw new InvalidDataException("Invalid package path.");
            for(var dir=new DirectoryInfo(Path.GetDirectoryName(path));dir!=null;dir=dir.Parent){
                if(dir.Exists && (dir.Attributes&FileAttributes.ReparsePoint)!=0)throw new IOException("Choose a regular application folder.");
                if(dir.FullName.Equals(root.TrimEnd('\\'),StringComparison.OrdinalIgnoreCase))break;
            }
            if(File.Exists(path)&&(File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0)
                throw new IOException("An installed file was replaced.");
            return path;
        }
        static string Folder(string root){return Child(root,Build.Digest.Substring(0,16));}
        public static string Extract(string root){
            string target=Folder(root);
            using(var payload=Payload())
            using(var zip=new ZipArchive(payload,ZipArchiveMode.Read)){
                foreach(var file in zip.Entries){
                    if(file.Name.Length==0)continue;
                    string dest=Child(target,file.FullName);
                    Directory.CreateDirectory(Path.GetDirectoryName(dest));
                    if(File.Exists(dest)){
                        using(var saved=File.OpenRead(dest))
                        using(var reference=file.Open()){
                            if(Hash(saved)!=Hash(reference))throw new IOException("An application file has changed. Move the old application folder before trying again.");
                        }
                    }else{
                        using(var installed=new FileStream(dest,FileMode.CreateNew,FileAccess.Write))
                        using(var content=file.Open())content.CopyTo(installed);
                    }
                }
            }
            var launcher=Child(target,App);
            if(!File.Exists(launcher))throw new IOException("Missing launcher.");
            return launcher;
        }
        public static void Shortcut(string app,string menu){
            Directory.CreateDirectory(Path.GetDirectoryName(menu));
            dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            dynamic shortcut=shell.CreateShortcut(menu);
            shortcut.TargetPath=app;
            shortcut.WorkingDirectory=Path.GetDirectoryName(app);
            shortcut.Description="Open the saved home or a temporary sample";
            shortcut.Arguments="";
            shortcut.IconLocation=app+",0";
            shortcut.Save();
        }
        public static void Remove(string root,string menu){
            var target=Folder(root);
            if(!Directory.Exists(target))return;
            if(File.Exists(menu)){
                dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                string current=shell.CreateShortcut(menu).TargetPath;
                if(String.Equals(current,Child(target,App),StringComparison.OrdinalIgnoreCase))File.Delete(menu);
            }
            // Only remove files identical to this version. Never delete a directory tree.
            using(var payload=Payload())
            using(var zip=new ZipArchive(payload,ZipArchiveMode.Read)){
                foreach(var file in zip.Entries){
                    if(file.Name.Length==0)continue;
                    var path=Child(target,file.FullName);
                    if(!File.Exists(path))continue;
                    using(var actual=File.OpenRead(path))
                    using(var original=file.Open()){
                        if(Hash(actual)!=Hash(original))continue;
                    }
                    File.Delete(path);
                    var dir=Path.GetDirectoryName(path);
                    while(dir.StartsWith(target+"\\",StringComparison.OrdinalIgnoreCase)&&Directory.GetFileSystemEntries(dir).Length==0){
                        Directory.Delete(dir,false);
                        dir=Path.GetDirectoryName(dir);
                    }
                }
            }
            if(Directory.GetFileSystemEntries(target).Length==0)Directory.Delete(target,false);
        }
        // A build is activated only after its private runtime and imports pass.
        // The previous version is a directory name, never an executable path.
        static string Active(string root,string menu) {
            if(!File.Exists(menu))return null;
            dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            string command=shell.CreateShortcut(menu).TargetPath;
            var name=Path.GetFileName(Path.GetDirectoryName(command));
            return Valid(root,name) && String.Equals(command,Child(root,Path.Combine(name,App)),StringComparison.OrdinalIgnoreCase)?name:null;
        }
        static bool Valid(string root,string name) {
            return name!=null && System.Text.RegularExpressions.Regex.IsMatch(name,"^[a-f0-9]{16}$")
                && File.Exists(Child(root,Path.Combine(name,App)));
        }
        static string Previous(string root) {
            string record=Child(root,"previous.txt");
            if(!File.Exists(record))return null;
            var name=File.ReadAllText(record).Trim();
            return Valid(root,name)?name:null;
        }
        static void Verify(string path) {
            var dir=Path.GetDirectoryName(path);
            var runtime=Child(dir,@"runtime\node.exe");
            if(!File.Exists(runtime) || !File.Exists(Child(dir,@"tools\home.mjs")))throw new IOException("Incomplete home package.");
            // Older preview builds predate the dedicated check.
            var inspect=File.Exists(Child(dir,@"tools\check-build.mjs"));
            var start=new ProcessStartInfo(runtime,inspect?"tools/check-build.mjs":"--check tools/home.mjs"){
                WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true
            };
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables.Remove("NODE_PATH");
            if(inspect){
                using(var app=Process.Start(new ProcessStartInfo(path,"--check"){WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true})){
                    if(!app.WaitForExit(20000)){app.Kill();throw new IOException("Checking the launcher timed out.");}
                    if(app.ExitCode!=0)throw new IOException("Windows could not open this build. Your current version is still selected.");
                }
            }
            using(var process=Process.Start(start)){
                if(!process.WaitForExit(30000)){process.Kill();throw new IOException("Checking the package timed out.");}
                if(process.ExitCode!=0)throw new IOException("The package check failed. The previous version stays installed.");
            }
        }
        // Shell indexing can briefly hold a shortcut open. Keep the existing
        // link intact and retry only sharing, lock and replace errors.
        static void SwitchShortcut(string temp,string menu) {
            if(!File.Exists(menu)){File.Move(temp,menu);return;}
            for(int attempt=0;;attempt++){
                try{File.Replace(temp,menu,null);return;}
                catch(IOException e){
                    int code=e.HResult & 65535;
                    if(attempt>=8||(code!=32&&code!=33&&code!=1175)||!File.Exists(menu)||!File.Exists(temp))throw;
                    System.Threading.Thread.Sleep(50*(attempt+1));
                }
            }
        }
        public static string Activate(string root,string menu,string app) {
            string current=Active(root,menu);
            string next=Path.GetFileName(Path.GetDirectoryName(app));
            if(!Valid(root,next)||!String.Equals(Child(root,Path.Combine(next,App)),app,StringComparison.OrdinalIgnoreCase))
                throw new IOException("Unknown Hub version.");
            Verify(app);
            var record=Child(root,"previous.txt");
            string prior=Previous(root);
            bool changing=current!=null&&current!=next;
            var temp=menu+"."+Guid.NewGuid().ToString("N")+".lnk";
            try{
                Shortcut(app,temp);
                if(changing)File.WriteAllText(record,current);
                try{SwitchShortcut(temp,menu);}
                catch{
                    if(changing){
                        if(prior!=null)File.WriteAllText(record,prior);
                        else File.Delete(record);
                    }
                    throw;
                }
            }finally{if(File.Exists(temp))File.Delete(temp);}
            return app;
        }
        public static string Restore(string root,string menu) {
            var name=Previous(root);
            if(name==null||name==Active(root,menu))throw new IOException("No earlier installation is available.");
            return Activate(root,menu,Child(root,Path.Combine(name,App)));
        }
        static void Login(string app,bool enable){
            var path=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup),Product+".lnk");
            if(enable){
                Shortcut(app,path);
                dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                dynamic link=shell.CreateShortcut(path);
                link.Arguments="--sign-in";
                link.Save();
            }else if(Active(Root,path)!=null)File.Delete(path);
        }
        // Never stop a live home for an automatic update. The launching app
        // owns the desktop mutex until all its windows and processes close.
        static void AfterExit(string previous){
            string settings=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Tugboat Hub");
            if(File.ReadAllText(Path.Combine(settings,"CheckForUpdates"))!="exit")throw new IOException("Automatic installation is off.");
            string file=Assembly.GetExecutingAssembly().Location;
            using(var input=File.OpenRead(file)){
                if(!String.Equals(file,Path.Combine(settings,"Updates",Hash(input)+".exe"),StringComparison.OrdinalIgnoreCase))
                    throw new IOException("The cached installer has changed.");
            }
            using(var guard=new System.Threading.Mutex(false,@"Local\TugboatHubPreviewDesktop")){
                bool entered=false;
                try{
                    try{entered=guard.WaitOne(30000);}catch(System.Threading.AbandonedMutexException){entered=true;}
                    if(!entered||!Valid(Root,previous)||Active(Root,Menu)!=previous)
                        throw new IOException("The selected home has changed or is still running.");
                    var startup=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup),Product+".lnk");
                    var start=Active(Root,startup)==previous;
                    string app=Activate(Root,Menu,Extract(Root));
                    if(start)Login(app,true);
                }finally{if(entered)guard.ReleaseMutex();}
            }
        }
        public static Form Dialog() {
            var existing=Active(Root,Menu);
            var selected=Build.Digest.Substring(0,16);
            var installed=File.Exists(Child(Folder(Root),App));
            var ink=Color.FromArgb(32,63,62);
            var form=new Form { Text="Tugboat Hub setup",Font=new Font("Segoe UI",10),ForeColor=ink,
                ClientSize=new Size(510,455),StartPosition=FormStartPosition.CenterScreen,FormBorderStyle=FormBorderStyle.FixedDialog,
                BackColor=Color.FromArgb(247,246,239),MaximizeBox=false,AutoScaleMode=AutoScaleMode.Dpi };
            var title=new Label{Text=existing==null?"Set up Tugboat Hub":"Manage Tugboat Hub",BackColor=ink,ForeColor=Color.White,
                Font=new Font("Segoe UI",19,FontStyle.Bold),Bounds=new Rectangle(0,0,510,78),Padding=new Padding(22,18,0,0)};
            string version=Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>().InformationalVersion;
            var message=new Label{Bounds=new Rectangle(25,96,459,73),Text="Windows preview  "+version+Environment.NewLine+
                "Open Hub from the Start menu. Everything you need is included. Your saved home stays here across updates."};
            var voice=new CheckBox{Text="Set up local speech when Hub opens",Bounds=new Rectangle(26,170,460,29)};
            var note=new Label{Text="Reuses installed speech files. A first download with reply voices can use 740 MB. The microphone stays off.",Bounds=new Rectangle(47,202,420,52)};
            var startup=new CheckBox{Text="Start my home on this PC when I sign in",Bounds=new Rectangle(26,258,465,31)};
            startup.Checked=Active(Root,Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup),Product+".lnk"))!=null;
            var install=new Button{Text=existing==selected?"Open this version":existing!=null?"Switch to this version":"Install and open",Bounds=new Rectangle(26,305,458,46),
                BackColor=ink,ForeColor=Color.White,FlatStyle=FlatStyle.Flat,Font=new Font("Segoe UI",11,FontStyle.Bold)};
            var prior=Previous(Root);
            var restore=new Button{Text="Restore previous",Bounds=new Rectangle(26,366,167,44),Enabled=prior!=null&&prior!=existing};
            var remove=new Button{Text="Remove version",Bounds=new Rectangle(201,366,162,44),Enabled=installed};
            var cancel=new Button{Text="Close",Bounds=new Rectangle(371,366,113,44),DialogResult=DialogResult.Cancel};
            var help=new Label{Text="Removal keeps your household and downloaded models.",Bounds=new Rectangle(26,419,465,26)};
            form.Controls.AddRange(new Control[]{title,message,voice,note,startup,install,restore,remove,cancel,help});
            if(existing==null&&!installed&&prior==null){
                restore.Visible=remove.Visible=false;
                cancel.Text="Cancel";
                help.Text="No extra software to install.";
                help.SetBounds(26,374,328,42);
                form.ClientSize=new Size(510,430);
            }
            form.CancelButton=cancel;
            EventHandler action=delegate(object sender,EventArgs e){
                if(sender==remove&&MessageBox.Show("Remove only version "+version+"? Your saved home will be kept.",Product,
                    MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK)return;
                form.UseWaitCursor=true;form.Enabled=false;
                try{
                    using(var mutex=System.Threading.Mutex.OpenExisting(@"Local\TugboatHubPreviewDesktop")){
                        throw new IOException("Reopen Hub from Start, select Stop and choose another home, then close Hub and try again.");
                    }
                }catch(System.Threading.WaitHandleCannotBeOpenedException){
                    try{
                        if(sender==remove){
                            if(existing==selected)Login(null,false);
                            Remove(Root,Menu);
                            form.Close();return;
                        }
                        string app=sender==restore?Restore(Root,Menu):Activate(Root,Menu,Extract(Root));
                        Login(app,startup.Checked);
                        var launch=new ProcessStartInfo(app){WorkingDirectory=Path.GetDirectoryName(app),UseShellExecute=true};
                        if(voice.Checked&&sender!=restore)launch.Arguments="--voice";
                        Process.Start(launch);
                        form.Close();
                    }catch(Exception trouble){MessageBox.Show(trouble.Message,Product,MessageBoxButtons.OK,MessageBoxIcon.Warning);}
                }catch(Exception trouble){MessageBox.Show(trouble.Message,Product,MessageBoxButtons.OK,MessageBoxIcon.Warning);}
                finally{if(!form.IsDisposed){form.Enabled=true;form.UseWaitCursor=false;}}
            };
            install.Click+=action;restore.Click+=action;remove.Click+=action;
            return form;
        }
        [STAThread] static void Main(string[] args){
            if(args.Length==1&&args[0]=="--check"){
                try{using(Payload()){} Environment.ExitCode=0;}
                catch{Environment.ExitCode=1;}
                return;
            }
            Application.EnableVisualStyles();
            try{
                if(!Environment.Is64BitOperatingSystem)throw new Exception("This preview requires 64-bit Windows.");
                bool first;
                using(var mutex=new System.Threading.Mutex(true,@"Local\TugboatHubPreviewSetup",out first)){
                    if(!first)throw new IOException("Hub setup is already open.");
                    if(args.Length==2&&args[0]=="--after-exit"){AfterExit(args[1]);return;}
                    Application.Run(Dialog());
                }
            }catch(Exception e){ MessageBox.Show(e.Message,Product,MessageBoxButtons.OK,MessageBoxIcon.Warning); }
        }
    }
}
