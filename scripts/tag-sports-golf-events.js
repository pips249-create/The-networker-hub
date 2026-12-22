#!/usr/bin/env node
/**
 * Tag upcoming events with the "Sports & Golf" niche.
 *   node scripts/tag-sports-golf-events.js          # dry run
 *   node scripts/tag-sports-golf-events.js --apply
 */
require('dotenv').config({ path: 'local.env' });
require('dotenv').config({ path: '.env.local' });
const { getSupabaseAdmin } = require('../api/_lib/supabase');
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');

const APPLY = process.argv.includes('--apply');
const TAG = 'Sports & Golf';

// Every upcoming event from these organisers is a sports-format event.
const SPORTS_ORGANISERS = [
  /^fore business/i,
  /^pro 5 networking/i,
  /^padel partners/i,
  /^psn padel/i,
  /^director golf/i,
  /^great days golf/i,
  /^business golf group/i,
  /^find your fairway/i,
  /^south coast golf networking/i,
  /^golf growth group/i,
  /^gbt \(golf/i,
  /^the golf connection/i,
  /^property sports network/i,
];

// One-off sports-format events from general organisers.
const TITLE_PATTERNS = [
  /professionals play padel/i,
  /talk n trail run club/i,
  /padel networking/i,
  /networking at padel/i,
  /run club/i,
  /7 8 9 golf/i,
  /golf business club/i,
  /topgolf/i,
  /charity golf day/i,
  /golf day/i,
  /clay pigeon/i,
];

async function fetchAll(sb, build) {
  let out = [];
  for (let p = 0; ; p++) {
    const { data, error } = await build().range(p * 1000, p * 1000 + 999);
    if (error) throw new Error(error.message);
    out = out.concat(data);
    if (data.length < 1000) break;
  }
  return out;
}

async function main() {
  const sb = getSupabaseAdmin();
  const now = new Date().toISOString();
  const orgs = await fetchAll(sb, () => sb.from('organisers').select('id,name,industries'));
  const sportsOrgs = orgs.filter((o) => SPORTS_ORGANISERS.some((re) => re.test(o.name || '')));
  const sportsOrgIds = new Set(sportsOrgs.map((o) => o.id));

  const events = await fetchAll(sb, () =>
    sb
      .from('events')
      .select('id,title,organiser_id,industries,series_group_id')
      .eq('status', 'published')
      .gte('starts_at', now)
  );

  const toTag = events.filter((e) => {
    if ((e.industries || []).includes(TAG)) return false;
    if (sportsOrgIds.has(e.organiser_id)) return true;
    return TITLE_PATTERNS.some((re) => re.test(e.title || ''));
  });

  const listings = new Set(toTag.map((e) => e.series_group_id || e.id));
  const orgsToTag = sportsOrgs.filter((o) => !(o.industries || []).includes(TAG));
  console.log(APPLY ? 'APPLY' : 'DRY-RUN');
  console.log(`events to tag: ${toTag.length} (${listings.size} listings)`);
  console.log(`organisers to tag: ${orgsToTag.length}`);
  const titles = [...new Set(toTag.filter((e) => !sportsOrgIds.has(e.organiser_id)).map((e) => e.title))];
  console.log('title matches:\n  ' + titles.join('\n  '));
  if (!APPLY) return;

  for (const e of toTag) {
    const industries = normalizeEventNicheTags([...(e.industries || []), TAG]);
    const { error } = await sb.from('events').update({ industries }).eq('id', e.id);
    if (error) console.warn('event failed', e.id, error.message);
  }
  for (const o of orgsToTag) {
    const industries = normalizeEventNicheTags([...(o.industries || []), TAG]);
    const { error } = await sb.from('organisers').update({ industries }).eq('id', o.id);
    if (error) console.warn('organiser failed', o.id, error.message);
  }
  console.log('Done.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
