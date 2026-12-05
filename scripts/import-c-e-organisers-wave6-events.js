#!/usr/bin/env node
/**
 * Wave 6: CWFE Connect & Grow, Connect over a cuppa, Connect & Collaborate Telford.
 *
 * Usage:
 *   node scripts/import-c-e-organisers-wave6-events.js --apply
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
const SOURCE_PREFIX = 'c-e-wave6';

const ORGS = {
  cwfe: '1546bc28-287b-449b-949e-b47aa2cad65f',
  cuppa: '2089efd6-0c01-4def-b316-c17f317ff197',
  telford: '6f5efc61-2af2-42d3-9e89-f9ff14c4d6af',
};

const CWFE_IMG =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1197052343%2F1986878931213%2F1%2Foriginal.20261102-024850?w=940&auto=format%2Ccompress&q=75';
const CUPPA_IMG =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1197642383%2F1986878931213%2F1%2Foriginal.20261110-001633?w=940&auto=format%2Ccompress&q=75';
const TELFORD_IMG = 'https://hellotelford.co.uk/wp-content/uploads/hello-telford-logo.png';

/** @type {Array<Record<string, string>>} */
const EVENTS = [
  {
    organiserKey: 'cwfe',
    title: 'Connect and Grow Morning for Women Entrepreneurs',
    titleMatch: 'Connect and Grow Morning',
    eventType: 'Meeting',
    date: '2026-12-17T10:00:00',
    endDate: '2026-12-17T12:00:00',
    venue: 'Another Brother Canary Wharf',
    addressLine1: '20 Crossharbour Plaza',
    city: 'London',
    postcode: 'E14 9YF',
    description:
      'CWFE Connect & Grow morning for women entrepreneurs and freelancers. Book via Eventbrite (may require membership for some sessions).',
    priceLabel: 'See Eventbrite',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/connect-and-grow-morning-for-women-entrepreneurs-and-freelancers-tickets-1979937855424',
    imageUrl: CWFE_IMG,
    sourceId: `${SOURCE_PREFIX}:cwfe-cg:2026-12-17`,
  },
  {
    organiserKey: 'cuppa',
    title: 'Connect Over A Cuppa – Taking the Lead',
    titleMatch: 'Taking the Lead: Building the Next Chapter',
    eventType: 'Workshop',
    date: '2026-12-17T09:00:00',
    endDate: '2026-12-17T11:00:00',
    venue: 'Everyman Harrogate',
    addressLine1: 'Station Parade',
    city: 'Harrogate',
    postcode: 'HG1 1HQ',
    description:
      'Connect Over A Cuppa workshop: Taking the Lead — building the next chapter of an established business. Book via Eventbrite.',
    priceLabel: '£11',
    bookingUrl: 'https://www.eventbrite.co.uk/e/connect-over-a-cuppa-tickets-167335752741',
    imageUrl: CUPPA_IMG,
    sourceId: `${SOURCE_PREFIX}:cuppa:2026-12-17`,
  },
  {
    organiserKey: 'cuppa',
    title: 'Connect Over A Cuppa – Jan 2027 (Mindset)',
    titleMatch: 'Connect Over A Cuppa - Jan 2027',
    eventType: 'Workshop',
    date: '2027-01-21T09:00:00',
    endDate: '2027-01-21T11:00:00',
    venue: 'Everyman Harrogate',
    addressLine1: 'Station Parade',
    city: 'Harrogate',
    postcode: 'HG1 1HQ',
    description:
      'Connect Over A Cuppa January 2027: Is Mindset Holding Your Business Back? Book via Eventbrite.',
    priceLabel: '£11',
    bookingUrl: 'https://www.eventbrite.co.uk/e/connect-over-a-cuppa-jan-2027-tickets-2003656771340',
    imageUrl: CUPPA_IMG,
    sourceId: `${SOURCE_PREFIX}:cuppa:2027-01-21`,
  },
  {
    organiserKey: 'cuppa',
    title: 'Connect Over A Cuppa – Small by Design',
    titleMatch: 'Small by design',
    eventType: 'Workshop',
    date: '2027-02-18T09:00:00',
    endDate: '2027-02-18T11:00:00',
    venue: 'Everyman Harrogate',
    addressLine1: 'Station Parade',
    city: 'Harrogate',
    postcode: 'HG1 1HQ',
    description:
      'Connect Over A Cuppa: Small by design — building a business on your own terms. Details on the organiser site / Eventbrite.',
    priceLabel: 'See Eventbrite',
    bookingUrl: 'https://connectoveracuppa.co.uk/',
    imageUrl: CUPPA_IMG,
    sourceId: `${SOURCE_PREFIX}:cuppa:2027-02-18`,
  },
  {
    organiserKey: 'telford',
    title: 'Telford Network Club – January',
    titleMatch: 'Telford Network Club',
    eventType: 'Meeting',
    date: '2027-01-21T07:45:00',
    endDate: '2027-01-21T09:30:00',
    venue: 'The Sutherland',
    addressLine1: 'Wellington Road',
    city: 'Telford',
    postcode: 'TF2 8NG',
    description:
      'Telford Network Club breakfast networking via Hello Telford / Shropshire Chamber. Book by email via the event page.',
    priceLabel: 'Guest / members',
    bookingUrl: 'https://hellotelford.co.uk/event/telford-network-club-2/',
    imageUrl: TELFORD_IMG,
    sourceId: `${SOURCE_PREFIX}:telford:2027-01-21`,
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

  console.log(`\nWave 6: ${EVENTS.length} events.\n`);
  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }
  console.log(APPLY ? 'Done.' : 'Re-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
