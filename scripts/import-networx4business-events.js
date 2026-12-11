#!/usr/bin/env node
/**
 * Fortnightly (+ monthly Business Group) Link Outs for networx4business.
 *
 * Usage:
 *   node scripts/import-networx4business-events.js
 *   node scripts/import-networx4business-events.js --apply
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
const DATA = path.join(__dirname, 'data', 'networx4business-events.json');

/** Skip Christmas / New Year fortnight meetings (matches organiser cadence). */
function isHolidaySkip(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  if (m === 12 && d >= 24) return true;
  if (m === 1 && d <= 2) return true;
  return false;
}

function addDaysYmd(ymd, days) {
  const [y, mo, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function fortnightlyFrom(firstYmd, untilYmd) {
  const out = [];
  let cur = firstYmd;
  while (cur <= untilYmd) {
    if (!isHolidaySkip(cur)) out.push(cur);
    cur = addDaysYmd(cur, 14);
  }
  return out;
}

function thirdThursdays(fromYmd, untilYmd) {
  const out = [];
  const start = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(untilYmd + 'T12:00:00Z');
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth();
  while (true) {
    // Third Thursday: find first Thursday on/after the 1st, then +14 days
    const first = new Date(Date.UTC(y, m, 1));
    const dow = first.getUTCDay(); // 0 Sun … 4 Thu
    const delta = (4 - dow + 7) % 7;
    const third = new Date(Date.UTC(y, m, 1 + delta + 14));
    const ymd = third.toISOString().slice(0, 10);
    if (ymd >= fromYmd && ymd <= untilYmd && !isHolidaySkip(ymd)) out.push(ymd);
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
    if (new Date(Date.UTC(y, m, 1)) > end) break;
  }
  return out;
}

function sourceId(organiserId, day, title) {
  return (
    'n4b:' +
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

async function publishSeries(sb, pack, spec) {
  const imageUrl = eventImageDbValue(pack.logoUrl);
  const until = pack.until || '2027-06-30';
  const days =
    spec.cadence === 'third-thursday'
      ? thirdThursdays(spec.firstDate, until)
      : fortnightlyFrom(spec.firstDate, until);

  if (!days.length) {
    console.log('  · skip (no dates): ' + spec.title);
    return;
  }

  const occurrences = days.map((day) => ({
    date: day + 'T' + (spec.start || '09:00') + ':00',
    endDate: day + 'T' + (spec.end || '11:00') + ':00',
  }));

  const plan = await planSeriesDateUpsert(sb, {
    organiserId: pack.organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 36),
    occurrences,
    apply: APPLY,
  });

  console.log(
    '  · ' +
      spec.title +
      ' — ' +
      days.length +
      ' dates (' +
      days[0] +
      '…' +
      days[days.length - 1] +
      '), missing ' +
      plan.missing.length
  );

  if (plan.allDatesExist) {
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        await applyLinkOut(
          sb,
          row.id,
          spec.bookingUrl,
          pack.priceLabel,
          sourceId(pack.organiserId, day, spec.title)
        );
      }
    }
    return;
  }

  const geo = await enrichGeo(spec);
  const base = {
    title: spec.title,
    groupId: pack.organiserId,
    type: 'Meeting',
    eventFormat: 'In person',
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
    console.log('    would publish × ' + toCreate.length);
    return;
  }

  const seriesGroupId =
    plan.seriesGroupId || resolveSeriesGroupId(null, toCreate.length + (plan.existingRows || []).length);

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
      location_label: geo.location || geo.city,
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: imageUrl,
      photo_url: imageUrl,
      event_type: 'Meeting',
      description: spec.description,
      meeting_type: 'In person',
      recurrence_pattern: spec.cadence === 'third-thursday' ? 'monthly' : 'bi-weekly',
    };
    if (geo.city) patch.city = geo.city;
    if (geo.venue) patch.venue = geo.venue;
    if (geo.addressLine1) patch.address = geo.addressLine1;
    if (geo.postcode) patch.postcode = geo.postcode;
    if (geo.outcode) patch.outcode = geo.outcode;
    if (geo.regionSlug) patch.region_slug = geo.regionSlug;
    if (geo.lat != null) patch.latitude = geo.lat;
    if (geo.lng != null) patch.longitude = geo.lng;
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(
      sb,
      ev.id,
      spec.bookingUrl,
      pack.priceLabel,
      sourceId(pack.organiserId, day, spec.title)
    );
  }
  console.log('    published ' + events.length);
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  const pack = JSON.parse(fs.readFileSync(DATA, 'utf8'));
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log('== ' + pack.organiserName + ' ==');
  for (const spec of pack.series || []) {
    await publishSeries(sb, pack, spec);
  }
  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
