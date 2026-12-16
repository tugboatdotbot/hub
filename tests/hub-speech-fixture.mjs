// Feed only test transcripts. A real microphone may never open in these checks.
export async function speechFixture(p){
  await p.addInitScript(()=>{
    localStorage.setItem("hub.spoken","on");
    localStorage.setItem("hub.replyVoice","device:mock");
    window.SpeechRecognition=class{
      start(){window.recognition=this;}
      abort(){}
    };
    navigator.mediaDevices.getUserMedia=async()=>{throw Error("No mic in this check");};
    window.responses=[];
    window.SpeechSynthesisUtterance=class{constructor(words){this.text=words;}};
    Object.defineProperty(window,"speechSynthesis",{value:{
      getVoices:()=>[{lang:"en-US",voiceURI:"mock",name:"Test only",localService:true}],
      addEventListener(){},cancel(){},speak(line){responses.push(line.text);line.onend();}
    }});
  });
  return async text=>{
    await p.locator("#speak").click();
    await p.evaluate(transcript=>window.recognition.onresult({results:[[{transcript}]]}),text);
  };
}
