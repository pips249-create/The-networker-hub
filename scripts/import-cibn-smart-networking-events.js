#!/usr/bin/env node
/**
 * CIBN Connect — SMART Networking (online every Thursday from Jan 2027).
 * Source: https://cibnconnect.com/events
 *
 * Usage:
 *   node scripts/import-cibn-smart-networking-events.js
 *   node scripts/import-cibn-smart-networking-events.js --apply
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
const { eventImageDbValue } = require('../api/_lib/event-image');
const {
  CHECKOUT_LINK_OUT,
  normalizeExternalBookingUrl,
  normalizeExternalPriceLabel,
} = require('../api/_lib/connected-booking-util');
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'cibn-smart';
const ORGANISER_ID = '2f39e9b8-e10f-4682-8486-7fb56a70f6f9';
const BOOKING_URL = 'https://cibnconnect.com/events';
const IMAGE_URL =
  'https://assets.cdn.filesafe.space/wumSnehZIFHPc1tM1nlP/media/6891402f90250339c77a37bc.png';

const DESCRIPTION = `Ready to network like a pro? This club is your workshop for honing your skills and getting tangible results. We dive deep into best practices so you can stop guessing and start building a powerful network with confidence.

SMART Networking meets online every Thursday — practical advice, tools, and strategies for every level of networker.

Brought to you by CIBN Connect. Register on the CIBN events page.`;

function thursdays(fromIso, count) {
  const out = [];
  let d = new Date(fromIso + 'T12:00:00');
  while (out.length < count) {
    if (d.getDay() === 4) out.push(d.toISOString().slice(0, 10));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/** @type {Array<Record<string, string>>} */
const EVENTS = [];

// First Thursday of Jan 2027 → ~26 weeks through early July
for (const day of thursdays('2027-01-07', 26)) {
  EVENTS.push({
    title: 'SMART Networking — Online Business Networking',
    titleMatch: 'SMART Networking',
    eventType: 'Meeting',
    eventFormat: 'Online',
    date: `${day}T18:00:00`,
    endDate: `${day}T19:00:00`,
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description: DESCRIPTION,
    priceLabel: 'Register Now',
    bookingUrl: BOOKING_URL,
    imageUrl: IMAGE_URL,
    sourceId: `${SOURCE_PREFIX}:${day}`,
  });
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
  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: ORGANISER_ID,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log(`  · skip (already listed): ${spec.title} (${String(spec.date).slice(0, 10)})`);
    if (APPLY && plan.existingRows[0]) await applyLinkOut(sb, plan.existingRows[0].id, spec);
    return plan.existingRows[0] || null;
  }

  const base = {
    title: spec.title,
    groupId: ORGANISER_ID,
    type: spec.eventType || 'Meeting',
    eventFormat: 'Online',
    listingStatus: 'published',
    description: spec.description,
    venue: 'Online',
    addressLine1: '',
    city: 'Online',
    postcode: '',
    attendanceMode: 'tickets',
  };
  if (spec.imageUrl) base.photoUrl = spec.imageUrl;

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
    city: 'Online',
    postcode: null,
    outcode: null,
    venue: 'Online',
    address: null,
    location_label: 'Online',
    region_slug: 'london',
    meeting_type: 'Online',
    meeting_link: null,
    latitude: null,
    longitude: null,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    airtable_id: spec.sourceId,
  };
  if (spec.imageUrl) patch.image_url = eventImageDbValue(spec.imageUrl);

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
    .select('id, name, website')
    .eq('id', ORGANISER_ID)
    .maybeSingle();
  if (error) throw error;
  if (!org) {
    console.error('CIBN Connect organiser not found:', ORGANISER_ID);
    process.exit(1);
  }

  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log(`Organiser: ${org.name} (${org.id})`);
  console.log(`Dates: ${EVENTS.length} Thursdays from ${String(EVENTS[0].date).slice(0, 10)}`);

  let published = 0;
  let skipped = 0;
  for (const spec of EVENTS) {
    const result = await publishOne(sb, spec);
    if (result) published++;
    else skipped++;
  }
  console.log(`Done. published/touched=${published} skipped/dry=${skipped} total=${EVENTS.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
