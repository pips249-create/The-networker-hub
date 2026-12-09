#!/usr/bin/env node
/**
 * Movers & Shakers (Savoy breakfasts) + Delegate Wranglers webinars only +
 * Property Directors Club (create organiser, monthly Hull series).
 *
 * Usage:
 *   node scripts/import-movers-shakers-dw-pdc-events.js
 *   node scripts/import-movers-shakers-dw-pdc-events.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { createGroup } = require('../api/_lib/supabase-organiser');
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
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'ms-dw-pdc';
const DATA_PATH = path.join(__dirname, 'data', 'movers-shakers-dw-pdc-events.json');

function cleanImage(url) {
  const v = eventImageDbValue(url);
  if (!v) return null;
  return v.split('?')[0];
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
  if (postcode) {
    try {
      const geo = await geocodeUkPostcode(postcode);
      if (geo) {
        if (geo.latitude != null) lat = geo.latitude;
        if (geo.longitude != null) lng = geo.longitude;
        if (!city && geo.city) city = geo.city;
      }
    } catch (_) {}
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

async function applyLinkOut(sb, eventId, bookingUrl, priceLabel) {
  const patch = {
    checkout_mode: CHECKOUT_LINK_OUT,
    external_booking_url: normalizeExternalBookingUrl(bookingUrl),
    ticket_sales_enabled: true,
  };
  const label = normalizeExternalPriceLabel(priceLabel || '');
  if (label) patch.external_price_label = label;
  const { error } = await sb.from('events').update(patch).eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
}

async function ensurePdcOrganiser(sb, createOrg) {
  const { data: existing } = await sb
    .from('organisers')
    .select('id,name,listing_status,website')
    .ilike('name', createOrg.name)
    .maybeSingle();
  if (existing && existing.id) {
    if (APPLY) {
      const patch = {};
      if (existing.listing_status !== 'published') patch.listing_status = 'published';
      if (createOrg.website && existing.website !== createOrg.website) patch.website = createOrg.website;
      if (Object.keys(patch).length) await sb.from('organisers').update(patch).eq('id', existing.id);
      await assignUniqueOrganiserSlug(sb, existing.id, createOrg.name);
    }
    console.log('  · PDC organiser ' + existing.id);
    return existing.id;
  }
  if (!APPLY) {
    console.log('  · would create ' + createOrg.name);
    return null;
  }
  const created = await createGroup({
    name: createOrg.name,
    website: createOrg.website,
    description: createOrg.description,
    contactEmail: null,
    listingStatus: 'published',
    verificationStatus: 'Pending',
  });
  await sb
    .from('organisers')
    .update({
      email: null,
      contact_email: null,
      photo_url: 'https://www.google.com/s2/favicons?domain=' + createOrg.photoDomain + '&sz=128',
    })
    .eq('id', created.id);
  await assignUniqueOrganiserSlug(sb, created.id, createOrg.name);
  console.log('  · created ' + createOrg.name + ' (' + created.id + ')');
  return created.id;
}

function sourceId(organiserId, day, title) {
  return (
    SOURCE_PREFIX +
    ':' +
    String(organiserId || 'pending').slice(0, 8) +
    ':' +
    day +
    ':' +
    String(title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40)
  );
}

async function publishSingle(sb, spec) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) throw new Error('Missing image for ' + spec.title);
  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: spec.organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log('  · skip (already listed): ' + spec.title + ' (' + String(spec.date).slice(0, 10) + ')');
    if (APPLY && plan.existingRows[0]) {
      await applyLinkOut(sb, plan.existingRows[0].id, spec.bookingUrl, spec.priceLabel);
      await sb
        .from('events')
        .update({
          image_url: eventImageDbValue(imageUrl),
          photo_url: eventImageDbValue(imageUrl),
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
    photoUrl: imageUrl,
  };

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      '  · would publish: ' + spec.title + ' | ' + String(spec.date).slice(0, 16) + ' | ' + (spec.priceLabel || '')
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

  const day = String(spec.date).slice(0, 10);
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
    airtable_id: sourceId(spec.organiserId, day, spec.title),
    image_url: eventImageDbValue(imageUrl),
    photo_url: eventImageDbValue(imageUrl),
  };
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;

  for (const ev of events) {
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(sb, ev.id, spec.bookingUrl, spec.priceLabel);
  }
  console.log('  · published ' + events.length + ': ' + spec.title + ' (' + day + ')');
  return events[0];
}

async function publishSeries(sb, spec) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) throw new Error('Missing image for ' + spec.title);
  if (!spec.organiserId) {
    console.log('  · skip series (no organiser yet): ' + spec.title);
    return;
  }
  const occurrences = spec.occurrences.map((o) => ({
    date: o.date,
    endDate: o.endDate || o.date,
  }));
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: spec.organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log('  · skip (series already listed): ' + spec.title + ' (' + occurrences.length + ' dates)');
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        await applyLinkOut(sb, row.id, spec.bookingUrl, spec.priceLabel);
        await sb
          .from('events')
          .update({
            image_url: eventImageDbValue(imageUrl),
            photo_url: eventImageDbValue(imageUrl),
          })
          .eq('id', row.id);
      }
    }
    return;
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
    photoUrl: imageUrl,
  };

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      '  · would ' +
        (plan.isNewSeries ? 'publish' : 'add dates') +
        ' series: ' +
        spec.title +
        ' | ' +
        toCreate.map((o) => String(o.date).slice(0, 10)).join(', ')
    );
    return;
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

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const day = String(ev.starts_at || toCreate[i]?.date || toCreate[0].date).slice(0, 10);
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
      airtable_id: sourceId(spec.organiserId, day, spec.title) + '-' + String(ev.id).slice(0, 8),
      image_url: eventImageDbValue(imageUrl),
      photo_url: eventImageDbValue(imageUrl),
    };
    if (geo.lat != null) patch.latitude = geo.lat;
    if (geo.lng != null) patch.longitude = geo.lng;
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(sb, ev.id, spec.bookingUrl, spec.priceLabel);
  }
  console.log('  · published series ' + events.length + ' new: ' + spec.title);
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const data = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  console.log('\nMovers & Shakers');
  for (const spec of data.movers) {
    await publishSingle(sb, { ...spec, imageUrl: cleanImage(spec.imageUrl) });
  }

  console.log('\nDelegate Wranglers webinars (business only; Thursday Property Club date is past)');
  for (const series of data.dwWebinars.series) {
    await publishSeries(sb, {
      ...series,
      organiserId: data.dwWebinars.organiserId,
      bookingUrl: data.dwWebinars.bookingUrl,
      imageUrl: data.dwWebinars.imageUrl,
      city: 'Online',
      venue: 'Online',
      locationLabel: 'Online',
    });
  }

  console.log('\nProperty Directors Club');
  const pdcOrgId = await ensurePdcOrganiser(sb, data.pdc.createOrg);
  const pdc = data.pdc.series;
  await publishSeries(sb, {
    ...pdc,
    organiserId: pdcOrgId,
    occurrences: pdc.dates.map((day) => ({
      date: day + 'T' + pdc.startTime + ':00',
      endDate: day + 'T' + pdc.endTime + ':00',
    })),
  });

  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
