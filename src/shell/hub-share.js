const $=id=>document.getElementById(id);
let checkAccess;

// A linked screen can lose access while a dialog is open. Hide the edit on
// an outage, then resume only if the next snapshot still permits this action.
export function updateShareAccess(view){checkAccess?.(view);}

function reviewOptions(draft){
  if(draft.kind==="timer")return {
    limit:30,title:"Start a timer for "+draft.duration+"?",label:"Timer name",
    audience:$("timer-audience").textContent,submit:"Start timer",pending:"Starting…",
    inspect:"Check timers",panel:"rest",prefix:"Set a timer for "+draft.seconds+" seconds called ",
    action:"startTimer",allowed:view=>view.kitchen||view.member,
    payload:label=>({label,seconds:draft.seconds})
  };
  if(draft.kind==="note")return {
    limit:240,title:"Review household note",label:"Note",multiline:true,
    audience:"Everyone here and on screens with note access can read this.",submit:"Post note",pending:"Posting…",
    inspect:"Check notes",panel:"notes",prefix:"Leave a note: ",
    action:"postNote",allowed:()=>false,payload:text=>({text}),confirmation:"Posted a note on the wall."
  };
  return {
    limit:160,title:"Review shared task",label:"Task title",
    audience:"Anyone with task access can see this job. It won’t send a timed reminder.",submit:"Add task",pending:"Adding…",
    inspect:"Check tasks",panel:"jobs",prefix:"Add a task: ",
    action:"add",allowed:view=>view.member,payload:text=>({text}),confirmation:"Added to shared tasks."
  };
}

// Ask interprets the request once. The edit is literal text, never another
// command. An ambiguous response can only be retried with the same ID and text.
export function reviewShare({draft,requestId,done,api,refresh,wall}){
  const cfg=reviewOptions(draft);
  const box=$("share-review"),field=$("share-text"),save=$("share-save"),cancel=$("share-cancel");
  const problem=$("share-error"),words=$("words");
  let sending=false,uncertainSave=false,paused=false,active=true;
  $("share-heading").textContent=cfg.title;
  $("share-audience").textContent=cfg.audience;
  $("share-label").textContent=cfg.label;
  field.value=draft.text;
  field.rows=draft.kind==="timer"?1:3;
  field.hidden=field.readOnly=false;
  save.textContent=cfg.submit;
  cancel.textContent="Cancel";
  cancel.disabled=false;
  problem.textContent="";
  const validate=()=>{
    const n=field.value.trim().length;
    const lines=!cfg.multiline&&/[\r\n]/.test(field.value.trim());
    $("share-count").textContent=n+" of "+cfg.limit+" characters";
    save.disabled=paused||sending||!n||n>cfg.limit||lines;
    if(!uncertainSave)problem.textContent=lines?"Use one line for the "+cfg.label.toLowerCase()+".":n>cfg.limit?"Shorten the text before sharing.":"";
  };
  field.oninput=validate;
  validate();
  const dismiss=()=>{
    active=false;
    checkAccess=null;
    box.removeAttribute("aria-busy");
    box.close();
    field.value="";
    field.oninput=save.onclick=cancel.onclick=box.oncancel=null;
  };
  const close=(message,target,timer)=>{
    dismiss();
    done(message,timer);
    wall.open(target);
  };
  checkAccess=view=>{
    if(view&&!cfg.allowed(view)){
      dismiss();
      words.value="";
      words.dispatchEvent(new Event("input"));
      wall.open("rest",false);
      $("reply").textContent="Access changed. Check with the home computer.";
      return;
    }
    if(paused===!view)return;
    paused=!view;
    field.hidden=paused;
    validate();
    problem.textContent=paused?"Offline. Waiting for the home computer.":uncertainSave?"Check before retrying.":"";
  };
  cancel.onclick=()=>uncertainSave?close("Check for the earlier entry.",cfg.panel):close("Draft discarded.","rest");
  box.oncancel=e=>{
    e.preventDefault();
    if(sending)return;
    if(uncertainSave||paused){cancel.click();return;}
    // Escape and system Back return to Ask with any edits still available.
    if(field.value!==draft.text){
      words.value=cfg.prefix+field.value.replace(/\s+/g," ").trim();
      words.dispatchEvent(new Event("input"));
    }
    dismiss();
    wall.open("request");
    $("voice").textContent="Nothing shared. Choose Go to review again.";
  };
  save.onclick=async()=>{
    if(sending||save.disabled||document.hidden)return;
    sending=true;
    box.setAttribute("aria-busy","true");
    save.disabled=cancel.disabled=field.readOnly=true;
    save.textContent=cfg.pending;
    problem.textContent="";
    try{
      const result=await api(cfg.action,{...cfg.payload(field.value.trim()),requestId});
      await refresh();
      if(active)close(cfg.confirmation||result.message,cfg.panel,result.timer);
    }catch(e){
      if(!active)return;
      if(e instanceof TypeError||e instanceof SyntaxError||e.name==="TimeoutError"||e.status>=500){
        uncertainSave=true;
        save.textContent="Retry";
        cancel.textContent=cfg.inspect;
      }
      if(!uncertainSave)save.textContent=cfg.submit;
      problem.textContent=uncertainSave?"No confirmation. Retry the same text or check for it first.":e.message;
      problem.scrollIntoView({block:"nearest"});
    }finally{
      if(active){
        sending=false;
        box.removeAttribute("aria-busy");
        save.disabled=paused;
        cancel.disabled=false;
        field.readOnly=uncertainSave;
      }
    }
  };
  box.showModal();
  box.scrollTop=0;
}
