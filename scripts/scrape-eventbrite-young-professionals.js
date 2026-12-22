#!/usr/bin/env node
/**
 * Discover UK young-professional networking events on Eventbrite search pages
 * (JSON-LD), then pull detail-page JSON-LD for each title match.
 * Writes scripts/data/yp-eventbrite-raw.json.
 */
const fs = require('fs');
const path = require('path');

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const QUERIES = [
  'young-professionals',
  'young-professionals-networking',
  'young-professionals-social',
  'future-leaders-networking',
  'next-generation-networking',
  'next-gen-networking',
  'jci',
  'junior-chamber',
  'early-careers-networking',
  'graduate-networking',
  'young-entrepreneurs-networking',
  'young-property-professionals',
  'young-lawyers',
  'junior-lawyers',
  'young-chartered-accountants',
  'rising-stars-networking',
  'under-35-networking',
];
const PAGES = 4;
const TITLE_RE =
  /young professional|\bYP\b|\bYPN\b|young (property|lawyer|surveyor|chartered|entrepreneur|leader|business|director|planner|engineer|people in)|next[\s-]?gen|under[\s-]?3[05]s?|early[\s-]careers?|future leaders|\bgraduates?\b|\bJCI\b|junior chamber|junior lawyers|rising stars|20s (and|&) 30s|emerging (professionals|leaders)|young founders|young innovators/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(2500);
    const res = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'en-GB' } });
    if (res.status === 429) {
      await sleep(30000 * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error(res.status + ' ' + url);
    return res.text();
  }
  throw new Error('429 ' + url);
}

function ldBlocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => {
      try {
        return JSON.parse(m[1]);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

function eidOf(url) {
  const m = String(url || '').match(/-(\d{9,})(?:[/?#]|$)/);
  return m ? m[1] : '';
}

(async () => {
  const found = new Map();
  for (const q of QUERIES) {
    for (let p = 1; p <= PAGES; p++) {
      let html;
      try {
        html = await get(`https://www.eventbrite.co.uk/d/united-kingdom/${q}/?page=${p}`);
      } catch (e) {
        console.warn('skip', q, p, e.message);
        break;
      }
      let n = 0;
      for (const b of ldBlocks(html)) {
        for (const it of b.itemListElement || []) {
          const e = it.item || it;
          n++;
          const eid = eidOf(e.url);
          if (!eid || found.has(eid) || !TITLE_RE.test(e.name || '')) continue;
          found.set(eid, { eid, url: String(e.url).replace('eventbrite.com/', 'eventbrite.co.uk/'), name: e.name, startDate: e.startDate, query: q });
        }
      }
      if (n < 15) break;
    }
  }
  console.log('title matches', found.size);
  fs.writeFileSync(
    path.join(__dirname, 'data', 'yp-eventbrite-found.json'),
    JSON.stringify([...found.values()], null, 2)
  );

  const out = [];
  for (const item of found.values()) {
    try {
      const html = await get(item.url);
      const ev = ldBlocks(html).find((b) => /Event$/.test(String(b['@type'] || '')));
      if (!ev) continue;
      const loc = ev.location || {};
      const addr = loc.address || {};
      const offers = [].concat(ev.offers || []);
      const prices = offers
        .flatMap((o) => [o.lowPrice, o.price, o.highPrice])
        .map(Number)
        .filter((n) => Number.isFinite(n));
      out.push({
        ...item,
        name: ev.name,
        startDate: ev.startDate,
        endDate: ev.endDate,
        mode: ev.eventAttendanceMode || '',
        venue: loc.name || '',
        street: addr.streetAddress || '',
        city: addr.addressLocality || '',
        postcode: addr.postalCode || '',
        country: addr.addressCountry || '',
        minPrice: prices.length ? Math.min(...prices) : null,
        currency: (offers[0] && offers[0].priceCurrency) || '',
        image: ev.image || '',
        organizer: (ev.organizer && ev.organizer.name) || '',
        organizerUrl: (ev.organizer && ev.organizer.url) || '',
        description: ev.description || '',
      });
    } catch (e) {
      console.warn('detail fail', item.url, e.message);
    }
  }
  const file = path.join(__dirname, 'data', 'yp-eventbrite-raw.json');
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log('wrote', out.length, file);
})();
