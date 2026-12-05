#!/usr/bin/env node
/**
 * Seed upcoming events for organisers from the directory batch:
 * Coaching 360, Collaborate Aylesbury, Colony Networking.
 *
 * Skipped (no dated public tickets / already listed):
 * CoastalNet (7), Coco (6), Collaboration Global (12), Coffee Work Sleep (1),
 * Cobra Club (monthly online, no public dated tickets), CoLab, Coleman Training,
 * Colleagues on tap (weekly virtual £5.50 but calendar not dated), duplicate
 * Colony Networking row 548bc6b0… (events go on slug colony-networking).
 *
 * Usage:
 *   node scripts/import-coaching360-colony-batch-events.js            # dry-run
 *   node scripts/import-coaching360-colony-batch-events.js --apply    # write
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
const SOURCE_PREFIX = 'coaching360-colony-batch';

const ORGS = {
  coaching360: '3d11ed76-1622-4d4f-b5e0-92494dd95860',
  collaborateAylesbury: 'cdf46af6-8090-44a9-b1d9-b81031340c96',
  colony: 'd9b18cf6-2278-4b12-9454-c40dbe9bd640',
};

const GROWTHCLUB_IMG =
  'https://uploads.tickettailorassets.com/c_scale,w_800/v1/production/userfiles/oqt8bhwmuzsq3lthz6a9.jpg?_a=BAAAEvGY';
const COLLAB_IMG =
  'https://collaboratenetworking.co.uk/wp-content/uploads/2024/04/Collaborate-Networking-meeting-with-a-member-presentation.jpg';
const COLONY_ALDERLEY =
  'https://www.colonynetworking.co.uk/wp-content/uploads/2026/10/becf6a229a61eaebf21bb148ae07823a-8v6ht7.tmp_.jpg';
const COLONY_WILMSLOW =
  'https://www.colonynetworking.co.uk/wp-content/uploads/2026/10/0ddd4a1b0b3069b815357f4a36c8284c-K9GSpA.tmp_.jpg';
const COLONY_CHESTER =
  'https://www.colonynetworking.co.uk/wp-content/uploads/2026/11/1fe54fffddd7aa935c745be05445a416-CEHtBx.tmp_.jpg';
const COLONY_ALTRINCHAM =
  'https://www.colonynetworking.co.uk/wp-content/uploads/2026/10/bcb6251671c8e8484e0728740a24697b-X1hi7x.tmp_.jpg';
const COLONY_MANCHESTER =
  'https://www.colonynetworking.co.uk/wp-content/uploads/2026/11/4f34b92795d5d28969eb6a9028e0e9ca-8ukyv1.tmp_.jpg';
const COLONY_GOLF =
  'https://www.colonynetworking.co.uk/wp-content/uploads/2026/11/cce5fb4cf743a1a01f59eb4b4878c40d-lHf7Yy.tmp_.jpg';
const COLONY_PROFILE =
  'https://www.colonynetworking.co.uk/wp-content/uploads/2026/11/d815762a84eb9b02c3147d26921d6341-0v770H.tmp_.jpg';

/** @type {Array<Record<string, string>>} */
const EVENTS = [
  // —— Coaching 360 ——
  {
    organiserKey: 'coaching360',
    title: 'GrowthCLUB | Business Planning, Strategy and Growth Workshop',
    titleMatch: 'GrowthCLUB',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    date: '2026-12-09T08:45:00',
    endDate: '2026-12-09T16:30:00',
    venue: 'Ashorne Hill Conference Centre',
    addressLine1: 'Ashorne Hill',
    city: 'Leamington Spa',
    postcode: 'CV33 9QW',
    description:
      "GrowthCLUB is a quarterly planning workshop for Warwickshire's business owners and senior leaders. A full day of workshops, keynote (Duncan Stevens), networking and personalised support — leave with a practical 90-day plan for Q1 2027.\n\nArrival 08:45, prompt start 09:30, approx end 16:30. Lunch and refreshments included; first drink at the bar on them.\n\nOpen to any business owner or senior leader in Warwickshire and the West Midlands — you do not need to be a Coaching 360 client. Spaces are limited.",
    priceNote: '£199 + VAT',
    priceLabel: '£199 + VAT',
    bookingUrl: 'https://events.coaching-360.co.uk/events/coaching360/1985604',
    imageUrl: GROWTHCLUB_IMG,
    sourceId: `${SOURCE_PREFIX}:growthclub:2026-12-09`,
  },

  // —— Collaborate Aylesbury ——
  {
    organiserKey: 'collaborateAylesbury',
    title: 'Collaborate Aylesbury Breakfast Networking Meeting',
    titleMatch: 'Collaborate Aylesbury Breakfast',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2026-12-10T07:00:00',
    endDate: '2026-12-10T09:00:00',
    venue: 'Ellesborough Golf Club',
    addressLine1: 'Wendover Road, Butlers Cross',
    city: 'Aylesbury',
    postcode: 'HP17 0TZ',
    description:
      'Collaborate Aylesbury fortnightly breakfast networking at Ellesborough Golf Club. Arrive from 7:00am for a 7:30am start; close promptly at 9:00am (members often continue networking afterwards).\n\nGuest tickets include breakfast. Free parking. Maximum two guest visits before joining. Book via Eventbrite.',
    priceNote: 'Guest £20 incl. breakfast',
    priceLabel: '£20 guest',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/collaborate-aylesbury-breakfast-networking-meeting-tickets-1991446289460',
    imageUrl: COLLAB_IMG,
    sourceId: `${SOURCE_PREFIX}:collab-aylesbury:2026-12-10`,
  },
  {
    organiserKey: 'collaborateAylesbury',
    title: 'Collaborate Aylesbury Christmas Social',
    titleMatch: 'Collaborate Aylesbury Christmas',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2026-12-17T07:00:00',
    endDate: '2026-12-17T09:00:00',
    venue: 'Ellesborough Golf Club',
    addressLine1: 'Wendover Road, Butlers Cross',
    city: 'Aylesbury',
    postcode: 'HP17 0TZ',
    description:
      'Collaborate Aylesbury Christmas social breakfast networking at Ellesborough Golf Club (7:00–9:00am). Guests welcome — guest tickets include breakfast; free parking.\n\nBook via Eventbrite or contact the Collaborate Aylesbury team.',
    priceNote: 'Guest £20 incl. breakfast',
    priceLabel: '£20 guest',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/collaborate-aylesbury-breakfast-networking-meeting-tickets-1991446289460',
    imageUrl: COLLAB_IMG,
    sourceId: `${SOURCE_PREFIX}:collab-aylesbury-xmas:2026-12-17`,
  },

  // —— Colony Networking ——
  {
    organiserKey: 'colony',
    title: 'The Profile Club Chester Business Lunch',
    titleMatch: 'Profile Club Chester Business Lunch',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2026-12-08T10:00:00',
    endDate: '2026-12-08T14:00:00',
    venue: 'Chez Jules',
    addressLine1: '71 Northgate Street',
    city: 'Chester',
    postcode: 'CH1 2HQ',
    description:
      'Colony Networking Profile Club Chester business lunch at Chez Jules. Structured networking lunch for North West and North Wales businesses.\n\nBook via Eventbrite.',
    priceNote: '£15–£55',
    priceLabel: 'From £15',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/the-profile-club-chester-business-lunch-tickets-1998480520033',
    imageUrl: COLONY_PROFILE,
    sourceId: `${SOURCE_PREFIX}:colony-profile-chester:2026-12-08`,
  },
  {
    organiserKey: 'colony',
    title: 'Alderley Edge Networking with Colony Networking',
    titleMatch: 'Alderley Edge Networking with Colony',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-12T19:00:00',
    endDate: '2027-01-12T22:00:00',
    venue: '[ONE] London Rd',
    addressLine1: '1 London Road',
    city: 'Alderley Edge',
    postcode: 'SK9 7JT',
    description:
      'Evening networking with Colony Networking in Alderley Edge. Warm welcome, bio-sheet introductions, and two guaranteed 1-2-1 conversations in the final half hour.\n\nPay-as-you-go guests welcome from £15. Members attend with a Colony passport across venues.',
    priceNote: 'From £15',
    priceLabel: 'From £15',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/alderley-edge-networking-with-colony-networking-tickets-2004083079439',
    imageUrl: COLONY_ALDERLEY,
    sourceId: `${SOURCE_PREFIX}:colony-alderley:2027-01-12`,
  },
  {
    organiserKey: 'colony',
    title: 'Altrincham Networking with Colony Networking',
    titleMatch: 'Altrincham Networking with Colony',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-18T17:00:00',
    endDate: '2027-01-18T19:00:00',
    venue: 'The Con Club',
    addressLine1: 'Greenwood Street',
    city: 'Altrincham',
    postcode: 'WA14 1RZ',
    description:
      'Colony Networking Altrincham evening meeting at The Con Club. Structured networking with bio sheets and two guaranteed 1-2-1s.\n\nGuests from £15 via Eventbrite.',
    priceNote: 'From £15',
    priceLabel: 'From £15',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/altrincham-networking-with-colony-networking-tickets-2003973687244',
    imageUrl: COLONY_ALTRINCHAM,
    sourceId: `${SOURCE_PREFIX}:colony-altrincham:2027-01-18`,
  },
  {
    organiserKey: 'colony',
    title: 'Wilmslow Networking with Colony Networking',
    titleMatch: 'Wilmslow Networking with Colony',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-20T10:00:00',
    endDate: '2027-01-20T12:00:00',
    venue: 'The Colony HQ Wilmslow',
    addressLine1: 'Altrincham Road',
    city: 'Wilmslow',
    postcode: 'SK9 5NW',
    description:
      'Morning networking at The Colony HQ, Wilmslow. Colony’s structured format with introductions and guaranteed 1-2-1 conversations.\n\nGuests from £15 via Eventbrite.',
    priceNote: 'From £15',
    priceLabel: 'From £15',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/wilmslow-networking-with-colony-networking-tickets-2004086726347',
    imageUrl: COLONY_WILMSLOW,
    sourceId: `${SOURCE_PREFIX}:colony-wilmslow:2027-01-20`,
  },
  {
    organiserKey: 'colony',
    title: 'Chester Networking with Colony Networking',
    titleMatch: 'Chester Networking with Colony Networking',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-20T17:00:00',
    endDate: '2027-01-20T19:00:00',
    venue: 'The Chester Townhouse',
    addressLine1: '49-51 Lower Bridge Street',
    city: 'Chester',
    postcode: 'CH1 1RS',
    description:
      'Colony Networking Chester evening meeting at The Chester Townhouse. Friendly structured networking with bio sheets and two guaranteed 1-2-1s.\n\nGuests from £15 via Eventbrite.',
    priceNote: 'From £15',
    priceLabel: 'From £15',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/chester-networking-with-colony-networking-tickets-2004722085724',
    imageUrl: COLONY_CHESTER,
    sourceId: `${SOURCE_PREFIX}:colony-chester:2027-01-20`,
  },
  {
    organiserKey: 'colony',
    title: '7 8 9 Golf – Colony Networking',
    titleMatch: '7 8 9 Golf',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-21T07:00:00',
    endDate: '2027-01-21T11:00:00',
    venue: 'Ashton on Mersey Golf Club',
    addressLine1: 'Church Lane',
    city: 'Sale',
    postcode: 'M33 5QQ',
    description:
      'Colony Networking 7 8 9 Golf — early morning golf networking at Ashton on Mersey Golf Club. Book via Eventbrite.',
    priceNote: '£30',
    priceLabel: '£30',
    bookingUrl: 'https://www.eventbrite.co.uk/e/7-8-9-golf-tickets-2005220089266',
    imageUrl: COLONY_GOLF,
    sourceId: `${SOURCE_PREFIX}:colony-golf:2027-01-21`,
  },
  {
    organiserKey: 'colony',
    title: 'Manchester City Centre Networking with Colony Networking',
    titleMatch: 'Manchester City Centre Networking with Colony',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-21T17:00:00',
    endDate: '2027-01-21T19:00:00',
    venue: 'Lock 91',
    addressLine1: "Lock Keeper's Cottage, 9 Century Street",
    city: 'Manchester',
    postcode: 'M3 4DY',
    description:
      'Colony Networking Manchester city centre evening at Lock 91. Structured networking with introductions and guaranteed 1-2-1 conversations.\n\nGuests from £15 via Eventbrite.',
    priceNote: 'From £15',
    priceLabel: 'From £15',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/manchester-city-centre-networking-with-colony-networking-tickets-2005267541196',
    imageUrl: COLONY_MANCHESTER,
    sourceId: `${SOURCE_PREFIX}:colony-manchester:2027-01-21`,
  },
  {
    organiserKey: 'colony',
    title: 'Alderley Edge Networking with Colony Networking',
    titleMatch: 'Alderley Edge Networking with Colony',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-02-09T19:00:00',
    endDate: '2027-02-09T22:00:00',
    venue: '[ONE] London Rd',
    addressLine1: '1 London Road',
    city: 'Alderley Edge',
    postcode: 'SK9 7JT',
    description:
      'Evening networking with Colony Networking in Alderley Edge. Warm welcome, bio-sheet introductions, and two guaranteed 1-2-1 conversations.\n\nGuests from £15 via Eventbrite.',
    priceNote: 'From £15',
    priceLabel: 'From £15',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/alderley-edge-networking-with-colony-networking-tickets-2004083128586',
    imageUrl: COLONY_ALDERLEY,
    sourceId: `${SOURCE_PREFIX}:colony-alderley:2027-02-09`,
  },
  {
    organiserKey: 'colony',
    title: 'Altrincham Networking with Colony Networking',
    titleMatch: 'Altrincham Networking with Colony',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-02-15T17:00:00',
    endDate: '2027-02-15T19:00:00',
    venue: 'The Con Club',
    addressLine1: 'Greenwood Street',
    city: 'Altrincham',
    postcode: 'WA14 1RZ',
    description:
      'Colony Networking Altrincham evening meeting at The Con Club. Guests from £15 via Eventbrite.',
    priceNote: 'From £15',
    priceLabel: 'From £15',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/altrincham-networking-with-colony-networking-tickets-2003973688247',
    imageUrl: COLONY_ALTRINCHAM,
    sourceId: `${SOURCE_PREFIX}:colony-altrincham:2027-02-15`,
  },
  {
    organiserKey: 'colony',
    title: 'Wilmslow Networking with Colony Networking',
    titleMatch: 'Wilmslow Networking with Colony',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-02-17T10:00:00',
    endDate: '2027-02-17T12:00:00',
    venue: 'The Colony HQ Wilmslow',
    addressLine1: 'Altrincham Road',
    city: 'Wilmslow',
    postcode: 'SK9 5NW',
    description:
      'Morning networking at The Colony HQ, Wilmslow. Guests from £15 via Eventbrite.',
    priceNote: 'From £15',
    priceLabel: 'From £15',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/wilmslow-networking-with-colony-networking-tickets-2004086739386',
    imageUrl: COLONY_WILMSLOW,
    sourceId: `${SOURCE_PREFIX}:colony-wilmslow:2027-02-17`,
  },
  {
    organiserKey: 'colony',
    title: 'Chester Networking with Colony Networking',
    titleMatch: 'Chester Networking with Colony Networking',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-02-17T17:00:00',
    endDate: '2027-02-17T19:00:00',
    venue: 'The Chester Townhouse',
    addressLine1: '49-51 Lower Bridge Street',
    city: 'Chester',
    postcode: 'CH1 1RS',
    description:
      'Colony Networking Chester evening at The Chester Townhouse. Guests from £15 via Eventbrite.',
    priceNote: 'From £15',
    priceLabel: 'From £15',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/chester-networking-with-colony-networking-tickets-2004722086727',
    imageUrl: COLONY_CHESTER,
    sourceId: `${SOURCE_PREFIX}:colony-chester:2027-02-17`,
  },
  {
    organiserKey: 'colony',
    title: 'Manchester City Centre Networking with Colony Networking',
    titleMatch: 'Manchester City Centre Networking with Colony',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-02-18T17:00:00',
    endDate: '2027-02-18T19:00:00',
    venue: 'Lock 91',
    addressLine1: "Lock Keeper's Cottage, 9 Century Street",
    city: 'Manchester',
    postcode: 'M3 4DY',
    description:
      'Colony Networking Manchester city centre evening at Lock 91. Guests from £15 via Eventbrite.',
    priceNote: 'From £15',
    priceLabel: 'From £15',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/manchester-city-centre-networking-with-colony-networking-tickets-2005267542199',
    imageUrl: COLONY_MANCHESTER,
    sourceId: `${SOURCE_PREFIX}:colony-manchester:2027-02-18`,
  },
];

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
    const geo = await geocodeUkPostcode(postcode);
    if (geo) {
      if (geo.latitude != null) lat = geo.latitude;
      if (geo.longitude != null) lng = geo.longitude;
      if (!city && geo.city) city = geo.city;
    }
  }
  const locationLabel = derived.location || city || venue || '';
  const regionSlug =
    resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || '';
  return {
    venue: venue || '',
    addressLine1: addressLine1 || '',
    city: city || '',
    postcode: postcode || '',
    location: locationLabel,
    outcode,
    lat,
    lng,
    regionSlug,
  };
}

async function applyLinkOut(sb, eventId, spec) {
  const url = normalizeExternalBookingUrl(spec.bookingUrl);
  const priceLabel = normalizeExternalPriceLabel(spec.priceLabel || spec.priceNote);
  if (!url || !priceLabel) return;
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
    eventFormat: spec.eventFormat || 'In person',
    listingStatus: 'published',
    description,
    venue: geo.venue,
    addressLine1: geo.addressLine1,
    city: geo.city,
    postcode: geo.postcode,
    attendanceMode: spec.attendanceMode || 'tickets',
  };
  if (spec.imageUrl) base.photoUrl = spec.imageUrl;

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: [${spec.organiserKey}] ${spec.title} | ${spec.date} | ${geo.city} ${geo.postcode} | ${spec.priceLabel}`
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
    .select('id, name, listing_status, email, website')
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

  console.log(
    '\nSkipped: CoastalNet (7), Coco (6), Collaboration Global (12), CWS (1), Cobra Club / CoLab / Coleman / Colleagues on tap (no dated public tickets), Colony duplicate 548bc6b0…\n'
  );

  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }

  console.log(APPLY ? 'Done.' : 'Re-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
