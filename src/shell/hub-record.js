// Capture only while a user-initiated session owns the microphone.
// An AudioWorklet runs at the context's 16 kHz rate, separate from rendering.
export async function record(signal, onStart, wake=false, onQuiet,onCandidate) {
  let context, node, stream;
  const release=()=>{
    for(const track of stream?.getTracks()||[])track.stop();
    node?.disconnect();
    context?.close().catch(()=>{});
  };
  try {
    signal.throwIfAborted();
    context=new AudioContext({sampleRate:16000});
    if(context.sampleRate!==16000)throw Error("This microphone can’t use local speech.");
    await context.resume();
    await context.audioWorklet.addModule("/shell/hub-capture.js");
    signal.throwIfAborted();
    node=new AudioWorkletNode(context,"hub-capture",{processorOptions:{wake,follow:!!onQuiet,provisional:!!onCandidate}});
    stream=await navigator.mediaDevices.getUserMedia({audio:{
      channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true
    },video:false});
    signal.throwIfAborted();
    const source=context.createMediaStreamSource(stream);
    return await new Promise((resolve,reject)=>{
      signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
      node.onprocessorerror=()=>reject(Error("Recording stopped. Try again."));
      node.port.onmessage=({data})=>{
        if(data.candidate){onCandidate?.(data.candidate);return;}
        if(data.quiet){onQuiet?.();return;}
        if(data.error)reject(Error(data.error));
        else resolve(data);
      };
      source.connect(node);
      // The processor never copies the microphone to its output.
      node.connect(context.destination);
      onStart();
    });
  } finally { release(); }
}
