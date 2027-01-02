import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUruguayAddress, lookupUruguayAddress } from './rider-address.js';

const address = 'Ejemplo 123, Montevideo, Montevideo Department 11000';
const parts = {street:'Ejemplo', number:'123', city:'Montevideo', department:'Montevideo', postal:'11000'};
const point = {lat:-34.9, lon:-56.2};
const official = {
  puntoX:point.lon, puntoY:point.lat, idTipoClasificacion:1,
  direccion:{
    calle:{nombre_normalizado:'EJEMPLO'}, numero:{nro_puerta:123},
    localidad:{nombre_normalizado:'MONTEVIDEO'}, departamento:{nombre_normalizado:'MONTEVIDEO'}
  }
};
const osm = {
  lat:'-34.90', lon:'-56.20',
  address:{country_code:'uy', city:'Montevideo', road:'Ejemplo', house_number:'123', postcode:'11000'}
};

test('US-style and local street order, department labels and postal placement', () => {
  for (const text of [
    address, '123 Ejemplo, Montevideo, Departamento de Montevideo, 11000 Uruguay',
    'Ejemplo 123, 11000 Montevideo, Departamento de Montevideo, Uruguay',
    '123  Ejemplo, Montevideo, Montevideo 11000, UY', 'Ejemplo 123, Montevideo 11000',
    'Ejemplo 123, Montevideo, Montevideo Department, 11000, Uruguay'
  ]) assert.deepEqual(parseUruguayAddress(text), parts, text);
  assert.deepEqual(parseUruguayAddress('18 de Julio 1200, 18 de Mayo, Departamento de Canelones, 15900 Uruguay'),
    {street:'18 de Julio', number:'1200', city:'18 de Mayo', department:'Canelones', postal:'15900'});
  assert.deepEqual(parseUruguayAddress('1200 Río Norte, Salto, Salto Department 50000'),
    {street:'Río Norte', number:'1200', city:'Salto', department:'Salto', postal:'50000'});
});

test('does not treat other countries, five-digit ZIPs, or airport codes as Uruguayan street addresses', () => {
  for (const text of ['00501', 'JFK', '123 Main St, Montevideo, MN 56265', '123 Main St, Miami, Florida 33160', 'Rua 3, São Paulo, Brazil', 'Ejemplo 123, Montevideo, Montevideo Department 11000, Argentina']) {
    assert.equal(parseUruguayAddress(text), null, text);
  }
});

test('door lookup sends the street number, city and department, validates the result and reads X as longitude', async () => {
  let request;
  const result = await lookupUruguayAddress(parts, async url => {
    request = url;
    return [{...official, idTipoClasificacion:3}, {...official, puntoY:-56, puntoX:-34}, official];
  });
  assert.equal(request.hostname, 'direcciones.ide.uy');
  assert.deepEqual(Object.fromEntries(request.searchParams), {calle:'Ejemplo 123', localidad:'Montevideo', departamento:'Montevideo'});
  assert.deepEqual(result, point);
});

test('an approximate or unreachable registry falls back to a structured, country-bound search', async () => {
  for (const response of [[], [{...official, error:'APROXIMADO POR LOCALIDAD'}], null]) {
    const result = await lookupUruguayAddress(parts, async url => {
      if (url.hostname === 'direcciones.ide.uy') {
        if (!response) throw Error('unavailable');
        return response;
      }
      const p = url.searchParams;
      assert.equal(p.get('street'), '123 Ejemplo');
      assert.equal(p.get('countrycodes'), 'uy');
      assert.equal(p.get('postalcode'), '11000');
      assert.equal(p.has('q'), false);
      return [{...osm, address:{...osm.address, country_code:'us'}}, osm];
    });
    assert.deepEqual(result, point);
  }
});

test('a different locality name must match the postcode and department as well as the street and number', async () => {
  const input = {street:'Rio Norte',number:'100',city:'Ciudad A',department:'Canelones',postal:'15900'};
  const result = await lookupUruguayAddress(input, async url => {
    if (url.hostname === 'direcciones.ide.uy' || url.searchParams.has('city')) return [];
    return [{...osm, address:{country_code:'uy', city:'Ciudad B', state:'Departamento de Canelones', postcode:'15900', road:'Río Norte', house_number:'100'}}];
  });
  assert.deepEqual(result, point);
});

test('a street match cannot provide a pickup pin, and a different house or town must never be booked silently', async () => {
  const result = await lookupUruguayAddress(parts, async url => {
    if (url.hostname === 'direcciones.ide.uy') return [{...official, idTipoClasificacion:3}];
    return [
      {...osm, address:{...osm.address, postcode:'50000', city:'Salto'}},
      {...osm, address:{...osm.address, house_number:'500'}},
      {...osm, address:{...osm.address, road:'Otra Calle'}},
      {...osm, address:{...osm.address, house_number:undefined}}
    ];
  });
  assert.deepEqual(result, {needsPin:true, center:point});
});

test('an edit cancels further lookups before a result can be used', async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(lookupUruguayAddress(parts, async () => {
    calls++;
    controller.abort();
    return [];
  }, controller.signal));
  assert.equal(calls, 1);
});

test('the requested locality wins over an earlier alias, ambiguous aliases need a pin', async () => {
  const input = {...parts, city:'Ciudad A',department:'Canelones',postal:'15900'};
  const candidate = (city,lat) => ({lat,lon:-56.2,address:{...osm.address, city, state:'Canelones', postcode:'15900'}});
  const perform = rows => lookupUruguayAddress(input, async url => url.hostname === 'direcciones.ide.uy' ? [] : rows);
  const first = candidate('Ciudad B', -34.6);
  assert.deepEqual(await perform([first, candidate('Ciudad A', -34.8)]), {lat:-34.8, lon:-56.2});
  assert.equal((await perform([first, candidate('Ciudad C', -34.7)])).needsPin, true);
});

test('town coordinates can center the map but cannot price a trip', async () => {
  const result = await lookupUruguayAddress(parts, async url =>
    url.hostname === 'direcciones.ide.uy' ? [{...official, idTipoClasificacion:3}] : []);
  assert.deepEqual(result, {needsPin:true, center:point, zoom:12});
});
