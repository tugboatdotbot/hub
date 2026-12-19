import test from "node:test";
import assert from "node:assert/strict";
import {city} from "../src/core/public-city.ts";
import {publicJSON} from "../src/core/public-json.ts";
import type { PublicJSON } from "../src/core/public-types.ts";
const query={place:"Chicago",topic:"beach",metric:"wind speed",direction:"next" as const};
const at=Date.parse("2026-12-18T22:16:00Z");
const listing={
  metadata:{domain:"data.cityofchicago.org"},
  resource:{name:"Beach stations",id:"abcd-1234",type:"dataset",provenance:"official",
    columns_name:["Wind Speed","Station Name","Measurement Timestamp","Battery"],
    columns_field_name:["wind_speed","station_name","measurement_timestamp","battery"],
    columns_datatype:["Number","Text","Calendar date","Number"],
    columns_description:["Wind speed in meters per second","", "", "Voltage"]
  }
};
const row={wind_speed:"3.5",station_name:"O'Neil Beach",measurement_timestamp:"2026-12-18T16:00:00.000"};
const feed:PublicJSON=async url=>url.includes("/catalog/")?{results:[listing]}:[row];
test("discovers columns by meaning, ties the preview to a station and handles publisher time",async()=>{
  const urls:URL[]=[];
  const get:PublicJSON=async url=>{urls.push(new URL(url));return feed(url);};
  const [s]=await city.find(query,get,at);
  assert.ok(city.valid(s));
  const r=await city.read(s,get,at);
  assert.equal(r.observedAt,Date.parse("2026-12-18T22:00:00Z"));
  assert.equal(r.lines[0].value,"3.5 m/s");
  assert.equal(r.lines[1].value,row.station_name);
  assert.equal(urls[0].searchParams.get("domains"),"data.cityofchicago.org");
  assert.equal(urls[2].hostname,"data.cityofchicago.org");
  assert.equal(urls[2].searchParams.get("$select"),"wind_speed,measurement_timestamp,station_name");
  assert.match(urls[2].searchParams.get("$where")??"",/measurement_timestamp <= '2026-12-18T16:16:00'/);
  assert.ok(urls[2].searchParams.get("$where")?.endsWith("station_name='O''Neil Beach'"));
  assert.equal(urls.length,3);
});
test("new official datasets require no source edits",async()=>{
  const item=structuredClone(listing);
  const r=item.resource;
  r.id="wxyz-7890";r.name="Reservoir";
  r.columns_field_name=["tank_level","observed_time"];
  r.columns_name=["Tank level","Observation time"];
  r.columns_description=["Level in feet",""];
  r.columns_datatype=["Number","Calendar date"];
  const get:PublicJSON=async url=>url.includes("/catalog/")?{results:[item]}:
    [{observed_time:"2026-12-18T21:00:00Z",tank_level:"18"}];
  const [s]=await city.find({...query,topic:"reservoir",metric:"tank level"},get,at);
  assert.equal(s.id,r.id);
  assert.equal((await city.read(s,get,at)).lines[0].value,"18 ft");
});
test("a title can supply the quantity when the columns name units or datums",async()=>{
  const item=structuredClone(listing);
  const r=item.resource;
  r.name="Reservoir Levels";
  r.columns_name=["Gauge feet","Location","Reading Date","Battery"];
  r.columns_field_name=["gauge_feet","location","reading_date","battery"];
  r.columns_description=["","","","Volts"];
  const get:PublicJSON=async url=>url.includes("/catalog/")?{results:[item]}:
    [{reading_date:"2026-12-18T21:00:00Z",location:"West Bridge",gauge_feet:"8.1"}];
  const result=await city.find({...query,topic:"reservoir",metric:"level"},get,at);
  assert.equal(result.length,1);
  assert.equal(result[0].params.fromTitle,"yes");
  const reading=await city.read(result[0],get,at);
  assert.equal(reading.lines[0].value,"8.1 ft");
  assert.equal(reading.lines[1].value,"West Bridge");
  assert.deepEqual(await city.find({...query,metric:"temperature"},get,at),[]);
});
test("discard unofficial, ambiguous, mismatched, missing, nonnumeric and stale sources",async()=>{
  for(const edit of [{id:"wrong"},{provenance:"community"},{type:"chart"},{name:"Retired dataset"},{columns_name:[]}]){
    const found=await city.find(query,async()=>({results:[{...listing,resource:{...listing.resource,...edit}}]}),at);
    assert.equal(found.length,0);
  }
  assert.deepEqual(await city.find(query,async()=>({results:[{...listing,metadata:{domain:"other.test"}}]}),at),[]);
  assert.deepEqual(await city.find({...query,metric:"air temperature"},feed,at),[]);
  assert.deepEqual(await city.find(query,feed,at+86400000),[]);
  const [s]=await city.find(query,feed,at);
  for(const change of [{station_name:"Other"},{wind_speed:null},{wind_speed:"-100000"},{wind_speed:"<no data>"},
    {measurement_timestamp:"2026-12-20T10:00:00Z"},{measurement_timestamp:"yesterday"}]){
    await assert.rejects(city.read(s,async()=>[{...row,...change}],at));
  }
  await assert.rejects(city.read(s,async()=>[{...row,measurement_timestamp:"2026-11-01T01:45:00"}],Date.parse("2026-11-01T08:00Z")));
  await assert.rejects(city.read(s,async()=>[{...row,measurement_timestamp:"2026-03-08T02:45:00"}],Date.parse("2026-03-08T09:00Z")));
  assert.equal(city.valid({...s,url:"https://other.test"}),false);
  assert.equal(city.valid({...s,params:{...s.params,measure:"contact_email"}}),false);
  assert.equal(city.valid({...s,params:{...s.params,time:"irrelevant()"}}),false);
  assert.equal(city.valid({...s,params:{...s.params,station:"222 Fake Street"}}),false);
});
test("the transport only reads bounded JSON from exact origins without credentials or redirects",async()=>{
  let calls=0;
  const ctrl=new AbortController();
  const get=publicJSON(["city.example"],ctrl.signal,async (_url,init)=>{
    assert.equal(init?.credentials,"omit");
    assert.equal(init?.redirect,"error");
    assert.equal(init?.method,"GET");
    assert.deepEqual(init?.headers,{Accept:"application/json"});
    calls++;
    if(calls===1)return Response.json({ok:true});
    if(calls===2)return new Response("<html>");
    return Response.json("x".repeat(530000));
  });
  for(const url of ["http://city.example","https://city.example.other","https://city.example:8341/","https://name@city.example/","https://localhost/"]){
    await assert.rejects(get(url));
  }
  assert.equal(calls,0);
  assert.deepEqual(await get("https://city.example/data"),{ok:true});
  await assert.rejects(get("https://city.example/data"));
  await assert.rejects(get("https://city.example/data"));
  ctrl.abort();
  await assert.rejects(get("https://city.example/data"));
  assert.equal(calls,3);
});
