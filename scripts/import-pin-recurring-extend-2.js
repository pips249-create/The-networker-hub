#!/usr/bin/env node
/**
 * PIN chapter recurring-date extensions wave 2 + cancel wrong Kent Mondays.
 * Usage:
 *   node scripts/import-pin-recurring-extend-2.js
 *   node scripts/import-pin-recurring-extend-2.js --apply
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
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');
const { londonDateKeyFromIso } = require('../api/_lib/event-timezone');

const APPLY = process.argv.includes('--apply');
const FILES = [
  { sourcePrefix: 'pinrec2', path: path.join(__dirname, 'data', 'pin-meetings-recurring-extend-2.json') },
];

const KENT_MONDAYS = [
  '2027-01-04','2027-02-01','2027-03-01','2027-04-05','2027-05-03','2027-06-07',
  '2027-07-05','2027-08-02','2027-09-06','2027-10-04','2027-11-01','2027-12-06',
];

function cleanImage(url) {
  const v = eventImageDbValue(url);
  return v ? v.split('?')[0] : null;
}

function sourceId(prefix, organiserId, day, title) {
  return (
    prefix +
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
  const postcode = String(spec.postcode || '').trim();
  const venue = String(spec.venue || '').trim();
  const addressLine1 = String(spec.addressLine1 || '').trim();
  let city = String(spec.city || '').trim();
  let outcode = parseOutcode(postcode) || '';
  let lat = null;
  let lng = null;
  const derived = deriveLocationFields({ venue, addressLine1, city, postcode });
  if (postcode && !/^D\d/i.test(postcode)) {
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

async function patchOrgContacts(sb, orgId, block) {
  const patch = {
    listing_status: block.listingStatus || 'published',
    website: block.website || null,
  };
  if (block.description) patch.description = block.description;
  if (block.industries) patch.industries = normalizeEventNicheTags(block.industries);
  if (block.logoUrl) patch.photo_url = block.logoUrl;
  if (block.email) {
    patch.email = block.email;
    patch.contact_email = block.email;
  }
  if (block.phone) patch.phone = block.phone;
  const { error } = await sb.from('organisers').update(patch).eq('id', orgId);
  if (error) console.warn('    org contact patch failed', error.message);
}

async function ensureOrg(sb, block) {
  const name = block.organiserName;
  if (block.organiserId && APPLY) {
    await patchOrgContacts(sb, block.organiserId, block);
    console.log('  · patched organiser ' + block.organiserId);
    await assignUniqueOrganiserSlug(sb, block.organiserId, name);
    return block.organiserId;
  }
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
    return org ? org.id : null;
  }
  if (!org) {
    org = await createGroup({
      name,
      website: block.website || null,
      description: block.description || null,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: normalizeEventNicheTags(block.industries || []),
      logoUrl: block.logoUrl || null,
    });
    console.log('  · created organiser ' + org.id);
    await patchOrgContacts(sb, org.id, block);
  } else {
    await patchOrgContacts(sb, org.id, { ...block, logoUrl: block.logoUrl || org.photo_url });
    console.log('  · updated organiser ' + org.id);
  }
  await assignUniqueOrganiserSlug(sb, org.id, name);
  return org.id;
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

function bookingForDay(spec, day) {
  const hit = (spec.dates || []).find((d) => d.day === day);
  return (hit && (hit.url || hit.website)) || spec.bookingUrl;
}

async function publishSeries(sb, organiserId, spec, sourcePrefix) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return null;
  }
  const niches = normalizeEventNicheTags(spec.industries || []);
  const occurrences = (spec.dates || []).map((d) => {
    const start = d.day + 'T' + (d.start || '09:00:00');
    let endDate;
    if (d.end && String(d.end).includes('T')) endDate = d.end;
    else if (d.end && /^\d{4}-\d{2}-\d{2}/.test(String(d.end))) endDate = d.end;
    else endDate = d.day + 'T' + (d.end || '17:00:00');
    return { date: start, endDate };
  });
  if (!occurrences.length) {
    console.log('  · skip (no dates): ' + spec.title);
    return null;
  }
  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });
  if (plan.allDatesExist) {
    console.log('  · skip (already listed): ' + spec.title);
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        await applyLinkOut(
          sb,
          row.id,
          bookingForDay(spec, day),
          spec.priceLabel,
          sourceId(sourcePrefix, organiserId, day, spec.title)
        );
      }
    }
    return plan.existingRows[0] || null;
  }
  const geo = await enrichGeo(spec);
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: spec.eventFormat || 'In person',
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
  if (!APPLY) {
    console.log(
      '  · would publish: ' +
        spec.title +
        ' × ' +
        toCreate.length +
        ' | ' +
        spec.priceLabel +
        (niches.length ? ' | ' + niches.join(', ') : '')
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
      image_url: eventImageDbValue(imageUrl),
      photo_url: eventImageDbValue(imageUrl),
      event_type: spec.eventType || 'Meeting',
      description: spec.description,
      industries: niches,
      meeting_type: 'In person',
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
      bookingForDay(spec, day || String(toCreate[0].date).slice(0, 10)),
      spec.priceLabel,
      sourceId(sourcePrefix, organiserId, day || String(toCreate[0].date).slice(0, 10), spec.title)
    );
  }
  console.log('  · published ' + events.length + ': ' + spec.title);
  return events[0];
}

async function cancelWrongKentMondays(sb) {
  const pinId = '3c700aea-1f06-4048-ba84-c2fae9874978';
  const { data } = await sb
    .from('events')
    .select('id, starts_at, status')
    .eq('organiser_id', pinId)
    .eq('title', 'pin Meeting — Kent')
    .neq('status', 'cancelled');
  const want = new Set(KENT_MONDAYS);
  const toCancel = (data || []).filter((r) => want.has(londonDateKeyFromIso(r.starts_at)));
  if (!APPLY) {
    console.log('\n== Kent cleanup ==\n  · would cancel', toCancel.length, 'wrong 1st-Monday dates');
    return;
  }
  for (const row of toCancel) {
    const { error } = await sb.from('events').update({ status: 'cancelled' }).eq('id', row.id);
    if (error) console.warn('    cancel failed', row.id, error.message);
  }
  console.log('\n== Kent cleanup ==\n  · cancelled', toCancel.length, 'wrong 1st-Monday dates (now 1st Thursday)');
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  for (const file of FILES) {
    const raw = JSON.parse(fs.readFileSync(file.path, 'utf8'));
    console.log('\n== ' + raw.organiserName + ' ==');
    const organiserId = await ensureOrg(sb, raw);
    if (!organiserId && APPLY) continue;
    for (const ev of raw.events || []) {
      await publishSeries(sb, organiserId, ev, file.sourcePrefix);
    }
  }
  await cancelWrongKentMondays(sb);
  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
