// Exercise the actual WebView fetch shim with a synthetic native port.
// No microphone, network, tablet, accounts or persisted reports.
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

test("the tablet bridge carries a full report, rejects an oversized message and immediately accepts the next request",async()=>{
  const requests:string[]=[];
  const port={
    onmessage:undefined as ((message:{data:string})=>void)|undefined,
    postMessage(data:string){
      assert.ok(data.length<=800000);
      const message=JSON.parse(data);
      assert.equal(message.path,"/api/hub");
      requests.push(message.body);
      const body=btoa(JSON.stringify({ok:true,result:{reported:true}}));
      port.onmessage!({data:JSON.stringify({id:message.id,code:200,type:"application/json",body})});
    }
  };
  const window={
    fetch:undefined as typeof fetch|undefined,
    addEventListener:(type:string,listener:(event:unknown)=>void)=>{
      assert.equal(type,"message");
      listener({data:"hub-link",ports:[port]});
    }
  };
  runInNewContext(readFileSync(new URL("../src/shell/hub-link.js",import.meta.url),"utf8"),{
    window,navigator:{userAgent:"Android TugboatHubScreen/3"},location:{hostname:"hub-"+"a".repeat(32)+".invalid"},
    Response,AbortSignal,Uint8Array,atob,btoa
  });
  const post=(body:string)=>window.fetch!("/api/hub",{method:"POST",body});
  const full=JSON.stringify({action:"feedbackReport",params:{requestId:"test-request-123",
    text:"A".repeat(800),image:"data:image/jpeg;base64,"+"/".repeat(327680)}});
  assert.equal((await post(full)).status,200);
  assert.deepEqual(requests,[full]);
  const huge=JSON.stringify({action:"feedbackReport",params:{text:"x".repeat(800000)}});
  assert.equal((await post(huge)).status,413);
  const normal=JSON.stringify({action:"home"});
  assert.equal((await post(normal)).status,200);
  assert.deepEqual(requests,[full,normal]);
});
