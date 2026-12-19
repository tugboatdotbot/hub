import {widgetDisplay} from "/shell/hub-widget-display.js";
import {placement} from "./hub-placement.js";

// Reuse the same daily progress as the catalog and full wall. The server
// returns just the widgets shared with this particular screen.
const $=id=>document.getElementById(id);
// Only public briefs can show a reading on the painting. Both the publisher
// and the row must be current. Never fall back to a cached detail or summary.
function publicReading(card){
  if(card.tool!=="brief"||!card.publicSource)return;
  const {status}=card.publicSource;
  const rows=status==="fresh"?card.rows.filter(row=>row.status==="fresh"&&row.name?.trim()&&row.summary?.trim()):[];
  const stale=status==="stale"||(status==="fresh"&&card.rows.some(row=>row.status==="stale"));
  return {rows,message:rows.length?"":stale?"Reading out of date":"Reading unavailable"};
}

function appendPublic(card,widget,zone,el){
  const {title,publisher,checkedAt}=widget.publicSource;
  const {rows,message}=publicReading(widget);
  if(rows.length){
    const list=el("dl","","public-readings");
    for(const row of rows){
      const item=el("div");
      item.append(el("dt",row.name),el("dd",row.summary));
      list.append(item);
    }
    card.append(list);
    if(rows.length<widget.rows.length)card.append(el("small","Some readings are unavailable."));
  }else card.append(el("strong",message));
  const stamp=Number.isFinite(checkedAt)?new Date(checkedAt):null;
  const checked=stamp&&Number.isFinite(stamp.getTime())?"Last checked "+stamp.toLocaleString("en-US",
    {timeZone:zone,month:"short",day:"numeric",year:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}):"No check recorded";
  card.append(el("small",publisher+(title&&title!==widget.title?" · "+title:"")),el("small",checked));
}

function paintingWidget(display,open){
  const box=$("wall-widget"),launch=$("wall-widget-open"),hide=$("wall-widget-hide");
  let key,pressed;
  // Notices and the dock occupy the same flex column. The clock and native
  // controls float outside it. Give them priority when space is tight.
  const room=new ResizeObserver(()=>{
    const rect=box.getBoundingClientRect();
    if(!rect.height)return;
    const top=document.body.classList.contains("native")?parseFloat(getComputedStyle($("stage")).paddingTop):$("utilities").getBoundingClientRect().bottom;
    box.toggleAttribute("data-crowded",rect.top<Math.max(top,$("hero").getBoundingClientRect().bottom)+8);
  });
  for(const node of [box,$("hero"),$("utilities"),$("stage"),$("messages"),$("dock"),$("feedback-notice")])room.observe(node);

  box.onpointerdown=()=>{pressed=key;};
  box.onclick=event=>{
    // A poll can replace a reminder between a finger landing and lifting.
    if(!key||document.hidden||!box.offsetHeight||box.hasAttribute("data-crowded")||(event.detail&&pressed!==key))return;
    const {card,reason}=display.current();
    if(launch.contains(event.target))return open(card.id);
    if(!hide.contains(event.target))return;
    const focused=hide===document.activeElement;
    if(reason==="due")display.dismiss(card.id);
    else display.unpin();
    if(focused)(box.hidden?$("painting"):launch).focus({preventScroll:true});
  };
  function clear(){
    if(!key)return;
    key=null;
    box.hidden=true;
    for(const id of ["wall-title","wall-progress","wall-detail","wall-reason"])$(id).textContent="";
    launch.removeAttribute("aria-label");
  }
  function render(){
    const current=display.current();
    if(!current||document.hidden)return clear();
    const {card,reason,more}=current;
    const {title,displayKey,tool,day,tasks,count}=card;
    const done=tasks.filter(t=>t.done).length,total=tasks.length;
    const reading=publicReading(card),first=reading?.rows[0];
    const {checkedAt,observedAt}=card.publicSource??{};
    const age=first&&Number.isFinite(observedAt)&&checkedAt-observedAt>=3600000
      ?Math.floor((checkedAt-observedAt)/3600000)+"h old":"";
    const version=JSON.stringify([displayKey,day,reason,more,title,done,total,count,first?.name,first?.summary,reading?.message,age]);
    if(version===key)return;
    key=version;
    const due=reason==="due";
    const label=due?"Due now"+(more?" · "+more+" more":""):"Pinned";
    const left=total-done;
    const detail=reading?(first?.name??reading.message)+(age?" · "+age:""):
      tool==="check"?(left?left+(left===1?" step left":" steps left"):"All done for today"):
      tool==="count"?count+" today":"Open to see details";
    box.dataset.reason=reason;
    box.dataset.tool=tool;
    box.toggleAttribute("data-reading",!!reading);
    $("wall-reason").textContent=first&&first.name!==title?label+" · "+title:label;
    $("wall-title").textContent=first?.summary??title;
    $("wall-detail").textContent=detail;
    $("wall-progress").textContent=total?done+"/"+total:"";
    box.style.setProperty("--done",total?100*done/total+"%":"0%");
    const description=first&&first.name===title?first.summary:first?first.name+" · "+first.summary:detail;
    launch.setAttribute("aria-label","Open "+title+". "+label+". "+description+(age?". "+age:""));
    hide.querySelector("span").textContent=due?"Hide":"Unpin";
    hide.title=due?"Hide this reminder on this screen":"Unpin from this screen";
    hide.setAttribute("aria-label",hide.title);
    box.hidden=false;
  }
  return {render,clear};
}

export function mountWidgets({el,button,api,act,host,create,linked,wall,reply}) {
  const panel=$("widgets"),open=$("open-widgets");
  const display=widgetDisplay({changed:render});
  const painting=paintingWidget(display,openWidget);
  let last,cards=[],canCreate=false,demo=false,zone;
  function update(data,createAllowed=false){
    display.update(data?.widgets,data);
    cards=data?.widgets||[];
    zone=data?.zone;
    canCreate=createAllowed;
    demo=!!(data?.demo||data?.demoLights);
    render();
  }
  function openWidget(id){
    if(document.hidden||document.querySelector("dialog[open]"))return;
    const card=[...panel.querySelectorAll("article")].find(item=>item.dataset.widgetId===id);
    if(!card)return reply("This widget is unavailable on this screen.",true);
    wall.open("widgets",false);
    card.querySelector("h3").focus({preventScroll:true});
    card.scrollIntoView({block:"start"});
  }
  function openLink(){
    if(document.hidden||!location.hash.startsWith("#widget=")||document.querySelector("dialog[open]"))return;
    const id=new URLSearchParams(location.hash.slice(1)).get("widget");
    history.replaceState(null,"",location.pathname+location.search);
    openWidget(id);
  }
  function render(){
    painting.render();
    const favorite=cards.find(c=>display.isPinned(c.id));
    const version=JSON.stringify([canCreate,demo,cards,favorite?.id,zone]);
    if(last===version)return;
    last=version;
    open.hidden=!cards.length&&!canCreate;
    open.textContent=!cards.length?"Widgets · Create your first":cards.length===1?"Widgets · "+cards[0].title:"Widgets · "+cards.length;
    const focused=document.activeElement?.dataset.widget;
    const top=$("content").scrollTop;
    panel.replaceChildren();
    if(canCreate){
      const start=el("section","","widget-start");
      const choices=el("div","","bar");
      if(linked)choices.append(button("Create with AI",()=>create("ai"),"primary"));
      choices.append(button("New checklist",()=>create("checklist")),
        button("New counter",()=>create("counter")));
      if(host&&!window.HUB_PC_DEMO){
        const idea=el("a",demo?"More templates":"Create with AI");
        idea.href="/catalog#create";
        idea.target="_blank";
        idea.rel="noopener";
        choices.append(idea);
      }
      start.append(button("Resume widget preview",()=>create(),"primary resume-widget"),choices);
      start.append(el("p",linked?"Describe your applet with ChatGPT, or edit a checklist or counter without AI.":
        "Choose a template and edit the example before installing."));
      start.append(el("small","Checkmarks and counts reset each day."));
      panel.append(start);
    }
    if(!cards.length)return;
    if(cards.some(c=>display.canPin(c.id))){
      const info=el("small",favorite?"A new pin replaces this screen’s favorite.":"Pin one favorite to this screen’s painting.","pin-info");
      info.append(" Due reminders appear first."+(demo?" Pins reset when the demo restarts.":""));
      panel.append(info);
    }
    for(const widget of cards){
      const {id,title,tool,detail,rows,tasks,day,revision,count}=widget;
      const card=el("article","","widget");
      card.dataset.widgetId=id;
      const head=el("div","","widget-heading"),name=el("h3",title);
      name.tabIndex=-1;
      name.dataset.widget=id+"-title";
      head.append(name);
      const pinned=display.isPinned(id);
      if(pinned||display.canPin(id)){
        const label=pinned?"Unpin from this screen":"Pin on this screen";
        const pin=button(label,()=>{
          const changed=pinned?display.unpin():display.pin(id);
          if(changed)$("reply").querySelector(".widget-installed")?.remove();
        });
        pin.dataset.widget=id+"-pin";
        pin.setAttribute("aria-label",label);
        pin.setAttribute("aria-pressed",String(pinned));
        head.append(pin);
      }
      card.append(head);
      if(tool==="brief"&&widget.publicSource){
        appendPublic(card,widget,zone,el);
        panel.append(card);
        continue;
      }
      if(display.canPin(id)&&widget.when!=="manual"){
        const schedule=placement(widget,widget)?.label;
        if(schedule)card.append(el("small",schedule,"widget-schedule"));
      }
      const control=(text,op,index)=>{
        const b=button(text,()=>act(()=>api("widgetTap",{id,op,index,day,revision})));
        b.dataset.widget=id+"-"+op+"-"+(index??"");
        return b;
      };
      if(tool==="count"){
        const line=el("div","","line tally");
        const less=control("−","minus"),more=control("+","plus");
        less.setAttribute("aria-label","Decrease "+title);
        more.setAttribute("aria-label","Increase "+title);
        less.disabled=count<=0;
        more.disabled=count>=9999;
        line.append(less,el("strong",count+" today"),more);
        card.append(line);
      }else{
        if(tool==="check"||tool==="windows"||!rows.length)card.append(el("small",detail));
        for(const item of tasks){
          const b=control(item.text,"toggle",item.index);
          b.setAttribute("role","checkbox");
          b.setAttribute("aria-label",item.text);
          b.setAttribute("aria-checked",String(item.done));
          card.append(b);
        }
      }
      for(const row of rows)card.append(el("small",row.name+" · "+(row.status==="fresh"||(host&&row.status==="sample")?row.summary:row.status)));
      panel.append(card);
    }
    if(host)panel.append(el("small","Edit in More → Applets. Share individual widgets in More → Access."));
    if(!panel.hidden){
      $("content").scrollTop=top;
      if(focused){
        const next=[...panel.querySelectorAll("[data-widget]")].find(b=>b.dataset.widget===focused);
        (next&&!next.disabled?next:$("heading")).focus({preventScroll:true});
      }
    }
  }
  return {update,open:openWidget,openLink,clearPainting:painting.clear};
}

export function previewIdea({box,el,button,result,edit,send,setup}){
  box.append(el("p",result.text));
  if(setup)box.append(el("p",setup));
  box.append(el("p","Send just these words to More → Applet ideas on your home PC? They expire in an hour or when Hub restarts. Creating a draft is a separate step in Create with AI on the PC."));
  const controls=el("div","","bar");
  controls.append(button("Edit words",edit),button("Send idea to PC",send,"primary"));
  box.append(controls);
}

export function ideaList({box,el,button,ideas,open,dismiss}){
  if(!ideas.length)return box.append(el("p","No pending ideas."));
  box.append(el("p","Review and edit in Applets before installing. Share a widget with a screen under More → Access."));
  for(const idea of ideas){
    const card=el("article","","widget");
    card.dataset.expires=idea.expires;
    const time=new Date(idea.expires).toLocaleTimeString([],{hour:"numeric",minute:"2-digit"});
    const actions=el("div","","bar");
    actions.append(button("Open in Applets",()=>open(idea.text),"primary"),button("Dismiss",()=>dismiss(idea.id)));
    card.append(el("small","Screen "+idea.screen+" · Until "+time+" or restart"),el("p",idea.text),actions);
    box.append(card);
  }
}
