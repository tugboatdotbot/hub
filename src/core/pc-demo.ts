// Each foreground demo gets a fictional home. Only its PC tab and Lee's
// optional sample phone share that database. No listener, file or LAN pairing.
import {randomBytes} from "node:crypto";
import {join} from "node:path";
import {openDatabase} from "./db.ts";
import {loadRegistry} from "./registry.ts";
import {Wall,SAMPLE_FAMILY} from "./wall.ts";
import {sampleFetcher} from "./sample-weather.ts";
import {sampleCalendars} from "./calendar.ts";
import {now} from "./clock.ts";
import {WALL,type Asker} from "./lock.ts";
import {Pairing} from "./phone.ts";

const key=()=>randomBytes(20).toString("hex");
const token=()=>"demo."+key();
const ttl=30*60_000;

async function example(extensions:string,port:number){
  const db=openDatabase(":memory:");
  try{
    const wall=new Wall(db,loadRegistry(extensions),{
      pcDemo:true,test:false,calendarSample:true,weather:true,weatherSample:true,space:false,
      tickMs:30000,fetcher:sampleFetcher(join(extensions,"../../tests/fixtures"),"dry")
    });
    const people=wall.changeSettings({people:SAMPLE_FAMILY}).people;
    const [,lee]=people.filter(p=>p.kind==="adult");
    for(const c of sampleCalendars(now,wall.calendars.zone,()=>people).calendars)await wall.calendars.add(c);
    const pairing=new Pairing(db,port);
    const member=pairing.pair(pairing.code);
    if("error" in member)throw Error("Could not start the demo phone.");
    pairing.setPerson(member.device,lee.id);
    wall.phone=pairing;
    wall.demo={hostPort:port,phonePort:port};
    wall.household.manage("grant",{device:member.device,person:lee.id},people,pairing.devices());
    wall.household.change("add",{text:"Water the kitchen herbs",requestId:"example-herbs"},WALL,people);
    wall.household.change("add",{text:"Pack the green towel",requestId:"example-towel"},WALL,people);
    await wall.updateWeather();
    wall.refresh(false);
    wall.start();
    const phone:Asker={device:member.device,person:lee.id,phone:true};
    return {wall,phone,hostToken:token(),phoneToken:token(),invite:key(),seen:Date.now()};
  }catch(e){db.close();throw e;}
}

type Example=Awaited<ReturnType<typeof example>>;

export class DesktopDemos {
  private sessions=new Set<Example>();
  private creating=0;
  private closed=false;
  private timer?:ReturnType<typeof setInterval>;
  async enter(extensions:string,port:number){
    // Bound abandoned tabs, including browsers that did not deliver pagehide.
    if(this.closed||this.creating+this.sessions.size>=8)return;
    this.creating++;
    try{
      const session=await example(extensions,port);
      if(this.closed){this.end(session);return;}
      this.sessions.add(session);
      this.timer??=setInterval(()=>this.expire(),60_000).unref();
      return session;
    }finally{this.creating--;}
  }
  guest(invite:string){
    return [...this.sessions].find(d=>d.invite===invite);
  }
  resolve(token:string){
    for(const session of this.sessions){
      const from=token===session.hostToken?WALL:token===session.phoneToken?session.phone:undefined;
      if(from){
        if(from===WALL)session.seen=Date.now();
        return {session,from};
      }
    }
  }
  end(session:Example){
    this.sessions.delete(session);
    session.wall.stop();
    session.wall.db.close();
    if(!this.sessions.size){clearInterval(this.timer);this.timer=undefined;}
  }
  expire(at=Date.now()){
    for(const session of this.sessions)if(at-session.seen>ttl)this.end(session);
  }
  close(){
    this.closed=true;
    for(const session of this.sessions)this.end(session);
  }
}
