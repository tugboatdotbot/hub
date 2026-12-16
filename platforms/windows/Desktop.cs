using System;
using System.IO;
using System.Text;
using System.Diagnostics;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace Tugboat {
    public sealed partial class HomeWindow {
        readonly NotifyIcon tray=new NotifyIcon();
        readonly ContextMenuStrip trayMenu=new ContextMenuStrip();
        readonly Button backup=new Button();
        readonly string savedFile=Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"),"Tugboat Hub","Home","household.sqlite3");
        bool temporary,quitting,backingUp,explained;

        void ConfigureTray(){
            tray.Icon=Icon??SystemIcons.Application;
            tray.Text="Tugboat Hub · Home running";
            tray.DoubleClick+=delegate{Reveal();};
            trayMenu.Items.Add("Open Hub",null,delegate{if(running)Open();else Reveal();});
            trayMenu.Items.Add("Manage home",null,delegate{Reveal();});
            trayMenu.Items.Add("Stop Hub and exit",null,delegate{
                Reveal();
                if(working||backingUp){
                    MessageBox.Show(this,"Wait for the current operation to finish or cancel the download.",Text);
                    return;
                }
                if(MessageBox.Show(this,"Stop your home and disconnect its screens? Open Hub from Start to run it again.",
                    "Stop Hub",MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK)return;
                quitting=true;Close();
            });
            tray.ContextMenuStrip=trayMenu;
        }
        void ToTray(bool explain){
            tray.Visible=true;
            Hide();
            if(explain&&!explained){
                explained=true;
                tray.ShowBalloonTip(5000,"Your home is still running","Open Tugboat Hub from Start to manage it or stop it.",ToolTipIcon.Info);
            }
        }
        void Reveal(){
            Show();
            if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
            Activate();
        }

        // The private helper returns the code via a pipe. Neither the file
        // path nor the recovery code is an argument, URL or log message.
        public static string Transfer(string folder,bool save,string path,string key){
            var start=new ProcessStartInfo(Path.Combine(folder,"runtime","node.exe"),
                "tools/transfer.mjs desktop "+(save?"save":"restore")){
                WorkingDirectory=folder,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardInput=true,RedirectStandardError=true,RedirectStandardOutput=true
            };
            foreach(string name in new[]{"NODE_OPTIONS","NODE_PATH","NODE_EXTRA_CA_CERTS","NODE_REPL_HISTORY","NODE_TLS_REJECT_UNAUTHORIZED"})
                start.EnvironmentVariables.Remove(name);
            using(var job=Process.Start(start)){
                var errors=job.StandardError.ReadToEndAsync();
                var output=job.StandardOutput.ReadToEndAsync();
                byte[] bytes=Encoding.UTF8.GetBytes(path+"\n"+key+"\n");
                using(var input=job.StandardInput.BaseStream)input.Write(bytes,0,bytes.Length);
                if(!job.WaitForExit(120000)){
                    job.Kill();throw new IOException("This is taking too long. Check the destination and try again.");
                }
                string response=output.Result.Trim();
                if(job.ExitCode!=0)throw new IOException(errors.Result.Trim());
                if(save?!System.Text.RegularExpressions.Regex.IsMatch(response,"^[a-f0-9]{4}(-[a-f0-9]{4}){7}$"):response!="RESTORED")
                    throw new IOException("Hub could not verify this operation. Keep your previous backup.");
                return response;
            }
        }
        string CodeDialog(string generated){
            bool save=generated!=null;
            using(var dialog=new Form{Text=save?"Save your recovery code":"Restore a PC backup",Font=Font,
                BackColor=BackColor,ForeColor=ForeColor,ClientSize=new Size(504,228),MaximizeBox=false,MinimizeBox=false,
                FormBorderStyle=FormBorderStyle.FixedDialog,StartPosition=FormStartPosition.CenterParent}){
                var help=new Label{Bounds=new Rectangle(22,18,460,82),Text=save?
                    "Keep this code separate from the encrypted backup. You need both to restore your home. You won’t see this code again.":
                    "Use only your own PC backup. Enter its recovery code. Keep the original computer’s home stopped during a move."};
                var code=new TextBox{Bounds=new Rectangle(22,100,460,38),Text=generated??"",ReadOnly=save,
                    Font=new Font("Consolas",12),UseSystemPasswordChar=!save,MaxLength=80};
                var ok=new Button{Bounds=new Rectangle(244,155,238,49),Text=save?"I saved the code":"Restore home",DialogResult=DialogResult.OK};
                var cancel=new Button{Bounds=new Rectangle(22,155,200,49),Text="Cancel",DialogResult=DialogResult.Cancel,Visible=!save};
                dialog.Controls.AddRange(new Control[]{help,code,ok,cancel});
                if(!save){dialog.CancelButton=cancel;dialog.AcceptButton=ok;}
                return dialog.ShowDialog(this)==DialogResult.OK?code.Text.Trim():null;
            }
        }
        async void TransferHome(){
            if(working||temporary||backingUp)return;
            bool save=File.Exists(savedFile),resume=running;
            string key=null,path;
            using(FileDialog choose=save?(FileDialog)new SaveFileDialog{FileName="Hub PC "+DateTime.Now.ToString("yyyy-MM-dd HHmm")+".tugboat"}:new OpenFileDialog()){
                choose.Title=save?"Save a new encrypted backup":"Choose your PC backup";
                choose.DefaultExt="tugboat";choose.Filter="Tugboat Hub backups (*.tugboat)|*.tugboat";
                if(choose.ShowDialog(this)!=DialogResult.OK)return;
                path=choose.FileName;
            }
            if(save&&File.Exists(path)){MessageBox.Show(this,"Choose a new name to preserve your existing backup.",Text);return;}
            if(!save){
                key=CodeDialog(null);
                if(String.IsNullOrEmpty(key))return;
            }
            if(resume&&MessageBox.Show(this,"Briefly pause Hub to make the backup? It will restart automatically. Linked screens can reconnect.",
                Text,MessageBoxButtons.OKCancel,MessageBoxIcon.Question)!=DialogResult.OK)return;
            backingUp=true;Enabled=false;UseWaitCursor=true;
            string result=null,error=null;
            try{
                if(resume)Stop();
                state.Text=save?"Saving an encrypted copy…":"Checking your backup…";
                result=await Task.Run(()=>Transfer(folder,save,path,key));
            }catch(Exception e){error=e.Message;}
            finally{backingUp=false;UseWaitCursor=false;Enabled=true;}
            Stop();
            if(resume)Run(false,false,false);
            if(error!=null){MessageBox.Show(this,error,"Backup or restore failed",MessageBoxButtons.OK,MessageBoxIcon.Warning);return;}
            if(save)CodeDialog(result);
            else state.Text="Your home is ready. Open it to check your lists. Pair screens again if the address changed.";
        }
    }
}
