import { enterPin } from "./pinpad.js";

// While previewing, "add milk" edits this checklist only. A broad yes, a
// partial match or an edit followed by "install" never approves anything.
function edit(d,line){
  const s=line.trim().replace(/^please[, ]+/i,"").replace(/[.!?]+$/,"").trim();
  if(/^install (?:this |the )?widget(?: please)?$/i.test(s))return "install";
  if(/^(?:cancel|discard)(?: (?:this |the )?(?:widget|preview))?$/i.test(s))return "discard";
  if(/\b(?:install|save)\b/i.test(s))return;
  const label=/^(?:call (?:it|this)|(?:rename|name)(?: it| this widget)?(?: to)?|change (?:the )?title to) (.+)$/i.exec(s);
  if(label)return {title:label[1],items:d.items};
  if(!d.items)return;
  const items=d.items.slice();
  const add=/^add (.+?)(?: to (?:this|the) (?:checklist|widget))?$/i.exec(s);
  const remove=/^(?:remove|delete) (.+)$/i.exec(s);
  const replace=/^(?:change|replace) (.+?) (?:to|with) (.+)$/i.exec(s);
  if(add)items.push(add[1]);
  else if(remove||replace){
    const at=items.findIndex(item=>item.toLowerCase()===(remove||replace)[1].toLowerCase());
    if(at===-1)return;
    if(remove)items.splice(at,1);
    else items[at]=replace[2];
  }else return;
  return {title:d.title,items};
}

export function widgetBuilder({api,act,wall,refresh,reply,el,button}){
  const $=id=>document.getElementById(id);
  const box=$("widget-draft"),input=$("words");
  let draft,placeholder,untouched=false;
  const visible=()=>!!draft&&wall.current()==="request"&&!document.hidden;
  function close(){
    draft=null;
    delete box.dataset.token;
    box.hidden=true;
    box.replaceChildren();
    input.placeholder=placeholder;
  }
  const help=()=>draft.items?
    "Say “Call it Weekend”, “Add sunscreen”, “Remove sunscreen” or “Install this widget”.":
    "Say “Call it Weekend” or “Install this widget”.";
  function show(next,open=true,spoken=false){
    untouched=spoken;
    if(!draft)placeholder=input.placeholder;
    draft=next;
    if(open){wall.open("request",false);input.blur();}
    input.placeholder="Say or type a change";
    box.hidden=false;
    box.dataset.token=draft.token;
    box.replaceChildren();
    const meta=draft.items?"Checklist":draft.tool==="count"?"Counter":"Briefing";
    box.append(el("small","Preview · "+meta),el("h3",draft.title));
    if(draft.items){
      const list=el("ul");
      for(const title of draft.items)list.append(el("li",title));
      box.append(list);
    }
    if(draft.tool==="count")box.append(el("strong","0 today"));
    if(draft.feeds.length)box.append(el("small","Uses "+draft.feeds.join(", ")));
    if(draft.time)box.append(el("small",(draft.days?.map(i=>["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][i]).join(", ")||"Daily")+" at "+draft.time));
    const actions=el("div","","bar");
    const touch=s=>()=>{
      if(input.value.trim()){reply("Finish or clear the change you typed first.",true);return;}
      if(window.hubVoice?.busy()||window.hubVoice?.canFollow())window.hubVoice.cancel();
      act(async()=>reply((await run(s)).message));
    };
    actions.append(button("Install widget",touch("Install this widget"),"primary"),button("Discard",touch("Discard")));
    box.append(el("small",help()),actions,el("small",window.HUB_TABLET_HOME?"Saved on this tablet after installation.":"Once installed, visible here and on the home PC."));
    const items=draft.items?.length?" with "+draft.items.slice(0,4).join(", ")+(draft.items.length>4?" and more":""):"";
    return draft.title+items+". Say a change, or say, install this widget.";
  }
  async function run(words){
    if(!visible())return {message:"Open Ask to review the widget."};
    const op=edit(draft,words),token=draft.token;
    if(!op)return {kind:"widgetDraft",message:help()};
    if(op==="discard"){
      close();
      api("changeWidget",{token,discard:true}).catch(()=>{});
      return {message:"Preview discarded."};
    }
    try{
      if(op==="install"){
        let pin,result;
        while(visible()&&token===draft.token){
          try{result=await api("installWidget",{token,confirmed:true,pin});break;}
          catch(e){
            if(e.code!=="pin"&&e.code!=="wrong")throw e;
            if(!visible())return {};
            pin=await enterPin("Install widget",document.body,e.code==="wrong"?"Check the PIN and try again.":"Enter your PIN here. Keep it out of voice commands.",true);
            if(pin===null)return {message:"Nothing installed. Your preview is still here."};
          }
        }
        if(!result)return {};
        const open=visible();
        close();
        await refresh();
        if(open&&wall.current()==="request")wall.open("widgets",false);
        return {kind:"widgetInstalled",message:result.title+" installed. Find it in Today, under Widgets."};
      }
      const next=await api("changeWidget",{token,...op});
      if(!visible()){show(next,false);return {};}
      return {kind:"widgetDraft",message:show(next)};
    }catch(e){
      if(e.code==="expired"||e.status===403&&e.code!=="wrong")close();
      throw e;
    }
  }
  // Match Ask's close behavior. A new request after X starts fresh, while
  // edited and typed previews wait for the owner to finish or discard them.
  input.addEventListener("hub:leave",()=>{
    if(!draft)return;
    if(window.hubVoice?.busy()||window.hubVoice?.canFollow())window.hubVoice.cancel();
    if(untouched&&!input.value.trim()){
      const token=draft.token;
      close();
      api("changeWidget",{token,discard:true}).catch(()=>{});
    }
  });
  function resume(words){
    if(!draft||visible()||edit(draft,words)!=="install")return false;
    show(draft);
    return true;
  }
  return {show,run,visible,resume,reopen:()=>{if(draft)show(draft);},has:()=>!!draft};
}
