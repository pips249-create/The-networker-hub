#!/usr/bin/env node
/**
 * Tag upcoming netwalks, hikes, run clubs, yoga and Pilates with "Active & Outdoor",
 * and take them off "Sports & Golf" (padel, golf etc. stay as sport).
 *   node scripts/tag-active-outdoor-events.js          # dry run
 *   node scripts/tag-active-outdoor-events.js --apply
 */
require('dotenv').config({ path: 'local.env' });
require('dotenv').config({ path: '.env.local' });
const { getSupabaseAdmin } = require('../api/_lib/supabase');
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');

const APPLY = process.argv.includes('--apply');
const TAG = 'Active & Outdoor';
const SPORT = 'Sports & Golf';

const TITLE_PATTERNS = [
  /netwalk/i,
  /walk (and|&) talk/i,
  /\bwalk\b.*\btalk\b/i,
  /\bhike\b|\bhiking\b/i,
  /run club/i,
  /\byoga\b/i,
  /pilates/i,
  /sweatworking/i,
];
const NOT_ACTIVE = [/walking football/i];

async function main() {
  const sb = getSupabaseAdmin();
  const now = new Date().toISOString();
  let events = [];
  for (let p = 0; ; p++) {
    const { data, error } = await sb
      .from('events')
      .select('id,title,industries,series_group_id')
      .eq('status', 'published')
      .gte('starts_at', now)
      .range(p * 1000, p * 1000 + 999);
    if (error) throw new Error(error.message);
    events = events.concat(data);
    if (data.length < 1000) break;
  }

  const matches = events.filter((e) => {
    const t = e.title || '';
    return TITLE_PATTERNS.some((re) => re.test(t)) && !NOT_ACTIVE.some((re) => re.test(t));
  });
  const changes = matches
    .map((e) => {
      const current = e.industries || [];
      const next = normalizeEventNicheTags([...current.filter((l) => l !== SPORT), TAG]);
      return { e, next, changed: JSON.stringify(next) !== JSON.stringify(current) };
    })
    .filter((c) => c.changed);

  console.log(APPLY ? 'APPLY' : 'DRY-RUN');
  console.log(
    `events to update: ${changes.length} (${new Set(changes.map((c) => c.e.series_group_id || c.e.id)).size} listings)`
  );
  console.log('  ' + [...new Set(changes.map((c) => c.e.title))].join('\n  '));
  if (!APPLY) return;
  for (const { e, next } of changes) {
    const { error } = await sb.from('events').update({ industries: next }).eq('id', e.id);
    if (error) console.warn('failed', e.id, error.message);
  }
  console.log('Done.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
