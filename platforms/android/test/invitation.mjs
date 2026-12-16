// Feed an actual UI-kit symbol to the decoder bundled in the Android app.
import {writeFileSync} from "node:fs";
globalThis.HTMLElement=class {};
globalThis.customElements={get(){},define(){}};
const {encode}=await import("../../../src/kit/qr.js");
const text=["hub1","192.168.188.100:8841","kitchen.local","b5".repeat(32),"001234"].join("|");
const {size,rows}=encode(text);
const side=(size+8)*5;
const pixels=Buffer.alloc(side*side,255);
for(let y=0;y<side;y++)for(let x=0;x<side;x++){
  if(rows[Math.floor(y/5)-4]?.[Math.floor(x/5)-4])pixels[y*side+x]=0;
}
writeFileSync("sample.gray",pixels);
writeFileSync("sample.txt",text);
