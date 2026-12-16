// One household owns the work. The connected assistant can see only receipts
// for the tasks it sent. No mail, calendar credentials or member list crosses.
import { createHash, randomBytes } from "node:crypto";
import { getKV, setKV, type DB } from "./db.ts";
import type { Person } from "./people.ts";
import type { Paired } from "./phone.ts";
import type { Asker } from "./lock.ts";
import { Refusal } from "./refusal.ts";

type Status = "open" | "accepted" | "done" | "canceled";
type Source = { connection: string; shareId: string; revision: number; digest: string };
type Task = {
  id: string; text: string; revision: number; status: Status;
  by?: string; source?: Source; modified?: boolean; localKey?: string;
};
// Independent permissions for unassigned screens. Older grants only display tasks.
type Grant = { device: string; person: string | null; kitchen?:true; shopping?:true; booking?:true };
type Connection = { id: string; owner: string; digest: string };
type WidgetGrant = {device:string; id:string; edit:string};
type Home = { tasks: Task[]; links: Connection[]; grants: Grant[]; noteScreens?: string[]; widgets?: WidgetGrant[] };
const key = "hub.tasks.v1";
const random = () => randomBytes(16).toString("hex");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const active = (t: Task) => t.status === "open" || t.status === "accepted";
function check(ok: unknown, message: string, status = 400): asserts ok {
  if (!ok) throw new Refusal(status, message);
}
export function taskText(value: unknown): string {
  check(typeof value === "string" && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value), "Use one line of plain text.");
  const text = value.trim().replace(/\s+/g, " ");
  check(text.length > 0 && text.length <= 160, "Give this job a title of up to 160 characters.");
  check(!/(?:https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.\w+|hub1_)/i.test(text), "Use a short task without addresses, links or connection keys.");
  return text;
}
function exact(body: Record<string,unknown>, allowed: string[]) {
  check(body && typeof body === "object" && !Array.isArray(body) &&
    Object.keys(body).every(k => allowed.includes(k)),"Use only the supported fields.");
}
function receipt(t: Task) {
  return { version: 1, shareId: t.source!.shareId, homeRevision: t.revision, status: t.status };
}
function cancel(t: Task) {
  t.status = "canceled";
  t.text = "";
  delete t.by;
  t.revision++;
}
function add(home: Home, text: unknown, source?: Source, localKey?: string) {
  check(home.tasks.filter(active).length < 100, "Finish or remove an open job first.", 409);
  check(home.tasks.length < 5000, "The household history is full.", 409);
  const t: Task = {id: random(), text: taskText(text), revision: 1, status: "open", source, localKey};
  home.tasks.unshift(t);
  return t;
}

/** Synchronous read/modify/write in the single brain. One SQLite row contains
 * the outcome and the revision marker, including for removed shares. */
export class HomeTasks {
  db: DB;
  constructor(db: DB) { this.db = db; }
  private load() { return getKV<Home>(this.db,key,{tasks:[],links:[],grants:[]}); }
  private save(h: Home) { setKV(this.db,key,h); }

  // Called on household or device changes. A device can't keep its permission
  // when reassigned. On loss of the last authorized phone a job returns to Open.
  reconcile(people: Person[], devices?: Paired[]) {
    const h = this.load();
    const adult = (id?: string) => people.some(p=>p.kind==="adult" && p.id===id);
    const size = () => h.grants.length + h.links.length + (h.noteScreens?.length ?? 0) + (h.widgets?.length ?? 0);
    const old = size();
    h.links = h.links.filter(l=>adult(l.owner));
    h.grants = h.grants.filter(g=>(g.person===null || adult(g.person)) && (!devices || devices.some(d=>d.id===g.device && (d.person??null)===g.person)));
    if (devices && h.noteScreens) h.noteScreens=h.noteScreens.filter(id=>devices.some(d=>d.id===id && d.person==null));
    if (devices && h.widgets) h.widgets=h.widgets.filter(g=>devices.some(d=>d.id===g.device && d.person==null));
    if (old === size()) return;
    this.releaseMissing(h);
    this.save(h);
  }
  private releaseMissing(h: Home) {
    for (const t of h.tasks) if (t.status==="accepted" && !h.grants.some(g=>g.person===t.by)) {
      delete t.by;
      t.status="open";
      t.revision++;
    }
  }
  private member(h: Home, who: Asker, people: Person[]) {
    return who.phone && people.some(p=>p.id===who.person && p.kind==="adult") &&
      h.grants.some(g=>g.device===who.device && g.person===who.person) ? who.person : null;
  }
  view(who: Asker, people: Person[]) {
    const h = this.load();
    const me = this.member(h,who,people);
    const name = (id?: string) => people.find(p=>p.id===id)?.name;
    const visible = h.tasks.filter(active).concat(h.tasks.filter(t=>t.status==="done").slice(0,10));
    const shared=who.phone && who.person==null ? h.grants.filter(g=>g.device===who.device && g.person===null) : [];
    const display=shared.some(g=>!g.kitchen&&!g.shopping&&!g.booking);
    const canShop=shared.some(g=>g.shopping);
    const kitchen=shared.some(g=>g.kitchen);
    const canReadNotes=who.phone && who.person==null && !!h.noteScreens?.includes(who.device);
    return { canReadNotes, member: me ? name(me) : null, display, kitchen, canShop, booking:shared.some(g=>g.booking),
      tasks: visible.map(t=>({ id:t.id, text:t.text, status:t.status, revision:t.revision,
        unassigned:who.phone?undefined:!t.by, mine:!!me && t.by===me, by:me ? name(t.by) : undefined })) };
  }
  widgetGrants(who:Asker) {
    return who.phone&&who.person==null?(this.load().widgets??[]).filter(g=>g.device===who.device):[];
  }
  // Called only by the local screen, after the existing grown-up check.
  manage(action: string, p: Record<string,unknown>, people: Person[], devices: Paired[],
         widgets:{id:string;edit?:string;title:string;shareable:boolean}[]=[]) {
    const h = this.load();
    const adults = people.filter(x=>x.kind==="adult").map(({id,name})=>({id,name}));
    const phones = devices.filter(d=>adults.some(a=>a.id===d.person));
    let secret: string | undefined, created: Pick<Connection,"id"|"owner"> | undefined;
    if (action==="connect") {
      const owner=adults.find(a=>a.id===p.person);
      check(owner,"Choose a grown-up first.");
      check(h.links.length<16,"Disconnect an old assistant first.");
      secret="hub1_"+randomBytes(32).toString("base64url");
      created={id:random(), owner:owner.id};
      h.links.push({...created,digest:hash(secret)});
    } else if (action==="disconnect") {
      h.links=h.links.filter(l=>l.id!==p.id);
    } else if(action==="showWidget"||action==="hideWidget"){
      const screen=devices.find(d=>d.id===p.device&&d.person==null);
      const widget=widgets.find(w=>w.id===p.id&&w.edit===p.edit&&w.shareable);
      check(screen&&widget?.edit,"The screen or widget changed. Refresh first.",409);
      h.widgets=(h.widgets??[]).filter(g=>!(g.device===screen.id&&g.id===widget.id)&&
        widgets.some(w=>w.id===g.id&&w.edit===g.edit&&w.shareable));
      if(action==="showWidget")h.widgets.push({device:screen.id,id:widget.id,edit:widget.edit});
    } else if (action==="showNotes" || action==="hideNotes") {
      const screen=devices.find(d=>d.id===p.device && d.person==null);
      check(screen,"This screen changed. Refresh first.",409);
      // An older Hub reads a grant with no known flags as permission to see tasks.
      // Keep notes separate so rollback cannot accidentally expose task titles.
      h.noteScreens=(h.noteScreens??[]).filter(id=>id!==screen.id);
      if(action==="showNotes")h.noteScreens.push(screen.id);
    } else if (["showTasks","hideTasks","allowKitchen","stopKitchen","showShopping","hideShopping","allowBooking","stopBooking"].includes(action)) {
      const screen=devices.find(d=>d.id===p.device && d.person==null);
      check(screen,"This screen changed. Refresh first.",409);
      const kitchen=action==="allowKitchen"||action==="stopKitchen";
      const shopping=action==="showShopping"||action==="hideShopping";
      const booking=action==="allowBooking"||action==="stopBooking";
      h.grants=h.grants.filter(g=>g.device!==screen.id || !!g.booking!==booking || !!g.kitchen!==kitchen || !!g.shopping!==shopping);
      if(action==="allowBooking")h.grants.push({device:screen.id,person:null,booking:true});
      if(action==="showShopping")h.grants.push({device:screen.id,person:null,shopping:true});
      if(action==="showTasks")h.grants.push({device:screen.id,person:null});
      if(action==="allowKitchen")h.grants.push({device:screen.id,person:null,kitchen:true});
      this.releaseMissing(h);
    } else if (action==="grant" || action==="revoke") {
      const phone = phones.find(d=>d.id===p.device && d.person===p.person);
      check(phone?.person,"That phone changed. Refresh and try again.",409);
      h.grants=h.grants.filter(g=>g.device!==phone.id);
      if (action==="grant") h.grants.push({device:phone.id,person:phone.person});
      this.releaseMissing(h);
    } else check(action==="manage","Unknown connection action.");
    if (action!=="manage") this.save(h);
    // A key can exist before the sender has ever reached the home. Show
    // receipts to the owner without recording presence or copying titles.
    const links=h.links.map(({id,owner})=>{
      const shared=h.tasks.filter(t=>t.source?.connection===id);
      return {id,owner,received:shared.length,unfinished:shared.filter(active).length};
    });
    return {adults,secret,created,links,
      screens:devices.filter(d=>d.person==null).map(({id,pairedAt})=>({id,pairedAt,approved:h.grants.some(g=>g.device===id && g.person===null && !g.kitchen && !g.shopping && !g.booking),
        widgets:widgets.map(w=>({...w,shown:!!h.widgets?.some(g=>g.device===id&&g.id===w.id&&g.edit===w.edit)})),
        notes:!!h.noteScreens?.includes(id),
        booking:h.grants.some(g=>g.device===id && g.person===null && g.booking),
        shopping:h.grants.some(g=>g.device===id && g.person===null && g.shopping),
        kitchen:h.grants.some(g=>g.device===id && g.person===null && g.kitchen)})),
      phones:phones.map(({id,person,pairedAt})=>({id,person,pairedAt,approved:h.grants.some(g=>g.device===id && g.person===person)}))};
  }

  change(action: string, p: Record<string,unknown>, who: Asker, people: Person[]) {
    const h = this.load();
    const me = this.member(h,who,people);
    if (action==="add") {
      check(!who.phone || me,"Ask the host to approve this phone first.",403);
      check(typeof p.requestId==="string" && /^[a-zA-Z0-9_-]{12,80}$/.test(p.requestId),"Use a new request ID.");
      const localKey = hash(who.device + ":" + p.requestId);
      if (!h.tasks.some(t=>t.localKey===localKey)) add(h,p.text,undefined,localKey);
    } else {
      const t = h.tasks.find(t=>t.id===p.id);
      check(t && t.status!=="canceled" && t.revision===p.revision,"This job changed. Refresh to see who has it.",409);
      if (action==="finishHere" || action==="reopenHere") {
        // This records completion by the household, never an individual's
        // commitment. The host checks its grown-up PIN before entering here.
        check(!who.phone,"Use the home computer for this action.",403);
        check(!t.by,"Only the person who took this can change its status.",403);
        check(t.status===(action==="finishHere"?"open":"done"),"This task has already changed.",409);
        t.status=action==="finishHere"?"done":"open";
        t.revision++;
      } else if (action==="cancel" || action==="edit") {
        check(!who.phone,"Only the home screen can change that job.",403);
        check(active(t),"This job is finished.",409);
        if (action==="cancel") cancel(t);
        else {
          t.text=taskText(p.text);
          t.modified=true;
          t.status="open";
          delete t.by;
          t.revision++;
        }
      } else {
        check(me,"Claim work from an approved personal phone.",403);
        if (action==="claim") {
          check(t.status==="open","Someone has already taken it.",409);
          t.by=me;
          t.status="accepted";
        } else {
          check(t.by===me,"Only the person who took this can change it.",403);
          if (action==="undo" && t.status==="done") t.status="accepted";
          else if (action==="done" && t.status==="accepted") t.status="done";
          else if (action==="release" && t.status==="accepted") {
            t.status="open";
            delete t.by;
          } else throw new Refusal(409,"This action no longer applies.");
        }
        t.revision++;
      }
      // Recently finished is bounded. A long-standing task completed today
      // must still be visible for undo, regardless of when it was added.
      if(t.status==="done"){
        h.tasks.splice(h.tasks.indexOf(t),1);
        h.tasks.unshift(t);
      }
    }
    this.save(h);
    return this.view(who,people);
  }

  exchange(secret: string, p: Record<string,unknown>, people: Person[]) {
    const h=this.load();
    const link=h.links.find(l=>l.digest===hash(secret));
    check(link && people.some(a=>a.id===link.owner && a.kind==="adult"),"Connection unavailable.",401);
    exact(p,["version","shareId","sourceRevision","text","baseHomeRevision","cancel"]);
    check(p.version===1 && typeof p.shareId==="string" && /^[\w-]{8,90}$/.test(p.shareId),"Check the task reference and version.");
    const task=h.tasks.find(t=>t.source?.connection===link.id && t.source.shareId===p.shareId);
    if (!Object.hasOwn(p,"sourceRevision")) {
      exact(p,["version","shareId"]);
      check(task,"No such task for this connection.",404);
      return receipt(task);
    }
    const rev=p.sourceRevision;
    check(typeof rev==="number" && Number.isSafeInteger(rev) && rev>0,"A source revision is required.");
    const deleting=p.cancel===true;
    check(deleting ? !Object.hasOwn(p,"text") : !Object.hasOwn(p,"cancel"),"Send a change or a cancellation.");
    const text=deleting ? "" : taskText(p.text);
    const digest=hash(JSON.stringify([rev,text,deleting,p.baseHomeRevision]));
    const source={connection:link.id,shareId:p.shareId,revision:rev,digest};
    if (!task) {
      check(rev===1 && !deleting && !Object.hasOwn(p,"baseHomeRevision"),"Send the first version first.",409);
      const created=add(h,text,source);
      this.save(h);
      return receipt(created);
    }
    const last=task.source!;
    if (rev<last.revision) return receipt(task);
    if (rev===last.revision) {
      check(last.digest===digest,"That source revision had different contents.",409);
      return receipt(task);
    }
    check(rev===last.revision+1 && p.baseHomeRevision===task.revision && !task.modified && active(task),
      "The home changed this task. Review it together.",409);
    if (deleting) cancel(task);
    else {
      // Nobody has agreed to changed instructions yet.
      task.text=text;
      task.status="open";
      delete task.by;
      task.revision++;
    }
    task.source=source;
    this.save(h);
    return receipt(task);
  }
}
