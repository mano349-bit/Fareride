// Interpret department labels only in the locality section of a full address.
// In particular, a five-digit postal code on its own remains a US ZIP.
const departments = [
  'Artigas', 'Canelones', 'Cerro Largo', 'Colonia', 'Durazno', 'Flores', 'Florida',
  'Lavalleja', 'Maldonado', 'Montevideo', 'Paysandú', 'Río Negro', 'Rivera',
  'Rocha', 'Salto', 'San José', 'Soriano', 'Tacuarembó', 'Treinta y Tres'
];
function key(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[.]/g, '').replace(/\s+/g, ' ').trim();
}
function departmentName(value) {
  return key(value).replace(/^departamento (?:de |del )?| department$/g, '');
}
function streetName(value) {
  return key(value).replace(/^(?:calle|avenida|avda|av)\s+/, '');
}

export function parseUruguayAddress(address) {
  const [line, ...rest] = address.trim().replace(/\s+/g, ' ').split(/\s*,\s*/).filter(Boolean);
  if (!rest.length) return null;
  // Prefer a trailing number so names like "18 de Julio" survive intact.
  const last = line.match(/^(.+?)\s+(?:[Nn][º°.]?\s*|#)?(\d{1,6})$/);
  const first = !last && line.match(/^(\d{1,6})\s+(.+)$/);
  if (!last && !first) return null;
  const street = last ? last[1] : first[2];
  const number = last ? last[2] : first[1];
  const country = /(?:^|\s)(?:uruguay|uruguai|uy)$/i;
  const explicit = country.test(rest.at(-1));
  if (explicit) rest[rest.length - 1] = rest.at(-1).replace(country, '').trim();
  const postal = rest.join(',').match(/\b\d{5}\b/)?.[0] || '';
  const location = rest.map(part => part.replace(/\b\d{5}\b/, '').trim()).filter(Boolean);
  if (!location.length || location.length > 2) return null;
  const [city, region] = location;
  const department = departments.find(name => key(name) === departmentName(region || city));
  if (region && !department) return null;
  const labeled = /^(?:departamento )| department$/i.test(region || '');
  const montevideo = key(city) === 'montevideo' && (!region || department === 'Montevideo');
  if (!explicit && !(department && labeled) && !(montevideo && /^11\d{3}$/.test(postal))) return null;
  return {street, number, city, department:department || '', postal};
}

export function uyPoint(y, x) {
  const lat = Number(y), lon = Number(x);
  // Reject missing coordinates, other countries and transposed X/Y.
  return lat >= -35.1 && lat <= -30 && lon >= -58.6 && lon <= -53 ? {lat,lon} : null;
}

function registryUrl(parts) {
  const url = new URL('https://direcciones.ide.uy/api/v0/geocode/BusquedaDireccion');
  url.searchParams.set('calle', parts.street + ' ' + parts.number);
  url.searchParams.set('localidad', parts.city);
  if (parts.department) url.searchParams.set('departamento', parts.department);
  return url;
}

function streetUrl(parts, byPostalArea) {
  const url = new URL('https://nominatim.openstreetmap.org/search');
  const fields = {
    format:'jsonv2', addressdetails:'1', limit:'5', countrycodes:'uy',
    street:parts.number + ' ' + parts.street, state:parts.department,
    city:byPostalArea ? '' : parts.city, postalcode:parts.postal
  };
  for (const [name,value] of Object.entries(fields)) if (value) url.searchParams.set(name, value);
  return url;
}

// The registry may return a nearby door or even a town center. Never route
// to those automatically. A street-only match can seed a manual pin.
export async function lookupUruguayAddress(parts, fetchJson, signal) {
  let center = null, townCenter = null;
  const aliases = new Map();
  const allowAlias = parts.postal && parts.department && key(parts.department) !== key(parts.city);
  function rememberAlias(point) {
    aliases.set(point.lat + ',' + point.lon, point);
  }
  async function search(url) {
    if (signal?.aborted) throw Error('Calculation cancelled.');
    let rows;
    try { rows = await fetchJson(url, signal, 3000); }
    catch (error) { if (signal?.aborted) throw error; }
    if (signal?.aborted) throw Error('Calculation cancelled.');
    return Array.isArray(rows) ? rows : [];
  }

  for (const row of await search(registryUrl(parts))) {
    const d = row?.direccion;
    const point = uyPoint(row?.puntoY, row?.puntoX);
    const department = departmentName(d?.departamento?.nombre_normalizado);
    if (!point || !d || (parts.department && department !== key(parts.department))) continue;
    const sameTown = key(d.localidad?.nombre_normalizado) === key(parts.city);
    if (Number(row.idTipoClasificacion) === 3 || /por localidad/i.test(row.error)) {
      if (sameTown) townCenter ??= point;
      continue;
    }
    if (streetName(d.calle?.nombre_normalizado) !== streetName(parts.street)) continue;
    const postal = String(d.codigo_postal || row.codigoPostal || '');
    if (postal && parts.postal && postal !== parts.postal) continue;
    const exact = String(d.numero?.nro_puerta) === parts.number && !/aproximad/i.test(row.error);
    if (exact && sameTown) return point;
    if (!sameTown) {
      if (!allowAlias || postal !== parts.postal) continue;
      if (exact) rememberAlias(point);
    }
    center ??= point;
  }

  // Nearby towns can use different locality names for the same street.
  // Only relax the locality when the department and postcode both match.
  const queries = [streetUrl(parts, false)];
  if (allowAlias) queries.push(streetUrl(parts, true));
  else if (parts.postal) queries.push(streetUrl({...parts, postal:''}, false));
  for (const url of queries) {
    for (const row of await search(url)) {
      const a = row?.address;
      const point = uyPoint(row?.lat, row?.lon);
      if (!point || key(a?.country_code) !== 'uy' || streetName(a.road) !== streetName(parts.street)) continue;
      const department = departmentName(a.state || a.county);
      if (parts.department && department && department !== key(parts.department)) continue;
      if (parts.postal && a.postcode && String(a.postcode) !== parts.postal) continue;
      const sameTown = [a.city,a.town,a.village,a.municipality,a.suburb].some(v => key(v) === key(parts.city));
      if (!sameTown && !(allowAlias && department === key(parts.department) && String(a.postcode) === parts.postal)) continue;
      if (String(a.house_number) === parts.number) {
        if (sameTown) return point;
        rememberAlias(point);
      }
      center ??= point;
    }
  }
  if (aliases.size === 1) return aliases.values().next().value;
  if (!center && townCenter) return {needsPin:true, center:townCenter, zoom:12};
  return {needsPin:true, center};
}
