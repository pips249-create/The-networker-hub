#!/usr/bin/env node
/**
 * Import The Athena Network calendar (Women only) + Blues Business Club (Sports & Golf).
 *
 *   node scripts/import-athena-blues-business-club.js
 *   node scripts/import-athena-blues-business-club.js --apply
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
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'athena-blues';

const ATHENA_PRIMARY = '302e22e3-18fc-4093-b86c-f567706c59cf';
const ATHENA_WELWYN = 'f5684d28-66f5-47bf-8f87-09d1157b69ff';
const BLUES_ID = '471eb628-1ff4-4ffc-8f93-18e57054d2c1';

const ATHENA_DEFAULT_IMAGE =
  'https://theathenanetwork.com/wp-content/uploads/2021/10/Monthly-Event-Image-1-min-scaled.jpg';
const ATHENA_DATA = path.join(__dirname, 'data', 'athena-network-events-2027.json');

const BLUES_IMAGE =
  'https://cdn.ktckts.com/assets/6210e785-5165-4e22-92a9-07ae3696f209/f32bcbf7-3206-4ce2-8302-3dcb788d0141.jpg?w=1200&h=886&s=E89HcaJkDnFgQADm_TrwaOF46mJX9iOgmNDVgvYw4Bs';
const BLUES_BOOKING =
  'https://southendunitedfc.ktckts.com/event/seu2627bbcfeb/blues-business-club-february-2027';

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

function occ(day, start, end) {
  return { date: day + 'T' + start, endDate: day + 'T' + end };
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
  let lat = spec.lat != null ? Number(spec.lat) : null;
  let lng = spec.lng != null ? Number(spec.lng) : null;
  const derived = deriveLocationFields({ venue, addressLine1, city, postcode });
  if (postcode) {
    try {
      const geo = await geocodeUkPostcode(postcode);
      if (geo) {
        if (geo.latitude != null && lat == null) lat = geo.latitude;
        if (geo.longitude != null && lng == null) lng = geo.longitude;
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

async function findByBookingUrl(sb, bookingUrl) {
  const url = normalizeExternalBookingUrl(bookingUrl);
  if (!url) return null;
  const { data } = await sb
    .from('events')
    .select('id, organiser_id, title, starts_at, industries')
    .eq('external_booking_url', url)
    .limit(1)
    .maybeSingle();
  return data || null;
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
      (plan.allDatesExist ? ' (listed)' : '')
  );
  if (!occurrences.length) return;

  if (plan.allDatesExist) {
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        if (spec.bookingUrl) {
          await applyLinkOut(
            sb,
            row.id,
            spec.bookingUrl,
            spec.priceLabel,
            sourceId(organiserId, day, spec.title)
          );
        }
        const patch = {
          image_url: eventImageDbValue(imageUrl),
          photo_url: eventImageDbValue(imageUrl),
          description: spec.description,
          event_type: spec.eventType || 'Meeting',
        };
        if (niches.length) patch.industries = niches;
        await sb.from('events').update(patch).eq('id', row.id);
      }
    }
    return;
  }

  if (!APPLY) {
    console.log('    would publish × ' + (plan.isNewSeries ? occurrences.length : plan.missing.length));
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
    if (recurrencePattern) patch.recurrence_pattern = recurrencePattern;
    if (niches.length) patch.industries = niches;
    if (online) {
      patch.city = null;
      patch.venue = null;
      patch.postcode = null;
      patch.location_label = 'Online';
    } else {
      if (geo.outcode) patch.outcode = geo.outcode;
      if (geo.lat != null) patch.latitude = geo.lat;
      if (geo.lng != null) patch.longitude = geo.lng;
      if (geo.regionSlug) patch.region_slug = geo.regionSlug;
      if (geo.addressLine1) patch.address = geo.addressLine1;
    }
    await sb.from('events').update(patch).eq('id', ev.id);
    if (spec.bookingUrl) {
      await applyLinkOut(
        sb,
        ev.id,
        spec.bookingUrl,
        spec.priceLabel,
        sourceId(organiserId, day, spec.title)
      );
    }
  }
}

function loadAthenaEvents() {
  const rows = JSON.parse(fs.readFileSync(ATHENA_DATA, 'utf8'));
  if (!Array.isArray(rows)) throw new Error('Athena data must be an array');
  return rows;
}

function groupAthenaByTitle(rows) {
  const map = new Map();
  for (const row of rows) {
    const title = String(row.displayTitle || row.title || '').trim();
    if (!title) continue;
    if (!map.has(title)) map.set(title, []);
    map.get(title).push(row);
  }
  return map;
}

function athenaSpecForGroup(title, rows) {
  const sample = rows[0];
  const online = !!sample.online;
  const priceLabel = sample.priceLabel || '';
  const image = sample.image || ATHENA_DEFAULT_IMAGE;
  const desc =
    sample.description ||
    "The Athena Network women's business networking — strategic connections, collaboration and growth for women in business. Book via The Athena Network.";

  const spec = {
    title,
    titleMatch: title.slice(0, 36),
    eventType: 'Meeting',
    eventFormat: online ? 'Online' : 'In person',
    industries: ['Women only'],
    description: desc,
    priceLabel,
    // Per-occurrence booking URLs differ — handled specially below when length>1 with different urls
    bookingUrl: rows.length === 1 ? sample.url : null,
    imageUrl: image,
  };

  if (!online) {
    if (/Wembley/i.test(title)) {
      spec.venue = 'Wembley Park';
      spec.city = 'London';
      spec.locationLabel = 'Wembley Park, London';
    } else if (/Oxfordshire/i.test(title) && /Brunch/i.test(title)) {
      spec.city = 'Oxfordshire';
      spec.venue = 'Oxfordshire (see booking page)';
      spec.locationLabel = 'Oxfordshire (venue on booking)';
    }
  }

  return { spec, image, rows };
}

async function importAthena(sb) {
  console.log('\n== The Athena Network ==');
  if (APPLY) {
    const { error } = await sb
      .from('organisers')
      .update({
        name: 'The Athena Network',
        website: 'https://theathenanetwork.com/',
        email: 'headoffice@theathenanetwork.com',
        contact_email: 'headoffice@theathenanetwork.com',
        listing_status: 'published',
        industries: normalizeEventNicheTags(['Women only']),
        description:
          'The Athena Network is the leading online networking community for women in business — connect, collaborate and grow through regional groups, Cappuccino Connections and member training.',
        photo_url: ATHENA_DEFAULT_IMAGE,
      })
      .eq('id', ATHENA_PRIMARY);
    if (error) console.warn('  org patch', error.message);
    else {
      await assignUniqueOrganiserSlug(sb, ATHENA_PRIMARY, 'The Athena Network');
      console.log('  · primary refreshed');
    }
  } else {
    console.log('  · would refresh primary', ATHENA_PRIMARY);
  }

  // Retag existing Welwyn listing with Women only (keep regional organiser)
  if (APPLY) {
    const { data: wel } = await sb
      .from('events')
      .select('id, title, industries')
      .eq('organiser_id', ATHENA_WELWYN)
      .ilike('external_booking_url', '%theathenanetwork%');
    for (const row of wel || []) {
      await sb
        .from('events')
        .update({ industries: normalizeEventNicheTags(['Women only']) })
        .eq('id', row.id);
      console.log('  · retagged Welwyn', row.title);
    }
  }

  const grouped = groupAthenaByTitle(loadAthenaEvents());
  let createdGroups = 0;
  let skippedExisting = 0;

  for (const [title, rows] of grouped) {
    rows.sort((a, b) => String(a.day).localeCompare(String(b.day)));
    const { spec, image } = athenaSpecForGroup(title, rows);

    // If every booking URL already exists, refresh those rows and skip create
    const existingByUrl = [];
    for (const row of rows) {
      const hit = await findByBookingUrl(sb, row.url);
      if (hit) existingByUrl.push({ row, hit });
    }
    if (existingByUrl.length === rows.length) {
      skippedExisting += rows.length;
      if (APPLY) {
        for (const { row, hit } of existingByUrl) {
          await applyLinkOut(
            sb,
            hit.id,
            row.url,
            row.priceLabel || '',
            sourceId(hit.organiser_id, row.day, title)
          );
          await sb
            .from('events')
            .update({
              industries: normalizeEventNicheTags(['Women only']),
              image_url: eventImageDbValue(row.image || image),
              photo_url: eventImageDbValue(row.image || image),
              description: spec.description,
            })
            .eq('id', hit.id);
        }
      }
      console.log('  · skip existing URLs ×', rows.length, title);
      continue;
    }

    // Different booking URL per date → create one-by-one so each Link Out is correct
    const urlsDiffer = new Set(rows.map((r) => r.url)).size > 1;
    if (urlsDiffer || rows.length === 1) {
      for (const row of rows) {
        const hit = await findByBookingUrl(sb, row.url);
        if (hit) {
          skippedExisting += 1;
          if (APPLY) {
            await applyLinkOut(
              sb,
              hit.id,
              row.url,
              row.priceLabel || '',
              sourceId(hit.organiser_id, row.day, title)
            );
            await sb
              .from('events')
              .update({ industries: normalizeEventNicheTags(['Women only']) })
              .eq('id', hit.id);
          }
          console.log('  · skip existing', row.day, title);
          continue;
        }
        const oneSpec = {
          ...spec,
          bookingUrl: row.url,
          priceLabel: row.priceLabel || '',
          description:
            row.description ||
            spec.description,
        };
        await publishOccurrences(
          sb,
          ATHENA_PRIMARY,
          oneSpec,
          [occ(row.day, row.start || '12:00:00', row.end || '14:00:00')],
          row.image || image
        );
        createdGroups += 1;
      }
      continue;
    }

    // Same booking URL across dates (rare) — series upsert
    const occurrences = rows.map((r) => occ(r.day, r.start || '12:00:00', r.end || '14:00:00'));
    await publishOccurrences(sb, ATHENA_PRIMARY, spec, occurrences, image);
    createdGroups += 1;
  }

  console.log('  · groups processed', createdGroups, 'skipped existing', skippedExisting);
}

async function importBlues(sb) {
  console.log('\n== The Blues Business Club ==');
  if (APPLY) {
    const { error } = await sb
      .from('organisers')
      .update({
        name: 'The Blues Business Club',
        website: 'https://www.southendunited.co.uk/',
        email: 'commercial@southend-united.co.uk',
        contact_email: 'commercial@southend-united.co.uk',
        listing_status: 'published',
        industries: normalizeEventNicheTags(['Sports & Golf']),
        description:
          'Southend United’s Blues Business Club — morning networking at Roots Hall with club insights, local professionals and refreshments in the Blues Legends Lounge.',
        photo_url: BLUES_IMAGE,
      })
      .eq('id', BLUES_ID);
    if (error) console.warn('  org patch', error.message);
    else console.log('  · organiser refreshed');
  } else {
    console.log('  · would refresh', BLUES_ID);
  }

  await publishOccurrences(
    sb,
    BLUES_ID,
    {
      title: 'Blues Business Club — February 2027',
      titleMatch: 'Blues Business Club',
      bookingUrl: BLUES_BOOKING,
      priceLabel: '£10',
      eventType: 'Meeting',
      eventFormat: 'In person',
      industries: ['Sports & Golf'],
      venue: 'Roots Hall — Blues Legends Lounge',
      addressLine1: 'Victoria Avenue',
      city: 'Southend-on-Sea',
      postcode: 'SS2 6NW',
      description:
        'Join Southend United at Roots Hall in the Blues Legends Lounge for a morning of networking, club insights and refreshments. Tea, coffee and pastries included — connect with local professionals from 9–11am.',
    },
    [occ('2027-02-02', '09:00:00', '11:00:00')],
    BLUES_IMAGE
  );
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run (pass --apply to write)');

  await importAthena(sb);
  await importBlues(sb);

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
