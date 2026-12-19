// Use the same small scene and sun as the original wall. Show the saved
// painting immediately, and leave it under the canvas through every failure.
export function painting() {
  const root=document.getElementById("sky");
  const control=document.getElementById("motion");
  const note=document.getElementById("art-note");
  const calm=matchMedia("(prefers-reduced-motion: reduce)");
  const legacy=/TugboatHubScreen\//.test(navigator.userAgent)&&!navigator.userAgent.includes("HubPainting/1");
  const available=window.HUB_MOTION&&!legacy;
  let frame, light, timeout, repaint, demo=false, failed=false, covered=false, preference="";
  try {preference=localStorage.getItem("hub.motion")||"";}catch{}
  function stop() {
    clearTimeout(timeout);
    frame?.remove();
    frame=null;
  }
  function fallback() {
    failed=true;
    stop();
    control.checked=false;
    note.textContent="Showing the saved painting. Turn on motion to try again.";
  }
  function budget() {
    if(!frame?.classList.contains("ready"))return;
    const tell=data=>frame.contentWindow.postMessage(data,location.origin);
    tell({type:"meadow:budget",fps:light.quiet||light.night?12:15,paused:(covered&&!repaint)||document.hidden});
    tell({type:"meadow:sun",az:light.az,el:light.el});
  }
  // Resizing a WebGL canvas clears its pixels even when the sheet above
  // it has paused rendering. Give it a few frames to draw at the new size.
  new ResizeObserver(()=>{
    if(!covered||!frame||document.hidden)return;
    clearTimeout(repaint);
    repaint=setTimeout(()=>{repaint=null;budget();},550);
    budget();
  }).observe(root);
  window.addEventListener("message",e=>{
    if(!frame||e.source!==frame.contentWindow||e.origin!==location.origin)return;
    if(e.data?.type==="meadow:unavailable")return fallback();
    if(e.data!=="meadow:ready"||frame.classList.contains("ready"))return;
    const canvas=frame.contentDocument?.querySelector("canvas");
    const gl=canvas?.getContext("webgl2");
    if(!gl||gl.isContextLost())return fallback();
    canvas.addEventListener("webglcontextlost",()=>{
      if(canvas.ownerDocument===frame?.contentDocument)fallback();
    },{once:true});
    clearTimeout(timeout);
    frame.classList.add("ready");
    note.textContent="";
    budget();
  });
  function draw() {
    if(!light)return;
    document.body.classList.toggle("night",light.night||light.quiet);
    document.getElementById("motion-setting").hidden=!available||light.still;
    document.getElementById("motion-state").textContent=light.still?"Still painting · Motion is off for this home.":
      !available?"Still painting · Motion is unavailable on this screen.":"";
    control.checked=!!available&&!light.still&&!failed&&(preference?preference==="on":!demo&&!calm.matches);
    if(!control.checked)return stop();
    if(frame)return budget();
    if(document.hidden||covered)return;
    note.textContent="Loading the moving painting…";
    frame=document.createElement("iframe");
    frame.tabIndex=-1;
    frame.title="Moving meadow";
    const settings=new URLSearchParams({os:1,quality:"tablet",grass:75000,scale:0.4,noshadow:1,az:light.az,el:light.el});
    frame.src="/shell/hub-art/meadow2.html?"+settings;
    root.append(frame);
    timeout=setTimeout(fallback,20000);
  }
  control.onchange=()=>{
    failed=false;
    note.textContent="";
    preference=control.checked?"on":"off";
    if(!window.HUB_PC_DEMO)try{localStorage.setItem("hub.motion",preference);}catch{}
    draw();
  };
  calm.addEventListener("change",draw);
  document.addEventListener("visibilitychange",draw);
  return {
    update(data,offlineDemo=false){light=data;demo=offlineDemo;draw();},
    pause(value){covered=value;draw();}
  };
}
