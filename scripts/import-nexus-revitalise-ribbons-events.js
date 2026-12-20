#!/usr/bin/env node
/**
 * Link Outs: Property Nexus (dated events), Revitalise (last-Wednesday Zoom series),
 * Ribbons (all visit groups as nth-weekday monthly, skip UK bank / Christmas-New Year).
 *
 *   node scripts/import-nexus-revitalise-ribbons-events.js
 *   node scripts/import-nexus-revitalise-ribbons-events.js --apply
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
const SOURCE_PREFIX = 'pnx-rbc-ribbons';
const TODAY = '2026-12-11';
const UNTIL = '2027-06-30';
const PROPERTY = normalizeEventNicheTags(['Property']);

const ORGS = {
  nexus: {
    id: '05e3883b-b0e5-48dc-90b7-2a1e4d0960f3',
    name: 'Property Nexus',
    website: 'https://propertynexus.co.uk/',
    email: 'enquiries@propertynexus.co.uk',
    logoUrl:
      'https://i0.wp.com/propertynexus.co.uk/wp-content/uploads/2023/01/Property-Nexus-Logo-Transparent-For-website-header-footer.png?w=743&ssl=1',
    industries: PROPERTY,
    description:
      'Property Nexus runs property networking events in London, Birmingham and Manchester — drinks, introductions and deal-making for investors, developers and property professionals.',
  },
  revitalise: {
    id: '7c4404f4-1e75-4daf-bc5e-ea2a40e8febe',
    name: 'Revitalise Networking Club',
    website: 'https://revitalisenetworking.online/',
    email: 'lee@revitalise-connect.com',
    logoUrl:
      'https://assets.cdn.filesafe.space/PHFjczo9urXXyeUIXdiS/media/686c21b9ff703f3a58d989bf.jpeg',
    description:
      'Revitalise Business Club — structured online and local networking across Scotland and globally, with Flash Your Business, 1:1 meet exchanges and member spotlights.',
  },
  ribbons: {
    id: '894c525e-79b0-4687-89b5-6e3bd5793d47',
    name: 'Ribbons',
    website: 'https://ribbons-network.com/',
    email: 'info@ribbons-network.com',
    logoUrl: 'https://ribbons-network.com/images/ribbons-logo.png',
    description:
      'Ribbons — guided, intentional business networking across Berkshire, Dorset, Hampshire, Hertfordshire, Lincolnshire and Surrey. Guests can visit twice before joining.',
  },
};

/** England & Wales bank holidays + Christmas/New Year closedown for 2026–2027. */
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
  '2027-03-26', // Good Friday
  '2027-03-29', // Easter Monday
  '2027-05-03', // Early May
  '2027-05-31', // Spring bank
  '2027-08-30', // Summer bank
  '2026-12-25',
  '2026-12-28', // Boxing Day substitute already in range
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

function generateNthWeekdays(nthList, weekday, fromYmd, untilYmd, skipHoliday) {
  const out = [];
  const start = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(untilYmd + 'T12:00:00Z');
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth();
  while (true) {
    for (const nth of nthList) {
      const day = nthWeekdayOfMonth(y, m, weekday, nth);
      if (day && day >= fromYmd && day <= untilYmd) {
        if (!skipHoliday || !isHolidaySkip(day)) out.push(day);
      }
    }
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
    if (new Date(Date.UTC(y, m, 1)) > end) break;
  }
  return [...new Set(out)].sort();
}

function cleanImage(url) {
  return eventImageDbValue(url) || null;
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
  if (/online/i.test(spec.eventFormat || '')) {
    return {
      venue: null,
      addressLine1: null,
      city: null,
      postcode: null,
      location: 'Online',
      outcode: null,
      lat: null,
      lng: null,
      regionSlug: null,
    };
  }
  const postcode = String(spec.postcode || '').trim();
  const venue = String(spec.venue || '').trim();
  const addressLine1 = String(spec.addressLine1 || '').trim();
  let city = String(spec.city || '').trim();
  let outcode = parseOutcode(postcode) || '';
  let lat = spec.lat != null ? Number(spec.lat) : null;
  let lng = spec.lng != null ? Number(spec.lng) : null;
  const derived = deriveLocationFields({ venue, addressLine1, city, postcode });
  if (postcode) {
    try {
      const geo = await geocodeUkPostcode(postcode);
      if (geo) {
        if (geo.latitude != null && lat == null) lat = geo.latitude;
        if (geo.longitude != null && lng == null) lng = geo.longitude;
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

async function ensureOrganiser(sb, block) {
  const name = block.name;
  let orgId = block.id || null;

  if (!APPLY) {
    console.log(orgId ? '  · org exists: ' + orgId : '  · would create: ' + name);
    return orgId || 'dry-run:new';
  }

  const patch = {
    listing_status: 'published',
    website: block.website || null,
    description: block.description || null,
  };
  if (block.email) {
    patch.email = block.email;
    patch.contact_email = block.email;
  }
  if (block.logoUrl) patch.photo_url = block.logoUrl;
  if (block.industries && block.industries.length) {
    patch.industries = normalizeEventNicheTags(block.industries);
  }
  const { error } = await sb.from('organisers').update(patch).eq('id', orgId);
  if (error) console.warn('  org patch failed', error.message);
  else console.log('  · organiser refreshed');
  await assignUniqueOrganiserSlug(sb, orgId, name);
  return orgId;
}

async function publishOccurrences(sb, organiserId, spec, occurrences, imageUrl, recurrencePattern) {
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
      occurrences.length +
      ' date(s), missing ' +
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
          spec.priceLabel,
          sourceId(organiserId, day, spec.title)
        );
        const patch = {
          image_url: eventImageDbValue(imageUrl),
          photo_url: eventImageDbValue(imageUrl),
          description: spec.description,
          event_type: spec.eventType || 'Meeting',
        };
        if (niches.length) patch.industries = niches;
        if (recurrencePattern) patch.recurrence_pattern = recurrencePattern;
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
  const online = /online/i.test(spec.eventFormat || '');
  const seriesGroupId =
    plan.seriesGroupId ||
    resolveSeriesGroupId(null, occurrences.length + (plan.existingRows || []).length);
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: online ? 'Online' : 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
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
      location_label: geo.location || (online ? 'Online' : geo.city),
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: eventImageDbValue(imageUrl),
      photo_url: eventImageDbValue(imageUrl),
      event_type: spec.eventType || 'Meeting',
      description: spec.description,
      meeting_type: online ? 'Online' : 'In person',
      industries: niches,
    };
    if (recurrencePattern) patch.recurrence_pattern = recurrencePattern;
    if (online) {
      patch.city = null;
      patch.venue = null;
    } else {
      if (geo.city) patch.city = geo.city;
      if (geo.venue) patch.venue = geo.venue;
      if (geo.addressLine1) patch.address = geo.addressLine1;
      if (geo.postcode) patch.postcode = geo.postcode;
      if (geo.outcode) patch.outcode = geo.outcode;
      if (geo.regionSlug) patch.region_slug = geo.regionSlug;
      if (geo.lat != null) patch.latitude = geo.lat;
      if (geo.lng != null) patch.longitude = geo.lng;
    }
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(
      sb,
      ev.id,
      spec.bookingUrl,
      spec.priceLabel,
      sourceId(organiserId, day, spec.title)
    );
  }
  console.log('    published ' + events.length);
}

async function publishOne(sb, organiserId, spec) {
  if (spec.day < TODAY) {
    console.log('  · skip past: ' + spec.title + ' (' + spec.day + ')');
    return;
  }
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return;
  }
  const occurrences = [
    {
      date: spec.day + 'T' + (spec.start || '09:00:00'),
      endDate: (spec.endDay || spec.day) + 'T' + (spec.end || '12:00:00'),
    },
  ];
  await publishOccurrences(sb, organiserId, spec, occurrences, imageUrl, null);
}

async function publishSeries(sb, organiserId, spec) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return;
  }
  const days = (spec.dates || []).filter((d) => d >= TODAY && !isHolidaySkip(d));
  if (!days.length) {
    console.log('  · skip (no upcoming dates): ' + spec.title);
    return;
  }
  const occurrences = days.map((day) => ({
    date: day + 'T' + (spec.start || '09:00:00'),
    endDate: day + 'T' + (spec.end || '11:00:00'),
  }));
  await publishOccurrences(
    sb,
    organiserId,
    spec,
    occurrences,
    imageUrl,
    spec.cadence || 'Series'
  );
}

const NEXUS_EVENTS = [
  {
    title: 'London City Property Networking Event January 2027',
    titleMatch: 'London City Property Networking',
    day: '2027-01-19',
    start: '18:30:00',
    end: '21:00:00',
    venue: 'Be At One Monument',
    addressLine1: '28 King William Street',
    city: 'London',
    postcode: 'EC4R 9AT',
    priceLabel: 'From £35',
    bookingUrl: 'https://propertynexus.co.uk/etn/london-city-property-networking-event-january-2027/',
    imageUrl: 'https://i0.wp.com/propertynexus.co.uk/wp-content/uploads/2026/09/basementbar3.jpg?w=1200',
    industries: PROPERTY,
    description:
      'Property Nexus London City evening at Be At One Monument — drinks, introductions and networking for property investors, developers and professionals. 6:30–9:00pm. Tickets from £35 via propertynexus.co.uk.',
  },
  {
    title: 'Pre-MIPIM Property Networking Event 2027 (the BIG one!)',
    titleMatch: 'Pre-MIPIM Property Networking',
    day: '2027-03-02',
    start: '18:30:00',
    end: '21:30:00',
    venue: 'Core Bar',
    addressLine1: 'Aldermary House, 10-15 Queen Street',
    city: 'London',
    postcode: 'EC4N 1TX',
    priceLabel: 'From £35',
    bookingUrl: 'https://propertynexus.co.uk/etn/pre-mipim-property-networking-event-2027-the-big-one/',
    imageUrl: 'https://i0.wp.com/propertynexus.co.uk/wp-content/uploads/2026/11/Cocktail-lounge.jpg?w=1200',
    industries: PROPERTY,
    description:
      'Property Nexus Pre-MIPIM 2027 — the big London kick-off before MIPIM. Evening networking at Core Bar, Aldermary House. 6:30–9:30pm. Tickets from £35 via propertynexus.co.uk.',
  },
  {
    title: 'Birmingham Property Networking Event March 2027',
    titleMatch: 'Birmingham Property Networking',
    day: '2027-03-17',
    start: '18:00:00',
    end: '20:30:00',
    venue: 'All Bar One Brindley Place',
    addressLine1: 'Units 12G-13G Waters Edge, Brindley Place',
    city: 'Birmingham',
    postcode: 'B1 2HL',
    priceLabel: 'From £30',
    bookingUrl: 'https://propertynexus.co.uk/etn/birmingham-property-networking-event-march-2027/',
    imageUrl: 'https://i0.wp.com/propertynexus.co.uk/wp-content/uploads/2026/09/mezzanine.jpg?w=1200',
    industries: PROPERTY,
    description:
      'Property Nexus Birmingham evening at All Bar One Brindley Place — property networking for the West Midlands. 6:00–8:30pm. Tickets from £30 via propertynexus.co.uk.',
  },
  {
    title: 'Manchester Property Networking Event March 2027',
    titleMatch: 'Manchester Property Networking',
    day: '2027-03-24',
    start: '18:00:00',
    end: '20:30:00',
    venue: 'Be At One Manchester',
    addressLine1: '80 Deansgate',
    city: 'Manchester',
    postcode: 'M3 2ER',
    priceLabel: 'From £30',
    bookingUrl: 'https://propertynexus.co.uk/etn/manchester-property-networking-event-march-2027/',
    imageUrl:
      'https://i0.wp.com/propertynexus.co.uk/wp-content/uploads/2026/04/interior-beatwo-space.jpg?w=1200',
    industries: PROPERTY,
    description:
      'Property Nexus Manchester evening at Be At One Deansgate — drinks and networking for North West property professionals. 6:00–8:30pm. Tickets from £30 via propertynexus.co.uk.',
  },
];

const RIBBONS_IMAGE = 'https://ribbons-network.com/images/ribbons-logo.png';
const RIBBONS_BOOK = 'https://ribbons-network.com/visit/';
const RIBBONS_PRICE = '£30 guest visit';
const RIBBONS_DESC =
  'Ribbons guided morning networking — intentional introductions and outcome-focused conversation. Guests can visit twice before deciding whether to join (£30 per in-person guest visit). Book via ribbons-network.com/visit/. Dates that fall on UK public holidays or the Christmas/New Year closedown are skipped.';

/** weekday: 0 Sun … 6 Sat; nth: 1–4 or -1 last */
const RIBBONS_GROUPS = [
  {
    title: 'Ribbons Crowthorne',
    titleMatch: 'Ribbons Crowthorne',
    nth: 4,
    weekday: 3,
    start: '08:45:00',
    end: '11:00:00',
    venue: 'Hall & Woodhouse',
    city: 'Crowthorne',
    postcode: 'RG45 6UF',
    cadence: '4th Wednesday',
  },
  {
    title: 'Ribbons Newbury',
    titleMatch: 'Ribbons Newbury',
    nth: 3,
    weekday: 4,
    start: '09:00:00',
    end: '11:00:00',
    venue: 'Coat and Bear',
    city: 'Newbury',
    postcode: 'RG14 5BD',
    cadence: '3rd Thursday',
  },
  {
    title: 'Ribbons Shinfield',
    titleMatch: 'Ribbons Shinfield',
    nth: 1,
    weekday: 2,
    start: '09:00:00',
    end: '11:00:00',
    venue: 'The Shinfield Arms',
    city: 'Shinfield',
    postcode: 'RG2 9BP',
    cadence: '1st Tuesday',
  },
  {
    title: 'Ribbons Bournemouth',
    titleMatch: 'Ribbons Bournemouth',
    nth: 3,
    weekday: 4,
    start: '08:45:00',
    end: '11:00:00',
    venue: 'Bournemouth',
    city: 'Bournemouth',
    postcode: 'BH2 5AA',
    cadence: '3rd Thursday',
  },
  {
    title: 'Ribbons Basingstoke',
    titleMatch: 'Ribbons Basingstoke',
    nth: 1,
    weekday: 4,
    start: '08:45:00',
    end: '11:00:00',
    venue: 'The Longbridge Mill',
    city: 'Basingstoke',
    postcode: 'RG27 0FU',
    cadence: '1st Thursday',
  },
  {
    title: 'Ribbons Fleet',
    titleMatch: 'Ribbons Fleet',
    nth: 2,
    weekday: 2,
    start: '08:45:00',
    end: '11:00:00',
    venue: "Caleb's Coffee",
    city: 'Fleet',
    postcode: 'GU51 3AJ',
    cadence: '2nd Tuesday',
  },
  {
    title: 'Ribbons Southampton',
    titleMatch: 'Ribbons Southampton',
    nth: 2,
    weekday: 4,
    start: '08:45:00',
    end: '11:00:00',
    venue: 'Your Key Space',
    city: 'Southampton',
    postcode: 'SO14 3TJ',
    cadence: '2nd Thursday',
  },
  {
    title: 'Ribbons Winchester',
    titleMatch: 'Ribbons Winchester',
    nth: 3,
    weekday: 3,
    start: '08:45:00',
    end: '11:00:00',
    venue: 'The Cricketers Inn',
    city: 'Winchester',
    postcode: 'SO23 9EX',
    cadence: '3rd Wednesday',
  },
  {
    title: 'Ribbons Hitchin',
    titleMatch: 'Ribbons Hitchin',
    nth: 3,
    weekday: 3,
    start: '08:45:00',
    end: '11:00:00',
    venue: 'The Sun Hotel',
    city: 'Hitchin',
    postcode: 'SG5 1AF',
    cadence: '3rd Wednesday',
  },
  {
    title: 'Ribbons Lincoln',
    titleMatch: 'Ribbons Lincoln',
    nth: 2,
    weekday: 4,
    start: '08:45:00',
    end: '11:00:00',
    venue: 'Lincoln',
    city: 'Lincoln',
    postcode: 'LN2 1HW',
    cadence: '2nd Thursday',
  },
  {
    title: 'Ribbons Farnham',
    titleMatch: 'Ribbons Farnham',
    nth: 2,
    weekday: 3,
    start: '09:00:00',
    end: '11:00:00',
    venue: 'Princess Royal',
    city: 'Farnham',
    postcode: 'GU9 7DN',
    cadence: '2nd Wednesday',
  },
  {
    title: 'Ribbons Woking',
    titleMatch: 'Ribbons Woking',
    nth: 3,
    weekday: 2,
    start: '08:45:00',
    end: '11:00:00',
    venue: 'The Inn at the West End',
    city: 'West End, Woking',
    postcode: 'GU24 9QR',
    cadence: '3rd Tuesday',
  },
];

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry-run (pass --apply to write)');

  console.log('\n=== Property Nexus ===');
  const nexusId = await ensureOrganiser(sb, ORGS.nexus);
  for (const ev of NEXUS_EVENTS) {
    await publishOne(sb, nexusId, ev);
  }

  console.log('\n=== Revitalise Networking Club ===');
  const rbcId = await ensureOrganiser(sb, ORGS.revitalise);
  const lastWed = generateNthWeekdays([-1], 3, '2027-01-01', UNTIL, true);
  // Keep published Jan 12 MyNethub booking as-is; add last-Wednesday series from Jan 2027
  // where not already listed under a different title pattern.
  await publishSeries(sb, rbcId, {
    title: 'Revitalise Online — Last Wednesday Zoom',
    titleMatch: 'Revitalise Online',
    dates: lastWed,
    start: '10:00:00',
    end: '11:30:00',
    eventFormat: 'Online',
    eventType: 'Networking',
    venue: 'Online via Zoom',
    priceLabel: 'From £10.64',
    bookingUrl: 'https://revitalisenetworking.online/events',
    imageUrl:
      'https://assets.cdn.filesafe.space/PHFjczo9urXXyeUIXdiS/media/67f68513a393245090d906fb.jpeg',
    cadence: 'Series',
    eventType: 'Meeting',
    description:
      'Revitalise’s interactive morning networking break on the last Wednesday of each month via Zoom — Flash Your Business, Business Meet Exchange, member spotlights and signature speakers. Members and guests welcome. Book via revitalisenetworking.online/events.',
  });

  // Refresh Link Out on the known Jan 2027 MyNethub booking only
  if (APPLY) {
    const { data: existing } = await sb
      .from('events')
      .select('id, starts_at, title, external_booking_url')
      .eq('organiser_id', rbcId)
      .ilike('title', '%RBC Online%')
      .gte('starts_at', '2027-01-01T00:00:00Z')
      .lt('starts_at', '2027-02-01T00:00:00Z');
    for (const row of existing || []) {
      const day = String(row.starts_at || '').slice(0, 10);
      await applyLinkOut(
        sb,
        row.id,
        'https://events.mynethub.com/public/event/6b00c735579d8bae02082902/',
        'From £10.64',
        sourceId(rbcId, day, row.title)
      );
    }
    console.log('  · refreshed Link Out on ' + (existing || []).length + ' Jan RBC Online row(s)');
  }

  console.log('\n=== Ribbons ===');
  const ribbonsId = await ensureOrganiser(sb, ORGS.ribbons);
  for (const g of RIBBONS_GROUPS) {
    const dates = generateNthWeekdays([g.nth], g.weekday, TODAY, UNTIL, true);
    await publishSeries(sb, ribbonsId, {
      title: g.title,
      titleMatch: g.titleMatch,
      dates,
      start: g.start,
      end: g.end,
      venue: g.venue,
      city: g.city,
      postcode: g.postcode,
      priceLabel: RIBBONS_PRICE,
      bookingUrl: RIBBONS_BOOK,
      imageUrl: RIBBONS_IMAGE,
      cadence: 'Series',
      eventType: 'Meeting',
      description: RIBBONS_DESC + ' Cadence: ' + g.cadence + ' at ' + g.venue + ', ' + g.city + '.',
    });
  }

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
