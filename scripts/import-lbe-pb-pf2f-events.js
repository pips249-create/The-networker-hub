#!/usr/bin/env node
/**
 * London Built Environment + Property Breakfast + Property Face 2 Face Link Outs.
 *
 * Usage:
 *   node scripts/import-lbe-pb-pf2f-events.js
 *   node scripts/import-lbe-pb-pf2f-events.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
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
const { normalizeEventType } = require('../api/_lib/event-types');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'lbe-pb-pf2f';
const DATA_PATH = path.join(__dirname, 'data', 'lbe-pb-pf2f-events.json');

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
  const locationLabel =
    String(spec.locationLabel || '').trim() || derived.location || city || venue || '';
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

async function applyLinkOut(sb, eventId, bookingUrl, priceLabel, airtableId) {
  const patch = {
    checkout_mode: CHECKOUT_LINK_OUT,
    external_booking_url: normalizeExternalBookingUrl(bookingUrl),
    external_price_label: normalizeExternalPriceLabel(priceLabel),
    ticket_sales_enabled: true,
  };
  if (airtableId) patch.airtable_id = airtableId;
  const { error } = await sb.from('events').update(patch).eq('id', eventId);
  if (error) console.warn('Link Out failed', eventId, error.message);
}

async function ensureOrg(sb, block) {
  const patch = {
    listing_status: 'published',
    website: block.website || null,
  };
  if (block.photoUrl) patch.photo_url = block.photoUrl;
  if (block.organiserName) patch.name = block.organiserName;
  const { error } = await sb.from('organisers').update(patch).eq('id', block.organiserId);
  if (error) console.warn('org update', block.organiserName, error.message);
  if (APPLY) {
    await assignUniqueOrganiserSlug(sb, block.organiserId, block.slugHint || block.organiserName);
  }
}

async function publishOne(sb, spec) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return null;
  }
  const day = String(spec.date).slice(0, 10);
  const sid = sourceId(spec.organiserId, day, spec.title);
  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: spec.organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log('  · skip (already listed): ' + spec.title + ' (' + day + ')');
    if (APPLY && plan.existingRows[0]) {
      await applyLinkOut(sb, plan.existingRows[0].id, spec.bookingUrl, spec.priceLabel, sid);
      await sb
        .from('events')
        .update({
          image_url: eventImageDbValue(imageUrl),
          photo_url: eventImageDbValue(imageUrl),
          event_type: normalizeEventType(spec.eventType || 'Meeting'),
          description: spec.description,
        })
        .eq('id', plan.existingRows[0].id);
    }
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec);
  const base = {
    title: spec.title,
    groupId: spec.organiserId,
    type: normalizeEventType(spec.eventType || 'Meeting'),
    eventFormat: spec.eventFormat || 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue,
    addressLine1: geo.addressLine1,
    city: geo.city,
    postcode: geo.postcode,
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
  };

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      '  · would publish: ' +
        spec.title +
        ' | ' +
        String(spec.date).slice(0, 16) +
        ' | ' +
        (spec.priceLabel || '') +
        ' | ' +
        base.type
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
        date: toCreate[0].date,
        endDate: toCreate[0].endDate,
        seriesGroupId,
      }),
    ];
  } else {
    events = await createEventsForOccurrences({
      ...base,
      occurrences: toCreate,
      seriesGroupId,
    });
  }

  for (const ev of events || []) {
    await applyLinkOut(sb, ev.id, spec.bookingUrl, spec.priceLabel, sid);
    if (geo.lat != null || geo.lng != null || geo.regionSlug || geo.outcode) {
      await sb
        .from('events')
        .update({
          latitude: geo.lat,
          longitude: geo.lng,
          outcode: geo.outcode || null,
          region_slug: geo.regionSlug || null,
          location_label: geo.location || null,
        })
        .eq('id', ev.id);
    }
    console.log('  · published: ' + spec.title + ' (' + day + ')');
  }
  return (events && events[0]) || null;
}

async function main() {
  if (!isSupabaseConfigured()) throw new Error('Missing Supabase');
  const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY' : 'DRY-RUN');

  for (const key of ['londonBuiltEnvironment', 'propertyBreakfast', 'propertyFace2Face']) {
    const block = raw[key];
    console.log('\n== ' + block.organiserName + ' ==');
    await ensureOrg(sb, block);
    for (const ev of block.events || []) {
      await publishOne(sb, {
        ...ev,
        organiserId: block.organiserId,
      });
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
