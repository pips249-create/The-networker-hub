#!/usr/bin/env node
/**
 * All Grafters Super Groups fortnightlies under parent organiser `grafters`.
 *
 * Usage:
 *   node scripts/import-grafters-parent-all-wave1.js
 *   node scripts/import-grafters-parent-all-wave1.js --apply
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
const SOURCE_PREFIX = 'grafters-parent-w1';
const DATA_PATH = path.join(__dirname, 'data', 'grafters-parent-all-wave1.json');

function cleanImage(url) {
  const v = eventImageDbValue(url);
  if (!v) return null;
  return v.split('?')[0];
}

function loadGrouped() {
  const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const bySeries = new Map();
  for (const e of raw) {
    const imageUrl = cleanImage(e.imageUrl);
    if (!imageUrl) throw new Error('Missing image for ' + e.title);
    const key = e.seriesKey || e.title;
    if (!bySeries.has(key)) {
      bySeries.set(key, {
        ...e,
        imageUrl,
        titleMatch: e.titleMatch || String(e.title || '').slice(0, 40),
        occurrences: [],
      });
    }
    const g = bySeries.get(key);
    g.occurrences.push({ date: e.date, endDate: e.endDate || e.date });
    g.imageUrl = imageUrl;
  }
  for (const g of bySeries.values()) {
    g.occurrences.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  }
  return [...bySeries.values()];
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
  const locationLabel =
    spec.locationLabel ||
    [venue, addressLine1, city, postcode].filter(Boolean).join(', ') ||
    city ||
    venue;
  const regionSlug = resolveRegionSlug({ outcode, city, postcode }) || derived.regionSlug || null;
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

async function publishSeries(sb, spec) {
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: spec.organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences: spec.occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log(
      '  · skip (already listed): ' +
        spec.title +
        ' (' +
        plan.already.length +
        ' dates)'
    );
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        await applyLinkOut(sb, row.id, spec);
      }
    }
    return { created: 0, skipped: plan.already.length };
  }

  const missing = plan.isNewSeries ? spec.occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      '  · would ' +
        (plan.isNewSeries ? 'publish' : 'add') +
        ' ' +
        missing.length +
        ' dates: ' +
        spec.title +
        (plan.already.length ? ' (keep ' + plan.already.length + ' existing)' : '')
    );
    return { created: 0, skipped: plan.already.length };
  }

  const geo = await enrichGeo(spec);
  const firstDay = String(missing[0].date).slice(0, 10);
  const sourceId =
    SOURCE_PREFIX +
    ':' +
    String(spec.seriesKey || spec.title)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40) +
    ':' +
    firstDay;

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

  const seriesGroupId =
    plan.seriesGroupId || resolveSeriesGroupId(null, missing.length + plan.existingRows.length);

  let events;
  if (missing.length === 1) {
    events = [
      await createEvent({
        ...base,
        seriesGroupId,
        date: missing[0].date,
        endDate: missing[0].endDate,
      }),
    ];
  } else {
    const result = await createEventsForOccurrences(
      { ...base, seriesGroupId },
      missing,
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
    location_label: spec.locationLabel || geo.location || geo.city,
    region_slug: geo.regionSlug || null,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    airtable_id: sourceId,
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

  console.log(
    '  · published ' +
      events.length +
      ': ' +
      spec.title +
      (plan.already.length ? ' (+' + plan.already.length + ' already listed)' : '')
  );
  return { created: events.length, skipped: plan.already.length };
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const SERIES = loadGrouped();
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log(
    'Grafters parent all-groups: ' +
      SERIES.length +
      ' series / ' +
      SERIES.reduce((n, s) => n + s.occurrences.length, 0) +
      ' dates\n'
  );

  let created = 0;
  let skipped = 0;
  for (const spec of SERIES) {
    const r = await publishSeries(sb, spec);
    created += r.created;
    skipped += r.skipped;
  }
  console.log(
    APPLY
      ? '\nDone. created=' + created + ' skippedExisting=' + skipped
      : '\nRe-run with --apply to write. wouldTouchSeries=' + SERIES.length
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
