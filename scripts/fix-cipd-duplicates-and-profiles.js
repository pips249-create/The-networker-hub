#!/usr/bin/env node
/**
 * CIPD cleanup:
 *  - Merge Eventbrite "… Branch" duplicates into login-ready "CIPD - …" profiles
 *  - Move live events onto the kept organiser
 *  - Unpublish empty Eventbrite duplicate shells
 *  - Fix Eventbrite-as-website, missing email / description / logo on remaining Branch rows
 *
 *   node scripts/fix-cipd-duplicates-and-profiles.js
 *   node scripts/fix-cipd-duplicates-and-profiles.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');

const APPLY = process.argv.includes('--apply');

const CIPD_LOGO = 'https://www.google.com/s2/favicons?domain=cipd.org&sz=128';

/** Official branch page slug + contact email where known. */
const BRANCH_META = {
  'bedfordshire and milton keynes': {
    slug: 'bedfordshire-milton-keynes',
    email: 'midlands@cipdbranch.co.uk',
  },
  'birmingham and black country': {
    slug: 'birmingham',
    email: 'midlands@cipdbranch.co.uk',
  },
  'central london': { slug: 'central-london', email: 'london@cipdbranch.co.uk' },
  'channel islands': { slug: 'channelislands', email: 'websiteenquiry@cipd.co.uk' },
  chiltern: { slug: 'chiltern', email: 'chiltern@cipdbranch.co.uk' },
  'coventry and warwickshire': {
    slug: 'coventry-warwickshire',
    email: 'midlands@cipdbranch.co.uk',
  },
  cumbria: { slug: 'cumbria', email: 'cumbria@cipdbranch.co.uk' },
  'derbyshire and nottinghamshire': {
    slug: 'derbyshire-nottinghamshire',
    email: 'midlands@cipdbranch.co.uk',
  },
  'devon and cornwall': { slug: 'devon-cornwall', email: 'devon@cipdbranch.co.uk' },
  'east london and docklands': {
    slug: 'east-london-docklands',
    email: 'london@cipdbranch.co.uk',
  },
  'essex and ipswich': { slug: 'essex-ipswich', email: 'essex@cipdbranch.co.uk' },
  gibraltar: { slug: 'gibraltar', email: 'websiteenquiry@cipd.co.uk' },
  gloucestershire: { slug: 'gloucestershire', email: 'gloucestershire@cipdbranch.co.uk' },
  'hereford and worcester': {
    slug: 'hereford-worcester',
    email: 'midlands@cipdbranch.co.uk',
  },
  hertfordshire: { slug: 'hertfordshire', email: 'herts@cipdbranch.co.uk' },
  humber: { slug: 'humber', email: 'humber@cipdbranch.co.uk' },
  'isle of man': { slug: 'isle-of-man', email: 'iom@cipdbranch.co.uk' },
  kent: { slug: 'kent', email: 'kent@cipdbranch.co.uk' },
  lancashire: { slug: 'lancashire', email: 'lancashire@cipdbranch.co.uk' },
  leicestershire: { slug: 'leicestershire', email: 'midlands@cipdbranch.co.uk' },
  lincolnshire: { slug: 'lincolnshire', email: 'midlands@cipdbranch.co.uk' },
  manchester: { slug: 'manchester', email: 'manchester@cipdbranch.co.uk' },
  'merseyside and north cheshire': {
    slug: 'merseyside-north-cheshire',
    email: 'merseyside@cipdbranch.co.uk',
  },
  'mid and north anglia': { slug: 'mid-north-anglia', email: 'mna@cipdbranch.co.uk' },
  'mid and north wales': { slug: 'mid-north-wales', email: 'wales@cipdbranch.co.uk' },
  'mid scotland': { slug: 'mid-scotland', email: 'scotland@cipdbranch.co.uk' },
  'north east of england': {
    slug: 'north-east-england',
    email: 'neast@cipdbranch.co.uk',
  },
  'north london': { slug: 'north-london', email: 'london@cipdbranch.co.uk' },
  'north scotland and islands': {
    slug: 'north-scotland-islands',
    email: 'scotland@cipdbranch.co.uk',
  },
  'north staffs and south cheshire': {
    slug: 'north-staffs-south-cheshire',
    email: 'midlands@cipdbranch.co.uk',
  },
  'north yorkshire': { slug: 'north-yorkshire', email: 'nyork@cipdbranch.co.uk' },
  northamptonshire: { slug: 'northamptonshire', email: 'midlands@cipdbranch.co.uk' },
  'northern ireland': { slug: 'northern-ireland', email: 'ni@cipdbranch.co.uk' },
  shropshire: { slug: 'shropshire', email: 'midlands@cipdbranch.co.uk' },
  'south east london': { slug: 'south-east-london', email: 'london@cipdbranch.co.uk' },
  'south east of scotland': {
    slug: 'south-east-scotland',
    email: 'scotland@cipdbranch.co.uk',
  },
  'south east wales': { slug: 'south-east-wales', email: 'wales@cipdbranch.co.uk' },
  'south london': { slug: 'south-london', email: 'london@cipdbranch.co.uk' },
  'south west london': { slug: 'south-west-london', email: 'london@cipdbranch.co.uk' },
  'south west wales': { slug: 'south-west-wales', email: 'wales@cipdbranch.co.uk' },
  'south yorkshire and district': {
    slug: 'south-yorkshire',
    email: 'syork@cipdbranch.co.uk',
  },
  'surrey and north hampshire': {
    slug: 'surrey-north-hampshire',
    email: 'surrey@cipdbranch.co.uk',
  },
  sussex: { slug: 'sussex', email: 'sussex@cipdbranch.co.uk' },
  'swindon and north wiltshire': {
    slug: 'swindon-north-wiltshire',
    email: 'swindon@cipdbranch.co.uk',
  },
  'tees valley': { slug: 'tees-valley', email: 'tees@cipdbranch.co.uk' },
  'thames valley': { slug: 'thames-valley', email: 'thamesvalley@cipdbranch.co.uk' },
  wales: { slug: 'wales', email: 'wales@cipdbranch.co.uk' },
  wessex: { slug: 'wessex', email: 'wessex@cipdbranch.co.uk' },
  'west london': { slug: 'west-london', email: 'london@cipdbranch.co.uk' },
  'west of england': { slug: 'west-of-england', email: 'woe@cipdbranch.co.uk' },
  'west of scotland': { slug: 'west-scotland', email: 'scotland@cipdbranch.co.uk' },
  'west yorkshire': { slug: 'west-yorkshire', email: 'wyork@cipdbranch.co.uk' },
};

function branchKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/^cipd\s*[-–—]?\s*/i, '')
    .replace(/\s+branch$/i, '')
    .replace(/\s+group$/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isEventbriteSite(url) {
  return /eventbrite\.(co\.uk|com)/i.test(String(url || ''));
}

function isKeepProfile(o) {
  return (
    /^CIPD\s*[-–—]/i.test(String(o.name || '')) &&
    !isEventbriteSite(o.website) &&
    !!(o.email || o.contact_email)
  );
}

function cipdWebsite(slug) {
  return 'https://www.cipd.org/uk/get-involved/branches/' + slug + '/';
}

function defaultDescription(displayName) {
  return (
    'CIPD branch community for people professionals — local events, networking and learning with ' +
    displayName.replace(/^CIPD\s*[-–—]?\s*/i, '').replace(/\s+Branch$/i, '') +
    '. Open to members, non-members and students. Find upcoming branch events and get involved via the CIPD branch page.'
  );
}

function displayNameForKeep(key, meta) {
  const nice = key
    .split(' ')
    .map((w) => (w.length <= 2 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
    .replace(/\bAnd\b/g, 'and')
    .replace(/\bOf\b/g, 'of');
  return 'CIPD - ' + nice;
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  const { data: orgs, error } = await sb
    .from('organisers')
    .select(
      'id,name,email,contact_email,website,photo_url,description,listing_status,organiser_account_id,supabase_user_id'
    )
    .ilike('name', '%CIPD%')
    .order('name');
  if (error) throw new Error(error.message);

  const groups = new Map();
  for (const o of orgs || []) {
    const k = branchKey(o.name);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(o);
  }

  let movedEvents = 0;
  let unpublishedDupes = 0;
  let enriched = 0;

  for (const [key, list] of groups) {
    const meta = BRANCH_META[key] || null;
    const keep = list.find(isKeepProfile) || null;
    const branches = list.filter((o) => o !== keep);

    if (keep && branches.length) {
      console.log('\nMERGE →', keep.name, '(' + branches.map((b) => b.name).join(', ') + ')');
      for (const drop of branches) {
        const { data: evs } = await sb.from('events').select('id,title,status').eq('organiser_id', drop.id);
        console.log('  move', (evs || []).length, 'events from', drop.name);
        if (APPLY && evs && evs.length) {
          const { error: moveErr } = await sb
            .from('events')
            .update({ organiser_id: keep.id })
            .eq('organiser_id', drop.id);
          if (moveErr) throw new Error('move events: ' + moveErr.message);
          movedEvents += evs.length;
        } else if (evs) movedEvents += evs.length;

        const patch = {
          listing_status: 'unpublished',
          hide_from_browse_reason:
            'Duplicate of ' + keep.name + ' (' + keep.id.slice(0, 8) + '); events moved to login-ready CIPD profile',
        };
        console.log('  unpublish', drop.name);
        if (APPLY) {
          const { error: uErr } = await sb.from('organisers').update(patch).eq('id', drop.id);
          if (uErr) throw new Error('unpublish: ' + uErr.message);
        }
        unpublishedDupes += 1;
      }

      // Ensure keep has solid website (not EB) + logo
      const keepPatch = {};
      if (isEventbriteSite(keep.website) && meta) keepPatch.website = cipdWebsite(meta.slug);
      if (meta && meta.email) {
        if (!keep.email) keepPatch.email = meta.email;
        if (!keep.contact_email) keepPatch.contact_email = meta.email;
        if (String(keep.email || '').endsWith('@cipd.co.uk') && meta.email.endsWith('@cipdbranch.co.uk')) {
          keepPatch.email = meta.email;
          keepPatch.contact_email = meta.email;
        }
      }
      if (!keep.photo_url) keepPatch.photo_url = CIPD_LOGO;
      if (!String(keep.description || '').trim() || String(keep.description || '').length < 80) {
        keepPatch.description = defaultDescription(keep.name);
      }
      if (Object.keys(keepPatch).length) {
        console.log('  enrich keep', keepPatch);
        if (APPLY) {
          const { error: kErr } = await sb.from('organisers').update(keepPatch).eq('id', keep.id);
          if (kErr) throw new Error('enrich keep: ' + kErr.message);
        }
        enriched += 1;
      }
      continue;
    }

    // Single (or only Branch) rows — enrich in place
    for (const o of list) {
      const needsWeb = isEventbriteSite(o.website) || !o.website;
      const needsEmail = !o.email && !o.contact_email;
      const needsLogo = !o.photo_url;
      const needsDesc = !String(o.description || '').trim() || String(o.description || '').length < 80;
      if (!needsWeb && !needsEmail && !needsLogo && !needsDesc) continue;
      if (!meta) {
        console.log('\nSKIP enrich (no meta):', o.name);
        continue;
      }

      const patch = {};
      if (needsWeb) patch.website = cipdWebsite(meta.slug);
      if (needsEmail && meta.email) {
        patch.email = meta.email;
        patch.contact_email = meta.email;
      }
      if (needsLogo) patch.photo_url = CIPD_LOGO;
      if (needsDesc) patch.description = defaultDescription(o.name);
      // Prefer CIPD - naming for consistency when this is a Branch-only shell with events
      if (/Branch$/i.test(o.name) && !o.organiser_account_id && !o.supabase_user_id) {
        patch.name = displayNameForKeep(key, meta);
      }

      console.log('\nENRICH', o.name, '→', patch);
      if (APPLY) {
        const { error: eErr } = await sb.from('organisers').update(patch).eq('id', o.id);
        if (eErr) throw new Error('enrich: ' + eErr.message);
      }
      enriched += 1;
    }
  }

  console.log(
    '\nSummary:',
    APPLY ? 'applied' : 'dry-run',
    '| events moved',
    movedEvents,
    '| dupes unpublished',
    unpublishedDupes,
    '| enriched',
    enriched
  );
  if (!APPLY) console.log('Re-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
