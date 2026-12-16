// A personal sender is optional. A key grants access until the owner
// disconnects it. The home cannot recover a key after this dialog closes.
export function showSenderKey({box,sheet,info,name,el,button}){
  const created=info.created??info.links.at(-1);
  const owner=name(created.owner);
  const tag=created.id.slice(-6);
  const origin=el("input");
  origin.value="http://127.0.0.1:"+(location.port||"80");
  origin.readOnly=true;
  origin.setAttribute("aria-label","Hub address for Tugboat");
  origin.onclick=()=>origin.select();
  const key=el("input");
  key.type="password";
  key.autocomplete="off";
  key.readOnly=true;
  key.setAttribute("aria-label","Private connection key");
  key.value=info.secret;
  delete info.secret;
  const note=el("p");
  note.setAttribute("role","status");
  const toggle=button("Show key",()=>{
    const reveal=key.type==="password";
    key.type=reveal?"text":"password";
    toggle.textContent=reveal?"Hide key":"Show key";
  });
  const copy=button("Copy key",async()=>{
    try{
      await navigator.clipboard.writeText(key.value);
      if(key.isConnected)note.textContent="Key copied. Replace it on the clipboard when you’re done.";
    }catch{
      if(!key.isConnected)return;
      key.select();
      note.textContent="Copy the selected key with Ctrl+C or your device’s Copy command.";
    }
  },"primary");
  const card=el("section","","sender-key"),bar=el("div","","bar");
  bar.append(copy,toggle);
  const addressLabel=el("label","Hub address"),keyLabel=el("label","Private key");
  addressLabel.append(origin);
  keyLabel.append(key);
  card.append(el("strong",owner+" · "+tag),
    el("p","Use these two values in the local Tugboat sender on this computer."),
    addressLabel,keyLabel,bar,note,
    el("p","Hub shows this key only here. This window closes in 90 seconds. The key works until you disconnect "+tag+" in Access."));
  box.append(card);
  sheet.scrollTop=0;
  copy.focus({preventScroll:true});
  const timeout=setTimeout(()=>{if(key.isConnected&&sheet.open)sheet.close();},90000);
  sheet.addEventListener("close",()=>{
    clearTimeout(timeout);
    key.value="";
  },{once:true});
}

export function senderSettings({box,info,name,el,button,update,review,disconnected,sample}){
  const panel=el("details","","senders");
  const summary=el("summary","Personal Tugboats");
  const total=info.links.length;
  summary.append(el("span",total?total+" "+(total===1?"key":"keys"):"Optional"));
  panel.append(summary,el("p","Hub works on its own. A local Tugboat can share tasks and check, change or cancel the ones it sent."));
  if(sample)panel.append(el("p","This sample forgets its keys on restart."));
  if(disconnected){
    const message=el("p","Disconnected. The household keeps the tasks already shared.");
    message.setAttribute("role","status");
    panel.append(message);
  }
  for(const link of info.links){
    const card=el("section","","permission-set"),bar=el("div","","bar");
    const label=name(link.owner)+" · "+link.id.slice(-6);
    const state=!link.received?"No tasks received yet":link.received+(link.received===1?" task":" tasks")+" received · "+link.unfinished+" unfinished";
    const disconnect=button("Disconnect",()=>{
      const keep=button("Keep connected",()=>{bar.replaceChildren(disconnect);disconnect.focus();});
      bar.replaceChildren(el("p","Disconnect "+label+"? This key will stop working. Shared tasks stay in Hub."),
        keep,button("Disconnect now",()=>update("disconnect",{id:link.id}),"primary"));
      keep.focus();
    });
    disconnect.setAttribute("aria-description","Disconnect "+label);
    bar.append(disconnect);
    card.append(el("strong",label),el("small",state),bar);
    panel.append(card);
  }
  if(total)panel.append(button("Refresh status",()=>update("manage")));
  if(info.adults.length){
    const label=el("label","Owner of a new key"),select=el("select");
    select.setAttribute("aria-label","Connection owner");
    for(const a of info.adults)select.add(new Option(a.name,a.id));
    label.append(select);
    const row=el("div","","bar");
    row.append(label,button("Create key",()=>update("connect",{person:select.value})));
    panel.append(el("p","Create a key only when setting up the sender. To reconnect after an outage, use the same key."),row);
  }else panel.append(el("p","Add a grown-up in Settings to create a key."));
  box.append(panel);
  if(review){
    panel.open=true;
    summary.focus({preventScroll:true});
    panel.scrollIntoView({block:"start"});
  }
}
