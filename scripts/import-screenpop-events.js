#!/usr/bin/env node
/**
 * ScreenPop Meets — monthly Link Outs for Derbyshire, Nottinghamshire,
 * Leicestershire and Lincolnshire groups (nth weekday). Skips UK bank holidays
 * and Christmas/New Year closedown.
 *
 *   node scripts/import-screenpop-events.js
 *   node scripts/import-screenpop-events.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const {
  createEvent,
  createEventsForOccurrences,
  resolveSeriesGroupId,
} = require('../api/_lib/supabase-organiser-events');
const { deriveLocationFields, resolveRegionSlug, parseOutcode } = require('../api/_lib/uk-outcode');
const { geocodeUkPostcode } = require('../api/_lib/postcode-geocode');
const { eventImageDbValue } = require('../api/_lib/event-image');
const {
  CHECKOUT_LINK_OUT,
  normalizeExternalBookingUrl,
  normalizeExternalPriceLabel,
} = require('../api/_lib/connected-booking-util');
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'screenpop';
const TODAY = '2026-12-11';
const UNTIL = '2027-06-30';
const PROPERTY = normalizeEventNicheTags(['Property']);

const ORG = {
  id: '554d0e99-33f9-4ab5-b11e-2b97b8d87df7',
  name: 'ScreenPop',
  website: 'https://www.screenpop.co.uk/',
  email: 'katherine@screenpop.club',
  logoUrl:
    'https://www.screenpop.co.uk/wp-content/uploads/2025/09/f2f-chesterfield-scaled-500x500-2x.jpg',
  description:
    'ScreenPop Meets — informal, vibrant monthly networking across Derbyshire, Nottinghamshire, Leicestershire and Lincolnshire.',
};

const IMAGE = eventImageDbValue(ORG.logoUrl);
const PRICE = 'Free guest visit';

const UK_HOLIDAYS = new Set([
  '2026-12-24',
  '2026-12-25',
  '2026-12-26',
  '2026-12-27',
  '2026-12-28',
  '2026-12-29',
  '2026-12-30',
  '2026-12-31',
  '2027-01-01',
  '2027-01-02',
  '2027-03-26',
  '2027-03-29',
  '2027-05-03',
  '2027-05-31',
  '2027-08-30',
]);

function isHolidaySkip(ymd) {
  if (UK_HOLIDAYS.has(ymd)) return true;
  const [, m, d] = ymd.split('-').map(Number);
  if (m === 12 && d >= 24) return true;
  if (m === 1 && d <= 2) return true;
  return false;
}

function nthWeekdayOfMonth(year, monthIndex0, weekday, nth) {
  const dates = [];
  for (let d = 1; d <= 31; d++) {
    const dt = new Date(Date.UTC(year, monthIndex0, d));
    if (dt.getUTCMonth() !== monthIndex0) break;
    if (dt.getUTCDay() === weekday) dates.push(dt.toISOString().slice(0, 10));
  }
  if (nth === -1) return dates[dates.length - 1] || null;
  return dates[nth - 1] || null;
}

function generateNthWeekdays(nth, weekday, fromYmd, untilYmd) {
  const out = [];
  const start = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(untilYmd + 'T12:00:00Z');
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth();
  while (true) {
    const day = nthWeekdayOfMonth(y, m, weekday, nth);
    if (day && day >= fromYmd && day <= untilYmd && !isHolidaySkip(day)) out.push(day);
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
    if (new Date(Date.UTC(y, m, 1)) > end) break;
  }
  return out;
}

function sourceId(organiserId, day, title) {
  return (
    SOURCE_PREFIX +
    ':' +
    String(organiserId).slice(0, 8) +
    ':' +
    day +
    ':' +
    String(title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40)
  );
}

async function enrichGeo(spec) {
  const postcode = String(spec.postcode || '').trim();
  const venue = String(spec.venue || '').trim();
  const addressLine1 = String(spec.addressLine1 || '').trim();
  let city = String(spec.city || '').trim();
  let outcode = parseOutcode(postcode) || '';
  let lat = null;
  let lng = null;
  const derived = deriveLocationFields({ venue, addressLine1, city, postcode });
  if (postcode) {
    try {
      const geo = await geocodeUkPostcode(postcode);
      if (geo) {
        if (geo.latitude != null) lat = geo.latitude;
        if (geo.longitude != null) lng = geo.longitude;
        if (!city && geo.city) city = geo.city;
        if (!outcode && geo.outcode) outcode = geo.outcode;
      }
    } catch (_) {}
  }
  const locationLabel = derived.location || [venue, city, postcode].filter(Boolean).join(', ');
  const regionSlug =
    resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || '';
  return {
    venue,
    addressLine1,
    city,
    postcode,
    location: locationLabel,
    outcode,
    lat,
    lng,
    regionSlug,
  };
}

async function applyLinkOut(sb, eventId, bookingUrl, priceLabel, airtableId) {
  const { error } = await sb
    .from('events')
    .update({
      checkout_mode: CHECKOUT_LINK_OUT,
      external_booking_url: normalizeExternalBookingUrl(bookingUrl),
      external_price_label: normalizeExternalPriceLabel(priceLabel),
      ticket_sales_enabled: true,
      airtable_id: airtableId || null,
    })
    .eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
}

async function ensureOrganiser(sb) {
  if (!APPLY) {
    console.log('  · org exists: ' + ORG.id);
    return ORG.id;
  }
  const { error } = await sb
    .from('organisers')
    .update({
      listing_status: 'published',
      website: ORG.website,
      description: ORG.description,
      email: ORG.email,
      contact_email: ORG.email,
      photo_url: ORG.logoUrl,
    })
    .eq('id', ORG.id);
  if (error) console.warn('  org patch failed', error.message);
  else console.log('  · organiser refreshed');
  await assignUniqueOrganiserSlug(sb, ORG.id, ORG.name);
  return ORG.id;
}

async function publishSeries(sb, organiserId, spec) {
  const from = spec.fromYmd && spec.fromYmd > TODAY ? spec.fromYmd : TODAY;
  const days = generateNthWeekdays(spec.nth, spec.weekday, from, UNTIL);
  if (!days.length) {
    console.log('  · skip (no dates): ' + spec.title);
    return;
  }
  const occurrences = days.map((day) => ({
    date: day + 'T' + spec.start,
    endDate: day + 'T' + spec.end,
  }));
  const niches = normalizeEventNicheTags(spec.industries || []);
  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });
  console.log(
    '  · ' +
      spec.title +
      ' — ' +
      days.length +
      ' dates (' +
      days[0] +
      '…' +
      days[days.length - 1] +
      '), missing ' +
      plan.missing.length +
      (plan.allDatesExist ? ' (listed)' : '')
  );

  if (plan.allDatesExist) {
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        await applyLinkOut(
          sb,
          row.id,
          spec.bookingUrl,
          PRICE,
          sourceId(organiserId, day, spec.title)
        );
        const patch = {
          image_url: IMAGE,
          photo_url: IMAGE,
          description: spec.description,
          event_type: 'Meeting',
          recurrence_pattern: 'Series',
        };
        if (niches.length) patch.industries = niches;
        await sb.from('events').update(patch).eq('id', row.id);
      }
    }
    return;
  }

  if (!APPLY) {
    console.log(
      '    would publish × ' + (plan.isNewSeries ? occurrences.length : plan.missing.length)
    );
    return;
  }

  const geo = await enrichGeo(spec);
  const seriesGroupId =
    plan.seriesGroupId ||
    resolveSeriesGroupId(null, occurrences.length + (plan.existingRows || []).length);
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: 'Meeting',
    eventFormat: 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: IMAGE,
    industries: niches,
  };
  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  let events;
  if (toCreate.length === 1) {
    events = [
      await createEvent({
        ...base,
        seriesGroupId,
        date: toCreate[0].date,
        endDate: toCreate[0].endDate,
      }),
    ];
  } else {
    const result = await createEventsForOccurrences(base, toCreate, seriesGroupId);
    events = (result && result.events) || [];
  }

  for (const ev of events) {
    const day = String(ev.date || ev.starts_at || '').slice(0, 10);
    const patch = {
      location_label: geo.location || geo.city,
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: IMAGE,
      photo_url: IMAGE,
      event_type: 'Meeting',
      description: spec.description,
      meeting_type: 'In person',
      recurrence_pattern: 'Series',
      industries: niches,
    };
    if (geo.city) patch.city = geo.city;
    if (geo.venue) patch.venue = geo.venue;
    if (geo.addressLine1) patch.address = geo.addressLine1;
    if (geo.postcode) patch.postcode = geo.postcode;
    if (geo.outcode) patch.outcode = geo.outcode;
    if (geo.regionSlug) patch.region_slug = geo.regionSlug;
    if (geo.lat != null) patch.latitude = geo.lat;
    if (geo.lng != null) patch.longitude = geo.lng;
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(sb, ev.id, spec.bookingUrl, PRICE, sourceId(organiserId, day, spec.title));
  }
  console.log('    published ' + events.length);
}

function g(opts) {
  const cadenceLabel =
    opts.nth === -1
      ? 'Last ' + ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][opts.weekday]
      : ['', '1st', '2nd', '3rd', '4th'][opts.nth] +
        ' ' +
        ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][opts.weekday];
  return {
    title: 'ScreenPop ' + opts.place,
    titleMatch: 'ScreenPop ' + opts.place,
    nth: opts.nth,
    weekday: opts.weekday,
    start: opts.start || '10:00:00',
    end: opts.end || '11:45:00',
    venue: opts.venue,
    city: opts.city || opts.place,
    postcode: opts.postcode || '',
    bookingUrl: opts.bookingUrl,
    fromYmd: opts.fromYmd || null,
    industries: opts.industries || [],
    description:
      'ScreenPop Meets in ' +
      opts.place +
      ' — ' +
      cadenceLabel +
      ' at ' +
      opts.venue +
      '. Informal monthly networking for business owners. Guests can visit a meeting free of charge when the category is free. Book via screenpop.co.uk.',
  };
}

const GROUPS = [
  // Derbyshire — https://www.screenpop.co.uk/our-groups/derbyshire/
  g({
    place: 'Heanor',
    nth: 2,
    weekday: 5,
    venue: 'Infinite Wellbeing Community Centre',
    city: 'Heanor',
    postcode: 'DE75 7AH',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/derbyshire/',
  }),
  g({
    place: 'Derby',
    nth: 3,
    weekday: 1,
    venue: 'Lilian Prime MS Centre',
    city: 'Derby',
    postcode: 'DE23 6BN',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/derbyshire/',
  }),
  g({
    place: 'Long Eaton',
    nth: 1,
    weekday: 2,
    venue: 'Long Eaton Rugby Club',
    city: 'Long Eaton',
    postcode: 'NG10 2AZ',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/derbyshire/',
  }),
  g({
    place: 'Barlow',
    nth: 1,
    weekday: 1,
    venue: 'The Peacock',
    city: 'Barlow',
    postcode: 'S18 7TA',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/derbyshire/',
  }),
  g({
    place: 'South Normanton',
    nth: 3,
    weekday: 5,
    venue: 'J28 Church',
    city: 'South Normanton',
    postcode: 'DE55 2EH',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/derbyshire/',
  }),
  g({
    place: 'Dronfield',
    nth: 4,
    weekday: 1,
    venue: 'Toby Carvery Dronfield',
    city: 'Dronfield',
    postcode: 'S18 1UD',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/derbyshire/',
  }),
  g({
    place: 'Elmton',
    nth: 2,
    weekday: 1,
    venue: 'The Elm Tree',
    city: 'Elmton',
    postcode: 'S80 4LS',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/derbyshire/',
  }),
  g({
    place: 'Chesterfield Eves',
    nth: 3,
    weekday: 2,
    start: '19:00:00',
    end: '20:45:00',
    venue: 'The Pig & Pump',
    city: 'Chesterfield',
    postcode: 'S40 1SH',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/derbyshire/',
  }),

  // Nottinghamshire
  g({
    place: 'West Bridgford',
    nth: 4,
    weekday: 4,
    venue: 'Poppy & Pint',
    city: 'West Bridgford',
    postcode: 'NG2 7RS',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Ashfield',
    nth: -1,
    weekday: 3,
    venue: 'Summit Centre',
    city: 'Kirkby-in-Ashfield',
    postcode: 'NG17 7LL',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Southwell',
    nth: 3,
    weekday: 2,
    venue: 'The Stage at the Old Theatre Deli',
    city: 'Southwell',
    postcode: 'NG25 0HD',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Normanton on the Wolds',
    nth: 3,
    weekday: 3,
    venue: 'The Plough',
    city: 'Normanton on the Wolds',
    postcode: 'NG12 5NN',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Bingham',
    nth: 2,
    weekday: 3,
    venue: 'The Wheatsheaf',
    city: 'Bingham',
    postcode: 'NG13 8AP',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Lambley',
    nth: 2,
    weekday: 4,
    venue: 'The Lambley',
    city: 'Lambley',
    postcode: 'NG4 4PN',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Newark',
    nth: 1,
    weekday: 4,
    venue: 'Chesters Bar & Restaurant',
    city: 'Newark',
    postcode: 'NG24 1XB',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Nuthall',
    nth: 3,
    weekday: 4,
    venue: 'Nuthall Temple Centre',
    city: 'Nuthall',
    postcode: 'NG16 1DP',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Calverton',
    nth: 1,
    weekday: 3,
    start: '13:00:00',
    end: '14:45:00',
    venue: 'Admiral Rodney',
    city: 'Calverton',
    postcode: 'NG14 6FD',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Ruddington',
    nth: 2,
    weekday: 5,
    venue: 'The Ruddington Arms',
    city: 'Ruddington',
    postcode: 'NG11 6EN',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Nottingham City Centre',
    nth: 1,
    weekday: 1,
    venue: 'Alea Casino',
    city: 'Nottingham',
    postcode: 'NG1 7BQ',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Retford',
    nth: 2,
    weekday: 5,
    venue: 'Retford Enterprise Centre',
    city: 'Retford',
    postcode: 'DN22 7GR',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Nottingham City North',
    nth: 3,
    weekday: 3,
    venue: 'Mercure Nottingham Sherwood Hotel',
    city: 'Nottingham',
    postcode: 'NG5 2AY',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Hickling Pastures',
    nth: 1,
    weekday: 3,
    venue: 'Hanwell Wine Estate',
    city: 'Hickling',
    postcode: 'LE14 3QG',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Nottingham Eves',
    nth: 2,
    weekday: 2,
    start: '19:00:00',
    end: '21:00:00',
    venue: 'BrewHouse & Kitchen, Trent Bridge',
    city: 'West Bridgford',
    postcode: 'NG2 6AG',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Wellness South Notts',
    nth: 4,
    weekday: 3,
    venue: 'South Nottinghamshire',
    city: 'West Bridgford',
    postcode: 'NG2 7RS',
    fromYmd: '2027-01-14',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),
  g({
    place: 'Nottingham Property Group',
    nth: 2,
    weekday: 5,
    start: '12:30:00',
    end: '15:00:00',
    venue: 'Nottingham',
    city: 'Nottingham',
    postcode: 'NG1 7BQ',
    industries: PROPERTY,
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/nottinghamshire/',
  }),

  // Leicestershire
  g({
    place: 'Loughborough',
    nth: 1,
    weekday: 5,
    venue: 'Toby Carvery Loughborough',
    city: 'Loughborough',
    postcode: 'LE11 2XA',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/leicestershire/',
  }),
  g({
    place: 'Coalville',
    nth: 2,
    weekday: 5,
    venue: 'Bright Hope House',
    city: 'Coalville',
    postcode: 'LE67 3PD',
    fromYmd: '2027-02-01',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/leicestershire/',
  }),
  // Stathern launching 2027 — include from Jan once cadence is published
  g({
    place: 'Stathern',
    nth: 3,
    weekday: 5,
    venue: 'Dove Cottage Hospice',
    city: 'Stathern',
    postcode: 'LE14 4EY',
    fromYmd: '2027-01-01',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/leicestershire/',
  }),

  // Lincolnshire
  g({
    place: 'Gainsborough',
    nth: 1,
    weekday: 2,
    venue: 'Clock House Gastrobar',
    city: 'Gainsborough',
    postcode: 'DN21 2NA',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/lincolnshire/',
  }),
  g({
    place: 'Stamford',
    nth: 2,
    weekday: 3,
    venue: 'The William Cecil Hotel',
    city: 'Stamford',
    postcode: 'PE9 2AN',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/lincolnshire/',
  }),
  g({
    place: 'Lincoln',
    nth: -1,
    weekday: 3,
    venue: 'Tennyson Wharf, Burton Waters',
    city: 'Lincoln',
    postcode: 'LN1 2UA',
    bookingUrl: 'https://www.screenpop.co.uk/our-groups/lincolnshire/',
  }),
];

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry-run (pass --apply to write)');
  console.log('\n=== ScreenPop ===');
  const orgId = await ensureOrganiser(sb);
  for (const group of GROUPS) {
    await publishSeries(sb, orgId, group);
  }
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
