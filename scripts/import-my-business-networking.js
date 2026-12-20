#!/usr/bin/env node
/**
 * My Business Networking — Scarborough breakfasts (active group).
 * Bridlington + Hull groups are currently closed on their chapter sites.
 *
 *   node scripts/import-my-business-networking.js
 *   node scripts/import-my-business-networking.js --apply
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
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'wave-mbn-dec15';
const ORG = '0b98fdc1-e818-424d-a385-9c118867391c';
const IMAGE =
  'https://images.leadconnectorhq.com/image/f_webp/q_80/r_1200/u_https://assets.cdn.filesafe.space/CT8y9DTW9AxDHzbkjKCD/media/6787a6d4b6ea2b4ea825a509.png';
const BOOK = 'https://scarborough.mybusinessnetworking.co.uk/';

function sourceId(day, title) {
  return (
    SOURCE_PREFIX +
    ':' +
    String(ORG).slice(0, 8) +
    ':' +
    day +
    ':' +
    String(title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40)
  );
}

function occ(day, start, end) {
  return { date: day + 'T' + start, endDate: day + 'T' + end };
}

/** Alternate Thursdays from first Thursday on/after fromYmd through toYmd. */
function alternateThursdays(fromYmd, toYmd) {
  const out = [];
  const cur = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(toYmd + 'T12:00:00Z');
  while (cur.getUTCDay() !== 4) cur.setUTCDate(cur.getUTCDate() + 1);
  let take = true;
  while (cur <= end) {
    if (take) out.push(cur.toISOString().slice(0, 10));
    take = !take;
    cur.setUTCDate(cur.getUTCDate() + 7);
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
    try {
      const geo = await geocodeUkPostcode(postcode);
      if (geo) {
        if (geo.latitude != null) lat = geo.latitude;
        if (geo.longitude != null) lng = geo.longitude;
        if (!city && geo.city) city = geo.city;
        if (!outcode && geo.outcode) outcode = geo.outcode;
      }
    } catch (_) {}
  }
  const locationLabel = derived.location || [venue, city, postcode].filter(Boolean).join(', ');
  const regionSlug =
    resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || '';
  return { venue, addressLine1, city, postcode, location: locationLabel, outcode, lat, lng, regionSlug };
}

async function applyLinkOut(sb, eventId, bookingUrl, priceLabel, airtableId) {
  await sb
    .from('events')
    .update({
      checkout_mode: CHECKOUT_LINK_OUT,
      external_booking_url: normalizeExternalBookingUrl(bookingUrl),
      external_price_label: normalizeExternalPriceLabel(priceLabel),
      ticket_sales_enabled: true,
      airtable_id: airtableId || null,
    })
    .eq('id', eventId);
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run');

  if (APPLY) {
    await sb
      .from('organisers')
      .update({
        listing_status: 'published',
        website: 'https://mybusinessnetworking.co.uk/',
        email: 'hello@mybusinessnetworking.co.uk',
        contact_email: 'hello@mybusinessnetworking.co.uk',
        description:
          'My Business Networking — relaxed breakfast networking without pressure to bring visitors or forced referrals. Active group in Scarborough; Bridlington and Hull chapters currently seeking coordinators.',
        photo_url: IMAGE,
      })
      .eq('id', ORG);
    console.log('  · organiser refreshed');
  } else {
    console.log('  · would refresh organiser');
  }

  const days = alternateThursdays('2026-12-17', '2027-06-17');
  const title = 'MBN Scarborough — Breakfast Networking';
  const description =
    'My Business Networking Scarborough — alternate Thursday breakfast networking, 7:30–9:30am at South Cliff Golf Club, Deepdale Avenue, Scarborough YO11 2UE. Relaxed 60-second pitches, buffet breakfast, a member presentation, then referrals and 1-to-1 requests — no pressure to bring visitors. Visitors £15 including cooked breakfast (up to two visits before joining). Book via scarborough.mybusinessnetworking.co.uk. Search for My Business Networking Scarborough, South Cliff Golf Club breakfast networking or MBN Scarborough.';

  const occurrences = days.map((d) => occ(d, '07:30:00', '09:30:00'));
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: ORG,
    titlePrefix: 'MBN Scarborough',
    occurrences,
    apply: APPLY,
  });
  console.log(
    '  · ' + title + ' — ' + occurrences.length + ' date(s), missing ' + plan.missing.length
  );

  if (!APPLY) {
    console.log('    would publish × ' + (plan.isNewSeries ? occurrences.length : plan.missing.length));
    console.log('  · Bridlington & Hull chapters closed — skipped');
    return;
  }

  if (plan.allDatesExist) {
    for (const row of plan.existingRows || []) {
      const day = String(row.starts_at || '').slice(0, 10);
      await applyLinkOut(sb, row.id, BOOK, '£15 visitor', sourceId(day, title));
      await sb
        .from('events')
        .update({
          description,
          image_url: eventImageDbValue(IMAGE),
          photo_url: eventImageDbValue(IMAGE),
        })
        .eq('id', row.id);
    }
    console.log('  · Bridlington & Hull chapters closed — skipped');
    return;
  }

  const geo = await enrichGeo({
    venue: 'South Cliff Golf Club',
    addressLine1: 'Deepdale Avenue',
    city: 'Scarborough',
    postcode: 'YO11 2UE',
  });
  const seriesGroupId =
    plan.seriesGroupId ||
    resolveSeriesGroupId(null, occurrences.length + (plan.existingRows || []).length);
  const base = {
    title,
    groupId: ORG,
    type: 'Meeting',
    eventFormat: 'In person',
    listingStatus: 'published',
    description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: IMAGE,
    industries: [],
  };
  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  let events;
  if (toCreate.length === 1) {
    events = [await createEvent({ ...base, seriesGroupId, date: toCreate[0].date, endDate: toCreate[0].endDate })];
  } else {
    const result = await createEventsForOccurrences(base, toCreate, seriesGroupId);
    events = (result && result.events) || [];
  }

  for (const ev of events) {
    const day = String(ev.date || ev.starts_at || '').slice(0, 10);
    const patch = {
      location_label: geo.location,
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: eventImageDbValue(IMAGE),
      photo_url: eventImageDbValue(IMAGE),
      event_type: 'Meeting',
      description,
      meeting_type: 'In person',
      recurrence_pattern: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TH',
    };
    if (geo.outcode) patch.outcode = geo.outcode;
    if (geo.lat != null) patch.latitude = geo.lat;
    if (geo.lng != null) patch.longitude = geo.lng;
    if (geo.regionSlug) patch.region_slug = geo.regionSlug;
    if (geo.addressLine1) patch.address = geo.addressLine1;
    await sb.from('events').update(patch).eq('id', ev.id);
    await applyLinkOut(sb, ev.id, BOOK, '£15 visitor', sourceId(day, title));
  }

  console.log('  · Bridlington & Hull chapters closed — skipped');
  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
