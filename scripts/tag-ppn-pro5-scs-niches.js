#!/usr/bin/env node
/**
 * Bulk niche tags:
 *   - All PPN (Progressive Property Network) → Property
 *   - All Pro 5 Networking → Sports & Golf
 *   - Scottish Construction Summit → Construction
 *
 * Updates organiser.industries and upcoming/past event.industries.
 *
 *   node scripts/tag-ppn-pro5-scs-niches.js
 *   node scripts/tag-ppn-pro5-scs-niches.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');

const APPLY = process.argv.includes('--apply');

const JOBS = [
  {
    label: 'PPN → Property',
    niche: 'Property',
    nameIlike: '%PPN (Progressive Property%',
  },
  {
    label: 'Pro 5 → Sports & Golf',
    niche: 'Sports & Golf',
    nameIlike: '%Pro 5 Networking%',
  },
  {
    label: 'Scottish Construction Summit → Construction',
    niche: 'Construction',
    nameIlike: '%Scottish Construction Summit%',
  },
];

async function listOrgs(sb, nameIlike) {
  const { data, error } = await sb
    .from('organisers')
    .select('id, name, industries')
    .ilike('name', nameIlike)
    .limit(200);
  if (error) throw new Error(error.message);
  return data || [];
}

async function tagOrganiserEvents(sb, organiserId, niches) {
  const { data: events, error } = await sb
    .from('events')
    .select('id, title, industries')
    .eq('organiser_id', organiserId)
    .limit(500);
  if (error) throw new Error(error.message);
  let updated = 0;
  for (const ev of events || []) {
    const current = normalizeEventNicheTags(ev.industries || []);
    const same =
      current.length === niches.length && current.every((label, i) => label === niches[i]);
    if (same) continue;
    if (!APPLY) {
      console.log('    · event would tag:', ev.title || ev.id);
      updated += 1;
      continue;
    }
    const { error: upErr } = await sb.from('events').update({ industries: niches }).eq('id', ev.id);
    if (upErr) console.warn('    event patch failed', ev.id, upErr.message);
    else updated += 1;
  }
  return { total: (events || []).length, updated };
}

async function runJob(sb, job) {
  const niches = normalizeEventNicheTags([job.niche]);
  if (!niches.length) throw new Error('Unknown niche: ' + job.niche);

  console.log('\n== ' + job.label + ' ==');
  const orgs = await listOrgs(sb, job.nameIlike);
  console.log('  organisers matched:', orgs.length);

  let orgUpdated = 0;
  let eventUpdated = 0;
  let eventTotal = 0;

  for (const org of orgs) {
    const current = normalizeEventNicheTags(org.industries || []);
    const needsOrg =
      current.length !== niches.length || current.some((label, i) => label !== niches[i]);
    console.log(
      '  -',
      org.name,
      needsOrg ? '(organiser → ' + niches.join(', ') + ')' : '(organiser ok)'
    );

    if (needsOrg) {
      if (APPLY) {
        const { error } = await sb
          .from('organisers')
          .update({ industries: niches })
          .eq('id', org.id);
        if (error) console.warn('    org patch failed', error.message);
        else orgUpdated += 1;
      } else {
        orgUpdated += 1;
      }
    }

    const evStats = await tagOrganiserEvents(sb, org.id, niches);
    eventTotal += evStats.total;
    eventUpdated += evStats.updated;
  }

  console.log(
    '  summary: organisers to update',
    orgUpdated,
    '| events touched',
    eventUpdated + '/' + eventTotal
  );
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run (pass --apply to write)');
  for (const job of JOBS) {
    await runJob(sb, job);
  }
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
