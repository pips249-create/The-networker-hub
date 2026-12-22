#!/usr/bin/env node
/**
 * Re-resolve upcoming events whose region_slug came from substring place matching
 * (Dorchester / Chesterfield / Chester-le-Street → chester, Kentish Town → kent, etc.).
 * Only rows whose stored slug equals the old substring result are changed, so
 * hand-set regions are left alone.
 *
 *   node scripts/fix-substring-region-slugs.js          # dry run
 *   node scripts/fix-substring-region-slugs.js --apply
 */
require('dotenv').config({ path: 'local.env' });
require('dotenv').config({ path: '.env.local' });
const { getSupabaseAdmin } = require('../api/_lib/supabase');
const {
  resolveRegionSlug,
  parseOutcode,
  REGION_SECTORS,
  CITY_ALIASES,
} = require('../api/_lib/uk-outcode');

const APPLY = process.argv.includes('--apply');

function oldCityRegion(raw) {
  const norm = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!norm) return null;
  if (CITY_ALIASES[norm]) return CITY_ALIASES[norm];
  const aliasKeys = Object.keys(CITY_ALIASES).sort((a, b) => b.length - a.length);
  for (const key of aliasKeys) if (norm.includes(key)) return CITY_ALIASES[key];
  if (REGION_SECTORS[norm]) return norm;
  const keys = Object.keys(REGION_SECTORS).sort((a, b) => b.length - a.length);
  for (const key of keys) if (norm.includes(key)) return key;
  return null;
}

function inputOf(e) {
  return { postcode: e.postcode, city: e.city, location: e.location_label };
}

/** Old result only differs from the new one when no outcode resolved the region. */
function oldResolve(e) {
  const outcode = parseOutcode(e.postcode || e.location_label || '');
  const fromOutcode = outcode ? resolveRegionSlug({ outcode }) : null;
  return fromOutcode || oldCityRegion(e.city) || oldCityRegion(e.location_label) || null;
}

(async () => {
  const sb = getSupabaseAdmin();
  const now = new Date().toISOString();
  let rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb
      .from('events')
      .select('id,title,city,postcode,location_label,region_slug')
      .not('region_slug', 'is', null)
      .gte('starts_at', now)
      .range(from, from + 999);
    if (error) throw error;
    rows = rows.concat(data);
    if (data.length < 1000) break;
  }

  const changes = [];
  for (const e of rows) {
    const oldSlug = oldResolve(e);
    const newSlug = resolveRegionSlug(inputOf(e));
    if (e.region_slug === oldSlug && newSlug !== oldSlug) changes.push({ e, newSlug });
  }

  const summary = {};
  for (const { e, newSlug } of changes) {
    const k = `${e.city} | ${e.region_slug} -> ${newSlug}`;
    summary[k] = (summary[k] || 0) + 1;
  }
  console.log('checked', rows.length, 'changing', changes.length);
  Object.entries(summary)
    .sort((a, b) => b[1] - a[1])
    .forEach(([k, n]) => console.log(n, k));

  if (!APPLY) return;
  for (const { e, newSlug } of changes) {
    const { error } = await sb.from('events').update({ region_slug: newSlug }).eq('id', e.id);
    if (error) throw error;
  }
  console.log('applied');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
