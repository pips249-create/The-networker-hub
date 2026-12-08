#!/usr/bin/env node
/**
 * Soft-landing SEO for past one-off exhibitions (AgriScot-style).
 * Run: node scripts/test-soft-landing-seo.js
 */
const assert = require('assert');
const { buildSoftLandingEventMeta } = require('../api/_lib/seo-meta');

const ORIGIN = 'https://www.thenetworkeruk.com';

const agri = {
  title: 'AgriScot 2026 — 18 November, Royal Highland Centre Edinburgh',
  slug: 'agriscot-2026',
  status: 'archived',
  approval_status: 'Approved',
  starts_at: '2026-11-18T08:30:00+00:00',
  ends_at: '2026-11-18T17:00:00+00:00',
  city: 'Edinburgh',
  venue: 'Royal Highland Centre',
  location_label: 'Royal Highland Centre, Ingliston, Edinburgh, EH28 8NB',
  series_group_id: null,
  seo_title: 'AgriScot 2026 dates: 18 November | Royal Highland Centre Edinburgh',
  seo_description:
    'AgriScot 2026 took place on Wednesday 18 November 2026 at the Royal Highland Centre, Ingliston, Edinburgh (EH28 8NB). Open 08:30–17:00. Free entry. Browse upcoming UK networking events.',
};

const meta = buildSoftLandingEventMeta(agri, null, ORIGIN);
assert.ok(meta && meta.softLanding, 'soft landing meta');
assert.ok(/AgriScot 2026 dates/i.test(meta.title), 'title leads with dates query');
assert.ok(/18 November 2026/i.test(meta.description), 'description answers the date');
assert.ok(!meta.robots || !/\bnoindex\b/i.test(meta.robots), 'editorial soft land stays indexable');
assert.strictEqual(
  meta.detailSsr.browseEventsUrl,
  'https://www.thenetworkeruk.com/networking/edinburgh',
  'ended page points at Edinburgh hub'
);

const thinPast = buildSoftLandingEventMeta(
  {
    title: 'Weekly Mixer',
    slug: 'weekly-mixer-12',
    status: 'archived',
    approval_status: 'Approved',
    starts_at: '2026-10-01T09:00:00+00:00',
    city: 'Glasgow',
    venue: 'Merchant City',
    series_group_id: 'sg-1',
  },
  null,
  ORIGIN
);
assert.ok(/\bnoindex\b/i.test(thinPast.robots || ''), 'series soft lands stay noindex');
assert.ok(/took place on/i.test(thinPast.description), 'default past description includes date');
assert.strictEqual(
  thinPast.detailSsr.browseEventsUrl,
  'https://www.thenetworkeruk.com/networking/glasgow',
  'Glasgow soft land points at city hub'
);

const fs = require('fs');
const path = require('path');
const mw = fs.readFileSync(path.join(__dirname, '..', 'middleware.js'), 'utf8');
assert.ok(
  !/meta\.softLanding\s*\|\|/.test(mw) || !/X-Robots-Tag.*softLanding|softLanding.*X-Robots-Tag/.test(mw),
  'middleware must not force X-Robots-Tag from softLanding alone'
);
assert.ok(
  mw.includes("meta.robots && /noindex/i.test(String(meta.robots))"),
  'middleware still noindexes when meta.robots says so'
);

console.log('ok — soft-landing SEO for AgriScot-style pages');
