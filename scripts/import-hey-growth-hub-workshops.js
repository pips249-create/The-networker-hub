#!/usr/bin/env node
/**
 * Import Hull & East Yorkshire Business Support workshops from
 * erycevents.evolutive.co.uk onto HEY Growth Hub (Link Out + cover image).
 *
 * Data: scripts/data/hey-workshops.json (scraped from Evolutive search).
 * Skips the Manufacturing Network Christmas event (already imported in F–H wave 3).
 *
 * Usage:
 *   node scripts/import-hey-growth-hub-workshops.js
 *   node scripts/import-hey-growth-hub-workshops.js --apply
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
const SOURCE_PREFIX = 'hey-workshops';
const HEY_ORG = '6e3e85fa-d0cb-4c6f-9892-8b8f1a4865d4';
const DATA_PATH = path.join(__dirname, 'data', 'hey-workshops.json');
const COVER =
  'https://eryc.evolutive.co.uk/store/documents/standard/966978_bcNW74hpc7ndRa4vcKQ5GeXI2kSlMpKh.png';

function loadEvents() {
  const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  return raw.map((row) => {
    const day = String(row.date).slice(0, 10);
    const slug = String(row.title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    return {
      organiserId: HEY_ORG,
      title: row.title,
      titleMatch: row.title.slice(0, 40),
      eventType: row.eventType || 'Meeting',
      eventFormat: row.eventFormat || 'In person',
      date: row.date,
      endDate: row.endDate || row.date,
      venue: row.venue || '',
      addressLine1: row.addressLine1 || '',
      city: row.city || '',
      postcode: row.postcode || '',
      description: String(row.description || '').trim(),
      priceLabel: row.priceLabel || 'Free',
      bookingUrl: row.bookingUrl,
      imageUrl: eventImageDbValue(row.imageUrl || COVER) || COVER,
      sourceId: `${SOURCE_PREFIX}:${row.id || slug}:${day}`,
    };
  });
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
      regionSlug: 'yorkshire',
    };
  }
  const locationLabel = derived.location || city || venue || '';
  const regionSlug =
    resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || 'yorkshire';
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
  const { error } = await sb
    .from('events')
    .update({
      checkout_mode: CHECKOUT_LINK_OUT,
      external_booking_url: normalizeExternalBookingUrl(spec.bookingUrl),
      external_price_label: normalizeExternalPriceLabel(spec.priceLabel),
      ticket_sales_enabled: true,
    })
    .eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
}

async function publishOne(sb, spec) {
  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: spec.organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log(`  · skip (already listed): ${spec.title} (${String(spec.date).slice(0, 10)})`);
    if (APPLY && plan.existingRows[0]) {
      await applyLinkOut(sb, plan.existingRows[0].id, spec);
      await sb
        .from('events')
        .update({
          image_url: eventImageDbValue(spec.imageUrl),
          photo_url: eventImageDbValue(spec.imageUrl),
        })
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
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: ${spec.title} | ${String(spec.date).slice(0, 16)} | ${geo.city || spec.eventFormat}`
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

  console.log(`  · published ${events.length}: ${spec.title} (${String(spec.date).slice(0, 10)})`);
  return events[0];
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  if (!fs.existsSync(DATA_PATH)) {
    console.error('Missing data file', DATA_PATH);
    process.exit(1);
  }

  const EVENTS = loadEvents();
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log(`HEY workshops: ${EVENTS.length} events.\n`);

  const { data: org, error } = await sb
    .from('organisers')
    .select('id,name,listing_status')
    .eq('id', HEY_ORG)
    .single();
  if (error || !org) throw new Error(error?.message || 'HEY Growth Hub not found');
  console.log(`  · ${org.name} (${org.listing_status})\n`);

  let published = 0;
  let skipped = 0;
  for (const spec of EVENTS) {
    const before = published;
    const row = await publishOne(sb, spec);
    if (!APPLY) continue;
    if (row && String(spec.sourceId)) {
      // count only newly published lines from log is harder; approximate via plan outcome
    }
  }

  // recount from logs is fine; print summary by re-query
  if (APPLY) {
    const { count } = await sb
      .from('events')
      .select('id', { count: 'exact', head: true })
      .eq('organiser_id', HEY_ORG)
      .like('airtable_id', `${SOURCE_PREFIX}%`);
    console.log(`\nDone. HEY workshop rows tagged ${SOURCE_PREFIX}: ${count}`);
  } else {
    console.log('\nRe-run with --apply to write.');
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
