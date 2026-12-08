#!/usr/bin/env node
/**
 * I–K wave 1: Island Networking, In The Loop, Institute of Hospitality, IPxNW, KUKU Connect.
 *
 * Usage:
 *   node scripts/import-i-k-wave1-events.js
 *   node scripts/import-i-k-wave1-events.js --apply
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
const SOURCE_PREFIX = 'i-k-wave1';

function cleanImage(url) {
  const v = eventImageDbValue(url);
  if (!v) return null;
  return v.split('?')[0];
}

const EVENTS = [
  {
    organiserId: "f62bdfae-8b74-4b3c-957b-aea6944c90aa",
    title: "Island: Business Networking Sheffield",
    titleMatch: "Island: Business Networking Sheffield",
    eventType: "Meeting",
    eventFormat: "In person",
    date: "2027-01-12T08:00:00",
    endDate: "2027-01-12T10:00:00",
    venue: "Dukes in the Park",
    addressLine1: "Guildford Avenue, Norfolk Park",
    city: "Sheffield",
    postcode: "S2 2PL",
    description: "Weekly networking events supporting local businesses and local charities across the area, with meetings in Sheffield, Rotherham and Barnsley.\n\nThe Sheffield meeting offers two hours to build your business and network. Ticket options start with admission and a drink, with sandwich-inclusive tickets also available.",
    priceLabel: "From £9",
    bookingUrl: "https://www.eventbrite.co.uk/e/island-business-networking-sheffield-tickets-2005951576163",
    imageUrl: "https://cdn.evbuc.com/images/1195853803/298279227509/1/original.20261015-102843",
  },
  {
    organiserId: "f62bdfae-8b74-4b3c-957b-aea6944c90aa",
    title: "Island Business Networking: Rotherham",
    titleMatch: "Island Business Networking: Rotherham",
    eventType: "Meeting",
    eventFormat: "In person",
    date: "2027-01-19T09:00:00",
    endDate: "2027-01-19T11:00:00",
    venue: "Rotherham Golf Club",
    addressLine1: "Doncaster Road, Thrybergh",
    city: "Rotherham",
    postcode: "S65 4NU",
    description: "Weekly networking events across South Yorkshire raising valuable funds for local charities.\n\nThis two-hour Rotherham meeting is hosted at Rotherham Golf Club. The public Eventbrite ticket is £10 and refunds are available up to seven days before the event.",
    priceLabel: "£10",
    bookingUrl: "https://www.eventbrite.co.uk/e/island-business-networking-rotherham-tickets-2005951764727",
    imageUrl: "https://cdn.evbuc.com/images/1199191010/298279227509/1/original.20261204-102535",
  },
  {
    organiserId: "f43bf09c-547c-42e3-954a-e3a5a2d67a9b",
    title: "The Loop Networking: Gloucester at FigFlex, Southgate House",
    titleMatch: "The Loop Networking: Gloucester at FigFl",
    eventType: "Meeting",
    eventFormat: "In person",
    date: "2027-01-07T11:00:00",
    endDate: "2027-01-07T13:00:00",
    venue: "FigFlex Offices Gloucester",
    addressLine1: "Southgate House, Southgate Street",
    city: "Gloucester",
    postcode: "GL1 1UB",
    description: "In The Loop brings people together at thoughtfully chosen venues for relaxed lunchtime networking that works around busy working days and school runs.\n\nThere is no membership commitment, a good mix of people at every event and a light lunch included, creating space for genuine conversation and natural connections. The session includes open networking, an introduction to the venue and a venue showcase.",
    priceLabel: "Invoiced on acceptance",
    bookingUrl: "https://www.eventbrite.co.uk/e/the-loop-networking-gloucester-at-figflex-southgate-house-tickets-2004131208394",
    imageUrl: "https://cdn.evbuc.com/images/1196940722/810002139773/1/original.20261030-164133",
  },
  {
    organiserId: "f43bf09c-547c-42e3-954a-e3a5a2d67a9b",
    title: "The Loop Networking: Gloucester at Poppymill Brook Care Home",
    titleMatch: "The Loop Networking: Gloucester at Poppy",
    eventType: "Meeting",
    eventFormat: "In person",
    date: "2027-02-04T11:00:00",
    endDate: "2027-02-04T13:00:00",
    venue: "Poppymill Brook Care Home",
    addressLine1: "Mill Lane",
    city: "Brockworth",
    postcode: "GL3 4QG",
    description: "In The Loop brings people together at thoughtfully chosen venues for relaxed lunchtime networking that works around busy working days and school runs.\n\nThere is no membership commitment, a good mix of people at every event and a light lunch included. This meeting showcases Poppymill Brook Care Home and its new spaces for meetings, co-working and professional gatherings.",
    priceLabel: "Invoiced on acceptance",
    bookingUrl: "https://www.eventbrite.co.uk/e/the-loop-networking-gloucester-at-poppymill-brook-care-home-tickets-2004130527357",
    imageUrl: "https://cdn.evbuc.com/images/1196939233/810002139773/1/original.20261030-162339",
  },
  {
    organiserId: "d41956d6-d099-46ba-b8c0-d002a29a1d49",
    title: "Above & Beyond | Leonardo Royal Hotel London Tower Bridge",
    titleMatch: "Above & Beyond | Leonardo Royal Hotel Lo",
    eventType: "Seminar",
    eventFormat: "In person",
    date: "2027-01-18T18:00:00",
    endDate: "2027-01-18T20:00:00",
    venue: "Leonardo Royal London Tower Bridge",
    addressLine1: "45 Prescot Street",
    city: "London",
    postcode: "E1 8GP",
    description: "The next Above & Beyond gives attendees the opportunity to network over drinks and canapés and interact with a panel of hospitality speakers.\n\nThe panel will discuss “Is Hospitality Being Heard by Government, or Just Talking to It?” Speakers listed by the organiser include Robert Richardson, Peter Bedford MP, Sacha Lord, Paul Hunter, Shelby King and Umesh Dalal.",
    priceLabel: "£35 members / £55 non-members",
    bookingUrl: "https://www.instituteofhospitality.org/events/above-beyond-leonardo-royal-hotel-london-tower-bridge/",
    imageUrl: "https://www.instituteofhospitality.org/wp-content/uploads/2026/11/Above-Beyond-Leonardo-Hotels-Tower-Bridge-January-2027-1000-x-750-px.jpg",
  },
  {
    organiserId: "a0a0e7b9-5229-4228-94cf-d88d60a1ae03",
    title: "IPxNW Spring Networking Dinner",
    titleMatch: "IPxNW Spring Networking Dinner",
    eventType: "Meeting",
    eventFormat: "In person",
    date: "2027-02-11T18:30:00",
    endDate: "2027-02-11T21:00:00",
    venue: "Browns Manchester",
    addressLine1: "1 York Street",
    city: "Manchester",
    postcode: "M2 2AW",
    description: "IPxNW is a society for patent attorneys, trade mark attorneys, solicitors and barristers practising intellectual property law in the North West.\n\nThe dinner is an opportunity to connect with other intellectual property lawyers, share ideas and make contacts in a relaxed setting. Tickets include a three-course meal; drinks are additional and places are limited to 20.",
    priceLabel: "£41",
    bookingUrl: "https://www.eventbrite.co.uk/e/ipxnw-spring-networking-dinner-tickets-2004774879632",
    imageUrl: "https://cdn.evbuc.com/images/1036068243/1980672528393/1/original.20250521-172517",
  },
  {
    organiserId: "14b69b7b-6794-4db2-9361-c1fe4460f986",
    title: "KuKu Connect: Derby Business Networking at Breadsall Priory",
    titleMatch: "KuKu Connect: Derby Business Networking ",
    eventType: "Meeting",
    eventFormat: "In person",
    date: "2027-02-03T18:00:00",
    endDate: "2027-02-03T20:00:00",
    venue: "Delta Hotels Breadsall Priory Country Club",
    addressLine1: "Moor Road",
    city: "Morley",
    postcode: "DE7 6DL",
    description: "KuKu Connect is heading to Breadsall Priory for a relaxed, pitch-free February Connect Reception for Derbyshire business owners.\n\nAttendees can expect complimentary food and drink from the venue host, informal conversations and opportunities to make new business connections. The event is open to start-ups, freelancers and established businesses; first-time guests attend free, while returning guests need membership.",
    priceLabel: "Free for first-time guests",
    bookingUrl: "https://www.eventbrite.co.uk/e/kuku-connect-derby-business-networking-at-breadsall-priory-tickets-2005952272245",
    imageUrl: "https://cdn.evbuc.com/images/1199190778/252536687533/1/original.20261204-102049",
  },
  {
    organiserId: "14b69b7b-6794-4db2-9361-c1fe4460f986",
    title: "KuKu Connect: Nottinghamshire Business Networking at Woodborough Hall",
    titleMatch: "KuKu Connect: Nottinghamshire Business N",
    eventType: "Meeting",
    eventFormat: "In person",
    date: "2027-02-10T18:00:00",
    endDate: "2027-02-10T20:00:00",
    venue: "Woodborough Hall",
    addressLine1: "1 Bank Hill",
    city: "Woodborough",
    postcode: "NG14 6EE",
    description: "KuKu Connect is visiting Woodborough Hall for a relaxed, pitch-free Connect Reception for Nottinghamshire business owners.\n\nAttendees can expect complimentary food and drink from the venue host, informal conversations and opportunities to make new business connections. The event is open to start-ups, freelancers and established businesses; first-time guests attend free, while returning guests need membership.",
    priceLabel: "Free for first-time guests",
    bookingUrl: "https://www.eventbrite.co.uk/e/kuku-connect-nottinghamshire-business-networking-at-woodborough-hall-tickets-2005952732622",
    imageUrl: "https://cdn.evbuc.com/images/1199191851/252536687533/1/original.20261204-105219",
  }
].map((e) => {
  const imageUrl = cleanImage(e.imageUrl);
  if (!imageUrl) throw new Error('Missing image for ' + e.title);
  const day = String(e.date).slice(0, 10);
  return {
    ...e,
    imageUrl,
    sourceId: SOURCE_PREFIX + ':' + e.organiserId.slice(0, 8) + ':' + day + ':' + (e.titleMatch || e.title)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40),
  };
});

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
  if (!spec.imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return null;
  }

  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: spec.organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log('  · skip (already listed): ' + spec.title + ' (' + String(spec.date).slice(0, 10) + ')');
    if (APPLY && plan.existingRows[0]) {
      await applyLinkOut(sb, plan.existingRows[0].id, spec);
      await sb
        .from('events')
        .update({ image_url: eventImageDbValue(spec.imageUrl) })
        .eq('id', plan.existingRows[0].id);
    }
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec);
  const base = {
    title: spec.title,
    groupId: spec.organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: spec.eventFormat || 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue,
    addressLine1: geo.addressLine1,
    city: geo.city,
    postcode: geo.postcode,
    attendanceMode: 'tickets',
    photoUrl: spec.imageUrl,
  };

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      '  · would ' + (plan.isNewSeries ? 'publish' : 'add dates') + ': ' + spec.title + ' | ' + String(spec.date).slice(0, 16) + ' | ' + spec.priceLabel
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
    image_url: eventImageDbValue(spec.imageUrl),
    photo_url: eventImageDbValue(spec.imageUrl),
  };
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;

  for (const ev of events) {
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(sb, ev.id, spec);
  }

  console.log('  · published ' + events.length + ': ' + spec.title + ' (' + String(spec.date).slice(0, 10) + ')');
  return events[0];
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log('I–K wave 1: ' + EVENTS.length + ' events\n');

  const orgIds = [...new Set(EVENTS.map((e) => e.organiserId))];
  const { data: orgs, error } = await sb.from('organisers').select('id,name,listing_status').in('id', orgIds);
  if (error) throw new Error(error.message);
  const byId = new Map((orgs || []).map((o) => [o.id, o]));
  for (const id of orgIds) {
    const org = byId.get(id);
    if (!org) {
      console.error('Organiser not found', id);
      process.exit(1);
    }
    console.log('  · ' + org.name + ' (' + org.listing_status + ')');
  }
  console.log('');

  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }
  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
