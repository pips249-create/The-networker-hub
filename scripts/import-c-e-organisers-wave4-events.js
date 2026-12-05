#!/usr/bin/env node
/**
 * Wave 4: Connect Surrey, Connect Hampshire, Connect Women in Biz.
 *
 * Usage:
 *   node scripts/import-c-e-organisers-wave4-events.js
 *   node scripts/import-c-e-organisers-wave4-events.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { createEvent, createEventsForOccurrences, resolveSeriesGroupId } =
  require('../api/_lib/supabase-organiser-events');
const { deriveLocationFields, resolveRegionSlug, parseOutcode } = require('../api/_lib/uk-outcode');
const { geocodeUkPostcode } = require('../api/_lib/postcode-geocode');
const { eventImageDbValue } = require('../api/_lib/event-image');
const {
  CHECKOUT_LINK_OUT,
  normalizeExternalBookingUrl,
  normalizeExternalPriceLabel,
} = require('../api/_lib/connected-booking-util');
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'c-e-wave4';

const ORGS = {
  connectSurrey: 'ad22fc3a-bbb0-437b-a82a-d7a91361f89b',
  connectHampshire: '5fa4d5af-70d1-4640-9577-25dfc36f9566',
  connectWomen: '9914bc37-9f32-4eb8-b40c-eb19c576b766',
};

const CS_IMG =
  'https://connectsouth.uk/__l5e/assets-v1/cfb1d665-aeaf-4bd2-a67b-336cb21fbc86/guildford-harbour-hotel.png';
const CWIB_IMG =
  'https://connectwomeninbiz.com/wp-content/uploads/2026/08/Eventbrite-header-Presentation-2-scaled.jpeg';

function connectSouthMeeting({ organiserKey, groupSlug, title, date, venue, addressLine1, city, postcode }) {
  return {
    organiserKey,
    title,
    titleMatch: title.replace(/ – .+$/, ''),
    eventType: 'Meeting',
    date: `${date}T08:30:00`,
    endDate: `${date}T10:30:00`,
    venue,
    addressLine1,
    city,
    postcode,
    description:
      'Fortnightly breakfast networking with Connect South — structured, friendly introductions with no referral pressure. Visitor places £22.50 including breakfast. Book online.',
    priceLabel: '£22.50',
    bookingUrl: `https://connectsouth.uk/booking?date=${date}&meeting=${groupSlug}`,
    imageUrl: CS_IMG,
    sourceId: `${SOURCE_PREFIX}:cs-${groupSlug}:${date}`,
  };
}

/** @type {Array<Record<string, string>>} */
const EVENTS = [
  // —— Connect Surrey: Guildford ——
  ...['2026-12-09', '2027-01-06', '2027-01-20'].map((date) =>
    connectSouthMeeting({
      organiserKey: 'connectSurrey',
      groupSlug: 'guildford',
      title: `Guildford Connections – ${date}`,
      date,
      venue: 'Harbour Hotel',
      addressLine1: 'Alexandra Terrace, High Street',
      city: 'Guildford',
      postcode: 'GU1 3DA',
    })
  ),
  // —— Connect Surrey: Cobham ——
  ...['2026-12-11', '2027-01-08', '2027-01-22'].map((date) =>
    connectSouthMeeting({
      organiserKey: 'connectSurrey',
      groupSlug: 'cobham',
      title: `Cobham Connections – ${date}`,
      date,
      venue: 'The Drift Golf Club',
      addressLine1: 'East Horsley',
      city: 'Leatherhead',
      postcode: 'KT24 5HD',
    })
  ),
  // —— Connect Surrey: Farnham ——
  ...[
    '2026-12-18',
    '2027-01-15',
    '2027-01-29',
    '2027-02-12',
    '2027-02-26',
    '2027-03-12',
    '2027-03-26',
  ].map((date) =>
    connectSouthMeeting({
      organiserKey: 'connectSurrey',
      groupSlug: 'farnham',
      title: `Farnham Connections – ${date}`,
      date,
      venue: 'Hogs Back Hotel',
      addressLine1: "Hog's Back, Seale",
      city: 'Farnham',
      postcode: 'GU10 1EX',
    })
  ),
  // —— Connect Surrey: Reigate ——
  ...[
    '2026-12-16',
    '2027-01-13',
    '2027-01-27',
    '2027-02-10',
    '2027-02-24',
    '2027-03-10',
    '2027-03-24',
  ].map((date) =>
    connectSouthMeeting({
      organiserKey: 'connectSurrey',
      groupSlug: 'reigate',
      title: `Reigate Connections – ${date}`,
      date,
      venue: 'Hartsfield Manor',
      addressLine1: 'Sandy Lane, Betchworth',
      city: 'Reigate',
      postcode: 'RH3 7AA',
    })
  ),
  // —— Connect Hampshire: Winchester ——
  ...[
    '2026-12-08',
    '2027-01-05',
    '2027-01-19',
    '2027-02-02',
    '2027-02-16',
    '2027-03-02',
    '2027-03-16',
    '2027-03-30',
  ].map((date) =>
    connectSouthMeeting({
      organiserKey: 'connectHampshire',
      groupSlug: 'winchester',
      title: `Winchester Connections – ${date}`,
      date,
      venue: 'Royal Winchester Golf Club',
      addressLine1: 'Sarum Road',
      city: 'Winchester',
      postcode: 'SO22 5QE',
    })
  ),

  // —— Connect Women in Biz ——
  {
    organiserKey: 'connectWomen',
    title: 'Relaxed business networking morning for women, Morley',
    titleMatch: 'Relaxed business networking morning for women, Morley',
    eventType: 'Meeting',
    date: '2026-12-07T10:00:00',
    endDate: '2026-12-07T12:00:00',
    venue: 'Morley',
    city: 'Leeds',
    postcode: 'LS27 8JR',
    description:
      'Relaxed morning networking for women business owners with Connect Women in Biz. Book via Bookwhen.',
    priceLabel: 'See Bookwhen',
    bookingUrl: 'https://bookwhen.com/connectwomeninbiz',
    imageUrl: CWIB_IMG,
    sourceId: `${SOURCE_PREFIX}:cwib-morley:2026-12-07`,
  },
  {
    organiserKey: 'connectWomen',
    title: 'Wakefield Christmas Meal for Women Business Owners',
    titleMatch: 'Wakefield Christmas Meal',
    eventType: 'Meeting',
    date: '2026-12-08T19:30:00',
    endDate: '2026-12-08T22:00:00',
    venue: 'Têt Restaurant',
    city: 'Wakefield',
    postcode: 'WF1 1XE',
    description: 'Festive Christmas meal and networking for women business owners in Wakefield. Book via Bookwhen.',
    priceLabel: 'See Bookwhen',
    bookingUrl: 'https://bookwhen.com/connectwomeninbiz',
    imageUrl: CWIB_IMG,
    sourceId: `${SOURCE_PREFIX}:cwib-wakefield-xmas:2026-12-08`,
  },
  {
    organiserKey: 'connectWomen',
    title: 'Leeds Christmas Meal for Women Business Owners',
    titleMatch: 'Leeds Christmas Meal',
    eventType: 'Meeting',
    date: '2026-12-10T19:15:00',
    endDate: '2026-12-10T22:00:00',
    venue: 'Leeds',
    city: 'Leeds',
    postcode: 'LS1 1BA',
    description: 'Festive Christmas meal and networking for women business owners in Leeds. Book via Bookwhen.',
    priceLabel: 'See Bookwhen',
    bookingUrl: 'https://bookwhen.com/connectwomeninbiz',
    imageUrl: CWIB_IMG,
    sourceId: `${SOURCE_PREFIX}:cwib-leeds-xmas:2026-12-10`,
  },
  {
    organiserKey: 'connectWomen',
    title: 'Elevate – Festive Edition',
    titleMatch: 'Elevate- Festive',
    eventType: 'Masterclass',
    date: '2026-12-16T09:30:00',
    endDate: '2026-12-16T13:00:00',
    venue: 'The Northorpe Barn',
    city: 'Mirfield',
    postcode: 'WF14 0QL',
    description:
      'Elevate festive business growth and networking for purpose-driven female founders. Book via Bookwhen / Eventbrite.',
    priceLabel: 'See Bookwhen',
    bookingUrl: 'https://bookwhen.com/connectwomeninbiz',
    imageUrl: CWIB_IMG,
    sourceId: `${SOURCE_PREFIX}:cwib-elevate:2026-12-16`,
  },
  {
    organiserKey: 'connectWomen',
    title: 'Relaxed business networking morning for women, Morley',
    titleMatch: 'Relaxed business networking morning for women, Morley',
    eventType: 'Meeting',
    date: '2027-01-11T10:00:00',
    endDate: '2027-01-11T12:00:00',
    venue: 'Morley',
    city: 'Leeds',
    postcode: 'LS27 8JR',
    description:
      'Relaxed morning networking for women business owners with Connect Women in Biz. Book via Bookwhen.',
    priceLabel: 'See Bookwhen',
    bookingUrl: 'https://bookwhen.com/connectwomeninbiz',
    imageUrl: CWIB_IMG,
    sourceId: `${SOURCE_PREFIX}:cwib-morley:2027-01-11`,
  },
  {
    organiserKey: 'connectWomen',
    title: 'Connect Women in Biz January Networking, Wakefield',
    titleMatch: 'January Relaxed Business Networking, Wakefield',
    eventType: 'Meeting',
    date: '2027-01-21T19:30:00',
    endDate: '2027-01-21T21:30:00',
    venue: 'Wakefield',
    city: 'Wakefield',
    postcode: 'WF1 1XE',
    description: 'Relaxed evening networking for women business owners in Wakefield. Book via Eventbrite.',
    priceLabel: 'See Eventbrite',
    bookingUrl: 'https://www.eventbrite.com/o/connect-women-in-biz-89535651813',
    imageUrl: CWIB_IMG,
    sourceId: `${SOURCE_PREFIX}:cwib-wakefield:2027-01-21`,
  },
  {
    organiserKey: 'connectWomen',
    title: "Galentine's Small Biz Market & Networking",
    titleMatch: "Galentine's Small Biz Market",
    eventType: 'Meeting',
    date: '2027-02-13T10:00:00',
    endDate: '2027-02-13T14:00:00',
    venue: 'Thermomix Yorkshire & North East',
    city: 'Yorkshire',
    postcode: 'LS1 1BA',
    description:
      "Galentine's small business market and networking for women founders. Free / optional lunch — book via Bookwhen.",
    priceLabel: 'Free',
    bookingUrl: 'https://bookwhen.com/connectwomeninbiz',
    imageUrl: CWIB_IMG,
    sourceId: `${SOURCE_PREFIX}:cwib-galentines:2027-02-13`,
  },
];

async function enrichGeo(spec) {
  const derived = deriveLocationFields({
    venue: spec.venue,
    addressLine1: spec.addressLine1,
    city: spec.city,
    postcode: spec.postcode,
  });
  const outcode = parseOutcode(spec.postcode) || derived.outcode;
  const regionSlug = resolveRegionSlug({ postcode: spec.postcode, city: spec.city, outcode });
  let lat = null;
  let lng = null;
  if (spec.postcode) {
    try {
      const g = await geocodeUkPostcode(spec.postcode);
      if (g) {
        lat = g.latitude;
        lng = g.longitude;
      }
    } catch (_) {
      /* ignore */
    }
  }
  return {
    venue: spec.venue || derived.venue,
    addressLine1: spec.addressLine1 || derived.addressLine1,
    city: spec.city || derived.city,
    postcode: spec.postcode || derived.postcode,
    outcode,
    regionSlug,
    location: derived.location || spec.city,
    lat,
    lng,
  };
}

async function applyLinkOut(sb, eventId, spec) {
  const url = normalizeExternalBookingUrl(spec.bookingUrl);
  const priceLabel = normalizeExternalPriceLabel(spec.priceLabel);
  const { error } = await sb
    .from('events')
    .update({
      checkout_mode: CHECKOUT_LINK_OUT,
      external_booking_url: url,
      external_price_label: priceLabel,
      ticket_sales_enabled: true,
    })
    .eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
  else console.log(`  · Link Out: ${priceLabel}`);
}

async function publishOne(sb, spec) {
  const organiserId = ORGS[spec.organiserKey];
  if (!organiserId) throw new Error('Unknown organiserKey ' + spec.organiserKey);

  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log(`  · skip (already listed): ${spec.title} (${String(spec.date).slice(0, 10)})`);
    if (APPLY && plan.existingRows[0]) await applyLinkOut(sb, plan.existingRows[0].id, spec);
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec);
  const description = [spec.description, 'Book / details: ' + spec.bookingUrl].filter(Boolean).join('\n\n');
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: 'In person',
    listingStatus: 'published',
    description,
    venue: geo.venue,
    addressLine1: geo.addressLine1,
    city: geo.city,
    postcode: geo.postcode,
    attendanceMode: 'tickets',
  };
  if (spec.imageUrl) base.photoUrl = spec.imageUrl;

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: [${spec.organiserKey}] ${spec.title} | ${spec.date} | ${spec.priceLabel}`
    );
    return null;
  }

  const seriesGroupId =
    plan.seriesGroupId || resolveSeriesGroupId(null, toCreate.length + plan.existingRows.length);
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
    const result = await createEventsForOccurrences(
      { ...base, seriesGroupId },
      toCreate,
      seriesGroupId,
      plan.existingRows[0] ? plan.existingRows[0].id : null
    );
    events = result.events;
  }

  const patch = {
    city: geo.city,
    postcode: geo.postcode || null,
    outcode: geo.outcode || null,
    venue: geo.venue || null,
    address: geo.addressLine1 || null,
    location_label: geo.location || geo.city,
    region_slug: geo.regionSlug || null,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    airtable_id: spec.sourceId,
  };
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;
  if (spec.imageUrl) patch.image_url = eventImageDbValue(spec.imageUrl);

  for (const ev of events) {
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(sb, ev.id, spec);
  }

  console.log(`  · published ${events.length} date(s): ${spec.title}`);
  return events[0];
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  const orgIds = [...new Set(EVENTS.map((e) => ORGS[e.organiserKey]))];
  const { data: orgs, error } = await sb
    .from('organisers')
    .select('id, name, listing_status')
    .in('id', orgIds);
  if (error) throw new Error(error.message);
  const byId = new Map((orgs || []).map((o) => [o.id, o]));
  for (const id of orgIds) {
    const org = byId.get(id);
    if (!org) {
      console.error('Organiser not found', id);
      process.exit(1);
    }
    console.log(`  · ${org.name} (${org.listing_status})`);
  }

  console.log(`\nWave 4: ${EVENTS.length} events.\n`);
  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }
  console.log(APPLY ? 'Done.' : 'Re-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
