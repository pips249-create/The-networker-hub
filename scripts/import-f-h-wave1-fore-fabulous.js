#!/usr/bin/env node
/**
 * F–H wave 1: Fore Business chapter meetings (empty chapters only) + Fabulous Networking.
 *
 * Fore dates from https://www.fore-business.com/events-calendar (after 4 Dec 2026,
 * through end Mar 2027). Skips chapters that already use hub booking or already have
 * upcoming Link Out listings.
 *
 * Usage:
 *   node scripts/import-f-h-wave1-fore-fabulous.js
 *   node scripts/import-f-h-wave1-fore-fabulous.js --apply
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
const SOURCE_PREFIX = 'f-h-wave1';

const FORE_LOGO = 'https://www.fore-business.com/wp-content/uploads/2024/07/logo.png';
const FAB_LOGO = 'https://fabulousnetworking.co.uk/wp-content/uploads/2022/05/cropped-fabulous-networking-header-logo.png';

const FABULOUS_ORG = '362b6496-77f9-4926-a6e2-5839941016f2';

/** Hub chapters — do not Link Out over their booking system. */
const FORE_HUB_SKIP = new Set([
  'ec4d9673-d0b8-4093-8d71-4bc9173c489b', // Bournemouth
  'a518dcaf-ba3e-4768-8911-a9f183335c9f', // Cardiff
  'a350c37b-dc57-431d-82aa-653314e1660d', // Birmingham (hub)
]);

const FORE_DESC = `“FORE” Business is an international golf networking community for business owners who want to build lasting referral relationships while playing golf.

Meet fellow business owners on the course for several hours of uninterrupted conversation — a relaxed alternative to traditional breakfast networking. Members range from sole traders to large companies, with groups across the UK.

Visitors can redeem a Golden Ticket trial via the group page. Standard membership starts from £85. Book / enquire on the FORE Business group page.`;

function slugifyGroup(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function groupBookingUrl(groupName) {
  const slug = slugifyGroup(groupName);
  return `https://www.fore-business.com/our-golf-groups/${slug}-group`;
}

function endTime(isoStart) {
  const d = new Date(isoStart);
  // Golf + networking morning — ~5 hours
  d.setHours(d.getHours() + 5);
  return d.toISOString().slice(0, 19);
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
    const geo = await geocodeUkPostcode(postcode);
    if (geo) {
      if (geo.latitude != null) lat = geo.latitude;
      if (geo.longitude != null) lng = geo.longitude;
      if (!city && geo.city) city = geo.city;
    }
  }
  if (/^online$/i.test(city) || /^online$/i.test(spec.eventFormat || '')) {
    return {
      venue: venue || 'Online',
      addressLine1: '',
      city: 'Online',
      postcode: '',
      location: 'Online',
      outcode: '',
      lat: null,
      lng: null,
      regionSlug: 'london',
    };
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
}

async function publishOne(sb, spec) {
  const organiserId = spec.organiserId;
  if (!organiserId) throw new Error('Missing organiserId for ' + spec.title);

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
  const description = spec.description;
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
    attendanceMode: 'tickets',
  };
  if (spec.imageUrl) base.photoUrl = spec.imageUrl;

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: ${spec.title} | ${String(spec.date).slice(0, 16)} | ${spec.priceLabel}`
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

  console.log(`  · published ${events.length}: ${spec.title} (${String(spec.date).slice(0, 10)})`);
  return events[0];
}

function buildForeEvents(map, emptyIds) {
  const out = [];
  for (const m of map) {
    if (FORE_HUB_SKIP.has(m.orgId)) continue;
    if (!emptyIds.has(m.orgId)) continue; // only fill empty chapters this wave
    const cityGuess = m.group;
    for (const iso of m.dates) {
      const day = iso.slice(0, 10);
      out.push({
        organiserId: m.orgId,
        title: `FORE Business – ${m.group} Golf Networking`,
        titleMatch: `FORE Business – ${m.group}`,
        eventType: 'Meeting',
        date: iso,
        endDate: endTime(iso),
        venue: `${m.group} FORE Business Golf Group`,
        city: cityGuess,
        postcode: '',
        description: `${m.group} Group golf networking with “FORE” Business.\n\n${FORE_DESC}`,
        priceLabel: 'Apply Now',
        bookingUrl: groupBookingUrl(m.group),
        imageUrl: FORE_LOGO,
        sourceId: `${SOURCE_PREFIX}:fore:${slugifyGroup(m.group)}:${day}`,
      });
    }
  }
  return out;
}

const FABULOUS_EVENTS = [
  {
    organiserId: FABULOUS_ORG,
    title: 'BizChat online business networking – 7 Dec 2026',
    titleMatch: 'BizChat online business networking – 7 Dec',
    eventType: 'Meeting',
    eventFormat: 'Online',
    date: '2026-12-07T13:30:00',
    endDate: '2026-12-07T14:15:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description: `Welcome to BizChat online business networking — 45 minutes of networking and business development every week on Zoom.

Free drop-in session on the same Zoom link each Monday (1.30–2.15pm). Hosted by Glenda Shawley. Friendly, supportive Fabulous Networking community — no attendance rules or professional lockouts.

RSVP free via the Fabulous Networking events page.`,
    priceLabel: 'Free',
    bookingUrl: 'https://fabulousnetworking.co.uk/events/',
    imageUrl: FAB_LOGO,
    sourceId: `${SOURCE_PREFIX}:fab:bizchat:2026-12-07`,
  },
  {
    organiserId: FABULOUS_ORG,
    title: 'Pinner business networking Christmas Lunch',
    titleMatch: 'Pinner business networking Christmas Lunch',
    eventType: 'Meeting',
    date: '2026-12-08T12:00:00',
    endDate: '2026-12-08T14:30:00',
    venue: 'The Blue Room',
    addressLine1: 'Headstone Lane',
    city: 'Harrow',
    postcode: 'HA2 6NB',
    description: `Fabulous Networking is joining the BizHelp Network for a combined Christmas lunch at the Blue Room, Harrow.

Running a business can leave little time to enjoy the relationships you’ve built — take a break for festive food and conversation with fellow small business owners in a welcoming Fabulous Networking community setting.

Details and booking via the Fabulous Networking events page.`,
    priceLabel: 'See tickets',
    bookingUrl: 'https://fabulousnetworking.co.uk/events/',
    imageUrl: FAB_LOGO,
    sourceId: `${SOURCE_PREFIX}:fab:pinner-xmas:2026-12-08`,
  },
  {
    organiserId: FABULOUS_ORG,
    title: 'Fleet in person business networking – 9 Dec 2026',
    titleMatch: 'Fleet in person business networking – 9 Dec',
    eventType: 'Meeting',
    date: '2026-12-09T10:00:00',
    endDate: '2026-12-09T12:00:00',
    venue: 'The Spice Merchant',
    addressLine1: 'The Street, Crookham Village',
    city: 'Fleet',
    postcode: 'GU51 5SJ',
    description: `Welcome to Fabulous Networking Fleet — supportive business networking for small business owners.

Join a friendly, purposeful meeting where small business owners build relationships, share inspiration and learning, and offer non-judgmental support. Visitors are welcome; there are no professional lockouts.

RSVP free via Fabulous Networking.`,
    priceLabel: 'Free',
    bookingUrl: 'https://fabulousnetworking.co.uk/events/',
    imageUrl: FAB_LOGO,
    sourceId: `${SOURCE_PREFIX}:fab:fleet:2026-12-09`,
  },
  {
    organiserId: FABULOUS_ORG,
    title: 'Online business networking with Felicity Dwyer – 10 Dec',
    titleMatch: 'Online business networking with Felicity Dwyer',
    eventType: 'Meeting',
    eventFormat: 'Online',
    date: '2026-12-10T10:00:00',
    endDate: '2026-12-10T11:30:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description: `Welcome to Fabulous Networking online with Felicity Dwyer — supportive business networking for small business owners.

A friendly online session to build relationships, share ideas and get non-judgmental support from fellow entrepreneurs. Free to attend — RSVP via Fabulous Networking.`,
    priceLabel: 'Free',
    bookingUrl: 'https://fabulousnetworking.co.uk/events/',
    imageUrl: FAB_LOGO,
    sourceId: `${SOURCE_PREFIX}:fab:felicity:2026-12-10`,
  },
  {
    organiserId: FABULOUS_ORG,
    title: 'BizChat online business networking – 14 Dec 2026',
    titleMatch: 'BizChat online business networking – 14 Dec',
    eventType: 'Meeting',
    eventFormat: 'Online',
    date: '2026-12-14T13:30:00',
    endDate: '2026-12-14T14:15:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description: `Weekly BizChat — free 45-minute Zoom networking and business development with Fabulous Networking. Monday 1.30–2.15pm. Host Glenda Shawley. RSVP free.`,
    priceLabel: 'Free',
    bookingUrl: 'https://fabulousnetworking.co.uk/events/',
    imageUrl: FAB_LOGO,
    sourceId: `${SOURCE_PREFIX}:fab:bizchat:2026-12-14`,
  },
  {
    organiserId: FABULOUS_ORG,
    title: 'Hook in person business networking – 17 Dec 2026',
    titleMatch: 'Hook in person business networking – 17 Dec',
    eventType: 'Meeting',
    date: '2026-12-17T10:00:00',
    endDate: '2026-12-17T12:00:00',
    venue: 'The Coach and Horses',
    addressLine1: 'The Street, Rotherwick',
    city: 'Hook',
    postcode: 'RG27 9BL',
    description: `Welcome to Fabulous Networking Hook — supportive business networking for small business owners in Hampshire.

Relaxed but purposeful meetings, welcoming to visitors, with no professional lockouts. Build relationships and share learning with fellow founders. RSVP free via Fabulous Networking.`,
    priceLabel: 'Free',
    bookingUrl: 'https://fabulousnetworking.co.uk/events/',
    imageUrl: FAB_LOGO,
    sourceId: `${SOURCE_PREFIX}:fab:hook:2026-12-17`,
  },
  {
    organiserId: FABULOUS_ORG,
    title: 'Christmas Lunch Hook – 17 Dec 2026',
    titleMatch: 'Christmas Lunch Hook',
    eventType: 'Meeting',
    date: '2026-12-17T12:00:00',
    endDate: '2026-12-17T14:30:00',
    venue: 'The Coach and Horses',
    addressLine1: 'The Street, Rotherwick',
    city: 'Hook',
    postcode: 'RG27 9BL',
    description: `Take time out of your business for good food and conversation after the Hook December Fabulous Networking meeting.

Lunch at the Coach and Horses (same venue as the morning meeting). The menu offers several starter and main choices. Book via Fabulous Networking.`,
    priceLabel: 'Free',
    bookingUrl: 'https://fabulousnetworking.co.uk/events/',
    imageUrl: FAB_LOGO,
    sourceId: `${SOURCE_PREFIX}:fab:hook-xmas:2026-12-17`,
  },
  {
    organiserId: FABULOUS_ORG,
    title: 'Get it done day – 18 Dec 2026',
    titleMatch: 'Get it done day – 18 Dec',
    eventType: 'Workshop',
    eventFormat: 'Online',
    date: '2026-12-18T09:30:00',
    endDate: '2026-12-18T17:30:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description: `Is it time to move tasks from to-do to done? Fabulous Networking Get it done days help you finish chosen work with encouragement, advice and accountability from fellow members.

Online, free to RSVP. Bring the task you want to complete and leave with it finished — or much closer.`,
    priceLabel: 'Free',
    bookingUrl: 'https://fabulousnetworking.co.uk/events/',
    imageUrl: FAB_LOGO,
    sourceId: `${SOURCE_PREFIX}:fab:gid:2026-12-18`,
  },
  {
    organiserId: FABULOUS_ORG,
    title: 'Fabulous Networking Book Club – 21 Dec 2026',
    titleMatch: 'Book Club 21st December',
    eventType: 'Meeting',
    eventFormat: 'Online',
    date: '2026-12-21T12:00:00',
    endDate: '2026-12-21T13:00:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description: `Fabulous Networking online Book Club — a different form of networking plus learning. New members always welcome. Usually on Zoom 12–1. Free RSVP.`,
    priceLabel: 'Free',
    bookingUrl: 'https://fabulousnetworking.co.uk/events/',
    imageUrl: FAB_LOGO,
    sourceId: `${SOURCE_PREFIX}:fab:book:2026-12-21`,
  },
  {
    organiserId: FABULOUS_ORG,
    title: 'Farnham in person business networking – 22 Dec 2026',
    titleMatch: 'Farnham in person business networking – 22 Dec',
    eventType: 'Meeting',
    date: '2026-12-22T10:00:00',
    endDate: '2026-12-22T12:00:00',
    venue: 'The Bush Hotel',
    addressLine1: 'The Borough',
    city: 'Farnham',
    postcode: 'GU9 7NN',
    description: `Welcome to Fabulous Networking Farnham — supportive business networking for small business owners at The Bush Hotel.

Friendly, inspiring meetings to build relationships, share ideas and get non-judgmental support. Visitors welcome. RSVP free (limited spots).`,
    priceLabel: 'Free',
    bookingUrl: 'https://fabulousnetworking.co.uk/events/',
    imageUrl: FAB_LOGO,
    sourceId: `${SOURCE_PREFIX}:fab:farnham:2026-12-22`,
  },
  {
    organiserId: FABULOUS_ORG,
    title: 'BizChat online business networking – 4 Jan 2027',
    titleMatch: 'BizChat online business networking – 4 Jan',
    eventType: 'Meeting',
    eventFormat: 'Online',
    date: '2027-01-04T13:30:00',
    endDate: '2027-01-04T14:15:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description: `Weekly BizChat — free 45-minute Zoom networking with Fabulous Networking. Monday 1.30–2.15pm. Zoom link emailed on the day. RSVP free.`,
    priceLabel: 'Free',
    bookingUrl: 'https://fabulousnetworking.co.uk/events/',
    imageUrl: FAB_LOGO,
    sourceId: `${SOURCE_PREFIX}:fab:bizchat:2027-01-04`,
  },
  {
    organiserId: FABULOUS_ORG,
    title: 'Basingstoke in person business networking – 5 Jan 2027',
    titleMatch: 'Basingstoke in person business networking – 5 Jan',
    eventType: 'Meeting',
    date: '2027-01-05T10:00:00',
    endDate: '2027-01-05T12:00:00',
    venue: 'The Apollo Hotel',
    addressLine1: 'Aldermaston Rd Roundabout',
    city: 'Basingstoke',
    postcode: 'RG24 9NU',
    description: `Welcome to Fabulous Networking Basingstoke — supportive business networking for small business owners at The Apollo Hotel.

Friendly, engaging meetings with no professional lockouts. Visitors welcome. RSVP via Fabulous Networking.`,
    priceLabel: 'Free',
    bookingUrl: 'https://fabulousnetworking.co.uk/events/',
    imageUrl: FAB_LOGO,
    sourceId: `${SOURCE_PREFIX}:fab:basingstoke:2027-01-05`,
  },
];

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  const mapPath = '/tmp/fore-map.json';
  const fhPath = '/tmp/fh-orgs.json';
  if (!fs.existsSync(mapPath) || !fs.existsSync(fhPath)) {
    console.error('Missing /tmp/fore-map.json or /tmp/fh-orgs.json — regenerate coverage first');
    process.exit(1);
  }
  const map = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  const fh = JSON.parse(fs.readFileSync(fhPath, 'utf8'));
  const emptyIds = new Set((fh.empty || []).map((o) => o.id));

  const foreEvents = buildForeEvents(map, emptyIds);
  const EVENTS = [...foreEvents, ...FABULOUS_EVENTS];
  console.log(`Fore empty-chapter events: ${foreEvents.length}`);
  console.log(`Fabulous Networking events: ${FABULOUS_EVENTS.length}`);
  console.log(`Total: ${EVENTS.length}\n`);

  let published = 0;
  let skipped = 0;
  for (const spec of EVENTS) {
    const before = published;
    const res = await publishOne(sb, spec);
    if (APPLY) {
      if (res) published += 1;
      else skipped += 1;
    } else if (String(console).includes('skip')) {
      /* noop */
    }
  }
  if (APPLY) console.log(`\nDone. Published/updated batches logged above.`);
  else console.log('\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
