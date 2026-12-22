#!/usr/bin/env node
/**
 * Build scripts/data/wip-branches-events.json from wip-branches-raw.json
 * (run scrape-wip-branch-events.js first).
 *
 *   node scripts/build-wip-branches-data.js
 */
const fs = require('fs');
const path = require('path');
const { ORG, ORG_NAME } = require('./scrape-wip-branch-events');

const RAW = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'wip-branches-raw.json'), 'utf8'));

/** Already on the hub, closed, non-UK, or no time/price yet. */
const SKIP = new Map([
  ['breakfast-networking-swansea-january-2027', 'already listed'],
  ['january-bath-hub-coffee-morning-2027', 'already listed'],
  ['dishoom-breakfast-networking-january-2027', 'already listed'],
  ['tour-of-imperial-war-museum-with-optional-sunday-lunch', 'already listed'],
  ['financial-confidence-4-retirement-planning-your-next-chapter', 'booking closed'],
  ['financial-confidence-5-tax-year-end-planning', 'booking closed'],
  ['mipim-2027-networking-breakfast', 'Cannes (not UK)'],
  ['an-evening-at-the-ned-with-sarah-bellilchi', 'members only'],
  ['drinks-in-garden-court', 'members only, booking not open'],
  ['south-west-agm-2027', 'AGM, booking not open'],
  ['womens-6-nations-rugby-2027-england-v-france', 'time and price TBC'],
  ['south-west-summer-party-2027', 'time and price TBC'],
]);

const OVERRIDES = {
  'bristol-january-2027-networking-coffee-morning': { venue: 'Watershed', addressLine1: "1 Canon's Road" },
  'south-east-trinny-london-masterclass': { venue: 'Trinny London', addressLine1: "31 King's Road, Chelsea" },
  'iwm-sunday-lunch-only': { venue: 'Kennington Road', addressLine1: '67-69 Kennington Road' },
  'london-february-netwalk-2027': { venue: '', addressLine1: '' },
};

const MONTHS = {
  January: 0, February: 1, March: 2, April: 3, May: 4, June: 5,
  July: 6, August: 7, September: 8, October: 9, November: 10, December: 11,
};
const AREA = {
  'South East': 'the South East',
  'South West': 'the South West',
  Midlands: 'the Midlands',
  Solent: 'Hampshire',
};
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const clean = (s) =>
  String(s || '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2019|\u2018/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

function h12(h, m) {
  const n = +h;
  const suffix = n >= 12 ? 'pm' : 'am';
  const hh = n % 12 === 0 ? 12 : n % 12;
  return m === '00' ? `${hh}${suffix}` : `${hh}:${m}${suffix}`;
}

function parseWhen(dateLine, timeLine) {
  const m = dateLine.match(/(\d{1,2}) (\w+) (\d{4})/);
  const t = timeLine.match(/(\d\d):(\d\d)\s*[-\u2013]\s*(\d\d):(\d\d)\s*(GMT|BST)/);
  if (!m || !t) return null;
  const off = t[5] === 'BST' ? 1 : 0;
  const mk = (h, mi) =>
    new Date(Date.UTC(+m[3], MONTHS[m[2]], +m[1], +h - off, +mi)).toISOString().replace('.000Z', 'Z');
  const day = new Date(Date.UTC(+m[3], MONTHS[m[2]], +m[1]));
  return {
    date: mk(t[1], t[2]),
    endDate: mk(t[3], t[4]),
    pretty: `${DAYS[day.getUTCDay()]} ${+m[1]} ${m[2]} ${m[3]}`,
    timePretty: `${h12(t[1], t[2])} to ${h12(t[3], t[4])}`,
  };
}

function money(v) {
  const n = Number(v);
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function priceLabel(lines) {
  const joined = lines.join(' | ');
  const non = joined.match(/Non-member ticket \u00a3([\d.]+)/);
  const mem = joined.match(/Member ticket \u00a3([\d.]+)/);
  if (/^Free$/m.test(lines.join('\n')) || (non && +non[1] === 0) || (!non && mem && +mem[1] === 0)) return 'Free';
  if (non) return `From \u00a3${money(non[1])}`;
  return null;
}

function build(e) {
  const L = e.lines;
  const title = clean(L[0]);
  const iTime = L.findIndex((l) => /^\d\d:\d\d\s*[-\u2013]/.test(l) || /times tbc/i.test(l));
  const iDate = iTime + 1;
  const when = parseWhen(L[iDate] || '', L[iTime] || '');
  if (!when) return { skip: 'no time' };

  const iCal = L.findIndex((l) => /Add to calendar/.test(l));
  const iFees = L.findIndex((l) => /^Event fees listed/.test(l));
  let city = clean(L[iCal + 1]);
  let addrRaw = clean(L[iCal + 2] && iCal + 2 < iFees ? L[iCal + 2] : '');
  if (/,/.test(city)) {
    // city line missing: the first line is the address
    addrRaw = city;
    city = (/\bExeter\b/i.test(addrRaw) && 'Exeter') || (/\bCheltenham\b/i.test(addrRaw) && 'Cheltenham') || '';
  }

  const isOnline = /^virtual$/i.test(city);
  let venue = '';
  let addressLine1 = '';
  let postcode = '';
  if (isOnline) {
    venue = 'Microsoft Teams';
  } else if (addrRaw) {
    const pm = addrRaw.match(/\b([A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2})\b/);
    if (pm) postcode = pm[1];
    const parts = addrRaw
      .replace(postcode, '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((s) => s.toLowerCase() !== city.toLowerCase());
    if (parts.length && !/^\d/.test(parts[0])) venue = parts.shift();
    addressLine1 = parts.join(', ').replace(new RegExp(`\\s*${city}\\s*$`, 'i'), '').trim();
  }
  const ov = OVERRIDES[e.slug];
  if (ov) ({ venue = venue, addressLine1 = addressLine1 } = { ...{ venue, addressLine1 }, ...ov });

  const price = priceLabel(L.slice(iFees));
  if (!price) return { skip: 'no price' };
  if (/member(s)? exclusive|member exclusive/i.test(L.join(' '))) return { skip: 'members only' };

  const typeLine = L[1] && L[1] !== title && !/^Free$/.test(L[1]) ? clean(L[1]) : '';
  const iTitle2 = L.findIndex((l, i) => i > 1 && clean(l) === title);
  const blurb = L.slice(Math.max(iTitle2, 0) + 1, iTime)
    .map(clean)
    .filter((l) => l && l !== title && !/^Free$/.test(l) && l !== typeLine);
  const iCommit = L.findIndex((l) => /^Women in Property are committed/.test(l));
  const extra = (iCommit >= 0 ? L.slice(iCommit + 1) : [])
    .map(clean)
    .filter((l) => l && l.length > 25 && l !== title)
    .filter((l) => !/^Maximum of|cancellation policy|^Non-member booking|^Booking is|^Join:|^Meeting ID|teams\.microsoft|details below/i.test(l))
    .map((l) => l.replace(/non-mmebers/g, 'non-members'));

  let orgId = ORG.southWest;
  if (/winchester/i.test(city)) orgId = ORG.solent;
  else if (/exeter/i.test(city)) orgId = ORG.devon;
  else if (/london|oxford/i.test(city)) orgId = ORG.southEast;
  else if (/swansea/i.test(city)) orgId = ORG.southWales;
  else if (/birmingham/i.test(city) || /midlands/i.test(title)) orgId = ORG.midlands;

  const where = isOnline
    ? 'online via Microsoft Teams'
    : venue || addressLine1
      ? `at ${[venue, addressLine1, city, postcode].filter(Boolean).join(', ')}`
      : `in ${city} (meeting point confirmed on booking)`;
  const branch = ORG_NAME[orgId].replace('Women in Property - ', '');
  const seo = isOnline
    ? 'Ideal for property professionals looking for online women in property networking and book clubs.'
    : `Ideal for ${city} property networking, women in property events and real estate professionals across ${AREA[branch] || branch}.`;

  const description = [
    `${title} - ${when.pretty}, ${when.timePretty} ${where}.`,
    [...new Set([...blurb, ...extra])].join('\n\n').replace(/minature/g, 'miniature'),
    `Hosted by Women in Property ${branch}. Many Women in Property events are open to non-members, and tickets are available to people of all gender identities. Book online to secure your place. ${seo}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    organiserId: orgId,
    organiserName: ORG_NAME[orgId],
    title,
    titleMatch: title.slice(0, 40),
    date: when.date,
    endDate: when.endDate,
    venue,
    addressLine1,
    city: isOnline ? 'Online' : city,
    postcode,
    locationLabel: isOnline ? 'Online' : [venue, addressLine1, city, postcode].filter(Boolean).join(', '),
    eventType: /book ?club|webinar/i.test(typeLine) ? 'Meeting' : 'Networking',
    eventFormat: isOnline ? 'Online' : 'In person',
    priceLabel: price,
    bookingUrl: e.url,
    imageUrl: e.og,
    description,
  };
}

const out = [];
for (const e of RAW) {
  if (SKIP.has(e.slug)) {
    console.log('skip', e.slug, '-', SKIP.get(e.slug));
    continue;
  }
  const r = build(e);
  if (r.skip) {
    console.log('skip', e.slug, '-', r.skip);
    continue;
  }
  if (!r.imageUrl) console.log('WARNING no image', e.slug);
  out.push(r);
}
out.sort((a, b) => a.date.localeCompare(b.date));
fs.writeFileSync(path.join(__dirname, 'data', 'wip-branches-events.json'), JSON.stringify(out, null, 2));
console.log('\nbuilt', out.length);
for (const r of out)
  console.log(
    r.date.slice(0, 16),
    '|',
    r.organiserName.replace('Women in Property - ', 'WiP '),
    '|',
    r.title.slice(0, 50),
    '|',
    r.venue || '-',
    '|',
    r.postcode || '-',
    '|',
    r.priceLabel
  );
