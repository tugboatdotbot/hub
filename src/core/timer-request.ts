// Only an entire, unambiguous duration may run without confirmation.
// Keep words that could name a timer out of the duration grammar.
const small="zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens="twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
function number(s:string){
  if(/^\d{1,5}$/.test(s))return Number(s);
  if(s==="a"||s==="an")return 1;
  const n=small.indexOf(s);
  if(n>=0)return n;
  const [ten,one,extra]=s.split(/[ -]/);
  const i=tens.indexOf(ten),j=small.indexOf(one);
  if(i<0||extra!==undefined||one!==undefined&&(j<1||j>9))return NaN;
  return (i+2)*10+(one?j:0);
}

export function durationSeconds(input:string):number|undefined{
  const text=input.toLowerCase().trim().replace(/\s+/g," ");
  if(/^(?:a )?quarter (?:of )?an? hour$/.test(text))return 900;
  if(/^half (?:of )?an? hour$/.test(text))return 1800;
  if(/^half (?:of )?a minute$/.test(text))return 30;
  const half=/^(.+?) and a half (hours?|minutes?)$/.exec(text)??/^(.+?) (hours?|minutes?) and a half$/.exec(text);
  if(half){
    const n=number(half[1]),seconds=(n+.5)*(half[2].startsWith("h")?3600:60);
    return n>0&&seconds<=86400?seconds:undefined;
  }
  // Require descending units. An explicit connector must have another
  // complete part. Reject 1:30, bare numbers, options and trailing clauses.
  let rest=text,previous=Infinity,total=0;
  while(rest){
    const part=/^([\w -]+?)(?:[ -]|(?<=\d))(hours?|hrs?|minutes?|mins?|seconds?|secs?|[hms])\b/.exec(rest);
    if(!part)return;
    const n=number(part[1]),scale=part[2][0]==="h"?3600:part[2][0]==="m"?60:1;
    if(!(n>0)||scale>=previous||total>0&&n>59)return;
    total+=n*scale;
    previous=scale;
    rest=rest.slice(part[0].length);
    if(!rest)break;
    const join=/^,? (?:and )?/.exec(rest);
    if(!join)return;
    rest=rest.slice(join[0].length);
    if(!rest)return;
  }
  return total>=1&&total<=86400?total:undefined;
}

export function durationWords(seconds:number){
  const h=Math.floor(seconds/3600),m=Math.floor(seconds/60)%60,s=seconds%60;
  const words=(n:number,u:string)=>n?n+" "+u+(n===1?"":"s"):"";
  const parts=[words(h,"hour"),words(m,"minute"),words(s,"second")].filter(Boolean);
  return parts.length<2?parts[0]:parts.slice(0,-1).join(", ")+" and "+parts.at(-1);
}

export function timerLabel(seconds:number){
  const full=durationWords(seconds);
  // The timer store caps the wall label at 30 characters.
  return full.length<=30?full:Math.floor(seconds/3600)+"h "+Math.floor(seconds/60)%60+"m "+seconds%60+"s";
}

// Accept only a complete relative countdown. Dates, calendar times,
// alternate durations and other clauses must not initiate a timer.
export function relativeTimer(text:string){
  const match=/^count down (?:from )?(.+?)(?: for me)?$/i.exec(text)
    ?? /^(?:let (?:me|us) know|tell (?:me|us)|alert (?:me|us)) when (.+?) (?:is up|are up|has passed|have passed|has gone by|have gone by)$/i.exec(text)
    ?? /^(?:let (?:me|us) know|alert (?:me|us)) in (.+)$/i.exec(text);
  const seconds=match&&durationSeconds(match[1]);
  if(seconds)return {kind:"timer",seconds,label:timerLabel(seconds),named:false,relative:true} as const;
}

export function timerRequest(input:string){
  // A pause can split a single timer instruction into two sentences.
  // Join only the timer header. The entire duration must still parse.
  const text=input.replace(/^((?:set|start)(?: me)? (?:a |the )?timer)[.,] (?=for )/i,"$1 ")
    .replace(/^(?:start|set)(?: me)? /i,"").replace(/^(?:a|the) (?=timer\b)/i,"");
  // “A minute timer” uses “a” as the number. “A five minute timer” does not.
  const trailing=/^(.+) timer(?: (?:called|named|for) (?:the )?(.+))?$/i.exec(text);
  const leading=/^timer (?:for )?(.+?)(?: (?:called|named|for) (?:the )?(.+))?$/i.exec(text);
  const named=/^(?:an? |the )?(.+) timer for (.+)$/i.exec(text);
  const duration=leading?.[1]??trailing?.[1];
  let seconds=duration&&(durationSeconds(duration)??(trailing?durationSeconds(duration.replace(/^an? /i,"")):undefined)
    ??(leading&&/^(minute|second|hour)$/i.test(duration)?durationSeconds("one "+duration):undefined));
  let name=leading?.[2]??trailing?.[2];
  if(!seconds&&named){
    seconds=durationSeconds(named[2]);
    name=named[1];
  }
  if(!seconds)return;
  if(name){
    if(name.length>30||!/^\p{L}[\p{L}\p{M}' -]*$/u.test(name)||
       /\b(?:and|or|then|if|not|don't|no|instead|start|set|stop|cancel|timer|add|remove|leave|seconds?|minutes?|hours?)\b/i.test(name))return;
    return {kind:"timer",seconds,label:name,named:true} as const;
  }
  return {kind:"timer",seconds,label:timerLabel(seconds),named:false} as const;
}
