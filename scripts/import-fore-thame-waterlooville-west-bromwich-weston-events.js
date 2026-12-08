#!/usr/bin/env node
/**
 * Fore Business Thame, Waterlooville, West Bromwich, Weston-super-Mare group meetings.
 * Per-occurrence start times (series can mix tee times).
 *
 * Usage:
 *   node scripts/import-fore-thame-waterlooville-west-bromwich-weston-events.js
 *   node scripts/import-fore-thame-waterlooville-west-bromwich-weston-events.js --apply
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
const SOURCE_PREFIX = 'fore-twwbw';
const DATA_PATH = path.join(
  __dirname,
  'data',
  'fore-thame-waterlooville-west-bromwich-weston-events.json'
);

const ORGANISER_WEBSITES = {
  'c22339b5-b187-4766-998e-91ce77c3beb0':
    'https://www.fore-business.com/our-golf-groups/thame-group',
  '199811c5-e858-49a9-9bb1-198f1183497f':
    'https://www.fore-business.com/our-golf-groups/waterlooville-group',
  '1a5ac10c-a873-46e5-86be-2c9c55c5a6ba':
    'https://www.fore-business.com/our-golf-groups/west-bromwich-group',
  '29f17db4-e451-44e0-8eb7-ad75e4c32510':
    'https://www.fore-business.com/our-golf-groups/weston-super-mare-group',
};

function cleanImage(url) {
  const v = eventImageDbValue(url);
  if (!v) return null;
  return v.split('?')[0];
}

function loadEvents() {
  const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  return raw.map((e) => {
    const imageUrl = cleanImage(e.imageUrl);
    if (!imageUrl) throw new Error('Missing image for ' + e.title);
    const day = String(e.date).slice(0, 10);
    return {
      ...e,
      imageUrl,
      titleMatch: e.titleMatch || String(e.title || '').slice(0, 40),
      sourceId:
        SOURCE_PREFIX +
        ':' +
        String(e.organiserId).slice(0, 8) +
        ':' +
        day +
        ':' +
        String(e.title || '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .slice(0, 40),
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
    console.log(
      '  · skip (already listed): ' + spec.title + ' (' + String(spec.date).slice(0, 10) + ')'
    );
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
      '  · would ' +
        (plan.isNewSeries ? 'publish' : 'add dates') +
        ': ' +
        spec.title +
        ' | ' +
        String(spec.date).slice(0, 16) +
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
    location_label: spec.locationLabel || geo.location || geo.city,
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

  console.log(
    '  · published ' + events.length + ': ' + spec.title + ' (' + String(spec.date).slice(0, 10) + ')'
  );
  return events[0];
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const EVENTS = loadEvents();
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log('Fore Thame/Waterlooville/West Bromwich/Weston: ' + EVENTS.length + ' events\n');

  const orgIds = [...new Set(EVENTS.map((e) => e.organiserId))];
  const { data: orgs, error } = await sb
    .from('organisers')
    .select('id,name,listing_status,website')
    .in('id', orgIds);
  if (error) throw new Error(error.message);
  const byId = new Map((orgs || []).map((o) => [o.id, o]));
  for (const id of orgIds) {
    const org = byId.get(id);
    if (!org) {
      console.error('Organiser not found', id);
      process.exit(1);
    }
    console.log('  · ' + org.name + ' (' + org.listing_status + ')');
    const website = ORGANISER_WEBSITES[id];
    if (APPLY && website && org.website !== website) {
      const { error: wErr } = await sb.from('organisers').update({ website }).eq('id', id);
      if (wErr) console.warn('    website update failed', id, wErr.message);
      else console.log('    · website → ' + website);
    }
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
