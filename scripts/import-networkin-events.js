#!/usr/bin/env node
/**
 * NetworkIN — team meetings, training & workshops as Link Out series.
 * Occurrences for the same team are grouped into one recurring series.
 *
 * Usage:
 *   node scripts/import-networkin-events.js
 *   node scripts/import-networkin-events.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { createGroup } = require('../api/_lib/supabase-organiser');
const {
  createEvent,
  createEventsForOccurrences,
  resolveSeriesGroupId,
} = require('../api/_lib/supabase-organiser-events');
const { deriveLocationFields, resolveRegionSlug, parseOutcode } = require('../api/_lib/uk-outcode');
const { geocodeUkPostcode } = require('../api/_lib/postcode-geocode');
const { eventImageDbValue } = require('../api/_lib/event-image');
const {
  CHECKOUT_LINK_OUT,
  normalizeExternalBookingUrl,
  normalizeExternalPriceLabel,
} = require('../api/_lib/connected-booking-util');
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'networkin';
const DATA_PATH = path.join(__dirname, 'data', 'networkin-events.json');

function cleanImage(url) {
  const v = eventImageDbValue(url);
  return v ? v.split('?')[0] : null;
}

function sourceId(organiserId, day, title) {
  return (
    SOURCE_PREFIX +
    ':' +
    String(organiserId).slice(0, 8) +
    ':' +
    day +
    ':' +
    String(title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40)
  );
}

async function enrichGeo(spec) {
  if (/online/i.test(spec.eventFormat || '')) {
    return {
      venue: null,
      addressLine1: null,
      city: null,
      postcode: null,
      location: 'Online',
      outcode: null,
      lat: null,
      lng: null,
      regionSlug: null,
    };
  }
  const postcode = String(spec.postcode || '').trim();
  const venue = String(spec.venue || '').trim();
  const addressLine1 = String(spec.addressLine1 || '').trim();
  let city = String(spec.city || '').trim();
  let outcode = parseOutcode(postcode) || '';
  let lat = null;
  let lng = null;
  const derived = deriveLocationFields({ venue, addressLine1, city, postcode });
  if (postcode) {
    try {
      const geo = await geocodeUkPostcode(postcode);
      if (geo) {
        if (geo.latitude != null) lat = geo.latitude;
        if (geo.longitude != null) lng = geo.longitude;
        if (!city && geo.city) city = geo.city;
        if (!outcode && geo.outcode) outcode = geo.outcode;
      }
    } catch (_) {
      /* optional */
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

async function ensureOrg(sb, block) {
  const name = block.organiserName;
  const { data: existing } = await sb
    .from('organisers')
    .select('id, name, listing_status, website, photo_url')
    .or('name.eq.NetworkIN,name.ilike.NetworkIN')
    .limit(5);
  let org = (existing || []).find((o) => String(o.name || '').trim() === 'NetworkIN');
  if (!org) {
    const { data: loose } = await sb
      .from('organisers')
      .select('id, name, listing_status, website, photo_url')
      .eq('name', 'NetworkIN')
      .maybeSingle();
    org = loose || null;
  }

  if (!APPLY) {
    console.log(org ? '  · org exists: ' + org.id : '  · would create organiser: ' + name);
    return org ? org.id : null;
  }

  if (!org) {
    org = await createGroup({
      name,
      website: block.website || null,
      description: block.description || null,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      logoUrl: block.logoUrl || null,
    });
    console.log('  · created organiser ' + org.id);
  } else {
    const patch = {
      listing_status: 'published',
      website: block.website || org.website,
      description: block.description || null,
    };
    if (block.logoUrl && !org.photo_url) patch.photo_url = block.logoUrl;
    const { error } = await sb.from('organisers').update(patch).eq('id', org.id);
    if (error) console.warn('    org patch failed', error.message);
    else console.log('  · updated organiser ' + org.id);
  }

  await assignUniqueOrganiserSlug(sb, org.id, name);
  return org.id;
}

async function applyLinkOut(sb, eventId, bookingUrl, priceLabel, airtableId) {
  const { error } = await sb
    .from('events')
    .update({
      checkout_mode: CHECKOUT_LINK_OUT,
      external_booking_url: normalizeExternalBookingUrl(bookingUrl),
      external_price_label: normalizeExternalPriceLabel(priceLabel),
      ticket_sales_enabled: true,
      airtable_id: airtableId || null,
    })
    .eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
}

function bookingForDay(spec, day) {
  const hit = (spec.dates || []).find((d) => d.day === day);
  return (
    (hit && (hit.website || hit.url)) ||
    spec.bookingUrl ||
    (hit && hit.url) ||
    'https://www.networkin.uk/events/'
  );
}

async function publishSeries(sb, organiserId, spec) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return null;
  }

  const occurrences = (spec.dates || []).map((d) => ({
    date: d.day + 'T' + (d.start || '10:00:00'),
    endDate: d.day + 'T' + (d.end || '12:00:00'),
  }));
  if (!occurrences.length) {
    console.log('  · skip (no dates): ' + spec.title);
    return null;
  }

  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log('  · skip (already listed): ' + spec.title + ' × ' + occurrences.length);
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        await applyLinkOut(
          sb,
          row.id,
          bookingForDay(spec, day),
          spec.priceLabel,
          sourceId(organiserId, day, spec.title)
        );
        await sb
          .from('events')
          .update({
            image_url: eventImageDbValue(imageUrl),
            photo_url: eventImageDbValue(imageUrl),
            description: spec.description,
            event_type: spec.eventType || 'Meeting',
          })
          .eq('id', row.id);
      }
    }
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec);
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: spec.eventFormat || 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
  };

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      '  · would publish: ' +
        spec.title +
        ' × ' +
        toCreate.length +
        (plan.isNewSeries ? '' : ' missing') +
        ' | ' +
        (spec.eventType || 'Meeting') +
        ' | ' +
        spec.priceLabel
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
    const result = await createEventsForOccurrences(base, toCreate, seriesGroupId);
    events = (result && result.events) || [];
  }

  for (const ev of events) {
    const day = String(ev.date || ev.starts_at || '').slice(0, 10);
    const patch = {
      location_label: geo.location || (spec.eventFormat === 'Online' ? 'Online' : geo.city),
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: eventImageDbValue(imageUrl),
      photo_url: eventImageDbValue(imageUrl),
      event_type: spec.eventType || 'Meeting',
      description: spec.description,
    };
    if (spec.eventFormat === 'Online') {
      patch.city = null;
      patch.venue = null;
      patch.meeting_type = 'Online';
    } else {
      if (geo.city) patch.city = geo.city;
      if (geo.venue) patch.venue = geo.venue;
      if (geo.addressLine1) patch.address = geo.addressLine1;
      if (geo.postcode) patch.postcode = geo.postcode;
      if (geo.outcode) patch.outcode = geo.outcode;
      if (geo.regionSlug) patch.region_slug = geo.regionSlug;
      if (geo.lat != null) patch.latitude = geo.lat;
      if (geo.lng != null) patch.longitude = geo.lng;
      patch.meeting_type = 'In person';
    }
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(
      sb,
      ev.id,
      bookingForDay(spec, day || String(toCreate[0].date).slice(0, 10)),
      spec.priceLabel,
      sourceId(organiserId, day || String(toCreate[0].date).slice(0, 10), spec.title)
    );
  }

  console.log('  · published ' + events.length + ': ' + spec.title);
  return events[0];
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log('\n== NetworkIN ==');
  console.log(
    '  · ' +
      (raw.events || []).length +
      ' series / ' +
      (raw.events || []).reduce((n, e) => n + (e.dates || []).length, 0) +
      ' dates'
  );
  const organiserId = await ensureOrg(sb, raw);
  for (const ev of raw.events || []) {
    await publishSeries(sb, organiserId, ev);
  }
  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
