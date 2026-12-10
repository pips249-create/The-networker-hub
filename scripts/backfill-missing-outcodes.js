#!/usr/bin/env node
/**
 * Backfill events.outcode when missing (non-cancelled).
 * Strategy:
 *  1) Parse from postcode / address / venue / location_label
 *  2) Modal outcode from sibling events with the same city
 *  3) postcodes.io places lookup for remaining UK place names
 * Online / non-UK rows are skipped.
 *
 * Usage:
 *   node scripts/backfill-missing-outcodes.js
 *   node scripts/backfill-missing-outcodes.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const {
  parseOutcode,
  parseFullUkPostcode,
  parseCityFromLocationLabel,
  cityRegionFromInput,
  REGION_SECTORS,
} = require('../api/_lib/uk-outcode');

const APPLY = process.argv.includes('--apply');
const PLACE_CACHE = Object.create(null);

const REGION_FALLBACK_OUTCODE = {
  manchester: 'M1',
  london: 'EC1',
  'central-london': 'EC1',
  'north-london': 'N1',
  'south-london': 'SE1',
  'east-london': 'E1',
  'west-london': 'W2',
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
  belfast: 'BT1',
  reading: 'RG1',
  leicester: 'LE1',
  bournemouth: 'BH1',
  york: 'YO1',
};

function isOnlineRow(e) {
  const city = String(e.city || '').trim();
  const label = String(e.location_label || '').trim();
  const venue = String(e.venue || '').trim();
  const title = String(e.title || '').trim();
  if (/^online$/i.test(city) || /^online$/i.test(label) || /^online$/i.test(venue)) return true;
  if (/\bonline\b/i.test(venue) && !e.postcode) return true;
  if (/\bonline\b/i.test(title) && !e.city && !e.postcode && !e.venue) return true;
  return false;
}

/** Longest-first UK place names for title scraping. */
const TITLE_CITY_NAMES = [
  'Milton Keynes',
  'Newcastle upon Tyne',
  'Kingston upon Hull',
  'Weston Super Mare',
  'Weston-super-Mare',
  'Stoke-on-Trent',
  'Stoke on Trent',
  'Newcastle',
  'Wolverhampton',
  'Huddersfield',
  'Southampton',
  'Portsmouth',
  'Northampton',
  'Nottingham',
  'Birmingham',
  'Manchester',
  'Edinburgh',
  'Bournemouth',
  'Cheltenham',
  'Aberdeen',
  'Cambridge',
  'Leicester',
  'Liverpool',
  'Sheffield',
  'Coventry',
  'Brighton',
  'Bradford',
  'Plymouth',
  'Norwich',
  'Swindon',
  'Cardiff',
  'Bristol',
  'Glasgow',
  'Belfast',
  'Reading',
  'Oxford',
  'Chester',
  'Dundee',
  'Solihull',
  'Telford',
  'Derby',
  'Leeds',
  'York',
  'Hull',
  'London',
  'Stoke',
  'Lichfield',
  'Canterbury',
  'Chepstow',
  'Caterham',
  'Swanley',
  'Marlow',
  'Maidenhead',
  'Abergele',
  'Leyland',
  'Braintree',
  'Altrincham',
  'Hove',
  'Doncaster',
  'Preston',
  'Crewe',
  'Exeter',
  'Bath',
  'Ipswich',
  'Luton',
  'Watford',
  'Harrogate',
  'Scarborough',
  'Rotherham',
  'Barnsley',
  'Halifax',
  'Wakefield',
  'Durham',
  'Lincoln',
  'Warrington',
  'Salford',
  'Bolton',
  'Stockport',
  'Wigan',
  'Blackpool',
  'Guildford',
  'Woking',
  'Poole',
  'Swansea',
  'Newport',
  'Motherwell',
  'Huntingdon',
  'Peterborough',
  'Colchester',
  'Chelmsford',
  'Maidstone',
  'Tunbridge Wells',
  'Sevenoaks',
  'Penarth',
  'Slough',
  'Canterbury',
  'Oldham',
  'Burgess Hill',
  'Hastings',
  'Worcester',
  'Shetland',
  'Lerwick',
].sort((a, b) => b.length - a.length);

function cityFromTitle(title) {
  const t = String(title || '');
  if (!t) return '';
  for (const name of TITLE_CITY_NAMES) {
    const re = new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
    if (re.test(t)) return name;
  }
  return '';
}

function extractOutcode(e) {
  const fields = [e.postcode, e.address, e.venue, e.location_label, e.city];
  for (const field of fields) {
    const full = parseFullUkPostcode(field);
    const oc = parseOutcode(full || field);
    if (oc) return oc;
  }
  const blob = fields.filter(Boolean).join(', ');
  const full = parseFullUkPostcode(blob);
  return parseOutcode(full || blob) || '';
}

const SKIP_PLACE_QUERIES = new Set([
  'online',
  'united kingdom',
  'uk',
  'venue tbc',
  'tbc',
  'n/a',
  'na',
  'tba',
  'changes each month',
  'india',
  'zimbabwe',
  'stockholm',
  'kitzbühel',
  'kitzbuhel',
]);

function placeQuery(e) {
  const candidates = [];
  const city = String(e.city || '').trim();
  if (city) candidates.push(city);
  const fromLabel = parseCityFromLocationLabel(e.location_label || e.venue || '', e.postcode);
  if (fromLabel) candidates.push(fromLabel);
  const venue = String(e.venue || '').trim();
  if (venue.includes(',')) {
    const parts = venue.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length) candidates.push(parts[parts.length - 1]);
  }
  if (venue && !/^venue tbc$/i.test(venue) && !/^tbc$/i.test(venue)) {
    candidates.push(venue.split(',')[0].trim());
  }
  const fromTitle = cityFromTitle(e.title);
  if (fromTitle) candidates.push(fromTitle);

  for (const raw of candidates) {
    const q = String(raw || '').trim();
    if (!q) continue;
    if (SKIP_PLACE_QUERIES.has(q.toLowerCase())) continue;
    if (/venue to be announced|venue tba|changes each month/i.test(q)) continue;
    return q;
  }
  return '';
}

function buildNameOutcodeIndex(all) {
  const index = Object.create(null);
  for (const e of all) {
    const city = String(e.city || '').trim();
    const oc = String(e.outcode || '').trim().toUpperCase();
    if (!city || !oc) continue;
    if (!index[city.toLowerCase()]) index[city.toLowerCase()] = Object.create(null);
    index[city.toLowerCase()][oc] = (index[city.toLowerCase()][oc] || 0) + 1;
  }
  const mode = Object.create(null);
  for (const [city, counts] of Object.entries(index)) {
    let best = '';
    let bestN = 0;
    for (const [oc, n] of Object.entries(counts)) {
      if (n > bestN) {
        best = oc;
        bestN = n;
      }
    }
    if (best) mode[city] = best;
  }
  // Canonical aliases
  const aliases = {
    hull: 'hull',
    'kingston upon hull': 'hull',
    stoke: 'stoke-on-trent',
    'stoke on trent': 'stoke-on-trent',
    newcastle: 'newcastle upon tyne',
    'weston super mare': 'weston-super-mare',
  };
  for (const [from, to] of Object.entries(aliases)) {
    if (!mode[from] && mode[to]) mode[from] = mode[to];
    if (!mode[to] && mode[from]) mode[to] = mode[from];
  }
  return mode;
}

async function lookupPlaceOutcode(query) {
  const key = String(query || '')
    .trim()
    .toLowerCase();
  if (!key) return null;
  if (Object.prototype.hasOwnProperty.call(PLACE_CACHE, key)) return PLACE_CACHE[key];

  const region = cityRegionFromInput(key);
  if (region && REGION_FALLBACK_OUTCODE[region]) {
    PLACE_CACHE[key] = REGION_FALLBACK_OUTCODE[region];
    return PLACE_CACHE[key];
  }
  if (region && Array.isArray(REGION_SECTORS[region]) && REGION_SECTORS[region].length) {
    PLACE_CACHE[key] = REGION_SECTORS[region][0];
    return PLACE_CACHE[key];
  }

  try {
    const res = await fetch(
      'https://api.postcodes.io/places?q=' + encodeURIComponent(query) + '&limit=5'
    );
    if (res.ok) {
      const data = await res.json();
      const results = (data && data.result) || [];
      for (const place of results) {
        if (place.latitude != null && place.longitude != null) {
          const near = await fetch(
            'https://api.postcodes.io/postcodes?lon=' +
              encodeURIComponent(place.longitude) +
              '&lat=' +
              encodeURIComponent(place.latitude) +
              '&limit=1'
          );
          if (near.ok) {
            const nearData = await near.json();
            const oc = nearData && nearData.result && nearData.result[0] && nearData.result[0].outcode;
            if (oc) {
              PLACE_CACHE[key] = String(oc).toUpperCase();
              return PLACE_CACHE[key];
            }
          }
        }
      }
    }
    // Fallback: outcode endpoint when the query looks like a town that maps to an outcode name
    const outRes = await fetch(
      'https://api.postcodes.io/outcodes/' + encodeURIComponent(String(query).replace(/\s+/g, ''))
    );
    if (outRes.ok) {
      const outData = await outRes.json();
      const oc = outData && outData.result && outData.result.outcode;
      if (oc) {
        PLACE_CACHE[key] = String(oc).toUpperCase();
        return PLACE_CACHE[key];
      }
    }
  } catch (_) {
    /* ignore */
  }
  PLACE_CACHE[key] = null;
  return null;
}

async function loadAllActive(sb) {
  const page = 1000;
  let from = 0;
  const out = [];
  while (true) {
    const { data, error } = await sb
      .from('events')
      .select('id,title,city,postcode,outcode,venue,address,location_label,status')
      .neq('status', 'cancelled')
      .range(from, from + page - 1);
    if (error) throw error;
    out.push(...(data || []));
    if (!data || data.length < page) break;
    from += page;
  }
  return out;
}

function cityModeMap(all) {
  const counts = Object.create(null);
  for (const e of all) {
    const city = String(e.city || '').trim();
    const oc = String(e.outcode || '').trim().toUpperCase();
    if (!city || !oc) continue;
    if (!counts[city]) counts[city] = Object.create(null);
    counts[city][oc] = (counts[city][oc] || 0) + 1;
  }
  const mode = Object.create(null);
  for (const city of Object.keys(counts)) {
    let best = '';
    let bestN = 0;
    for (const [oc, n] of Object.entries(counts[city])) {
      if (n > bestN) {
        best = oc;
        bestN = n;
      }
    }
    if (best) mode[city] = best;
  }
  return mode;
}

async function applyPatches(sb, patches) {
  // Group by outcode for fewer round-trips where possible; still update by id for safety.
  let ok = 0;
  let fail = 0;
  const chunk = 80;
  for (let i = 0; i < patches.length; i += chunk) {
    const slice = patches.slice(i, i + chunk);
    await Promise.all(
      slice.map(async (p) => {
        const { error } = await sb.from('events').update({ outcode: p.outcode }).eq('id', p.id);
        if (error) {
          fail++;
          console.warn('  patch failed', p.id, error.message);
        } else ok++;
      })
    );
    if ((i / chunk) % 10 === 0) {
      console.log('  … ' + Math.min(i + chunk, patches.length) + '/' + patches.length);
    }
  }
  return { ok, fail };
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log('Loading events…');
  const all = await loadAllActive(sb);
  const missing = all.filter((e) => !(e.outcode && String(e.outcode).trim()));
  const cityModes = cityModeMap(all);
  const nameIndex = buildNameOutcodeIndex(all);
  console.log('Active', all.length, '| missing outcode', missing.length);

  const patches = [];
  let skippedOnline = 0;
  let fromText = 0;
  let fromCityMode = 0;
  let fromTitleCity = 0;
  let fromPlace = 0;
  let unresolved = 0;

  for (const e of missing) {
    if (isOnlineRow(e)) {
      skippedOnline++;
      continue;
    }
    let oc = extractOutcode(e);
    let source = 'text';
    if (!oc) {
      const city = String(e.city || '').trim();
      if (city && cityModes[city]) {
        oc = cityModes[city];
        source = 'city-mode';
      }
    }
    if (!oc) {
      const q = placeQuery(e);
      if (q) {
        const keyed = nameIndex[q.toLowerCase()];
        if (keyed) {
          oc = keyed;
          source = 'title-city';
        } else {
          oc = await lookupPlaceOutcode(q);
          if (oc) source = 'place';
        }
      }
    }
    if (!oc) {
      unresolved++;
      continue;
    }
    if (source === 'text') fromText++;
    else if (source === 'city-mode') fromCityMode++;
    else if (source === 'title-city') fromTitleCity++;
    else fromPlace++;
    patches.push({ id: e.id, outcode: oc });
  }

  console.log({
    wouldPatch: patches.length,
    fromText,
    fromCityMode,
    fromTitleCity,
    fromPlace,
    skippedOnline,
    unresolved,
  });

  if (!APPLY) {
    console.log('\nRe-run with --apply to write.');
    return;
  }
  const { ok, fail } = await applyPatches(sb, patches);
  console.log('\nDone. patched', ok, 'failed', fail);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
