import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as addressLookup from './rider-address.js';
function harness(){
 const elements=new Map(),events=new Map(),requests=[],saved=new Map();let routeResponse=null,profileWait=null;
 const element=id=>{
  if(!elements.has(id))elements.set(id,{id,value:'',hidden:true,disabled:false,textContent:'',style:{},handlers:{},addEventListener(type,fn){this.handlers[type]=fn;},closest(){return element(id+'Label');}});
  return elements.get(id);
 };
 element('pickup').value='lga';element('dropoff').value='jfk';element('rideType').value='economy';
 let rates=null;
 const context=vm.createContext({
  ...addressLookup,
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

const never = () => new Promise(() => {});
const tick = () => new Promise(resolve => setImmediate(resolve));
const routeResult = () => ({
  ok: true,
  json: async () => ({code: 'Ok', routes: [{distance: 8 * 1609.344, duration: 960}]})
});

function zipTrip(t, lookupRoute) {
  t.mock.timers.enable({apis: ['setTimeout']});
  const h = harness();
  h.element('pickup').value = '10022';
  h.element('dropoff').value = '11367';
  h.context.fetch = async (input, {signal}) => {
    const url = new URL(input);
    if (url.hostname === 'api.zippopotam.us') {
      const [latitude, longitude] = url.pathname.endsWith('10022') ? [40.76,-73.97] : [40.73,-73.82];
      return {ok: true, json: async () => ({places: [{latitude, longitude}]})};
    }
    h.requests.push(url.hostname);
    return lookupRoute(url.hostname, signal);
  };
  return h;
}

test('a stalled primary JSON body starts the backup after 2 seconds and releases the button', async t => {
  let primary;
  const h = zipTrip(t, (host, signal) => {
    if (host === 'router.project-osrm.org') {
      primary = signal;
      return {ok: true, json: never};
    }
    return routeResult();
  });
  const pending = h.element('estimateBtn').onclick();
  await tick();
  assert.match(h.element('msg').textContent, /Calculating driving route/);
  t.mock.timers.tick(1999);
  await tick();
  assert.deepEqual(h.requests, ['router.project-osrm.org']);
  t.mock.timers.tick(1);
  await tick();
  assert.deepEqual(h.requests, ['router.project-osrm.org', 'routing.openstreetmap.de']);
  await pending;
  assert.equal(primary.aborted, true);
  assert.equal(h.element('mileage').textContent, '8.00 miles');
  assert.equal(h.element('duration').textContent, '16 min');
  assert.equal(h.element('estimateBtn').disabled, false);
  assert.equal(h.element('requestBtn').disabled, false);
});

test('unresponsive fetch and body both time out, allow retry and cannot replace a fresh fare', async t => {
  let finishLate;
  const h = zipTrip(t, host => host === 'router.project-osrm.org'
    ? new Promise(resolve => { finishLate = resolve; })
    : {ok: true, json: never});
  const pending = h.calculate();
  await tick();
  t.mock.timers.tick(2000);
  await tick();
  assert.match(h.element('msg').textContent, /backup/i);
  t.mock.timers.tick(7000);
  await tick();
  assert.equal(h.element('estimateBtn').disabled, false);
  await pending;
  assert.match(h.element('msg').textContent, /try again/i);
  assert.equal(h.element('requestBtn').disabled, true);
  assert.equal(h.element('summary').hidden, true);
  assert.equal(h.state('estimate'), null);
  const fetch = h.context.fetch;
  h.context.fetch = (url, opts) => String(url).includes('/route/') ? Promise.resolve(routeResult()) : fetch(url, opts);
  await h.element('estimateBtn').onclick();
  finishLate({ok: true, json: async () => ({code: 'Ok', routes: [{distance: 20, duration: 1}]})});
  await tick();
  assert.equal(h.element('mileage').textContent, '8.00 miles');
  assert.equal(h.element('requestBtn').disabled, false);
});

test('editing a pending route cancels it without a delayed backup or stale status', async t => {
  let primary;
  const h = zipTrip(t, (_, signal) => { primary = signal; return never(); });
  const pending = h.calculate();
  await tick();
  h.element('dropoff').value = '11368';
  h.element('rideForm').handlers.input();
  assert.equal(primary.aborted, true);
  t.mock.timers.tick(10000);
  await tick();
  await pending;
  assert.equal(h.requests.length, 1);
  assert.equal(h.element('msg').textContent, '');
  assert.equal(h.element('estimateBtn').disabled, false);
  assert.equal(h.element('requestBtn').disabled, true);
});

test('invalid primary data immediately tries a backup but never prices an invalid route', async t => {
  const h = zipTrip(t, host => ({ok: true, json: async () => host === 'router.project-osrm.org'
    ? {code: 'Ok', routes: [{distance: -1, duration: 1}]}
    : {code: 'NoRoute'}}));
  await h.calculate();
  assert.equal(h.requests.length, 2);
  assert.match(h.element('msg').textContent, /No driving route/);
  assert.equal(h.element('requestBtn').disabled, true);
  assert.equal(h.element('estimateBtn').disabled, false);
});

test('stalled ZIP body falls through to postal lookup and fast routing uses only one host', async t => {
  const h = zipTrip(t, routeResult);
  const fetch = h.context.fetch;
  h.context.fetch = async (input, opts) => {
    const url = new URL(input);
    if (url.pathname.endsWith('10022')) return {ok: true, json: never};
    if (url.searchParams.get('postalcode') === '10022') return {ok: true, json: async () => [{lat: 40.76, lon: -73.97}]};
    return fetch(input, opts);
  };
  const pending = h.calculate();
  await tick();
  t.mock.timers.tick(4000);
  await tick();
  assert.equal(h.element('requestBtn').disabled, false);
  await pending;
  t.mock.timers.tick(10000);
  await tick();
  assert.deepEqual(h.requests, ['router.project-osrm.org']);
});

test('the primary can still win while the backup is pending', async t => {
  let finishPrimary, backup;
  const h = zipTrip(t, (host, signal) => {
    if (host === 'router.project-osrm.org') return new Promise(resolve => { finishPrimary = resolve; });
    backup = signal;
    return never();
  });
  const pending = h.calculate();
  await tick();
  t.mock.timers.tick(2000);
  await tick();
  assert.equal(backup.aborted, false);
  finishPrimary(routeResult());
  await pending;
  assert.equal(backup.aborted, true);
  assert.equal(h.element('mileage').textContent, '8.00 miles');
  assert.equal(h.element('requestBtn').disabled, false);
});

test('full addresses survive multiline paste, calculation and a simulated booking in both directions', async () => {
  const pickup = '1200 Calle Norte,\nPrueba, Departamento de Canelones,\n15900 Uruguay';
  const dropoff = 'Ejemplo 123, Montevideo, Montevideo Department 11000';
  const places = {
    'Calle Norte 1200': ['Norte',1200,'Prueba','Canelones',-34.7,-56.21],
    'Ejemplo 123': ['Ejemplo',123,'Montevideo','Montevideo',-34.9,-56.2]
  };
  for (const reverse of [false,true]) {
    const h = harness();
    const start = reverse ? dropoff : pickup, end = reverse ? pickup : dropoff;
    h.element('pickup').value = start;
    h.element('dropoff').value = end;
    let job, route;
    h.context.setDoc = async (_,ride) => { job = ride; };
    h.context.fetch = async resource => {
      const u = new URL(resource);
      if (u.hostname === 'direcciones.ide.uy') {
        const [street,n,city,department,y,x] = places[u.searchParams.get('calle')];
        assert.equal(u.searchParams.get('localidad'), city);
        assert.equal(u.searchParams.get('departamento'), department);
        return {ok:true, json:async () => [{
          puntoX:x, puntoY:y, idTipoClasificacion:1,
          direccion:{calle:{nombre_normalizado:street},numero:{nro_puerta:n},
            localidad:{nombre_normalizado:city},departamento:{nombre_normalizado:department}}
        }]};
      }
      route = u;
      return routeResult();
    };
    await h.calculate();
    assert.equal(h.element('requestBtn').disabled, false);
    assert.equal(route.hostname, 'router.project-osrm.org');
    assert(route.pathname.endsWith(reverse ? '-56.2,-34.9;-56.21,-34.7' : '-56.21,-34.7;-56.2,-34.9'));
    await h.element('rideForm').onsubmit({preventDefault(){}});
    assert.equal(job.pickup, start);
    assert.equal(job.dropoff, end);
    assert.equal(job.pickupLocation.lng, reverse ? -56.2 : -56.21);
    assert.equal(job.dropoffLocation.lat, reverse ? -34.7 : -34.9);
  }
});

function pinHarness() {
  const h = harness();
  const container = {}, status = {};
  const panel = h.element('dropoffPin');
  panel.querySelector = q => q === '.pin-map' ? container : status;
  panel.scrollIntoView = () => {};
  const map = {
    zoom:16, getZoom(){return this.zoom;}, setView(_,zoom){this.zoom=zoom;},
    on(type,handler){this[type]=handler;},remove(){this.removed=true;}
  };
  h.context.window.L = {
    map:() => map, tileLayer:() => ({addTo(){}}), marker:() => ({addTo:() => ({setLatLng(){}})})
  };
  h.element('dropoff').value = 'Ejemplo 123, Montevideo, Montevideo Department 11000';
  h.context.lookupUruguayAddress = async () => ({needsPin:true, center:{lat:-34.91,lon:-56.24}});
  return {h,map,panel};
}

test('unverified doors block routing until a deliberate pin, and editing the address clears the pin', async () => {
  const {h,map,panel} = pinHarness();
  await h.calculate();
  assert.equal(panel.hidden, false);
  assert.equal(h.element('requestBtn').disabled, true);
  assert(!h.requests.some(url => url.includes('/route/')));
  map.click({latlng:{lat:40, lng:-73}});
  assert.match(h.element('msg').textContent,/Uruguay/);
  map.click({latlng:{lat:-34.90, lng:-56.20}});
  await h.calculate();
  assert.equal(h.state('estimate.dropoffLocation.lng'), -56.2);
  assert.equal(h.element('requestBtn').disabled, false);
  h.element('dropoff').value = 'New address';
  h.element('rideForm').handlers.input({target:h.element('dropoff')});
  assert.equal(h.element('requestBtn').disabled, true);
  assert.equal(panel.hidden, true);
  assert.equal(map.removed, true);
  assert.equal(h.state('addressPins.size'), 0);
});

test('a successful retry removes an unresolved pin prompt', async () => {
  const {h,map,panel} = pinHarness();
  await h.calculate();
  h.context.lookupUruguayAddress = async () => ({lat:-34.92,lon:-56.2});
  await h.calculate();
  assert.equal(h.element('requestBtn').disabled, false);
  assert.equal(panel.hidden, true);
  assert.equal(map.removed, true);
});

test('pasted international addresses retain their country and never trigger a standalone ZIP lookup', async () => {
  const h = harness();
  const query = '15 Rue Exemple, Paris, 75001 France';
  await h.context.geocode('15 Rue Exemple\nParis\n75001 France');
  const url = new URL(h.requests[0]);
  assert.equal(url.searchParams.get('q'), query);
  assert.equal(url.searchParams.has('countrycodes'), false);
});
