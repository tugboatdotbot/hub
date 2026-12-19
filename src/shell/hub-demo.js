// Desktop demos use the installed shell and local voice, but a separate
// endpoint, temporary database and credentials. No mode flag is persisted.
export function setupDesktopDemo(wall,occupied){
  const page=window.HUB_DESKTOP;
  if(!page)return;
  const $=id=>document.getElementById(id);
  const button=$("desktop-demo"),note=$("demo-note");
  const announce=text=>{note.hidden=false;note.textContent=text;};
  const demo=page.mode==="demo";
  let leaving=false;
  if(window.HUB_PC_DEMO){
    document.title=demo?"Demo · Tugboat Hub":"Lee’s demo phone · Tugboat Hub";
    $("sample-label").textContent=demo?"Demo · Sample home":"Demo · Lee’s phone";
    $("identity").textContent=$("sample-label").textContent;
    // Never open settings, catalog, a legacy launcher or the saved PC wall
    // from a demo. The sample phone only has its role within this session.
    for(const link of document.querySelectorAll("#tools a,#starSetup a,#setup a")){
      link.hidden=true;
      link.removeAttribute("href");
    }
    if(!demo)return;
    button.querySelector("span").textContent="Exit demo";
    $("demo-hint").textContent="Return to your saved home";
    announce("Only sample data appears here. Exiting or reloading clears the demo.");
    const phone=document.createElement("a");
    phone.id="demo-phone";
    phone.href=page.phonePath+"#jobs";
    phone.target="_blank";
    phone.rel="noopener";
    phone.textContent="Try Lee’s phone";
    const hint=document.createElement("small");
    hint.textContent="Claim a task in a new tab";
    phone.append(hint);
    phone.setAttribute("aria-label","Try Lee’s phone");
    button.after(phone);
  }
  button.hidden=false;
  button.setAttribute("aria-label",demo?"Exit demo":"Enter demo");
  const finish=()=>fetch("/demo/exit",{method:"POST",headers:{"X-Meadow-Token":window.MEADOW_TOKEN},
    keepalive:true,redirect:"error",signal:AbortSignal.timeout(2000)}).catch(()=>{});
  if(demo){
    window.addEventListener("pagehide",()=>{if(!leaving)void finish();});
    window.addEventListener("pageshow",e=>{if(e.persisted)location.reload();});
  }
  button.onclick=async()=>{
    if(leaving)return;
    if(wall.hasDraft())return announce("Finish or clear your draft before switching. Nothing has been sent.");
    if(occupied()||document.querySelector("dialog[open]"))return announce("Wait for the current request to finish, then try again.");
    if($("wake").getAttribute("aria-pressed")==="true"||$("speak").getAttribute("aria-pressed")==="true"||window.hubVoice?.busy?.())
      return announce("Stop listening or finish speaking before switching.");
    leaving=true;
    if(demo){
      document.body.dataset.leavingDemo="true";
      await finish();
    }
    location.replace(demo?"/hub":"/demo/hub");
  };
}
