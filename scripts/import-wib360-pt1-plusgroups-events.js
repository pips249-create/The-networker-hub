#!/usr/bin/env node
/**
 * Link Outs: WIB360, Platform Thirty1, Plus Groups.
 * Booking URLs prefer organiser pages (not Eventbrite-as-website / See Eventbrite labels).
 *
 *   node scripts/import-wib360-pt1-plusgroups-events.js
 *   node scripts/import-wib360-pt1-plusgroups-events.js --apply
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
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');

const APPLY = process.argv.includes('--apply');
const DATA = path.join(__dirname, 'data', 'wib360-pt1-plusgroups-events.json');
const SOURCE_PREFIX = 'wib-pt1-plus';

function cleanImage(url) {
  const v = eventImageDbValue(url);
  return v || null;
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

function weeklyFrom(firstYmd, untilYmd, skipHoliday) {
  const out = [];
  let cur = firstYmd;
  while (cur <= untilYmd) {
    if (!skipHoliday || !isHolidaySkip(cur)) out.push(cur);
    cur = addDaysYmd(cur, 7);
  }
  return out;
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

async function ensureOrganiser(sb, block) {
  if (block.organiserId) {
    if (APPLY) {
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
    return block.organiserId;
  }

  const name = block.organiserName;
  const { data: existing } = await sb
    .from('organisers')
    .select('id, name, listing_status, website, photo_url')
    .ilike('name', name)
    .limit(5);
  let org = (existing || []).find(
    (o) => String(o.name || '').toLowerCase() === name.toLowerCase()
  );
  if (!org && existing && existing[0]) org = existing[0];

  if (!APPLY) {
    console.log(org ? '  · org exists: ' + org.id : '  · would create organiser: ' + name);
    return org ? org.id : 'dry-run:new';
  }

  if (!org) {
    org = await createGroup({
      name,
      website: block.website || null,
      description: block.description || null,
      contactEmail: block.email || null,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: normalizeEventNicheTags(block.industries || []),
      logoUrl: block.logoUrl || null,
    });
    console.log('  · created organiser ' + org.id);
  } else {
    const patch = {
      listing_status: 'published',
      website: block.website || org.website,
      description: block.description || null,
    };
    if (block.email) {
      patch.email = block.email;
      patch.contact_email = block.email;
    }
    if (block.industries) patch.industries = normalizeEventNicheTags(block.industries);
    if (block.logoUrl) patch.photo_url = block.logoUrl;
    const { error } = await sb.from('organisers').update(patch).eq('id', org.id);
    if (error) console.warn('    org patch failed', error.message);
    else console.log('  · updated organiser ' + org.id);
  }
  await assignUniqueOrganiserSlug(sb, org.id, name);
  return org.id;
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
    { date: spec.day + 'T' + (spec.start || '09:00:00'), endDate: endIso },
  ];
  await publishOccurrences(sb, organiserId, spec, occurrences, imageUrl, null);
}

async function publishSeries(sb, organiserId, spec) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return;
  }
  let days = Array.isArray(spec.dates) ? spec.dates.slice() : null;
  if (!days || !days.length) {
    days = weeklyFrom(spec.firstDate, spec.until || '2027-03-31', spec.skipHoliday !== false);
  }
  if (!days.length) {
    console.log('  · skip (no dates): ' + spec.title);
    return;
  }
  const occurrences = days.map((day) => ({
    date: day + 'T' + (spec.start || '09:00:00'),
    endDate: day + 'T' + (spec.end || '10:00:00'),
  }));
  const pattern =
    spec.cadence === 'bi-weekly' || spec.cadence === 'fortnightly'
      ? 'bi-weekly'
      : spec.cadence === 'monthly'
        ? 'monthly'
        : 'weekly';
  await publishOccurrences(sb, organiserId, spec, occurrences, imageUrl, pattern);
}

async function publishOccurrences(sb, organiserId, spec, occurrences, imageUrl, recurrencePattern) {
  const niches = normalizeEventNicheTags(spec.industries || []);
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
      occurrences.length +
      ' date(s), missing ' +
      plan.missing.length +
      (plan.allDatesExist ? ' (already listed)' : '')
  );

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
            image_url: eventImageDbValue(imageUrl),
            photo_url: eventImageDbValue(imageUrl),
            description: spec.description,
            event_type: spec.eventType || 'Meeting',
            industries: niches.length ? niches : undefined,
          })
          .eq('id', row.id);
      }
    }
    return;
  }

  if (!APPLY) {
    console.log(
      '    would publish × ' +
        (plan.isNewSeries ? occurrences.length : plan.missing.length) +
        ' | ' +
        spec.priceLabel
    );
    return;
  }

  const geo = await enrichGeo(spec);
  const online = /online/i.test(spec.eventFormat || '');
  const seriesGroupId =
    plan.seriesGroupId ||
    resolveSeriesGroupId(null, occurrences.length + (plan.existingRows || []).length);
  const base = {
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
      image_url: eventImageDbValue(imageUrl),
      photo_url: eventImageDbValue(imageUrl),
      event_type: spec.eventType || 'Meeting',
      description: spec.description,
      meeting_type: online ? 'Online' : 'In person',
    };
    if (recurrencePattern) {
      patch.recurrence_pattern = recurrencePattern;
      if (spec.until) patch.recurrence_end_date = spec.until;
    }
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
      sourceId(organiserId, day, spec.title)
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

  for (const block of pack.organisers || []) {
    console.log('\n== ' + block.organiserName + ' ==');
    const organiserId = await ensureOrganiser(sb, block);
    for (const spec of block.events || []) {
      await publishOne(sb, organiserId, spec);
    }
    for (const spec of block.series || []) {
      await publishSeries(sb, organiserId, spec);
    }
  }
  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
