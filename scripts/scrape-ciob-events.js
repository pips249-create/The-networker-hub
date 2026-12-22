#!/usr/bin/env node
/**
 * Scrape CIOB events (ciob.org/events, all pages + detail pages) into
 * scripts/data/ciob-events-raw.json.
 *
 *   node scripts/scrape-ciob-events.js
 */
const fs = require('fs');
const path = require('path');

const BASE = 'https://www.ciob.org';
const UA = { 'User-Agent': 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/120 Safari/537.36' };

function textOf(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '')
    .replace(/<(br|\/p|\/div|\/h\d|\/li|\/a)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&pound;/g, '£')
    .replace(/&amp;/g, '&')
    .replace(/&#0?39;|&rsquo;|&lsquo;|&#8217;|&#8216;/g, "'")
    .replace(/&ldquo;|&rdquo;|&#8220;|&#8221;|&quot;/g, '"')
    .replace(/&ndash;|&mdash;|&#8211;|&#8212;/g, '-')
    .replace(/&#?\w+;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n');
}

async function get(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(r.status + ' ' + url);
  return r.text();
}

async function main() {
  const slugs = new Set();
  for (let page = 0; page < 12; page += 1) {
    const h = await get(`${BASE}/events?page=${page}`);
    const found = [...h.matchAll(/href="\/events\/([a-z0-9-]+-\d{10,})"/g)].map((m) => m[1]);
    if (!found.length) break;
    found.forEach((s) => slugs.add(s));
  }
  console.log('listing slugs', slugs.size);

  const out = [];
  for (const slug of slugs) {
    const url = `${BASE}/events/${slug}`;
    let h;
    try {
      h = await get(url);
    } catch (e) {
      console.warn('skip', slug, e.message);
      continue;
    }
    const t = textOf(h);
    const lines = t.split('\n').map((s) => s.trim()).filter(Boolean);
    const iHost = lines.findIndex((l) => /^by CIOB|^by /.test(l));
    const iDetails = lines.indexOf('Event details');
    const iSummary = lines.indexOf('Summary');
    const iEnd = lines.findIndex((l, i) => i > iSummary && /^(Download our app|Related events|Speakers|Agenda|Location|Map)$/.test(l));
    out.push({
      slug,
      url,
      og: (h.match(/property="og:image" content="([^"]+)/) || [])[1] || '',
      format: lines[iHost - 3] || '',
      mode: lines[iHost - 2] || '',
      title: lines[iHost - 1] || '',
      host: (lines[iHost] || '').replace(/^by /, ''),
      details: lines.slice(iDetails + 1, iSummary),
      summary: lines.slice(iSummary + 1, iEnd > 0 ? iEnd : iSummary + 25),
    });
  }
  fs.writeFileSync(path.join(__dirname, 'data', 'ciob-events-raw.json'), JSON.stringify(out, null, 1));
  console.log('scraped', out.length);
  for (const e of out)
    console.log(
      e.mode.padEnd(9),
      '|',
      e.format.padEnd(10),
      '|',
      e.title.slice(0, 55).padEnd(55),
      '|',
      e.host.slice(0, 28).padEnd(28),
      '|',
      e.details.slice(0, 3).join(' / ').slice(0, 90)
    );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
