#!/usr/bin/env node
/**
 * Wave 5: EEL, Effective Business Network, Elevating Business, Enterprise Works,
 * Entrepreneurs Circle, Essex Business Partnerships, everywoman.
 *
 * Usage:
 *   node scripts/import-c-e-organisers-wave5-events.js --apply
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
const SOURCE_PREFIX = 'c-e-wave5';

const ORGS = {
  eel: '20f965a2-800e-4535-83cd-43369544fd47',
  ebn: '96c5471e-d01a-452f-8d1b-2f7539e93fe0',
  elevating: 'b3f01587-1ee9-48ec-9c1c-739331836b7b',
  enterpriseWorks: 'd831ac4a-4bd9-4fe0-a9c7-ce818467cb88',
  entrepreneursCircle: '0adde8e3-a3ce-4858-9e1a-0fd5a8097ae9',
  essexBp: '48c828c6-074f-45f0-961a-c96649dc91c9',
  everyWoman: 'daf99e01-c117-4526-abda-48f80859b16f',
};

const EBN_IMG = 'https://assets.cdn.filesafe.space/gMgzf6Y2tDzkF5uJXRY5/media/698068b31f68d151dd003996.svg';
const ELEV_IMG = 'https://crm.elevatingbusiness.co.uk/uploads/events/event-20261119-133943-889575ce.jpg';
const EW_IMG =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1196589693%2F184043811220%2F1%2Foriginal.20261026-122641?w=940&auto=format%2Ccompress&q=75';
const EC_IMG = 'https://nationalentrepreneursconvention.co.uk/img/27/fb-image.jpg';
const EBP_IMG = 'https://essexbusinesspartnerships.org.uk/wp-content/uploads/ebp-logo.png';
const EWOM_IMG =
  'https://allbrighteverywoman.com/tech-forum/wp-content/uploads/sites/44/2026/04/ABEW-Tech-Forum-624x208.png';
const EEL_IMG = 'https://eelassociation.com/wp-content/uploads/2024/01/seo-eel.jpeg';

/** @type {Array<Record<string, string>>} */
const EVENTS = [
  // —— EEL ——
  {
    organiserKey: 'eel',
    title: 'IPL Christmas Meet & Gathering – Southall 2026',
    titleMatch: 'IPL Christmas Meet',
    eventType: 'Meeting',
    date: '2026-12-12T19:00:00',
    endDate: '2026-12-12T23:00:00',
    venue: 'Parkside Yards @ The Green Quarter',
    addressLine1: '1 Seva Drive',
    city: 'Southall',
    postcode: 'UB1 1GH',
    description: 'EEL / IPL Christmas meet and gathering in Southall. Book via Eventbrite.',
    priceLabel: 'From £1.66',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/ipl-christmas-meet-gathering-southall-2026-tickets-2004946374578',
    imageUrl: EEL_IMG,
    sourceId: `${SOURCE_PREFIX}:eel-southall:2026-12-12`,
  },
  {
    organiserKey: 'eel',
    title: 'IPL Christmas Party in the City 2026',
    titleMatch: 'IPL Christmas Party in the City',
    eventType: 'Meeting',
    date: '2026-12-18T19:00:00',
    endDate: '2026-12-19T00:30:00',
    venue: 'The 1 Bar',
    addressLine1: '18 Appold Street',
    city: 'London',
    postcode: 'EC2A 2AS',
    description: 'EEL / IPL Christmas party in the City. Book via Eventbrite.',
    priceLabel: 'See Eventbrite',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/ipl-christmas-party-in-the-city-2026-tickets-2005093134541',
    imageUrl: EEL_IMG,
    sourceId: `${SOURCE_PREFIX}:eel-city:2026-12-18`,
  },

  // —— Effective Business Network ——
  {
    organiserKey: 'ebn',
    title: 'Braintree Breakfast Networking',
    titleMatch: 'Braintree Breakfast Networking',
    eventType: 'Meeting',
    date: '2026-12-09T07:00:00',
    endDate: '2026-12-09T09:00:00',
    venue: 'The White Hart',
    addressLine1: 'Bocking End',
    city: 'Braintree',
    postcode: 'CM7 9AB',
    description: 'Effective Business Network breakfast meeting for business owners and professionals. Guest places via Eventbrite.',
    priceLabel: 'From £20',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/braintree-breakfast-networking-for-business-owners-professionals-tickets-1126798989109',
    imageUrl: EBN_IMG,
    sourceId: `${SOURCE_PREFIX}:ebn-braintree:2026-12-09`,
  },
  {
    organiserKey: 'ebn',
    title: 'Chelmsford Breakfast Networking',
    titleMatch: 'Chelmsford Breakfast Networking',
    eventType: 'Meeting',
    date: '2026-12-11T07:00:00',
    endDate: '2026-12-11T09:00:00',
    venue: 'Pontlands Park Hotel',
    addressLine1: 'West Hanningfield Road, Great Baddow',
    city: 'Chelmsford',
    postcode: 'CM2 8HR',
    description: 'Effective Business Network Chelmsford breakfast networking. Guest places via Eventbrite.',
    priceLabel: 'From £20',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/chelmsford-business-networking-events-for-business-owners-professionals-tickets-1126812128409',
    imageUrl: EBN_IMG,
    sourceId: `${SOURCE_PREFIX}:ebn-chelmsford:2026-12-11`,
  },
  {
    organiserKey: 'ebn',
    title: 'Long Melford Breakfast Networking',
    titleMatch: 'Long Melford Breakfast Networking',
    eventType: 'Meeting',
    date: '2026-12-16T08:00:00',
    endDate: '2026-12-16T10:00:00',
    venue: 'The Crown Inn',
    addressLine1: 'Hall Street',
    city: 'Long Melford',
    postcode: 'CO10 9JL',
    description: 'Effective Business Network Long Melford breakfast networking. Guest places via Eventbrite.',
    priceLabel: '£20',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/long-melford-networking-events-for-business-owners-professionals-tickets-1580444755809',
    imageUrl: EBN_IMG,
    sourceId: `${SOURCE_PREFIX}:ebn-longmelford:2026-12-16`,
  },
  {
    organiserKey: 'ebn',
    title: 'Brentwood Breakfast Networking',
    titleMatch: 'Brentwood Breakfast Networking',
    eventType: 'Meeting',
    date: '2026-12-17T08:00:00',
    endDate: '2026-12-17T10:00:00',
    venue: 'Toby Carvery The Artichoke',
    addressLine1: 'Shenfield Common',
    city: 'Brentwood',
    postcode: 'CM15 8DZ',
    description: 'Effective Business Network Brentwood breakfast networking. Guest places via Eventbrite.',
    priceLabel: 'From £20',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/brentwood-breakfast-networking-events-for-business-owners-professionals-tickets-1126784024349',
    imageUrl: EBN_IMG,
    sourceId: `${SOURCE_PREFIX}:ebn-brentwood:2026-12-17`,
  },

  // —— Elevating Business ——
  {
    organiserKey: 'elevating',
    title: 'Christmas Special! Elevating Business Networking',
    titleMatch: 'Christmas Special! Elevating Business',
    eventType: 'Meeting',
    date: '2026-12-09T09:00:00',
    endDate: '2026-12-09T11:00:00',
    venue: 'Gilston & Eastwick Village Hall',
    addressLine1: 'Pye Corner, Gilston',
    city: 'Harlow',
    postcode: 'CM20 2RB',
    description: 'Elevating Business Christmas special breakfast networking. Book via Elevating Business.',
    priceLabel: '£10',
    bookingUrl: 'https://elevatingbusiness.co.uk/event/elevating-business-9th-december-2026/',
    imageUrl: ELEV_IMG,
    sourceId: `${SOURCE_PREFIX}:elevating:2026-12-09`,
  },

  // —— Enterprise Works ——
  {
    organiserKey: 'enterpriseWorks',
    title: 'Meaningful Business Event: Think Global, Act Local, Be Meaningful',
    titleMatch: 'Meaningful Business Event',
    eventType: 'Workshop',
    date: '2026-12-08T09:30:00',
    endDate: '2026-12-08T13:00:00',
    venue: 'The Priory Street Centre',
    addressLine1: '15 Priory Street',
    city: 'York',
    postcode: 'YO1 6ET',
    description:
      'University of York Enterprise Works Meaningful Business Network event. Free registration via Eventbrite.',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/meaningful-business-event-think-global-act-local-be-meaningful-tickets-2003655275867',
    imageUrl: EW_IMG,
    sourceId: `${SOURCE_PREFIX}:ew-meaningful:2026-12-08`,
  },

  // —— Entrepreneurs Circle ——
  {
    organiserKey: 'entrepreneursCircle',
    title: 'The National Entrepreneurs Convention 2027',
    titleMatch: 'National Entrepreneurs Convention 2027',
    eventType: 'Conference',
    date: '2027-09-06T09:00:00',
    endDate: '2027-09-07T17:00:00',
    venue: 'ICC Birmingham',
    addressLine1: '8 Centenary Square',
    city: 'Birmingham',
    postcode: 'B1 2EA',
    description:
      'Entrepreneurs Circle flagship National Entrepreneurs Convention — two-day conference at the ICC Birmingham. Tickets from the official NEC site.',
    priceLabel: 'From £499 + VAT',
    bookingUrl: 'https://nationalentrepreneursconvention.co.uk/tickets/',
    imageUrl: EC_IMG,
    sourceId: `${SOURCE_PREFIX}:nec:2027-09-06`,
  },

  // —— Essex Business Partnerships ——
  {
    organiserKey: 'essexBp',
    title: 'Chelmsford Construction Networking',
    titleMatch: 'Chelmsford Construction',
    eventType: 'Meeting',
    date: '2026-12-08T17:00:00',
    endDate: '2026-12-08T19:00:00',
    venue: 'Thirst Drinks Syndicate',
    addressLine1: '23 Viaduct Road',
    city: 'Chelmsford',
    postcode: 'CM1 1TS',
    description: 'Essex Business Partnerships construction networking in Chelmsford. Book via Humanitix.',
    priceLabel: 'See Humanitix',
    bookingUrl: 'https://events.humanitix.com/chelmsford-construction-winter-jan-apr-and-oct-dec',
    imageUrl: EBP_IMG,
    sourceId: `${SOURCE_PREFIX}:ebp-chelmsford:2026-12-08`,
  },
  {
    organiserKey: 'essexBp',
    title: 'Upminster – Supporting Women in Business',
    titleMatch: 'Upminster - Supporting Women',
    eventType: 'Meeting',
    date: '2026-12-14T10:00:00',
    endDate: '2026-12-14T12:00:00',
    venue: 'Upminster Court',
    addressLine1: '133 Hall Lane',
    city: 'Upminster',
    postcode: 'RM14 1AL',
    description: 'Essex Business Partnerships Supporting Women in Business networking in Upminster. Book via Humanitix.',
    priceLabel: 'See Humanitix',
    bookingUrl: 'https://events.humanitix.com/upminster-supporting-women-in-business',
    imageUrl: EBP_IMG,
    sourceId: `${SOURCE_PREFIX}:ebp-upminster:2026-12-14`,
  },
  {
    organiserKey: 'essexBp',
    title: 'Ingatestone – Supporting Women in Business',
    titleMatch: 'Ingatestone - Supporting Women',
    eventType: 'Meeting',
    date: '2027-01-05T10:00:00',
    endDate: '2027-01-05T12:00:00',
    venue: 'The Lounge Wine Bar',
    city: 'Ingatestone',
    postcode: 'CM4 0AT',
    description: 'Essex Business Partnerships Supporting Women in Business networking in Ingatestone. Book via Humanitix.',
    priceLabel: 'See Humanitix',
    bookingUrl: 'https://events.humanitix.com/host/essex-business-partnerships',
    imageUrl: EBP_IMG,
    sourceId: `${SOURCE_PREFIX}:ebp-ingatestone:2027-01-05`,
  },
  {
    organiserKey: 'essexBp',
    title: 'Southend Construction Networking',
    titleMatch: 'Southend Construction',
    eventType: 'Meeting',
    date: '2027-01-05T16:30:00',
    endDate: '2027-01-05T18:30:00',
    venue: 'Black Box Brewery',
    addressLine1: '18-19 Aviation Way',
    city: 'Southend-on-Sea',
    postcode: 'SS2 6UN',
    description: 'Essex Business Partnerships Southend construction networking. Book via Humanitix.',
    priceLabel: 'See Humanitix',
    bookingUrl: 'https://events.humanitix.com/southend-construction',
    imageUrl: EBP_IMG,
    sourceId: `${SOURCE_PREFIX}:ebp-southend:2027-01-05`,
  },
  {
    organiserKey: 'essexBp',
    title: 'Harlow Lunch Networking',
    titleMatch: 'Harlow Lunch Networking',
    eventType: 'Meeting',
    date: '2027-01-21T12:00:00',
    endDate: '2027-01-21T14:00:00',
    venue: 'The Social Club, Harlow Innovation Park',
    addressLine1: 'Newhall Way',
    city: 'Harlow',
    postcode: 'CM17 9TX',
    description: 'Essex Business Partnerships Harlow lunch networking. Book via Humanitix.',
    priceLabel: 'See Humanitix',
    bookingUrl: 'https://events.humanitix.com/harlow-lunch',
    imageUrl: EBP_IMG,
    sourceId: `${SOURCE_PREFIX}:ebp-harlow:2027-01-21`,
  },
  {
    organiserKey: 'essexBp',
    title: 'Southend – Supporting Women in Business',
    titleMatch: 'Southend - Supporting Women',
    eventType: 'Meeting',
    date: '2027-01-26T10:00:00',
    endDate: '2027-01-26T12:00:00',
    venue: 'Bits on the Side',
    city: 'Leigh-on-Sea',
    postcode: 'SS9 2RJ',
    description: 'Essex Business Partnerships Supporting Women in Business networking in Southend/Leigh. Book via Humanitix.',
    priceLabel: 'See Humanitix',
    bookingUrl: 'https://events.humanitix.com/host/essex-business-partnerships',
    imageUrl: EBP_IMG,
    sourceId: `${SOURCE_PREFIX}:ebp-southend-swib:2027-01-26`,
  },

  // —— everywoman ——
  {
    organiserKey: 'everyWoman',
    title: 'AllBright everywoman Tech Forum 2027',
    titleMatch: 'AllBright everywoman Tech Forum',
    eventType: 'Conference',
    date: '2027-05-06T09:00:00',
    endDate: '2027-05-06T17:00:00',
    venue: '22 Park Lane',
    addressLine1: '22 Park Lane',
    city: 'London',
    postcode: 'W1K 1BE',
    description: 'AllBright everywoman Tech Forum 2027. Registration details on the official Tech Forum site.',
    priceLabel: 'See allbrighteverywoman.com',
    bookingUrl: 'https://allbrighteverywoman.com/tech-forum/',
    imageUrl: EWOM_IMG,
    sourceId: `${SOURCE_PREFIX}:ewom-tech:2027-05-06`,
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

  console.log(`\nWave 5: ${EVENTS.length} events.\n`);
  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }
  console.log(APPLY ? 'Done.' : 'Re-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
