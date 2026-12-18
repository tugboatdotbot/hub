import {test} from "node:test";
import assert from "node:assert/strict";
import {widgetDisplay} from "../src/shell/hub-widget-display.js";

function store(){
  let value:string|null=null;
  return {getItem:()=>value,setItem:(_k:string,v:string)=>{value=v;},removeItem:()=>{value=null;}};
}
const counter={id:"c1",title:"Picnic",displayKey:"a".repeat(32),when:"manual",day:"2026-12-18",active:true};
const swim={...counter,id:"s1",title:"Swimming",displayKey:"b".repeat(32),when:"daily",time:"16:15"};
const rain={...counter,id:"r1",title:"Umbrella",displayKey:"c".repeat(32),when:"rain"};

test("daily reminders take the spot in schedule order, then conditions, then one favorite",()=>{
  const storage=store();
  let changes=0;
  const display=widgetDisplay({storage,changed:()=>changes++});
  const later={...swim,id:"later",time:"17:00",displayKey:"d".repeat(32)};
  const cards=[counter,rain,later,swim];
  display.update([counter,{...swim,active:false}]);
  assert.equal(display.current(),null);
  assert.equal(display.pin("c1"),true);
  assert.equal(display.pin("c1"),false);
  assert.equal(display.isPinned("c1"),true);
  display.update(cards);
  assert.deepEqual(display.current(),{card:swim,reason:"due",more:2});
  assert.equal(display.dismiss("r1"),false);
  display.update([counter,rain,later,{...swim,finished:true}]);
  assert.equal(display.current().card,later);
  assert.equal(display.dismiss("later"),true);
  assert.deepEqual(display.current(),{card:rain,reason:"due",more:0});
  assert.equal(display.dismiss("r1"),true);
  assert.deepEqual(display.current(),{card:counter,reason:"pinned",more:0});
  assert.equal(display.dismiss("c1"),false);
  assert.equal(changes,3);
  assert.equal(display.pin("s1"),true);
  assert.equal(display.isPinned("c1"),false);
  assert.equal(display.unpin(),true);
  assert.equal(display.current(),null);
  assert.equal(display.unpin(),false);
  assert.equal(changes,5);
});
test("a pinned reminder can rest for one occurrence, including across reload and disconnect",()=>{
  const storage=store();
  let display=widgetDisplay({storage});
  display.update([swim]);
  display.pin("s1");
  display.dismiss("s1");
  assert.equal(display.current(),null);
  assert.doesNotMatch(storage.getItem()!,/Swimming|s1|16:15/);
  display=widgetDisplay({storage});
  display.update([{...swim,revision:14}]);
  assert.equal(display.current(),null);
  display.update(undefined);
  assert.equal(display.unpin(),false);
  assert.equal(display.canPin("s1"),false);
  display.update([swim]);
  assert.equal(display.current(),null);
  display.update([{...swim,day:"2026-12-19"}]);
  assert.equal(display.current().reason,"due");
  assert.equal(display.isPinned("s1"),true);
  display.dismiss("s1");
  display.update([{...swim,day:"2026-12-19",active:false}]);
  assert.equal(display.current().reason,"pinned");
  display.update([{...swim,day:"2026-12-19"}]);
  assert.equal(display.current().reason,"due");
});
test("no private or withdrawn cards, no pin transfer to another edition or screen",()=>{
  const storage=store();
  const display=widgetDisplay({storage});
  display.update([{...swim,displayKey:undefined},counter]);
  assert.equal(display.current(),null);
  assert.equal(display.pin("s1"),false);
  display.pin("c1");
  display.update(undefined);
  assert.equal(display.current(),null);
  display.update([counter]);
  assert.equal(display.current().card,counter);
  display.update([{...counter,displayKey:"e".repeat(32)}]);
  assert.equal(display.current(),null);
  display.pin("c1");
  display.update([]);
  assert.equal(storage.getItem(),null);
  assert.equal(display.current(),null);
  assert.equal(display.pin("c1"),false);
});
test("demo does not use saved preferences or replace them",()=>{
  const storage=store();
  const display=widgetDisplay({storage});
  display.update([counter]);
  display.pin("c1");
  const before=storage.getItem();
  display.update([counter,rain],{demo:{kitchen:true}});
  assert.equal(display.isPinned("c1"),false);
  display.pin("c1");
  display.dismiss("r1");
  display.update([counter,rain],{demo:{kitchen:true}});
  assert.equal(display.current().card,counter);
  display.unpin();
  assert.equal(storage.getItem(),before);
  display.update([counter]);
  assert.equal(display.current().card,counter);
});
test("blocked storage and damaged preferences do not interrupt the painting",()=>{
  const damaged=store();
  damaged.setItem("","{");
  for(const storage of [damaged,{getItem(){throw Error("private window");}},
    {getItem:()=>null,setItem(){throw Error("full");}}]){
    const display=widgetDisplay({storage});
    display.update([counter]);
    display.pin("c1");
    display.update([counter]);
    assert.equal(display.current().card,counter);
    display.unpin();
    assert.equal(display.current(),null);
  }
});
