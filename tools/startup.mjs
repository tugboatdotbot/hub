// Optional Windows setup from the extracted Hub folder. Boot credentials
// are handled only in Windows Task Scheduler, never in this program.
import {spawnSync} from "node:child_process";
import {existsSync,mkdirSync,writeFileSync} from "node:fs";
import {join,win32} from "node:path";
import {fileURLToPath} from "node:url";
import {hubDir} from "./home-data.mjs";
import {status,stopHost} from "./host.mjs";

const title="Tugboat Hub";
const escape=s=>s.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
export function taskXml({folder,sid,boot,linked}){
  if(!/^[A-Za-z]:\\/.test(folder)||/["%\u0000-\u001f]/.test(folder)||!/^S-1-(?:\d+-){1,13}\d+$/.test(sid))
    throw Error("Choose a permanent local folder and a Windows user account.");
  const trigger=boot?"<BootTrigger><Delay>PT30S</Delay></BootTrigger>":
    "<LogonTrigger><UserId>"+sid+"</UserId></LogonTrigger>";
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Run Tugboat Hub ${linked?"with linked screens on trusted home Wi-Fi":"only on this computer"}.</Description></RegistrationInfo>
  <Triggers>${trigger}</Triggers>
  <Principals><Principal id="HomeUser">
    <UserId>${sid}</UserId>
    <LogonType>${boot?"Password":"InteractiveToken"}</LogonType>
    <RunLevel>LeastPrivilege</RunLevel>
  </Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure><Interval>PT1M</Interval><Count>3</Count></RestartOnFailure>
  </Settings>
  <Actions Context="HomeUser"><Exec>
    <Command>${escape(win32.join(folder,"runtime","node.exe"))}</Command>
    <Arguments>tools/host.mjs run${linked?" --lan":""}</Arguments>
    <WorkingDirectory>${escape(folder)}</WorkingDirectory>
  </Exec></Actions>
</Task>
`;
}

function windows(program,args){
  return spawnSync(join(process.env.SystemRoot,"System32",program),args,{
    encoding:"utf8",windowsHide:true,stdio:["ignore","pipe","pipe"],timeout:30000,
  });
}

export async function backgroundMenu(ask){
  console.log("\n"+status());
  console.log("\n1  Start on Windows sign-in\n2  Prepare startup before sign-in\n3  Stop the background home until next startup\nQ  Return");
  const mode=(await ask("Choose 1, 2, 3 or Q: "))?.trim();
  if(mode==="3"){console.log(await stopHost());return;}
  if(!["1","2"].includes(mode))return;
  const boot=mode==="2";
  const folder=win32.resolve(fileURLToPath(new URL("../",import.meta.url)));
  if(process.platform!=="win32"||!existsSync(join(folder,"runtime","node.exe"))||
    !existsSync(join(folder,"Open Tugboat Hub.cmd")))throw Error("Use the extracted Windows x64 ZIP for automatic startup.");
  console.log("Keep this folder in a permanent location: "+folder);
  console.log("Stop other Hub windows first. Choose linked screens only on a trusted network. Use the Android app for encrypted links.");
  const access=(await ask("1 for this PC only, 2 to allow linked screens, Q to cancel: "))?.trim();
  if(access!=="1"&&access!=="2")return;
  const linked=access==="2";
  const answer=windows("whoami.exe",["/user","/fo","csv","/nh"]);
  const sid=answer.stdout?.match(/"(S-1-[\d-]+)"\s*$/m)?.[1];
  if(answer.status!==0||!sid)throw Error("Windows could not identify the current user.");
  const settings=join(hubDir,"Host");
  mkdirSync(settings,{recursive:true});
  const file=join(settings,boot?"Tugboat Hub.xml":"Tugboat Hub sign-in.xml");
  writeFileSync(file,"\uFEFF"+taskXml({folder,sid,boot,linked}),{encoding:"utf16le"});
  if(boot){
    console.log("Prepared: "+file+"\nNothing has been registered yet.");
    console.log("As a Windows administrator open Task Scheduler > Import Task and select that file.");
    console.log("Use this same account. Keep Run whether user is logged on or not. Enter your password only in Windows.");
    console.log("Choose Run in Task Scheduler to start now. Check the tablet after the next reboot before signing in.");
  }else{
    if((await ask("Register and start this Windows sign-in task now? Enter YES to confirm: "))?.trim()!=="YES")return;
    const result=windows("schtasks.exe",["/Create","/TN",title,"/XML",file]);
    if(result.status!==0)throw Error("Task not registered. Check permissions or an existing Tugboat Hub task in Task Scheduler. File: "+file);
    if(windows("schtasks.exe",["/Run","/TN",title]).status!==0)throw Error("Task registered. Open Task Scheduler and choose Run.");
    console.log("Windows accepted the start request. Check the status with option 7.");
  }
  console.log("To turn startup off, disable Tugboat Hub in Task Scheduler, then choose 7 and 3 here.");
}
