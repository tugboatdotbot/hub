// Isolate CPU synthesis from the home. Text and PCM only cross the private
// worker pipe. Model, lexicon, runtime and voice profiles are local files.
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {availableParallelism} from "node:os";
import {pronunciation} from "./reply-phones.ts";

const [base,model]=process.argv.slice(2);
const ort=createRequire(join(base,"voice.cjs"))("./node_modules/onnxruntime-node");
if(process.argv[4]==="--probe")process.exit(typeof ort.InferenceSession?.create==="function"?0:1);
const file=name=>join(base,model,name);
const profiles=readFileSync(file("voices.bin"));
const encode=pronunciation(readFileSync(file("tokens.txt"),"utf8"),
  readFileSync(file("lexicon-us-en.txt"),"utf8")+"\n"+readFileSync(new URL("./reply-words.txt",import.meta.url),"utf8"));
const session=ort.InferenceSession.create(file("model.int8.onnx"),{
  executionProviders:["cpu"],intraOpNumThreads:Math.min(4,availableParallelism()),interOpNumThreads:1
});
session.catch(()=>process.exit(1));
process.on("disconnect",()=>process.exit(0));
process.on("message",async({text,sid})=>{
  try{
    const engine=await session;
    const parts=[];
    let total=0;
    for(const ids of encode(text)){
      // Each of the 54 voices has 510 length-dependent vectors of 256 floats.
      // Pad only the token input. Style uses the unpadded phrase length.
      const offset=profiles.byteOffset+(sid*510+ids.length)*256*4;
      const style=new Float32Array(profiles.buffer,offset,256);
      const tokens=BigInt64Array.from([0,...ids,0],BigInt);
      const {audio}=await engine.run({
        tokens:new ort.Tensor("int64",tokens,[1,tokens.length]),
        style:new ort.Tensor("float32",style,[1,256]),
        speed:new ort.Tensor("float32",Float32Array.of(1.04),[1])
      },["audio"]);
      const samples=audio.data;
      total+=samples.length;
      if(!samples.length||total>45*24000)throw Error("Invalid voice length.");
      const pcm=Buffer.alloc(2*samples.length);
      for(let i=0;i<samples.length;i++){
        if(!Number.isFinite(samples[i]))throw Error("Invalid voice sample.");
        pcm.writeInt16LE(Math.min(32767,Math.max(-32768,Math.round(32767*samples[i]))),i*2);
      }
      parts.push(pcm);
    }
    process.send(Buffer.concat(parts));
  }catch{process.send(null);}
});
