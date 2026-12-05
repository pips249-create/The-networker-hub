#!/usr/bin/env node
/**
 * Import Y&NY Growth Hub webinars/workshops + Herefordshire Growth Hub
 * surgeries/workshops (Link Out + cover images).
 *
 * Data: scripts/data/yny-hereford-workshops.json
 *
 * Usage:
 *   node scripts/import-yny-hereford-workshops.js
 *   node scripts/import-yny-hereford-workshops.js --apply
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
const SOURCE_PREFIX = 'yny-hereford-w1';
const DATA_PATH = path.join(__dirname, 'data', 'yny-hereford-workshops.json');

function loadEvents() {
  const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const rows = [...(raw.yny || []), ...(raw.hereford || [])];
  return rows.map((row) => {
    const day = String(row.date).slice(0, 10);
    const slug = String(row.title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48);
    const imageUrl = eventImageDbValue(row.imageUrl);
    if (!imageUrl) throw new Error('Missing image for ' + row.title);
    return {
      organiserId: row.organiserId,
      title: row.title,
      titleMatch: row.title.slice(0, 42),
      eventType: row.eventType || 'Workshop',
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
      imageUrl: imageUrl.split('?')[0],
      sourceId: `${SOURCE_PREFIX}:${row.organiserId.slice(0, 8)}:${day}:${slug}`,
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
          event_type: spec.eventType,
        })
        .eq('id', plan.existingRows[0].id);
    }
    return 'skip';
  }

  const geo = await enrichGeo(spec);
  const base = {
    title: spec.title,
    groupId: spec.organiserId,
    type: spec.eventType || 'Workshop',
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
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: [${spec.eventType}] ${spec.title} | ${String(spec.date).slice(0, 16)}`
    );
    return 'dry';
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
    event_type: spec.eventType,
  };
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;

  for (const ev of events) {
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(sb, ev.id, spec);
  }

  console.log(`  · published ${events.length}: ${spec.title} (${String(spec.date).slice(0, 10)})`);
  return 'ok';
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const EVENTS = loadEvents();
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log(`YNY + Herefordshire: ${EVENTS.length} events.\n`);

  const orgIds = [...new Set(EVENTS.map((e) => e.organiserId))];
  const { data: orgs, error } = await sb.from('organisers').select('id,name').in('id', orgIds);
  if (error) throw new Error(error.message);
  for (const o of orgs || []) console.log(`  · ${o.name}`);
  console.log('');

  let published = 0;
  let skipped = 0;
  for (const spec of EVENTS) {
    const r = await publishOne(sb, spec);
    if (r === 'ok') published += 1;
    if (r === 'skip') skipped += 1;
  }
  console.log(APPLY ? `\nDone. published=${published} skipped=${skipped}` : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
