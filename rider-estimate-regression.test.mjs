import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
function harness(){
 const elements=new Map(),events=new Map(),requests=[],saved=new Map();let routeResponse=null,profileWait=null;
 const element=id=>{
  if(!elements.has(id))elements.set(id,{id,value:'',hidden:true,disabled:false,textContent:'',style:{},handlers:{},addEventListener(type,fn){this.handlers[type]=fn;},closest(){return element(id+'Label');}});
  return elements.get(id);
 };
 element('pickup').value='lga';element('dropoff').value='jfk';element('rideType').value='economy';
 let rates=null;
 const context=vm.createContext({
  console,URL,Number,Intl,Math,Date,JSON,Map,crypto:{randomUUID:()=> 'new-job'},setTimeout,clearTimeout,AbortController,
  auth:{currentUser:{uid:'r'}},db:{},getDocFromServer:async()=>({exists:()=>rates!==null,data:()=>rates}),doc:(_db,collection,id)=>({collection,id}),setDoc:async()=>{},getDoc:()=>profileWait||Promise.resolve({exists:()=>true,data:()=>({fullName:'Rider'})}),
  localStorage:{getItem:key=>saved.get(key)||null,setItem:(key,value)=>saved.set(key,value),removeItem:key=>saved.delete(key)},
  document:{getElementById:element,querySelector:()=>({value:'ride'}),querySelectorAll:()=>[]},
  window:{addEventListener:(type,fn)=>events.set(type,fn),dispatchEvent(){}},
  CustomEvent:class{constructor(type,options){this.type=type;this.detail=options?.detail;}},Event:class{constructor(type){this.type=type;}},
  createVehiclePicker:()=>({setActive(){},description(){return '';}}),validateServiceDetails:()=>({}),SERVICES:{ride:{action:'Request ride'}},TOW_PRICING:{},calculateTowFare:()=>0,
  priceLabel:(ride,money)=>money(ride.fare),liveSnapshot:()=>()=>{},
  fetch:async input=>{
   const url=String(input);requests.push(url);
   if(url.includes('nominatim'))return {ok:true,json:async()=>url.includes('LaGuardia')?[{lat:'40.7769',lon:'-73.8740'}]:[{lat:'40.6413',lon:'-73.7781'}]};
   if(routeResponse)return routeResponse;
   return {ok:true,json:async()=>({code:'Ok',routes:[{distance:11.96*1609.344,duration:1200}]})};
  }
 });
 const source=fs.readFileSync('rider.js','utf8').replace(/^import[\s\S]*?from\s*["'][^"']+["'];\s*/gm,'');
 vm.runInContext(source,context);
 return {context,element,events,requests,setRates:value=>{rates=value;},calculate:()=>context.calculateEstimate(),snapshot:ride=>context.showRideStatus({id:'old',riderId:'r',...ride}),deferRoute:response=>{routeResponse=response;},deferProfile:promise=>{profileWait=promise;},state:code=>vm.runInContext(code,context)};
}
test('airport estimate stays unchanged after unrelated completed ride snapshots',async()=>{
 const h=harness();await h.calculate();
 assert.equal(h.element('mileage').textContent,'11.96 miles');assert.equal(h.element('fare').textContent,'$30.41');assert.equal(h.element('duration').textContent,'20 min');
 h.snapshot({status:'completed',miles:1272.17,fare:2865.87,durationMinutes:1444});
 assert.equal(h.element('mileage').textContent,'11.96 miles');assert.equal(h.element('fare').textContent,'$30.41');assert.equal(h.element('duration').textContent,'20 min');
 assert(h.requests.some(url=>url.includes('LaGuardia')));assert(h.requests.some(url=>url.includes('John+F.+Kennedy')));assert(h.requests.filter(url=>url.includes('nominatim')).every(url=>url.includes('countrycodes=us')));
});
test('active ride updates cannot overwrite a new draft or enable another request',async()=>{
 const h=harness();await h.calculate();h.snapshot({status:'started',miles:1272.17,fare:2865.87,durationMinutes:1444});
 assert.equal(h.element('fare').textContent,'$30.41');assert.equal(h.element('requestBtn').disabled,true);
 h.element('rideForm').handlers.input();h.snapshot({status:'completed',miles:1272.17,fare:2865.87});assert.equal(h.element('summary').hidden,true);assert.equal(h.element('requestBtn').disabled,true);
});
test('changing ride type recalculates even after input invalidates the estimate',async()=>{
 const h=harness();await h.calculate();h.element('rideType').value='xl';h.element('rideForm').handlers.input();h.element('rideType').onchange();
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(h.element('mileage').textContent,'11.96 miles');assert.equal(h.element('fare').textContent,'$45.62');
});
test('in-flight estimate cannot overwrite a changed form',async()=>{
 const h=harness();let resolve;h.deferRoute(new Promise(r=>resolve=r));const calculating=h.calculate();
 await new Promise(r=>setTimeout(r,0));h.element('pickup').value='different pickup';h.element('rideForm').handlers.input();
 resolve({ok:true,json:async()=>({code:'Ok',routes:[{distance:1000,duration:120}]})});await calculating;
 assert.equal(h.state('estimate'),null);assert.equal(h.element('summary').hidden,true);
});
test('changing booking while rider profile loads prevents an outdated request',async()=>{
 const h=harness();await h.calculate();let resolve;h.deferProfile(new Promise(r=>resolve=r));const submitting=h.element('rideForm').onsubmit({preventDefault(){}});
 h.element('dropoff').value='another destination';h.element('rideForm').handlers.input();resolve({exists:()=>true,data:()=>({fullName:'Rider'})});await submitting;
 assert.equal(h.state('submitting'),false);assert.equal(h.element('requestBtn').disabled,true);
});

test('airport aliases reject a geocoder result outside the New York region',async()=>{
 const h=harness();h.context.fetch=async()=>({ok:true,json:async()=>[{lat:'25.9',lon:'-80.1'}]});
 await assert.rejects(h.context.geocode('lga'),/unexpected location/);
});

test('admin rates drive new estimates and save the commission in the draft',async()=>{const h=harness();h.setRates({baseFare:5,perMile:3,comfortMultiplier:1.25,xlMultiplier:1.5,driverSharePercent:80});await h.calculate();assert.equal(h.element('fare').textContent,'$40.88');assert.equal(h.state('estimate.driverSharePercent'),80);});


test('rider estimates a trip between ZIPs 10022 and 11367 with postal-search fallback',async()=>{
 const h=harness();
 h.element('pickup').value='10022';h.element('dropoff').value='11367';
 const fixtures={'10022':{lat:'40.76',lon:'-73.97'},'11367':{lat:'40.73',lon:'-73.82'}};
 h.context.fetch=async input=>{
  const url=new URL(input);h.requests.push(url.toString());
  if(url.hostname==='api.zippopotam.us') return {ok:false,status:503};
  if(url.hostname.includes('nominatim')){
   if(url.searchParams.has('postalcode'))return {ok:true,json:async()=>[]};
   assert.equal(url.searchParams.get('countrycodes'),'us');
   const zip=url.searchParams.get('q')?.match(/^\d{5}/)?.[0];
   return {ok:true,json:async()=>fixtures[zip]?[fixtures[zip]]:[]};
  }
  assert(url.pathname.includes('-73.97,40.76;-73.82,40.73'));
  return {ok:true,json:async()=>({code:'Ok',routes:[{distance:10*1609.344,duration:1800}]})};
 };
 await h.calculate();
 assert.equal(h.element('mileage').textContent,'10.00 miles');
 assert.equal(h.element('duration').textContent,'30 min');
 assert.equal(h.element('fare').textContent,'$26.00');
 assert.match(h.element('msg').textContent,/ZIP-area estimate ready/);
 assert.equal(h.element('requestBtn').disabled,false);
});


test('click immediately shows calculation progress while pricing is pending, then recovers on timeout',async()=>{
 const h=harness();
 h.context.getDocFromServer=()=>new Promise(()=>{});
 h.context.setTimeout=(fn,ms)=>setTimeout(fn,ms===12000?5:ms);
 const pending=h.element('estimateBtn').onclick();
 assert.match(h.element('estimateBtn').textContent,/Calculating/);
 assert.match(h.element('msg').textContent,/pricing/i);
 await pending;
 assert.match(h.element('msg').textContent,/pricing.*timed out/i);
 assert.equal(h.element('estimateBtn').disabled,false);
 assert.match(h.element('estimateBtn').textContent,/Calculate mileage/);
 assert.equal(h.element('requestBtn').disabled,true);
});

test('rider calculator visibly reports startup failures and status next to the button',()=>{
 const html=fs.readFileSync('rider.html','utf8');
 assert.match(html,/<button id="estimateBtn" type="button" disabled>/);
 assert.match(html,/<\/button>\s*<div id="msg" role="status" aria-live="polite">/);
 assert.match(html,/import\('\.\/rider\.js\?v=[^']+'\)/);
 assert.match(html,/Calculator could not load/);
});
