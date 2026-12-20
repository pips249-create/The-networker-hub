/**
 * UK postcode geocoding via postcodes.io (no API key required).
 */
const { parseOutcode, cityRegionFromInput } = require('./uk-outcode');

const REGION_OUTCODE = {
  manchester: 'M1',
  london: 'EC1A',
  birmingham: 'B1',
  leeds: 'LS1',
  liverpool: 'L1',
  bristol: 'BS1',
  edinburgh: 'EH1',
  glasgow: 'G1',
  cambridge: 'CB1',
  oxford: 'OX1',
  newcastle: 'NE1',
  sheffield: 'S1',
  nottingham: 'NG1',
  cardiff: 'CF10',
  brighton: 'BN1',
  chester: 'CH1',
  york: 'YO1',
  carlisle: 'CA3',
};

async function geocodeUkOutcode(outcode) {
  const code = String(outcode || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  if (!code) return null;
  try {
    const res = await fetch('https://api.postcodes.io/outcodes/' + encodeURIComponent(code));
    if (!res.ok) return null;
    const data = await res.json();
    const result = data && data.result;
    if (!result) return null;
    return {
      latitude: result.latitude != null ? Number(result.latitude) : null,
      longitude: result.longitude != null ? Number(result.longitude) : null,
      city:
        (Array.isArray(result.admin_district) ? result.admin_district[0] : result.admin_district) ||
        '',
      outcode: result.outcode || code,
    };
  } catch {
    return null;
  }
}

async function geocodeUkPostcode(postcode) {
  const pc = String(postcode || '')
    .trim()
    .replace(/\s+/g, '');
  if (!pc) return null;

  try {
    const res = await fetch('https://api.postcodes.io/postcodes/' + encodeURIComponent(pc));
    if (!res.ok) return null;
    const data = await res.json();
    const result = data && data.result;
    if (!result) return null;
    return {
      latitude: result.latitude != null ? Number(result.latitude) : null,
      longitude: result.longitude != null ? Number(result.longitude) : null,
      city: result.admin_district || result.parish || result.region || '',
      outcode: result.outcode || '',
    };
  } catch {
    return null;
  }
}

/** Common aliases people type that the gazetteer lists under a longer name. */
const PLACE_ALIASES = {
  hull: 'kingston upon hull',
  'kingston upon hull': 'kingston upon hull',
  'newcastle upon tyne': 'newcastle upon tyne',
  brum: 'birmingham',
  mcr: 'manchester',
};

/**
 * Offline fallback when postcodes.io /places is slow or down. Town centres only —
 * enough to keep radius search working for the East Yorkshire / Humber patch.
 */
const STATIC_PLACE_COORDS = {
  bridlington: [54.0844, -0.1932, 'YO15'],
  driffield: [54.0057, -0.4401, 'YO25'],
  filey: [54.2077, -0.2938, 'YO14'],
  scarborough: [54.2816, -0.4022, 'YO11'],
  beverley: [53.8416, -0.4322, 'HU17'],
  'kingston upon hull': [53.7446, -0.3326, 'HU1'],
  hessle: [53.7197, -0.4399, 'HU13'],
  withernsea: [53.7289, 0.0319, 'HU19'],
  hornsea: [53.9101, -0.1658, 'HU18'],
  pocklington: [53.9319, -0.7777, 'YO42'],
  malton: [54.1352, -0.7978, 'YO17'],
  whitby: [54.4858, -0.6136, 'YO21'],
  york: [53.962, -1.0837, 'YO1'],
  leeds: [53.8007, -1.5503, 'LS1'],
  harrogate: [53.9921, -1.5418, 'HG1'],
  selby: [53.7838, -1.0645, 'YO8'],
  goole: [53.7048, -0.8745, 'DN14'],
  grimsby: [53.5675, -0.0808, 'DN31'],
  carlisle: [54.8926, -2.933, 'CA3'],
};

const PLACE_TYPE_RANK = {
  city: 0,
  town: 1,
  'suburban area': 2,
  village: 3,
  hamlet: 4,
};

const PLACE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const PLACE_CACHE_MAX = 500;
const placeCache = new Map();

function normalisePlaceQuery(raw) {
  let text = String(raw || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s'’.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  text = text.replace(/\b(uk|united kingdom|england|scotland|wales)$/i, '').trim();
  return text;
}

function placeKeyForCompare(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function countyHintFromInput(raw) {
  const parts = String(raw || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return parts.length > 1 ? parts.slice(1).join(' ') : '';
}

function pickBestPlace(rows, query, countyHint) {
  const needle = placeKeyForCompare(query);
  if (!needle) return null;
  let best = null;
  let bestScore = Infinity;
  (rows || []).forEach((row, index) => {
    if (!row || row.latitude == null || row.longitude == null) return;
    const nameKey = placeKeyForCompare(row.name_1);
    if (!nameKey) return;
    const exact = nameKey === needle;
    const prefix = !exact && nameKey.indexOf(needle) === 0;
    if (!exact && !prefix) return;
    const type = String(row.local_type || '').toLowerCase();
    const typeRank = Object.prototype.hasOwnProperty.call(PLACE_TYPE_RANK, type)
      ? PLACE_TYPE_RANK[type]
      : 5;
    let score = (exact ? 0 : 20) + typeRank * 2 + index * 0.01;
    if (countyHint) {
      const hay = [row.county_unitary, row.district_borough, row.region]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      const hintWords = countyHint.split(/\s+/).filter((w) => w.length > 2);
      if (hintWords.length && hintWords.some((w) => hay.includes(w))) score -= 10;
    }
    if (score < bestScore) {
      bestScore = score;
      best = row;
    }
  });
  return best;
}

function placeCacheGet(key) {
  const hit = placeCache.get(key);
  if (!hit) return undefined;
  if (hit.expires < Date.now()) {
    placeCache.delete(key);
    return undefined;
  }
  return hit.value;
}

function placeCacheSet(key, value, ttlMs) {
  if (placeCache.size >= PLACE_CACHE_MAX) {
    const first = placeCache.keys().next();
    if (!first.done) placeCache.delete(first.value);
  }
  placeCache.set(key, { value, expires: Date.now() + (ttlMs || PLACE_CACHE_TTL_MS) });
}

function staticPlaceResult(key) {
  const hit = STATIC_PLACE_COORDS[key];
  if (!hit) return null;
  return {
    latitude: hit[0],
    longitude: hit[1],
    city: key.replace(/\b\w/g, (c) => c.toUpperCase()),
    outcode: hit[2] || '',
  };
}

/**
 * Town / city / village name → coordinates (postcodes.io /places, OS Open Names).
 * "Bridlington", "Hull", "Scarborough, North Yorkshire" etc.
 */
async function geocodeUkPlace(name) {
  const query = normalisePlaceQuery(name);
  if (query.length < 3) return null;
  const aliased = PLACE_ALIASES[query] || query;
  const countyHint = countyHintFromInput(name);
  const cacheKey = aliased + '|' + countyHint;

  const cached = placeCacheGet(cacheKey);
  if (cached !== undefined) return cached;

  let result = null;
  let apiOk = false;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 4500) : null;
  try {
    const res = await fetch(
      'https://api.postcodes.io/places?q=' + encodeURIComponent(aliased) + '&limit=10',
      controller ? { signal: controller.signal } : undefined
    );
    if (res.ok) {
      apiOk = true;
      const data = await res.json();
      const row = pickBestPlace(data && data.result, aliased, countyHint);
      if (row) {
        result = {
          latitude: Number(row.latitude),
          longitude: Number(row.longitude),
          city: row.name_1 || '',
          outcode: row.outcode || '',
        };
      }
    }
  } catch {
    /* fall through to static table */
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (!result) result = staticPlaceResult(placeKeyToStatic(aliased));
  // Cache misses briefly so a flaky API call does not stick for hours.
  placeCacheSet(cacheKey, result, result || apiOk ? undefined : 60 * 1000);
  return result;
}

function placeKeyToStatic(aliased) {
  return Object.prototype.hasOwnProperty.call(STATIC_PLACE_COORDS, aliased) ? aliased : '';
}

/** Resolve a profile / browse location string to coordinates. */
async function geocodeUkLocation(location) {
  const raw = String(location || '').trim();
  if (!raw) return null;

  const postcode = parseOutcode(raw);
  if (postcode) {
    const fromPostcode = await geocodeUkPostcode(postcode);
    if (fromPostcode?.latitude != null && fromPostcode?.longitude != null) {
      return fromPostcode;
    }
    const fromOutcode = await geocodeUkOutcode(postcode);
    if (fromOutcode?.latitude != null && fromOutcode?.longitude != null) {
      return fromOutcode;
    }
  }

  const region = cityRegionFromInput(raw);
  if (region && REGION_OUTCODE[region]) {
    const fromRegion = await geocodeUkOutcode(REGION_OUTCODE[region]);
    if (fromRegion?.latitude != null && fromRegion?.longitude != null) return fromRegion;
  }

  // Town names (Bridlington, Scarborough, Hull …) are not postcodes or metro aliases.
  const fromPlace = await geocodeUkPlace(raw);
  if (fromPlace?.latitude != null && fromPlace?.longitude != null) return fromPlace;

  return null;
}

module.exports = {
  geocodeUkPostcode,
  geocodeUkOutcode,
  geocodeUkLocation,
  geocodeUkPlace,
  pickBestPlace,
  normalisePlaceQuery,
};
