export const COUNTRY_CODES=Object.freeze('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' '));
const aliases={jfk:['US','John F. Kennedy International Airport, Queens, New York, United States'],lga:['US','LaGuardia Airport, Queens, New York, United States'],mvd:['UY','Aeropuerto Internacional de Carrasco, Canelones, Uruguay']};
export function countryOptions(locale='en'){
 const names=new Intl.DisplayNames([locale],{type:'region'});
 return COUNTRY_CODES.map(code=>({code,name:names.of(code)||code})).sort((a,b)=>a.name.localeCompare(b.name,locale));
}
export function addressQuery(address,country=''){
 const source=String(address??'').trim(),selected=String(country??'').toUpperCase();
 if(!source)throw Error('Enter pickup and destination.');
 if(selected&&!COUNTRY_CODES.includes(selected))throw Error('Choose a valid country.');
 if(!selected&&/^\d+(?:[- ]\d+)*$/.test(source))throw Error('Choose a country for a postal code, or enter a full address.');
 const alias=aliases[source.toLowerCase()],useAlias=alias&&(!selected||selected===alias[0]);
 const effectiveCountry=useAlias?alias[0]:selected;
 const url=new URL('https://nominatim.openstreetmap.org/search');
 url.searchParams.set('format','jsonv2');url.searchParams.set('limit','1');url.searchParams.set('addressdetails','1');
 if(effectiveCountry)url.searchParams.set('countrycodes',effectiveCountry.toLowerCase());
 if(selected&&/^\d+(?:[- ]\d+)*$/.test(source))url.searchParams.set('postalcode',selected==='US'?source.replace(/^(\d{5})-\d{4}$/,'$1'):source);
 else url.searchParams.set('q',useAlias?alias[1]:source);
 return {url,country:effectiveCountry,postalOnly:url.searchParams.has('postalcode')};
}
export function parseAddressResult(data,query){
 const r=Array.isArray(data)&&data[0];
 if(!r)throw Error('Address not found. Add the city, region and country.');
 const lat=Number(r.lat),lon=Number(r.lon),country=String(r.address?.country_code||'').toUpperCase();
 if(r.lat==null||r.lon==null||r.lat===''||r.lon===''||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)throw Error('Location lookup returned invalid coordinates. Retry or use a street address.');
 if(query.country&&country!==query.country)throw Error('Address does not match the selected country. Check it and try again.');
 const label=String(r.display_name||'').trim();if(!label)throw Error('The lookup did not return a full address. Try again.');
 return {lat,lon,label,postalOnly:query.postalOnly};
}
// User-initiated requests only; no autocomplete. Production needs a
// commercial/approved geocoder. Queue requests and cache results per session.
export function createAddressGeocoder(fetcher,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 let tail=Promise.resolve(),lastStart=0;const cache=new Map();
 return async(address,country='')=>{
 const query=addressQuery(address,country),key=query.url.toString();
 const task=tail.then(async()=>{
  if(cache.has(key))return cache.get(key);
  const pause=Math.max(0,1100-(Date.now()-lastStart));if(pause)await wait(pause);
  lastStart=Date.now();const response=await fetcher(query.url,{},1,15000);
  const result=parseAddressResult(await response.json(),query);
  if(cache.size>=50)cache.delete(cache.keys().next().value);cache.set(key,result);return result;
 });
 tail=task.catch(()=>{});return task;
 };
}
