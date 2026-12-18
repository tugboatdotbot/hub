// Reuse the same daily progress as the catalog and full wall. The server
// returns just the widgets shared with this particular screen.
const $=id=>document.getElementById(id);
export function mountWidgets({el,button,api,act,host,create}) {
  const panel=$("widgets"),open=$("open-widgets");
  let last;
  return (cards=[],canCreate=false)=>{
    const version=JSON.stringify([canCreate,cards]);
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
      choices.append(button("New checklist",()=>create("Make a packing checklist with keys and wallet")),
        button("New counter",()=>create("Build a widget that counts cups of coffee")));
      if(host){
        const idea=el("a","Create from an idea");
        idea.href="/catalog#create";
        idea.target="_blank";
        idea.rel="noopener";
        choices.append(idea);
      }
      start.append(button("Resume widget preview",()=>create(),"primary resume-widget"),choices);
      if(!cards.length)start.append(el("p","Start with an example and edit it before installing. Or say “Make a packing checklist with keys and wallet.”"));
      start.append(el("small","Checkmarks and counts reset each day."));
      panel.append(start);
    }
    if(!cards.length)return;
    for(const {id,title,tool,detail,rows,tasks,day,revision,count} of cards){
      const card=el("article","","widget");
      card.append(el("h3",title));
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
        const next=[...panel.querySelectorAll("button")].find(b=>b.dataset.widget===focused);
        (next&&!next.disabled?next:$("heading")).focus({preventScroll:true});
      }
    }
  };
}

export function previewIdea({box,el,button,result,edit,send}){
  const {text,preview}=result;
  box.append(el("p",text));
  if(preview){
    const card=el("article","","widget");
    card.append(el("small","Offline preview"),el("h3",preview.title));
    if(preview.tool==="count")card.append(el("strong","0 today"));
    if(preview.items?.length){
      const list=el("ul");
      for(const label of preview.items)list.append(el("li",label));
      card.append(list);
    }
    if(preview.feeds.length)card.append(el("small","Uses "+preview.feeds.join(", ")));
    box.append(card);
  }else box.append(el("p","No matching offline template. You can edit this idea in Applets on your home PC."));
  box.append(el("p","Send just the words to More → Applet ideas on your home PC for review. They expire in an hour or when Hub restarts. No AI request or installation."));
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
