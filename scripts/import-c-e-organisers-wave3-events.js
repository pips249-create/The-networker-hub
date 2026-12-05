#!/usr/bin/env node
/**
 * Wave 3: C4DI, Canary Wharf Female Entrepreneurs, EAGB, ESG Network,
 * CRS Editorial Leeds Netwalk.
 *
 * Usage:
 *   node scripts/import-c-e-organisers-wave3-events.js
 *   node scripts/import-c-e-organisers-wave3-events.js --apply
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
const SOURCE_PREFIX = 'c-e-wave3';

const ORGS = {
  c4di: 'b19cd710-e621-4372-a899-28c64d58d392',
  cwfe: '1546bc28-287b-449b-949e-b47aa2cad65f',
  eagb: '1ab89b27-ccc2-4a50-b968-ad3f0b7f2407',
  esg: '81299cb7-4bba-44fd-a434-b70168f30999',
  crs: 'dabe87d4-b16f-42ca-a53f-4a8d33b95ae2',
};

const C4DI_WS =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%252F1196589693%252F184043811220%252F1%252Foriginal.20261026-122641?w=940&auto=format%2Ccompress&q=75';
const C4DI_P2P =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%252F1198396404%252F184043811220%252F1%252Foriginal.20261120-152039?w=940&auto=format%2Ccompress&q=75';
const CWFE_IMG =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1197642383%2F1986878931213%2F1%2Foriginal.20261110-001633?w=940&auto=format%2Ccompress&q=75';
const EAGB_IMG = 'https://eagb.org.uk/wp-content/uploads/2026/03/Home_alt2.png';
const ESG_IMG =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1185376960%2F27591438487%2F1%2Foriginal.20260525-180449?w=940&auto=format%2Ccompress&q=75';
const CRS_IMG = 'https://www.crseditorial.co.uk/wp-content/uploads/2024/11/The-Mansion-Roundhay-Park-scaled.jpg';

/** @type {Array<Record<string, string>>} */
const EVENTS = [
  // —— C4DI ——
  {
    organiserKey: 'c4di',
    title: 'End of Year Business Improvement Workshop',
    titleMatch: 'End of Year Business Improvement',
    eventType: 'Workshop',
    date: '2026-12-09T08:30:00',
    endDate: '2026-12-09T10:00:00',
    venue: 'C4DI',
    addressLine1: '31-38 Queen Street',
    city: 'Hull',
    postcode: 'HU1 1UU',
    description:
      'Fast-paced 90-minute workshop with expert-led Business Improvement Stations covering marketing, finance, AI, business development and more. Book via Eventbrite.',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/end-of-year-business-improvement-workshop-tickets-2003821257322',
    imageUrl: C4DI_WS,
    sourceId: `${SOURCE_PREFIX}:c4di-eoy:2026-12-09`,
  },
  {
    organiserKey: 'c4di',
    title: 'Port to Port FOUR | Hull',
    titleMatch: 'Port to Port FOUR',
    eventType: 'Conference',
    date: '2027-03-04T08:00:00',
    endDate: '2027-03-04T11:00:00',
    venue: 'C4DI',
    addressLine1: '31-38 Queen Street',
    city: 'Hull',
    postcode: 'HU1 1UU',
    description:
      "The Humber's trade, innovation and international forum — regional, innovation and international panels. Brought to you by C4DI, Hull and Humber Chamber of Commerce and the University of Hull. Free registration.",
    priceLabel: 'Free',
    bookingUrl: 'https://www.eventbrite.co.uk/e/port-to-port-four-hull-tickets-2004942420752',
    imageUrl: C4DI_P2P,
    sourceId: `${SOURCE_PREFIX}:c4di-p2p:2027-03-04`,
  },

  // —— Canary Wharf Female Entrepreneurs ——
  {
    organiserKey: 'cwfe',
    title: 'CW Female Entrepreneurs Christmas Party 2026',
    titleMatch: 'CW Female Entrepreneurs Christmas',
    eventType: 'Meeting',
    date: '2026-12-11T18:00:00',
    endDate: '2026-12-11T22:00:00',
    venue: 'The Common Room, Republic',
    addressLine1: 'Export Building, 1 Clove Crescent',
    city: 'London',
    postcode: 'E14 2BA',
    description:
      'Festive celebration for female entrepreneurs, freelancers and business owners — panel talk, pop-up stalls, raffle and networking at Republic London. Tickets via Eventbrite.',
    priceLabel: '£12.99',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/cw-female-entrepreneurs-christmas-party-2026-connect-celebrate-grow-tickets-2003375923316',
    imageUrl: CWFE_IMG,
    sourceId: `${SOURCE_PREFIX}:cwfe-xmas:2026-12-11`,
  },

  // —— EAGB ——
  {
    organiserKey: 'eagb',
    title: 'EAGB Christmas Event – Covent Garden',
    titleMatch: 'EAGB Christmas',
    eventType: 'Meeting',
    date: '2026-12-10T12:00:00',
    endDate: '2026-12-10T15:00:00',
    venue: '3 Henrietta Street',
    addressLine1: '3 Henrietta Street, Covent Garden',
    city: 'London',
    postcode: 'WC2E 8PS',
    description:
      'EAGB Christmas networking meeting for guests and members. Guest visit pricing listed on the EAGB book-a-visit page.',
    priceLabel: '£120',
    bookingUrl: 'https://eagb.org.uk/book-a-visit/',
    imageUrl: EAGB_IMG,
    sourceId: `${SOURCE_PREFIX}:eagb-xmas:2026-12-10`,
  },
  {
    organiserKey: 'eagb',
    title: 'EAGB Meeting – Innholders Hall',
    titleMatch: 'EAGB Meeting – Innholders',
    eventType: 'Meeting',
    date: '2027-01-14T12:00:00',
    endDate: '2027-01-14T15:00:00',
    venue: 'Innholders Hall',
    addressLine1: '30 College Street',
    city: 'London',
    postcode: 'EC4R 2RH',
    description:
      'EAGB monthly networking meeting at Innholders Hall. Guest visit pricing listed on the EAGB book-a-visit page.',
    priceLabel: '£160',
    bookingUrl: 'https://eagb.org.uk/book-a-visit/',
    imageUrl: EAGB_IMG,
    sourceId: `${SOURCE_PREFIX}:eagb:2027-01-14`,
  },
  {
    organiserKey: 'eagb',
    title: 'EAGB Meeting – Innholders Hall',
    titleMatch: 'EAGB Meeting – Innholders',
    eventType: 'Meeting',
    date: '2027-02-11T12:00:00',
    endDate: '2027-02-11T15:00:00',
    venue: 'Innholders Hall',
    addressLine1: '30 College Street',
    city: 'London',
    postcode: 'EC4R 2RH',
    description:
      'EAGB monthly networking meeting at Innholders Hall. Guest visit pricing listed on the EAGB book-a-visit page.',
    priceLabel: '£160',
    bookingUrl: 'https://eagb.org.uk/book-a-visit/',
    imageUrl: EAGB_IMG,
    sourceId: `${SOURCE_PREFIX}:eagb:2027-02-11`,
  },

  // —— ESG Network ——
  {
    organiserKey: 'esg',
    title: 'London ESG Network Xmas – Burlington Arms',
    titleMatch: 'ESG Network Xmas',
    eventType: 'Meeting',
    date: '2026-12-08T18:00:00',
    endDate: '2026-12-08T20:30:00',
    venue: 'The Burlington Arms',
    city: 'London',
    postcode: 'W1S 2JL',
    description:
      'ESG sector Christmas networking reception — drinks, food buffet and attendee sheet. No speeches or membership required. Book via Eventbrite.',
    priceLabel: 'From £33.15',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/london-esg-network-xmas-at-the-burlington-arms-make-esg-connections-tickets-1998875993906',
    imageUrl: ESG_IMG,
    sourceId: `${SOURCE_PREFIX}:esg-xmas:2026-12-08`,
  },
  {
    organiserKey: 'esg',
    title: 'ESG January Mayfair Networking Breakfast',
    titleMatch: 'ESG January Mayfair London Networking Breakfast',
    eventType: 'Meeting',
    date: '2027-01-07T08:00:00',
    endDate: '2027-01-07T10:00:00',
    venue: 'Bonds Of Mayfair',
    addressLine1: '11 Dering Street',
    city: 'London',
    postcode: 'W1S 1AR',
    description:
      'ESG Network breakfast networking at Bonds of Mayfair — full breakfast buffet, drinks and attendee sheet. Book via Eventbrite.',
    priceLabel: 'See Eventbrite',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/esg-january-mayfair-london-networking-breakfast-make-esg-connections-tickets-1999486101755',
    imageUrl: ESG_IMG,
    sourceId: `${SOURCE_PREFIX}:esg-bfast:2027-01-07`,
  },
  {
    organiserKey: 'esg',
    title: 'London ESG January Mayfair Networking Lunch',
    titleMatch: 'ESG January Mayfair Networking Lunch',
    eventType: 'Meeting',
    date: '2027-01-13T12:30:00',
    endDate: '2027-01-13T14:30:00',
    venue: "Jak's Mayfair",
    addressLine1: '43 South Molton Street',
    city: 'London',
    postcode: 'W1K 5RS',
    description:
      "ESG Network lunch networking at Jak's Mayfair — lunch buffet, a drink and attendee sheet. Book via Eventbrite.",
    priceLabel: 'See Eventbrite',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/london-esg-january-mayfair-networking-lunch-make-esg-connections-tickets-1999681290570',
    imageUrl: ESG_IMG,
    sourceId: `${SOURCE_PREFIX}:esg-lunch:2027-01-13`,
  },
  {
    organiserKey: 'esg',
    title: 'London ESG January St James Networking Reception',
    titleMatch: 'ESG January St.James',
    eventType: 'Meeting',
    date: '2027-01-26T18:00:00',
    endDate: '2027-01-26T20:30:00',
    venue: "Davy's at St James'",
    addressLine1: 'Pall Mall',
    city: 'London',
    postcode: 'SW1Y 6QY',
    description:
      "ESG Network evening reception at Davy's at St James' — two drinks, food buffet and attendee sheet. Book via Eventbrite.",
    priceLabel: 'See Eventbrite',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/london-esg-january-stjames-networking-reception-make-esg-connections-tickets-2000007446110',
    imageUrl: ESG_IMG,
    sourceId: `${SOURCE_PREFIX}:esg-stjames:2027-01-26`,
  },
  {
    organiserKey: 'esg',
    title: 'ESG February Mayfair Networking Lunch',
    titleMatch: 'ESG February Mayfair London Networking Lunch',
    eventType: 'Meeting',
    date: '2027-02-03T12:30:00',
    endDate: '2027-02-03T14:30:00',
    venue: 'Bonds Of Mayfair',
    addressLine1: '11 Dering Street',
    city: 'London',
    postcode: 'W1S 1AR',
    description: 'ESG Network February lunch networking at Bonds of Mayfair. Book via Eventbrite.',
    priceLabel: 'See Eventbrite',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/esg-february-mayfair-london-networking-lunch-make-esg-connections-tickets-2000141988530',
    imageUrl: ESG_IMG,
    sourceId: `${SOURCE_PREFIX}:esg-lunch:2027-02-03`,
  },
  {
    organiserKey: 'esg',
    title: 'London ESG Network February Reception at the Gherkin',
    titleMatch: 'ESG Network February Reception At The Gherkin',
    eventType: 'Meeting',
    date: '2027-02-16T18:00:00',
    endDate: '2027-02-16T20:30:00',
    venue: 'The Sterling in the Gherkin',
    addressLine1: '30 St Mary Axe',
    city: 'London',
    postcode: 'EC3A 8BF',
    description: 'ESG Network evening reception at The Sterling in the Gherkin. Book via Eventbrite.',
    priceLabel: 'See Eventbrite',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/london-esg-network-february-reception-at-the-gherkin-make-esg-connections-tickets-2000394909022',
    imageUrl: ESG_IMG,
    sourceId: `${SOURCE_PREFIX}:esg-gherkin:2027-02-16`,
  },
  {
    organiserKey: 'esg',
    title: 'London ESG February City of London Networking Breakfast',
    titleMatch: 'ESG February City of London Networking Breakfast',
    eventType: 'Meeting',
    date: '2027-02-25T08:00:00',
    endDate: '2027-02-25T10:00:00',
    venue: 'Polo Bar',
    city: 'London',
    postcode: 'EC2M 7PY',
    description: 'ESG Network City breakfast networking. Book via Eventbrite.',
    priceLabel: 'See Eventbrite',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/london-esg-february-city-of-london-networking-breakfast-tickets-2000709186033',
    imageUrl: ESG_IMG,
    sourceId: `${SOURCE_PREFIX}:esg-bfast:2027-02-25`,
  },
  {
    organiserKey: 'esg',
    title: 'London ESG March St James Networking Reception',
    titleMatch: 'ESG March St.James',
    eventType: 'Meeting',
    date: '2027-03-09T18:00:00',
    endDate: '2027-03-09T20:30:00',
    venue: "Davy's at St James'",
    addressLine1: 'Pall Mall',
    city: 'London',
    postcode: 'SW1Y 6QY',
    description: "ESG Network March evening reception at Davy's at St James'. Book via Eventbrite.",
    priceLabel: 'See Eventbrite',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/london-esg-march-stjames-networking-reception-make-esg-connections-tickets-2001050597203',
    imageUrl: ESG_IMG,
    sourceId: `${SOURCE_PREFIX}:esg-stjames:2027-03-09`,
  },
  {
    organiserKey: 'esg',
    title: 'ESG March Mayfair Networking Breakfast',
    titleMatch: 'ESG March Mayfair London Networking Breakfast',
    eventType: 'Meeting',
    date: '2027-03-18T08:00:00',
    endDate: '2027-03-18T10:00:00',
    venue: 'Bonds Of Mayfair',
    addressLine1: '11 Dering Street',
    city: 'London',
    postcode: 'W1S 1AR',
    description: 'ESG Network March breakfast at Bonds of Mayfair. Book via Eventbrite.',
    priceLabel: 'See Eventbrite',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/esg-march-mayfair-london-networking-breakfast-make-esg-connections-tickets-2001188316124',
    imageUrl: ESG_IMG,
    sourceId: `${SOURCE_PREFIX}:esg-bfast:2027-03-18`,
  },
  {
    organiserKey: 'esg',
    title: 'ESG March The City Networking Lunch',
    titleMatch: 'ESG March The City London Networking Lunch',
    eventType: 'Meeting',
    date: '2027-03-24T12:30:00',
    endDate: '2027-03-24T14:30:00',
    venue: 'The Refinery Citypoint',
    city: 'London',
    postcode: 'EC2Y 9AE',
    description: 'ESG Network March City lunch networking at The Refinery Citypoint. Book via Eventbrite.',
    priceLabel: 'See Eventbrite',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/esg-march-the-city-london-networking-lunch-make-esg-connections-tickets-2001390809788',
    imageUrl: ESG_IMG,
    sourceId: `${SOURCE_PREFIX}:esg-lunch:2027-03-24`,
  },
  {
    organiserKey: 'esg',
    title: 'London ESG Network March Reception at the Gherkin',
    titleMatch: 'ESG Network March Reception At The Gherkin',
    eventType: 'Meeting',
    date: '2027-03-30T18:00:00',
    endDate: '2027-03-30T20:30:00',
    venue: 'The Sterling in the Gherkin',
    addressLine1: '30 St Mary Axe',
    city: 'London',
    postcode: 'EC3A 8BF',
    description: 'ESG Network March evening reception at The Sterling in the Gherkin. Book via Eventbrite.',
    priceLabel: 'See Eventbrite',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/london-esg-network-march-reception-at-the-gherkin-make-esg-connections-tickets-2001578356746',
    imageUrl: ESG_IMG,
    sourceId: `${SOURCE_PREFIX}:esg-gherkin:2027-03-30`,
  },

  // —— CRS Editorial Leeds Netwalk ——
  {
    organiserKey: 'crs',
    title: 'CRS Editorial Leeds Netwalk – Roundhay Park',
    titleMatch: 'CRS Editorial Leeds Netwalk',
    eventType: 'Meeting',
    date: '2026-12-08T11:00:00',
    endDate: '2026-12-08T12:30:00',
    venue: 'The Mansion, Roundhay Park',
    city: 'Leeds',
    postcode: 'LS8 2LJ',
    description:
      'Open netwalk meeting outside The Mansion in Roundhay Park, Leeds. Details and dates published by CRS Editorial — contact Craig to join.',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.crseditorial.co.uk/walk-this-way-netwalking-with-crs-editorial-in-2026/',
    imageUrl: CRS_IMG,
    sourceId: `${SOURCE_PREFIX}:crs-netwalk:2026-12-08`,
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

  console.log(`\nWave 3: ${EVENTS.length} events.\n`);
  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }
  console.log(APPLY ? 'Done.' : 'Re-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
