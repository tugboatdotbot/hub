// Produce only synthetic speech. No microphone, household data or network.
import {speakReply} from "../../../src/core/replies.ts";
import {writeFileSync,mkdirSync} from "node:fs";
import {join} from "node:path";
const out=process.argv[2];
if(!out)throw Error("Pass the test assets directory.");
mkdirSync(out,{recursive:true});
const phrases={
  packing:"Make a packing checklist with keys and phone.",
  beach:"Call it beach day.",
  create:"Create a travel checklist with keys and wallet.",
  name:"Call it summer trip.",
  add:"Add sunscreen.",
  negative:"Don't install this widget.",
  install:"Install this widget.",
  garden:"Make a gardening widget.",
  count:"Build a widget that counts cups of coffee."
};
for(const [id,text] of Object.entries(phrases)){
  const wav=await speakReply(text,process.argv[3]||"heart");
  if(wav.readUInt32LE(24)!==24000)throw Error("Expected 24 kHz.");
  const pcm=Buffer.alloc(Math.floor((wav.length-44)/6)*4+16000);
  for(let i=0;i<pcm.length-16000;i+=2){
    const n=44+Math.floor(i/4)*6+i%4;
    pcm.writeInt16LE(wav.readInt16LE(n),i);
  }
  // Leave a short lead-in, as the speech gate does.
  writeFileSync(join(out,id+".pcm"),Buffer.concat([Buffer.alloc(8000),pcm]));
}
console.log("Generated "+Object.keys(phrases).length+" offline voice checks.");
