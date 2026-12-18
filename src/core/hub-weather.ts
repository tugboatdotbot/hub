// Voice and typed Ask read the same forecast as the wall. A question never
// sends a location, requests another town or triggers a network fetch.
import {addDays,dayOf,momentAt,weekdayOf} from "../shared/days.js";
import {hourLabel} from "./clock.ts";
import type {Forecast,Hour} from "./weather.ts";

const periods={
  morning:["06:00","12:00"],afternoon:["12:00","18:00"],evening:["18:00","24:00"]
} as const;
export const weekdays=["sunday","monday","tuesday","wednesday","thursday","friday","saturday"] as const;
type Question={kind:"weather",when:"now"|"today"|"tomorrow"|typeof weekdays[number],topic:"weather"|"temperature"|"rain",period?:keyof typeof periods,timing?:true};
const days=["today","tomorrow",...weekdays].join("|");
const date="(?:tonight|this (?:morning|afternoon|evening|night)|(?:"+days+")(?: (?:morning|afternoon|evening|night))?)";
const dated=new RegExp("(?:^| )(?:(?:on|for) )?("+date+")(?:'s)?(?= |$)");

export function missingForecast({when}:Question){
  if(when==="now"||when==="today")return "Forecast unavailable.";
  return "I don’t have a full forecast for "+(when==="tomorrow"?when:when[0].toUpperCase()+when.slice(1))+" yet.";
}

export function weatherQuestion(request:string):Question|undefined{
  let s=request.toLowerCase().trim().replace(/’/g,"'").replace(/[.?!]+$/,"")
    .replace(/[, ]+/g," ")
    .replace(/^(?:can|could|would) you (?:please )?/,"")
    .replace(/ for me$/,"")
    .replace(/^(?:tell me (?:about )?|let me know |do you know |(?:what|how) about )/,"")
    .replace(/\bit like out\b/,"it like outside")
    .replace(/\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday) in the (morning|afternoon|evening)\b/,"$1 $2")
    .replace(/^(?:if|whether) (?:it's|it is) /,"is it ")
    .replace(/^(?:if|whether) it will /,"will it ")
    .replace(/\bweather's (?:going to|gonna) be\b/,"weather is going to be");
  // A day can come before, inside or after the question. Remove at most
  // one. The rest must still be a complete local weather request.
  let when:Question["when"]="now";
  let period:Question["period"];
  const part=dated.exec(s);
  if(part){
    const [day,time]=part[1].replace(/^tonight$/,"today evening").split(" ");
    when=day==="this"?"today":day as Question["when"];
    if(time)period=time==="night"?"evening":time as Question["period"];
    s=s.replace(part[0]," ").trim().replace(/ +/g," ");
  }else s=s.replace(/ (?:right )?now$/,"");
  const answer=(topic:Question["topic"]):Question=>({kind:"weather",when,topic,...period?{period}:{}});
  if(/^(?:what (?:do we have|have we got) for (?:the )?weather|how(?:'s| is) (?:it )?looking for (?:the )?weather)$/.test(s))return answer("weather");
  if(/^(?:what (?:kind of )?weather (?:will we (?:get|have)|are we (?:having|expecting|going to (?:get|have)))|what (?:should|can) (?:i|we) expect (?:for|from) (?:the )?weather)$/.test(s))
    return answer("weather");
  if(/^(?:when|what time|at what time) (?:will it rain|is it (?:going to|supposed to|gonna) rain|is rain (?:expected|most likely))$/.test(s))
    return {...answer("rain"),timing:true};
  if(/^(?:will it rain|is it (?:going to rain|going to be raining|gonna rain|supposed to rain|raining)|(?:are we (?:getting|expecting|going to get|gonna get)|will we (?:get|have|see)) (?:any )?rain|(?:is there |what(?:'s| is) |what are )?(?:(?:a|the|any) )?chances? (?:of rain|(?:that )?it (?:will rain|rains))|(?:do|will) (?:i|we) need (?:an? |my )?umbrella|should i (?:take|bring) an umbrella|(?:any )?rain)$/.test(s))return answer("rain");
  if(/^(?:what(?:'s| is) it like outside|what will it be like(?: outside)?|how is it outside)$/.test(s))return answer("weather");
  if(/^(?:how (?:hot|cold|warm|cool) (?:will it|is it going to) get|what(?:'s| is) the (?:high|low) going to be)$/.test(s)){
    if(when==="now")when="today";
    return answer("temperature");
  }
  if(when!=="now"&&/^(?:what(?:'s| is| does| will)?|how(?:'s| is| does| will)?) (?:it )?(?:(?:going to|gonna|supposed to) )?(?:be like|like|look(?: like)?|looking)(?: weather[ -]?wise| outside)?$/.test(s)
    && /\b(?:weather[ -]?wise|outside|it)\b/.test(s))return answer("weather");
  if(/^(?:how (?:hot|cold|warm|cool) (?:is it (?:going to|gonna|supposed to)|will it) be|what(?:'s| is| will) (?:the )?(?:highs? and lows?|low and high)(?: be)?)$/.test(s)){
    if(when==="now")when="today";
    return answer("temperature");
  }
  s=s.replace(/^(?:show(?: me)?|check(?: on)?|give me|what(?:'s| is| does| will)?|how(?:'s| is| does| will)?) /,"")
    .replace(/^(?:(?:the |our )?local |the |our )/,"")
    .replace(/ outside$/,"")
    .replace(/^(weather|forecast|weather forecast) is$/,"$1")
    .replace(/ (?:is like|like|(?:(?:(?:is )?(?:going to|gonna|supposed to)|will|is) )?(?:be(?: like)?|looks?(?: like)?|looking(?: like)?))$/,"");
  if(/^(?:weather|forecast|weather forecast)$/.test(s))return answer("weather");
  if(when==="now"&&/^(?:high|low)$/.test(s))when="today";
  if(/^(?:temperature|temp|high|low)$/.test(s)||/^(?:hot|cold|warm) (?:is|will) it(?: be)?$/.test(s))return answer("temperature");
}

/** Use hourly periods within the home day. Never call a partial day a
 * daily high or low, or use one hourly percentage as a daily probability. */
export function forecastAnswer(question:Question,f:Forecast,t:number,failed:boolean):string{
  const {when,topic,period}=question;
  const unavailable=missingForecast(question);
  const age=t-f.fetchedAt;
  if(!Number.isFinite(age)||age<0||age>3*3600_000)return unavailable;
  const today=dayOf(t);
  const offset=when==="now"||when==="today"?0:when==="tomorrow"?1:(weekdays.indexOf(when)-weekdayOf(today)+7)%7;
  const day=addDays(today,offset);
  const [from,to]=period?periods[period]:["00:00","24:00"];
  const beginning=momentAt(day,from);
  const start=Math.max(t,beginning);
  const end=momentAt(day,to);
  if(period&&start>=end)return "That part of today has already passed.";
  const hours=f.hours.filter(h=>(when==="now"||h.start<end)&&h.end>start);
  const first=hours[0];
  if(!first||first.start>start||first.end<=start||!Number.isFinite(first.temp))return unavailable;
  const stale=failed||age>90*60_000;
  const warning=stale?"Forecast may be out of date. ":"";
  const degrees=(temp:number)=>Math.round(temp)+(first.unit==="C"?"°C":"°");
  const current=()=>warning+(stale?"The saved reading was ":"It’s ")+degrees(first.temp)+(first.sky?" and "+first.sky.toLowerCase()+".":".");
  if(when==="now"&&topic==="temperature")return current();
  const range=when==="now"?hours.slice(0,6):hours;
  if(range.some((h,i)=>!Number.isFinite(h.temp)||h.unit!==first.unit||h.end<=h.start||
    (i>0&&h.start!==range[i-1].end)))return unavailable;
  if(when!=="now"&&range.at(-1)!.end<end)return unavailable;
  const named=when[0].toUpperCase()+when.slice(1);
  const lead=period?(offset?named+" ":start>beginning?"For the rest of this ":"This ")+period:
    offset?named:when==="now"?"In the next few hours":"For the rest of today";
  function precipitation(periods:Hour[]){
    if((when==="now"&&periods.length<2)||periods.some(h=>h.pop==null))return "";
    const peak=periods.reduce((best,h)=>h.pop! > best.pop! ? h : best);
    if(peak.pop===0)return "It should stay dry.";
    if(question.timing){
      const peaks=periods.filter(h=>h.pop===peak.pop);
      if(peaks.length===periods.length)return "No single hour stands out. The chance of precipitation is "+Math.round(peak.pop!)+"% throughout.";
      const times=peaks.slice(0,2).map(h=>h.start<t?"now":"around "+hourLabel(h.start));
      const at=peaks.length>2?"at several times, first "+times[0]:times.join(" and ");
      return "The highest chance of precipitation is "+Math.round(peak.pop!)+"% "+at+".";
    }
    const around=periods.some(h=>h.pop!==peak.pop)?" around "+hourLabel(peak.start):"";
    return "The chance of precipitation peaks at "+Math.round(peak.pop!)+"%"+around+".";
  }
  const rain=precipitation(range);
  if(topic==="rain")return warning+lead+", "+(rain?rain[0].toLowerCase()+rain.slice(1):"I don’t have a reliable chance of precipitation.");
  if(when==="now")return current()+(rain?" "+rain:"");
  const temps=range.map(h=>h.temp);
  const point=period?range[Math.floor(range.length/2)].start:momentAt(day,"12:00");
  const sky=topic==="weather"&&range.find(h=>h.start<=point&&h.end>point)?.sky;
  const high=degrees(Math.max(...temps)),low=degrees(Math.min(...temps));
  // Keep the high and low in separate sentences. Expanded degrees and
  // numbers take much longer to synthesize than their written length suggests.
  const temperatures=high===low?"expect around "+high+".":"the high is "+high+". The low is "+low+".";
  const outlook=sky?sky.toLowerCase()+" at "+(period?hourLabel(point):"noon")+". "+
    temperatures[0].toUpperCase()+temperatures.slice(1):temperatures;
  return warning+lead+", "+outlook+(topic==="weather"&&rain?" "+rain:"");
}
