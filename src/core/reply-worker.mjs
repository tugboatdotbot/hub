// This process has no microphone, network client or home database.
import {createRequire} from "node:module";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
const [base,model]=process.argv.slice(2);
const {OfflineTts}=createRequire(join(base,"voice.cjs"))("./node_modules/sherpa-onnx-node");
if(process.argv[4]==="--probe")process.exit(typeof OfflineTts==="function"?0:1);
const file=name=>join(base,model,name);
// Supplement missing English plurals without editing the installed pack.
const extra=fileURLToPath(new URL("./reply-words.txt",import.meta.url));
const tts=new OfflineTts({
  model:{kokoro:{model:file("model.int8.onnx"),voices:file("voices.bin"),
    tokens:file("tokens.txt"),lexicon:file("lexicon-us-en.txt")+","+extra},
    numThreads:4,provider:"cpu",debug:false},
  maxNumSentences:1
});
process.on("disconnect",()=>process.exit(0));
process.on("message",({text,sid})=>{
  const {samples,sampleRate}=tts.generate({text,sid,speed:1.04});
  if(sampleRate!==24000||samples.length>45*sampleRate)return process.send(null);
  const pcm=Buffer.alloc(2*samples.length);
  for(let i=0;i<samples.length;i++)
    pcm.writeInt16LE(Math.min(32767,Math.max(-32768,Math.round(32767*samples[i]))),i*2);
  process.send(pcm);
});
