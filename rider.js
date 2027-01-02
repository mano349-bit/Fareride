import {parseUruguayAddress, lookupUruguayAddress, uyPoint} from './rider-address.js';
import {liveSnapshot} from './live-firestore.js?v=20261013-live-sync';
import {createVehiclePicker} from './vehicle-picker.js?v=20261013-regular-vehicles';
import {TOW_PRICING, calculateTowFare} from './tow-pricing.js?v=20261125-admin-tow';
import { getDocFromServer } from 'https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js';
import { SERVICES, validateServiceDetails, priceLabel } from './services.js';
// Keep the timeout active through the response body. Some mobile connections
// deliver headers and then stop, even before fetch notices an abort.
async function fetchMapJson(resource, signal, timeoutMs = 4000) {
  if (signal?.aborted) throw new Error('Calculation cancelled.');
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener('abort', stop, {once: true});
  const timer = timeoutMs ? setTimeout(stop, timeoutMs) : null;
  try {
    const stopped = new Promise((_, reject) => {
      controller.signal.addEventListener('abort', () => reject(new Error('Map lookup timed out. Please try again.')), {once: true});
    });
    const result = fetch(resource, {signal: controller.signal, cache: 'no-store'}).then(response => {
      if (!response.ok) throw new Error('Map service unavailable. Please try again.');
      return response.json();
    });
    return await Promise.race([result, stopped]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

window.addEventListener("online", () => {
  console.log("FareRide: mobile connection restored");
});

window.addEventListener("offline", () => {
  console.warn("FareRide: mobile connection lost");
});

import {
  db,
  auth,
  doc,
  setDoc, getDoc,
  onSnapshot
} from "./firebase-session.js";

const RK = 'fareride_rides_v2';
const LAST = 'fareride_last_ride_id';

const DEFAULTS = {
  baseFare: 3.5,
  perMile: 2.25,
  comfortMultiplier: 1.25,
  xlMultiplier: 1.5,
  driverSharePercent: 75,
  towHookup: 112,
  towLoadedMile: 6,
  towDeadheadMile: 0
};

const $ = id =>
  document.getElementById(id);

let estimate = null;
let unsubscribeRide = null;
let watchedRideId = null;
let estimateVersion = 0;
let submitting = false;
let bookingDraft = false;
let estimateInProgress = false;
let mapRequests = null;
let activeRide = null;
function isBlockingActiveRide() {
  return Boolean(
    activeRide &&
    !['completed', 'cancelled', 'canceled'].includes(activeRide.status)
  );
}
function updateRequestButton(){
  $('requestBtn').disabled = submitting || !estimate || isBlockingActiveRide();
}
const vehiclePicker = createVehiclePicker();
const selectedService = () => document.querySelector('[name="serviceType"]:checked').value;
function details() {
  return validateServiceDetails(selectedService(), {
    vehicle: selectedService() === 'tow' ? vehiclePicker.description() : '', issue: $('towIssue').value, vehicleClass: $('towVehicleClass')?.value || 'light',
    packageDescription: $('packageDescription').value, recipientName: $('recipientName').value
  });
}
function estimateButtonLabel() {
  const type = selectedService();
  if (type === 'tow' && $('towVehicleClass')?.value === 'specialty') return 'Review quote request';
  return type === 'tow' ? 'Calculate towing mileage & fare' : 'Calculate mileage & fare';
}
function setEstimateBusy(busy) {
  estimateInProgress = busy;
  $('estimateBtn').disabled = busy;
  $('estimateBtn').textContent = busy ? 'Calculating…' : estimateButtonLabel();
}
function invalidateEstimate() {
  bookingDraft = true;
  mapRequests?.abort();
  mapRequests = null;
  if (estimateInProgress || estimate) $('msg').textContent = '';
  setEstimateBusy(false);
  estimateVersion++;
  estimate = null;
  $('summary').hidden = true;
  $('requestBtn').disabled = true;
  if ($('towEstimateBreakdown')) $('towEstimateBreakdown').hidden = true;
  
}
function updateService() {
  const type = selectedService();
  $('towDetails').hidden = type !== 'tow';
  $('messengerDetails').hidden = type !== 'messenger';
  $('rideType').closest('label').hidden = type !== 'ride';
  vehiclePicker.setActive(type === 'tow');
  $('towIssue').required = type === 'tow';
  for (const id of ['packageDescription', 'recipientName']) $(id).required = type === 'messenger';
  const specialty = type === 'tow' && $('towVehicleClass')?.value === 'specialty';
  $('requestBtn').textContent = specialty ? 'Request towing quote' : SERVICES[type].action;
  $('serviceNote').textContent = type !== 'tow' ? 'Choose your service and calculate an estimate. Bike delivery costs 15% less than Economy sedan rates.'
    : specialty ? 'Heavy vehicles and recovery require a provider quote before dispatch.' : 'Standard towing estimates use the current FareRide hookup and loaded-mile rates. Travel to pickup is not included; confirm the final price with the tow driver.';
  invalidateEstimate();
}
const addressPins = new Map();
const resolvedStops = new Map();
function clearPin(id) {
  const pin = addressPins.get(id);
  if (!pin) return;
  pin.map.remove();
  addressPins.delete(id);
  $(id + 'Pin').hidden = true;
}
$('rideForm').addEventListener('input', event => {
  const id = event?.target?.id;
  if (id === 'pickup' || id === 'dropoff') {
    clearPin(id);
    resolvedStops.delete(id);
    $('msg').textContent = '';
  }
  invalidateEstimate();
});
document.querySelectorAll('[name="serviceType"]').forEach(input => input.addEventListener('change', updateService));
updateService();
$('towVehicleClass')?.addEventListener('change', updateService);

async function getSettings() {
  let timer;
  let snapshot;
  try {
    snapshot = await Promise.race([
      getDocFromServer(doc(db, 'pricing', 'current')),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('FareRide pricing timed out. Check your connection and try Calculate again.')), 12000); })
    ]);
  } finally { clearTimeout(timer); }
  if (!snapshot.exists()) return {...DEFAULTS};
  const rates = {...DEFAULTS,...snapshot.data()};
  const limits = {baseFare:[0,10000],perMile:[0,1000],comfortMultiplier:[1,10],xlMultiplier:[1,10],driverSharePercent:[0,100],towHookup:[0,10000],towLoadedMile:[0,1000],towDeadheadMile:[0,1000]};
  for (const [key,[min,max]] of Object.entries(limits)) {
    if (!Number.isFinite(rates[key]) || rates[key] < min || rates[key] > max) throw new Error('FareRide pricing is unavailable. Contact Admin.');
  }
  return {...DEFAULTS,...rates};
}


function getRides() {
  try {
    return JSON.parse(
      localStorage.getItem(RK) || '[]'
    );
  } catch {
    return [];
  }
}


function saveRides(rides) {
  localStorage.setItem(
    RK,
    JSON.stringify(rides)
  );
}


function money(value) {
  return new Intl.NumberFormat(
    'en-US',
    {
      style: 'currency',
      currency: 'USD'
    }
  ).format(Number(value) || 0);
}


function showSummary(ride) {
  if (!ride) return;

  $('summary').hidden = false;

  const towBreakdown = $('towEstimateBreakdown');
  if (towBreakdown) towBreakdown.hidden = true;
  if (ride.pricingStatus === 'quote_required') {
    $('mileage').textContent = 'Confirmed by provider';
    $('duration').textContent = 'Confirmed by provider';
    $('fare').textContent = 'Quote required';
    return;
  }

  $('mileage').textContent =
    Number(
      ride.miles || 0
    ).toFixed(2) + ' miles';

  $('fare').textContent =
    priceLabel(ride, money);

  $('duration').textContent = Number(ride.durationMinutes || 0) + (ride.serviceType === 'tow' ? ' min driving' : ' min');
  if (towBreakdown && ride.serviceType === 'tow' && ride.pricingStatus === 'estimated') {
    towBreakdown.hidden = false;
    const rates = ride.pricingSettings;
    towBreakdown.textContent = (rates ? 'Estimated towing: ' + money(rates.towHookup) + ' hookup + ' + Number(ride.miles).toFixed(2) + ' loaded miles × ' + money(rates.towLoadedMile) + '/mile = ' : 'Saved towing estimate: ') + money(ride.fare) + '. Travel to pickup is not included' + (rates && rates.towDeadheadMile > 0 ? ' (reference rate ' + money(rates.towDeadheadMile) + '/mile)' : '') + '. Confirm final price with the tow driver. Tips, taxes, tolls, recovery, storage and specialty equipment are separate.';
  }
}


function showRideStatus(ride) {
  if (!ride || !auth.currentUser?.uid || ride.riderId !== auth.currentUser.uid) return;
  const finished = ['completed', 'cancelled', 'canceled'].includes(ride.status);
  activeRide = finished ? null : ride;
  // Live ride status belongs to the trip panel, never to the editable booking estimate.
  const messages = {
    requested: 'Ride requested. Waiting for a driver.',
    accepted: '',
    arrived: '',
    started: '',
    completed: '',
    cancelled: 'Ride cancelled. You can request another ride.'
  };
  if (!bookingDraft && !estimateInProgress) $('msg').textContent = ride.pricingStatus === 'quote_required' && ride.status === 'requested'
    ? 'Tow quote requested. Review driver offers in Tow driver offers & live messages.'
    : (messages[ride.status] ?? 'Waiting for ride information.');
  updateRequestButton();
  if (finished && localStorage.getItem(LAST) === ride.id) localStorage.removeItem(LAST);
}

function updateLocalRideFromFirestore(
  rideId,
  firestoreRide
) {
  const rides = getRides();

  const index =
    rides.findIndex(
      ride => ride.id === rideId
    );

  if (index >= 0) {

    rides[index] = {
      ...rides[index],
      ...firestoreRide
    };

    saveRides(rides);
  }
}


function watchRide(rideId) {
  const listenerUID=auth.currentUser?.uid;
  if(!listenerUID||!rideId)return;
  watchedRideId=rideId;

  if (unsubscribeRide) {
    unsubscribeRide();
    unsubscribeRide = null;
  }

  unsubscribeRide =
    liveSnapshot(
      doc(db, 'rides', rideId),

      snapshot => {

        if (watchedRideId!==rideId||auth.currentUser?.uid!==listenerUID||!snapshot.exists()||snapshot.data().riderId!==listenerUID) {
          return;
        }

        const ride = {
          id: snapshot.id,
          ...snapshot.data()
        };

        updateLocalRideFromFirestore(
          rideId,
          ride
        );

        showRideStatus(ride);
      },

      error => {
        if(watchedRideId!==rideId||auth.currentUser?.uid!==listenerUID)return;
        watchedRideId=null;
        console.error(
          'FareRide realtime listener error:',
          error
        );
      }
    );
}


function checkLocalRideStatus() {
  const rideId =
    localStorage.getItem(LAST);

  if (!rideId) return;

  const ride =
    getRides().find(
      item => item.id === rideId
    );

  if (!ride) return;

  showRideStatus(ride);
}


// Keep map selections separate from the original address text and from live GPS.
function offerPin(id, address, {center, zoom = 16}) {
  if (!window.L) throw Error('Check the street, house number and city, then try again.');
  const panel = $(id + 'Pin');
  if (addressPins.get(id)?.address === address) return panel;
  clearPin(id);
  panel.hidden = false;
  const container = panel.querySelector('.pin-map');
  const status = panel.querySelector('.pin-status');
  status.textContent = '';
  const map = window.L.map(container);
  if (center) map.setView([center.lat, center.lon], zoom);
  else map.fitBounds([[-35.1,-58.6],[-30,-53]]);
  window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom:19, attribution:'© OpenStreetMap contributors'
  }).addTo(map);
  const pin = {address, map, point:null};
  addressPins.set(id, pin);
  let marker;
  function mark({lat,lng}) {
    if (map.getZoom() < 15) {
      status.textContent = $('msg').textContent = 'Zoom in closer before placing the pin.';
      map.setView([lat,lng], Math.min(15, map.getZoom() + 3));
      return;
    }
    if (!uyPoint(lat, lng)) {
      status.textContent = $('msg').textContent = 'Choose a point in Uruguay.';
      return;
    }
    if (marker) marker.setLatLng([lat,lng]);
    else marker = window.L.marker([lat,lng]).addTo(map);
    status.textContent = 'Location marked.';
    pin.point = {lat, lon:lng};
    invalidateEstimate();
    $('msg').textContent = [...addressPins.values()].some(item => !item.point)
      ? 'Check the address or place a pin on each map above, then calculate again.'
      : 'Location marked. Calculate again.';
  }
  map.on('click', e => mark(e.latlng));
  container.onkeydown = event => {
    if (event.key !== 'Enter' || event.target !== container) return;
    event.preventDefault();
    mark(map.getCenter());
  };
  return panel;
}

// Space out street searches on the shared public map service, even when
// pickup and destination are being looked up together.
let nextStreetSearch = 0;
async function fetchStreetJson(url, signal, timeout) {
  if (url.hostname === 'nominatim.openstreetmap.org') {
    while (nextStreetSearch > Date.now()) {
      if (signal?.aborted) throw Error('Calculation cancelled.');
      await new Promise(resolve => {
        const finish = () => {
          signal?.removeEventListener('abort', finish);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, nextStreetSearch - Date.now());
        signal?.addEventListener('abort', finish, {once:true});
      });
    }
    if (signal?.aborted) throw Error('Calculation cancelled.');
    nextStreetSearch = Date.now() + 1100;
  }
  return fetchMapJson(url, signal, timeout);
}

async function resolveStop(id, address, signal) {
  const pin = addressPins.get(id);
  if (pin?.address === address && pin.point) return pin.point;
  // Keep only the two current results in memory while changing ride type
  // or confirming the other stop. An edit clears the corresponding result.
  const resolved = resolvedStops.get(id);
  if (resolved?.address === address) return resolved.point;
  const point = await geocode(address, signal);
  if (!signal.aborted && !point.needsPin) {
    clearPin(id);
    resolvedStops.set(id, {address, point});
  }
  return point;
}

async function geocode(address, signal) {
  // Pasted map labels can span several lines. Normalize only the query.
  address = address.trim().replace(/[\r\n]+/g, ', ').replace(/\s+/g, ' ').replace(/(?:, *)+/g, ', ');
  if (address.includes(',') && /\d/.test(address)) {
    const parts = parseUruguayAddress(address);
    if (parts) return lookupUruguayAddress(parts, fetchStreetJson, signal);
  }
  const airportAliases={lga:'LaGuardia Airport, Queens, New York, United States',jfk:'John F. Kennedy International Airport, Queens, New York, United States'};
  const airport=airportAliases[address.trim().toLowerCase()];
  const zipCode = address.trim().match(/^(\d{5})(?:-\d{4})?$/)?.[1];
  if (zipCode) {
    try {
      // Dedicated US ZIP lookup avoids ambiguous or missing postal-area searches.
      const data = await fetchMapJson('https://api.zippopotam.us/us/' + zipCode, signal);
      const place = data.places?.[0];
      const lat = Number(place?.latitude), lon = Number(place?.longitude);
      if (place && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat)<=90 && Math.abs(lon)<=180) return {lat,lon};
    } catch { /* Keep the existing postal-area lookup as a fallback. */ }
  }


  const url = new URL(
    'https://nominatim.openstreetmap.org/search'
  );

  url.searchParams.set(
    'format',
    'json'
  );

  url.searchParams.set(
    'limit',
    '1'
  );

  const zip = address.trim().match(/^(\d{5})(?:-\d{4})?$/);
  if (zip) {
    url.searchParams.set('postalcode', zip[1]);
    url.searchParams.set('countrycodes', 'us');
  } else {
    url.searchParams.set('q', airport || address);
    if(airport)url.searchParams.set('countrycodes','us');
  }

  let data;
  if (zip) {
    // Some postal areas are missing from structured search. Retry using a
    // country-qualified free-text query, without falling back to another country.
    try {
      data = await fetchMapJson(url, signal);
    } catch { /* Try the alternate US ZIP query. */ }
    if (!Array.isArray(data) || !data.length) {
      url.searchParams.delete('postalcode');
      url.searchParams.set('q', zip[1] + ', United States');
      try {
        data = await fetchMapJson(url, signal);
      } catch {
        throw new Error('ZIP lookup unavailable for ' + zip[1] + '. Retry or enter a city and street address.');
      }
    }
  } else {
    try {
      data = await fetchMapJson(url, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      await new Promise(resolve => setTimeout(resolve, 1500));
      data = await fetchMapJson(url, signal);
    }
  }

  if (!Array.isArray(data) || !data.length) {
    throw new Error(
      'Address not found: ' +
      address
    );
  }

  const lat=Number(data[0].lat),lon=Number(data[0].lon);
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)throw new Error('Location lookup returned invalid coordinates. Retry or use a street address.');
  if(airport && (lat<40||lat>42||lon< -75||lon> -72))throw new Error('Airport lookup returned an unexpected location. Enter the airport terminal address and retry.');
  return {lat,lon};
}


async function getRoute(from, to, requests = new AbortController(), onBackup) {
  for (const point of [from,to]) {
    if(!Number.isFinite(point.lat)||!Number.isFinite(point.lon)||Math.abs(point.lat)>90||Math.abs(point.lon)>180)throw new Error('Invalid pickup or destination coordinates.');
  }
  const coordinates=`${from.lon},${from.lat};${to.lon},${to.lat}`;
  const query = coordinates + '?overview=false&steps=false&alternatives=false';
  const backupDelay = 2000;
  const {signal} = requests;
  let noRoute = false;

  async function lookup(base) {
    // The two routes share one deadline, including partial response bodies.
    const data = await fetchMapJson(base + query, signal, null);
    const route = data?.routes?.[0];
    if (data?.code === 'NoRoute') noRoute = true;
    if (data?.code !== 'Ok' || !Number.isFinite(route?.distance) || route.distance < 0 ||
        !Number.isFinite(route.duration) || route.duration < 0) {
      throw new Error('Invalid driving route.');
    }
    return route;
  }

  // Give the primary a head start. On failure or delay, keep the first valid
  // driving route from either provider within the same time budget.
  const deadline = setTimeout(() => requests.abort(), 9000);
  const primary = lookup('https://router.project-osrm.org/route/v1/driving/');
  let timer;
  try {
    const early = await Promise.race([
      primary.catch(() => null),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), backupDelay); })
    ]);
    if (early) return early;
    if (signal?.aborted) throw new Error('Calculation cancelled.');
    onBackup?.();
    const backup = lookup('https://routing.openstreetmap.de/routed-car/route/v1/driving/');
    return await Promise.any([primary, backup]);
  } catch {
    throw new Error(noRoute
      ? 'No driving route found. Check the pickup and destination addresses.'
      : 'Route services are busy or unreachable. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
    clearTimeout(deadline);
    requests.abort();
  }
}


function calculateFare(
  miles,
  rideType,
  settings
) {

  let multiplier = 1;

  if (rideType === 'comfort') {
    multiplier =
      settings.comfortMultiplier;
  }

  if (rideType === 'xl') {
    multiplier =
      settings.xlMultiplier;
  }

  return (
    settings.baseFare +
    miles * settings.perMile
  ) * multiplier;
}


async function calculateEstimate() {

  invalidateEstimate();
  const version = estimateVersion;
  const serviceType = selectedService();
  const selectedRideType = $('rideType').value;
  if (serviceType === 'tow' && $('towVehicleClass')?.value === 'specialty') {
    setEstimateBusy(true);
    $('msg').textContent = 'Checking FareRide pricing…';
    try {
      const settings = await getSettings();
      if (version !== estimateVersion) return;
      const serviceDetails = details();
      const pickup = $('pickup').value.trim(), dropoff = $('dropoff').value.trim();
      if (!pickup || !dropoff) throw new Error('Enter pickup and destination.');
      estimate = { pickup, dropoff, serviceType, serviceDetails, pricingStatus: 'quote_required', driverSharePercent: settings.driverSharePercent, pricingSettings: settings, fare: null, miles: null, durationMinutes: null, rideType: serviceType, pickupLocation: null, dropoffLocation: null };
      $('summary').hidden = false;
      $('fare').textContent = 'Quote required';
      $('mileage').textContent = 'Confirmed by provider';
      $('duration').textContent = 'Confirmed by provider';
      $('msg').textContent = 'Details ready. Send your quote request.';
      updateRequestButton();
    } catch (error) {
      if (version === estimateVersion) $('msg').textContent = error.message;
    } finally {
      if (version === estimateVersion) setEstimateBusy(false);
    }
    return;
  }

  $('msg').textContent = '';

  let serviceDetails;
  try { serviceDetails = details(); } catch (error) { $('msg').textContent = error.message; return; }
  const pickup =
    $('pickup').value.trim();

  const dropoff =
    $('dropoff').value.trim();

  if (
    !pickup ||
    !dropoff
  ) {
    $('msg').textContent =
      'Enter pickup and destination.';

    return;
  }

  setEstimateBusy(true);
  $('msg').textContent = 'Checking FareRide pricing…';

  $('requestBtn').disabled = true;
  const requests = new AbortController();
  mapRequests = requests;

  try {
    const settings = await getSettings();
    if (version !== estimateVersion) return;
    $('msg').textContent = 'Looking up pickup and destination…';
    const [from, to] =
      await Promise.all([
        resolveStop('pickup', pickup, requests.signal),
        resolveStop('dropoff', dropoff, requests.signal)
      ]);

    if (version !== estimateVersion) return;
    if (from.needsPin || to.needsPin) {
      let firstPanel;
      if (from.needsPin) firstPanel = offerPin('pickup', pickup, from);
      if (to.needsPin) {
        const panel = offerPin('dropoff', dropoff, to);
        firstPanel ??= panel;
      }
      $('msg').textContent = 'Check the address or place a pin on each map above, then calculate again.';
      firstPanel.scrollIntoView({block:'center'});
      return;
    }
    $('msg').textContent = 'Calculating driving route…';
    const route = await getRoute(from, to, requests, () => {
      if (version === estimateVersion) $('msg').textContent = 'Trying a backup route service…';
    });
    if (version !== estimateVersion) return;

    const miles =
      route.distance /
      1609.344;

    const minutes =
      Math.max(
        1,
        Math.round(
          route.duration / 60
        )
      );

    const fare = serviceType === 'tow'
      ? calculateTowFare(Number(miles.toFixed(2)), {hookup:settings.towHookup,perMile:settings.towLoadedMile})
      : serviceType === 'messenger'
        ? calculateFare(miles, 'economy', settings) * 0.85
        : calculateFare(miles, selectedRideType, settings);

    if (version !== estimateVersion) return;
    estimate = {
      serviceType, serviceDetails, pricingStatus: 'estimated',
      driverSharePercent: settings.driverSharePercent, pricingSettings: settings,
      pickup,
      dropoff,

      pickupLocation: {
        lat: from.lat,
        lng: from.lon
      },

      dropoffLocation: {
        lat: to.lat,
        lng: to.lon
      },

      miles:
        Number(
          miles.toFixed(2)
        ),

      durationMinutes:
        minutes,

      fare:
        Number(
          fare.toFixed(2)
        ),

      rideType: serviceType === 'tow' ? 'tow' : serviceType === 'messenger' ? 'economy' : selectedRideType
    };

    window.dispatchEvent(new CustomEvent("fareride-pickup-location",{detail:estimate.pickupLocation}));
    showSummary(estimate);
    

    $('msg').textContent =
      (/^\d{5}(?:-\d{4})?$/.test(pickup) || /^\d{5}(?:-\d{4})?$/.test(dropoff))
        ? 'ZIP-area estimate ready. Use street addresses for an exact pickup and destination.'
        : serviceType === 'tow' ? 'Tow estimate ready. Confirm the final price with the tow driver before towing.' : 'Estimate ready.';

    updateRequestButton();
  } catch (error) {
    if (version !== estimateVersion) return;
    console.error(error);
    estimate = null;
    $('summary').hidden = true;
    $('msg').textContent = error.message || 'Calculation failed. Please try again.';
    $('requestBtn').disabled = true;
  } finally {
    requests.abort();
    if (mapRequests === requests) mapRequests = null;
    if (version === estimateVersion) setEstimateBusy(false);
  }
}


$('estimateBtn').onclick =
  calculateEstimate;


$('rideType').onchange = () => {

  if ($('pickup').value.trim() && $('dropoff').value.trim()) {
    calculateEstimate();
  }

};


$('rideForm').onsubmit =
async event => {

  event.preventDefault();
  if (submitting) return;
  if(isBlockingActiveRide()){$('msg').textContent='You already have an active ride. Complete or cancel it before requesting another.';return;}
  if (!auth.currentUser) { $('msg').textContent = 'Sign in before requesting a service.'; return; }

  if (!estimate) {

    await calculateEstimate();

    if (!estimate) {
      return;
    }
  }

  if(isBlockingActiveRide()){updateRequestButton();return;}
  const requestedEstimate=estimate,requestVersion=estimateVersion,requestUid=auth.currentUser?.uid;
  submitting=true;updateRequestButton();
  const tipPercent = 0;
  const tipAmount = 0;
  const requestedAt =
    new Date();

  const estimatedArrivalMinutes = estimate.serviceType === 'ride' ? 10 : null;

  const estimatedArrivalAt =
    new Date(
      requestedAt.getTime() +
      estimatedArrivalMinutes *
      60000
    );

  const estimatedFinishAt =
    new Date(
      estimatedArrivalAt.getTime() +
      Number(
        estimate.durationMinutes
      ) *
      60000
    );

  const riderProfile = await getDoc(doc(db, 'users', auth.currentUser.uid)).catch(() => null);
  if(auth.currentUser?.uid!==requestUid||estimateVersion!==requestVersion||estimate!==requestedEstimate||isBlockingActiveRide()){submitting=false;updateRequestButton();return;}
  if (!riderProfile?.exists()) { submitting=false;updateRequestButton();$('msg').textContent = 'Unable to load your rider profile. Retry before requesting.'; return; }
  let latestRates;
  try { latestRates = await getSettings(); } catch (error) { submitting=false; updateRequestButton(); $('msg').textContent='Unable to verify current prices. Check your connection and retry.'; return; }
  if(auth.currentUser?.uid!==requestUid||estimateVersion!==requestVersion||estimate!==requestedEstimate||isBlockingActiveRide()){submitting=false;updateRequestButton();return;}
  if(Object.keys(DEFAULTS).some(key=>latestRates[key]!==requestedEstimate.pricingSettings?.[key])) { submitting=false; invalidateEstimate(); $('msg').textContent='FareRide rates changed. Please calculate a new estimate before booking.'; return; }
  const profile = riderProfile.data();
  const ride = {

    id:
      'job_' + crypto.randomUUID(),

    serviceType: estimate.serviceType,
    serviceDetails: estimate.serviceDetails,
    pricingStatus: estimate.pricingStatus,
    driverSharePercent: estimate.driverSharePercent,

    riderName:
      profile.fullName || auth.currentUser.displayName || 'Rider',

    riderPhone: String(profile.phone || ''),
    riderId:
      auth.currentUser.uid,

    pickup:
      estimate.pickup,

    dropoff:
      estimate.dropoff,

    pickupLocation:
      estimate.pickupLocation,

    dropoffLocation:
      estimate.dropoffLocation,

    miles:
      estimate.miles,

    durationMinutes:
      estimate.durationMinutes,

    fare:
      estimate.fare,

    rideType:
      estimate.rideType,

    tipPercent,
    tipAmount,

    totalFare:
      estimate.fare == null ? null : Math.round((Number(estimate.fare) + tipAmount)*100)/100,

    status:
      'requested',

    requestedAt:
      requestedAt.toISOString(),

    estimatedArrivalMinutes,

    estimatedArrivalAt:
      estimate.serviceType === 'ride' ? estimatedArrivalAt.toISOString() : null,

    estimatedFinishAt:
      estimate.serviceType === 'ride' ? estimatedFinishAt.toISOString() : null,

    driverId: null,
    driverName: null,

    driverLocation: null,

    acceptedAt: null,
    arrivedAt: null,
    startedAt: null,
    completedAt: null,
    cancelledAt: null
  };


  submitting = true;
  $('requestBtn').disabled = true;
  /*
    Create the matching
    Firestore ride document.
  */

  try {

    await setDoc(
      doc(
        db,
        'rides',
        ride.id
      ),
      ride
    );

    console.log(
      'FareRide created in Firestore:',
      ride.id
    );

  } catch (error) {

    console.error(
      'Firestore ride creation failed:',
      error
    );

    $('msg').textContent =
      error.code === 'permission-denied' ? 'Request blocked: your rider account must be approved and Firebase ride permissions must be enabled.' : 'Request was not sent. Check your connection and try again.';
    submitting = false;
    updateRequestButton();

    return;
  }


  submitting = false;
  const saved = getRides();
  saved.unshift(ride);
  saveRides(saved);
  localStorage.setItem(LAST, ride.id);
  window.dispatchEvent(new Event('fareride-new-ride'));
  $('msg').textContent =
    'Ride requested - waiting for a driver';

  $('requestBtn').disabled =
    true;

  bookingDraft=false;
  showRideStatus(ride);

  watchRide(ride.id);
};


window.addEventListener(
  'storage',
  checkLocalRideStatus
);


const existingRideId =
  localStorage.getItem(LAST);

if (existingRideId) {

  checkLocalRideStatus();

  watchRide(
    existingRideId
  );
}

window.addEventListener('fareride-ride-restored',event=>{
 const ride=event.detail;if(!ride||ride.riderId!==auth.currentUser?.uid)return;
 updateLocalRideFromFirestore(ride.id,ride);showRideStatus(ride);
 if(watchedRideId!==ride.id)watchRide(ride.id);
});

window.addEventListener('fareride-clear-trip',()=>{activeRide=null;updateRequestButton();});


