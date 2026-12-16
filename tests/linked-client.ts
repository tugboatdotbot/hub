import {request} from "node:https";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {X509Certificate} from "node:crypto";
import assert from "node:assert/strict";

// Exercise the real saved-home launcher over TLS. The out-of-band trust
// anchor here is the private fixture directory (the app uses the owner QR).
export function linked(profile:string,base:string,pin:string){
  const {cert}=JSON.parse(readFileSync(join(profile,"Tugboat Hub","Home","household.sqlite3.identity"),"utf8"));
  const leaf=new X509Certificate(cert);
  assert.equal(leaf.fingerprint256.replaceAll(":","").toLowerCase(),pin);
  const origin=base.replace("http:","https:");
  return (route:string,token="",data?:unknown)=>new Promise<Response>((ok,fail)=>{
    const req=request(origin+route,{ca:cert,servername:leaf.subject.slice(3),method:data?"POST":"GET",
      headers:{Origin:origin,"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})}},res=>{
      const body:Buffer[]=[];
      res.on("data",chunk=>body.push(chunk));
      res.on("end",()=>ok(new Response(Buffer.concat(body),{status:res.statusCode})));
    });
    req.on("error",fail);
    req.end(data?JSON.stringify(data):undefined);
  });
}
