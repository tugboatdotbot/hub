// The home decides visibility, scheduling and progress. This screen remembers
// just one opaque favorite and the current occurrences it has dismissed.
const slot="hub.widgetDisplay.v1";
const eligible=card=>typeof card?.displayKey==="string"&&/^[a-f0-9]{32}$/.test(card.displayKey);
const due=card=>card.active===true&&!card.finished&&["daily","rain","storm","sunset"].includes(card.when);
const occurrence=card=>card.displayKey+"."+card.day;
function bySchedule(a,b){
  if(a.when!=="daily")return b.when==="daily"?1:0;
  return b.when==="daily"?a.time.localeCompare(b.time):-1;
}

export function widgetDisplay({changed=()=>{},storage}={}){
  let cards=[],pin=null,hidden=[],demo,blocked=false;
  const find=id=>cards.find(c=>c.id===id);
  const isPinned=id=>!!pin&&find(id)?.displayKey===pin;
  function save(){
    if(demo||blocked)return;
    try{
      const store=storage??globalThis.localStorage;
      if(pin||hidden.length)store.setItem(slot,JSON.stringify({pin,hidden}));
      else store.removeItem(slot);
    }catch{blocked=true;} // Keep working in this tab if browser storage is off.
  }
  function update(widgets,data={}){
    cards=[];
    if(!Array.isArray(widgets))return; // Disconnected. Preserve choices until a fresh home arrives.
    cards=widgets.filter(eligible);
    const sample=!!(data.demo||data.demoLights);
    if(demo!==sample){pin=null;hidden=[];demo=sample;}
    if(!demo&&!blocked){
      let raw;
      try{raw=(storage??globalThis.localStorage).getItem(slot);}
      catch{blocked=true;}
      if(!blocked){
        let saved;
        try{saved=JSON.parse(raw);}catch{}
        pin=saved?.pin??null;
        hidden=Array.isArray(saved?.hidden)?saved.hidden:[];
      }
    }
    const keep=cards.filter(c=>due(c)&&hidden.includes(occurrence(c))).map(occurrence);
    const withdrawn=pin&&!cards.some(c=>c.displayKey===pin);
    if(withdrawn||keep.length!==hidden.length){
      if(withdrawn)pin=null;
      hidden=keep;
      save();
    }
  }
  function current(){
    const visible=cards.filter(c=>!hidden.includes(occurrence(c)));
    // Stable ties. Scheduled reminders take precedence over condition-based ones.
    const queue=visible.filter(due).sort(bySchedule);
    if(queue.length)return {card:queue[0],reason:"due",more:queue.length-1};
    const favorite=visible.find(c=>c.displayKey===pin);
    return favorite?{card:favorite,reason:"pinned",more:0}:null;
  }
  function change(){save();changed();return true;}
  return {update,current,isPinned,canPin:id=>!!find(id),
    pin(id){
      const card=find(id);
      if(!card||isPinned(id))return false;
      pin=card.displayKey;
      hidden=hidden.filter(x=>x!==occurrence(card));
      return change();
    },
    unpin(){
      if(!pin||!cards.some(c=>c.displayKey===pin))return false;
      pin=null;
      return change();
    },
    dismiss(id){
      const showing=current();
      if(showing?.reason!=="due"||showing.card.id!==id)return false;
      hidden.push(occurrence(showing.card));
      return change();
    }
  };
}
