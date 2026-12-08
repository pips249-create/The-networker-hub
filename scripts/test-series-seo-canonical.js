#!/usr/bin/env node
/**
 * Recurring series SEO: one sitemap URL + canonical to soonest upcoming date.
 * Run: node scripts/test-series-seo-canonical.js
 */
const assert = require('assert');
const {
  pickSeriesSeoPrimaryRow,
  selectSeriesSitemapRows,
  seriesBrowseBucketKey,
} = require('../api/_lib/event-series-peers');

const NOW = new Date('2026-12-08T12:00:00.000Z');

const glasgowPeers = [
  {
    id: 'past-27',
    slug: 'property-deal-network-glasgow-pdn-property-investor-networking-event-27',
    title: 'Property Deal Network Glasgow - PDN',
    organiser_id: 'org-pdn',
    series_group_id: 'sg-glasgow',
    status: 'published',
    approval_status: 'Approved',
    starts_at: '2026-11-01T19:00:00.000Z',
  },
  {
    id: 'next-28',
    slug: 'property-deal-network-glasgow-pdn-property-investor-networking-event-28',
    title: 'Property Deal Network Glasgow - PDN',
    organiser_id: 'org-pdn',
    series_group_id: 'sg-glasgow',
    status: 'published',
    approval_status: 'Approved',
    starts_at: '2027-01-12T19:00:00.000Z',
  },
  {
    id: 'far-29',
    slug: 'property-deal-network-glasgow-pdn-property-investor-networking-event-29',
    title: 'Property Deal Network Glasgow - PDN',
    organiser_id: 'org-pdn',
    series_group_id: 'sg-glasgow',
    status: 'published',
    approval_status: 'Approved',
    starts_at: '2027-02-09T19:00:00.000Z',
  },
];

const primary = pickSeriesSeoPrimaryRow(glasgowPeers, NOW);
assert.strictEqual(primary && primary.id, 'next-28', 'primary is the soonest upcoming date');
assert.strictEqual(
  pickSeriesSeoPrimaryRow(
    glasgowPeers.filter((r) => r.id === 'past-27'),
    NOW
  ),
  null,
  'past-only series has no SEO primary'
);

const manchester = {
  id: 'm1',
  slug: 'property-deal-network-manchester-pdn-property-investor-networking-event-17',
  title: 'Property Deal Network Manchester - PDN',
  organiser_id: 'org-pdn',
  series_group_id: 'sg-manchester',
  status: 'published',
  approval_status: 'Approved',
  starts_at: '2027-01-05T19:00:00.000Z',
};

const oneOff = {
  id: 'solo',
  slug: 'chamber-coffee-morning-barnsley',
  title: 'Chamber Coffee Morning – Barnsley',
  organiser_id: 'org-chamber',
  series_group_id: null,
  status: 'published',
  approval_status: 'Approved',
  starts_at: '2026-11-20T09:00:00.000Z',
};

const sitemapRows = selectSeriesSitemapRows([...glasgowPeers, manchester, oneOff], NOW);
const ids = sitemapRows.map((r) => r.id).sort();
assert.deepStrictEqual(
  ids,
  ['m1', 'next-28', 'solo'].sort(),
  'sitemap keeps one Glasgow date, Manchester, and the one-off'
);
assert.ok(
  !sitemapRows.some((r) => r.id === 'past-27' || r.id === 'far-29'),
  'past and far Glasgow dates leave the sitemap'
);

assert.notStrictEqual(
  seriesBrowseBucketKey(glasgowPeers[0]),
  seriesBrowseBucketKey(manchester),
  'Glasgow and Manchester stay separate series buckets'
);

const ungroupedTitlePeers = [
  {
    id: 'a',
    slug: 'hustle-portsmouth-entrepreneur-networking-27',
    title: 'Hustle Portsmouth Entrepreneur Networking',
    organiser_id: 'org-hustle',
    series_group_id: null,
    status: 'published',
    approval_status: 'Approved',
    starts_at: '2027-01-10T18:00:00.000Z',
  },
  {
    id: 'b',
    slug: 'hustle-portsmouth-entrepreneur-networking-28',
    title: 'Hustle Portsmouth Entrepreneur Networking',
    organiser_id: 'org-hustle',
    series_group_id: null,
    status: 'published',
    approval_status: 'Approved',
    starts_at: '2027-02-10T18:00:00.000Z',
  },
];
const ungroupedSitemap = selectSeriesSitemapRows(ungroupedTitlePeers, NOW);
assert.strictEqual(ungroupedSitemap.length, 1, 'title-matched peers without group id collapse');
assert.strictEqual(ungroupedSitemap[0].id, 'a', 'keeps the sooner Portsmouth date');

const { applySeriesSeoCanonical } = require('../api/_lib/seo-meta');

async function testApplyCanonicalWithMockPeers() {
  const originalFetch = require('../api/_lib/event-series-peers').fetchSeriesPeerRows;
  const peersMod = require('../api/_lib/event-series-peers');
  peersMod.fetchSeriesPeerRows = async () => glasgowPeers;

  const supabase = require('../api/_lib/supabase');
  const prevConfigured = supabase.isSupabaseConfigured;
  const prevAdmin = supabase.getSupabaseAdmin;
  supabase.isSupabaseConfigured = () => true;
  supabase.getSupabaseAdmin = () => ({});

  try {
    const farMeta = {
      canonical:
        'https://www.thenetworkeruk.com/events/property-deal-network-glasgow-pdn-property-investor-networking-event-29',
      openGraph: {
        'og:url':
          'https://www.thenetworkeruk.com/events/property-deal-network-glasgow-pdn-property-investor-networking-event-29',
      },
      detailSsr: {
        canonical:
          'https://www.thenetworkeruk.com/events/property-deal-network-glasgow-pdn-property-investor-networking-event-29',
      },
    };
    const updated = await applySeriesSeoCanonical(farMeta, glasgowPeers[2], 'https://www.thenetworkeruk.com');
    assert.strictEqual(
      updated.canonical,
      'https://www.thenetworkeruk.com/events/property-deal-network-glasgow-pdn-property-investor-networking-event-28'
    );
    assert.strictEqual(updated.robots, 'noindex, follow');
    assert.strictEqual(updated.openGraph['og:url'], updated.canonical);
    assert.strictEqual(updated.detailSsr.canonical, updated.canonical);

    const primaryMeta = {
      canonical:
        'https://www.thenetworkeruk.com/events/property-deal-network-glasgow-pdn-property-investor-networking-event-28',
    };
    const kept = await applySeriesSeoCanonical(
      primaryMeta,
      glasgowPeers[1],
      'https://www.thenetworkeruk.com'
    );
    assert.strictEqual(kept.canonical, primaryMeta.canonical);
    assert.ok(!kept.robots, 'primary date stays indexable');
  } finally {
    peersMod.fetchSeriesPeerRows = originalFetch;
    supabase.isSupabaseConfigured = prevConfigured;
    supabase.getSupabaseAdmin = prevAdmin;
  }
}

testApplyCanonicalWithMockPeers()
  .then(() => {
    console.log('ok — series SEO primary + sitemap collapse + meta canonical');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
