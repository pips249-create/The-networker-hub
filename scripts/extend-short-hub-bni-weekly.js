#!/usr/bin/env node
/**
 * Extend short-horizon hub BNI weekly meeting series (same venue/time, checkout hub).
 *
 *   node scripts/extend-short-hub-bni-weekly.js
 *   node scripts/extend-short-hub-bni-weekly.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { createEvent } = require('../api/_lib/supabase-organiser-events');
const { parseEventDateInputToUtcIso } = require('../api/_lib/event-timezone');
const { eventImageDbValue } = require('../api/_lib/event-image');

const APPLY = process.argv.includes('--apply');
const UNTIL = '2027-06-30';
const SKIP = new Set(['2026-12-25', '2027-01-01']);

async function resolveTargets(sb) {
  const { data: orgs, error } = await sb
    .from('organisers')
    .select('id,name')
    .or(
      'name.ilike.%Cookson BNI%,name.ilike.%Leaders BNI%,name.ilike.%Vision BNI%,name.ilike.Enterprise BNI (Ilkley)%'
    );
  if (error) throw new Error(error.message);

  const targets = [];
  for (const org of orgs || []) {
    const { data: events } = await sb
      .from('events')
      .select('*')
      .eq('organiser_id', org.id)
      .eq('status', 'published')
      .eq('checkout_mode', 'hub')
      .gte('starts_at', '2026-12-01T00:00:00Z')
      .order('starts_at', { ascending: true });
    if (!events?.length) continue;
    const last = events[events.length - 1].starts_at;
    const days = (new Date(last) - new Date('2026-12-04T00:00:00Z')) / 86400000;
    if (events.length <= 6 || days < 50) targets.push({ org, events });
  }
  return targets;
}

function londonYmd(iso) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

function londonHm(iso) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(iso));
  let hour = Number(parts.find((p) => p.type === 'hour')?.value || '6');
  if (hour === 24) hour = 0;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || '45');
  return { hour, minute };
}

function addDaysYmd(ymd, days) {
  const [y, mo, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function weeklyDatesAfter(lastYmd, untilYmd) {
  const dates = [];
  let cur = addDaysYmd(lastYmd, 7);
  while (cur <= untilYmd) {
    if (!SKIP.has(cur)) dates.push(cur);
    cur = addDaysYmd(cur, 7);
  }
  return dates;
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  const targets = await resolveTargets(sb);
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log(
    'Targets:',
    targets.map((t) => `${t.org.name} (n=${t.events.length}, last=${londonYmd(t.events.at(-1).starts_at)})`)
  );

  let created = 0;
  for (const { org, events } of targets) {
    const tmpl = events[events.length - 1];
    if (!tmpl.series_group_id) {
      console.warn(`  skip ${org.name}: no series_group_id`);
      continue;
    }
    const startHm = londonHm(tmpl.starts_at);
    const endHm = londonHm(tmpl.ends_at || tmpl.starts_at);
    const lastYmd = londonYmd(tmpl.starts_at);
    const dates = weeklyDatesAfter(lastYmd, UNTIL);
    console.log(`\n· ${org.name}: ${dates.length} weekly dates after ${lastYmd} → ${UNTIL}`);

    for (const ymd of dates) {
      const date = `${ymd}T${String(startHm.hour).padStart(2, '0')}:${String(startHm.minute).padStart(2, '0')}:00`;
      const endDate = `${ymd}T${String(endHm.hour).padStart(2, '0')}:${String(endHm.minute).padStart(2, '0')}:00`;
      const startIso = parseEventDateInputToUtcIso(date);

      const { data: existing } = await sb
        .from('events')
        .select('id,status')
        .eq('organiser_id', org.id)
        .eq('series_group_id', tmpl.series_group_id)
        .eq('starts_at', startIso)
        .maybeSingle();
      if (existing) {
        if (existing.status !== 'published' && APPLY) {
          await sb
            .from('events')
            .update({ status: 'published', approval_status: 'Approved', checkout_mode: 'hub' })
            .eq('id', existing.id);
          console.log(`  re-published ${ymd}`);
        } else {
          console.log(`  skip exists ${ymd}`);
        }
        continue;
      }

      if (!APPLY) {
        console.log(`  would create hub ${ymd}`);
        continue;
      }

      const ev = await createEvent({
        title: tmpl.title,
        groupId: org.id,
        type: tmpl.event_type || 'Meeting',
        eventFormat: tmpl.meeting_type || 'In person',
        listingStatus: 'published',
        description: tmpl.description || '',
        venue: tmpl.venue,
        addressLine1: tmpl.address,
        city: tmpl.city,
        postcode: tmpl.postcode,
        date,
        endDate,
        seriesGroupId: tmpl.series_group_id,
        checkoutMode: 'hub',
        attendanceMode: tmpl.attendance_mode || 'tickets',
        photoUrl: tmpl.image_url || undefined,
      });

      const patch = {
        status: 'published',
        approval_status: 'Approved',
        checkout_mode: 'hub',
        series_group_id: tmpl.series_group_id,
        venue: tmpl.venue,
        address: tmpl.address,
        city: tmpl.city,
        postcode: tmpl.postcode,
        outcode: tmpl.outcode,
        location_label: tmpl.location_label,
        region_slug: tmpl.region_slug,
        latitude: tmpl.latitude,
        longitude: tmpl.longitude,
        duplicated_from_event_id: tmpl.id,
        ticket_sales_enabled: Boolean(tmpl.ticket_sales_enabled),
        recurrence_pattern: 'weekly',
      };
      if (tmpl.image_url) patch.image_url = eventImageDbValue(tmpl.image_url);
      const { error } = await sb.from('events').update(patch).eq('id', ev.id);
      if (error) console.warn(`  patch failed ${ymd}`, error.message);
      else {
        created += 1;
        console.log(`  published hub ${ymd}`);
      }
    }
  }

  console.log(APPLY ? `\nDone. Created ${created}.` : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
