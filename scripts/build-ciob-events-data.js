#!/usr/bin/env node
/**
 * Build scripts/data/ciob-events.json from ciob-events-raw.json (run scrape-ciob-events.js first).
 * UK in-person events only; one hub organiser per CIOB hub.
 *
 *   node scripts/build-ciob-events-data.js           # dry-run (lists organisers to create)
 *   node scripts/build-ciob-events-data.js --apply   # creates missing hub organisers, writes JSON
 *
 * Then: node scripts/import-t-wave2-events.js --data=ciob-events.json --prefix=ciob [--apply]
 */
require('dotenv').config({ path: 'local.env' });
require('dotenv').config({ path: '.env.local' });
const fs = require('fs');
const path = require('path');
const { getSupabaseAdmin } = require('../api/_lib/supabase');
const { createGroup } = require('../api/_lib/supabase-organiser');
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');

const APPLY = process.argv.includes('--apply');
const RAW = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'ciob-events-raw.json'), 'utf8'));

const LOGO = 'https://cdn.evbuc.com/images/210681099/764446204953/1/original.20220111-154126';
const EMAIL = 'events@ciob.org.uk';
const NATIONAL = 'The Chartered Institute of Building (CIOB)';
const NON_UK_HOST = /North America|Hong Kong|Oceania|Sub-Saharan|Middle East|Republic of Ireland|South Asia|Asia|Americas|Europe/i;

const VENUE_OVERRIDES = {
  'returning-to-lasdun-wall': { venue: 'University of East Anglia (Lasdun Wall)', city: 'Norwich', postcode: 'NR4 7TQ' },
  'site-visit-126-134-baker-street': { venue: '126-134 Baker Street', city: 'London' },
  'ciob-wales-construction-cymru-conference': { venue: 'Swansea Arena', addressLine1: 'Copr Bay', city: 'Swansea' },
  'site-visit-sir-bobby-robson-institute': { venue: 'Freeman Hospital, Sir Bobby Robson Cancer Trials Research Centre', city: 'Newcastle upon Tyne' },
  'maidstone-construction-professionals-dinner': { venue: 'Tudor Park Marriott Hotel & Country Club', city: 'Bearsted' },
  'successful-infrastructure-delivery': { venue: 'Kings Court Masonic Centre', city: "Chandler's Ford" },
  'from-groundworks-to-green-solutions': { venue: 'Bellway - Springstead Village', city: 'Cambridge' },
  'midlands-half-day-cpd': { venue: 'Crowne Plaza Birmingham NEC', city: 'Birmingham' },
  'maidstone-construction-karting-cup': { venue: 'Bayford Meadows Kart Circuit', city: 'Sittingbourne' },
};

const TYPE = {
  Networking: 'Networking',
  Seminar: 'Seminar',
  Conference: 'Conference',
  Tour: 'Events',
  Gala: 'Networking',
  Class: 'Workshop',
  Game: 'Networking',
};

const MONTHS = {
  January: 0, February: 1, March: 2, April: 3, May: 4, June: 5,
  July: 6, August: 7, September: 8, October: 9, November: 10, December: 11,
};
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const clean = (s) =>
  String(s || '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

/** UK local wall-clock → UTC (BST 28 Mar - 31 Oct 2027; CIOB labels everything "GMT"). */
function ukToUtc(y, mo, d, h, mi) {
  const t = Date.UTC(y, mo, d, h, mi);
  const k = Math.floor((5 * y) / 4);
  const bstStart = Date.UTC(y, 2, 31 - ((k + 4) % 7), 1);
  const bstEnd = Date.UTC(y, 9, 31 - ((k + 1) % 7), 1);
  const inBst = t >= bstStart && t < bstEnd;
  return new Date(t - (inBst ? 3600e3 : 0)).toISOString().replace('.000Z', 'Z');
}

function to24(h, mi, ap) {
  let n = +h % 12;
  if (/pm/i.test(ap)) n += 12;
  return [n, +mi];
}

function h12(h, mi) {
  const suffix = h >= 12 ? 'pm' : 'am';
  const hh = h % 12 === 0 ? 12 : h % 12;
  return mi ? `${hh}:${String(mi).padStart(2, '0')}${suffix}` : `${hh}${suffix}`;
}

function parseWhen(dateLine, timeLine) {
  const dm = dateLine.match(/^(\d{1,2})(?:\s*-\s*\d{1,2})? (\w+) (\d{4})/);
  const tm = timeLine.match(/(\d{1,2}):(\d\d) (AM|PM) - (\d{1,2}):(\d\d) (AM|PM)/i);
  if (!dm || !tm) return null;
  const y = +dm[3];
  const mo = MONTHS[dm[2]];
  const d = +dm[1];
  const [sh, sm] = to24(tm[1], tm[2], tm[3]);
  const [eh, em] = to24(tm[4], tm[5], tm[6]);
  const endDay = eh < sh ? d + 1 : d;
  const day = new Date(Date.UTC(y, mo, d));
  return {
    date: ukToUtc(y, mo, d, sh, sm),
    endDate: ukToUtc(y, mo, endDay, eh, em),
    pretty: `${DAYS[day.getUTCDay()]} ${d} ${dm[2]} ${y}`,
    time: `${h12(sh, sm)} to ${h12(eh, em)}`,
  };
}

function priceLabel(details) {
  const i = details.indexOf('Event fees');
  const fees = details.slice(i + 1);
  const pairs = [];
  for (let k = 0; k + 1 < fees.length; k += 2) pairs.push([fees[k], fees[k + 1]]);
  const usable = pairs.filter(([label]) => !/Assist|Donation|Table of/i.test(label));
  const open = usable.filter(([label]) => /non[\s-]?(ciob\s)?members?|general|individual/i.test(label));
  const candidates = open.length ? open : usable.length === 1 ? usable : [];
  if (!candidates.length) return null;
  const amounts = candidates.map(([, v]) => (/free/i.test(v) ? 0 : Number((v.match(/£([\d,.]+)/) || [])[1]?.replace(/,/g, ''))));
  const valid = amounts.filter((n) => Number.isFinite(n));
  if (!valid.length) return null;
  const n = Math.min(...valid);
  return n === 0 ? 'Free' : `From £${Number.isInteger(n) ? n : n.toFixed(2)}`;
}

function hubName(host) {
  if (/Chartered Institute of Building/i.test(host)) return null;
  return host.replace(/^CIOB\s+/i, '').trim();
}

function organiserName(host) {
  const hub = hubName(host);
  return hub ? `CIOB (Chartered Institute of Building) - ${hub}` : NATIONAL;
}

function summaryText(lines) {
  const out = [];
  for (const raw of lines) {
    const l = clean(raw);
    if (!l) continue;
    if (/^(Contact|How can we help you|Should you have any questions|Sponsors?:?)/i.test(l)) break;
    if (/email protected|^\+?\d[\d\s()]{8,}$/.test(l)) continue;
    out.push(l.replace(/Please note: this event is for over 18'?s only\.?/i, '').trim());
  }
  const paras = out.filter(
    (l) => l.length >= 25 && !/^(Date|Time|Location|Timings|Arrive from|Members of CIOB|Non-members|Venue|Cost|Price)\b/i.test(l)
  );
  let text = '';
  for (const p of paras) {
    if ((text + p).length > 1400) break;
    text += (text ? '\n\n' : '') + p;
  }
  return text;
}

async function ensureOrganisers(sb, names) {
  const ids = {};
  for (const name of names) {
    const { data: hit } = await sb.from('organisers').select('id,photo_url,contact_email').eq('name', name).maybeSingle();
    if (hit) {
      ids[name] = hit.id;
      const patch = {};
      if (!hit.photo_url) patch.photo_url = LOGO;
      if (!hit.contact_email) Object.assign(patch, { contact_email: EMAIL, email: EMAIL });
      if (APPLY && Object.keys(patch).length) await sb.from('organisers').update(patch).eq('id', hit.id);
      continue;
    }
    if (!APPLY) {
      console.log('  would create organiser:', name);
      ids[name] = 'dry-run:' + name;
      continue;
    }
    const hub = name === NATIONAL ? null : name.split(' - ').pop();
    const org = await createGroup({
      name,
      website: 'https://www.ciob.org/events',
      contactEmail: EMAIL,
      logoUrl: LOGO,
      linkedinUrl: 'https://www.linkedin.com/company/the-chartered-institute-of-building',
      description: hub
        ? `The CIOB ${hub} hub runs construction networking, CPD seminars, site visits and socials for construction professionals in and around ${hub}. Part of the Chartered Institute of Building, the world's largest professional body for construction management.`
        : "The Chartered Institute of Building (CIOB) is the world's largest professional body for construction management and leadership, running conferences, CPD seminars, site visits and networking events across the UK.",
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: ['Construction'],
    });
    await assignUniqueOrganiserSlug(sb, org.id, name);
    ids[name] = org.id;
    console.log('  created organiser:', name, org.id);
  }
  return ids;
}

async function main() {
  const sb = getSupabaseAdmin();
  const picked = [];
  for (const e of RAW) {
    const why =
      (!/In Person/i.test(e.mode) && 'online') ||
      (NON_UK_HOST.test(e.host) && 'non-UK hub') ||
      (/Graduation/i.test(e.title) && 'graduation ceremony') ||
      null;
    if (why) continue;
    const ov = Object.entries(VENUE_OVERRIDES).find(([k]) => e.slug.startsWith(k));
    const loc = clean(e.details[0]);
    const parts = loc.split(',').map((s) => s.trim());
    const city = (ov && ov[1].city) || parts[parts.length - 1];
    const venue = (ov && ov[1].venue) || parts.slice(0, -1).join(', ');
    const when = parseWhen(e.details[1] || '', e.details[2] || '');
    const price = priceLabel(e.details);
    if (!when || !price) {
      console.log('skip (no time/price):', e.title);
      continue;
    }
    picked.push({ e, city, venue, addressLine1: (ov && ov[1].addressLine1) || '', postcode: (ov && ov[1].postcode) || '', when, price });
  }

  const names = [...new Set(picked.map((p) => organiserName(p.e.host)))];
  console.log(APPLY ? 'APPLY' : 'DRY-RUN', picked.length, 'UK in-person events across', names.length, 'organisers');
  const ids = await ensureOrganisers(sb, names);

  const out = picked.map(({ e, city, venue, addressLine1, postcode, when, price }) => {
    const title = clean(e.title).replace(/:\s*$/, '');
    const name = organiserName(e.host);
    const hub = hubName(e.host);
    const where = [venue, addressLine1, city, postcode].filter(Boolean).join(', ');
    const description = [
      `${title} - ${when.pretty}, ${when.time} at ${where}.`,
      summaryText(e.summary),
      `Hosted by ${hub ? `CIOB ${hub}` : 'the Chartered Institute of Building'}. Open to CIOB members and non-members (over 18s only). Book online to secure your place. Ideal for ${city} construction networking, built environment CPD and construction professionals across the region.`,
    ]
      .filter(Boolean)
      .join('\n\n');
    return {
      organiserId: ids[name],
      organiserName: name,
      title,
      titleMatch: title.slice(0, 40),
      date: when.date,
      endDate: when.endDate,
      venue,
      addressLine1,
      city,
      postcode,
      locationLabel: where,
      eventType: TYPE[e.format] || 'Meeting',
      eventFormat: 'In person',
      priceLabel: price,
      bookingUrl: e.url,
      imageUrl: e.og,
      industries: ['Construction'],
      description,
    };
  });
  out.sort((a, b) => a.date.localeCompare(b.date));
  fs.writeFileSync(path.join(__dirname, 'data', 'ciob-events.json'), JSON.stringify(out, null, 2));
  for (const r of out)
    console.log(
      r.date.slice(0, 16),
      '|',
      r.organiserName.replace('CIOB (Chartered Institute of Building) - ', 'CIOB '),
      '|',
      r.title.slice(0, 48).padEnd(48),
      '|',
      r.city,
      '|',
      r.priceLabel
    );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
