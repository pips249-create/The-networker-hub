#!/usr/bin/env node
/**
 * Morning seminars / morning learning events wave 2 (start before ~11:00).
 *
 * Usage:
 *   node scripts/import-morning-seminars-wave2.js
 *   node scripts/import-morning-seminars-wave2.js --apply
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

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'morning-sem-w2';
const DATA_PATH = path.join(__dirname, 'data', 'morning-seminars-wave2.json');

const CREATE_ORGS = {
  'CREATE:new-anglia-growth-hub': {
    name: 'New Anglia Growth Hub',
    website: 'https://www.newangliagrowthhub.co.uk/',
    description:
      'New Anglia Growth Hub delivers funded business support and workshops for trading businesses across Norfolk and Suffolk.',
    photoDomain: 'newangliagrowthhub.co.uk',
  },
  'CREATE:bcd-women-in-business': {
    name: 'BCD Women in Business',
    website: 'https://www.bcdwomeninbusiness.com/',
    description:
      'BCD Women in Business runs monthly mornings for ambitious women leading inside organisations or building their own businesses.',
    photoDomain: 'eventbrite.co.uk',
  },
  'CREATE:daretogrow': {
    name: 'DARETOGROW',
    website: 'https://www.lisabean.co.uk/',
    description:
      'DARETOGROW Live is a bi-monthly talk, networking and workshop series for purpose-driven entrepreneurs ready to grow.',
    photoDomain: 'lisabean.co.uk',
  },
};

function cleanImage(url) {
  const v = eventImageDbValue(url);
  if (!v) return null;
  return v.split('?')[0];
}

async function ensureCreateOrganiser(sb, createKey) {
  const spec = CREATE_ORGS[createKey];
  if (!spec) throw new Error('Unknown CREATE key ' + createKey);
  const { data: existing } = await sb
    .from('organisers')
    .select('id,name')
    .ilike('name', spec.name)
    .maybeSingle();
  if (existing && existing.id) return existing.id;
  if (!APPLY) {
    console.log('  · would create ' + spec.name);
    return null;
  }
  const created = await createGroup({
    name: spec.name,
    website: spec.website,
    description: spec.description,
    contactEmail: 'glyn.mcnulty@watr.tech',
    listingStatus: 'published',
    verificationStatus: 'Pending',
  });
  await sb
    .from('organisers')
    .update({
      photo_url: 'https://www.google.com/s2/favicons?domain=' + spec.photoDomain + '&sz=128',
    })
    .eq('id', created.id);
  console.log('  · created ' + spec.name + ' (' + created.id + ')');
  return created.id;
}

async function loadEvents(sb) {
  const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const createdIds = {};
  const out = [];
  for (const e of raw) {
    let organiserId = e.organiserId;
    if (String(organiserId || '').startsWith('CREATE:')) {
      if (!createdIds[organiserId]) {
        createdIds[organiserId] = await ensureCreateOrganiser(sb, organiserId);
      }
      organiserId = createdIds[organiserId];
    }
    const imageUrl = cleanImage(e.imageUrl);
    if (!imageUrl) throw new Error('Missing image for ' + e.title);
    const day = String(e.date).slice(0, 10);
    out.push({
      ...e,
      organiserId,
      imageUrl,
      priceLabel: e.priceLabel || '',
      titleMatch: e.titleMatch || String(e.title || '').slice(0, 40),
      sourceId:
        SOURCE_PREFIX +
        ':' +
        String(organiserId || 'pending').slice(0, 8) +
        ':' +
        day +
        ':' +
        String(e.title || '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .slice(0, 40),
    });
  }
  return out;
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
  const patch = {
    checkout_mode: CHECKOUT_LINK_OUT,
    external_booking_url: url,
    ticket_sales_enabled: true,
  };
  if (priceLabel) patch.external_price_label = priceLabel;
  const { error } = await sb.from('events').update(patch).eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
}

async function publishOne(sb, spec) {
  if (!spec.organiserId) {
    console.log('  · skip (no organiser): ' + spec.title);
    return null;
  }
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
    type: spec.eventType || 'Seminar',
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
      '  · would publish: ' +
        spec.title +
        ' | ' +
        String(spec.date).slice(0, 16) +
        ' | ' +
        (spec.priceLabel || 'no price')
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
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log('Morning seminars wave 2\n');

  const EVENTS = await loadEvents(sb);
  console.log('Events: ' + EVENTS.length + '\n');

  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }
  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
