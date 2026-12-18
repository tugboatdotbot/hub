// Exercise the report modal, browser video track, JPEG encoder and real
// save path. Only the surrounding shell, speech and screen source are fake.
import {runCheck} from "./harness.mjs";

await runCheck({id:"hub-report",brain:{lan:false,test:false,weather:false,args:["--saved-home"]}},async t=>{
  const calls=[];
  let fail=false;
  async function screen(kind,width,height){
    const ctx=await t.newContext({viewport:{width,height},hasTouch:true,
      ...(kind==="native"?{userAgent:"Android TugboatHubScreen/3 HubReport/1"}:{})});
    const page=await ctx.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror",e=>t.errors.push(e.message));
    await page.route("**/shell/hub.js",r=>r.fulfill({contentType:"text/javascript",body:""}));
    await page.route("**/shell/hub-report-voice.js",r=>r.fulfill({contentType:"text/javascript",body:[
      "export function setupReportVoice({button,field,status}){",
      "  button.onclick=()=>{field.value='Set a timer for five minutes';field.dispatchEvent(new Event('input'));};",
      "  return {active:()=>false,stop:()=>{status.textContent='';}};",
      "}",
      "export async function reportScreenshot(){",
      "  window.nativeSafe=document.querySelector('#hub-report.report-capturing[open]')!==null;",
      "  return new Promise(resolve=>{window.completeCapture=()=>resolve(window.example.toDataURL('image/jpeg'));});",
      "}"
    ].join("\n")}));
    await page.route("**/api/**",async r=>{
      const body=r.request().postDataJSON();
      if(["feedbackSet","feedbackList","feedbackImage","home"].includes(body.action))return r.continue();
      calls.push(body);
      if(!fail)return r.continue();
      // The host writes the report but the first receipt never arrives.
      const saved=await r.fetch();
      if(!saved.ok())t.errors.push("First save failed: "+saved.status());
      return r.fulfill({status:503,json:{ok:false}});
    });
    await page.goto(t.brain.url+"hub");
    await page.addStyleTag({url:"/shell/hub-report.css"});
    await page.evaluate(async kind=>{
      const {bugReporter}=await import("/shell/hub-report.js");
      const example=window.example=document.createElement("canvas");
      example.width=1800;example.height=1000;
      const ctx=example.getContext("2d"),pixels=ctx.createImageData(example.width,example.height);
      // Fine detail forces JPEG size reduction. The red corner checks that
      // the reviewed image has the correct pixels, not a blank placeholder.
      for(let n=0;n<pixels.data.length;n+=4){
        pixels.data[n]=n*17%251;
        pixels.data[n+1]=n*83%199;
        pixels.data[n+2]=n*37%253;
        pixels.data[n+3]=255;
      }
      ctx.putImageData(pixels,0,0);
      ctx.fillStyle="red";ctx.fillRect(0,0,120,120);
      window.picks=0;
      if(kind==="browser"){
        MediaStreamTrack.prototype.getCaptureHandle=()=>null;
        const media=navigator.mediaDevices;
        media.setCaptureHandleConfig=config=>window.handle=config.handle;
        media.getDisplayMedia=async options=>{
          window.picks++;
          window.options=options;
          window.masked=getComputedStyle(document.getElementById("hub-report")).opacity==="0"&&
            getComputedStyle(document.getElementById("messages")).visibility==="hidden";
          const stream=example.captureStream(5);
          const [track]=stream.getVideoTracks();
          window.track=track;
          // A static canvas needs a draw after the stream has an active sink.
          const paint=setInterval(()=>{
            if(track.readyState==="ended")clearInterval(paint);
            else ctx.fillRect(0,0,5,5);
          },50);
          track.getSettings=()=>({displaySurface:window.monitor?"monitor":"browser"});
          track.getCaptureHandle=()=>({origin:location.origin,handle:window.wrong?"wrong-tab":window.handle});
          return stream;
        };
      }else navigator.mediaDevices.getDisplayMedia=undefined;
      window.view="rest";
      window.callHub=async(action,params={})=>{
        const res=await fetch("/api/hub",{method:"POST",
          headers:{"Content-Type":"application/json","X-Meadow-Token":window.MEADOW_TOKEN},
          body:JSON.stringify({action,params})});
        const data=await res.json();
        if(!res.ok)throw Object.assign(Error(data.error),{status:res.status});
        return data;
      };
      window.report=bugReporter({
        wall:{current:()=>window.view},reply:text=>document.getElementById("reply").textContent=text,
        api:async(action,params)=>(await callHub(action,params)).result
      });
      window.openReport=()=>{report.update({enabled:true});report.open();};
      document.getElementById("opening").hidden=true;
      document.getElementById("clock").textContent="4:30";
    },kind);
    return page;
  }
  const pc=await screen("browser",1280,800);
  const dialog=pc.locator("#hub-report"),field=pc.locator("#report-text");
  const save=pc.locator("#report-save"),capture=pc.locator("#report-capture"),preview=pc.locator("#report-preview");
  const button=name=>dialog.getByRole("button",{name,exact:true});
  const open=()=>pc.evaluate(()=>openReport());
  const status=text=>pc.locator("#report-status").filter({hasText:text}).waitFor();
  const cancel=()=>pc.keyboard.press("Escape");
  await pc.evaluate(async()=>{report.update((await callHub("home")).feedback);report.open();});
  t.check("the reporter is unavailable until enabled",await dialog.isHidden());
  await pc.evaluate(async()=>{
    await callHub("feedbackSet",{enabled:true});
    report.update((await callHub("home")).feedback);
    report.open();
  });
  await field.fill("   ");
  t.check("no capture or save on open or empty text",!calls.length&&await save.isDisabled()&&
    await pc.evaluate(()=>!picks&&!window.handle)&&await field.getAttribute("maxlength")==="800");
  await button("Dictate").click();
  t.check("dictation fills the report without submitting an Ask request",
    await field.inputValue()==="Set a timer for five minutes"&&!calls.length);
  const text="  The timer showed the wrong number.  ";
  await field.fill(text);
  for(const flag of ["monitor","wrong"]){
    await pc.evaluate(flag=>window[flag]=true,flag);
    await capture.click();
    await status("Screen not captured");
    t.check("reject and stop "+flag+" capture",await preview.isHidden()&&
      await pc.evaluate(()=>track.readyState==="ended"&&!window.handle));
    await pc.evaluate(flag=>window[flag]=false,flag);
  }
  await capture.click();
  await preview.waitFor();
  t.check("the verified tab produces one local preview and stops all capture",!calls.length&&await pc.evaluate(()=>{
    const canvas=document.getElementById("report-preview");
    return picks===3&&masked&&track.readyState==="ended"&&!window.handle&&options.audio===false&&canvas.width<=1600&&
      canvas.getContext("2d").getImageData(6,6,1,1).data[0]>220;
  }));
  await t.shot("review",pc);
  await button("Remove image").click();
  t.check("remove clears the image without losing edits",await preview.isHidden()&&await field.inputValue()===text);
  await capture.click();
  await preview.waitFor();
  await cancel();
  await button("Keep editing").click();
  await button("Keep draft").click();
  await dialog.waitFor({state:"hidden"});
  t.check("a closed draft blocks automatic reload and stays out of persistent storage",await pc.evaluate(()=>
    report.hasDraft()&&!!document.querySelector("#hub-report[data-draft]")&&
    !/wrong number|base64/.test(JSON.stringify([sessionStorage,localStorage]))));
  await open();
  fail=true;
  await save.click();
  await status("Save wasn’t confirmed");
  t.check("failure keeps description and preview editable",await preview.isVisible()&&await field.inputValue()===text&&
    await field.isEditable()&&calls.length===1);
  await pc.evaluate(()=>report.update(undefined));
  t.check("offline disables saving",await save.isDisabled());
  await pc.evaluate(()=>report.update({enabled:true}));
  t.check("reconnect never sends a pending report",calls.length===1&&await save.isEnabled());
  fail=false;
  await pc.evaluate(()=>{const b=document.getElementById("report-save");b.click();b.click();});
  await dialog.waitFor({state:"hidden"});
  const {requestId,image}=calls[0].params;
  const bytes=Buffer.from(image.split(",")[1],"base64");
  t.check("only an explicit retry reuses the ID and saves the reviewed, size-limited JPEG",
    calls.length===2&&JSON.stringify(calls[0])===JSON.stringify(calls[1])&&calls[0].action==="feedbackReport"&&
    Object.keys(calls[0].params).join()==="requestId,text,image"&&calls[0].params.text===text.trim()&&
    /^[a-f0-9-]{36}$/.test(requestId)&&image.startsWith("data:image/jpeg;base64,")&&
    bytes.length<=240*1024&&bytes[0]===255&&bytes[1]===216);
  const entries=await pc.evaluate(async()=>(await callHub("feedbackList")).result.entries);
  t.check("a lost receipt and retry produce one local report and the exact reviewed image",
    entries.length===1&&entries[0].hasImage&&entries[0].text===text.trim()&&
    await pc.evaluate(async id=>(await callHub("feedbackImage",{id})).result.image,entries[0].id)===image);
  await pc.evaluate(()=>{window.view="agenda";document.getElementById("surface").hidden=false;openReport();});
  t.check("a private view allows only text and attachments and a saved draft is cleared",
    await capture.isHidden()&&await preview.isHidden()&&!await field.inputValue()&&!await pc.evaluate(()=>report.hasDraft()));
  await field.fill("Only text");
  await save.click();
  await dialog.waitFor({state:"hidden"});
  t.check("text-only save has its own ID and no image field",calls.length===3&&!Object.hasOwn(calls[2].params,"image")&&
    calls[2].params.requestId!==requestId);
  await pc.evaluate(async()=>{
    try{await callHub("feedbackReport",{requestId:crypto.randomUUID(),text:"Oversized",image:"x".repeat(353*1024)});}
    catch(e){window.oversizedStatus=e.status;}
  });
  t.check("oversize is rejected and the next home request returns",await pc.evaluate(async()=>
    window.oversizedStatus===413&&(await callHub("home")).ok));
  await open();
  await field.fill("A missing button");
  fail=true;
  await save.click();
  await status("Save wasn’t confirmed");
  fail=false;
  await field.fill("A missing label");
  await save.click();
  await status("earlier report was saved");
  t.check("editing a lost receipt needs an explicit new save",await field.inputValue()==="A missing label"&&
    calls.at(-1).params.requestId===calls.at(-2).params.requestId);
  await save.click();
  await dialog.waitFor({state:"hidden"});
  t.check("only a separate confirmation starts a new report",calls.at(-1).params.requestId!==calls.at(-2).params.requestId);
  const savedCalls=calls.length;
  await pc.evaluate(()=>{document.getElementById("sheet").showModal();openReport();});
  t.check("a PIN or another modal prevents reporting",await dialog.isHidden());

  const phone=await screen("phone",320,600);
  await phone.evaluate(()=>openReport());
  const attach=phone.locator('#hub-report input[type=file]');
  const phoneField=phone.locator("#report-text");
  await phoneField.fill("The last button is clipped");
  await attach.setInputFiles({name:"fake.png",mimeType:"image/png",buffer:Buffer.from("<svg/>")});
  await phone.locator("#report-status").filter({hasText:"Choose a JPEG"}).waitFor();
  t.check("unverified capture is hidden and disguised files are refused",await phone.locator("#report-capture").isHidden()&&
    await phone.locator("#report-preview").isHidden());
  const png=await phone.evaluate(()=>{example.width=400;example.height=200;return example.toDataURL("image/png");});
  await attach.setInputFiles({name:"test.png",mimeType:"image/png",buffer:Buffer.from(png.split(",")[1],"base64")});
  await phone.locator("#report-preview").waitFor();
  for(const [width,height] of [[320,600],[686,1097],[640,320]]){
    await phone.setViewportSize({width,height});
    t.check("report fits "+width+" × "+height,await phone.locator("#hub-report").evaluate(d=>{
      const r=d.getBoundingClientRect();
      return d.scrollWidth<=d.clientWidth+1&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1;
    }));
    if(width===686)await t.shot("tablet",phone);
  }
  await phone.locator("#hub-report").evaluate(d=>d.dispatchEvent(new Event("cancel",{cancelable:true})));
  await phone.getByRole("button",{name:"Discard",exact:true}).click();
  await phone.evaluate(()=>openReport());
  t.check("confirmed discard clears text and image without sending",!await phoneField.inputValue()&&await phone.locator("#report-preview").isHidden()&&calls.length===savedCalls);

  const tablet=await screen("native",686,1097);
  await tablet.evaluate(()=>{window.view="today";document.getElementById("surface").hidden=false;
    document.getElementById("today").hidden=false;openReport();});
  await tablet.locator("#report-text").fill("Confirm before saving");
  await tablet.locator("#report-capture").click();
  await tablet.waitForFunction(()=>window.nativeSafe);
  await tablet.evaluate(()=>{report.update({enabled:false});completeCapture();});
  await tablet.waitForFunction(()=>!document.querySelector("#hub-report[open]"));
  await tablet.evaluate(()=>openReport());
  t.check("revocation clears the form and invalidates delayed captures",!await tablet.locator("#report-text").inputValue()&&
    await tablet.locator("#report-preview").isHidden()&&calls.length===savedCalls);
  t.check("no page exceptions",!t.errors.length,t.errors.join(", "));
});
