#!/usr/bin/env node
/**
 * IMAGE Business Club 2027 networking evenings (Ireland) → international listings.
 *
 * Membership-access events (Business Club from €299/year). Linked to image.ie/business-club.
 *
 * Usage:
 *   node scripts/import-image-business-club-ie.js
 *   node scripts/import-image-business-club-ie.js --apply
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
const ORG = 'IMAGE Business Club';
const SITE = 'https://www.image.ie/business-club';
const JOIN = 'https://www.image.ie/membership-account/membership-checkout?level=7';
const IMAGE = 'https://www.image.ie/wp-content/uploads/2026/07/image_01.webp';
const EMAIL = 'businessclub@image.ie';

const BLURB =
  'IMAGE Business Club networking evening for Irish businesswomen — drinks and canapés from 6pm, then fireside chat, speakers and introductions. Access is included with IMAGE Business Club membership (from €299/year).';

const EVENTS = [
  {
    title: 'IMAGE Business Club — Networking Evening at The Westbury (Dublin)',
    startsOn: '2027-02-08',
    city: 'Dublin',
    venue: 'The Westbury Hotel',
  },
  {
    title: 'IMAGE Business Club — Networking Evening at Radisson RED (Galway)',
    startsOn: '2027-02-18',
    city: 'Galway',
    venue: 'The Radisson RED',
  },
  {
    title: 'IMAGE Business Club — Networking Evening at The Westbury (Dublin)',
    startsOn: '2027-04-07',
    city: 'Dublin',
    venue: 'The Westbury Hotel',
  },
  {
    title: 'IMAGE Business Club — Networking Evening at The River Lee (Cork)',
    startsOn: '2027-05-26',
    city: 'Cork',
    venue: 'The River Lee',
  },
  {
    title: 'IMAGE Business Club — Networking Evening at The Westbury (Dublin)',
    startsOn: '2027-06-03',
    city: 'Dublin',
    venue: 'The Westbury Hotel',
  },
  {
    title: 'IMAGE Business Club — Networking Evening at The Westbury (Dublin)',
    startsOn: '2027-08-26',
    city: 'Dublin',
    venue: 'The Westbury Hotel',
  },
  {
    title: 'IMAGE Business Club — Networking Evening at The Westbury (Dublin)',
    startsOn: '2027-10-07',
    city: 'Dublin',
    venue: 'The Westbury Hotel',
  },
  {
    title: 'IMAGE Business Club — Networking Evening at The River Lee (Cork)',
    startsOn: '2027-11-29',
    city: 'Cork',
    venue: 'The River Lee',
  },
  {
    title: 'IMAGE Business Club — Networking Evening at The Westbury (Dublin)',
    startsOn: '2027-12-02',
    city: 'Dublin',
    venue: 'The Westbury Hotel',
  },
];

function externalUrl(day, city) {
  return (
    SITE +
    '?utm_source=thenetworkuk&date=' +
    day +
    '&city=' +
    encodeURIComponent(city.toLowerCase())
  );
}

async function main() {
  if (!isSupabaseConfigured()) throw new Error('Missing Supabase');
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY' : 'DRY-RUN', 'IMAGE Business Club IE ×', EVENTS.length);

  const urls = EVENTS.map((e) => externalUrl(e.startsOn, e.city));
  const { data: existing } = await sb
    .from('international_event_listings')
    .select('id,external_url,starts_on,title,status')
    .in('external_url', urls);
  const byUrl = new Map((existing || []).map((r) => [String(r.external_url || ''), r]));

  let ok = 0;
  let skip = 0;
  for (const spec of EVENTS) {
    const url = externalUrl(spec.startsOn, spec.city);
    const hit = byUrl.get(url);
    if (hit) {
      console.log('  · skip (exists): ' + spec.startsOn + ' ' + spec.city);
      skip += 1;
      continue;
    }
    const description =
      BLURB +
      ' Venue: ' +
      spec.venue +
      ', ' +
      spec.city +
      '. Join via ' +
      JOIN.replace('https://', '');
    if (!APPLY) {
      console.log(
        '  · would add: ' +
          spec.startsOn +
          ' | ' +
          spec.city +
          ' | ' +
          spec.venue +
          ' | ' +
          spec.title.slice(0, 55)
      );
      continue;
    }
    const result = await createAdminInternationalEventListing(
      {
        title: spec.title,
        startsOn: spec.startsOn,
        endsOn: spec.startsOn,
        startsAtLocal: '18:00',
        city: spec.city,
        countryCode: 'IE',
        countryName: 'Ireland',
        organiserName: ORG,
        organiserWebsite: SITE,
        description: description.slice(0, 900),
        externalUrl: url,
        imageUrl: IMAGE,
        status: 'approved',
        email: EMAIL,
        contactName: ORG,
      },
      { email: 'admin@import' }
    );
    if (!result.ok) {
      console.warn('  · failed ' + spec.startsOn + ': ' + (result.message || result.error));
      continue;
    }
    ok += 1;
    console.log('  · published: ' + spec.startsOn + ' ' + spec.city + ' — ' + spec.venue);
  }

  console.log(APPLY ? '\nDone. added=' + ok + ' skipped=' + skip : '\nRe-run with --apply to write.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
