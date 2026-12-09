#!/usr/bin/env node
/**
 * Island Networking – Sheffield & Rotherham: sync live Eventbrite listings.
 * Source: https://www.eventbrite.co.uk/o/island-networking-69836657393
 *
 * Usage:
 *   node scripts/import-island-networking-events.js
 *   node scripts/import-island-networking-events.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');
const https = require('https');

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
const ORGANISER_ID = 'f62bdfae-8b74-4b3c-957b-aea6944c90aa';
const EB_ORG = '69836657393';
const SOURCE_PREFIX = 'island-eb';

const DESC = {
  sheffield: `Weekly networking events supporting local businesses and local charities across the area, with meetings in Sheffield, Rotherham and Barnsley.

The Sheffield meeting offers two hours to build your business and network. Ticket options start with admission and a drink, with sandwich-inclusive tickets also available.`,
  rotherham: `Weekly networking events across South Yorkshire raising valuable funds for local charities.

This two-hour Rotherham meeting is hosted at Rotherham Golf Club. The public Eventbrite ticket is £10 and refunds are available up to seven days before the event.`,
  barnsley: `Weekly networking events across South Yorkshire supporting local businesses and charities.

Join Island Business Networking in Barnsley at Hodroyd Hall for two hours of introductions, conversation and connections.`,
  charity: `Island Networking End of Year Charity Celebration — an evening with the Island community raising funds for local charities.

Join at The Living Room, Park Hill, Sheffield. Free registration on Eventbrite.`,
  expo: `South Yorkshire Business Expo — a morning of exhibitors, networking and local business connections at AESSEAL New York Stadium, Rotherham.

Free entry via Eventbrite. Organised by Island Networking.`,
};

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { 'User-Agent': 'Mozilla/5.0 NetworkerHubImporter' } }, (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(raw));
          } catch (e) {
            reject(e);
          }
        });
      })
      .on('error', reject);
  });
}

function cleanImage(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  // Prefer raw cdn.evbuc.com original when wrapped in img.evbuc.com
  const m = s.match(/cdn\.evbuc\.com%2Fimages%2F[^?&]+/);
  if (m) {
    try {
      return decodeURIComponent('https://' + m[0].replace(/%2F/g, '/'));
    } catch (_) {
      /* fall through */
    }
  }
  const direct = s.match(/https:\/\/cdn\.evbuc\.com\/images\/[^?\s]+/);
  if (direct) return direct[0];
  return s.split('?')[0];
}

function metaForTitle(title) {
  const t = String(title || '').toLowerCase();
  if (t.includes('sheffield')) {
    return { titleMatch: 'Island: Business Networking Sheffield', priceLabel: 'From £9', description: DESC.sheffield, eventType: 'Meeting' };
  }
  if (t.includes('rotherham') && !t.includes('expo')) {
    return { titleMatch: 'Island Business Networking: Rotherham', priceLabel: '£10', description: DESC.rotherham, eventType: 'Meeting' };
  }
  if (t.includes('barnsley')) {
    return { titleMatch: 'Island Business Networking: Barnsley', priceLabel: 'From £9', description: DESC.barnsley, eventType: 'Meeting' };
  }
  if (t.includes('charity')) {
    return {
      titleMatch: 'Island Networking: End of Year Charity',
      priceLabel: 'Free',
      description: DESC.charity,
      eventType: 'Meeting',
    };
  }
  if (t.includes('expo')) {
    return { titleMatch: 'South Yorkshire Business Expo', priceLabel: 'Free', description: DESC.expo, eventType: 'Exhibition' };
  }
  return {
    titleMatch: String(title || '').slice(0, 40),
    priceLabel: 'Register',
    description: 'Island Networking event. Register on Eventbrite.',
    eventType: 'Meeting',
  };
}

async function fetchEventbriteEvents() {
  const url =
    'https://www.eventbrite.co.uk/api/v3/organizers/' +
    EB_ORG +
    '/events/?status=live&order_by=start_asc&expand=venue';
  const data = await httpGetJson(url);
  return data.events || [];
}

function mapEbEvent(e) {
  const title = String(e?.name?.text || '').trim();
  const start = String(e?.start?.local || '').trim();
  const end = String(e?.end?.local || '').trim() || start;
  const venue = e?.venue || {};
  const addr = venue.address || {};
  const meta = metaForTitle(title);
  const imageUrl = cleanImage(e?.logo?.original?.url || e?.logo?.url || '');
  const day = start.slice(0, 10);
  return {
    organiserId: ORGANISER_ID,
    title,
    titleMatch: meta.titleMatch,
    eventType: meta.eventType,
    eventFormat: 'In person',
    date: start,
    endDate: end,
    venue: String(venue.name || '').trim(),
    addressLine1: String(addr.address_1 || '').trim(),
    city: String(addr.city || '').trim(),
    postcode: String(addr.postal_code || '').trim(),
    description: meta.description,
    priceLabel: meta.priceLabel,
    bookingUrl: String(e.url || '').trim(),
    imageUrl,
    sourceId: `${SOURCE_PREFIX}:${e.id || day}`,
  };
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
    organiserId: ORGANISER_ID,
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
        .update({ image_url: eventImageDbValue(spec.imageUrl) })
        .eq('id', plan.existingRows[0].id);
    }
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec);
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
    photoUrl: spec.imageUrl,
  };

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
    image_url: eventImageDbValue(spec.imageUrl),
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
  const sb = getSupabaseAdmin();
  const { data: org, error } = await sb
    .from('organisers')
    .select('id, name')
    .eq('id', ORGANISER_ID)
    .maybeSingle();
  if (error) throw error;
  if (!org) {
    console.error('Island Networking organiser not found');
    process.exit(1);
  }

  const raw = await fetchEventbriteEvents();
  const events = raw.map(mapEbEvent).filter((e) => e.title && e.date && e.bookingUrl);
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log(`Organiser: ${org.name}`);
  console.log(`Eventbrite live listings: ${events.length}\n`);

  let published = 0;
  let skipped = 0;
  for (const spec of events) {
    const result = await publishOne(sb, spec);
    if (result) published++;
    else skipped++;
  }
  console.log(`\nDone. published/touched=${published} skipped/dry=${skipped} total=${events.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
