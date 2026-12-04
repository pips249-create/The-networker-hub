#!/usr/bin/env node
/**
 * Fix incomplete 20 Oct 2026 series extensions for TOP Networking UK:
 * - Bournemouth: Oct 20 dates are on the correct fortnight but have no tickets
 * - Christchurch: Oct 20 dates landed on the opposite fortnight with no tickets;
 *   archive those and create priced dates on the original bi-weekly cadence
 *
 *   node scripts/fix-top-christchurch-bournemouth-oct20-extensions.js
 *   node scripts/fix-top-christchurch-bournemouth-oct20-extensions.js --dry-run
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env.local') });
const { createClient } = require('@supabase/supabase-js');
const { parseEventDateInputToUtcIso, londonDatePartsFromIso } = require('../api/_lib/event-timezone');

const DRY = process.argv.includes('--dry-run');
const ORG_ID = '3ca3085f-2c5b-4a5b-b578-f7b87e056d37';
const CH_SERIES = '49349ecd-e0f9-4db7-80af-a1314b555b14';
const BM_SERIES = '574c964a-dcc6-4c96-803a-a98351d32108';
const OCT20_PREFIX = '2026-10-20';
const DAY_MS = 24 * 60 * 60 * 1000;
const CH_LOCAL_START = { hour: 6, minute: 45 };
const CH_LOCAL_END = { hour: 9, minute: 30 };

function sb() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
  return createClient(url, key, { auth: { persistSession: false } });
}

async function nextSlug(client, base) {
  const { data, error } = await client.from('events').select('slug').ilike('slug', `${base}%`);
  if (error) throw new Error(error.message);
  const used = new Set((data || []).map((r) => String(r.slug || '')));
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

async function loadSeries(client, seriesId) {
  const { data, error } = await client
    .from('events')
    .select('*')
    .eq('series_group_id', seriesId)
    .eq('organiser_id', ORG_ID)
    .order('starts_at', { ascending: true });
  if (error) throw new Error(error.message);
  return data || [];
}

async function ticketTemplate(client, eventId) {
  const { data, error } = await client
    .from('tickets')
    .select('*')
    .eq('event_id', eventId)
    .eq('status', 'Active')
    .order('display_order', { ascending: true })
    .limit(1);
  if (error) throw new Error(error.message);
  if (!data || !data.length) throw new Error(`No active ticket on ${eventId}`);
  return data[0];
}

async function ensureTicket(client, event, tmplTicket) {
  const { count, error: countErr } = await client
    .from('tickets')
    .select('id', { count: 'exact', head: true })
    .eq('event_id', event.id);
  if (countErr) throw new Error(countErr.message);
  if (count) {
    console.log(`  ticket already exists for ${event.starts_at.slice(0, 10)}`);
    return false;
  }

  const row = {
    name: tmplTicket.name,
    description: tmplTicket.description,
    price: tmplTicket.price,
    quantity: tmplTicket.quantity,
    ticket_type: tmplTicket.ticket_type || 'Standard',
    sale_starts_at: null,
    sale_ends_at: event.starts_at,
    status: 'Active',
    event_id: event.id,
    display_order: tmplTicket.display_order != null ? tmplTicket.display_order : 0,
    visibility: tmplTicket.visibility || 'public',
    series_scope: tmplTicket.series_scope || 'date',
  };

  if (DRY) {
    console.log(`  [dry-run] insert ticket £${row.price} for ${event.starts_at.slice(0, 10)}`);
    return true;
  }

  const { error } = await client.from('tickets').insert(row);
  if (error) throw new Error(error.message);
  console.log(`  inserted ticket £${row.price} for ${event.starts_at.slice(0, 10)}`);
  return true;
}

async function enableSales(client, event, price) {
  const patch = {
    min_ticket_price: price,
    ticket_sales_enabled: true,
    recurrence_pattern: 'bi-weekly',
    attendance_mode: 'tickets',
    checkout_mode: 'hub',
  };
  if (DRY) {
    console.log(`  [dry-run] enable sales on ${event.starts_at.slice(0, 10)} £${price}`);
    return;
  }
  const { error } = await client.from('events').update(patch).eq('id', event.id);
  if (error) throw new Error(error.message);
  console.log(`  enabled sales on ${event.starts_at.slice(0, 10)} £${price}`);
}

async function fixBournemouth(client) {
  console.log('\n=== Bournemouth: price Oct 20 extensions ===');
  const rows = await loadSeries(client, BM_SERIES);
  const priced = rows.filter((e) => e.min_ticket_price != null && e.ticket_sales_enabled !== false);
  if (!priced.length) throw new Error('No priced Bournemouth template');
  const tmplEvent = priced[priced.length - 1];
  const tmplTicket = await ticketTemplate(client, tmplEvent.id);
  const price = Number(tmplTicket.price);

  const targets = rows.filter(
    (e) =>
      String(e.created_at || '').startsWith(OCT20_PREFIX) &&
      e.status === 'published' &&
      (e.min_ticket_price == null || e.ticket_sales_enabled === false)
  );
  console.log(`Found ${targets.length} unpriced Bournemouth date(s)`);

  for (const ev of targets) {
    await ensureTicket(client, ev, tmplTicket);
    await enableSales(client, ev, price);
  }
  return targets.length;
}

function londonDayNumber(iso) {
  const p = londonDatePartsFromIso(iso);
  if (!p) return null;
  return Math.floor(Date.UTC(p.year, p.month - 1, p.day) / DAY_MS);
}

async function archiveWrongChristchurch(client, rows) {
  // Original cadence: every 14 London calendar days from first priced date
  const firstPriced = rows.find((e) => e.min_ticket_price != null);
  if (!firstPriced) throw new Error('No priced Christchurch anchor');
  const anchorDay = londonDayNumber(firstPriced.starts_at);

  const wrong = rows.filter((e) => {
    if (!String(e.created_at || '').startsWith(OCT20_PREFIX)) return false;
    if (e.status === 'archived') return false;
    const day = londonDayNumber(e.starts_at);
    if (day == null || anchorDay == null) return true;
    return (day - anchorDay) % 14 !== 0;
  });

  console.log(`Archiving ${wrong.length} off-cadence Christchurch date(s)`);
  for (const ev of wrong) {
    if (DRY) {
      console.log(`  [dry-run] archive ${ev.starts_at.slice(0, 10)} ${ev.slug}`);
      continue;
    }
    const { error } = await client
      .from('events')
      .update({ status: 'archived', ticket_sales_enabled: false })
      .eq('id', ev.id);
    if (error) throw new Error(error.message);
    console.log(`  archived ${ev.starts_at.slice(0, 10)} ${ev.slug}`);
  }
  return { wrong, firstPriced };
}

function addCalendarDays(year, month, day, days) {
  const dt = new Date(Date.UTC(year, month - 1, day));
  dt.setUTCDate(dt.getUTCDate() + days);
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

/** Keep UK wall-clock 06:45–09:30 across BST/GMT. */
function buildChristchurchExtensionSlots(lastPricedStartsAt, count) {
  const parts = londonDatePartsFromIso(lastPricedStartsAt);
  if (!parts) throw new Error('Could not read London date parts for Christchurch anchor');
  let y = parts.year;
  let m = parts.month;
  let d = parts.day;
  const out = [];
  for (let i = 0; i < count; i += 1) {
    ({ year: y, month: m, day: d } = addCalendarDays(y, m, d, 14));
    const ymd = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const startsAt = parseEventDateInputToUtcIso(
      `${ymd}T${String(CH_LOCAL_START.hour).padStart(2, '0')}:${String(CH_LOCAL_START.minute).padStart(2, '0')}`
    );
    const endsAt = parseEventDateInputToUtcIso(
      `${ymd}T${String(CH_LOCAL_END.hour).padStart(2, '0')}:${String(CH_LOCAL_END.minute).padStart(2, '0')}`
    );
    out.push({ startsAt, endsAt });
  }
  return out;
}

function eventInsertFromTemplate(tmpl, startsAt, endsAt, slug) {
  const skip = new Set([
    'id',
    'created_at',
    'updated_at',
    'airtable_id',
    'cancelled_at',
    'cancellation_id',
    'locked',
    'locked_reason',
    'locked_at',
    'payout_held',
    'payout_held_reason',
    'almost_full_email_sent_at',
    'connections_email_sent_at',
    'connections_email_sent_count',
    'organiser_share_email_sent_at',
    'post_event_organiser_checklist_sent_at',
    'featured',
    'featured_until',
    'featured_plan',
    'featured_paid_at',
    'featured_amount_gbp',
    'featured_stripe_session_id',
    'featured_expiry_reminder_sent_at',
    'duplicated_from_event_id',
    'suppress_new_event_emails',
  ]);
  const row = {};
  for (const [k, v] of Object.entries(tmpl)) {
    if (skip.has(k)) continue;
    row[k] = v;
  }
  const now = new Date().toISOString();
  row.starts_at = startsAt;
  row.ends_at = endsAt;
  row.slug = slug;
  row.status = 'published';
  row.approval_status = 'Approved';
  row.published_at = now;
  row.min_ticket_price = 18.5;
  row.ticket_sales_enabled = true;
  row.recurrence_pattern = 'bi-weekly';
  row.series_group_id = CH_SERIES;
  row.attendance_mode = 'tickets';
  row.checkout_mode = 'hub';
  row.needs_organiser_setup_review = false;
  row.duplicated_from_event_id = tmpl.id;
  row.suppress_new_event_emails = true;
  return row;
}

async function extendChristchurch(client) {
  console.log('\n=== Christchurch: archive wrong fortnights + extend correct cadence ===');
  const rows = await loadSeries(client, CH_SERIES);
  await archiveWrongChristchurch(client, rows);

  const priced = rows
    .filter((e) => e.min_ticket_price != null && e.status !== 'archived')
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  if (!priced.length) throw new Error('No priced Christchurch dates left');

  const tmplEvent = priced[priced.length - 1];
  const tmplTicket = await ticketTemplate(client, tmplEvent.id);

  const existingStarts = new Set(rows.map((e) => e.starts_at.slice(0, 16)));
  // Match Bournemouth horizon (~8 fortnightly dates into spring 2027)
  const desired = buildChristchurchExtensionSlots(tmplEvent.starts_at, 8);
  const toCreate = desired.filter((slot) => !existingStarts.has(slot.startsAt.slice(0, 16)));

  console.log(`Creating ${toCreate.length} on-cadence Christchurch date(s) from ${tmplEvent.starts_at.slice(0, 10)}`);

  for (const slot of toCreate) {
    const slug = await nextSlug(client, 'top-club-christchurch');
    const insertRow = eventInsertFromTemplate(tmplEvent, slot.startsAt, slot.endsAt, slug);

    if (DRY) {
      console.log(`  [dry-run] create ${slot.startsAt} slug=${slug} £18.50`);
      continue;
    }

    const { data: created, error } = await client.from('events').insert(insertRow).select('*').single();
    if (error) throw new Error(error.message);

    await ensureTicket(client, created, tmplTicket);
    console.log(`  created ${created.starts_at} ${created.slug} £18.50`);
  }

  return toCreate.length;
}

async function verify(client) {
  console.log('\n=== Verify ===');
  for (const [label, seriesId] of [
    ['Christchurch', CH_SERIES],
    ['Bournemouth', BM_SERIES],
  ]) {
    const now = new Date().toISOString();
    const rows = (await loadSeries(client, seriesId)).filter(
      (e) => e.status === 'published' && e.starts_at >= now
    );
    const unpriced = rows.filter((e) => e.min_ticket_price == null || e.ticket_sales_enabled === false);
    console.log(
      `${label}: ${rows.length} upcoming published, ${unpriced.length} unpriced`,
      unpriced.map((e) => e.starts_at.slice(0, 10)).join(', ') || '(none)'
    );
  }
}

async function main() {
  console.log(DRY ? 'DRY RUN' : 'APPLYING FIX');
  const client = sb();
  await fixBournemouth(client);
  await extendChristchurch(client);
  await verify(client);
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
