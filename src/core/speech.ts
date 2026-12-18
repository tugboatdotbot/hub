// Shared engine contract: a single short 16 kHz mono PCM utterance in,
// editable words out. No account, history, assistant, or action dispatcher.
import { constants, getPriority, setPriority } from "node:os";
import { spawn } from "node:child_process";
import { voiceSelection, type RecognitionStatus, type VoiceFiles } from "./voice-files.ts";
import { threads, whisperArgs } from "./vendor/tugboat-shared/speech.ts";
import { Refusal } from "./refusal.ts";

export const MAX_AUDIO = 16000 * 2 * 15;
export type Transcriber = (pcm: Buffer, signal: AbortSignal) => Promise<string>;

export function wave(pcm: Buffer, rate: 16000|24000=16000) {
  // Never pass a client-provided filename, container, or decoder option.
  const header = Buffer.alloc(44);
  header.write("RIFF"); header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate*2, 28);
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export function validateAudio(pcm: Buffer) {
  if (pcm.length > MAX_AUDIO) throw new Refusal(413, "Keep the request under 15 seconds.");
  if (pcm.length < 6400 || pcm.length % 2) throw new Refusal(400, "Try a slightly longer request.");
  // Silence frequently turns into plausible words in speech models.
  let strong = 0;
  for (let i = 0; i < pcm.length; i += 2) if (Math.abs(pcm.readInt16LE(i)) >= 220) strong++;
  if (strong < 160) throw new Refusal(422, "I couldn’t hear speech. Try speaking closer to the microphone.");
}

// Keep a quarter second on either side so quiet consonants survive, while
// different microphone startup delays give the decoder similar input.
export function trimRoom(pcm: Buffer) {
  let first=0, end=pcm.length;
  while(first<end && Math.abs(pcm.readInt16LE(first))<350)first+=2;
  while(end>first && Math.abs(pcm.readInt16LE(end-2))<350)end-=2;
  if(first===end)return pcm;
  return pcm.subarray(Math.max(0,first-8000),Math.min(pcm.length,end+8000));
}

// At 50 encoder steps per second, 512 steps cover over ten seconds.
// Leave ample padding for a short command. Never truncate a longer one.
export function commandWindow(bytes:number){
  return bytes<=6*16000*2?["-ac","512"]:[];
}

// A scheduled Windows home can run below normal. The decoder and reply
// worker inherit that setting. Leave the home and all other priorities alone.
export function interactiveSpeech(pid:number|undefined,read:(id:number)=>number=getPriority,write:(id:number,value:number)=>void=setPriority){
  if(!pid)return;
  try{
    if(read(pid)===constants.priority.PRIORITY_BELOW_NORMAL)
      write(pid,constants.priority.PRIORITY_NORMAL);
  }catch{ /* The process can exit first. Keep recognition usable without tuning. */ }
}

// One decoder for the lifetime of the home. A setup change on disk applies
// next start, never between a wake phrase and its command.
export function localRecognition(env: NodeJS.ProcessEnv = process.env) {
  const {files,status}=voiceSelection(env);
  const listen=files?decoder(files):undefined;
  function recognition():RecognitionStatus{
    const {status:saved,files:next}=voiceSelection(env);
    const same=files&&files.model===next?.model&&files.cli===next.cli;
    const current=files&&!same&&!files.valid()?
      {choice:status.choice,active:undefined,reason:"The speech files changed. Check voice setup on the home PC."}:status;
    if(current.choice===saved.choice&&current.active===saved.active)return saved;
    const pending=saved.active?"Restart Hub on the home PC to use "+saved.choice+
      (saved.choice===saved.active?"":" ("+saved.active+")")+".":
      "Saved choice · "+saved.choice+". "+saved.reason;
    const reason=!files&&saved.active?"Recognition wasn’t ready when Hub started.":current.reason;
    return {...current,reason,pending};
  }
  return {listen,recognition};
}

export function localSpeech(env: NodeJS.ProcessEnv = process.env): Transcriber | undefined {
  return localRecognition(env).listen;
}

function decoder(files:VoiceFiles):Transcriber{
  const { cli, model } = files;
  // Supply vocabulary, never a complete actionable phrase, an item from
  // this home or words from an earlier turn.
  const args=whisperArgs({input:"stdin",model,threads:threads(files.name==="base.en"?4:10),language:"en",
    prompt:"Hey Tugboat. A home dashboard with an applet store. Timers, a shopping list, groceries and widgets."});
  return (pcm, signal) => new Promise((resolve, reject) => {
    if(!files.valid())return reject(new Refusal(503,"Check voice setup on the home PC. Try typing."));
    // Whisper's default output stem "-" suppresses console text for stdin.
    // Give it a stem, but enable no file outputs. No audio or text file.
    const audio=trimRoom(pcm);
    const child = spawn(cli, [...commandWindow(audio.length),...args], { windowsHide:true, signal,
      stdio:["pipe","pipe","ignore"], timeout:30000 });
    let words = "";
    const unavailable = () => reject(new Refusal(503, "Local speech is unavailable. Try typing."));
    child.on("error", unavailable);
    if(process.platform==="win32")interactiveSpeech(child.pid);
    child.stdin.on("error", () => { /* exit status below */ });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => {
      if (words.length > 4096) return;
      words += chunk;
      if (words.length > 4096) child.kill();
    });
    child.on("close", code => {
      if (code !== 0 || signal.aborted) return unavailable();
      const text = words.trim().replace(/\s+/g," ");
      if (!text || /^\[.*\]$|^\(.*\)$/.test(text))
        return reject(new Refusal(422, "No clear words. Please try again."));
      if (text.length > 500) return reject(new Refusal(413, "Try a shorter request."));
      resolve(text);
    });
    child.stdin.end(wave(audio));
  });
}
