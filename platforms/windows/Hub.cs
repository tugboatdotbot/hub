// Build with the Windows .NET Framework compiler. No global Node installation.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;

namespace Tugboat {
    // The desktop shortcut always launches the same home, including at sign-in.
    // Keep these local choices outside the application and the exported database.
    public sealed class HomeChoices {
        public readonly bool Linked;
        public readonly bool Offline;
        HomeChoices(bool linked,bool offline){Linked=linked; Offline=offline;}
        static readonly string home=Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"),"Tugboat Hub","Home");
        static readonly string file=Path.Combine(home,"windows-launch.txt");
        public static HomeChoices Load(){
            if(!File.Exists(Path.Combine(home,"household.sqlite3")))return new HomeChoices(false,false);
            try{
                switch(File.ReadAllText(file)){
                    case "computer": return new HomeChoices(false,false);
                    case "computer-offline": return new HomeChoices(false,true);
                    case "linked": return new HomeChoices(true,false);
                    case "linked-offline": return new HomeChoices(true,true);
                }
            }catch(FileNotFoundException){return new HomeChoices(false,false);}
            catch(IOException){}
            catch(UnauthorizedAccessException){}
            // An unreadable preference must never turn on either kind of network use.
            return new HomeChoices(false,true);
        }
        internal static void Save(bool linked,bool offline){
            string value=(linked?"linked":"computer")+(offline?"-offline":"");
            string tmp=file+"."+Guid.NewGuid().ToString("N");
            try{
                // A file watcher can briefly hold the prior settings open.
                // Keep the previous complete file until the atomic swap succeeds.
                bool written=false;
                for(int attempt=0;;attempt++){
                    try{
                        bool exists=File.Exists(file);
                        if(exists&&File.ReadAllText(file)==value)return;
                        if(!written||!File.Exists(tmp)){
                            written=false;
                            File.WriteAllText(tmp,value);
                            written=true;
                        }
                        if(exists)File.Replace(tmp,file,null);
                        else File.Move(tmp,file);
                        return;
                    }catch(IOException){
                        if(attempt>=5)throw;
                        Thread.Sleep(40<<attempt);
                    }
                }
            }finally{if(File.Exists(tmp))File.Delete(tmp);}
        }
    }

    public sealed class Host : IDisposable {
        private Process child;
        private string ready;
        private string problem;
        public bool Alive { get { return child != null && !child.HasExited; } }

        public string Start(string folder, bool sample, bool wifi, bool offline) {
            if (Alive) throw new InvalidOperationException("A home is already running.");
            if (sample && wifi) throw new InvalidOperationException("Sample homes stay on this PC.");
            var start = new ProcessStartInfo {
                FileName = Path.Combine(folder, "runtime", "node.exe"),
                Arguments = "tools/home.mjs --managed" + (sample ? " --demo" : "") +
                    (wifi ? " --lan" : "") + (offline ? " --offline" : ""),
                WorkingDirectory = folder, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            foreach(string name in new[]{"NODE_OPTIONS","NODE_PATH","NODE_EXTRA_CA_CERTS","NODE_REPL_HISTORY","NODE_TLS_REJECT_UNAUTHORIZED"})
                start.EnvironmentVariables.Remove(name);
            foreach(string key in new[]{"HUB_WHISPER_MODEL","HUB_WHISPER_BIN","CREW_TOOLS_DIR","TUGBOAT_MODEL_DIR"})
                start.EnvironmentVariables.Remove(key);
            start.EnvironmentVariables["HUB_VOICE"]="local";
            string marker=Path.Combine(start.EnvironmentVariables["LOCALAPPDATA"],"Tugboat Hub","Home","from-meadow");
            string value = start.EnvironmentVariables["HUB_HOME_PORT"] ?? (File.Exists(marker)?"8480":"8840");
            int port;
            if (!int.TryParse(value,out port) || port<1024 || port>65532) throw new Exception("Check the home port.");
            string expected = "http://127.0.0.1:"+(port+(sample ? 2 : 0))+"/hub";
            ready = null;
            problem = null;
            child = new Process { StartInfo=start, EnableRaisingEvents=true };
            using (var result=new ManualResetEventSlim()) {
                DataReceivedEventHandler output = delegate(object o, DataReceivedEventArgs e) {
                    if (e.Data=="HUB_READY "+expected) { ready=expected; result.Set(); }
                };
                DataReceivedEventHandler error = delegate(object o, DataReceivedEventArgs e) {
                    if (e.Data=="HUB_IN_USE") problem="Your saved home is already open. Use the other Hub window, or close it first.";
                    if (e.Data=="HUB_PORT_BUSY") problem="This home’s address is busy. Close any earlier copy and try again.";
                };
                EventHandler exited = delegate {result.Set();};
                child.OutputDataReceived+=output;
                child.ErrorDataReceived+=error;
                child.Exited+=exited;
                try {
                    child.Start();
                    child.BeginErrorReadLine();
                    child.BeginOutputReadLine();
                    result.Wait(TimeSpan.FromSeconds(25));
                    // Drain any startup diagnostic before detaching the error handler.
                    if (child.HasExited) child.WaitForExit();
                } finally {
                    child.OutputDataReceived-=output;
                    child.ErrorDataReceived-=error;
                    child.Exited-=exited;
                }
            }
            if (!Alive || ready==null) {
                if (!Alive)child.WaitForExit();
                Dispose();
                throw new Exception(problem ?? "The home could not start. Check the installation and available disk space.");
            }
            if(!sample){
                try{HomeChoices.Save(wifi,offline);}
                catch(Exception e){
                    Dispose();
                    throw new IOException("Could not save the startup choices. Check the home folder before restarting. "+e.Message);
                }
            }
            return ready;
        }

        public void Dispose() {
            if (child==null)return;
            try {
                if (!child.HasExited) {
                    try { child.StandardInput.Close(); } catch(IOException) {}
                    if (!child.WaitForExit(6000))child.Kill();
                }
            } catch(InvalidOperationException) {} finally {child.Dispose(); child=null;}
        }
    }

    // Background jobs use this build's private Node runtime. No input
    // comes from a browser or household member on a linked screen.
    public static class PackageTools {
        public static string Run(string folder,string arguments,Action<string> status,CancellationToken token) {
            var start=new ProcessStartInfo(Path.Combine(folder,"runtime","node.exe"),arguments){
                WorkingDirectory=folder,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardOutput=true,RedirectStandardError=true,RedirectStandardInput=true
            };
            start.EnvironmentVariables["HUB_SETUP_PIPE"]="1";
            start.StandardOutputEncoding=new System.Text.UTF8Encoding(false);
            foreach(string key in new[]{"NODE_OPTIONS","NODE_PATH","NODE_TLS_REJECT_UNAUTHORIZED",
                "HUB_WHISPER_MODEL","HUB_WHISPER_BIN","CREW_TOOLS_DIR","TUGBOAT_MODEL_DIR"})
                start.EnvironmentVariables.Remove(key);
            using(var job=Process.Start(start))
            using(token.Register(delegate{try{job.StandardInput.Close();}catch(IOException){}catch(InvalidOperationException){}})){
                var errors=job.StandardError.ReadToEndAsync();
                string last=null;
                string line;
                while((line=job.StandardOutput.ReadLine())!=null){
                    last=line;
                    if(status!=null)status(line);
                }
                job.WaitForExit();
                token.ThrowIfCancellationRequested();
                if(job.ExitCode!=0)throw new IOException(errors.Result.Trim());
                return last??"";
            }
        }
        // Verify the signed manifest in Node first, then check the cached bytes
        // and Windows' trust result again before offering a setup executable.
        public static string VerifyUpdate(string digest) {
            if(!System.Text.RegularExpressions.Regex.IsMatch(digest,@"\A[0-9a-f]{64}\z"))throw new IOException("Invalid update.");
            var file=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Tugboat Hub","Updates",digest+".exe");
            using(var stream=File.OpenRead(file))
            using(var sha=System.Security.Cryptography.SHA256.Create()){
                string actual=BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
                if(actual!=digest)throw new IOException("The downloaded update has changed.");
                var start=new ProcessStartInfo(Path.Combine(Environment.SystemDirectory,@"WindowsPowerShell\v1.0\powershell.exe"),
                    "-NoProfile -NonInteractive -Command \"if ((Get-AuthenticodeSignature -LiteralPath $env:HUB_CHECK_PACKAGE).Status -ne 'Valid') {exit 1}\""){
                    UseShellExecute=false,CreateNoWindow=true};
                start.EnvironmentVariables["HUB_CHECK_PACKAGE"]=file;
                using(var verify=Process.Start(start)){
                    if(!verify.WaitForExit(30000)){verify.Kill();throw new IOException("Windows could not verify the update.");}
                    if(verify.ExitCode!=0)throw new IOException("Windows could not verify the publisher.");
                }
            }
            return file;
        }
    }

    public sealed partial class HomeWindow : Form {
        readonly Host server=new Host();
        readonly CheckBox wifi=new CheckBox();
        readonly CheckBox offline=new CheckBox();
        readonly Label state=new Label();
        readonly Button home=new Button(), sample=new Button(), stop=new Button();
        readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer();
        readonly Color ink=Color.FromArgb(32,63,62), soft=Color.FromArgb(226,233,222);
        string url;
        bool running;

        readonly string folder;
        readonly System.Windows.Forms.Timer updateClock=new System.Windows.Forms.Timer{Interval=24*60*60*1000};
        readonly Button voice=new Button(), update=new Button();
        readonly CheckBox automatic=new CheckBox(), onExit=new CheckBox();
        readonly string optIn=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Tugboat Hub","CheckForUpdates");
        bool working,manualSetup,loadingOptions;
        void UpdateChoices(){
            if(loadingOptions)return;
            loadingOptions=true;
            try{
                if(!automatic.Checked)onExit.Checked=false;
                onExit.Enabled=automatic.Checked;
                if(automatic.Checked){
                    Directory.CreateDirectory(Path.GetDirectoryName(optIn));
                    File.WriteAllText(optIn,onExit.Checked?"exit":"yes");
                }else if(File.Exists(optIn))File.Delete(optIn);
            }catch(Exception){
                automatic.Checked=onExit.Checked=onExit.Enabled=false;
                MessageBox.Show(this,"Could not save update choices. Check file access and try again.",Text);
            }finally{loadingOptions=false;}
        }
        internal static bool CanApplyOnExit(bool enabled,bool install,bool manual,bool sample,string file,DateTime expires){
            return enabled&&install&&!manual&&!sample&&file!=null&&DateTime.UtcNow<expires;
        }
        void InstallAfterExit(){
            if(!CanApplyOnExit(automatic.Checked,onExit.Checked,manualSetup,temporary,pending,pendingUntil))return;
            try{
                string previous=new DirectoryInfo(folder).Name;
                if(!System.Text.RegularExpressions.Regex.IsMatch(previous,@"\A[a-f0-9]{16}\z"))return;
                using(var locked=File.OpenRead(pending)){
                    string file=PackageTools.VerifyUpdate(Path.GetFileNameWithoutExtension(pending));
                    if(DateTime.UtcNow>=pendingUntil)return;
                    Process.Start(new ProcessStartInfo(file,"--after-exit "+previous){UseShellExecute=false,CreateNoWindow=true});
                }
            }catch(Exception){MessageBox.Show(this,"Update unavailable. Your current version is unchanged.",Text);}
        }
        CancellationTokenSource transfer;
        string pending;
        DateTime pendingUntil;
        void ClearPending(){
            pending=null;
            update.Text="Check updates";
        }
        internal static Form VoicePicker() {
            var picker=new Form {
                Text="Local voice",Font=new Font("Segoe UI",10),ClientSize=new Size(482,414),
                FormBorderStyle=FormBorderStyle.FixedDialog,StartPosition=FormStartPosition.CenterParent,
                MinimizeBox=false,MaximizeBox=false,ShowInTaskbar=false,AutoScaleMode=AutoScaleMode.Font
            };
            var intro=new Label {Text="This PC recognizes English for your home and linked screens. Automatic prefers Fast English, uses Standard if only that pack works, or installs Fast English if needed. Setup also adds two reply voices (248 MB). The microphone stays off.",
                Bounds=new Rectangle(22,18,438,108)};
            var auto=new Button {Text="Automatic   ·   Choose at startup",Bounds=new Rectangle(22,132,438,48),DialogResult=DialogResult.OK};
            var fast=new Button {Text="Fast English   ·   Base English   ·   148 MB",Bounds=new Rectangle(22,187,438,48),DialogResult=DialogResult.Yes};
            var small=new Button {Text="Standard   ·   Whisper Small   ·   488 MB",Bounds=new Rectangle(22,242,438,48),DialogResult=DialogResult.No};
            var repair=new Button {Text="Repair current choice (Standard on first use)",Bounds=new Rectangle(22,297,438,48),DialogResult=DialogResult.Retry};
            var cancel=new Button {Text="Cancel",Bounds=new Rectangle(336,357,124,40),DialogResult=DialogResult.Cancel};
            picker.Controls.AddRange(new Control[]{intro,auto,fast,small,repair,cancel});
            picker.CancelButton=cancel;
            return picker;
        }
        void SetupVoice() {
            if(working||running)return;
            using(var picker=VoicePicker()){
                var result=picker.ShowDialog(this);
                if(result==DialogResult.OK)Work(true," --model auto");
                if(result==DialogResult.Yes)Work(true," --model base.en");
                if(result==DialogResult.No)Work(true," --model small");
                if(result==DialogResult.Retry)Work(true);
            }
        }
        async void Work(bool speech,string modelOption="") {
            if(working||backingUp||(speech&&running))return;
            working=true;
            backup.Enabled=false; stop.Enabled=false;
            transfer=new CancellationTokenSource();
            voice.Text="Cancel";
            voice.Enabled=true;
            home.Enabled=sample.Enabled=update.Enabled=automatic.Enabled=onExit.Enabled=false;
            state.Text=speech?"Checking local voice…":"Checking for a signed update…";
            try{
                var progress=new Progress<string>(line=>{if(working&&!IsDisposed)state.Text=line;});
                string result=await System.Threading.Tasks.Task.Run(()=>PackageTools.Run(folder,
                    speech?"tools/voice.mjs install"+modelOption:"tools/update.mjs",line=>((IProgress<string>)progress).Report(line),transfer.Token));
                if(speech){
                    state.Text="Setting up natural replies…";
                    try{
                        await System.Threading.Tasks.Task.Run(()=>PackageTools.Run(folder,"tools/setup-replies.mjs",null,transfer.Token));
                        state.Text="Voice ready. Start your home and open More to check recognition and choose a reply voice.";
                    }catch(IOException){state.Text="Recognition ready. Retry voice setup to add natural replies.";}
                    voice.Text="Set up or repair voice";
                }
                else if(result.StartsWith("READY ")){
                    string[] parts=result.Split(' ');
                    pending=PackageTools.VerifyUpdate(parts[2]);
                    pendingUntil=DateTimeOffset.FromUnixTimeMilliseconds(long.Parse(parts[3])).UtcDateTime;
                    update.Text="Install update";
                    state.Text="Version "+parts[1]+" is ready. "+(onExit.Checked?"It will install when you exit Hub.":"Choose Install update to switch.");
                    if(tray.Visible&&!Visible)tray.ShowBalloonTip(5000,"Hub update ready",onExit.Checked?"Installs when you exit Hub.":"Open Hub to install when convenient.",ToolTipIcon.Info);
                }else state.Text="You have the latest version.";
            }catch(OperationCanceledException){state.Text="Canceled. No partial file was installed.";}
            catch(Exception trouble){
                state.Text=speech?"Voice setup stopped. You can still type.":"No update installed. Your current version is unchanged.";
                if(speech)MessageBox.Show(this,trouble.Message+"\n\nCheck your internet connection or retry later.",Text,MessageBoxButtons.OK,MessageBoxIcon.Warning);
            }finally{
                transfer.Dispose();transfer=null;working=false;
                if(!IsDisposed){
                    voice.Text="Set up or repair voice";
                    home.Enabled=sample.Enabled=update.Enabled=automatic.Enabled=stop.Enabled=true;
                    voice.Enabled=!running;
                    backup.Enabled=!temporary;
                    onExit.Enabled=automatic.Checked&&!temporary;
                    if(running&&pending==null)state.Text+=Environment.NewLine+"Your saved home is still running.";
                }
            }
        }
        void CheckUpdate() {
            if(pending==null||DateTime.UtcNow>=pendingUntil){ClearPending();Work(false);return;}
            try{
                if(running&&MessageBox.Show(this,"Install this update now? Hub will stop and linked screens will disconnect until you reopen the home.","Update Hub",MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK)return;
                using(var locked=File.OpenRead(pending)){
                    var file=PackageTools.VerifyUpdate(Path.GetFileNameWithoutExtension(pending));
                    if(DateTime.UtcNow>=pendingUntil)throw new IOException("Check for updates again.");
                    bool resume=running;
                    if(resume)Stop();
                    try{Process.Start(new ProcessStartInfo(file){UseShellExecute=true});manualSetup=true;}
                    catch{if(resume)Run(false,false,false);throw;}
                }
                Close();
            }catch(Exception e){ClearPending();MessageBox.Show(this,e.Message,Text);}
        }
        void Options(){
            bool channel=File.Exists(Path.Combine(folder,"runtime","hub-channel.json"));
            Style(voice,26,380,channel?218:450,false);
            voice.Text="Set up or repair voice";
            voice.Click+=delegate{if(working){transfer.Cancel();voice.Enabled=false;state.Text="Canceling…";}else SetupVoice();};
            Style(update,258,380,218,false);
            update.Text="Check updates";
            update.Visible=channel;
            update.Click+=delegate{CheckUpdate();};
            automatic.Text="Check and download at startup and daily";
            onExit.Text="Install verified updates when I exit Hub";
            onExit.Bounds=new Rectangle(45,466,430,30);
            onExit.Visible=channel;
            updateClock.Tick+=delegate{
                if(pending!=null&&DateTime.UtcNow>=pendingUntil)ClearPending();
                if(automatic.Checked&&!temporary&&!working&&!backingUp&&pending==null)Work(false);
            };
            if(channel)updateClock.Start();
            automatic.Bounds=new Rectangle(26,436,455,30);
            automatic.Visible=channel;
            try{
                if(channel&&File.Exists(optIn)){
                    var choice=File.ReadAllText(optIn);
                    automatic.Checked=choice=="yes"||choice=="exit";
                    onExit.Checked=choice=="exit";
                }
            }catch(IOException){}catch(UnauthorizedAccessException){}
            onExit.Enabled=automatic.Checked;
            automatic.CheckedChanged+=delegate{UpdateChoices();};
            onExit.CheckedChanged+=delegate{UpdateChoices();};
            Controls.Add(automatic);Controls.Add(onExit);
            if(File.Exists(Path.Combine(folder,"AppxManifest.xml"))){
                var startup=new LinkLabel{Bounds=new Rectangle(26,498,452,29),Text="Manage sign-in in Windows Startup Apps",LinkColor=ink};
                startup.LinkClicked+=delegate{
                    try{Process.Start(new ProcessStartInfo("ms-settings:startupapps"){UseShellExecute=true});}
                    catch{MessageBox.Show(this,"Open Windows Settings, then Apps and Startup.",Text);}
                };
                Controls.Add(startup);
            }
            Style(backup,26,channel?505:440,450,false);
            backup.Click+=delegate{TransferHome();};
            ClientSize=new Size(502,channel?638:File.Exists(Path.Combine(folder,"AppxManifest.xml"))?598:570);
            Shown+=delegate{
                var args=Environment.GetCommandLineArgs();
                if(Array.IndexOf(args,"--sign-in")>=0 && File.Exists(savedFile)){
                    Run(false,true);
                    if(running&&automatic.Checked)Work(false);
                }
                else if(Array.IndexOf(args,"--voice")>=0)SetupVoice();
                else if(automatic.Checked)Work(false);
            };
        }

        public HomeWindow():this(AppDomain.CurrentDomain.BaseDirectory){}
        internal HomeWindow(string directory){
            folder=directory;
            Text="Tugboat Hub";
            Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            StartPosition=FormStartPosition.CenterScreen;
            BackColor=Color.FromArgb(247,246,239);
            ForeColor=ink;
            Font=new Font("Segoe UI",10);
            FormBorderStyle=FormBorderStyle.FixedSingle;
            MaximizeBox=false;
            AutoScaleDimensions=new SizeF(96,96);
            AutoScaleMode=AutoScaleMode.Dpi;
            ClientSize=new Size(502,440);
            var band=new Panel {BackColor=ink,Bounds=new Rectangle(0,0,502,104)};
            Controls.Add(band);
            band.Controls.Add(new Label{Text="Tugboat Hub",Font=new Font("Georgia",23),ForeColor=BackColor,Bounds=new Rectangle(22,12,450,47)});
            var meta=(System.Reflection.AssemblyInformationalVersionAttribute)Attribute.GetCustomAttribute(
                typeof(HomeWindow).Assembly,typeof(System.Reflection.AssemblyInformationalVersionAttribute));
            string source=File.Exists(Path.Combine(folder,"AppxManifest.xml"))?"Microsoft Store updates":
                File.Exists(Path.Combine(folder,"runtime","hub-channel.json"))?"Signed updates":"Local build";
            band.Controls.Add(new Label{Text=(meta==null?"Tugboat Hub":meta.InformationalVersion)+"   ·   "+source,
                ForeColor=Color.FromArgb(248,210,151),Bounds=new Rectangle(26,66,456,30)});
            state.Bounds=new Rectangle(25,122,451,55);
            Controls.Add(state);
            var last=HomeChoices.Load();
            wifi.Checked=last.Linked;
            offline.Checked=last.Offline;
            wifi.Text="Allow encrypted Android screens on home Wi-Fi";
            wifi.Bounds=new Rectangle(26,178,450,30);
            offline.Text="Skip weather and space weather downloads";
            offline.Bounds=new Rectangle(26,210,450,30);
            Controls.AddRange(new Control[]{wifi,offline});
            Style(home,26,258,450,true);
            Style(sample,26,316,450,false);
            Style(stop,26,316,450,false);
            sample.Text="Try a temporary sample home";
            stop.Text="Stop and choose another home";
            Options();
            ConfigureTray();
            var note=new Label{Bounds=new Rectangle(26,ClientSize.Height-63,453,60),Text="Closing this window keeps a saved home running. Reopen from Start or the system tray. A sample ends when you close it."};
            Controls.Add(note);
            home.Click+=delegate{if(running)Open();else Run(false);};
            sample.Click+=delegate{Run(true);};
            stop.Click+=delegate{Stop();};
            timer.Interval=2000;
            timer.Tick+=delegate{
                if(running && !server.Alive){Stop();Reveal();state.Text="Hub stopped unexpectedly. Reopen your saved home to reconnect your screens.";}
            };
            FormClosing+=delegate(object sender,FormClosingEventArgs e){
                if(e.CloseReason!=CloseReason.UserClosing)return;
                if(backingUp){e.Cancel=true;return;}
                if(running&&!temporary&&!quitting){e.Cancel=true;ToTray(true);return;}
                if(working){
                    e.Cancel=true; transfer.Cancel();state.Text="Canceling…";return;
                }
                if(temporary&&MessageBox.Show(this,"End the sample and discard its changes?","Close sample",MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes)e.Cancel=true;
                if(!e.Cancel)InstallAfterExit();
            };
            Disposed+=delegate{updateClock.Dispose();timer.Dispose();server.Dispose();tray.Dispose();trayMenu.Dispose();};
            Stop();
        }

        void Style(Button b,int left,int top,int width,bool primary){
            b.Bounds=new Rectangle(left,top,width,46);
            b.FlatStyle=FlatStyle.Flat;
            b.FlatAppearance.BorderSize=0;
            b.Font=new Font("Segoe UI",11,FontStyle.Bold);
            b.BackColor=primary?ink:soft;
            b.ForeColor=primary?Color.White:ink;
            Controls.Add(b);
        }
        void Stop(){
            timer.Stop();
            server.Dispose();
            running=temporary=false;
            tray.Visible=false;
            home.Text=File.Exists(savedFile)?"Open my saved home":"Create a home on this PC";
            backup.Text=File.Exists(savedFile)?"Back up my home":"Restore a PC backup";
            backup.Enabled=true;
            sample.Visible=true;
            stop.Visible=false;
            voice.Enabled=update.Enabled=automatic.Enabled=true;
            onExit.Enabled=automatic.Checked;
            wifi.Enabled=offline.Enabled=true;
            state.Text="Start a new home or resume where you left off. The sample household is separate and resets when you stop it.";
        }
        void Open(){
            try { Process.Start(new ProcessStartInfo(url){UseShellExecute=true}); }
            catch(Exception){MessageBox.Show(this,"Open "+url+" in your browser.",Text);}
        }
        void Run(bool demo,bool quiet=false,bool openBrowser=true){
            if (!demo && wifi.Checked && !HomeChoices.Load().Linked && MessageBox.Show(this,
                "Allow encrypted Android screens each time this home starts, including at sign-in?\n\nPair in More → Access → Link a screen. To turn this off, stop Hub, uncheck the Wi-Fi option and reopen your saved home.",
                Text,MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes)return;
            Enabled=false;
            UseWaitCursor=true;
            state.Text="Opening your home…"; state.Refresh();
            try {
                string local=Environment.GetEnvironmentVariable("LOCALAPPDATA");
                if(!demo && File.Exists(Path.Combine(local,"Meadow","os","meadow.sqlite3")) &&
                    !File.Exists(Path.Combine(local,"Tugboat Hub","Home","household.sqlite3"))){
                    if(MessageBox.Show(this,"Import your Meadow household? Stop the previous host first. Hub will check a copy and keep the original. Older screens need pairing again.",Text,
                        MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes){Stop();return;}
                    PackageTools.Run(folder,"tools/home-data.mjs import-meadow",null,CancellationToken.None);
                }
                url=server.Start(folder,demo,!demo&&wifi.Checked,offline.Checked);
                running=true;
                temporary=demo;
                backup.Enabled=!demo;
                if(!demo)backup.Text="Back up my home";
                state.Text=(demo?"Sample home":wifi.Checked?"Saved home · Use More → Access to link a screen":"Saved home · This computer only")+
                    Environment.NewLine+url;
                home.Text="Open Hub in my browser";
                sample.Visible=false;
                stop.Visible=true;
                voice.Enabled=false;
                update.Enabled=automatic.Enabled=!demo;
                onExit.Enabled=automatic.Checked&&!demo;
                wifi.Enabled=offline.Enabled=false;
                timer.Start();
                tray.Visible=!demo;
                if(quiet)ToTray(false);else if(openBrowser)Open();
            } catch(Exception e) {Stop();MessageBox.Show(e.Message,Text,MessageBoxButtons.OK,MessageBoxIcon.Warning);}
            finally {Enabled=true;UseWaitCursor=false;}
        }
        [STAThread] public static void Main(){
            if(Array.IndexOf(Environment.GetCommandLineArgs(),"--check")>=0){
                try{using(var window=new HomeWindow()){} Environment.ExitCode=0;}
                catch{Environment.ExitCode=1;}
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool first;
            using(var single=new Mutex(true,@"Local\TugboatHubPreviewDesktop",out first)){
                using(var show=new EventWaitHandle(false,EventResetMode.AutoReset,@"Local\TugboatHubPreviewShow")){
                    if(!first){show.Set();return;}
                    using(var window=new HomeWindow()){
                        var signal=new System.Windows.Forms.Timer{Interval=350};
                        signal.Tick+=delegate{if(show.WaitOne(0))window.Reveal();};
                        signal.Start();
                        try{Application.Run(window);}finally{signal.Dispose();single.ReleaseMutex();}
                    }
                }
            }
        }
    }
}
