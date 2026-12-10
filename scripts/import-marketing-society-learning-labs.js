#!/usr/bin/env node
/**
 * The Marketing Society — Learning Labs 2027 (Workshops + Marketing niche).
 * Also light-backfills niche tags on a few known clear-cut organisers.
 *
 * Usage:
 *   node scripts/import-marketing-society-learning-labs.js
 *   node scripts/import-marketing-society-learning-labs.js --apply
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
const { eventImageDbValue } = require('../api/_lib/event-image');
const {
  CHECKOUT_LINK_OUT,
  normalizeExternalBookingUrl,
  normalizeExternalPriceLabel,
} = require('../api/_lib/connected-booking-util');
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'tms-ll';
const DATA_PATH = path.join(__dirname, 'data', 'marketing-society-learning-labs.json');

const SHARED_DESCRIPTION = `A 90-minute interactive online workshop from The Marketing Society — expert frameworks and practical tools for marketers.

Monthly Learning Labs are virtual sessions for members (Accelerate tiers), covering topics such as personal brand, behavioural science, storytelling, agency–brand relationships and AI. Sessions run on Zoom.

Included with eligible memberships. Book via The Marketing Society.`;

/** Clear-cut organiser → niche label backfills (upcoming published only). */
const NICHE_BACKFILL = [
  {
    label: 'Marketing',
    organiserIds: [
      'cb3b8038-633c-451b-a3bc-0dd6c70b50f0', // Brand Backie
    ],
    nameIlike: ['%marketing society%', '%brand backie%'],
  },
  {
    label: 'Property',
    organiserIds: [
      'b861f3cf-6e21-40f6-9bc5-8e8fb8ef1fff', // London Built Environment
      '66b25dbd-15af-4378-b82a-468c65465a90', // Property Breakfast
      'be92d503-066a-4ee3-bd93-262b5dd981f9', // Property Face 2 Face
    ],
    nameIlike: [
      '%property breakfast%',
      '%property face%',
      '%built environment%',
      '%derby property meet%',
      '%bay property%',
      '%property edge%',
    ],
  },
  {
    label: 'HR',
    organiserIds: [],
    nameIlike: ['%hr technologies%', '%cipd%'],
  },
  {
    label: 'Women only',
    organiserIds: [
      '63889ae1-2170-40c8-a5a2-9c0e7cd54a09', // Ladies Network
    ],
    // Keep patterns tight — "women in business" matches too many mixed chambers.
    nameIlike: [
      'Ladies Network%',
      'Co-Women%',
      'Global Woman%',
      'WIBN%',
      'Women in Property%',
      'Women Shaping Property%',
      'City Ladies%',
      'Everywoman%',
      'allbright%',
    ],
  },
];

function cleanImage(url) {
  const v = eventImageDbValue(url);
  return v ? v.split('?')[0] : null;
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

async function ensureOrg(sb, block) {
  const name = block.organiserName;
  const { data: existing } = await sb
    .from('organisers')
    .select('id, name, listing_status, website, photo_url, industries')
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
    const created = await createGroup({
      name,
      website: block.website || null,
      description: block.description || null,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: normalizeEventNicheTags(block.industries || ['Marketing']),
      logoUrl: block.logoUrl || null,
    });
    org = created;
    console.log('  · created organiser ' + org.id);
  } else {
    const patch = {
      listing_status: 'published',
      website: block.website || org.website,
      description: block.description || null,
      industries: normalizeEventNicheTags(block.industries || ['Marketing']),
    };
    if (block.logoUrl && !org.photo_url) patch.photo_url = block.logoUrl;
    const { error } = await sb.from('organisers').update(patch).eq('id', org.id);
    if (error) console.warn('    org patch failed', error.message);
    else console.log('  · updated organiser ' + org.id);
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

async function publishOne(sb, organiserId, spec) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return null;
  }

  const bookingUrl = 'https://marketingsociety.com/event/' + spec.slug;
  const day = String(spec.date).slice(0, 10);
  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  const niches = normalizeEventNicheTags(['Marketing']);

  if (plan.allDatesExist) {
    console.log('  · skip (already listed): ' + spec.title + ' (' + day + ')');
    if (APPLY && plan.existingRows[0]) {
      await applyLinkOut(
        sb,
        plan.existingRows[0].id,
        bookingUrl,
        'Members',
        sourceId(organiserId, day, spec.title)
      );
      await sb
        .from('events')
        .update({
          image_url: eventImageDbValue(imageUrl),
          photo_url: eventImageDbValue(imageUrl),
          industries: niches,
          event_type: 'Workshop',
          description: SHARED_DESCRIPTION,
        })
        .eq('id', plan.existingRows[0].id);
    }
    return plan.existingRows[0] || null;
  }

  const base = {
    title: spec.title,
    groupId: organiserId,
    type: 'Workshop',
    eventFormat: 'Online',
    listingStatus: 'published',
    description: SHARED_DESCRIPTION,
    venue: '',
    city: '',
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
    industries: niches,
  };

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      '  · would publish: ' + spec.title + ' | ' + day + ' | Workshop | Marketing | Members'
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
    const { error } = await sb
      .from('events')
      .update({
        city: null,
        venue: null,
        location_label: 'Online',
        status: 'published',
        approval_status: 'Approved',
        series_group_id: seriesGroupId,
        image_url: eventImageDbValue(imageUrl),
        photo_url: eventImageDbValue(imageUrl),
        industries: niches,
        meeting_type: 'Online',
        event_type: 'Workshop',
      })
      .eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(
      sb,
      ev.id,
      bookingUrl,
      'Members',
      sourceId(organiserId, day, spec.title)
    );
  }

  console.log('  · published ' + events.length + ': ' + spec.title + ' (' + day + ')');
  return events[0];
}

async function resolveBackfillOrganiserIds(sb, rule) {
  const ids = new Set((rule.organiserIds || []).filter(Boolean));
  for (const pattern of rule.nameIlike || []) {
    const { data, error } = await sb.from('organisers').select('id, name').ilike('name', pattern);
    if (error) {
      console.warn('    org lookup failed', pattern, error.message);
      continue;
    }
    (data || []).forEach((row) => ids.add(row.id));
  }
  return [...ids];
}

async function backfillNiches(sb) {
  console.log('\n== Niche backfill (clear-cut organisers) ==');
  const nowIso = new Date().toISOString();
  for (const rule of NICHE_BACKFILL) {
    const labels = normalizeEventNicheTags([rule.label]);
    if (!labels.length) continue;
    const orgIds = await resolveBackfillOrganiserIds(sb, rule);
    if (!orgIds.length) {
      console.log('  · ' + rule.label + ': no organisers matched');
      continue;
    }
    if (!APPLY) {
      console.log(
        '  · would tag ' + rule.label + ' on upcoming events for ' + orgIds.length + ' organiser(s)'
      );
      continue;
    }
    const { data: rows, error } = await sb
      .from('events')
      .select('id, industries, title')
      .in('organiser_id', orgIds)
      .eq('status', 'published')
      .gt('starts_at', nowIso);
    if (error) {
      console.warn('    events fetch failed', rule.label, error.message);
      continue;
    }
    let updated = 0;
    for (const row of rows || []) {
      const merged = normalizeEventNicheTags([...(row.industries || []), ...labels]);
      const prev = normalizeEventNicheTags(row.industries || []);
      if (merged.join('|') === prev.join('|')) continue;
      const { error: upErr } = await sb
        .from('events')
        .update({ industries: merged })
        .eq('id', row.id);
      if (upErr) console.warn('    tag failed', row.id, upErr.message);
      else updated += 1;
    }
    console.log(
      '  · ' + rule.label + ': tagged ' + updated + ' / ' + (rows || []).length + ' upcoming'
    );
  }
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  console.log('\n== The Marketing Society Learning Labs ==');
  const organiserId = await ensureOrg(sb, raw);
  for (const ev of raw.events || []) {
    await publishOne(sb, organiserId, ev);
  }

  await backfillNiches(sb);

  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
