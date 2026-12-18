// In Android only, keep a stable per-home WebView origin as the PC moves.
// Credentials and TLS stay in the app. Never replay a failed or aborted call.
if(navigator.userAgent.includes("TugboatHubScreen/3")&&/^hub-[0-9a-f]{32}\.invalid$/.test(location.hostname)){
  const waiting=new Map();
  let seq=0;
  const connected=new Promise(resolve=>{
    window.addEventListener("message",event=>{
      if(event.data!=="hub-link"||!event.ports?.length)return;
      const port=event.ports[0];
      port.onmessage=e=>{
        const msg=JSON.parse(e.data);
        waiting.get(msg.id)?.(msg);
      };
      resolve(port);
    });
  });
  window.fetch=async(path,{method,body,signal}={})=>{
    if(method!=="POST"||!/^\/api\/(hub|speech)$/.test(path))throw TypeError("Blocked request");
    const id=++seq;
    const limit=AbortSignal.timeout(26000);
    const cancel=signal?AbortSignal.any([limit,signal]):limit;
    if(path==="/api/speech"){
      const bytes=new Uint8Array(body);
      let binary="";
      for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
      body=btoa(binary);
    }
    // The native port drops messages over this limit before it can read
    // their ID. Reject immediately instead of tying up a pending request.
    const message=JSON.stringify({path,id,body});
    if(message.length>800000)return new Response(JSON.stringify({ok:false,error:"Please shorten that request."}),
      {status:413,headers:{"Content-Type":"application/json"}});
    return new Promise((ok,fail)=>{
      const aborted=()=>{waiting.delete(id);fail(cancel.reason);};
      cancel.throwIfAborted();
      cancel.addEventListener("abort",aborted,{once:true});
      connected.then(port=>{
        if(cancel.aborted)return;
        waiting.set(id,msg=>{
          waiting.delete(id);
          cancel.removeEventListener("abort",aborted);
          if(!msg.code)return fail(TypeError("Home unavailable"));
          const headers={"Content-Type":msg.type||"application/json"};
          if(msg.version)headers["X-Hub-Build"]=msg.version;
          ok(new Response(Uint8Array.from(atob(msg.body),c=>c.charCodeAt(0)),{status:msg.code,headers}));
        });
        port.postMessage(message);
      });
    });
  };
}
