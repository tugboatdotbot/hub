// A screen keeps the subject of the last answer. Never retain words, a
// household record, a person's identity, or the text of an answer here.
const day="today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday";
const dateOnly=new RegExp("^("+day+")$");
const forecastPart=new RegExp("^(?:(this|"+day+") )?(morning|afternoon|evening|night)$");
const prompts={weather:"Weather",rain:"Will it rain",temperature:"Temperature",timing:"What time will it rain"};

function shorthand(words){
  return words.trim().toLowerCase().replace(/’/g,"'").replace(/[.!?,]+$/,"")
    .replace(/\s+/g," ").replace(/^and[ ,]+/,"").replace(/^(?:what|how) about /,"")
    .replace(/,? please$/,"");
}

export function stopsListening(words){
  const text=words.toLowerCase().replace(/[.,!?]/g," ").replace(/\s+/g," ").trim();
  return /^(?:(?:can|could|would) you )?(?:please )?stop listening(?: please)?$/.test(text);
}

export function endsConversation(words){
  const text=words.trim().toLowerCase().replace(/’/g,"'").replace(/[.,!?]/g," ").replace(/\s+/g," ").trim();
  return /^(?:(?:ok(?:ay)?|alright) )?(?:thanks(?: a lot)?|thank you(?: very much)?|never ?mind|that's (?:all|it)|that is all|i'm done|we're done|stop(?: listening)?|cancel|goodbye)(?: tug ?boat| please| thanks| thank you| that's all)?$/.test(text);
}

export function questionMemory(handsFree=false){
  let last;
  function clear(){last=undefined;}
  // A recognizer can turn "and add" into "an ad", or "too" into
  // "to". Never turn the uncertain words into a command. Offer one
  // fresh chance after a grocery, without repeating any room speech.
  function retryItem(words){
    if(!handsFree||last?.kind!=="list"||last.retried)return false;
    const line=words.trim().replace(/[.!]+$/,"");
    if(line.length>60||/\b(?:not|never|no|don't|instead|for|my|please|remove|cancel|minus|plus|it|we|they|you|he|she|i|timer|calendar|list|note|widget|applet|tasks?)\b/i.test(line))return false;
    if(!/^(?:(?:an add?|and) [\p{L}\p{N} ’'-]+,? (?:too|as well)|add [\p{L}\p{N} ’'-]+ to)$/iu.test(line))return false;
    last.retried=true;
    return true;
  }
  function remember(result){
    clear();
    const {kind}=result;
    // In hands-free mode the recorder owns expiry. A long spoken answer
    // must not eat into the next six seconds.
    const until=handsFree?Infinity:Date.now()+120000;
    if(kind==="weather"){
      const {topic,when,period,timing}=result;
      last={kind,topic,when,period,timing,until};
    }else if(kind==="agenda")last={kind,mine:result.mine,until};
    else if(kind==="date"||kind==="timers"||kind==="timer"||(handsFree&&kind==="list"))last={kind,until};
  }
  function resolve(words){
    if(!last||Date.now()>=last.until){clear();return words;}
    const text=shorthand(words);
    const date=dateOnly.exec(text)?.[1];
    if(last.kind==="agenda"&&date)return "Show "+(last.mine?"my":"our")+" calendar for "+date;
    if(last.kind==="date"&&(date==="today"||date==="tomorrow"))return "What day is it "+date+"?";
    // Carry only the subject. Never infer a write from a bare item,
    // duration, "yes" or a question. The server still checks the full intent.
    const request=words.trim().replace(/[.!?]+$/,"").replace(/,? please$/i,"")
      .replace(/^(?:and[ ,]+)?(?:(?:can|could|would) you )?(?:please[ ,]+)?(?:also )?/i,"");
    if(handsFree&&last.kind==="list"){
      const addition=/^add ([\p{L}\p{N}][\p{L}\p{N} ’'-]{0,47}?)(?:,? (?:too|as well))?$/iu.exec(request);
      if(addition&&!/\b(?:to|on|for|into|from|my|our|instead|then|that|this|it|more|another|also|please|plus|minus|times|equals|together|list|calendar|reminder|event|note|widget|applet|app|counter|checklist|appointment|tasks?|timers?|no|never|not|don['’]t|unless|maybe|if|except|without|but)\b/i.test(addition[1]))
        return "Add "+addition[1]+" to the shopping list";
    }
    if(handsFree&&(last.kind==="timer"||last.kind==="timers")){
      const another=/^(?:set|start) another(?: one| timer)? for (.+)$/i.exec(request);
      if(another)return "Set a timer for "+another[1];
    }
    if((last.kind==="timer"||last.kind==="timers")&&/^(?:now|how long|how much longer|how much (?:is )?left|how long now|are they done|is it done|how (?:much time|long)(?: is)? (?:left|remaining) on (?:it|that one)|how's (?:that|the) timer doing)$/.test(text))
      return "Show timers";
    if(last.kind!=="weather")return words;

    // An explicit day starts a new range. A period or a change of subject
    // alone stays on the most recently requested day.
    const {when,period,topic,timing}=last;
    let prompt=prompts[timing?"timing":topic];
    if(date)return prompt+" "+date;
    if(text==="tonight")return prompt+" tonight";
    const part=forecastPart.exec(text.replace(/^(?:in )?the /,""));
    if(part)return prompt+" "+(part[1]||(when==="now"?"this":when))+" "+part[2];
    if(/^(?:(?:at )?what time|when)(?: (?:exactly|will it rain|is it going to rain|is rain most likely))?$/.test(text)){
      if(topic==="temperature"&&!text.endsWith("rain")&&!text.endsWith("likely"))return words;
      prompt=prompts.timing;
    }else if(/^(?:(?:any |the |chance of )?rain|will it rain|is it (?:going to|gonna) rain|(?:will|do) (?:i|we) need (?:an?|my) umbrella|what(?:'s| is) the chance of rain)$/.test(text))prompt=prompts.rain;
    else if(/^(?:(?:the )?(?:high|low|temperature|temp)|what(?:'s| is) the (?:high|low|temperature)|how (?:hot|cold|warm|cool)(?: (?:will it (?:be|get)|is it going to (?:be|get)))?)$/.test(text))prompt=prompts.temperature;
    else if(/^(?:the )?(?:forecast|weather)$/.test(text))prompt=prompts.weather;
    else return words;
    return [prompt,when==="now"?null:when,period].filter(Boolean).join(" ");
  }
  return {clear,remember,resolve,retryItem};
}
