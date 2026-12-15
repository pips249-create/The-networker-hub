#!/usr/bin/env node
/**
 * SAM Networking Ltd — weekly Link Outs (Bradford/Leeds, Huddersfield, Halifax,
 * Lunch, Online). Skips England & Wales bank holidays + Christmas/New Year closedown.
 *
 *   node scripts/import-sam-networking-events.js
 *   node scripts/import-sam-networking-events.js --apply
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
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'sam-networking';
const TODAY = '2026-12-11';
const UNTIL = '2027-06-30';

const ORG = {
  id: 'fd00b3ee-ba56-4f52-843f-229317121190',
  name: 'SAM Networking Ltd',
  website: 'https://sam-networking.co.uk/',
  email: 'sam@sam-networking.co.uk',
  logoUrl:
    'https://uztgzbjrmjbonfniyqcu.supabase.co/storage/v1/object/public/organiser-assets/organisers/fd00b3ee-ba56-4f52-843f-229317121190/1792075888702-lktu4jtz.png',
  description:
    'SAM Networking — warm, personal weekly breakfast and lunch networking across Bradford/Leeds, Huddersfield, Halifax, plus a Tuesday Zoom group. Hosted by Sam.',
};

const IMAGE = eventImageDbValue('https://sam-networking.co.uk/wp-content/uploads/2025/03/Photo.webp') || ORG.logoUrl;

/** England & Wales bank holidays + Christmas/New Year closedown for 2026–2027. */
const UK_HOLIDAYS = new Set([
  '2026-12-24',
  '2026-12-25',
  '2026-12-26',
  '2026-12-27',
  '2026-12-28',
  '2026-12-29',
  '2026-12-30',
  '2026-12-31',
  '2027-01-01',
  '2027-01-02',
  '2027-03-26', // Good Friday
  '2027-03-29', // Easter Monday
  '2027-05-03', // Early May
  '2027-05-31', // Spring bank
  '2027-08-30', // Summer bank
]);

function isHolidaySkip(ymd) {
  if (UK_HOLIDAYS.has(ymd)) return true;
  const [, m, d] = ymd.split('-').map(Number);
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

/** First weekday on/after fromYmd, then weekly until untilYmd. weekday: 0 Sun … 6 Sat. */
function weeklyWeekdays(weekday, fromYmd, untilYmd) {
  const start = new Date(fromYmd + 'T12:00:00Z');
  const delta = (weekday - start.getUTCDay() + 7) % 7;
  let cur = addDaysYmd(fromYmd, delta);
  const out = [];
  while (cur <= untilYmd) {
    if (cur >= fromYmd && !isHolidaySkip(cur)) out.push(cur);
    cur = addDaysYmd(cur, 7);
  }
  return out;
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
    } catch (_) {}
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

async function ensureOrganiser(sb) {
  if (!APPLY) {
    console.log('  · org exists: ' + ORG.id);
    return ORG.id;
  }
  const patch = {
    listing_status: 'published',
    website: ORG.website,
    description: ORG.description,
    email: ORG.email,
    contact_email: ORG.email,
    photo_url: ORG.logoUrl,
  };
  const { error } = await sb.from('organisers').update(patch).eq('id', ORG.id);
  if (error) console.warn('  org patch failed', error.message);
  else console.log('  · organiser refreshed');
  await assignUniqueOrganiserSlug(sb, ORG.id, ORG.name);
  return ORG.id;
}

async function publishSeries(sb, organiserId, spec) {
  const days = weeklyWeekdays(spec.weekday, TODAY, UNTIL);
  if (!days.length) {
    console.log('  · skip (no dates): ' + spec.title);
    return;
  }
  const occurrences = days.map((day) => ({
    date: day + 'T' + spec.start,
    endDate: day + 'T' + spec.end,
  }));

  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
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
      plan.missing.length +
      (plan.allDatesExist ? ' (listed)' : '')
  );

  const online = /online/i.test(spec.eventFormat || '');

  if (plan.allDatesExist) {
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        await applyLinkOut(
          sb,
          row.id,
          spec.bookingUrl,
          spec.priceLabel,
          sourceId(organiserId, day, spec.title)
        );
        await sb
          .from('events')
          .update({
            image_url: IMAGE,
            photo_url: IMAGE,
            description: spec.description,
            event_type: 'Meeting',
            recurrence_pattern: 'weekly',
          })
          .eq('id', row.id);
      }
    }
    return;
  }

  if (!APPLY) {
    console.log(
      '    would publish × ' + (plan.isNewSeries ? occurrences.length : plan.missing.length)
    );
    return;
  }

  const geo = await enrichGeo(spec);
  const seriesGroupId =
    plan.seriesGroupId ||
    resolveSeriesGroupId(null, occurrences.length + (plan.existingRows || []).length);
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: 'Meeting',
    eventFormat: online ? 'Online' : 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: IMAGE,
  };

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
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
      location_label: geo.location || (online ? 'Online' : geo.city),
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: IMAGE,
      photo_url: IMAGE,
      event_type: 'Meeting',
      description: spec.description,
      meeting_type: online ? 'Online' : 'In person',
      recurrence_pattern: 'weekly',
    };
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
      sourceId(organiserId, day, spec.title)
    );
  }
  console.log('    published ' + events.length);
}

const GROUPS = [
  {
    title: 'SAM Bradford / Leeds Breakfast',
    titleMatch: 'SAM Bradford / Leeds',
    weekday: 3, // Wednesday
    start: '07:15:00',
    end: '09:00:00',
    venue: 'Cedar Court Hotel',
    addressLine1: 'Mayo Avenue, Rooley Lane',
    city: 'Bradford',
    postcode: 'BD5 8HW',
    priceLabel: '£14 meeting fee',
    bookingUrl: 'https://sam-networking.co.uk/bradford-leeds/',
    description:
      'SAM Networking Bradford/Leeds — every Wednesday 7:15–9:00am at Cedar Court, Mayo Avenue, Bradford (top of the M606). Breakfast networking hosted by Sam. Meeting fee £14 (members £40/month + meeting fee). Book via sam-networking.co.uk/bradford-leeds/.',
  },
  {
    title: 'SAM Huddersfield Breakfast',
    titleMatch: 'SAM Huddersfield',
    weekday: 5, // Friday
    start: '07:15:00',
    end: '09:00:00',
    venue: 'Cedar Court Hotel Ainley Top',
    addressLine1: 'Lindley Moor Road',
    city: 'Huddersfield',
    postcode: 'HD3 3RH',
    priceLabel: '£14 meeting fee',
    bookingUrl: 'https://sam-networking.co.uk/huddersfield/',
    description:
      'SAM Networking Huddersfield — every Friday 7:15–9:00am at Cedar Court Ainley Top (M62 J24). Breakfast networking hosted by Sam. Meeting fee £14. Book via sam-networking.co.uk/huddersfield/.',
  },
  {
    title: 'SAM Halifax Breakfast',
    titleMatch: 'SAM Halifax Breakfast',
    weekday: 4, // Thursday
    start: '07:15:00',
    end: '09:00:00',
    venue: 'Cedar Court Hotel Ainley Top',
    addressLine1: 'Lindley Moor Road',
    city: 'Huddersfield',
    postcode: 'HD3 3RH',
    priceLabel: '£14 meeting fee',
    bookingUrl: 'https://sam-networking.co.uk/halifax/',
    description:
      'SAM Networking Halifax — every Thursday 7:15–9:00am at Cedar Court Ainley Top on the Halifax/Huddersfield border (M62 J24). Breakfast networking hosted by Sam. Meeting fee £14. Book via sam-networking.co.uk/halifax/.',
  },
  {
    title: 'SAM Lunch Networking',
    titleMatch: 'SAM Lunch Networking',
    weekday: 4, // Thursday
    start: '11:00:00',
    end: '13:00:00',
    venue: 'Cedar Court Hotel Ainley Top',
    addressLine1: 'Lindley Moor Road',
    city: 'Huddersfield',
    postcode: 'HD3 3RH',
    priceLabel: '£15.50 meeting fee',
    bookingUrl: 'https://sam-networking.co.uk/lunch/',
    description:
      'SAM Networking Lunch — every Thursday 11:00am–1:00pm at Cedar Court Ainley Top. Lunchtime networking hosted by Sam. Meeting fee £15.50. Book via sam-networking.co.uk/lunch/.',
  },
  {
    title: 'SAM Online Networking',
    titleMatch: 'SAM Online Networking',
    weekday: 2, // Tuesday
    start: '08:00:00',
    end: '09:00:00',
    eventFormat: 'Online',
    venue: 'Online via Zoom',
    priceLabel: '£14 meeting fee',
    bookingUrl: 'https://sam-networking.co.uk/online/',
    description:
      'SAM Networking Online — every Tuesday 8:00–9:00am on Zoom. Structured online networking hosted by Sam. Meeting fee £14. Book via sam-networking.co.uk/online/.',
  },
];

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry-run (pass --apply to write)');
  console.log('\n=== SAM Networking Ltd ===');
  const orgId = await ensureOrganiser(sb);
  for (const g of GROUPS) {
    await publishSeries(sb, orgId, g);
  }
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
