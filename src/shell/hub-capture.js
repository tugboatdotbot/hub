// Mono, signed 16-bit PCM. Stop at a pause rather than slicing a long
// instruction into a shorter one that might be mistaken for a command.
class Capture extends AudioWorkletProcessor {
  constructor(options){
    super();
    this.wake=options?.processorOptions?.wake===true;
    this.previews=options?.processorOptions?.provisional===true?(this.wake?2:1):0;
    this.previewLoud=0;
    this.follow=this.wake&&options.processorOptions.follow===true;
  }
  samples=new Int16Array(16000*15);
  length=0;
  loud=0;
  quiet=0;
  threshold=330*330;
  room=0;
  low=Infinity;
  high=0;
  process(inputs) {
    const frame=inputs[0]?.[0];
    if(!frame)return true;
    if(this.length+frame.length>this.samples.length) {
      this.port.postMessage({error:"Time limit reached. Try a shorter request."});
      return false;
    }
    let power=0;
    for(const x of frame){
      power+=x*x;
      this.samples[this.length++]=Math.max(-32768,Math.min(32767,Math.round(x*32767)));
    }
    // Match the native Android capture. Sample only a steady background
    // during the first 240 ms. Never adjust to the middle of a command.
    power*=32767*32767;
    const mean=power/frame.length;
    if(this.length-frame.length<3840){
      this.room+=power;
      this.low=Math.min(this.low,mean);
      this.high=Math.max(this.high,mean);
      if(this.length>=3840 && this.high<=this.low*8 && this.room/this.length<=1000*1000){
        this.threshold=Math.max(this.threshold,4*this.room/this.length);
        if(this.threshold>330*330)this.loud=this.quiet=0;
      }
    }
    if(mean>this.threshold){this.loud+=frame.length;this.quiet=0;}
    else {
      this.quiet+=frame.length;
      if(this.quiet>3200&&this.loud<1920)this.loud=0;
    }
    // Recognition can overlap the last 920 ms of quiet. Never end a
    // turn or send a command here. A pause after “Hey Tugboat” can use
    // the first preview. Allow one more after 120 ms of new speech.
    if(this.previews && this.loud-this.previewLoud>=1920 && this.quiet>=7680){
      this.previews--;
      this.previewLoud=this.loud;
      const candidate=this.samples.slice(0,this.length-this.quiet+7680);
      this.port.postMessage({candidate},[candidate.buffer]);
    }
    if(this.loud>=1920 && this.quiet>=22400) {
      const result=this.samples.slice(0,this.length-this.quiet+7680);
      this.port.postMessage(result,[result.buffer]);
      return false;
    }
    if(this.loud<1920&&this.length>=96000){
      // A word can begin in the last frame of the window. Confirm that
      // same sound for up to 120 ms, never give a later onset a new window.
      if(this.follow&&this.quiet===0)return true;
      if(this.wake){
        if(this.follow){
          this.follow=false;
          this.port.postMessage({quiet:true});
        }
        // Keep half a second of pre-roll while the room is quiet.
        this.samples.copyWithin(0,this.length-8000,this.length);
        this.length=8000;
        return true;
      }
      this.port.postMessage({error:"No speech detected. Try again."});
      return false;
    }
    return true;
  }
}
registerProcessor("hub-capture",Capture);
