#!/usr/bin/env node
/**
 * Networker International: Property & Poppadoms Amsterdam.
 *
 * Usage:
 *   node scripts/import-property-poppadoms-international.js
 *   node scripts/import-property-poppadoms-international.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { isSupabaseConfigured, getSupabaseAdmin } = require('../api/_lib/supabase');
const {
  createAdminInternationalEventListing,
} = require('../api/_lib/international-event-listings');

const APPLY = process.argv.includes('--apply');
const FILE = path.join(__dirname, 'data', 'property-poppadoms-international-events.json');

async function main() {
  if (!isSupabaseConfigured()) throw new Error('Missing Supabase');
  const sb = getSupabaseAdmin();
  const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const events = raw.events || [];

  console.log(APPLY ? 'APPLY' : 'DRY-RUN', 'international ×', events.length);

  const urls = events.map((e) => e.externalUrl).filter(Boolean);
  const { data: existing } = await sb
    .from('international_event_listings')
    .select('id,external_url,starts_on,title,status')
    .in('external_url', urls);
  const byUrl = new Map((existing || []).map((r) => [String(r.external_url || ''), r]));

  let ok = 0;
  let skip = 0;
  for (const spec of events) {
    const url = String(spec.externalUrl || '').trim();
    if (!url) {
      console.log('  · skip (no url): ' + spec.title);
      skip += 1;
      continue;
    }
    const hit = byUrl.get(url);
    if (hit) {
      console.log('  · skip (exists): ' + spec.startsOn + ' | ' + spec.title.slice(0, 55));
      skip += 1;
      continue;
    }
    if (!APPLY) {
      console.log(
        '  · would add: ' +
          spec.startsOn +
          ' | ' +
          spec.city +
          ' (' +
          spec.countryCode +
          ') | ' +
          spec.title.slice(0, 55)
      );
      continue;
    }
    const contactEmail = 'hello@propertyandpoppadoms.co.uk';
    const result = await createAdminInternationalEventListing(
      {
        title: spec.title,
        startsOn: spec.startsOn,
        endsOn: spec.endsOn || spec.startsOn,
        startsAtLocal: spec.startsAtLocal || '18:30',
        city: spec.city,
        countryCode: spec.countryCode,
        countryName: spec.countryName,
        organiserName: spec.organiserName,
        organiserWebsite: spec.organiserWebsite,
        description: String(spec.description || '').slice(0, 900),
        externalUrl: url,
        imageUrl: spec.imageUrl || null,
        status: 'approved',
        email: contactEmail,
        contactName: spec.organiserName,
      },
      { email: contactEmail }
    );
    if (!result.ok) {
      console.warn('  · failed ' + spec.startsOn + ': ' + (result.message || result.error));
      continue;
    }
    ok += 1;
    console.log('  · published: ' + spec.startsOn + ' ' + spec.city + ' — ' + spec.title.slice(0, 50));
  }

  console.log(APPLY ? '\nDone. added=' + ok + ' skipped=' + skip : '\nRe-run with --apply to write.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
