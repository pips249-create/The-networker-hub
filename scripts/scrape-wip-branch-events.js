#!/usr/bin/env node
/**
 * Scrape Women in Property branch event pages into scripts/data/wip-branches-events.json.
 *
 *   node scripts/scrape-wip-branch-events.js
 */
const fs = require('fs');
const path = require('path');

const BASE = 'https://www.womeninproperty.org.uk';
const PAGES = [
  '/events/south-east.html',
  '/events/south-wales-branch-events.html',
  '/events/south-west-branch-events.html',
  '/events/midlands-branch-events.html',
];

/** Hub organiser ids (existing). */
const ORG = {
  national: 'f02e3838-579c-4b16-9fd1-19ab40e4da79',
  southEast: '0ccfbbff-323a-4b50-9a54-0ee353ea95d7',
  southWest: '51c8b66d-48e3-4688-9361-d90ae650e77b',
  southWales: '47b3b2bc-4801-42a6-a170-7091bc07b207',
  midlands: 'e9e6723c-b9d3-4d5b-8825-71febe76fe4f',
  solent: '612b680e-2f78-4d16-8f34-149ddc607f86',
  devon: 'a9c25879-d635-4ae7-9402-10886d20a11f',
};
const ORG_NAME = {
  [ORG.national]: 'Women in Property',
  [ORG.southEast]: 'Women in Property - South East',
  [ORG.southWest]: 'Women in Property - South West',
  [ORG.southWales]: 'Women in Property - South Wales',
  [ORG.midlands]: 'Women in Property - Midlands',
  [ORG.solent]: 'Women in Property - Solent',
  [ORG.devon]: 'Women in Property - Devon & Cornwall',
};

const UA = { 'User-Agent': 'Mozilla/5.0 Chrome/120' };

function textOf(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '')
    .replace(/<(br|\/p|\/div|\/h\d|\/li|\/a|\/tr|\/td)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&pound;/g, '£')
    .replace(/&amp;/g, '&')
    .replace(/&rsquo;|&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&ndash;|&mdash;/g, '-')
    .replace(/&#(8217|8216|39);/g, "'")
    .replace(/&#(8220|8221);/g, '"')
    .replace(/&#(8211|8212);/g, '-')
    .replace(/&#163;/g, '£')
    .replace(/&#?\w+;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n');
}

async function get(url) {
  const r = await fetch(url, { headers: UA });
  return r.text();
}

async function main() {
  const slugs = new Map();
  for (const p of PAGES) {
    const h = await get(BASE + p);
    for (const m of h.matchAll(/\/event-calendar\/([a-z0-9-]+)\.html/g)) slugs.set(m[1], p);
  }
  const out = [];
  for (const slug of slugs.keys()) {
    const h = await get(`${BASE}/event-calendar/${slug}.html`);
    const t = textOf(h);
    const i = t.indexOf('Event calendar\n');
    const lines = t
      .slice(i + 15)
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const end = lines.findIndex((l) => /^Return to listing/.test(l));
    const body = lines.slice(0, end > 0 ? end : 80);
    const og = (h.match(/property="og:image" content="([^"]+)/) || [])[1] || '';
    out.push({ slug, url: `${BASE}/event-calendar/${slug}.html`, og, lines: body });
  }
  fs.writeFileSync(path.join(__dirname, 'data', 'wip-branches-raw.json'), JSON.stringify(out, null, 1));
  console.log('scraped', out.length);
  for (const e of out) console.log('\n##', e.slug, '\n  ' + e.lines.slice(0, 14).join('\n  '));
}

module.exports = { ORG, ORG_NAME };
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
