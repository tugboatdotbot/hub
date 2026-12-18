import { enterPin } from "./pinpad.js";
import { placement } from "./hub-placement.js";

const canSchedule=d=>["check","count"].includes(d.tool)&&["manual","daily"].includes(d.when);

// While previewing, "add milk" edits this checklist only. A broad yes, a
// partial match or an edit followed by "install" never approves anything.
function edit(d,line){
  const s=line.trim().replace(/^please[, ]+/i,"").replace(/[.!?]+$/,"").trim();
  if(/^install (?:(?:this |the )?(?:widget|applet)|it)(?: please)?$/i.test(s))return "install";
  if(/^(?:cancel|discard)(?: (?:this |the )?(?:widget|preview))?$/i.test(s))return "discard";
  if(/\b(?:install|save)\b/i.test(s)||/\b(?:shopping|grocery|groceries) list\b/i.test(s))return;
  const label=/^(?:call (?:it|this)|name(?: it| this widget)?(?: to)?|rename (?:it|(?:this |the )?(?:widget|applet|checklist|title))(?: to)?|change (?:the )?title to) (.+)$/i.exec(s);
  if(label)return {title:label[1],items:d.items};
  if(!d.items)return;
  const items=d.items.slice();
  const add=/^add (.+?)(?: to (?:this|the) (?:checklist|widget))?$/i.exec(s);
  const remove=/^(?:remove|delete) (.+)$/i.exec(s);
  const replace=/^(?:change|replace|rename) (.+?) (?:to|with) (.+)$/i.exec(s);
  if(add)items.push(add[1]);
  else if(remove||replace){
    const at=items.findIndex(item=>item.toLowerCase()===(remove||replace)[1].toLowerCase());
    if(at===-1)return;
    if(remove)items.splice(at,1);
    else items[at]=replace[2];
  }else return;
  return {title:d.title,items};
}

export function widgetBuilder({api,act,wall,refresh,reply,el,button,busy,revise,installed,demo=()=>false}){
  const $=id=>document.getElementById(id);
  const box=$("widget-draft"),input=$("words");
  let draft,placeholder,untouched=false;
  function reopen(){
    if(!draft)return;
    wall.open("request",false);
    input.blur();
  }
  const visible=()=>!!draft&&wall.current()==="request"&&!document.hidden;
  function close(){
    draft=null;
    delete box.dataset.token;
    box.hidden=true;
    box.replaceChildren();
    input.readOnly=false;
    input.placeholder=placeholder;
  }
  const help=()=>draft.ai?"You can also say a change or “Install this widget”.":draft.items?
    "Say “Call it Weekend”, “Add sunscreen”, “Remove sunscreen” or “Install this widget”.":
    "Say “Call it Weekend” or “Install this widget”.";
  const revisionField=()=>$("widget-revision")?.querySelector("textarea");
  const pending=()=>revisionField()?.value.trim();
  input.addEventListener("input",()=>{
    const form=$("widget-revision");
    if(form&&!pending())form.hidden=!!input.value.trim();
  });
  function cancelVoice(){
    if(window.hubVoice?.busy()||window.hubVoice?.canFollow())window.hubVoice.cancel();
  }
  function ready(){
    if(busy()||$("widget-editor"))return false;
    if(input.value.trim()||pending()){
      reply("Finish or clear the change you typed first.",true);
      (pending()?revisionField():input).focus();
      return false;
    }
    cancelVoice();
    return true;
  }
  // The explicit revision form needs only a change, never an Ask action or
  // an installation. Keep unsent text and the displayed edition together.
  function revision(){
    const form=el("form"),token=draft.token;
    form.id="widget-revision";
    const label=el("label","What would you change?"),field=el("textarea");
    field.rows=2;
    field.maxLength=1200;
    field.required=true;
    field.placeholder=draft.items?"Name items to add, rename or remove. You can change days and time too.":"Move it to Friday at 5 pm";
    label.append(field);
    const send=button("Revise with ChatGPT",null),clear=button("Clear change",()=>{
      if(busy())return;
      field.value="";
      field.oninput();
      field.focus();
    },"");
    send.type="submit";
    const actions=el("div","","bar"),issue=el("small");
    issue.setAttribute("role","alert");
    actions.append(send,clear);
    form.append(label,el("small","Only this change and the edit instructions go to ChatGPT. Uses the PC’s plan."),actions,issue);
    const update=()=>{
      input.readOnly=!!field.value.trim();
      send.disabled=!input.readOnly;
      clear.hidden=!field.value;
      issue.textContent="";
      if(input.readOnly)cancelVoice();
    };
    field.oninput=update;
    update();
    form.onsubmit=e=>{
      e.preventDefault();
      if(!visible()||busy()||draft.token!==token||!field.value.trim())return;
      if(input.value.trim()){issue.textContent="Finish or clear the words in Ask first.";return;}
      if(/\b(?:install|save|discard|cancel)\b/i.test(field.value)){
        issue.textContent="Describe just the change here. Use the buttons to install or discard.";
        return;
      }
      act(async()=>{
        field.readOnly=send.disabled=clear.disabled=true;
        issue.textContent="";
        try{
          const next=await revise(field.value,token);
          if(draft?.token===token)show(next,visible());
        }catch(e){
          issue.textContent=e.message;
          if(visible())issue.scrollIntoView({block:"nearest"});
        }finally{field.readOnly=send.disabled=clear.disabled=false;}
      });
    };
    return form;
  }
  function editDetails(){
    if(!ready())return;
    untouched=false;
    input.readOnly=true;
    const token=draft.token;
    const form=el("form");
    form.id="widget-editor";
    const title=el("input"),items=el("textarea");
    title.value=draft.title;
    title.maxLength=60;
    title.required=true;
    const name=el("label","Widget name");
    name.append(title);
    form.append(name);
    if(draft.items){
      const rows=el("label","Items · One per line, up to 10");
      items.value=draft.items.join("\n");
      items.rows=Math.min(10,Math.max(4,draft.items.length+1));
      items.required=true;
      rows.append(items);
      form.append(rows);
    }
    const daily=draft.when==="daily",optional=canSchedule(draft);
    const reminder=el("input"),time=el("input"),days=new Set(draft.days??[0,1,2,3,4,5,6]);
    reminder.type="checkbox";
    reminder.checked=daily;
    if(daily||optional){
      const clock=el("div","","reminder-clock"),when=el("label","Time"),week=el("div","","bar");
      if(optional){
        const choice=el("label","","reminder-choice");
        choice.append(reminder,"Schedule a reminder");
        reminder.setAttribute("aria-describedby","reminder-hint");
        reminder.onchange=()=>{clock.hidden=time.disabled=!reminder.checked;};
        reminder.onchange();
        form.append(choice);
      }
      const hint=el("small","Shows on the painting for up to an hour. No sound.");
      hint.id="reminder-hint";
      time.type="time";
      time.required=true;
      time.value=draft.time??"";
      when.append(time);
      const summary=el("span");
      week.setAttribute("role","group");
      week.setAttribute("aria-label","Show on");
      const update=()=>{
        summary.textContent="Show on · "+(days.size===7?"Every day":days.size===1?"1 day a week":days.size+" days a week");
        Array.from(week.children).forEach((b,i)=>{
          b.setAttribute("aria-pressed",String(days.has(i)));
          b.disabled=days.size===1&&days.has(i);
        });
      };
      ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"].forEach((name,i)=>{
        const day=button(name.slice(0,3),()=>{
          if(busy())return;
          if(days.has(i))days.delete(i);else days.add(i);
          update();
        });
        day.setAttribute("aria-label",name);
        week.append(day);
      });
      update();
      clock.append(when,summary,week);
      form.append(hint,clock);
    }
    const actions=el("div","","bar"),save=button("Update preview",null,"primary");
    save.type="submit";
    const cancel=button("Cancel edits",()=>{
      input.readOnly=false;
      form.remove();
      box.querySelector(".edit-details").focus();
    });
    actions.append(save,cancel);
    form.append(actions);
    form.onsubmit=e=>{
      e.preventDefault();
      if(!visible()||save.disabled||draft.token!==token)return;
      const change={token,title:title.value.trim()};
      if(draft.items)change.items=items.value.split("\n").map(item=>item.trim()).filter(Boolean);
      // Only an explicit switch changes the trigger. Leave conditions and
      // ordinary edits alone, and omit all clock fields when switching off.
      if(optional&&reminder.checked!==daily)change.schedule=reminder.checked;
      if(reminder.checked)Object.assign(change,{time:time.value,days:[...days].sort()});
      act(async()=>{
        save.disabled=cancel.disabled=reminder.disabled=title.readOnly=items.readOnly=time.readOnly=true;
        try{
          const next=await api("changeWidget",change);
          if(draft?.token!==token)return;
          const active=visible();
          show(next,false);
          if(active)box.querySelector(".edit-details").focus();
        }finally{save.disabled=cancel.disabled=reminder.disabled=title.readOnly=items.readOnly=time.readOnly=false;}
      });
    };
    box.append(form);
    title.focus();
    title.select();
  }
  // Test taps belong to this rendering only. They never change the draft,
  // send a widgetTap, or carry progress into the installation.
  function tryWidget(){
    const trial=el("div","","widget-trial");
    const hint=el("small");
    if(draft.items){
      const list=el("ul");
      let done=0;
      hint.textContent="Try checking an item. The installed list starts fresh.";
      for(const item of draft.items){
        const row=el("li");
        const toggle=button(item,()=>{
          if(!visible()||busy())return;
          untouched=false;
          const checked=toggle.getAttribute("aria-checked")!=="true";
          toggle.setAttribute("aria-checked",String(checked));
          done+=checked?1:-1;
          hint.textContent=(done===draft.items.length?"All done!":done+" of "+draft.items.length+" checked.")+
            " The installed list starts fresh.";
        });
        toggle.setAttribute("role","checkbox");
        toggle.setAttribute("aria-label",item);
        toggle.setAttribute("aria-checked","false");
        row.append(toggle);
        list.append(row);
      }
      trial.append(list,hint);
    }else if(draft.tool==="count"){
      const line=el("div","","line tally"),value=el("strong","0 today");
      let count=0;
      const change=step=>()=>{
        if(!visible()||busy())return;
        untouched=false;
        count+=step;
        less.disabled=count===0;
        more.disabled=count===9999;
        value.textContent=count+" today";
      };
      const less=button("−",change(-1)),more=button("+",change(1));
      less.disabled=true;
      less.setAttribute("aria-label","Decrease preview count");
      more.setAttribute("aria-label","Increase preview count");
      line.append(less,value,more);
      hint.textContent="Try the counter. It starts at zero when installed.";
      trial.append(line,hint);
    }
    if(draft.feeds.length)trial.append(el("small","Uses "+draft.feeds.join(", ")));
    return trial;
  }
  function show(next,open=true,spoken=false){
    input.readOnly=false;
    untouched=spoken&&!next.ai;
    if(!draft)placeholder=input.placeholder;
    draft=next;
    if(open){wall.open("request",false);input.blur();}
    input.placeholder=draft.ai?"Ask Hub":"Say or type a change";
    box.hidden=false;
    box.dataset.token=draft.token;
    box.replaceChildren();
    const meta=draft.items?"Checklist":draft.tool==="count"?"Counter":"Briefing";
    box.append(el("small",(draft.ai?"ChatGPT preview · ":"Preview · ")+meta),el("h3",draft.title),tryWidget());
    const location=el("div","","widget-placement");
    const plan=placement(draft,draft);
    location.append(el("strong","After install · Today → Widgets"));
    if(plan){
      if(draft.when!=="manual")location.append(el("div",plan.label));
      const timing=draft.when==="daily"?" No sound.":canSchedule(draft)?" For a timed reminder, choose Edit details.":"";
      location.append(el("small",plan.detail+timing));
    }
    location.append(el("small",demo()?"This demo resets on restart.":window.HUB_TABLET_HOME?"Saved on this tablet.":
      window.MEADOW_PHONE?"Visible on this screen and the home PC.":"Only here until shared in More → Access."));
    box.append(location);
    const actions=el("div","","bar");
    const touch=s=>()=>{
      if(!ready())return;
      act(async()=>{
        const result=await run(s);
        if(result.message)reply(result.message,result.kind);
      });
    };
    actions.append(button("Install widget",touch("Install this widget"),"primary"),
      button("Edit details",editDetails,"soft edit-details"));
    if(draft.canUndo)actions.append(button("Undo change",()=>{
      if(!ready())return;
      const token=draft.token;
      act(async()=>{
        const next=await api("changeWidget",{token,undo:true});
        if(draft?.token===token)show(next,visible());
      });
    }));
    actions.append(button("Discard",touch("Discard")));
    box.append(actions);
    if(draft.ai)box.append(revision());
    box.append(el("small",help()));
    const list=new Intl.ListFormat("en");
    const labels=draft.items?.slice(0,4)??[];
    if(draft.items?.length>4)labels.push((draft.items.length-4)+" more");
    const items=labels.length?" with "+list.format(labels):"";
    let schedule="";
    if(draft.time){
      const [hour,minute]=draft.time.split(":");
      const days=draft.days?.map(i=>["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][i]);
      const time=(hour%12||12)+(minute==="00"?"":":"+minute)+(Number(hour)<12?" AM":" PM");
      schedule="Every "+(days?.length&&days.length<7?list.format(days):"day")+" at "+time+". ";
    }
    return draft.title+items+". "+schedule+"Say what to change, or say “Install this widget”.";
  }
  async function run(words,operation,signal){
    if(!visible())return {message:"Open Ask to review the widget."};
    if($("widget-editor")||pending())return {keep:true,message:"Finish editing the preview first."};
    const op=edit(draft,words),token=draft.token;
    if(operation&&operation!==(op==="install"?"widgetInstall":op==="discard"?"widgetDiscard":"widgetEdit"))
      return {kind:"widgetDraft",keep:true,message:"Please check your preview. Nothing was changed."};
    // Installation and dismissal always require the exact local confirmation.
    // ChatGPT revisions use the PC's current token. A literal rename, removal
    // or replacement still uses the same checked fields as Edit details.
    const literal=op&&typeof op==="object"&&!/^\s*(?:please[, ]+)?add\b/i.test(words)&&!/\b(?:and|then)\b|[,;\n]/i.test(words);
    if(draft.ai&&operation==="widgetEdit"&&!literal&&!/\b(?:install|save|discard|cancel|shopping|grocer(?:y|ies))\b/i.test(words)){
      try{
        const next=await revise(words,token,signal);
        if(draft?.token!==token||!visible())return {};
        return {kind:"widgetDraft",message:show(next)};
      }catch(e){
        if(visible()&&draft?.token===token){
          if(!input.value){
            input.value=words;
            input.dispatchEvent(new Event("input"));
          }
          return {keep:true,message:e.message};
        }
        return {};
      }
    }
    if(!op)return {kind:"widgetDraft",keep:true,message:/\b(?:shopping|grocery|groceries) list\b/i.test(words)?
      "Nothing added. Finish this preview before changing Shopping.":help()};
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
        const open=visible()&&draft.token===token,sample=demo(),scheduled=draft?.when!=="manual";
        if(draft?.token===token)close();
        await refresh();
        if(!open||document.hidden||wall.current()!=="request")return {kind:"widgetInstalled"};
        if(installed)installed(result.id);
        else wall.open("widgets",false);
        const where=sample?"This demo resets on restart.":scheduled?"It appears on the painting when due.":
          "Choose “Pin on this screen” to keep it on the painting.";
        return {kind:"widgetInstalled",message:"Installed. Find it in Today, under Widgets. "+where};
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
    reopen();
    return true;
  }
  return {show,run,visible,resume,reopen,has:()=>!!draft};
}
