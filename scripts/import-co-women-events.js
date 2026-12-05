#!/usr/bin/env node
/**
 * Seed upcoming public events for Co-Women (https://www.co-women.org/).
 *
 * Skipped: Online coworking / How Are You Really (members-only on Heartbeat).
 * Chai & Chatter next dated public tickets not listed after early Dec 2026.
 *
 * Usage:
 *   node scripts/import-co-women-events.js            # dry-run
 *   node scripts/import-co-women-events.js --apply    # write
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
const SOURCE_PREFIX = 'co-women';
const ORG_ID = 'd6c6e213-e67c-48b9-994e-89c067054625';

const XMAS_IMG =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1194423460%2F249812484671%2F1%2Foriginal.20260926-163504?crop=focalpoint&fit=crop&w=940&auto=format%2Ccompress&q=75&sharp=10&fp-x=0.5&fp-y=0.5&s=98b335446768a0500c895be7cd7e4f92';
const PILATES_IMG =
  'https://co-women.org/wp-content/uploads/2025/10/Sophie-Sheinwald-brand-photographer-Sophie-Sheinwald.jpg';
const TALK_IMG = 'https://co-women.org/wp-content/uploads/2026/11/image-f22cefafb7-768x384.jpg';

/** @type {Array<Record<string, string>>} */
const EVENTS = [
  {
    title: 'Female Founders Christmas Party & Awards 2026',
    titleMatch: 'Female Founders Christmas Party',
    eventType: 'Awards',
    attendanceMode: 'tickets',
    date: '2026-12-16T19:00:00',
    endDate: '2026-12-17T00:00:00',
    venue: 'Nightingale Room, Grand Central',
    addressLine1: '29-30 Surrey Street',
    city: 'Brighton',
    postcode: 'BN1 3PA',
    description:
      "Co-Women's Female Founders Christmas Party & Awards at Brighton's 1920s-inspired Nightingale Room (above Grand Central, next to Brighton Station).\n\nDrinks reception with complimentary bubbles, two-course dinner, entertainment, Co-Women party games, annual awards, DJ and festive goodie bag. Dress code: slip into something spectacular.\n\nOpen to female founders, entrepreneurs and businesswomen (members and guests). Menu choices via the form linked on Eventbrite. Ticket sales may show as ended — check Eventbrite or contact jo@co-women.org for availability.",
    priceNote: 'Ticketed — see Eventbrite',
    priceLabel: 'See Eventbrite',
    bookingUrl: 'https://www.eventbrite.co.uk/e/female-founders-christmas-party-tickets-2002334294777',
    imageUrl: XMAS_IMG,
    sourceId: `${SOURCE_PREFIX}:xmas-awards:2026-12-16`,
  },
  {
    title: "Pilates and Prosecco: women's networking, reimagined",
    titleMatch: 'Pilates and Prosecco',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-13T18:30:00',
    endDate: '2027-01-13T20:30:00',
    venue: 'Fit Box Brighton & Hove',
    addressLine1: '176 Church Road, Basement',
    city: 'Hove',
    postcode: 'BN3 2DJ',
    description:
      'Pilates Society and Co-Women evening: 45 minutes of Pilates at Fitbox Hove (all levels; mats provided), then guided networking with Jo at Paris Wine Bar around the corner.\n\nTicket includes Pilates class, a glass of Prosecco, goodie bag and purposeful conversation prompts. Only 10 spaces. Book via Eventbrite.',
    priceNote: '£27.80',
    priceLabel: '£27.80',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/pilates-and-prosecco-womens-networking-reimagined-tickets-2002544775330',
    imageUrl: PILATES_IMG,
    sourceId: `${SOURCE_PREFIX}:pilates-prosecco:2027-01-13`,
  },
  {
    title: 'Talk at Dinner',
    titleMatch: 'Talk at Dinner',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-27T18:00:00',
    endDate: '2027-01-27T20:30:00',
    venue: 'Higher Ground Cafe',
    addressLine1: '2 Victoria Street',
    city: 'Brighton',
    postcode: 'BN1 3FP',
    description:
      'Co-Women Talk at Dinner at Higher Ground Cafe, Brighton — welcome drink, wholesome dinner, then guided storytelling around the table (opt-out to listen welcome). Confidential, intimate gathering for connection rather than shop talk.\n\nMenu includes hibiscus kombucha, golden coconut spinach daal, GF fudge brownie and honey spiced chai. Limited to 12 seats. Book via Eventbrite.',
    priceNote: '£49.46',
    priceLabel: '£49.46',
    bookingUrl: 'https://www.eventbrite.co.uk/e/talk-at-dinner-tickets-2005515039470',
    imageUrl: TALK_IMG,
    sourceId: `${SOURCE_PREFIX}:talk-at-dinner:2027-01-27`,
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
  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: ORG_ID,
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
    groupId: ORG_ID,
    type: spec.eventType || 'Meeting',
    eventFormat: 'In person',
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

  const { data: org, error } = await sb
    .from('organisers')
    .select('id, name, listing_status, website')
    .eq('id', ORG_ID)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!org) {
    console.error('Co-Women organiser not found');
    process.exit(1);
  }
  console.log(`  · ${org.name} (${org.listing_status}) ${org.website}`);
  console.log('\nSkipped members-only Heartbeat sessions (online coworking / How Are You Really).\n');

  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }

  console.log(APPLY ? 'Done.' : 'Re-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
