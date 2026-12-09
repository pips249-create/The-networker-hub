#!/usr/bin/env node
/**
 * Interactive Business Club (Bristol) — fortnightly networking lunch.
 * Future Inns Cabot Circus, Thu 12:00–14:00, from Jan 2027 (≥7 months).
 * Source calendar: https://www.ibc-bristol.co.uk/events/
 *
 * Usage:
 *   node scripts/import-ibc-bristol-events.js
 *   node scripts/import-ibc-bristol-events.js --apply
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
const ORGANISER_ID = '1a81c367-e5a0-44f1-ac99-fb002c115039';
const RANGE_END = '2027-07-31';
const BOOKING_URL = 'https://www.ibc-bristol.co.uk/events/';
const IMAGE_URL = 'https://www.ibc-bristol.co.uk/wp-content/uploads/2018/03/ibc-logo-retina.png';

const DESCRIPTION = `The Interactive Business Club meets every fortnight at Bristol's Future Inns from 12:00 to 14:00.

Join for a casual networking lunch — meet new people, share ideas, grow your business and enjoy a two-course lunch. Arrive from 11:30 to mingle. One seat per business sector; visitors welcome.

More details and tickets: ibc-bristol.co.uk/events`;

/** Fortnightly Thursdays starting firstDay through endIso. */
function fortnightlyThursdays(firstDay, endIso) {
  const out = [];
  const end = new Date(endIso + 'T12:00:00');
  let d = new Date(firstDay + 'T12:00:00');
  while (d.getDay() !== 4) d.setDate(d.getDate() + 1);
  while (d <= end) {
    out.push(d.toISOString().slice(0, 10));
    d.setDate(d.getDate() + 14);
  }
  return out;
}

function buildEvents() {
  return fortnightlyThursdays('2027-01-07', RANGE_END).map((day) => ({
    title: 'IBC Networking Lunch — Future Inns Bristol',
    titleMatch: 'IBC Networking Lunch',
    eventType: 'Meeting',
    date: `${day}T12:00:00`,
    endDate: `${day}T14:00:00`,
    venue: 'Future Inns',
    addressLine1: 'Cabot Circus, Bond St S',
    city: 'Bristol',
    postcode: 'BS1 3EN',
    description: DESCRIPTION,
    priceLabel: '£20',
    bookingUrl: BOOKING_URL,
    imageUrl: IMAGE_URL,
    sourceId: `ibc-bristol:${day}`,
  }));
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

async function publishOne(sb, spec, geo) {
  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: ORGANISER_ID,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log(`  · skip (already listed): ${spec.title} (${String(spec.date).slice(0, 10)})`);
    if (APPLY && plan.existingRows[0]) await applyLinkOut(sb, plan.existingRows[0].id, spec);
    return plan.existingRows[0] || null;
  }

  const base = {
    title: spec.title,
    groupId: ORGANISER_ID,
    type: spec.eventType || 'Meeting',
    eventFormat: 'In person',
    listingStatus: 'published',
    description: spec.description,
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

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  const { data: org, error } = await sb
    .from('organisers')
    .select('id, name, website')
    .eq('id', ORGANISER_ID)
    .maybeSingle();
  if (error) throw error;
  if (!org) {
    console.error('Interactive Business Club organiser not found');
    process.exit(1);
  }

  const events = buildEvents();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log(`Organiser: ${org.name} (${org.website})`);
  console.log(`Dates: ${events.length} fortnightly Thursdays ${events[0].date.slice(0, 10)} → ${RANGE_END}`);

  const geo = await enrichGeo(events[0]);
  let published = 0;
  let skipped = 0;
  for (const spec of events) {
    const result = await publishOne(sb, spec, geo);
    if (result) published++;
    else skipped++;
  }
  console.log(`Done. published/touched=${published} skipped/dry=${skipped} total=${events.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
