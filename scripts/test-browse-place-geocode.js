#!/usr/bin/env node
/**
 * Town-name geocoding + map viewport (bbox) parsing — offline (no network).
 */
const assert = require('assert');
const { pickBestPlace, normalisePlaceQuery } = require('../api/_lib/postcode-geocode');
const { parseBrowseQuery } = require('../api/_lib/browse-events-query');

// postcodes.io /places?q=york returns a hamlet first — the city must win.
const yorkRows = [
  { name_1: 'York', local_type: 'Hamlet', county_unitary: 'Lancashire', latitude: 53.79, longitude: -2.44 },
  { name_1: 'York', local_type: 'City', county_unitary: 'York', latitude: 53.962, longitude: -1.0837 },
  { name_1: 'New York', local_type: 'Village', latitude: 53.07, longitude: -0.13 },
  { name_1: 'York Town', local_type: 'Suburban Area', latitude: 51.33, longitude: -0.77 },
];
assert.strictEqual(pickBestPlace(yorkRows, 'york', '').local_type, 'City');

const bridRows = [
  { name_1: 'Bridlington', local_type: 'Town', county_unitary: 'East Riding of Yorkshire', latitude: 54.0844, longitude: -0.1932 },
];
assert.strictEqual(pickBestPlace(bridRows, 'bridlington', '').name_1, 'Bridlington');

// County hint disambiguates same-name places.
const driffield = [
  { name_1: 'Driffield', local_type: 'Village', county_unitary: 'Gloucestershire', latitude: 51.69, longitude: -1.89 },
  { name_1: 'Driffield', local_type: 'Village', county_unitary: 'East Riding of Yorkshire', latitude: 54.0, longitude: -0.44 },
];
assert.strictEqual(pickBestPlace(driffield, 'driffield', 'east yorkshire').county_unitary, 'East Riding of Yorkshire');

// Unrelated substring matches never win.
assert.strictEqual(pickBestPlace([{ name_1: 'Hull Bridge', local_type: 'Village', latitude: 1, longitude: 1 }], 'bridlington', ''), null);

assert.strictEqual(normalisePlaceQuery('  Bridlington, East Yorkshire '), 'bridlington');
assert.strictEqual(normalisePlaceQuery('Scarborough UK'), 'scarborough');

// Map viewport replaces the typed location.
const withBbox = parseBrowseQuery({
  mode: 'pins',
  bbox: '53.5,-1.0,54.5,0.2',
  location: 'Bridlington',
  radius: '15',
  lat: '54.08',
  lng: '-0.19',
});
assert.deepStrictEqual(withBbox.bbox, { south: 53.5, west: -1, north: 54.5, east: 0.2 });
assert.strictEqual(withBbox.location, '');
assert.strictEqual(withBbox.lat, null);
assert.strictEqual(withBbox.radiusMi, null);

assert.strictEqual(parseBrowseQuery({ bbox: 'nope' }).bbox, null);
assert.strictEqual(parseBrowseQuery({ bbox: '1,2,3' }).bbox, null);
assert.strictEqual(parseBrowseQuery({ location: 'Bridlington', radius: '15' }).location, 'Bridlington');

console.log('test-browse-place-geocode: ok');
