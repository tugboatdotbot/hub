// Feedback is a separate, opt-in store. Treat each current home response as
// authoritative. A linked screen may report a turn but never fetch history.
const $=id=>document.getElementById(id);
const reasons={
  clarify:"Needed clarification",declined:"Couldn’t do that",invalid:"Couldn’t verify the interpretation",
  appointment:"Appointment needs review",shopping:"Shopping needs review",unknown:"Not understood",
  unavailable:"Couldn’t answer",wrong:"Wrong answer",bug:"Bug report"
};
const modes={typed:"Typed",speech:"Voice",conversation:"Voice follow-up",follow:"Voice follow-up"};
const kinds={
  weather:"Weather",forecast:"Forecast",rain:"Rain",rainTime:"Rain timing",temperature:"Temperature",
  time:"Time",date:"Date",timer:"Timer",timers:"Timers",appointment:"Appointment",appointmentDraft:"Appointment",
  agenda:"Calendar",calendar:"Calendar",shopping:"Shopping",list:"Shopping",groceries:"Groceries",grocery:"Groceries",
  task:"Task",tasks:"Tasks",jobs:"Tasks",note:"Note",notes:"Notes",help:"Help",applet:"Applet",appletIdea:"Applet idea",
  widget:"Widget",widgetEdit:"Edit widget",widgetDraft:"Widget draft",widgetPreview:"Widget preview",
  widgetInstall:"Install widget",widgetDiscard:"Discard widget"
};
const stamp=new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"});

export function feedbackUI({api,request,act,dialog,button,el,host,localHome}){
  const entry=$("feedback-open"),sheet=$("sheet"),device=localHome?"this tablet":host?"this PC":"the home PC";
  let enabled=false,manage=false,session=0;
  // A receipt travels only with the exact API result (or error) that
  // produced it. Never look up a global "last request" when the user taps.
  let revision=0,access=0,grants,remove,visible;
  function clear(){
    revision++;
    remove?.();
    remove=null;
    visible=null;
  }
  function receive(){
    const start=revision;
    return receipt=>{
      if(enabled&&start===revision&&receipt?.id&&!document.hidden)
        return receipt.expires?receipt:{id:receipt.id,reported:receipt.reported,access,expires:Date.now()+600000};
    };
  }
  function offer(token,target=$("reply")){
    if(!token||!enabled||token.access!==access||document.hidden||Date.now()>=token.expires||token.sent&&!token.reported)return;
    clear();
    visible=token;
    const mark=el("span","","feedback-mark");
    mark.setAttribute("role","status");
    const done=()=>mark.replaceChildren(el("strong","Flagged"));
    const report=button("That’s wrong",async()=>{
      if(report.disabled||!mark.isConnected||document.hidden)return;
      if(Date.now()>=token.expires){clear();return;}
      report.disabled=true;
      token.sent=true;
      report.textContent="Flagging…";
      try{
        const result=await api("feedbackWrong",{id:token.id});
        if(result.id!==token.id||!result.reported)throw new Error();
        token.reported=true;
        done();
      }catch(e){
        // The response could have been lost after a successful write.
        // Never repeat the request, re-run Ask or change a draft here.
        mark.textContent=e.status===409?"Feedback expired.":"Couldn’t confirm feedback.";
      }
    });
    report.title="Flag this request. It won’t undo anything.";
    if(token.reported)done();else mark.append(report);
    const modal=target.closest("dialog");
    const revisionText=target.textContent;
    if(target===$("reply"))target.append(mark);
    else target.after(mark);
    const watch=new MutationObserver(()=>{
      // Hands-free can append a pause hint to an unchanged review.
      if(!target.textContent.startsWith(revisionText))clear();
    });
    if(target!==$("reply"))watch.observe(target,{childList:true});
    const timer=setTimeout(clear,token.expires-Date.now());
    modal?.addEventListener("close",clear);
    modal?.addEventListener("input",clear);
    remove=()=>{
      watch.disconnect();
      clearTimeout(timer);
      modal?.removeEventListener("close",clear);
      modal?.removeEventListener("input",clear);
      mark.remove();
    };
  }
  $("words").addEventListener("input",clear);
  document.addEventListener("visibilitychange",()=>{
    session++;
    access++;
    clear();
  });
  window.addEventListener("pagehide",clear);

  function update(state,view={},ask){
    const canManage=!!state?.manage&&(host||localHome),on=!!state?.enabled;
    const identity=JSON.stringify([view.screen,view.kitchen,view.member,view.canShop,view.display,
      view.canBook,view.canReadNotes,view.setup?.pin,view.setup?.unlocked,ask?.key,ask?.widgetKey,on,canManage]);
    if(grants!==identity){clear();access++;grants=identity;}
    if(entry.hidden!==!state||manage!==canManage||enabled!==on||view.setup?.pin&&view.setup.unlocked===false){
      session++;
      if(sheet.open&&$("feedback-panel"))sheet.close();
    }
    manage=canManage;
    enabled=on;
    entry.hidden=!state;
    $("feedback-current").textContent=enabled?"On · Saving text":"Off";
    $("feedback-notice").hidden=!enabled;
    const notice="Feedback on · Missed and flagged requests saved as text on "+device;
    if(enabled&&$("feedback-notice").textContent!==notice)$("feedback-notice").textContent=notice;
  }

  entry.onclick=()=>act(async()=>{
    if(entry.hidden)return;
    const current=session;
    // Ask for the same grown-up check even if the list is currently empty.
    const history=manage?await request("feedbackList"):null;
    if(session!==current||document.hidden||sheet.open||$("tools").hidden)return;
    const box=dialog("Feedback",manage);
    const panel=el("section");
    panel.id="feedback-panel";
    box.append(panel);
    render(panel,history?.entries||[]);
  });

  function render(panel,entries,status=""){
    const active=()=>panel.isConnected&&sheet.open&&!document.hidden;
    const run=(action,params,done)=>act(async()=>{
      if(!active()||!manage)return;
      try{
        // Don't retry a destructive action after a lock or a panel change.
        const result=await api(action,params);
        if(active())await done(result);
      }catch(error){
        if(!active())return;
        if(error.status===403)sheet.close();
        throw error;
      }
    });
    const heading=el("strong",enabled?"Saving feedback on "+device:"Feedback is off","feedback-state");
    const details=el("p",(enabled?"Hub saves":"Turn on feedback to save")+" the words you type or say when Hub can’t understand a request or you tap “That’s wrong”. "+(manage?"This includes requests and bug reports from linked screens.":"You can also send bug reports to the home PC."));
    const retention=el("small","Up to 100 entries for 7 days on "+device+". No audio. Pictures only when you attach them to bug reports.");
    panel.replaceChildren(heading);
    if(manage&&enabled){
      const about=el("details");
      about.append(el("summary","What’s saved?"),details,retention);
      panel.append(about);
    }else panel.append(details,retention);
    if(!manage){
      panel.append(el("p","The home PC owner can review and erase feedback. "+(enabled?"Tap “That’s wrong” beside an answer to flag it. This won’t undo anything.":"Ask them to turn it on in More → Feedback.")));
      return;
    }
    const tools=el("div","","bar");
    const note=el("p",status,"feedback-status");
    note.setAttribute("role","status");
    panel.append(tools,note);
    function confirm(bar,question,label,yes){
      const previous=[...bar.childNodes],origin=document.activeElement;
      const cancel=button("Cancel",()=>{
        bar.replaceChildren(...previous);
        origin?.focus();
      });
      const prompt=el("strong",question);
      prompt.setAttribute("role","alert");
      bar.replaceChildren(prompt,cancel,button(label,yes,"soft danger"));
      cancel.focus();
    }
    function reset(on,message){
      enabled=on;
      render(panel,[],message);
      boxTop();
    }
    function boxTop(){
      $("inside").scrollTop=sheet.scrollTop=0;
      $("close").focus({preventScroll:true});
    }
    if(!enabled){
      tools.append(button("Turn on feedback",()=>run("feedbackSet",{enabled:true},()=>reset(true,"Feedback is on for this home.")),"primary"));
      return;
    }
    tools.append(button("Turn off & erase",()=>confirm(tools,
      "Stop saving and erase all feedback, including screenshots and unfinished reports?","Turn off & erase",
      ()=>run("feedbackSet",{enabled:false},()=>reset(false,"All feedback erased.")))));
    if(entries.length)tools.append(button("Clear all",()=>confirm(tools,
      "Erase all feedback and screenshots? Saving will stay on.","Erase all",
      ()=>run("feedbackClear",{},()=>reset(true,"All feedback erased. Saving is still on.")))));
    panel.append(el("h3","Recent feedback"));
    if(!entries.length)panel.append(el("p","No feedback saved yet."));
    for(const item of entries){
      const card=el("article"),actions=el("div","","bar");
      const bug=item.reason==="bug";
      const reason=el("strong",reasons[item.reason]||"Not understood");
      if(!bug&&item.reported)reason.append(el("span","Flagged","feedback-flag"));
      const source=item.source==="linked"?"Linked screen":localHome?"This tablet":"This PC";
      const meta=[source,!bug&&modes[item.mode],!bug&&kinds[item.kind],stamp.format(item.at),
        item.version&&"v"+item.version].filter(Boolean).join(" · ");
      card.append(reason,el("small",meta),el("p",item.text),actions);
      if(bug&&item.hasImage){
        const image=el("canvas");
        image.setAttribute("role","img");
        image.setAttribute("aria-label","Screenshot attached to this bug report");
        const show=button("View screenshot",()=>{
          if(image.isConnected){
            image.remove();
            image.width=image.height=0;
            show.textContent="View screenshot";
            return;
          }
          run("feedbackImage",{id:item.id},async({image:url})=>{
            if(!card.isConnected||!url?.startsWith("data:image/jpeg;base64,"))throw new Error("Screenshot unavailable.");
            // Decode locally without making data URLs valid image sources for Hub.
            const bytes=Uint8Array.from(atob(url.split(",")[1]),ch=>ch.charCodeAt(0));
            const bitmap=await createImageBitmap(new Blob([bytes],{type:"image/jpeg"}));
            try{
              if(!active()||!card.isConnected)return;
              image.width=bitmap.width;
              image.height=bitmap.height;
              image.getContext("2d").drawImage(bitmap,0,0);
            }finally{bitmap.close();}
            show.textContent="Hide screenshot";
            card.append(image);
            image.scrollIntoView({block:"nearest"});
          });
        });
        actions.append(show);
      }
      actions.append(button("Delete",()=>confirm(actions,"Delete this entry"+(item.hasImage?" and its screenshot":"")+"?","Delete entry",
        ()=>run("feedbackDelete",{id:item.id},()=>{
          render(panel,entries.filter(e=>e.id!==item.id),"Entry deleted.");
          boxTop();
        }))));
      panel.append(card);
    }
  }
  return {update,receive,offer,clear,current:token=>visible===token?token:undefined};
}
