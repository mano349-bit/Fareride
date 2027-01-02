import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
test('ZIP lookup preserves leading zeros and limits ZIP searches to US; addresses stay worldwide',async()=>{let url;const context=vm.createContext({URL,console,fareRideFetchWithRetry:async value=>{url=value;return{json:async()=>[{lat:'40',lon:'-73'}]}}});const source=fs.readFileSync('rider.js','utf8');vm.runInContext(source.slice(source.indexOf('async function geocode('),source.indexOf('async function getRoute(')),context);await context.geocode('00501');assert.equal(url.searchParams.get('postalcode'),'00501');assert.equal(url.searchParams.get('countrycodes'),'us');assert.equal(url.searchParams.has('q'),false);await context.geocode('10001-1234');assert.equal(url.searchParams.get('postalcode'),'10001');await context.geocode('Sao Paulo, Brazil');assert.equal(url.searchParams.get('q'),'Sao Paulo, Brazil');assert.equal(url.searchParams.has('countrycodes'),false);});


test('New York ZIP pair still resolves if the dedicated ZIP service fails and structured postal search is empty',async()=>{
 const requests=[];
 const fixtures={'10022':{lat:'40.76',lon:'-73.97'},'11367':{lat:'40.73',lon:'-73.82'}};
 const context=vm.createContext({URL,console,fareRideFetchWithRetry:async value=>{
  const url=new URL(value);requests.push(url);
  if(url.hostname==='api.zippopotam.us') throw new Error('ZIP provider unavailable');
  if(url.searchParams.has('postalcode'))return {json:async()=>[]};
  const zip=url.searchParams.get('q')?.match(/^\d{5}/)?.[0];
  return {json:async()=>fixtures[zip]?[fixtures[zip]]:[]};
 }});
 const source=fs.readFileSync('rider.js','utf8');
 vm.runInContext(source.slice(source.indexOf('async function geocode('),source.indexOf('async function getRoute(')),context);
 const from=await context.geocode('10022'),to=await context.geocode('11367');
 assert.equal(from.lat,40.76);assert.equal(to.lat,40.73);
 assert.equal(from.lon,-73.97);assert.equal(to.lon,-73.82);
 assert(requests.filter(url=>url.hostname.includes('nominatim')).every(url=>url.searchParams.get('countrycodes')==='us'));
});
