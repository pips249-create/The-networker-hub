#!/usr/bin/env node
/**
 * Link Outs for Northern Housing Consortium, NBCC (business only), Nottingham Partners.
 * Booking URLs point at organiser event pages — not Eventbrite.
 *
 *   node scripts/import-nhc-nbcc-nottingham-partners-events.js
 *   node scripts/import-nhc-nbcc-nottingham-partners-events.js --apply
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
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');

const APPLY = process.argv.includes('--apply');
const DATA = path.join(__dirname, 'data', 'nhc-nbcc-nottingham-partners-events.json');
const SOURCE_PREFIX = 'nhc-nbcc-np';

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

async function patchOrganiser(sb, block) {
  if (!APPLY) return;
  const patch = {
    listing_status: 'published',
    website: block.website || null,
    description: block.description || null,
  };
  if (block.email) {
    patch.email = block.email;
    patch.contact_email = block.email;
  }
  if (block.logoUrl) patch.photo_url = block.logoUrl;
  if (block.industries && block.industries.length) {
    patch.industries = normalizeEventNicheTags(block.industries);
  }
  const { error } = await sb.from('organisers').update(patch).eq('id', block.organiserId);
  if (error) console.warn('  org patch failed', error.message);
  else console.log('  · organiser profile refreshed');
}

async function publishOne(sb, organiserId, spec) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return;
  }

  const endDay = spec.endDay || spec.day;
  const endTime = String(spec.end || '17:00:00');
  const endIso = /T/.test(endTime) ? endTime : endDay + 'T' + endTime;
  const occurrences = [
    {
      date: spec.day + 'T' + (spec.start || '09:00:00'),
      endDate: endIso,
    },
  ];

  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  const niches = normalizeEventNicheTags(spec.industries || []);

  if (plan.allDatesExist) {
    console.log('  · already listed: ' + spec.title + ' (' + spec.day + ')');
    if (APPLY) {
      const row = plan.existingRows[0];
      await applyLinkOut(
        sb,
        row.id,
        spec.bookingUrl,
        spec.priceLabel,
        sourceId(organiserId, spec.day, spec.title)
      );
      await sb
        .from('events')
        .update({
          image_url: eventImageDbValue(imageUrl),
          photo_url: eventImageDbValue(imageUrl),
          description: spec.description,
          event_type: spec.eventType || 'Meeting',
          industries: niches.length ? niches : undefined,
        })
        .eq('id', row.id);
    }
    return;
  }

  if (!APPLY) {
    console.log(
      '  · would publish: ' +
        spec.title +
        ' | ' +
        spec.day +
        ' | ' +
        spec.priceLabel +
        ' | ' +
        spec.bookingUrl.replace(/^https?:\/\//, '').slice(0, 48)
    );
    return;
  }

  const geo = await enrichGeo(spec);
  const seriesGroupId = plan.seriesGroupId || resolveSeriesGroupId(null, 1);
  const online = /online/i.test(spec.eventFormat || '');
  const ev = await createEvent({
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: online ? 'Online' : 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
    industries: niches,
    seriesGroupId,
    date: occurrences[0].date,
    endDate: occurrences[0].endDate,
  });

  const patch = {
    location_label: geo.location || (online ? 'Online' : geo.city),
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    image_url: eventImageDbValue(imageUrl),
    photo_url: eventImageDbValue(imageUrl),
    event_type: spec.eventType || 'Meeting',
    description: spec.description,
    meeting_type: online ? 'Online' : 'In person',
  };
  if (niches.length) patch.industries = niches;
  if (online) {
    patch.city = null;
    patch.venue = null;
  } else {
    if (geo.city) patch.city = geo.city;
    if (geo.venue) patch.venue = geo.venue;
    if (geo.addressLine1) patch.address = geo.addressLine1;
    if (geo.postcode) patch.postcode = geo.postcode;
    if (geo.outcode) patch.outcode = geo.outcode;
    if (geo.regionSlug) patch.region_slug = geo.regionSlug;
    if (geo.lat != null) patch.latitude = geo.lat;
    if (geo.lng != null) patch.longitude = geo.lng;
  }
  const { error } = await sb.from('events').update(patch).eq('id', ev.id);
  if (error) console.warn('    patch failed', ev.id, error.message);
  await applyLinkOut(
    sb,
    ev.id,
    spec.bookingUrl,
    spec.priceLabel,
    sourceId(organiserId, spec.day, spec.title)
  );
  console.log('  · published: ' + spec.title + ' (' + spec.day + ')');
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  const pack = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  for (const block of pack.organisers || []) {
    console.log('\n== ' + block.organiserName + ' ==');
    await patchOrganiser(sb, block);
    for (const spec of block.events || []) {
      await publishOne(sb, block.organiserId, spec);
    }
  }
  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
