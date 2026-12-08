#!/usr/bin/env node
/**
 * Smoke checks for International SEO / AEO surfaces.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'international');

function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function extractJsonLd(html) {
  const match = html.match(
    /<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/
  );
  assert.ok(match, 'expected JSON-LD block');
  return JSON.parse(match[1]);
}

const home = read('index.html');
const ireland = read('ireland/index.html');
const usa = read('united-states/index.html');
const llms = read('llms.txt');
const agents = read('agents.txt');
const sitemap = read('sitemap.xml');

assert.ok(
  home.includes('Business networking events by country'),
  'home title should mention events'
);
assert.ok(home.includes('max-snippet:-1'), 'home robots should allow rich snippets');
assert.ok(home.includes('Is The Networker live in Canada or Mexico?'));
assert.ok(home.includes('How are countries grouped on the map?'));
assert.ok(
  /<h1 class="intl-intro-title"[^>]*>Trusted business networking events/i.test(home),
  'home H1 should be the intro value proposition'
);
assert.ok(!/<h1 class="intl-header-title"/i.test(home), 'header flourish should not be H1');
assert.ok(
  home.includes('id="intl-events-jsonld"'),
  'home should expose a dedicated events JSON-LD block'
);
assert.ok(home.includes('#events-collection'), 'home graph should include events CollectionPage');

const homeLd = extractJsonLd(home);
assert.ok(Array.isArray(homeLd['@graph']), 'home JSON-LD graph');
const faq = homeLd['@graph'].find(function (n) {
  return n['@type'] === 'FAQPage';
});
assert.ok(faq && Array.isArray(faq.mainEntity));
const faqNames = faq.mainEntity.map(function (q) {
  return q.name;
});
assert.ok(faqNames.includes('Is The Networker live in Canada or Mexico?'));
assert.ok(faqNames.includes('How are countries grouped on the map?'));
const webpage = homeLd['@graph'].find(function (n) {
  return n['@type'] === 'WebPage' && n.speakable;
});
assert.ok(webpage, 'home WebPage should be speakable');
assert.ok(
  webpage.speakable.cssSelector.indexOf('.intl-events-title') !== -1,
  'speakable should include events title'
);
assert.ok(
  homeLd['@graph'].some(function (n) {
    return n['@type'] === 'CollectionPage' && /#events-collection/.test(n['@id'] || '');
  }),
  'home should declare an events CollectionPage'
);

assert.ok(llms.includes('Canada — **map-only**'));
assert.ok(llms.includes('Mexico — **map-only**'));
assert.ok(llms.includes('How are countries grouped on the map?'));
assert.ok(llms.includes('/api/international-event-listings'));
assert.ok(llms.includes('Worldwide link-out events'));
assert.ok(agents.includes('Do not bundle Canada or Mexico'));
assert.ok(agents.includes('Benelux'));
assert.ok(agents.includes('#events-list'));
assert.ok(agents.includes('Events answering rules'));

const robots = read('robots.txt');
assert.ok(
  robots.includes('Allow: /api/international-event-listings'),
  'robots should allow the public events API'
);

assert.ok(sitemap.includes('2026-10-20'));
assert.ok(sitemap.includes('/llms.txt'));
assert.ok(sitemap.includes('/agents.txt'));

const irelandLd = extractJsonLd(ireland);
assert.ok(
  irelandLd['@graph'].some(function (n) {
    return n['@type'] === 'FAQPage';
  })
);
assert.ok(ireland.includes('browse networking events while Ireland is building'));
assert.ok(ireland.includes('id="intl-market-events-list"'), 'Ireland should list scoped events');
assert.ok(ireland.includes('no need to filter the worldwide list'));

const usaLd = extractJsonLd(usa);
assert.ok(
  usaLd['@graph'].some(function (n) {
    return n['@type'] === 'FAQPage';
  })
);
assert.ok(usa.includes('Canada and Mexico'));
assert.ok(usa.includes('Are Canada and Mexico part of the US building market?'));
assert.ok(usa.includes('id="intl-market-events-list"'), 'US should list scoped events');
assert.ok(usa.includes('no need to filter the worldwide list'));

console.log('test-intl-seo-aeo: ok');
