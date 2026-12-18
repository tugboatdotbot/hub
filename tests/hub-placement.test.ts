import {test} from "node:test";
import assert from "node:assert/strict";
import {placement} from "../src/shell/hub-placement.js";

test("preview and installed schedules use the same local clock and weekdays",()=>{
  const recipe={tool:"check",when:"daily",feeds:["weather","daylight"]};
  const config={days:[2,4],time:"16:30"};
  const card={tool:"check",when:"daily",...config};
  const plan=placement(recipe,config);
  assert.deepEqual(plan,placement(card,card));
  assert.equal(plan.label,"Tue, Thu at 4:30 PM");
  assert.match(plan.detail,/hour.*finish.*midnight/);
  assert.equal(placement(recipe,{time:"00:05"}).label,"Every day at 12:05 AM");
  assert.equal(placement(recipe,{time:"12:00",days:[0,1,2,3,4,5,6]}).label,"Every day at 12:00 PM");
  assert.equal(placement(recipe,{time:""}).label,"Choose a time");
});

test("private sources and unsupported tools never promise a painting card",()=>{
  for(const feeds of [["calendar"],["weather","lights"],["indoor"]])
    assert.equal(placement({tool:"brief",when:"daily",feeds},{time:"07:00"}),null);
  assert.equal(placement({tool:"windows",when:"manual"},{}),null);
  assert.equal(placement({tool:"count",when:"unknown"},{}),null);
});

test("manual widgets explain voluntary pinning and conditional widgets explain the trigger",()=>{
  const counter=placement({tool:"count",when:"manual"},{});
  assert.match(counter.detail,/Pin on this screen/);
  const sunset=placement({tool:"brief",feeds:["daylight"],when:"sunset"},{});
  assert.match(sunset.label,/45 minutes before sunset.*15 minutes after/);
  assert.doesNotMatch(sunset.detail,/Pin/);
});
