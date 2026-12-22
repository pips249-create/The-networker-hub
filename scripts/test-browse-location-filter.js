#!/usr/bin/env node
/**
 * Location filter mode:
 * - major metros + full postcodes → mile radius
 * - smaller cities / counties / outcodes → postcode sectors
 * - metro city pages also keep their own postcode sectors (OR with radius)
 */
const assert = require('assert');
const {
  outcodeListForLocation,
  parseFullUkPostcode,
  cityRegionFromInput,
  isMetroRadiusRegion,
  REGION_SECTORS,
  haversineMiles,
} = require('../api/_lib/uk-outcode');

function prefersOutcodeLocation(location, outcodes) {
  const raw = String(location || '').trim();
  if (!raw) return false;
  if (parseFullUkPostcode(raw)) return false;
  const region = cityRegionFromInput(raw);
  if (region && isMetroRadiusRegion(region)) return false;
  if (region) return true;
  const { parseOutcode } = require('../api/_lib/uk-outcode');
  if (parseOutcode(raw) && !region) return true;
  // Ignore client fuzzy outcode allowlists for unknown towns (Bridlington → YO15).
  void outcodes;
  return false;
}

function prefersGeoRadius(location) {
  const raw = String(location || '').trim();
  if (!raw) return false;
  if (parseFullUkPostcode(raw)) return true;
  const region = cityRegionFromInput(raw);
  return !!(region && isMetroRadiusRegion(region));
}

/** Mirrors browse-events-query metro sector fallback for unit coverage. */
function metroCityRegion(location) {
  const raw = String(location || '').trim();
  if (!raw || parseFullUkPostcode(raw)) return null;
  const region = cityRegionFromInput(raw);
  if (!region || !isMetroRadiusRegion(region)) return null;
  return region;
}

function rowPassesMetroOrRadius(row, location, center, radiusMi) {
  if (row.format_tab === 'online') return true;
  const region = metroCityRegion(location);
  if (region) {
    const outcodes = outcodeListForLocation(location);
    const oc = String(row.outcode || '')
      .trim()
      .toUpperCase();
    if (oc && outcodes && outcodes.includes(oc)) return true;
    const hay = [row.city, row.location_label].filter(Boolean).join(' ').toLowerCase();
    if (hay.includes(region.replace(/-/g, ' '))) return true;
  }
  const lat = row.latitude != null ? Number(row.latitude) : null;
  const lng = row.longitude != null ? Number(row.longitude) : null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return haversineMiles(center[0], center[1], lat, lng) <= radiusMi;
}

assert(cityRegionFromInput('Chester') === 'chester');
assert(!isMetroRadiusRegion('chester'));
assert(isMetroRadiusRegion('birmingham'));
assert(isMetroRadiusRegion('manchester'));
assert(isMetroRadiusRegion('liverpool'));
assert(isMetroRadiusRegion('glasgow'));

const chesterOutcodes = outcodeListForLocation('Chester');
assert(Array.isArray(chesterOutcodes));
assert(chesterOutcodes.includes('CH1'));
assert(!chesterOutcodes.includes('L1'));

assert(prefersOutcodeLocation('Chester'));
assert(prefersOutcodeLocation('Cambridge'));
assert(prefersOutcodeLocation('Oxford'));
assert(prefersOutcodeLocation('Brighton'));
assert(prefersOutcodeLocation('CH1'));
assert(!prefersOutcodeLocation('CH1 2AB'));
assert(!prefersOutcodeLocation('Birmingham'));
assert(!prefersOutcodeLocation('Manchester'));
assert(!prefersOutcodeLocation('Liverpool'));
assert(!prefersOutcodeLocation('Glasgow'));
assert(!prefersOutcodeLocation('Tarporley'));
assert(
  !prefersOutcodeLocation('Bridlington', ['YO15', 'YO16']),
  'unknown towns stay on mile radius even if client sends fuzzy outcodes'
);
assert(!prefersOutcodeLocation('Filey'));

assert(prefersGeoRadius('Birmingham'));
assert(prefersGeoRadius('Glasgow'));
assert(prefersGeoRadius('CH1 2AB'));
assert(!prefersGeoRadius('Chester'));
assert(!prefersGeoRadius('CH1'));

const glasgowOutcodes = outcodeListForLocation('Glasgow');
assert(Array.isArray(glasgowOutcodes));
assert(glasgowOutcodes.includes('G1'));
assert(glasgowOutcodes.includes('G75'), 'East Kilbride G75 belongs on Glasgow networking');
assert(glasgowOutcodes.includes('G84'), 'Helensburgh G84 belongs on Glasgow networking');
assert(glasgowOutcodes.includes('G70'));
assert(glasgowOutcodes.includes('G79'));
assert(REGION_SECTORS.glasgow.includes('G75'));

assert(metroCityRegion('Glasgow') === 'glasgow');
assert(metroCityRegion('G1 1AA') === null);
assert(metroCityRegion('Chester') === null);

// Helensburgh (~21 mi) is outside the default 15 mi radius but has a Glasgow sector.
const glasgowCenter = [55.8642, -4.2518];
assert(
  !rowPassesMetroOrRadius(
    { outcode: 'PA1', latitude: 55.9969, longitude: -4.7326, format_tab: 'in-person' },
    'Glasgow',
    glasgowCenter,
    15
  ),
  'non-Glasgow outcode outside radius stays excluded'
);
assert(
  rowPassesMetroOrRadius(
    { outcode: 'G84', latitude: 55.9969, longitude: -4.7326, format_tab: 'in-person' },
    'Glasgow',
    glasgowCenter,
    15
  ),
  'G84 Glasgow-sector event outside radius still matches'
);
assert(
  rowPassesMetroOrRadius(
    { outcode: 'G75', latitude: null, longitude: null, format_tab: 'in-person' },
    'Glasgow',
    glasgowCenter,
    15
  ),
  'G75 event without coords still matches via sector'
);
assert(
  rowPassesMetroOrRadius(
    { outcode: null, city: 'Glasgow', latitude: null, longitude: null, format_tab: 'in-person' },
    'Glasgow',
    glasgowCenter,
    15
  ),
  'city-name-only Glasgow listing still matches'
);

const yorkshireOutcodes = outcodeListForLocation('Yorkshire');
assert(Array.isArray(yorkshireOutcodes));
assert(yorkshireOutcodes.length > 120, 'Yorkshire has more than 120 sectors');
assert(yorkshireOutcodes.includes('S1'), 'Sheffield S1 belongs on Yorkshire');
assert(yorkshireOutcodes.includes('HU1'), 'Hull HU1 belongs on Yorkshire');
assert(yorkshireOutcodes.includes('DN1'), 'Doncaster DN1 belongs on Yorkshire');

const {
  regionLocationTextFilters,
  placeNameMatchesLocation,
  rowMatchesRegionPlaceNames,
  cityRegionFromInput: cityRegion,
} = require('../api/_lib/uk-outcode');
const yorkText = regionLocationTextFilters('yorkshire');
assert(yorkText && /yorkshire/i.test(yorkText.cityName));
assert(
  Array.isArray(yorkText.placeNames) &&
    yorkText.placeNames.some((n) => /leeds/i.test(n)) &&
    yorkText.placeNames.some((n) => /sheffield/i.test(n)),
  'Yorkshire text fallback includes nested cities'
);

assert(placeNameMatchesLocation('Chester', 'Chester'));
assert(placeNameMatchesLocation('Near Chester, UK', 'Chester'));
assert(!placeNameMatchesLocation('Manchester', 'Chester'), 'Manchester is not Chester');
assert(!placeNameMatchesLocation('Winchester', 'Chester'), 'Winchester is not Chester');
assert(!placeNameMatchesLocation('Colchester', 'Chester'), 'Colchester is not Chester');
assert(placeNameMatchesLocation('Chester-le-Street', 'Chester'));
assert(cityRegion('Winchester') !== 'chester', 'Winchester must not resolve as Chester');
assert(cityRegion('Colchester') !== 'chester', 'Colchester must not resolve as Chester');
assert(cityRegion('Dorchester') !== 'chester', 'Dorchester must not resolve as Chester');
assert(cityRegion('Chester-le-Street') !== 'chester', 'Chester-le-Street must not resolve as Chester');
assert(cityRegion('Chester Moor') !== 'chester', 'Chester Moor must not resolve as Chester');
assert(cityRegion('New York') !== 'york', 'New York must not resolve as York');
assert(cityRegion('Manchester') === 'manchester');
assert(cityRegion('Chester') === 'chester');
assert(cityRegion('Cheshire') === 'cheshire');
assert(cityRegion('Near Chester') === 'chester', 'Chester as a whole word still resolves');
assert(cityRegion('Chester, Cheshire') === 'cheshire', 'longer county name wins in free text');

assert(
  rowMatchesRegionPlaceNames({ city: 'Chester', location_label: '' }, 'cheshire'),
  'Chester city belongs on Cheshire text fallback'
);
assert(
  !rowMatchesRegionPlaceNames({ city: 'Manchester', location_label: '' }, 'cheshire'),
  'Manchester must not pass Cheshire text fallback'
);
assert(
  !rowMatchesRegionPlaceNames({ city: 'Colchester', location_label: '' }, 'chester'),
  'Colchester must not pass Chester text fallback'
);

const {
  regionTextOrParts,
  textHasPlaceName,
  includeOnlineInLocationFilter,
} = require('../api/_lib/browse-events-query');

assert(textHasPlaceName('Chester', 'chester'));
assert(textHasPlaceName('York, North Yorkshire', 'york'));
assert(!textHasPlaceName('Chester Moor', 'chester'), 'Chester Moor must not match Chester');
assert(!textHasPlaceName('Colchester', 'chester'), 'Colchester must not match Chester');
assert(!textHasPlaceName('Dorchester', 'chester'), 'Dorchester must not match Chester');
assert(!textHasPlaceName('Yorkshire', 'york'), 'Yorkshire must not match York');
assert(textHasPlaceName('York', 'york'));
assert(
  !textHasPlaceName('Carlisle House', 'carlisle'),
  'venue name Carlisle House must not match town Carlisle'
);
assert(textHasPlaceName('Carlisle', 'carlisle'));
assert(textHasPlaceName('Carlisle, Cumbria', 'carlisle'));

const chesterParts = regionTextOrParts('chester').join(',');
assert(!/ilike\.%chester%/i.test(chesterParts), 'Chester SQL must not use loose %chester%');
assert(/city\.ilike\.chester\b/i.test(chesterParts) || /city\.ilike\."chester"/i.test(chesterParts));

assert(
  !includeOnlineInLocationFilter({
    location: 'Bridlington',
    lat: 54.08,
    lng: -0.19,
    radiusMi: 25,
    inPerson: true,
    online: true,
  }),
  'location + in-person should not keep every UK webinar'
);
assert(
  includeOnlineInLocationFilter({
    location: 'Bridlington',
    lat: 54.08,
    lng: -0.19,
    radiusMi: 25,
    inPerson: false,
    online: true,
  }),
  'online-only location browse may still include webinars'
);

console.log('test-browse-location-filter: ok');
