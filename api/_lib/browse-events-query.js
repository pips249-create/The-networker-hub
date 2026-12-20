/**
 * Paginated public event browse — server-side filters for scale.
 */
const { isEventCurrentlyFeatured } = require('./event-featured-plans');
const { SPOTLIGHT_CAROUSEL_MAX } = require('./spotlight-carousel-limits');
const {
  countBrowseSeriesOccurrences,
  collapseBrowseSameSlotDuplicates,
  dedupeBrowseRowsBySeries,
  idToSeriesCountMap,
  attachBrowseSeriesCounts,
} = require('./event-series-peers');
const {
  sanitizeSearchTerm,
  tokenizeSearchQuery,
  searchTermIlikePatterns,
  formatIlikeFilter,
} = require('./search-match');
const {
  outcodeListForLocation,
  haversineMiles,
  bboxForRadiusMiles,
  cityRegionFromInput,
  regionLocationTextFilters,
  parseFullUkPostcode,
  parseOutcode,
  isMetroRadiusRegion,
} = require('./uk-outcode');
const { geocodeUkLocation } = require('./postcode-geocode');
const {
  eventsFromPublishedRows,
  isUpcomingBrowseEvent,
  isApprovedPublicEventPayload,
} = require('./supabase-events');
const { eventImageUrl, normalizeEventImagePosition } = require('./event-image');
const {
  publicListingUsesExternalBooking,
  parseExternalPriceLabelToDisplay,
} = require('./connected-booking');

const BROWSE_VIEW = 'browse_events_index';
const MAX_LIMIT = 48;
const DEFAULT_LIMIT = 12;
/** When Dates is unset, keep Soonest / Next browse near-term (far series dates stay findable via the Dates filter). */
const DEFAULT_BROWSE_HORIZON_MONTHS = 12;
/** Map pins — keep payload under serverless limits as the catalogue grows. */
const MAX_PINS = 1200;
/** Max bbox candidates pulled into Node for haversine filter. */
const GEO_MATCH_CAP = 1500;
const IN_CHUNK = 80;
const PIN_SELECT =
  'id, slug, title, city, location_label, format_tab, latitude, longitude, starts_at, outcode, min_ticket_price, image_url, photo_url, image_position, event_type, type_tab, featured, featured_until, average_rating, review_count, organiser_id, series_group_id, recurrence_pattern, recurrence_end_date';

const BROWSE_SLIM_SELECT =
  'id, organiser_id, title, series_group_id, recurrence_pattern, recurrence_end_date, latitude, longitude, outcode, city, location_label, format_tab, type_tab, starts_at, min_ticket_price, average_rating, review_count, featured, featured_until, created_at';

const SLIM_RATING_SELECT = BROWSE_SLIM_SELECT;

/** Sorts / filters that must use organiser profile ratings (not per-event averages). */
function needsOrganiserRatingSort(params) {
  return (
    Boolean(params.fiveStarsOnly) ||
    params.sort === 'best-rated' ||
    params.sort === 'rating-desc'
  );
}

function dedupeEventsById(events) {
  const seen = new Set();
  return (events || []).filter((ev) => {
    const id = String(ev?.id || '').trim();
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function applyUpcomingBrowseFilter(query, nowIso) {
  const now = nowIso || new Date().toISOString();
  return query.gt('starts_at', now);
}

function defaultBrowseDateTo(at) {
  const d = at instanceof Date ? new Date(at.getTime()) : new Date();
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCMonth(d.getUTCMonth() + DEFAULT_BROWSE_HORIZON_MONTHS);
  return d.toISOString();
}

/**
 * Soft ceiling for default Soonest / Next browse.
 * Skipped when the visitor sets Dates (from and/or to) — a lone start date means
 * “from then onwards”, not “that day only” and not the soft horizon.
 */
function withDefaultBrowseHorizon(params, at) {
  const next = params && typeof params === 'object' ? { ...params } : {};
  if (next.dateTo || next.dateFrom) return next;
  const ceiling = defaultBrowseDateTo(at);
  if (ceiling) next.dateTo = ceiling;
  return next;
}

/** Resolved centre/radius echoed to the client (map circle when its own geocode fails). */
function geoSummary(params) {
  if (!hasGeoRadius(params)) return null;
  return {
    lat: params.lat,
    lng: params.lng,
    radiusMi: params.radiusMi,
    location: params.location || '',
  };
}

/** "south,west,north,east" map viewport → validated bounds, or null. */
function parseViewportBbox(raw) {
  if (raw == null || raw === '') return null;
  const parts = String(raw)
    .split(',')
    .map((n) => Number(String(n).trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  let [south, west, north, east] = parts;
  if (south > north) [south, north] = [north, south];
  if (west > east) [west, east] = [east, west];
  south = Math.max(-90, south);
  north = Math.min(90, north);
  west = Math.max(-180, west);
  east = Math.min(180, east);
  if (north - south <= 0 || east - west <= 0) return null;
  return { south, west, north, east };
}

function parseBrowseQuery(query) {
  const q = query || {};
  const limit = Math.min(Math.max(parseInt(String(q.limit || ''), 10) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const page = Math.max(parseInt(String(q.page || ''), 10) || 1, 1);
  const offset =
    q.offset != null
      ? Math.max(parseInt(String(q.offset), 10) || 0, 0)
      : (page - 1) * limit;

  const sortOptions = [
    'recommended',
    'random',
    'date',
    'price-asc',
    'price-desc',
    'best-rated',
    'newest-added',
  ];

  const types = String(q.type || q.types || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s && s !== 'all');

  const { nicheTagById, nicheTagFromRaw, normalizeEventNicheTags } = require('./event-niche-tags');
  const nicheRaw = String(q.niche || q.niches || q.industry || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const niches = normalizeEventNicheTags(
    nicheRaw.map((raw) => {
      const byId = nicheTagById(raw);
      if (byId) return byId.label;
      const byLabel = nicheTagFromRaw(raw);
      return byLabel ? byLabel.label : raw;
    })
  );

  const outcodes = String(q.outcodes || '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

  const sortRaw = String(q.sort || '').trim().toLowerCase();
  const sort = sortOptions.includes(sortRaw)
    ? sortRaw === 'random'
      ? 'recommended'
      : sortRaw
    : 'recommended';

  const timeOfDayAllowed = new Set(['morning', 'lunch', 'evening']);
  const timeOfDay = String(q.timeOfDay || q.tod || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s) => timeOfDayAllowed.has(s));

  const bbox = parseViewportBbox(q.bbox);
  const geoLocation = bbox ? '' : String(q.location || '').trim();

  return {
    bbox,
    limit,
    page,
    offset,
    mode: q.mode === 'pins' ? 'pins' : q.featured === '1' ? 'featured' : 'list',
    includeMeta: q.meta !== '0',
    q: String(q.q || '').trim(),
    types,
    niches,
    inPerson: q.inPerson !== '0' && q.inPerson !== 'false',
    online: q.online !== '0' && q.online !== 'false',
    freeOnly: q.free === '1' || q.freeOnly === '1',
    fiveStarsOnly: q.fiveStars === '1' || q.fiveStarsOnly === '1',
    priceMin:
      q.priceMin != null && String(q.priceMin).trim() !== ''
        ? Number(q.priceMin)
        : null,
    priceMax:
      q.priceMax != null && String(q.priceMax).trim() !== ''
        ? Number(q.priceMax)
        : null,
    dateFrom: q.dateFrom || null,
    dateTo: q.dateTo || null,
    timeOfDay,
    // A map viewport (bbox) replaces the typed location / radius entirely.
    location: geoLocation,
    outcodes: bbox ? [] : outcodes,
    lat: !bbox && q.lat != null && String(q.lat).trim() !== '' ? Number(q.lat) : null,
    lng: !bbox && q.lng != null && String(q.lng).trim() !== '' ? Number(q.lng) : null,
    radiusMi: bbox
      ? null
      : q.radius != null && String(q.radius).trim() !== ''
        ? Number(q.radius)
        : q.radiusMi != null
          ? Number(q.radiusMi)
          : null,
    sort,
    sortSeed: String(q.sortSeed || q.randomSeed || '').trim().slice(0, 64),
  };
}

/** Local UK hour (0–23) from starts_at for morning / lunch / evening buckets. */
function londonHourFromStartsAt(startsAt) {
  if (!startsAt) return null;
  const d = new Date(startsAt);
  if (Number.isNaN(d.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      hour: 'numeric',
      hourCycle: 'h23',
    }).formatToParts(d);
    const hourPart = parts.find((p) => p.type === 'hour');
    if (!hourPart) return null;
    const hour = Number(hourPart.value);
    if (!Number.isFinite(hour)) return null;
    return hour === 24 ? 0 : hour;
  } catch (e) {
    return null;
  }
}

function hourInTimeOfDayBucket(hour, bucket) {
  if (!Number.isFinite(hour)) return false;
  if (bucket === 'morning') return hour >= 5 && hour < 12;
  if (bucket === 'lunch') return hour >= 12 && hour < 15;
  if (bucket === 'evening') return hour >= 17 && hour <= 23;
  return false;
}

function rowPassesTimeOfDay(row, buckets) {
  if (!buckets || !buckets.length) return true;
  const hour = londonHourFromStartsAt(row && row.starts_at);
  if (hour == null) return false;
  return buckets.some((bucket) => hourInTimeOfDayBucket(hour, bucket));
}

function filterRowsByTimeOfDay(rows, buckets) {
  if (!buckets || !buckets.length) return rows || [];
  return (rows || []).filter((row) => rowPassesTimeOfDay(row, buckets));
}

function hasGeoRadius(params) {
  return (
    Number.isFinite(params.lat) &&
    Number.isFinite(params.lng) &&
    Number.isFinite(params.radiusMi) &&
    params.radiusMi > 0
  );
}

/**
 * Smaller known cities / counties / typed outcodes — match sectors, not a mile circle.
 * Unknown towns must use geo radius even if the client sent a fuzzy outcode allowlist
 * (e.g. Bridlington → YO15 only would hide Scarborough ~16 mi away).
 */
function prefersOutcodeLocation(params) {
  const raw = String(params.location || '').trim();
  if (!raw) return false;
  if (parseFullUkPostcode(raw)) return false;
  const region = cityRegionFromInput(raw);
  if (region && isMetroRadiusRegion(region)) return false;
  if (region) return true;
  const parsed = parseOutcode(raw);
  if (parsed && !region) return true;
  return false;
}

/**
 * Named metro cities (e.g. Glasgow) still use a mile radius for neighbouring towns,
 * but also keep every event in that city's postcode sectors — including listings
 * outside the default radius or missing lat/lng.
 */
function metroCityRegion(params) {
  const raw = String(params.location || '').trim();
  if (!raw || parseFullUkPostcode(raw)) return null;
  const region = cityRegionFromInput(raw);
  if (!region || !isMetroRadiusRegion(region)) return null;
  return region;
}

function rowMatchesMetroSectors(row, params) {
  const region = metroCityRegion(params);
  if (!region) return false;

  const outcodes = outcodeListForLocation(params.location, params.outcodes);
  const oc = String(row.outcode || '')
    .trim()
    .toUpperCase();
  if (oc && outcodes && outcodes.length && outcodes.includes(oc)) return true;

  const textFilters = regionLocationTextFilters(region);
  const names = [];
  if (textFilters && textFilters.cityName) names.push(textFilters.cityName);
  if (textFilters && Array.isArray(textFilters.placeNames)) {
    textFilters.placeNames.forEach((n) => names.push(n));
  }
  const hay = [row.city, row.location_label].filter(Boolean).join(' ');
  for (let i = 0; i < names.length; i++) {
    const needle = String(names[i] || '')
      .trim()
      .toLowerCase();
    if (needle.length >= 3 && textHasPlaceName(hay, needle)) return true;
  }
  return false;
}

/** When radius is set without lat/lng, geocode location (full postcode, outcode, or city). */
async function enrichGeoParams(params) {
  if (hasGeoRadius(params)) return params;
  if (prefersOutcodeLocation(params)) return params;
  const radiusMi =
    Number.isFinite(params.radiusMi) && params.radiusMi > 0 ? params.radiusMi : null;
  if (!radiusMi || !params.location) return params;

  const geo = await geocodeUkLocation(params.location);
  if (!geo || !Number.isFinite(geo.latitude) || !Number.isFinite(geo.longitude)) {
    return params;
  }
  return {
    ...params,
    lat: geo.latitude,
    lng: geo.longitude,
    radiusMi,
  };
}

function applyFormatFilter(query, params) {
  const wantInPerson = params.inPerson;
  const wantOnline = params.online;
  if (wantInPerson && wantOnline) return query;
  if (!wantInPerson && !wantOnline) {
    return query.eq('id', '00000000-0000-0000-0000-000000000000');
  }
  if (wantInPerson && !wantOnline) {
    return query.eq('format_tab', 'in-person');
  }
  if (!wantInPerson && wantOnline) {
    return query.eq('format_tab', 'online');
  }
  return query;
}

function applySearchFilter(query, params) {
  const terms = tokenizeSearchQuery(params.q);
  if (!terms.length) return query;

  // Keep the PostgREST OR list small. Leading-wildcard ILIKE cannot use btree
  // indexes, so scanning `description` (and meeting/format tabs) on every typo
  // variant was making browse search take several seconds per keystroke.
  // organiser_name is included so group names match without needing the title.
  const exactFields = [
    'title',
    'city',
    'venue',
    'location_label',
    'postcode',
    'organiser_name',
    'event_type',
  ];
  const fuzzyFields = ['title', 'city', 'organiser_name'];
  const { nicheTagMatchingSearchTerm } = require('./event-niche-tags');

  let next = query;
  terms.forEach((term) => {
    const orParts = [];
    searchTermIlikePatterns(term, { fuzzy: false }).forEach((pattern) => {
      exactFields.forEach((field) => {
        const part = formatIlikeFilter(field, pattern);
        if (part) orParts.push(part);
      });
    });
    searchTermIlikePatterns(term, { exact: false, substitutions: false }).forEach((pattern) => {
      fuzzyFields.forEach((field) => {
        const part = formatIlikeFilter(field, pattern);
        if (part) orParts.push(part);
      });
    });
    searchTermIlikePatterns(term, { exact: false }).forEach((pattern) => {
      if (pattern.indexOf('_') === -1) return;
      const part = formatIlikeFilter('title', pattern);
      if (part) orParts.push(part);
    });
    const nicheHit = nicheTagMatchingSearchTerm(term);
    if (nicheHit) {
      // PostgREST cs (contains) on text[] — quote the array literal.
      orParts.push(`industries.cs.{"${nicheHit.label.replace(/"/g, '\\"')}"}`);
    }
    if (orParts.length) next = next.or(orParts.join(','));
  });
  return next;
}

function outcodeInOrParts(outcodes) {
  const list = Array.isArray(outcodes) ? outcodes.filter(Boolean) : [];
  if (!list.length) return [];
  const parts = [];
  for (let i = 0; i < list.length; i += IN_CHUNK) {
    parts.push(`outcode.in.(${list.slice(i, i + IN_CHUNK).join(',')})`);
  }
  return parts;
}

/**
 * Whole-place match — avoid `%chester%` matching Colchester / Dorchester /
 * Chester Moor, or `%york%` matching Yorkshire. Outcodes cover the wider area.
 */
function textHasPlaceName(haystack, needle) {
  const term = String(needle || '')
    .trim()
    .toLowerCase();
  if (!term || term.length < 3) return false;
  const hay = String(haystack || '')
    .toLowerCase()
    .trim();
  if (!hay) return false;
  // Exact comma-separated segment only ("York" or "York, North Yorkshire").
  return hay
    .split(',')
    .map((s) => s.trim())
    .some((seg) => seg === term);
}

function placeNameIlikeOrParts(field, term) {
  const cityTerm = sanitizeSearchTerm(String(term || '').toLowerCase());
  if (cityTerm.length < 3) return [];
  // Quote via formatIlikeFilter — commas/spaces break PostgREST .or() parsing.
  return [
    formatIlikeFilter(field, cityTerm),
    formatIlikeFilter(field, cityTerm + ',%'),
  ].filter(Boolean);
}

function regionTextOrParts(region) {
  const textFilters = regionLocationTextFilters(region);
  if (!textFilters) return [];
  const parts = [];
  const names = [];
  if (textFilters.cityName) names.push(textFilters.cityName);
  if (Array.isArray(textFilters.placeNames)) {
    textFilters.placeNames.forEach((n) => names.push(n));
  }
  const seen = new Set();
  names.forEach((name) => {
    const cityTerm = sanitizeSearchTerm(String(name || '').toLowerCase());
    if (cityTerm.length < 3 || seen.has(cityTerm)) return;
    seen.add(cityTerm);
    placeNameIlikeOrParts('city', cityTerm).forEach((part) => parts.push(part));
    placeNameIlikeOrParts('location_label', cityTerm).forEach((part) => parts.push(part));
  });
  return parts;
}

function applyOutcodeFilter(query, params) {
  if (hasGeoRadius(params) && !prefersOutcodeLocation(params)) return query;
  const outcodes = outcodeListForLocation(params.location, params.outcodes);
  if (outcodes && outcodes.length) {
    const region = cityRegionFromInput(params.location);
    const orParts = outcodeInOrParts(outcodes).concat(regionTextOrParts(region));
    if (!orParts.length) return query;
    return query.or(orParts.join(','));
  }

  const raw = params.location;
  if (!raw) return query;
  const region = cityRegionFromInput(raw);
  if (region) return query;

  // Unknown town (e.g. Carlisle) before geo resolves: match city / location_label
  // as a whole place only. Never search venue — "Carlisle House" in Goole was
  // matching a Carlisle town filter via loose %carlisle%.
  const placeTerm = sanitizeSearchTerm(
    String(raw)
      .split(',')[0]
      .trim()
      .toLowerCase()
  );
  if (placeTerm.length < 3) return query;
  const orParts = placeNameIlikeOrParts('city', placeTerm).concat(
    placeNameIlikeOrParts('location_label', placeTerm)
  );
  if (!orParts.length) return query;
  return query.or(orParts.join(','));
}

/**
 * Town-name searches (Bridlington, Hull …): also keep listings whose city /
 * location label names that town, even when lat/lng were never filled in.
 */
function placeNameTerm(params) {
  if (!hasGeoRadius(params) || prefersOutcodeLocation(params)) return '';
  const first = String(params.location || '').split(',')[0].trim();
  if (!first || parseFullUkPostcode(first) || /\d/.test(first)) return '';
  if (metroCityRegion(params)) return '';
  const term = sanitizeSearchTerm(first.toLowerCase());
  return term.length >= 3 ? term : '';
}

function rowMatchesPlaceName(row, params) {
  const term = placeNameTerm(params);
  if (!term) return false;
  const hay = [row.city, row.location_label].filter(Boolean).join(' ');
  return textHasPlaceName(hay, term);
}

/** Nationwide webinars should not flood “events near Bridlington”. */
function includeOnlineInLocationFilter(params) {
  if (!params) return true;
  const hasPlace =
    prefersOutcodeLocation(params) ||
    hasGeoRadius(params) ||
    !!(params.bbox && (params.bbox.south != null || params.bbox.north != null));
  if (!hasPlace) return true;
  // Location set + in-person on → local in-person only. Online-only when in-person is off.
  return params.inPerson === false && params.online !== false;
}

function applyViewportBboxFilter(query, params) {
  const box = params.bbox;
  if (!box) return query;
  return query
    .gte('latitude', box.south.toFixed(6))
    .lte('latitude', box.north.toFixed(6))
    .gte('longitude', box.west.toFixed(6))
    .lte('longitude', box.east.toFixed(6));
}

function applyGeoBboxFilter(query, params) {
  if (!hasGeoRadius(params) || prefersOutcodeLocation(params)) return query;
  const box = bboxForRadiusMiles(params.lat, params.lng, params.radiusMi);
  const minLat = box.minLat.toFixed(6);
  const maxLat = box.maxLat.toFixed(6);
  const minLng = box.minLng.toFixed(6);
  const maxLng = box.maxLng.toFixed(6);
  const orParts = [
    `and(latitude.gte.${minLat},latitude.lte.${maxLat},longitude.gte.${minLng},longitude.lte.${maxLng})`,
  ];
  if (includeOnlineInLocationFilter(params)) {
    orParts.unshift('format_tab.eq.online');
  }

  // Metro city pages: also include the city's own postcode sectors / city name.
  const region = metroCityRegion(params);
  if (region) {
    const outcodes = outcodeListForLocation(params.location, params.outcodes);
    outcodeInOrParts(outcodes).forEach((part) => orParts.push(part));
    regionTextOrParts(region).forEach((part) => orParts.push(part));
  }

  const placeTerm = placeNameTerm(params);
  if (placeTerm) {
    placeNameIlikeOrParts('city', placeTerm).forEach((part) => orParts.push(part));
    placeNameIlikeOrParts('location_label', placeTerm).forEach((part) => orParts.push(part));
  }

  return query.or(orParts.join(','));
}

function applyBrowseFilters(query, params) {
  let next = applyUpcomingBrowseFilter(query);

  if (params.types.length) {
    next = next.in('type_tab', params.types);
  }

  next = applyFormatFilter(next, params);
  next = applySearchFilter(next, params);
  next = applyOutcodeFilter(next, params);
  next = applyGeoBboxFilter(next, params);
  next = applyViewportBboxFilter(next, params);

  if (Array.isArray(params.niches) && params.niches.length) {
    // Overlap: event has any of the selected niche labels.
    next = next.overlaps('industries', params.niches);
  }

  if (params.freeOnly) {
    next = next.eq('min_ticket_price', 0);
  } else {
    if (Number.isFinite(params.priceMin) && params.priceMin >= 0) {
      next = next.gte('min_ticket_price', params.priceMin);
    }
    if (Number.isFinite(params.priceMax) && params.priceMax >= 0) {
      next = next.lte('min_ticket_price', params.priceMax);
    }
  }

  if (params.dateFrom) {
    next = next.gte('starts_at', params.dateFrom);
  }
  if (params.dateTo) {
    next = next.lte('starts_at', params.dateTo);
  }

  // fiveStarsOnly uses organiser ratings — applied in Node after attachOrganiserRatings.

  return next;
}

function rowReviewCount(row) {
  const orgReviews = Number(row.organiser_review_count);
  if (Number.isFinite(orgReviews) && orgReviews > 0) return orgReviews;
  return Number(row.review_count) || 0;
}

function rowRatingSortKey(row) {
  const orgReviews = Number(row.organiser_review_count) || 0;
  const orgRating =
    row.organiser_average_rating != null && row.organiser_average_rating !== ''
      ? Number(row.organiser_average_rating)
      : NaN;
  if (orgReviews > 0 && Number.isFinite(orgRating) && orgRating > 0) return orgRating;

  const eventReviews = Number(row.review_count) || 0;
  const eventRating =
    row.average_rating != null && row.average_rating !== '' ? Number(row.average_rating) : NaN;
  if (eventReviews > 0 && Number.isFinite(eventRating) && eventRating > 0) return eventRating;
  return null;
}

function rowPassesFiveStars(row) {
  const rating = rowRatingSortKey(row);
  return rating != null && rating >= 4.5;
}

async function attachOrganiserRatings(sb, rows) {
  const list = rows || [];
  if (!list.length) return list;
  const orgIds = [...new Set(list.map((row) => row.organiser_id).filter(Boolean))];
  if (!orgIds.length) return list;

  const byId = new Map();
  for (let i = 0; i < orgIds.length; i += IN_CHUNK) {
    const chunk = orgIds.slice(i, i + IN_CHUNK);
    const { data, error } = await sb
      .from('organisers')
      .select('id, average_rating, review_count')
      .in('id', chunk);
    if (error) throw new Error(error.message);
    (data || []).forEach((org) => {
      byId.set(org.id, org);
    });
  }

  return list.map((row) => {
    const org = row.organiser_id ? byId.get(row.organiser_id) : null;
    if (!org) return row;
    return {
      ...row,
      organiser_average_rating: org.average_rating,
      organiser_review_count: org.review_count,
    };
  });
}

async function fetchSlimRange(sb, params, select, from, to) {
  let query = sb
    .from(BROWSE_VIEW)
    .select(select)
    .order('starts_at', { ascending: true })
    .range(from, to);
  query = applyBrowseFilters(query, params);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data || [];
}

function markBrowseCap(rows, capped) {
  if (capped) rows.capped = true;
  return rows;
}

async function fetchAllMatchingSlim(sb, params, select) {
  const pageSize = 1000;
  const cap = hasGeoRadius(params) ? GEO_MATCH_CAP : 5000;
  const first = await fetchSlimRange(sb, params, select, 0, Math.min(pageSize, cap) - 1);
  if (first.length < pageSize || pageSize >= cap) {
    return markBrowseCap(first, first.length >= cap);
  }

  // PostgREST caps a response at 1000 rows. The live catalogue fills that cap
  // (5 pages). Fetch the rest together — sequential pages were blowing the
  // 15s events function limit on /events/.
  const ranges = [];
  for (let from = pageSize; from < cap; from += pageSize) {
    ranges.push([from, Math.min(from + pageSize, cap) - 1]);
  }
  const rest = await Promise.all(
    ranges.map(([from, to]) => fetchSlimRange(sb, params, select, from, to))
  );
  const rows = first.slice();
  let filledCap = true;
  for (const batch of rest) {
    rows.push(...batch);
    if (batch.length < pageSize) {
      filledCap = false;
      break;
    }
  }
  return markBrowseCap(rows, filledCap && rows.length >= cap);
}

const BROWSE_TYPE_TABS = [
  'meeting',
  'conference',
  'events',
  'exhibition',
  'awards',
  'webinar',
  'workshop',
  'seminar',
  'masterclass',
];

/** One card per series, then count chips. Rows should already be filtered. */
function tallyTypeCounts(rows) {
  const deduped = dedupeBrowseRowsBySeries(rows || []);
  const counts = { all: deduped.length };
  BROWSE_TYPE_TABS.forEach((type) => {
    counts[type] = 0;
  });
  deduped.forEach((row) => {
    const type = String(row.type_tab || 'meeting').toLowerCase();
    if (counts[type] != null) counts[type] += 1;
  });
  return counts;
}

function filterRowsByTypes(rows, types) {
  if (!types || !types.length) return rows || [];
  const wanted = new Set(types.map((type) => String(type).toLowerCase()));
  return (rows || []).filter((row) => wanted.has(String(row.type_tab || 'meeting').toLowerCase()));
}

/**
 * Page 1 of /events/ used to scan the whole upcoming catalogue twice (grid +
 * type chips). That exceeded api/events maxDuration and the browser showed
 * HTTP 504. Share one scan, and remember it briefly so paging/sorting does
 * not scan again.
 */
const CATALOGUE_TTL_MS = 90000;
const catalogueCache = new Map();

function browseCatalogueKey(params) {
  return JSON.stringify({
    q: params.q || '',
    niches: params.niches || [],
    inPerson: params.inPerson !== false,
    online: params.online !== false,
    freeOnly: !!params.freeOnly,
    priceMin: Number.isFinite(params.priceMin) ? params.priceMin : null,
    priceMax: Number.isFinite(params.priceMax) ? params.priceMax : null,
    dateFrom: params.dateFrom || null,
    dateTo: params.dateTo || null,
    location: params.location || '',
    outcodes: params.outcodes || [],
    lat: Number.isFinite(params.lat) ? params.lat : null,
    lng: Number.isFinite(params.lng) ? params.lng : null,
    radiusMi: Number.isFinite(params.radiusMi) ? params.radiusMi : null,
  });
}

function clearBrowseCatalogueCache() {
  catalogueCache.clear();
}

async function fetchBrowseCatalogue(sb, params) {
  const scanParams = { ...params, types: [] };
  let rows = await fetchAllMatchingSlim(sb, scanParams, BROWSE_SLIM_SELECT);
  const capped = !!rows.capped;
  if (hasGeoRadius(scanParams) || prefersOutcodeLocation(scanParams)) {
    rows = rows.filter((row) => rowPassesGeo(row, scanParams));
  }
  return markBrowseCap(rows, capped);
}

async function loadBrowseCatalogue(sb, params) {
  const key = browseCatalogueKey(params);
  const hit = catalogueCache.get(key);
  if (hit && hit.rows && hit.expires > Date.now()) return hit.rows;
  if (hit && hit.inflight) return hit.inflight;

  const inflight = fetchBrowseCatalogue(sb, params)
    .then((rows) => {
      catalogueCache.set(key, { expires: Date.now() + CATALOGUE_TTL_MS, rows, inflight: null });
      return rows;
    })
    .catch((err) => {
      const current = catalogueCache.get(key);
      if (current && current.inflight) catalogueCache.delete(key);
      throw err;
    });
  catalogueCache.set(key, { expires: 0, rows: null, inflight });
  return inflight;
}

function rowAddedSortKey(row) {
  if (!row.created_at) return null;
  const ts = new Date(row.created_at).getTime();
  return Number.isNaN(ts) ? null : ts;
}

function compareRatingDesc(a, b) {
  const rb = rowRatingSortKey(b);
  const ra = rowRatingSortKey(a);
  if (ra == null && rb == null) return 0;
  if (ra == null) return 1;
  if (rb == null) return -1;
  if (rb !== ra) return rb - ra;
  return rowReviewCount(b) - rowReviewCount(a);
}

/** Prefer listings whose city/label matches the search place (e.g. Edinburgh over Fife). */
function locationNameRelevance(row, location) {
  const loc = String(location || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!loc || loc.length < 3) return 0;
  const city = String(row?.city || '')
    .trim()
    .toLowerCase();
  const label = String(row?.location_label || '')
    .trim()
    .toLowerCase();
  if (city === loc || city.startsWith(loc + ' ') || city.startsWith(loc + ',')) return 2;
  if (label === loc || label.startsWith(loc + ',') || label.includes(', ' + loc)) return 1;
  if (label.startsWith(loc + ' ')) return 1;
  return 0;
}

function browseSortSeedHash(seed, id) {
  const raw = String(seed || 'hub') + ':' + String(id || '');
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function sortRows(rows, sort, params) {
  const list = rows.slice();
  const location = params && params.location;
  // Default "Randomised" — seeded so pagination stays stable within a visit.
  if (sort === 'recommended' || sort === 'random') {
    const seed = String((params && params.sortSeed) || 'hub');
    list.sort((a, b) => {
      const ha = browseSortSeedHash(seed, a && a.id);
      const hb = browseSortSeedHash(seed, b && b.id);
      if (ha !== hb) return ha - hb;
      return String((a && a.id) || '').localeCompare(String((b && b.id) || ''));
    });
    return list;
  }
  list.sort((a, b) => {
    if (sort === 'best-rated' || sort === 'rating-desc') {
      const byRating = compareRatingDesc(a, b);
      if (byRating !== 0) return byRating;
      return new Date(a.starts_at || 0) - new Date(b.starts_at || 0);
    }
    if (sort === 'newest-added') {
      const cb = rowAddedSortKey(b);
      const ca = rowAddedSortKey(a);
      if (ca == null && cb == null) return 0;
      if (ca == null) return 1;
      if (cb == null) return -1;
      return cb - ca;
    }
    if (sort === 'price-asc' || sort === 'price-desc') {
      const priceRank = (row) => {
        if (row.min_ticket_price == null || row.min_ticket_price === '') return null;
        const n = Number(row.min_ticket_price);
        return Number.isFinite(n) ? n : null;
      };
      const pa = priceRank(a);
      const pb = priceRank(b);
      if (pa == null && pb == null) return 0;
      if (pa == null) return 1;
      if (pb == null) return -1;
      return sort === 'price-asc' ? pa - pb : pb - pa;
    }
    if (sort === 'date') {
      const byLoc = locationNameRelevance(b, location) - locationNameRelevance(a, location);
      if (byLoc !== 0) return byLoc;
      return new Date(a.starts_at || 0) - new Date(b.starts_at || 0);
    }
    const af = isEventCurrentlyFeatured(a) ? 1 : 0;
    const bf = isEventCurrentlyFeatured(b) ? 1 : 0;
    if (bf !== af) return bf - af;
    const byLoc = locationNameRelevance(b, location) - locationNameRelevance(a, location);
    if (byLoc !== 0) return byLoc;
    const byRating = compareRatingDesc(a, b);
    if (byRating !== 0) return byRating;
    return new Date(a.starts_at || 0) - new Date(b.starts_at || 0);
  });
  return list;
}

function applySqlSort(query, sort) {
  if (sort === 'date') {
    return query.order('starts_at', { ascending: true, nullsFirst: false });
  }
  if (sort === 'price-asc') {
    return query
      .order('min_ticket_price', { ascending: true, nullsFirst: false })
      .order('starts_at', { ascending: true });
  }
  if (sort === 'price-desc') {
    return query
      .order('min_ticket_price', { ascending: false, nullsFirst: false })
      .order('starts_at', { ascending: true });
  }
  if (sort === 'best-rated' || sort === 'rating-desc') {
    return query
      .order('average_rating', { ascending: false, nullsFirst: false })
      .order('starts_at', { ascending: true });
  }
  if (sort === 'newest-added') {
    return query
      .order('created_at', { ascending: false, nullsFirst: false })
      .order('starts_at', { ascending: true });
  }
  return query
    .order('featured', { ascending: false })
    .order('average_rating', { ascending: false, nullsFirst: true })
    .order('starts_at', { ascending: true, nullsFirst: false });
}

/**
 * County / smaller-city pages: keep sector matches; only use place-name text when
 * outcode is missing (and then only as an exact place segment).
 */
function rowPassesOutcodeLocation(row, params) {
  if (!prefersOutcodeLocation(params)) return true;
  if (row.format_tab === 'online') return includeOnlineInLocationFilter(params);

  const outcodes = outcodeListForLocation(params.location, params.outcodes) || [];
  const oc = String(row.outcode || '')
    .trim()
    .toUpperCase();
  if (oc) {
    return outcodes.includes(oc);
  }

  const region = cityRegionFromInput(params.location);
  if (region) {
    const textFilters = regionLocationTextFilters(region);
    const names = [];
    if (textFilters && textFilters.cityName) names.push(textFilters.cityName);
    if (textFilters && Array.isArray(textFilters.placeNames)) {
      textFilters.placeNames.forEach((n) => names.push(n));
    }
    const hay = [row.city, row.location_label].filter(Boolean).join(' ');
    return names.some((name) => textHasPlaceName(hay, name));
  }

  const raw = String(params.location || '').trim();
  if (raw.length >= 3) {
    const hay = [row.city, row.location_label].filter(Boolean).join(' ');
    return textHasPlaceName(hay, raw);
  }
  return false;
}

function rowPassesGeo(row, params) {
  if (prefersOutcodeLocation(params)) return rowPassesOutcodeLocation(row, params);
  if (!hasGeoRadius(params)) return true;
  if (row.format_tab === 'online') return includeOnlineInLocationFilter(params);
  if (rowMatchesMetroSectors(row, params)) return true;
  if (rowMatchesPlaceName(row, params)) return true;
  const lat = row.latitude != null ? Number(row.latitude) : null;
  const lng = row.longitude != null ? Number(row.longitude) : null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return haversineMiles(params.lat, params.lng, lat, lng) <= params.radiusMi;
}

function ticketPublishesPublicPrice(row) {
  const type = String(row?.ticket_type || '').trim();
  if (type === 'Alumni') return false;
  const visibility = String(row?.visibility || 'public').trim().toLowerCase();
  return visibility !== 'members_only';
}

/**
 * Connected booking fields may be missing from older browse_events_index
 * definitions — hydrate from events so external prices are not treated as unknown.
 */
async function attachExternalBookingFields(sb, rows) {
  const list = rows || [];
  if (!list.length) return list;
  if (
    Object.prototype.hasOwnProperty.call(list[0], 'checkout_mode') &&
    Object.prototype.hasOwnProperty.call(list[0], 'external_price_label') &&
    Object.prototype.hasOwnProperty.call(list[0], 'external_booking_url')
  ) {
    return list;
  }

  const ids = list.map((row) => row.id).filter(Boolean);
  const byId = new Map();
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK);
    const { data, error } = await sb
      .from('events')
      .select('id, checkout_mode, external_booking_url, external_price_label')
      .in('id', chunk);
    if (error) throw new Error(error.message);
    (data || []).forEach((row) => {
      byId.set(row.id, row);
    });
  }
  return list.map((row) => {
    const extra = byId.get(row.id) || {};
    return {
      ...row,
      checkout_mode: Object.prototype.hasOwnProperty.call(row, 'checkout_mode')
        ? row.checkout_mode
        : extra.checkout_mode || 'hub',
      external_booking_url: Object.prototype.hasOwnProperty.call(row, 'external_booking_url')
        ? row.external_booking_url
        : extra.external_booking_url || '',
      external_price_label: Object.prototype.hasOwnProperty.call(row, 'external_price_label')
        ? row.external_price_label
        : extra.external_price_label || '',
    };
  });
}

/** Map pins don't load ticket rows. Mark listings that have no public price. */
async function attachHasPublicTickets(sb, rows) {
  const list = rows || [];
  if (!list.length) return list;
  const ids = [...new Set(list.map((row) => row.id).filter(Boolean))];
  const withPrice = new Set();
  const chunkSize = 40;
  for (let i = 0; i < ids.length; i += chunkSize) {
    const chunk = ids.slice(i, i + chunkSize);
    const { data, error } = await sb
      .from('tickets')
      .select('event_id, visibility, ticket_type')
      .in('event_id', chunk);
    if (error) throw new Error(error.message);
    (data || []).forEach((ticket) => {
      if (ticketPublishesPublicPrice(ticket)) withPrice.add(ticket.event_id);
    });
  }
  return list.map((row) => ({
    ...row,
    has_public_tickets: withPrice.has(row.id) || publicListingUsesExternalBooking(row),
  }));
}

function usableBrowseCoords(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  // 0,0 is “Null Island” — almost always a missing geocode, not a real venue.
  if (Math.abs(lat) < 0.05 && Math.abs(lng) < 0.05) return false;
  return true;
}

function rowToBrowsePin(row) {
  let lat = row.latitude != null ? Number(row.latitude) : null;
  let lng = row.longitude != null ? Number(row.longitude) : null;
  if (!usableBrowseCoords(lat, lng)) {
    lat = null;
    lng = null;
  }
  const membersOnlyEvent = Boolean(row.members_only_event);
  const externalListing = publicListingUsesExternalBooking(row);
  const externalPrice = externalListing
    ? parseExternalPriceLabelToDisplay(row.external_price_label)
    : null;
  const rawPrice = row.min_ticket_price;
  const priceUnknown =
    !membersOnlyEvent &&
    !externalListing &&
    (row.has_public_tickets === false || rawPrice == null || rawPrice === '');
  const priceNum = priceUnknown
    ? 0
    : externalPrice && Number.isFinite(Number(externalPrice.priceNum))
      ? Number(externalPrice.priceNum) || 0
      : Number(rawPrice) || 0;
  const startsAt = row.starts_at ? new Date(row.starts_at) : null;
  const dateLine =
    startsAt && !Number.isNaN(startsAt.getTime())
      ? startsAt.toLocaleDateString('en-GB', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        })
      : 'Date TBC';
  let priceLabel = 'Free';
  let priceKey = 'free';
  if (membersOnlyEvent) {
    priceLabel = 'Members only';
    priceKey = 'members_only';
  } else if (priceUnknown) {
    priceLabel = 'Enquire for price';
    priceKey = 'enquire';
  } else if (externalPrice && externalPrice.display) {
    priceLabel = externalPrice.display;
    priceKey = externalPrice.priceKey || (priceNum > 0 ? 'paid' : 'free');
  } else if (priceNum > 0) {
    priceLabel = '£' + priceNum.toFixed(2);
    priceKey = 'paid';
  }
  const typeRaw = String(row.event_type || row.type_tab || '').trim();
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    city: row.city,
    format: row.format_tab,
    formatSlug: row.format_tab,
    lat,
    lng,
    mapLat: lat,
    mapLng: lng,
    starts_at: row.starts_at,
    dateRaw: row.starts_at,
    nextDate: row.starts_at,
    date: dateLine,
    dateLine: dateLine,
    priceNum,
    priceKey,
    price: priceLabel,
    isMembersOnlyEvent: membersOnlyEvent,
    hasMembersOnlyTiers: membersOnlyEvent,
    attendanceMode: String(row.attendance_mode || '').trim() || 'tickets',
    checkoutMode: String(row.checkout_mode || 'hub').trim() || 'hub',
    externalBookingUrl: String(row.external_booking_url || '').trim(),
    externalPriceLabel: String(row.external_price_label || '').trim(),
    outcode: row.outcode,
    featured: isEventCurrentlyFeatured(row),
    eventType: typeRaw,
    typeRaw,
    photo: eventImageUrl(row),
    photoPosition: normalizeEventImagePosition(row.image_position),
  };
}

async function fetchMatchingRows(sb, params, select, options) {
  const opts = options || {};
  let query = sb.from(BROWSE_VIEW).select(select);
  query = applyBrowseFilters(query, params);
  if (opts.sort) query = applySqlSort(query, opts.sort);
  else if (hasGeoRadius(params) && !opts.limit) {
    // Prefer sooner events when we must cap geo candidates.
    query = query.order('starts_at', { ascending: true });
  }
  const geoCap = hasGeoRadius(params) ? GEO_MATCH_CAP : null;
  const limit = opts.limit != null ? opts.limit : geoCap;
  if (limit) query = query.limit(limit);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data || [];
}

async function fetchBrowseTypeCounts(sb, params) {
  // Same rows as the grid (type chip is applied later). A second catalogue
  // scan here is what pushed /api/hub-listings past the function timeout.
  let rows = await loadBrowseCatalogue(sb, params);
  rows = filterRowsByTimeOfDay(rows, params.timeOfDay);
  return tallyTypeCounts(rows);
}

/**
 * browse_events_index may lag behind new event columns (e.g. image_position).
 * When the view omits the column, pull it from events so cover crops match detail.
 */
async function attachImagePositions(sb, rows) {
  const list = rows || [];
  if (!list.length) return list;
  if (Object.prototype.hasOwnProperty.call(list[0], 'image_position')) return list;

  const ids = list.map((row) => row.id).filter(Boolean);
  const positions = new Map();
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK);
    const { data, error } = await sb.from('events').select('id, image_position').in('id', chunk);
    if (error) throw new Error(error.message);
    (data || []).forEach((row) => {
      positions.set(row.id, row.image_position ?? null);
    });
  }
  return list.map((row) => ({
    ...row,
    image_position: positions.has(row.id) ? positions.get(row.id) : null,
  }));
}

/**
 * Category Exclusivity / guest programme need attendance_mode on browse cards.
 * Older browse_events_index definitions omit the column; hydrate from events.
 */
async function attachAttendanceModes(sb, rows) {
  const list = rows || [];
  if (!list.length) return list;
  if (Object.prototype.hasOwnProperty.call(list[0], 'attendance_mode')) return list;

  const ids = list.map((row) => row.id).filter(Boolean);
  const modes = new Map();
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK);
    const { data, error } = await sb.from('events').select('id, attendance_mode').in('id', chunk);
    if (error) throw new Error(error.message);
    (data || []).forEach((row) => {
      modes.set(row.id, row.attendance_mode || 'tickets');
    });
  }
  return list.map((row) => ({
    ...row,
    attendance_mode: modes.has(row.id) ? modes.get(row.id) : row.attendance_mode || 'tickets',
  }));
}

async function hydrateBrowseEvents(sb, rows) {
  const withPositions = await attachImagePositions(sb, rows);
  const withModes = await attachAttendanceModes(sb, withPositions);
  const withExternal = await attachExternalBookingFields(sb, withModes);
  const published = withExternal.map((row) => ({ ...row, next_date: row.starts_at }));
  const mapped = await eventsFromPublishedRows(sb, published, null, { browseList: true });
  return mapped.filter((ev) => isApprovedPublicEventPayload(ev) && isUpcomingBrowseEvent(ev));
}

async function fetchBrowsePageIds(sb, params) {
  const catalogue = await loadBrowseCatalogue(sb, params);
  const datesCapped = !!catalogue.capped;
  let filtered = filterRowsByTypes(catalogue, params.types);
  filtered = filterRowsByTimeOfDay(filtered, params.timeOfDay);
  if (needsOrganiserRatingSort(params)) {
    filtered = await attachOrganiserRatings(sb, filtered);
    if (params.fiveStarsOnly) {
      filtered = filtered.filter(rowPassesFiveStars);
    }
  }

  const sorted = sortRows(filtered, params.sort, params);
  // Same-slot clones (accidental republishes) must not inflate "N dates".
  const occurrenceRows = collapseBrowseSameSlotDuplicates(sorted);
  const seriesCounts = countBrowseSeriesOccurrences(occurrenceRows);
  const deduped = dedupeBrowseRowsBySeries(occurrenceRows);
  const listingTotal = deduped.length;
  // A full 5,000-row scan is a ceiling, not the catalogue size. Don't publish
  // that ceiling as "N dates".
  const dateTotal = datesCapped ? listingTotal : occurrenceRows.length;
  const slice = deduped.slice(params.offset, params.offset + params.limit);

  return {
    ids: slice.map((r) => r.id),
    total: dateTotal,
    listingTotal,
    rows: slice,
    idToSeriesCount: idToSeriesCountMap(slice, seriesCounts),
  };
}

async function fetchRowsByIds(sb, ids) {
  const unique = [...new Set((ids || []).filter(Boolean))];
  if (!unique.length) return [];
  const rows = [];
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    const chunk = unique.slice(i, i + IN_CHUNK);
    const { data, error } = await sb.from(BROWSE_VIEW).select('*').in('id', chunk);
    if (error) throw new Error(error.message);
    rows.push(...(data || []));
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  return unique.map((id) => byId.get(id)).filter(Boolean);
}

async function fetchBrowseEventsPage(sb, rawQuery) {
  const params = withDefaultBrowseHorizon(await enrichGeoParams(parseBrowseQuery(rawQuery)));

  if (params.mode === 'pins') {
    const pinParams = { ...params, limit: MAX_PINS, offset: 0 };
    const ratingSort = needsOrganiserRatingSort(params);
    let slim;
    if (hasGeoRadius(params)) {
      slim = await fetchMatchingRows(sb, pinParams, PIN_SELECT, {
        limit: Math.min(GEO_MATCH_CAP, MAX_PINS * 2),
      });
      slim = slim.filter((row) => rowPassesGeo(row, params));
    } else {
      slim = await fetchAllMatchingSlim(sb, pinParams, PIN_SELECT);
      if (prefersOutcodeLocation(params)) {
        slim = slim.filter((row) => rowPassesGeo(row, params));
      }
    }
    const datesCapped = !!slim.capped;
    slim = filterRowsByTimeOfDay(slim, params.timeOfDay);
    if (ratingSort) {
      slim = await attachOrganiserRatings(sb, slim);
      if (params.fiveStarsOnly) {
        slim = slim.filter(rowPassesFiveStars);
      }
    }
    const sorted = sortRows(slim, params.sort, pinParams);
    const occurrenceRows = collapseBrowseSameSlotDuplicates(sorted);
    const pinSeriesCounts = countBrowseSeriesOccurrences(occurrenceRows);
    const deduped = dedupeBrowseRowsBySeries(occurrenceRows).filter((row) =>
      usableBrowseCoords(
        row.latitude != null ? Number(row.latitude) : null,
        row.longitude != null ? Number(row.longitude) : null
      )
    );
    const dateTotal = datesCapped ? deduped.length : occurrenceRows.length;
    const pinSlice = deduped.slice(0, MAX_PINS);
    const withModes = await attachAttendanceModes(sb, pinSlice);
    const withExternal = await attachExternalBookingFields(sb, withModes);
    const withPrices = await attachHasPublicTickets(sb, withExternal);
    const pinEvents = withPrices.map(rowToBrowsePin).filter((pin) => usableBrowseCoords(pin.lat, pin.lng));
    attachBrowseSeriesCounts(pinEvents, idToSeriesCountMap(withModes, pinSeriesCounts));
    return {
      events: pinEvents,
      pagination: {
        total: dateTotal,
        listingTotal: deduped.length,
        page: 1,
        limit: MAX_PINS,
        totalPages: 1,
        // More series matched than pins returned — clients should offer
        // "search this area" (bbox) instead of implying the map is complete.
        truncated: deduped.length > MAX_PINS,
      },
      geo: geoSummary(params),
      meta: null,
      featured: [],
    };
  }

  const wantFeatured = params.mode === 'featured' || params.includeMeta;
  // Text search already does a heavy ILIKE pass — skip 11 type-count queries and
  // spotlight slot status so the first page of results can return immediately.
  const wantHeavyMeta = params.includeMeta && !params.q;

  const featuredPromise = wantFeatured
    ? (async () => {
        // Spotlight uses location, search, format, dates, and price floor — but not
        // event-type chips, free-only, or max price, so premium stays visible when
        // users refine the grid (Option B: relevant premium).
        // One card per series: page past sibling dates instead of stopping after
        // the first 48 featured rows (a long series used to fill that window).
        const {
          pageUpcomingFeaturedSeries,
          getFeaturedSpotlightSlotStatus,
        } = require('./event-featured-slots');
        // No active Premium slots → skip the featured series scan on default browse.
        if (params.mode !== 'featured') {
          try {
            const slots = await getFeaturedSpotlightSlotStatus();
            if (slots && Number(slots.used) === 0) {
              return { rows: [], idToSeriesCount: new Map() };
            }
          } catch (_) {
            /* fall through and scan */
          }
        }
        const pack = await pageUpcomingFeaturedSeries(sb, {
          select: '*',
          maxSeries: SPOTLIGHT_CAROUSEL_MAX,
          applyQuery: (query) =>
            applyBrowseFilters(query, { ...params, types: [], freeOnly: false, priceMax: null }),
        });
        return {
          rows: pack.rows,
          idToSeriesCount: idToSeriesCountMap(pack.rows, pack.counts),
        };
      })()
    : Promise.resolve({ rows: [], idToSeriesCount: new Map() });

  const typeCountsPromise = wantHeavyMeta ? fetchBrowseTypeCounts(sb, params) : Promise.resolve(null);
  const spotlightPromise = wantHeavyMeta
    ? require('./event-featured-slots')
        .getFeaturedSpotlightSlotStatus()
        .catch(function () {
          return null;
        })
    : Promise.resolve(null);

  const [pageData, featuredPack, typeCounts, spotlightSlots] = await Promise.all([
    fetchBrowsePageIds(sb, params),
    featuredPromise,
    typeCountsPromise,
    spotlightPromise,
  ]);

  const pageRows = await fetchRowsByIds(sb, pageData.ids);
  const liveFeatured = featuredPack.rows || [];
  const [events, featured] = await Promise.all([
    hydrateBrowseEvents(sb, pageRows).then(dedupeEventsById),
    liveFeatured.length
      ? hydrateBrowseEvents(sb, liveFeatured).then(dedupeEventsById)
      : Promise.resolve([]),
  ]);

  attachBrowseSeriesCounts(events, pageData.idToSeriesCount);
  attachBrowseSeriesCounts(featured, featuredPack.idToSeriesCount);

  const order = new Map(pageData.ids.map((id, i) => [id, i]));
  events.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  let meta = null;
  if (params.includeMeta) {
    meta = {
      typeCounts: typeCounts || undefined,
      spotlightHasActiveFeatured: spotlightSlots ? spotlightSlots.used > 0 : undefined,
      spotlightSlots: spotlightSlots || undefined,
    };
  }

  const total = pageData.total;
  const listingTotal = pageData.listingTotal != null ? pageData.listingTotal : total;
  const totalPages = Math.max(1, Math.ceil(listingTotal / params.limit));

  return {
    events,
    featured: params.mode === 'featured' ? featured : featured,
    pagination: {
      total,
      listingTotal,
      page: params.page,
      limit: params.limit,
      offset: params.offset,
      totalPages,
    },
    geo: geoSummary(params),
    meta,
  };
}

module.exports = {
  parseBrowseQuery,
  fetchBrowseEventsPage,
  clearBrowseCatalogueCache,
  rowToBrowsePin,
  withDefaultBrowseHorizon,
  defaultBrowseDateTo,
  londonHourFromStartsAt,
  hourInTimeOfDayBucket,
  rowPassesTimeOfDay,
  filterRowsByTimeOfDay,
  regionTextOrParts,
  textHasPlaceName,
  includeOnlineInLocationFilter,
  DEFAULT_BROWSE_HORIZON_MONTHS,
  BROWSE_VIEW,
  BROWSE_SLIM_SELECT,
};
