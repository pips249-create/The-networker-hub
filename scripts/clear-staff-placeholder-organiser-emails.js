#!/usr/bin/env node
/**
 * Clear hi@thenetworkeruk.com off staff-seeded organiser profiles.
 *
 * That address was used as a placeholder when the real contact was unknown.
 * It must not appear as the organiser’s public/contact email.
 *
 * Only updates unclaimed pages (ownership_claim_status != claimed, no linked user).
 *
 * Usage:
 *   node scripts/clear-staff-placeholder-organiser-emails.js            # dry-run
 *   node scripts/clear-staff-placeholder-organiser-emails.js --apply    # write
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');

const APPLY = process.argv.includes('--apply');
const PLACEHOLDER = 'hi@thenetworkeruk.com';

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  const { data, error } = await sb
    .from('organisers')
    .select(
      'id, name, slug, email, contact_email, listing_status, ownership_claim_status, supabase_user_id, organiser_account_id, website'
    )
    .or(`email.eq.${PLACEHOLDER},contact_email.eq.${PLACEHOLDER}`)
    .order('name');
  if (error) throw new Error(error.message);

  const rows = data || [];
  const skip = [];
  const clear = [];
  for (const row of rows) {
    const claimed =
      String(row.ownership_claim_status || '').toLowerCase() === 'claimed' ||
      Boolean(row.supabase_user_id) ||
      Boolean(row.organiser_account_id);
    if (claimed) skip.push(row);
    else clear.push(row);
  }

  console.log(`Found ${rows.length} with ${PLACEHOLDER} (${clear.length} to clear, ${skip.length} skipped as claimed/linked)`);
  for (const row of skip) {
    console.log(`  · SKIP claimed/linked: ${row.name} (${row.id})`);
  }
  for (const row of clear) {
    console.log(`  · clear: ${row.name} (${row.slug || row.id})`);
  }

  if (!APPLY) {
    console.log('Re-run with --apply to write.');
    return;
  }

  let updated = 0;
  for (const row of clear) {
    const patch = {};
    if (String(row.email || '').toLowerCase() === PLACEHOLDER) patch.email = null;
    if (String(row.contact_email || '').toLowerCase() === PLACEHOLDER) patch.contact_email = null;
    if (!Object.keys(patch).length) continue;
    const { error: upErr } = await sb.from('organisers').update(patch).eq('id', row.id);
    if (upErr) {
      console.warn(`  ! failed ${row.id}: ${upErr.message}`);
      continue;
    }
    updated += 1;
  }
  console.log(`Cleared ${updated} organiser profile(s).`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
