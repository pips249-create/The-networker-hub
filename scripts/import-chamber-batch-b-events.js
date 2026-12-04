#!/usr/bin/env node
/**
 * Staff Link Out coverage import for five published chamber organiser pages:
 * Black Country, Chambers Wales, Cornwall, Coventry & Warwickshire, Cumbria.
 *
 * Rules: no hi@ emails; no duplicate dates; Link Out to public booking URLs;
 * keep existing organiser contact emails.
 *
 * Usage:
 *   node scripts/import-chamber-batch-b-events.js            # dry-run
 *   node scripts/import-chamber-batch-b-events.js --apply    # write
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

const CHAMBERS = [
  {
    id: '7d47e20c-a926-495d-9775-3081e57fdba7',
    label: 'Black Country',
    sourcePrefix: 'black-country-chamber-coverage',
    bookVia: 'Black Country Chamber',
    defaultRegion: 'birmingham',
    events: [
      {
        title: 'Wolverhampton Wednesday: Shaping Local Skills Special',
        titleMatch: 'Wolverhampton Wednesday: Shaping Local Skills',
        date: '2026-12-09T09:00:00',
        endDate: '2026-12-09T11:00:00',
        venue: 'City of Wolverhampton College',
        city: 'Wolverhampton',
        postcode: 'WV2 1AZ',
        priceLabel: 'Free / £20',
        priceNote: 'Members free · Non-members £20',
        bookingUrl:
          'https://www.blackcountrychamber.co.uk/events-training/09122026/wolverhampton-wednesday-shaping-local-skills-special/',
        description:
          'Special Wolverhampton Wednesday with City of Wolverhampton College — connect with businesses across the region and help shape the skills, knowledge and behaviours needed in tomorrow’s workforce. Employer-led discussions with curriculum managers to share challenges, influence training provision, and build local connections.',
      },
      {
        title: 'Black Country Business Club: Christmas Special',
        titleMatch: 'Black Country Business Club: Christmas Special',
        date: '2026-12-10T09:00:00',
        endDate: '2026-12-10T11:00:00',
        venue: 'Beacon Centre For The Blind',
        addressLine1: 'Wolverhampton Road East',
        city: 'Wolverhampton',
        postcode: 'WV4 6AZ',
        priceLabel: 'Free',
        priceNote: 'Gold+ members free · Pack a Sack Christmas volunteering special',
        bookingUrl:
          'https://www.blackcountrychamber.co.uk/events-training/10122026/black-country-business-club-christmas-special/',
        description:
          'Black Country Business Club Christmas Special with Random Acts of Kindness CIC — volunteer for the Pack a Sack Christmas campaign at the Beacon Centre instead of a usual networking meeting. A seasonal way to give back with fellow Black Country businesses.',
      },
      {
        title: 'Third Week Wednesday',
        titleMatch: 'Third Week Wednesday',
        date: '2026-12-16T09:45:00',
        endDate: '2026-12-16T11:30:00',
        venue: 'Walsall College',
        city: 'Walsall',
        postcode: 'WS2 8ES',
        priceLabel: 'Free / £20',
        priceNote: 'Members free · Non-members £20 · Free onsite parking',
        bookingUrl:
          'https://www.blackcountrychamber.co.uk/events-training/16122026/third-week-wednesday/',
        description:
          'Monthly Third Week Wednesday networking at Walsall College — meet professionals from across the Black Country and hear from guest speakers. Free onsite parking; joining instructions sent after booking. Priority for members if the event reaches capacity.',
      },
      {
        title: 'Sandwell Means Business',
        titleMatch: 'Sandwell Means Business',
        date: '2026-12-16T10:00:00',
        endDate: '2026-12-16T12:30:00',
        venue: 'SIPS Education Ltd',
        city: 'West Bromwich',
        postcode: 'B70 8GS',
        priceLabel: 'Free / £20',
        priceNote: 'Members free · Non-members £20',
        bookingUrl:
          'https://www.blackcountrychamber.co.uk/events-training/16122026/sandwell-means-business/',
        description:
          'Open networking celebrating businesses across Sandwell — hot drinks and conversation with a focus on the brilliant work going on locally. Free for Black Country Chamber members.',
      },
      {
        title: 'Big Business @B63 (breakfast)',
        titleMatch: 'Big Business @B63',
        date: '2027-01-06T07:45:00',
        endDate: '2027-01-06T09:45:00',
        venue: 'Halesowen College - Bistro @B63',
        city: 'Halesowen',
        postcode: 'B63 3NA',
        priceLabel: 'Free / £20',
        priceNote: 'Members free · Non-members £20 · Limited spaces',
        bookingUrl:
          'https://www.blackcountrychamber.co.uk/events-training/06012027/big-business-b63-breakfast/',
        description:
          'Monthly Big Business @B63 breakfast hosted by Halesowen College and sponsored by The Halesowen BID. Network in the Bistro with a complimentary breakfast sandwich. Limited spaces for South Black Country businesses.',
      },
    ],
  },
  {
    id: '7cfe0abe-af0e-4d41-8d72-0e45058edd14',
    label: 'Chambers Wales',
    sourcePrefix: 'chambers-wales-coverage',
    bookVia: 'Chambers Wales',
    defaultRegion: 'cardiff',
    events: [
      {
        title: 'Wales Business Awards 2027',
        titleMatch: 'Wales Business Awards 2027',
        eventType: 'Awards',
        date: '2027-05-13T18:00:00',
        endDate: '2027-05-13T23:00:00',
        venue: 'Holland House Hotel',
        city: 'Cardiff',
        postcode: 'CF10 1NN',
        // Public calendar is thin — email Link Out (branded enquire) instead of awards landing page.
        priceLabel: 'Enquire by email',
        priceNote: 'Awards ceremony · enquire via Chambers Wales',
        bookingUrl: 'info@cw-seswm.com',
        description:
          'Wales Business Awards 2027 ceremony at Holland House Hotel, Cardiff — celebrating Welsh business excellence across categories including innovation, manufacturing, exporting, workplace culture and Wales Business of the Year. Organised by Chambers Wales South East, South West and Mid.',
      },
    ],
  },
  {
    id: '1cfd097a-407e-464a-8c06-95ee7a2e3c8e',
    label: 'Cornwall',
    sourcePrefix: 'cornwall-chamber-coverage',
    bookVia: 'Cornwall Chamber',
    defaultRegion: 'devon',
    events: [
      {
        title: 'December Big Breakfast at The Alverton',
        titleMatch: 'December Big Breakfast at The Alverton',
        date: '2026-12-09T08:00:00',
        endDate: '2026-12-09T10:00:00',
        venue: 'The Alverton Hotel',
        addressLine1: 'Tregolls Road',
        city: 'Truro',
        postcode: 'TR1 1ZQ',
        priceLabel: '£45',
        priceNote: 'Chamber breakfast networking · co-hosted by Watson-Marlow',
        bookingUrl: 'https://cornwallchamber.co.uk/product/december-big-breakfast-at-the-alverton/',
        description:
          'Cornwall Chamber December Big Breakfast at The Alverton Hotel, Truro — breakfast, member connections and new business introductions, co-hosted by Watson-Marlow. A seasonal close to the year with Cornwall’s business community.',
      },
      {
        title: 'January Big Breakfast at Penryn Campus',
        titleMatch: 'January Big Breakfast at Penryn Campus',
        date: '2027-01-20T08:00:00',
        endDate: '2027-01-20T10:00:00',
        venue: 'The Stannary, Penryn Campus',
        city: 'Penryn',
        postcode: 'TR10 9FE',
        priceLabel: '£45',
        priceNote: 'Chamber breakfast networking · co-hosted by University of Exeter',
        bookingUrl: 'https://cornwallchamber.co.uk/product/january-big-breakfast-at-penryn-campus/',
        description:
          'Cornwall Chamber January Big Breakfast at The Stannary, Penryn Campus — breakfast networking co-hosted by the University of Exeter. Meet fellow members and make new connections across Cornwall.',
      },
      {
        title: 'February Big Breakfast at Above the Bay',
        titleMatch: 'February Big Breakfast at Above the Bay',
        date: '2027-02-17T08:00:00',
        endDate: '2027-02-17T10:00:00',
        venue: 'Above the Bay',
        addressLine1: 'Swanpool Road',
        city: 'Falmouth',
        postcode: 'TR11 5PR',
        priceLabel: '£45',
        priceNote: 'Chamber breakfast networking · co-hosted by Focus Technology',
        bookingUrl: 'https://cornwallchamber.co.uk/product/february-big-breakfast-at-above-the-bay/',
        description:
          'Cornwall Chamber February Big Breakfast at Above the Bay, Falmouth — breakfast networking co-hosted by Focus Technology. Connect with members and guests from across the county.',
      },
      {
        title: 'Cornwall Business Fair 2027',
        titleMatch: 'Cornwall Business Fair 2027',
        eventType: 'Exhibition',
        date: '2027-04-07T10:00:00',
        endDate: '2027-04-07T15:00:00',
        venue: 'Truro School',
        city: 'Truro',
        postcode: 'TR1 1TH',
        priceLabel: 'Free',
        priceNote: 'Free entry networking fair',
        bookingUrl: 'https://cornwallchamber.co.uk/product/cornwall-business-fair/',
        description:
          'Cornwall Business Fair 2027 at Truro School — the Duchy’s diverse, accessible networking day for businesses of every size. Inspire, connect and support each other across Cornwall’s industry, innovation and infrastructure community.',
      },
    ],
  },
  {
    id: '6d05f2c5-d4e4-4cb8-bf73-c844e9478158',
    label: 'Coventry & Warwickshire',
    sourcePrefix: 'cw-chamber-coverage',
    bookVia: 'Coventry & Warwickshire Chamber',
    defaultRegion: 'warwickshire',
    events: [
      {
        title: 'Festive Networking',
        titleMatch: 'Festive Networking',
        date: '2026-12-10T16:00:00',
        endDate: '2026-12-10T18:00:00',
        venue: 'The Stratford Park Hotel & Golf Club',
        addressLine1: 'Ingon Lane',
        city: 'Stratford-upon-Avon',
        postcode: 'CV37 0QE',
        priceLabel: 'Free / £15',
        priceNote: 'Members free · Non-members £15 + VAT',
        bookingUrl:
          'https://www.cw-chamber.co.uk/event-booking/?eventGuid=BD0FA286-08E8-40F2-9987-729429EFBBB6',
        description:
          'Wrap up the year with Coventry & Warwickshire Chamber Festive Networking at Stratford Park Hotel & Golf Club, in partnership with The Stratford. Complimentary parking. Members free; non-members £15 + VAT.',
      },
      {
        title: 'Speed Networking at Draycote Hotel',
        titleMatch: 'Speed Networking at Draycote',
        date: '2027-01-13T14:00:00',
        endDate: '2027-01-13T16:00:00',
        venue: 'Draycote Hotel',
        addressLine1: 'London Road, Thurlaston',
        city: 'Rugby',
        postcode: 'CV23 9LF',
        priceLabel: 'Free / £15',
        priceNote: 'Members free · Non-members £15 + VAT',
        bookingUrl:
          'https://www.cw-chamber.co.uk/event-booking/?eventGuid=C3CC1FB8-43D1-4F79-8B82-D476C7116EC8',
        description:
          'New Year speed networking at Draycote Hotel, Rugby — make connections that could shape your year ahead at Coventry & Warwickshire Chamber’s first 2027 networking event. Complimentary parking.',
      },
      {
        title: 'VIP New Year Networker 2027',
        titleMatch: 'VIP New Year Networker',
        date: '2027-01-21T16:30:00',
        endDate: '2027-01-21T18:30:00',
        venue: 'Skyline Hospitals Ltd',
        addressLine1: 'Eden Road, Walsgrave Triangle Business Park',
        city: 'Coventry',
        postcode: 'CV2 2TB',
        priceLabel: 'See website',
        priceNote: 'Book via Coventry & Warwickshire Chamber',
        bookingUrl: 'https://www.cw-chamber.co.uk/events/vip-new-year-networker-2027/',
        description:
          'VIP New Year Networker 2027 at Skyline Hospitals, Coventry — late-afternoon networking to reconnect after the festive break and start the year with new introductions across the Coventry & Warwickshire business community.',
      },
    ],
  },
  {
    id: 'f9f8773b-5b95-4383-8459-754504927396',
    label: 'Cumbria',
    sourcePrefix: 'cumbria-chamber-coverage',
    bookVia: 'Cumbria Chamber',
    defaultRegion: 'lancashire',
    events: [
      {
        title: 'Cumbria Chamber Business Expo 2027',
        titleMatch: 'Cumbria Chamber Business Expo',
        eventType: 'Exhibition',
        date: '2027-01-27T10:00:00',
        endDate: '2027-01-27T16:00:00',
        venue: 'Cumbria Chamber Business Expo',
        city: 'Cumbria',
        postcode: '',
        priceLabel: 'Free / From £300',
        priceNote: 'Visitor entry free · exhibitor stands from £300 + VAT',
        bookingUrl:
          'https://my.cumbriachamber.co.uk/calendar_detail.html?eid=4FF4BDAA-4F15-4D55-8797-BBBB22FBC95E',
        description:
          'Cumbria Chamber Business Expo 2027 — flagship exhibition day with 100+ exhibitor spaces across two halls. Network, launch products, meet decision-makers and grow local relationships. Visitor entry free; exhibitor packages from £300 + VAT (set-up day Tue 26 Jan).',
      },
      {
        title: 'Annual Chamber Dinner 2027',
        titleMatch: 'Annual Chamber Dinner 2027',
        eventType: 'Events',
        date: '2027-03-12T18:15:00',
        endDate: '2027-03-12T22:30:00',
        venue: 'Castle Green Hotel',
        city: 'Kendal',
        postcode: 'LA9 6RG',
        priceLabel: 'From £75',
        priceNote: 'Early bird to 31 Dec 2026 · Members £75 / Non-members £90 + VAT',
        bookingUrl:
          'https://my.cumbriachamber.co.uk/calendar_detail.html?eid=C6EAEAEE-CF21-4D91-B851-97BC6082BCB1',
        description:
          'Cumbria Chamber Annual Dinner 2027 at Castle Green Hotel, Kendal — Prosecco reception, three-course dinner and networking with business leaders across the county. Keynote from Simon Broadley (Furness Building Society), with Chamber Board President Alan Wilson and Managing Director Suzanne Caldwell. Early bird rates until 31 December 2026.',
      },
    ],
  },
];

async function enrichGeo(spec, defaultRegion) {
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
  if (/^online$/i.test(city) || /^zoom$/i.test(venue) || /^teams$/i.test(venue)) {
    return {
      venue: venue || 'Online',
      addressLine1: '',
      city: 'Online',
      postcode: '',
      location: 'Online',
      outcode: '',
      lat: null,
      lng: null,
      regionSlug: defaultRegion || null,
    };
  }
  const locationLabel = derived.location || city || venue || '';
  const regionSlug =
    resolveRegionSlug({
      outcode,
      postcode,
      city,
      location: locationLabel,
    }) ||
    defaultRegion ||
    null;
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
  if (!url || !priceLabel) {
    console.warn('    Link Out skipped (missing url/price)', eventId);
    return;
  }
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

async function publishOne(sb, chamber, spec) {
  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: chamber.id,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log(`  · skip (already listed): ${spec.title}`);
    if (APPLY && plan.existingRows[0]) await applyLinkOut(sb, plan.existingRows[0].id, spec);
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec, chamber.defaultRegion);
  const description = [spec.description, 'Book via ' + chamber.bookVia + ': ' + spec.bookingUrl]
    .filter(Boolean)
    .join('\n\n');
  const base = {
    title: spec.title,
    groupId: chamber.id,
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
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: ${spec.title} | ${spec.date} | ${geo.city} ${geo.postcode} | ${spec.priceLabel}`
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
    city: geo.city || null,
    postcode: geo.postcode || null,
    outcode: geo.outcode || null,
    venue: geo.venue || null,
    address: geo.addressLine1 || null,
    location_label: geo.location || geo.city,
    region_slug: geo.regionSlug,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    airtable_id: chamber.sourcePrefix + ':' + (spec.sourceId || spec.titleMatch || spec.title)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') +
      ':' +
      String(spec.date).slice(0, 10),
  };
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;
  if (spec.imageUrl) patch.image_url = eventImageDbValue(spec.imageUrl);
  if (/online/i.test(geo.city) || /online/i.test(spec.eventFormat || '')) {
    patch.meeting_type = 'Online';
    patch.meeting_link = null;
  }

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

  for (const chamber of CHAMBERS) {
    console.log('\n===', chamber.label, chamber.id);
    const { data: org, error } = await sb
      .from('organisers')
      .select('id, name, listing_status, email, contact_email, website')
      .eq('id', chamber.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!org) {
      console.error('  Organiser not found — skip');
      continue;
    }
    console.log(
      `  · ${org.name} (${org.listing_status}) contact=${org.contact_email || org.email || 'none'}`
    );

    for (const spec of chamber.events) {
      await publishOne(sb, chamber, spec);
    }
  }

  console.log(
    APPLY
      ? '\nDone. Check organiser pages /events/ for new Link Out listings.'
      : '\nRe-run with --apply to write.'
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
