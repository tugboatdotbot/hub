// Only synthetic PCM and a fake native MessagePort, no real device or home.
import {runCheck} from "./harness.mjs";

await runCheck({id:"report-voice",brain:{lan:false}},async t=>{
  const shell=async(kind="pc")=>{
    const android=kind!=="pc";
    const ua=android?"Android TugboatHubScreen/3 HubReport/1":undefined;
    const page=await (await t.newContext({userAgent:ua})).newPage();
    page.on("pageerror",e=>t.errors.push(e.message));
    page.setDefaultTimeout(6000);
    await page.route(t.brain.url+"hub",r=>r.fulfill({contentType:"text/html",body:
      '<div id="surface" hidden></div><div id="today" hidden></div><div id="voice-tip"></div>'+
      '<form><input id="words"><button id="speak"></button><span id="voice"></span></form>'+
      '<button id="wake" aria-pressed="false"></button><button id="hear-voice"></button><select id="reply-voice"></select>'+
      '<dialog id="wake-info"><input type="checkbox" id="wake-follow"><button id="wake-start"></button><button id="wake-cancel"></button></dialog>'+
      '<dialog id="hub-report"><textarea id="report-text" maxlength="800"></textarea><button id="report-dictate"></button><span id="report-speech"></span></dialog>'}));
    await page.route("**/shell/hub-record.js",r=>r.fulfill({contentType:"text/javascript",body:
      'export function record(signal,start,wake=false){'+
      'window.captures.push(wake?"wake":"report");start();return new Promise((resolve,reject)=>{'+
      'window.say=()=>resolve(new Int16Array(4800));signal.addEventListener("abort",()=>{'+
      'window.stopped++;reject(signal.reason);},{once:true});});}'}));
    await page.goto(t.brain.url+"hub");
    await page.evaluate(async kind=>{
      const $=id=>document.getElementById(id);
      window.HUB_LOCAL_SPEECH=true;
      window.HUB_TABLET_HOME=kind==="standalone";
      window.MEADOW_PHONE=kind!=="pc";
      if(!window.MEADOW_PHONE)window.MEADOW_TOKEN="synthetic";
      window.actions=[];window.captures=[];window.stopped=0;
      window.SpeechRecognition=class{constructor(){actions.push("browser speech");}};
      navigator.mediaDevices.getUserMedia=()=>{throw Error("No real microphone");};
      const mod=await import("/shell/hub-report-voice.js");
      const {dictation}=await import("/shell/hub-voice.js");
      dictation($("words"),$("speak"),$("voice"),()=>actions.push("Ask"),null,()=>{});
      window.dialog=$("hub-report");window.field=$("report-text");window.button=$("report-dictate");
      window.changes=0;
      field.addEventListener("input",()=>changes++);
      window.tools=mod.setupReportVoice({dialog,field,button,status:$("report-speech")});
      window.capture=mod.reportScreenshot;
      window.posts=[];
      if(kind!=="pc"){
        const pair=new MessageChannel();
        window.native=pair.port1;
        native.onmessage=e=>posts.push(e.data);
        window.postMessage("hub-report-tools","*",[pair.port2]);
      }
      window.fetch=async(url,opts)=>{
        if(url!=="/api/speech"){actions.push(url);throw Error("Unexpected action");}
        if(opts.redirect!=="error"||opts.headers["X-Meadow-Token"]!=="synthetic"||
          opts.headers["Content-Type"]!=="audio/pcm"||opts.body.length!==4800)throw Error("Bad speech request");
        return new Promise(resolve=>{window.respond=text=>resolve({ok:!!text,json:async()=>({ok:true,result:{text}})});});
      };
    },kind);
    return page;
  };
  const pc=await shell();
  const wake=async()=>{
    await pc.locator("#wake").click();
    await pc.locator("#wake-start").click();
  };
  await wake();
  await pc.evaluate(()=>{field.value="Draft.";dialog.showModal();});
  await pc.waitForFunction(()=>stopped===1);
  t.check("opening pauses a PC wake session without starting dictation",await pc.evaluate(()=>captures.join()==="wake"&&!tools.active()));
  const dictate=async()=>{
    await pc.evaluate(()=>{window.respond=null;button.click();say();});
    await pc.waitForFunction(()=>!!window.respond);
  };
  await dictate();
  await pc.evaluate(()=>respond("Hey Tugboat, set a timer for 50 minutes."));
  await pc.waitForFunction(()=>!tools.active());
  t.check("command-like words are editable text only, with one input event",await pc.evaluate(()=>
    field.value==="Draft. Hey Tugboat, set a timer for 50 minutes."&&changes===1&&!actions.length&&!document.getElementById("words").value));
  await dictate();
  await pc.locator("#report-text").fill("Edited while decoding.");
  await pc.evaluate(()=>respond("Replace it"));
  t.check("a late result cannot overwrite an edit",await pc.evaluate(()=>!tools.active()&&field.value==="Edited while decoding."));
  await dictate();
  await pc.evaluate(()=>{button.click();respond("Cancelled");});
  t.check("Stop while decoding keeps the draft",await pc.evaluate(()=>!tools.active()&&field.value==="Edited while decoding."));
  await dictate();
  await pc.evaluate(()=>respond("x".repeat(800)));
  t.check("oversize text is never partially inserted",await pc.evaluate(()=>field.value==="Edited while decoding."&&
    document.getElementById("report-speech").textContent.includes("Too long")));
  await dictate();
  await pc.evaluate(()=>{dialog.close();respond("Closed");});
  await pc.waitForFunction(()=>captures.at(-1)==="wake");
  t.check("closing restores only a fresh wake turn",await pc.evaluate(()=>captures.filter(x=>x==="wake").length===2&&
    field.value==="Edited while decoding."&&!tools.active()&&!actions.length));
  await pc.evaluate(()=>dialog.showModal());
  await pc.evaluate(()=>{document.getElementById("wake").click();dialog.close();});
  await pc.waitForFunction(()=>document.getElementById("wake").getAttribute("aria-pressed")==="false");
  t.check("explicit Stop prevents wake restoration",await pc.evaluate(()=>captures.filter(x=>x==="wake").length===2));
  await pc.evaluate(()=>{window.HUB_LOCAL_SPEECH=false;dialog.showModal();});
  t.check("no browser provider, capture or dictation fallback",await pc.evaluate(async()=>{button.click();return button.disabled&&
    !actions.length&&!tools.active()&&await capture()===null;}));
  await pc.close();

  for(const kind of ["standalone","linked"]){
    const p=await shell(kind);
    await p.evaluate(()=>dialog.showModal());
    await p.waitForFunction(()=>posts.includes("open"));
    t.check(kind+" names the recognizer and never captures on open",await p.evaluate(kind=>posts.every(x=>x==="open")&&
      document.getElementById("report-speech").textContent.includes(kind==="linked"?"home PC":"this tablet"),kind));
    await p.evaluate(()=>{field.value="One";button.click();});
    await p.waitForFunction(()=>posts.at(-1).startsWith("dictate:"));
    await p.evaluate(()=>native.postMessage(JSON.stringify({id:1,text:"Two"})));
    await p.waitForFunction(()=>!tools.active());
    t.check(kind+" receives only the local transcript",await p.evaluate(()=>field.value==="One Two"&&changes===1&&!captures.length&&!actions.length));
    await p.evaluate(()=>{button.click();button.click();native.postMessage(JSON.stringify({id:2,text:"Late"}));});
    await p.waitForFunction(()=>posts.includes("cancel:2"));
    t.check(kind+" ignores stopped native speech",await p.evaluate(()=>field.value==="One Two"&&!tools.active()));
    const blocked=await p.evaluate(async()=>{
      dialog.classList.add("report-capturing");
      const other=document.createElement("dialog");document.body.append(other);other.showModal();
      const fails=()=>capture().then(()=>false,()=>true);
      const pin=await fails();
      other.close();
      document.getElementById("surface").hidden=false;
      const privatePage=await fails();
      document.getElementById("surface").hidden=true;
      return pin&&privatePage&&!posts.some(s=>s.startsWith("capture:"));
    });
    t.check(kind+" blocks other dialogs and private panels before requesting pixels",blocked);
    await p.evaluate(()=>{window.shot=capture();});
    await p.waitForFunction(()=>posts.includes("capture:3"));
    const preview=await p.evaluate(async()=>{
      const image="data:image/jpeg;base64,/9j/2Q==";
      native.postMessage(JSON.stringify({id:3,image}));
      return await shot===image&&!actions.length;
    });
    t.check(kind+" explicit native capture returns a local preview only",preview);
    await p.evaluate(()=>{window.shot=capture().then(()=>false,()=>true);});
    await p.waitForFunction(()=>posts.includes("capture:4"));
    await p.evaluate(()=>native.postMessage(JSON.stringify({id:4,image:"data:image/jpeg;base64,/9j/"+"a".repeat(327680)})));
    t.check(kind+" refuses an over-limit preview",await p.evaluate(()=>shot));
    await p.evaluate(()=>{window.shot=capture().then(()=>false,()=>true);dialog.close();});
    await p.waitForFunction(()=>posts.includes("close"));
    t.check(kind+" closing cancels pending capture without saving",await p.evaluate(async()=>await shot&&posts.includes("cancel:5")&&!actions.length));
    await p.close();
  }
});
