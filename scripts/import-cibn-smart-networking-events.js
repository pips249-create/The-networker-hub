#!/usr/bin/env node
/**
 * CIBN Connect weekly online clubs (from https://cibnconnect.com/events).
 * - SMART Networking — Thursdays 21:00 UK
 * - Boss Club — Thursdays 14:30 UK
 * - Positively Women's — Tuesdays 20:00 UK
 * - Monday Multipliers — Mondays 14:30 UK
 *
 * Horizon: Jan 2027 → end of Jul 2027 (≥7 months).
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
const { parseEventDateInputToUtcIso } = require('../api/_lib/event-timezone');

const APPLY = process.argv.includes('--apply');
const ORGANISER_ID = '2f39e9b8-e10f-4682-8486-7fb56a70f6f9';
const RANGE_END = '2027-07-31';

/** Weekdays: 0=Sun … 4=Thu */
function weekdaysUntil(fromIso, weekday, endIso) {
  const out = [];
  const end = new Date(endIso + 'T12:00:00');
  let d = new Date(fromIso + 'T12:00:00');
  while (d.getDay() !== weekday) d.setDate(d.getDate() + 1);
  while (d <= end) {
    out.push(d.toISOString().slice(0, 10));
    d.setDate(d.getDate() + 7);
  }
  return out;
}

const SERIES = [
  {
    key: 'smart',
    title: 'SMART Networking — Online Business Networking',
    titleMatch: 'SMART Networking',
    weekday: 4,
    firstDay: '2027-01-07',
    startTime: '21:00:00',
    endTime: '22:00:00',
    bookingUrl: 'https://api.leadconnectorhq.com/widget/booking/MCI1dOYarlh7Ou0a1hlt',
    imageUrl:
      'https://assets.cdn.filesafe.space/wumSnehZIFHPc1tM1nlP/media/6891402f90250339c77a37bc.png',
    priceLabel: 'Register Now',
    description: `Ready to network like a pro? This club is your workshop for honing your skills and getting tangible results. We dive deep into best practices so you can stop guessing and start building a powerful network with confidence.

SMART Networking meets online every Thursday at 9pm (UK) — practical advice, tools, and strategies for every level of networker.

Brought to you by CIBN Connect.`,
  },
  {
    key: 'boss',
    title: 'Boss Club — Online Networking',
    titleMatch: 'Boss Club',
    weekday: 4,
    firstDay: '2027-01-07',
    startTime: '14:30:00',
    endTime: '15:30:00',
    bookingUrl: 'https://api.leadconnectorhq.com/widget/booking/8KMVimBbtF3X7vPZSnH3',
    imageUrl:
      'https://assets.cdn.filesafe.space/wumSnehZIFHPc1tM1nlP/media/68a3a3158a93406de513413c.webp',
    priceLabel: 'Register Now',
    description: `Join Chris Breen for this weekly online networking and strategy meeting.

The BOSS networking club features new topics every week. These topics encourage healthy learning activities, and afford you the opportunity to share your industry specific advice.

Structure includes an introduction round where attendees get 60 seconds to introduce themselves, share who they are, what they do, and what they're looking for.

Online every Thursday at 2:30pm (UK). Brought to you by CIBN Connect.`,
  },
  {
    key: 'positively-womens',
    title: "Positively Women's — Online Networking",
    titleMatch: "Positively Women's",
    weekday: 2,
    firstDay: '2027-01-05',
    startTime: '20:00:00',
    endTime: '21:00:00',
    bookingUrl: 'https://api.leadconnectorhq.com/widget/booking/cwuS9PYWFCin0AjXOK8L',
    imageUrl:
      'https://assets.cdn.filesafe.space/wumSnehZIFHPc1tM1nlP/media/68a3a3358a93407ca41344a7.webp',
    priceLabel: 'Register Now',
    description: `Join this weekly women's networking group, where community and relationship building are top of mind. This fantastic group of business owners is famously friendly and supportive, and you will be able to book meetings on the spot.

60-second introductions — share who you are, what you do, and what you're looking for.

Online every Tuesday at 8pm (UK). Brought to you by CIBN Connect.`,
  },
  {
    key: 'monday-multipliers',
    title: 'Monday Multipliers — Online Networking',
    titleMatch: 'Monday Multipliers',
    weekday: 1,
    firstDay: '2027-01-04',
    startTime: '14:30:00',
    endTime: '15:30:00',
    bookingUrl: 'https://link.cibnconnect.com/widget/bookings/monday-multipliers',
    imageUrl:
      'https://assets.cdn.filesafe.space/wumSnehZIFHPc1tM1nlP/media/69cc63586ec6349381235beb.png',
    priceLabel: 'Register Now',
    description: `Join Michel Hancock for Monday Multipliers — a focused, high-energy environment where business owners come together before the week begins to:

• Clarify top priorities
• Strengthen strategic connections
• Share opportunities and insights
• Increase accountability
• Build real momentum

Online every Monday at 2:30pm (UK). Brought to you by CIBN Connect.`,
  },
];

function buildEvents() {
  const events = [];
  for (const series of SERIES) {
    for (const day of weekdaysUntil(series.firstDay, series.weekday, RANGE_END)) {
      events.push({
        ...series,
        date: `${day}T${series.startTime}`,
        endDate: `${day}T${series.endTime}`,
        sourceId: `cibn-${series.key}:${day}`,
      });
    }
  }
  return events;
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

async function syncExistingSmartTimes(sb) {
  const { data: rows, error } = await sb
    .from('events')
    .select('id, starts_at, ends_at, title')
    .eq('organiser_id', ORGANISER_ID)
    .ilike('title', 'SMART Networking%');
  if (error) throw error;
  let updated = 0;
  for (const row of rows || []) {
    const start = String(row.starts_at || '');
    const day = start.slice(0, 10);
    if (!day) continue;
    const nextStart = parseEventDateInputToUtcIso(`${day}T21:00:00`);
    const nextEnd = parseEventDateInputToUtcIso(`${day}T22:00:00`);
    if (row.starts_at === nextStart && row.ends_at === nextEnd) continue;
    if (!APPLY) {
      console.log(`  · would retime SMART ${day} → 21:00 UK`);
      updated++;
      continue;
    }
    const { error: upErr } = await sb
      .from('events')
      .update({
        starts_at: nextStart,
        ends_at: nextEnd,
        external_booking_url: normalizeExternalBookingUrl(
          'https://api.leadconnectorhq.com/widget/booking/MCI1dOYarlh7Ou0a1hlt'
        ),
        description: SERIES[0].description,
      })
      .eq('id', row.id);
    if (upErr) console.warn('    retime failed', row.id, upErr.message);
    else updated++;
  }
  console.log(`SMART retime: ${updated} row(s)`);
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
    if (APPLY && plan.existingRows[0]) {
      await applyLinkOut(sb, plan.existingRows[0].id, spec);
      if (spec.imageUrl) {
        await sb
          .from('events')
          .update({
            image_url: eventImageDbValue(spec.imageUrl),
            description: spec.description,
          })
          .eq('id', plan.existingRows[0].id);
      }
    }
    return plan.existingRows[0] || null;
  }

  const base = {
    title: spec.title,
    groupId: ORGANISER_ID,
    type: 'Meeting',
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
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: ${spec.title} | ${String(spec.date).slice(0, 16)}`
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
    .select('id, name')
    .eq('id', ORGANISER_ID)
    .maybeSingle();
  if (error) throw error;
  if (!org) {
    console.error('CIBN Connect organiser not found');
    process.exit(1);
  }

  const events = buildEvents();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log(`Organiser: ${org.name}`);
  for (const s of SERIES) {
    const n = events.filter((e) => e.key === s.key).length;
    console.log(
      `  ${s.title}: ${n} dates · ${s.startTime.slice(0, 5)} UK · ${s.firstDay} → ${RANGE_END}`
    );
  }

  console.log('\nRetiming existing SMART Networking rows to 21:00…');
  await syncExistingSmartTimes(sb);

  console.log('\nPublishing / extending series…');
  let published = 0;
  let skipped = 0;
  for (const spec of events) {
    const result = await publishOne(sb, spec);
    if (result) published++;
    else skipped++;
  }
  console.log(`Done. published/touched=${published} skipped/dry=${skipped} total=${events.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
