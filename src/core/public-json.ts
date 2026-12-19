// A source adapter, never a model, supplies a host and a fixed API path.
// GET only. No session headers, redirects, environment API keys or retries.
import type { PublicJSON } from "./public-types.ts";
const inventory="https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json?type=tidepredictions";
export function publicJSON(hosts:string[],signal:AbortSignal,send:typeof fetch=fetch):PublicJSON{
  const allowed=new Set(hosts);
  let calls=0;
  return async raw=>{
    signal.throwIfAborted();
    const url=new URL(raw);
    if(++calls>12||raw.length>1600||url.protocol!=="https:"||url.port||url.username||url.password||url.hash||
      !allowed.has(url.hostname)) throw Error("Unsupported public source.");
    const timeout=AbortSignal.any([signal,AbortSignal.timeout(10000)]);
    const r=await send(url,{
      method:"GET",headers:{Accept:"application/json"},redirect:"error",credentials:"omit",
      referrerPolicy:"no-referrer",signal:timeout
    });
    const max=url.href===inventory?3*1024*1024:512*1024;
    if(!r.ok||!r.body||!/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i.test(r.headers.get("content-type")??"")||
      Number(r.headers.get("content-length"))>max){
      await r.body?.cancel();
      throw Error("No public data available.");
    }
    const reader=r.body.getReader();
    let size=0;
    const chunks:Uint8Array[]=[];
    try{
      for(;;){
        const part=await reader.read();
        if(part.done)break;
        size+=part.value.length;
        if(size>max)throw Error("Public response too large.");
        chunks.push(part.value);
      }
      timeout.throwIfAborted();
      return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)));
    }finally{await reader.cancel().catch(()=>{});}
  };
}
