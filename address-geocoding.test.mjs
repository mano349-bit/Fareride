import test from 'node:test';
import assert from 'node:assert/strict';
import {addressQuery,parseAddressResult,countryOptions,createAddressGeocoder} from './address-geocoding.js';
test('worldwide inputs are never restricted to the US',()=>{
 for(const name of ['Montevideo, Uruguay','Ciudad de la Costa, Uruguay','Paris, France','São Paulo, Brazil','Tel Aviv, Israel','東京都, 日本','دبي، الإمارات العربية المتحدة']){
 const q=addressQuery(name);assert.equal(q.url.searchParams.get('q'),name);assert.equal(q.url.searchParams.has('countrycodes'),false);
 }
});
test('postal codes use the selected country instead of guessing US',()=>{
 assert.throws(()=>addressQuery('11200'),/Choose a country/);
 for(const code of ['UY','BR','US','IL','FR']){const q=addressQuery('11200',code);assert.equal(q.url.searchParams.get('countrycodes'),code.toLowerCase());assert.equal(q.url.searchParams.get('postalcode'),'11200');}
 assert.equal(addressQuery('10001-1234','US').url.searchParams.get('postalcode'),'10001');
});
test('worldwide IATA aliases and international country selection',()=>{
 assert.equal(addressQuery('MVD').country,'UY');assert.equal(addressQuery('JFK').country,'US');
 for(const code of ['UY','US','BR','IL','FR','RU','AE','JP'])assert.ok(countryOptions('es').some(c=>c.code===code));
 assert.ok(countryOptions('ar').length>=249);
});
const montevideo={lat:'-34.9',lon:'-56.16',display_name:'Montevideo, Uruguay',address:{country_code:'uy'}};
test('matches return canonical address, coordinates and country',()=>{
 assert.deepEqual(parseAddressResult([montevideo],addressQuery('Montevideo','UY')),{lat:-34.9,lon:-56.16,label:'Montevideo, Uruguay',postalOnly:false});
 assert.throws(()=>parseAddressResult([montevideo],addressQuery('Montevideo','US')),/selected country/);
 assert.throws(()=>parseAddressResult([],addressQuery('unknown')),/not found/);
 assert.throws(()=>parseAddressResult([{...montevideo,lat:null}],addressQuery('Montevideo')),/invalid coordinates/);
});
test('identical lookup is cached and queued',async()=>{
 let calls=0;const geocode=createAddressGeocoder(async()=>{calls++;return {json:async()=>[montevideo]};},async()=>{});
 const [a,b]=await Promise.all([geocode('Montevideo','UY'),geocode('Montevideo','UY')]);assert.deepEqual(a,b);assert.equal(calls,1);
});
