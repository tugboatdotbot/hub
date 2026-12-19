// Publisher origins and local clocks are trusted configuration. Datasets,
// observation times, numeric measures and station names come from discovery.
// No per-dataset URLs, field IDs or provider-generated SQL are installed.
import type { PublicAdapter, PublicSource, PublicJSON } from "./public-types.ts";
const discovery="api.us.socrata.com";
const portals:Record<string,[string,string]>={
  Chicago:["data.cityofchicago.org","America/Chicago"],
  Seattle:["cos-data.seattle.gov","America/Los_Angeles"],
  Norfolk:["data.norfolk.gov","America/New_York"],
  Austin:["datahub.austintexas.gov","America/Chicago"],
  "New York":["data.cityofnewyork.us","America/New_York"],
  "San Francisco":["data.sfgov.org","America/Los_Angeles"],
  "Los Angeles":["data.lacity.org","America/Los_Angeles"],
  Dallas:["www.dallasopendata.com","America/Chicago"],
  "New Orleans":["data.nola.gov","America/Chicago"],
  Edmonton:["data.edmonton.ca","America/Edmonton"],
  Calgary:["data.calgary.ca","America/Edmonton"],
  Winnipeg:["data.winnipeg.ca","America/Winnipeg"],
};
export const cityNames=Object.keys(portals);
const col=(x:unknown):x is string=>typeof x==="string"&&/^[a-z_][a-z0-9_]{0,60}$/.test(x);
const text=(x:unknown,n:number):x is string=>typeof x==="string"&&x.trim().length>0&&x.length<=n&&
  !/[\p{C}<>@]|https?:|www\./iu.test(x);
const station=(x:unknown):x is string=>text(x,70)&&/^[\p{L}\p{N} .()&/#'-]+$/u.test(x)&&!/^\d+\s+/.test(x);
const siteColumn=/^(?:(?:station|site|beach|sensor)(?:_name)?|location)$/;
const words=(x:string)=>x.toLowerCase().match(/[a-z0-9]+/g)??[];
const idOK=(id:unknown):id is string=>typeof id==="string"&&/^[a-z0-9]{4}-[a-z0-9]{4}$/.test(id);
const denied=/\b(ssn|identifier|latitude|longitude|account|contact|phone|tel|license|address|person|email|id|zip|postal|parcel|password|token|name)\b/i;
const units:[RegExp,string][]=[
  [/\b(?:meters?|metres?) per second\b|\bm\/s\b/i,"m/s"],
  [/\b(?:km\/h|kph|kilomet(?:ers?|res?) per hour)\b/i,"km/h"],
  [/\b(?:mph|miles? per hour)\b/i,"mph"], [/\b(?:celsius|centigrade|degrees? C)\b|°C\b|\(C\)/i,"°C"],
  [/\bfahrenheit\b|°F\b|\(F\)/i,"°F"], [/\bpercent(?:age)?\b|%/i,"%"],
  [/\b(?:feet|ft)\b/i,"ft"],[/\bmm\b/i,"mm"],[/\b(?:meters?|metres?)\b/i,"m"],
  [/\b(?:hPa|mbars?)\b/i,"hPa"],[/\bseconds?\b/i,"s"]
];
const info=(domain:string,id:string)=>"https://"+domain+"/d/"+id;
const hour=3600000;
const maxAge=24*hour;
function valid(s:PublicSource){
  if(s?.family!=="city"||!Object.hasOwn(portals,s.publisher)||!s.params||!idOK(s.id)||!text(s.title,100))return false;
  const p=s.params;
  return s.url===info(portals[s.publisher][0],s.id)&&col(p.measure)&&col(p.time)&&text(p.label,40)&&
    !denied.test(words(p.measure+" "+p.label).join(" "))&&(p.unit===""||units.some(u=>u[1]===p.unit))&&
    (p.site===""&&p.station===""||col(p.site)&&station(p.station)&&siteColumn.test(p.site));
}
// Socrata floating timestamps are wall times. Convert with the publisher's
// clock, never the user's timezone. Reject missing and ambiguous DST hours.
function instant(value:unknown,zone:string){
  if(typeof value!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)?$/.test(value))return NaN;
  if(/Z|[+-]\d\d:\d\d$/.test(value))return Date.parse(value);
  const asUTC=Date.parse(value+"Z");
  if(!Number.isFinite(asUTC))return NaN;
  const fmt=new Intl.DateTimeFormat("en-US",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",
    hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
  const local=(n:number)=>{
    const f=Object.fromEntries(fmt.formatToParts(n).map(x=>[x.type,x.value]));
    return Date.UTC(+f.year,+f.month-1,+f.day,+f.hour,+f.minute,+f.second);
  };
  const want=Math.floor(asUTC/1000)*1000;
  const offsets=new Set([want-24*hour,want+24*hour].map(n=>n-local(n)));
  const matches=[...offsets].map(delta=>want+delta).filter(n=>local(n)===want);
  return matches.length===1?matches[0]:NaN;
}
// Limit the query to recent publisher-local observations. Some otherwise
// useful datasets sort a malformed year (or a scheduled future row) first.
function localStamp(t:number,zone:string){
  const fmt=new Intl.DateTimeFormat("en-US",{timeZone:zone,year:"numeric",month:"2-digit",day:"2-digit",
    hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
  const f=Object.fromEntries(fmt.formatToParts(t).map(x=>[x.type,x.value]));
  return f.year+"-"+f.month+"-"+f.day+"T"+f.hour+":"+f.minute+":"+f.second;
}
async function rows(get:PublicJSON,domain:string,id:string,measure:string,time:string,site:string,name:string,now:number,zone:string){
  const window=time+" >= '"+localStamp(now-maxAge,zone)+"' AND "+time+" <= '"+localStamp(now,zone)+"'";
  const query=new URLSearchParams({
    $select:[measure,time,site].filter(Boolean).join(","),
    $where:window+" AND "+measure+" IS NOT NULL"+(name?" AND "+site+"='"+name.replaceAll("'","''")+"'":""),
    $order:time+" DESC"+(site?","+site+" ASC":""),$limit:site&&!name?"25":"1"
  });
  const data=await get("https://"+domain+"/resource/"+id+".json?"+query);
  if(!Array.isArray(data)||!data.length)throw Error("No readings available.");
  return data;
}
function measures(r:any,metric:string){
  if(![r.columns_field_name,r.columns_name,r.columns_datatype].every(Array.isArray))return [];
  const keys=words(metric);
  const columns=r.columns_field_name.slice(0,150).flatMap((field:unknown,i:number)=>{
    const original=r.columns_name[i];
    if(!text(original,100))return [];
    const label=original.length>40?original.slice(0,39).trim()+"…":original;
    const type=r.columns_datatype[i];
    if(!col(field)||!text(label,40))return [];
    const names=words(field+" "+original);
    const desc=r.columns_description?.[i];
    const description=typeof desc==="string"?desc.slice(0,180):"";
    return [{field,label,type,names,description}];
  }) as {field:string;label:string;type:string;names:string[];description:string}[];
  const dates=columns.filter(c=>["Calendar date","Date","Floating timestamp","Fixed timestamp"].includes(c.type)&&
    /\b(time|datetime|timestamp|date|localtime|observed|measured)\b/.test(c.names.join(" "))&&
    !/\b(expiry|end|created|published|modified|closed|expiration|forecast)\b/.test(c.names.join(" ")));
  const date=dates.find(c=>/\b(measurement|observation|measured|observed)\b/.test(c.names.join(" ")))??(dates.length===1?dates[0]:undefined);
  if(!date||!keys.length)return [];
  const site=columns.find(c=>c.type==="Text"&&siteColumn.test(c.field)&&c.field!=="location")?.field??
    columns.find(c=>c.type==="Text"&&c.field==="location")?.field??"";
  const numeric=columns.filter(c=>c.type==="Number"&&!denied.test(c.names.join(" ")));
  const matches=numeric.filter(c=>keys.every(k=>c.names.includes(k)));
  // A requested measurement outranks derived columns such as its daily maximum.
  const direct=matches.filter(c=>words(c.field).join(" ")===keys.join(" ")||words(c.label).join(" ")===keys.join(" "));
  // Some sensor tables put the quantity in the table title, then use
  // different units or datums as the column names. Show the real column
  // label, and only infer that pattern when the measured dimension agrees.
  const title=words(r.name).map(k=>k.replace(/s$/,""));
  const byTitle=!matches.length&&keys.every(k=>title.includes(k.replace(/s$/,"")));
  const unitsFor=(c:typeof numeric[number])=>units.find(([re])=>re.test(c.label+" "+c.description))?.[1]??"";
  const dimension=keys.some(k=>/^levels?$|^heights?$/.test(k))?["ft","m","mm"]:
    keys.some(k=>/^speeds?$/.test(k))?["mph","m/s","km/h"]:keys.some(k=>/^temperatures?$/.test(k))?["°C","°F"]:[];
  const exact=direct.length?direct:byTitle?numeric.filter(c=>dimension.includes(unitsFor(c))):matches;
  return exact.sort((a,b)=>a.names.length-b.names.length).slice(0,3).map(c=>{
    const unit=unitsFor(c);
    return {measure:c.field,label:c.label,time:date.field,unit,site,station:"",fromTitle:byTitle?"yes":"no"};
  });
}
export const city:PublicAdapter={
  family:"city",hosts:[discovery,...Object.values(portals).map(x=>x[0])],valid,
  async find(query,get,now){
    const publisher=cityNames.find(n=>n.toLowerCase()===query.place.toLowerCase());
    if(!publisher)throw Error("Unknown city.");
    const [domain,zone]=portals[publisher];
    const terms=words(query.topic+" "+query.metric).join(" ");
    if(!terms||denied.test(terms))return [];
    const search=new URLSearchParams({domains:domain,only:"datasets",limit:"8",q:terms});
    const listing:any=await get("https://"+discovery+"/api/catalog/v1?"+search);
    if(!Array.isArray(listing?.results))throw Error("No catalog.");
    const found:PublicSource[]=[];
    for(const item of listing.results.slice(0,8)){
      const r=item?.resource;
      if(item?.metadata?.domain!==domain||r?.type!=="dataset"||r.provenance!=="official"||
        !idOK(r.id)||!text(r.name,100)||/\b(?:retired|deprecated|legacy|historical|archive)\b/i.test(r.name))continue;
      for(const params of measures(r,query.metric)){
        const source={family:"city",publisher,id:r.id,title:r.name,url:info(domain,r.id),params};
        if(!params.site)found.push(source);
        else{
          let candidates;
          try{candidates=await rows(get,domain,r.id,params.measure,params.time,params.site,"",now,zone);}
          catch{continue;}
          const sites=new Set();
          for(const row of candidates){
            const name=row?.[params.site];
            const t=instant(row?.[params.time],zone);
            if(!station(name)||sites.has(name)||!Number.isFinite(t)||t<=now-maxAge||t>now+60000)continue;
            sites.add(name);
            found.push({...source,params:{...params,station:name}});
            if(found.length>=5)break;
          }
        }
        if(found.length>=5)return found;
      }
    }
    return found;
  },
  async read(source,get,now){
    if(!valid(source))throw Error("Check the saved source.");
    const [domain,zone]=portals[source.publisher];
    const p=source.params;
    const [row]=await rows(get,domain,source.id,p.measure,p.time,p.site,p.station,now,zone);
    const observedAt=instant(row?.[p.time],zone);
    const value=row?.[p.measure];
    if(!Number.isFinite(observedAt)||observedAt<=now-maxAge||observedAt>now+60000||
      (p.site&&row?.[p.site]!==p.station)||!["number","string"].includes(typeof value)||
      !/^-?\d{1,12}(?:\.\d{1,12})?$/.test(String(value))||[-999,-9999,-99999,-100000,-999999].includes(Number(value)))
      throw Error("No recent measurement.");
    const number=String(Number(Number(value).toPrecision(6)));
    const lines=[{name:p.label,value:number+(p.unit?" "+p.unit:"")}];
    if(p.station)lines.push({name:"Station",value:p.station});
    const time=new Intl.DateTimeFormat("en-US",{timeZone:zone,month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(observedAt);
    lines.push({name:"Measured",value:time});
    return {lines,observedAt,expiresAt:observedAt+maxAge};
  }
};
