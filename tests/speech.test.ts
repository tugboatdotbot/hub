import { test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { freePort } from "./harness.mjs";
import { openDatabase } from "../src/core/db.ts";
import { Wall } from "../src/core/wall.ts";
import { loadRegistry } from "../src/core/registry.ts";
import { Pairing } from "../src/core/phone.ts";
import { startServer, screenToken, type Paths } from "../src/core/server.ts";
import { startPhoneServer } from "../src/core/phone-server.ts";
import { commandWindow, interactiveSpeech, trimRoom, validateAudio, wave, localSpeech, MAX_AUDIO } from "../src/core/speech.ts";
import { replyEnabled, spokenNumbers, prepareReply, speakReply, trimReply } from "../src/core/replies.ts";

import {pronunciation} from "../src/core/reply-phones.ts";

test("reply phones preserve spaces, punctuation and accented words and spell unknown items",()=>{
  const encode=pronunciation("  16\n. 4\n, 3\na 43\nb 44\nk 53\ne 47\n",
    "a a\nb b\ncake k a k\ncafe k e\n");
  assert.deepEqual(encode("Cake, café. AB.."),[[53,43,53,3,16,53,47,4,16,43,44,4]]);
  assert.deepEqual(encode("cake - cake"),[[53,43,53,16,53,43,53]]);
  assert.throws(()=>encode("cake 東京"));
  assert.throws(()=>encode("..."));
  assert.throws(()=>pronunciation("  16\n","hi ?")("hi"));
});
test("a missing plural uses its noun and sounded ending instead of spelling out the letters",()=>{
  const encode=pronunciation("  16\nl 1\ns 2\nz 3\nt 4\ni 5\nʧ 6\nᵻ 7\nd 8\nʤ 9\n",
    "detail d l\ncarrot t\npeach ʧ\nberry i\norange ʤ\nlist l\nlists t s\n");
  assert.deepEqual(encode("details carrots peaches berries oranges"),[[8,1,3,16,4,2,16,6,7,3,16,5,3,16,9,7,3]]);
  assert.deepEqual(encode("Berry’s lists"),[[5,3,16,4,2]]);
  assert.throws(()=>encode("unknowns"));
});
test("both voice profiles use the shipped pronunciation for details",()=>{
  const custom=readFileSync(new URL("../src/core/reply-words.txt",import.meta.url),"utf8");
  const encode=pronunciation("d 1\nˈ 2\ni 3\nt 4\nˌ 5\nA 6\nl 7\nz 8",custom);
  assert.deepEqual(encode("details"),[[1,2,3,4,5,6,7,8]]);
});
test("articles in sentences are unstressed without changing letters, times or vowel sounds",()=>{
  const encode=pronunciation("  16\nə 1\nA 2\nð 3\ni 4\nt 5\nu 6\nm 7\n. 8\n",
    "a A\nthe ð i\nto t u\nm m\ntimer t\nitem i\n");
  assert.deepEqual(encode("a timer to the timer"),[[1,16,5,16,5,1,16,3,1,16,5]]);
  assert.deepEqual(encode("the item. A M"),[[3,4,16,4,8,16,2,16,7]]);
});
test("long utterances keep each word within a Kokoro style vector and bound total work",()=>{
  const encode=pronunciation("  16\n. 4\nx 31","a x x x x x x x x x x");
  const chunks=encode("a ".repeat(100)+".");
  assert.equal(chunks.length,3);
  assert.ok(chunks.every(c=>c.length<510&&c[0]===31&&c.at(-1)!==16));
  assert.equal(chunks.flat().filter(x=>x===31).length,1000);
  assert.throws(()=>encode("a ".repeat(150)));
});

test("reply trimming preserves soft edges, internal pauses and a gap before the next clip",()=>{
  const padding=(ms:number)=>Buffer.alloc(48*ms);
  const words=padding(1050);
  words.writeInt16LE(50,0);
  words.writeInt16LE(-50,words.length-2);
  const padded=(ms:number)=>Buffer.concat([padding(ms),words,padding(ms)]);
  assert.deepEqual(trimReply(padded(500)),Buffer.concat([padding(60),words,padding(180)]));
  assert.deepEqual(trimReply(padded(40)),padded(40));
  assert.deepEqual(trimReply(padded(900)),padded(450));
  assert.deepEqual(trimReply(padding(90)),padding(90));
});

test("optional pack generates both voices, survives cancellation and stays usable after an invalid phrase",
  {skip:!replyEnabled()},async()=>{
    prepareReply();
    const canceled=new AbortController();
    const first=speakReply("Five minutes remaining.","heart",canceled.signal);
    await assert.rejects(speakReply("Hello","michael"),/busy/);
    canceled.abort();
    await assert.rejects(first,/could not read/);
    await assert.rejects(speakReply("...","heart"),/could not read/);
    const samples=[];
    for(const voice of ["heart","michael"]){
      const clip=await speakReply("Your timer is set for 5 minutes.",voice);
      assert.equal(clip.toString("ascii",0,4),"RIFF");
      assert.equal(clip.readUInt32LE(24),24000);
      assert.ok(clip.length>24000&&clip.subarray(44).some(b=>b!==0));
      samples.push(clip);
    }
    assert.notDeepEqual(samples[0],samples[1]);
  });

test("the local neural voice gets words for timer lengths, appointment times and temperatures",()=>{
  for(const [display,spoken] of [
    ["It’s sunny. I don’t know.","It's sunny. I don't know."],
    ["Started a timer for 2 minutes and 30 seconds.","Started a timer for two minutes and thirty seconds."],
    ["Review the timer for 1 hour, 45 minutes and 51 seconds.","Review the timer for one hour, forty five minutes and fifty one seconds."],
    ["12:00 PM. 3:05 AM. 4pm.","twelve p m. three oh five a m. four p m."],
    ["At 15:30 and 8:00","At fifteen thirty and eight o'clock"],
    ["Now -12°C, high 42°. Rain 50%.","Now minus twelve degrees Celsius, high forty two degrees. Rain fifty percent."],
    ["0.25 and 103 and 2046","zero point two five and one hundred three and two thousand forty six"],
    ["Check the words, then choose Go.","Check the words, then choose Go."]
  ])assert.equal(spokenNumbers(display),spoken);
});
import { hubRequest } from "../src/core/hub.ts";
import { WALL } from "../src/core/lock.ts";

test("browser capture waits for speech over a steady fan and keeps the beginning of the request", () => {
  const replies: Array<Int16Array|{error:string}>=[];
  let capture!: {process(inputs:Float32Array[][]):boolean};
  // Run the shipped worklet at its actual sample rate without a browser microphone.
  runInNewContext(readFileSync(new URL("../src/shell/hub-capture.js",import.meta.url),"utf8"),{
    AudioWorkletProcessor:class { port={postMessage:(data:Int16Array|{error:string})=>replies.push(data)}; },
    registerProcessor:(_name:string,Processor:new()=>typeof capture)=>{capture=new Processor();},
  });
  const frame=(level:number)=>capture.process([[new Float32Array(128).fill(level/32767)]]);
  for(let i=0;i<40;i++)assert.ok(frame(450));
  for(let i=0;i<24;i++)assert.ok(frame(4000));
  for(let i=0;i<174;i++)assert.ok(frame(450));
  assert.equal(frame(450),false);
  assert.equal(replies.length,1);
  const audio=replies[0];
  assert.ok("length" in audio);
  assert.equal(audio.length,124*128);
  assert.equal(audio[40*128],4000);
});

test("Speak renews the preview only for a continuation and still waits 1.4 seconds",()=>{
  for(const resume of [false,true]){
    let capture!: {process(inputs:Float32Array[][]):boolean};
    const events:any[]=[];
    runInNewContext(readFileSync(new URL("../src/shell/hub-capture.js",import.meta.url),"utf8"),{
      AudioWorkletProcessor:class {port={postMessage:(data:unknown)=>events.push(data)};},
      registerProcessor:(_name:string,Processor:new(options:object)=>typeof capture)=>{
        capture=new Processor({processorOptions:{provisional:true}});
      },
    });
    const frames=(n:number,v:number)=>{for(let i=0;i<n;i++)assert.ok(capture.process([[new Float32Array(128).fill(v)]]));};
    frames(30,0);frames(55,.12);frames(59,0);
    assert.equal(events.length,0);
    frames(91,0);
    assert.equal(events.length,1);
    assert.ok(events[0].candidate);
    if(resume)frames(40,.1);
    frames(resume?174:24,0);
    assert.equal(capture.process([[new Float32Array(128)]]),false);
    assert.equal(events.length,resume?3:2);
    assert.equal(events[0].candidate.length===events.at(-1).length,!resume);
    assert.deepEqual(events.at(-2).candidate,events.at(-1));
  }
});

test("a pause after the wake phrase leaves one preview for the request and never seals a partial command",()=>{
  for(const resume of [false,true]){
    let capture!: {process(inputs:Float32Array[][]):boolean};
    const events:any[]=[];
    runInNewContext(readFileSync(new URL("../src/shell/hub-capture.js",import.meta.url),"utf8"),{
      AudioWorkletProcessor:class {port={postMessage:(data:unknown)=>events.push(data)};},
      registerProcessor:(_name:string,Processor:new(options:object)=>typeof capture)=>{
        capture=new Processor({processorOptions:{wake:true,provisional:true}});
      },
    });
    const frames=(n:number,v:number)=>{for(let i=0;i<n;i++)assert.ok(capture.process([[new Float32Array(128).fill(v)]]));};
    frames(30,0);frames(60,.10);frames(100,0);
    assert.equal(events.length,1);
    frames(10,.10);frames(60,0); // a brief noise cannot spend the second preview
    assert.equal(events.length,1);
    frames(70,.10);frames(60,0);
    assert.equal(events.length,2);
    assert.ok(events[1].candidate.length>events[0].candidate.length);
    if(resume)frames(55,.12);
    frames(resume?174:114,0);
    assert.equal(events.length,2);
    assert.equal(capture.process([[new Float32Array(128)]]),false);
    assert.equal(events.length,3);
    if(resume)assert.ok(events[2].length>events[1].candidate.length);
    else assert.deepEqual(events[2],events[1].candidate);
  }
});

test("wake capture waits through long silence and sends only a short lead-in",()=>{
  let capture!: {process(inputs:Float32Array[][]):boolean};
  const clips:Int16Array[]=[];
  runInNewContext(readFileSync(new URL("../src/shell/hub-capture.js",import.meta.url),"utf8"),{
    AudioWorkletProcessor:class {port={postMessage:(clip:Int16Array)=>clips.push(clip)};},
    registerProcessor:(_name:string,Processor:new(options:object)=>typeof capture)=>{
      capture=new Processor({processorOptions:{wake:true}});
    },
  });
  const frame=(loud=false)=>capture.process([[new Float32Array(128).fill(loud ? .12 : 0)]]);
  for(let i=0;i<2200;i++)assert.ok(frame());
  assert.equal(clips.length,0);
  for(let i=0;i<26;i++)assert.ok(frame(true));
  for(let i=0;i<174;i++)assert.ok(frame());
  assert.equal(frame(),false);
  assert.equal(clips.length,1);
  assert.ok(clips[0].length<8*16000);
});

test("six quiet seconds end only the optional follow-up, once",()=>{
  const events:any[]=[];
  let capture!: {process(inputs:Float32Array[][]):boolean};
  runInNewContext(readFileSync(new URL("../src/shell/hub-capture.js",import.meta.url),"utf8"),{
    AudioWorkletProcessor:class {port={postMessage:(event:unknown)=>events.push(event)};},
    registerProcessor:(_name:string,Processor:new(options:object)=>typeof capture)=>{
      capture=new Processor({processorOptions:{wake:true,follow:true}});
    },
  });
  const silence=[[new Float32Array(128)]];
  for(let i=0;i<749;i++)assert.ok(capture.process(silence));
  assert.equal(events.length,0);
  assert.ok(capture.process(silence));
  assert.equal(events[0].quiet,true);
  for(let i=0;i<1600;i++)assert.ok(capture.process(silence));
  assert.equal(events.length,1);
});

test("a word beginning just before six seconds can finish afterwards",()=>{
  const events:any[]=[];
  let capture!: {process(inputs:Float32Array[][]):boolean};
  runInNewContext(readFileSync(new URL("../src/shell/hub-capture.js",import.meta.url),"utf8"),{
    AudioWorkletProcessor:class {port={postMessage:(event:unknown)=>events.push(event)};},
    registerProcessor:(_name:string,Processor:new(options:object)=>typeof capture)=>{
      capture=new Processor({processorOptions:{wake:true,follow:true}});
    },
  });
  const silence=[[new Float32Array(128)]], voice=[[new Float32Array(128).fill(.12)]];
  for(let i=0;i<749;i++)assert.ok(capture.process(silence));
  for(let i=0;i<250;i++)assert.ok(capture.process(voice));
  for(let i=0;i<174;i++)assert.ok(capture.process(silence));
  assert.equal(capture.process(silence),false);
  assert.equal(events.length,1);
  assert.equal(events[0].length,1059*128);
});

const sound = Buffer.alloc(16000, 11);
test("short, silent, oversized and malformed clips do not reach the engine", () => {
  assert.deepEqual(commandWindow(6*32000),["-ac","512"]);
  assert.deepEqual(commandWindow(6*32000+2),[]);
  assert.deepEqual(commandWindow(MAX_AUDIO),[]);
  for(const pcm of [Buffer.alloc(16000), sound.subarray(0, 100), sound.subarray(1), Buffer.alloc(MAX_AUDIO+2)])
    assert.throws(()=>validateAudio(pcm));
  validateAudio(sound);
  const padded=trimRoom(Buffer.concat([Buffer.alloc(50000),sound,Buffer.alloc(24000)]));
  assert.equal(padded.length,sound.length+16000);
  assert.deepEqual(trimRoom(sound),sound);
  assert.deepEqual(padded.subarray(8000,-8000),sound);
  const wav=wave(sound);
  assert.equal(wav.readUInt32LE(24),16000);
  assert.equal(wav.readUInt16LE(22),1);
  assert.equal(wav.readUInt32LE(40),sound.length);
  assert.deepEqual(wav.subarray(44),sound);
  assert.equal(localSpeech({HUB_VOICE:"off"}),undefined);
  assert.equal(localSpeech({HUB_WHISPER_BIN:"relative"}),undefined);
});

test("only a paired screen or the host can dictate and a transcript has no authority", {timeout:20000}, async t=>{
  const db=openDatabase(":memory:");
  const extensions=fileURLToPath(new URL("../src/extensions",import.meta.url));
  const wall=new Wall(db,loadRegistry(extensions),{test:false,tickMs:30000,weather:false});
  const paths:Paths={extensions,shell:fileURLToPath(new URL("../src/shell",import.meta.url)),art:"",sceneBuild:""};
  const token=screenToken(db);
  const a=await freePort(), b=await freePort();
  const origin="http://127.0.0.1:"+a, phone="http://127.0.0.1:"+b;
  const host=await startServer(wall,paths,a,token);
  const pairing=wall.phone=new Pairing(db,b);
  const client=await startPhoneServer(wall,pairing,paths,b,"127.0.0.1",token);
  t.after(()=>{for(const s of [host,client]){s.closeAllConnections();s.close();}wall.stop();db.close();});
  const pair=await fetch(phone+"/pair",{method:"POST",headers:{"content-type":"application/json",origin:phone},body:JSON.stringify({code:pairing.code})});
  const cookie=pair.headers.get("set-cookie")!.split(";")[0];
  const ask=(url:string,auth:Record<string,string>,pcm:Buffer=sound)=>fetch(url+"/api/speech",{
    method:"POST",headers:{origin:url,"content-type":"audio/pcm",...auth},body:new Uint8Array(pcm)});
  const auth={"x-meadow-token":token};
  const warm=(url:string,credentials:Record<string,string>)=>fetch(url+"/api/hub",{
    method:"POST",headers:{origin:url,"content-type":"application/json",...credentials},
    body:JSON.stringify({action:"prepareReply",params:{}})});
  assert.equal((await warm(origin,{})).status,403);
  assert.equal((await warm(phone,{cookie})).status,403);
  const speak=(url:string,auth:Record<string,string>,text="Hello",voice="heart")=>fetch(url+"/api/hub",{
    method:"POST",headers:{origin:url,"content-type":"application/json",...auth},
    body:JSON.stringify({action:"speakReply",params:{text,voice}})});
  assert.equal((await speak(origin,{})).status,403);
  assert.equal((await speak(phone,{cookie})).status,403);
  assert.equal((await speak(origin,auth,"x".repeat(361))).status,400);
  assert.equal((await speak(origin,auth,"Hello","other")).status,400);
  if(replyEnabled()){
    const r=await speak(origin,auth);
    assert.equal(r.status,200);
    assert.equal(r.headers.get("content-type"),"audio/wav");
    assert.equal(r.headers.get("cache-control"),"no-store");
    const wav=Buffer.from(await r.arrayBuffer());
    assert.equal(wav.readUInt32LE(24),24000);
    assert.equal(wav.readUInt32LE(40),wav.length-44);
  }else assert.equal((await speak(origin,auth)).status,503);
  assert.equal((await ask(origin,auth)).status,503);
  let hits=0;
  paths.listen=async pcm=>{hits++;assert.deepEqual(pcm,sound);return "Add task wash the car";};
  assert.equal((await ask(origin,{})).status,403);
  assert.equal((await ask(origin,{...auth,origin:phone})).status,403);
  assert.equal((await ask(phone,{})).status,401);
  assert.equal((await ask(phone,{cookie,origin})).status,403);
  assert.equal((await ask(phone,{cookie,"content-type":"text/plain"})).status,415);
  assert.equal((await ask(phone,{cookie},Buffer.alloc(16000))).status,422);
  assert.equal((await ask(phone,{cookie},Buffer.alloc(MAX_AUDIO+2))).status,413);
  assert.equal(hits,0);
  for(const r of [await ask(origin,auth),await ask(phone,{cookie})]){
    assert.equal(r.status,200);
    assert.equal(r.headers.get("cache-control"),"no-store");
    assert.deepEqual(await r.json(),{ok:true,result:{text:"Add task wash the car"}});
  }
  assert.deepEqual((hubRequest(wall,WALL,"home",{}) as {tasks:unknown[]}).tasks,[]);
  const started=Promise.withResolvers<void>(), finish=Promise.withResolvers<string>();
  paths.listen=async()=>{started.resolve();return finish.promise;};
  const pending=ask(phone,{cookie});
  await started.promise;
  assert.equal((await ask(origin,auth)).status,429);
  assert.ok(pairing.remove(pairing.devices()[0].id));
  finish.resolve("No longer paired");
  assert.equal((await pending).status,401);
  assert.equal((await ask(origin,auth)).status,200);
});

test("only the below-normal speech child requests normal priority",()=>{
  const writes:number[][]=[];
  const set=(pid:number,value:number)=>{writes.push([pid,value]);};
  for(const priority of [19,10,0,-7,-14,-20])interactiveSpeech(27,()=>priority,set);
  interactiveSpeech(undefined,()=>10,set);
  interactiveSpeech(77,()=>{throw Error("exited");},set);
  interactiveSpeech(78,()=>10,()=>{throw Error("denied");});
  assert.deepEqual(writes,[[27,0]]);
});
