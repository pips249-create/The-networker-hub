#!/usr/bin/env node
/**
 * Import curated chamber Link Out events from JSON files.
 *
 * Usage:
 *   node scripts/import-chamber-curated-json.js [paths...]            # dry-run
 *   node scripts/import-chamber-curated-json.js --apply [paths...]
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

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
const { normalizeEventType } = require('../api/_lib/event-types');

const APPLY = process.argv.includes('--apply');
const files = process.argv.slice(2).filter((a) => a !== '--apply');
const DEFAULT_FILES = [
  '/tmp/chamber-all/curated-api.json',
  '/tmp/chamber-all/curated-batch2.json',
  '/tmp/chamber-all/curated-batch3.json',
];

function publicPriceLabel(raw) {
  let text = String(raw || '').trim();
  if (!text) return 'See website';

  // Prefer an explicit non-member figure when present.
  const nonMember =
    text.match(/non[- ]?members?\s*[:=]?\s*(free|£\s*[\d,.]+(?:\s*\+\s*VAT)?)/i) ||
    text.match(/(?:^|[;,(])\s*(£\s*[\d,.]+(?:\s*\+\s*VAT)?)\s*(?:\(|$|;|,).*non/i) ||
    text.match(/non[- ]?member[^\d£]*((?:£\s*[\d,.]+(?:\s*\+\s*VAT)?)|free)/i);
  if (nonMember) {
    const v = String(nonMember[1] || '').replace(/\s+/g, ' ').trim();
    if (/^free$/i.test(v)) return 'Free';
    if (/£/.test(v)) return normalizeExternalPriceLabel(v.replace(/\s+/g, ''));
  }

  // Split "Free / £20" style — keep as public dual label.
  if (/free\s*\/\s*£/i.test(text) || /£.+\s*\/\s*£/i.test(text)) {
    return normalizeExternalPriceLabel(text);
  }

  // Member-only framing → neutral public CTA.
  if (/^members?\s+(free|only)\b/i.test(text) || /^chamber members?\b/i.test(text)) {
    return 'See website';
  }
  if (/members?\s+free/i.test(text) && !/non/i.test(text) && !/\//.test(text)) {
    return 'See website';
  }

  // "Non-member £36" → "£36"
  const leadingNon = text.match(/^non[- ]?members?\s*[:=]?\s*(£\s*[\d,.]+(?:\s*\+\s*VAT)?|free)/i);
  if (leadingNon) {
    const v = leadingNon[1].replace(/\s+/g, ' ').trim();
    return /^free$/i.test(v) ? 'Free' : normalizeExternalPriceLabel(v.replace(/\s+/g, ''));
  }

  if (/ticketed|see (website|booking|eventbrite|organiser)/i.test(text)) {
    return normalizeExternalPriceLabel(text.slice(0, 80));
  }

  return normalizeExternalPriceLabel(text.slice(0, 80)) || 'See website';
}

function shouldSkipEvent(spec) {
  const date = String(spec.date || '');
  const venue = String(spec.venue || '');
  // Date-only placeholders with no real start time / venue.
  if (/T00:00:00/.test(date) && /to be confirmed|tbc/i.test(venue)) return 'tbc-midnight';
  if (!date || date < '2026-12-04') return 'past-or-missing-date';
  if (!String(spec.title || '').trim()) return 'no-title';
  if (!String(spec.bookingUrl || '').trim()) return 'no-booking';
  return '';
}

async function enrichGeo(spec, defaultRegion) {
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
  if (/^online$/i.test(city) || /online|zoom|teams|webinar/i.test(spec.eventFormat || '')) {
    return {
      venue: venue || 'Online',
      addressLine1: '',
      city: 'Online',
      postcode: '',
      location: 'Online',
      outcode: '',
      lat: null,
      lng: null,
      regionSlug: defaultRegion || null,
    };
  }
  const locationLabel = derived.location || city || venue || '';
  const regionSlug =
    resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) ||
    defaultRegion ||
    null;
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
  const url = normalizeExternalBookingUrl(bookingUrl);
  const label = publicPriceLabel(priceLabel);
  if (!url || !label) {
    console.warn('    Link Out skipped', eventId);
    return;
  }
  const { error } = await sb
    .from('events')
    .update({
      checkout_mode: CHECKOUT_LINK_OUT,
      external_booking_url: url,
      external_price_label: label,
      ticket_sales_enabled: true,
    })
    .eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
  else console.log(`  · Link Out: ${label}`);
}

async function publishOne(sb, chamber, spec, sourceTag) {
  const skip = shouldSkipEvent(spec);
  if (skip) {
    console.log(`  · skip (${skip}): ${spec.title}`);
    return null;
  }

  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const titleMatch = String(spec.titleMatch || spec.title).slice(0, 40);
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: chamber.organiserId,
    titlePrefix: titleMatch,
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log(`  · skip (already listed): ${spec.title}`);
    if (APPLY && plan.existingRows[0]) {
      await applyLinkOut(sb, plan.existingRows[0].id, spec.bookingUrl, spec.priceLabel);
    }
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec, chamber.defaultRegion);
  const bookVia = chamber.organiserName || 'organiser';
  const description = [spec.description, 'Book via ' + bookVia + ': ' + spec.bookingUrl]
    .filter(Boolean)
    .join('\n\n');
  const eventType = normalizeEventType(spec.eventType || 'Meeting');
  const base = {
    title: spec.title,
    groupId: chamber.organiserId,
    type: eventType,
    eventFormat: spec.eventFormat || (/online|webinar/i.test(eventType) ? 'Online' : 'In person'),
    listingStatus: 'published',
    description,
    venue: geo.venue,
    addressLine1: geo.addressLine1,
    city: geo.city,
    postcode: geo.postcode,
    attendanceMode: spec.attendanceMode || 'tickets',
  };
  if (spec.imageUrl) base.photoUrl = spec.imageUrl;

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  const priceLabel = publicPriceLabel(spec.priceLabel);
  if (!APPLY) {
    console.log(
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: ${spec.title} | ${spec.date} | ${geo.city} ${geo.postcode} | ${priceLabel} | ${eventType}`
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

  const sourceId =
    sourceTag +
    ':' +
    String(titleMatch)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') +
    ':' +
    String(spec.date).slice(0, 10);

  const patch = {
    city: geo.city || null,
    postcode: geo.postcode || null,
    outcode: geo.outcode || null,
    venue: geo.venue || null,
    address: geo.addressLine1 || null,
    location_label: geo.location || geo.city,
    region_slug: geo.regionSlug,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    airtable_id: sourceId,
    event_type: eventType,
  };
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;
  if (spec.imageUrl) patch.image_url = eventImageDbValue(spec.imageUrl);
  if (/online/i.test(geo.city) || /online|webinar/i.test(spec.eventFormat || eventType)) {
    patch.meeting_type = 'Online';
    patch.meeting_link = null;
  }

  for (const ev of events) {
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(sb, ev.id, spec.bookingUrl, spec.priceLabel);
  }

  console.log(`  · published ${events.length}: ${spec.title}`);
  return events[0];
}

function loadChambers(filePath) {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!Array.isArray(raw)) throw new Error('Expected array in ' + filePath);
  return raw;
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  const paths = (files.length ? files : DEFAULT_FILES).filter((p) => fs.existsSync(p));
  if (!paths.length) {
    console.error('No curated JSON files found');
    process.exit(1);
  }

  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  let published = 0;
  let skipped = 0;

  for (const filePath of paths) {
    const sourceTag = path.basename(filePath, '.json').replace(/^curated-/, 'chamber-');
    console.log('\n###', filePath);
    const chambers = loadChambers(filePath);
    for (const chamber of chambers) {
      if (!chamber.organiserId) {
        console.warn('  missing organiserId', chamber.organiserName);
        continue;
      }
      console.log(
        `\n=== ${chamber.organiserName || chamber.organiserId} (${(chamber.events || []).length} curated)`
      );
      const { data: org, error } = await sb
        .from('organisers')
        .select('id, name, listing_status, email, contact_email')
        .eq('id', chamber.organiserId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!org) {
        console.error('  organiser not found — skip');
        continue;
      }
      console.log(`  · ${org.name} (${org.listing_status})`);

      for (const spec of chamber.events || []) {
        const before = published;
        const row = await publishOne(sb, chamber, spec, sourceTag);
        if (row && APPLY) published += 1;
        else if (!APPLY && !shouldSkipEvent(spec)) published += 1;
        else skipped += 1;
        void before;
      }
    }
  }

  console.log(
    APPLY
      ? `\nDone. Published/updated path complete. would-count≈${published}, skipped≈${skipped}`
      : `\nDry-run complete. Would publish≈${published}, skip≈${skipped}. Re-run with --apply to write.`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
