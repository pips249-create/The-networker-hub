#!/usr/bin/env node
/**
 * Smoke test for Manchester city editorial HTML.
 * Run: node scripts/test-networking-city-editorial.js
 */
const assert = require('assert');
const {
  getCityEditorial,
  monthListingsHeading,
  buildSceneHtml,
  buildOrganisersHtml,
  buildHubsHtml,
} = require('../api/_lib/networking-city-editorial');

const editorial = getCityEditorial('manchester');
assert.ok(editorial, 'manchester editorial exists');
assert.ok(editorial.scene.includes('MediaCityUK'), 'scene names MediaCityUK');
assert.strictEqual(editorial.organisers.length, 5, 'five organiser write-ups');

const scene = buildSceneHtml(editorial);
assert.ok(scene.includes('id="networking-region-scene"'), 'scene section id');
assert.ok(scene.includes('data-hub-ssr-editorial="1"'), 'scene SSR flag');

const orgs = buildOrganisersHtml(editorial, {
  'greater-manchester-chamber-of-commerce': 'https://example.com/logo.png',
});
assert.ok(orgs.includes('/organisers/greater-manchester-chamber-of-commerce'), 'chamber link');
assert.ok(orgs.includes('networking-region-org-logo'), 'logo when provided');
assert.ok(orgs.includes('/organisers/ladies-in-business'), 'ladies link');

const hubs = buildHubsHtml(editorial.hubs, editorial.hubsHeading);
assert.ok(hubs.includes('Spinningfields'), 'hubs include Spinningfields');
assert.ok(hubs.includes('Salford Quays'), 'hubs include Salford Quays');

const heading = monthListingsHeading(new Date('2027-01-15T12:00:00Z'));
assert.ok(/January 2027/.test(heading), 'month heading formats January 2027, got: ' + heading);

assert.strictEqual(getCityEditorial('birmingham'), null, 'birmingham stays without editorial for now');

const glasgow = getCityEditorial('glasgow');
assert.ok(glasgow, 'glasgow editorial exists');
assert.ok(glasgow.scene.includes('Merchant City'), 'glasgow scene names Merchant City');
assert.ok(glasgow.scene.includes('Finnieston'), 'glasgow scene names Finnieston');
assert.ok(
  glasgow.organisers.some((o) => o.slug === 'founders-coffee-club-glasgow'),
  'glasgow lists Founders Coffee Club'
);
assert.ok(
  glasgow.hubs.some((h) => /Clyde/.test(h.name)),
  'glasgow hubs include Clyde / SEC'
);
const glasgowHubs = buildHubsHtml(glasgow.hubs, glasgow.hubsHeading);
assert.ok(glasgowHubs.includes('Bellahouston'), 'glasgow hubs include Bellahouston');

console.log('test-networking-city-editorial: ok');
