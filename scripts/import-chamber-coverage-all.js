#!/usr/bin/env node
/**
 * Staff Link Out import for curated chamber coverage JSON batches.
 *
 * - Price labels aimed at non-members (From £X / Enquire now)
 * - Pulls event images from curated imageUrl, Tribe API, or og:image on booking page
 * - Email Link Out when booking URL is thin / mailto / contact email
 * - No duplicate dates; never invents organiser emails
 *
 * Usage:
 *   node scripts/import-chamber-coverage-all.js            # dry-run
 *   node scripts/import-chamber-coverage-all.js --apply
 *   node scripts/import-chamber-coverage-all.js --apply --backfill-images
 */
const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');
const { URL } = require('url');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { createEvent, createEventsForOccurrences, resolveSeriesGroupId } =
  require('../api/_lib/supabase-organiser-events');
const { deriveLocationFields, resolveRegionSlug, parseOutcode } = require('../api/_lib/uk-outcode');
const { geocodeUkPostcode } = require('../api/_lib/postcode-geocode');
const { eventImageDbValue, isUsableEventImageUrl } = require('../api/_lib/event-image');
const {
  CHECKOUT_LINK_OUT,
  normalizeExternalBookingUrl,
  normalizeExternalPriceLabel,
  looksLikeEmailAddress,
} = require('../api/_lib/connected-booking-util');
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');

const APPLY = process.argv.includes('--apply');
const BACKFILL_IMAGES = process.argv.includes('--backfill-images');

const CURATED_FILES = [
  '/tmp/chamber-all/curated-batch1.json',
  '/tmp/chamber-all/curated-batch2.json',
  '/tmp/chamber-all/curated-batch3.json',
  '/tmp/chamber-all/curated-api.json',
];

const REGION_HINTS = {
  hampshire: 'hampshire',
  hertfordshire: 'hertfordshire',
  surrey: 'surrey',
  dorset: 'dorset',
  devon: 'devon',
  somerset: 'dorset',
  birmingham: 'birmingham',
  sheffield: 'sheffield',
  yorkshire: 'yorkshire',
  lancashire: 'lancashire',
  liverpool: 'liverpool',
  manchester: 'manchester',
  newcastle: 'newcastle',
  london: 'central-london',
  wales: 'cardiff',
  cardiff: 'cardiff',
  norfolk: 'norfolk',
  suffolk: 'suffolk',
  kent: 'kent',
  lincolnshire: 'nottingham',
  staffordshire: 'staffordshire',
  worcestershire: 'shropshire',
  herefordshire: 'shropshire',
  shropshire: 'shropshire',
  aberdeen: 'glasgow',
  inverness: 'glasgow',
  highland: 'glasgow',
  dundee: 'edinburgh',
  renfrewshire: 'glasgow',
  dunbartonshire: 'glasgow',
  wirral: 'liverpool',
  cheshire: 'cheshire',
  bedfordshire: 'hertfordshire',
  mid: 'yorkshire',
  barnsley: 'sheffield',
  harrogate: 'yorkshire',
  lancaster: 'lancashire',
};

function fetchText(url, redirects = 0) {
  return new Promise((resolve) => {
    let u;
    try {
      u = new URL(url);
    } catch {
      return resolve({ status: 0, body: '', url });
    }
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(
      u,
      {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NetworkerUKBot/1.0)', Accept: '*/*' },
        timeout: 20000,
      },
      (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 5) {
          res.resume();
          return resolve(fetchText(new URL(res.headers.location, u).toString(), redirects + 1));
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf8'), url: u.toString() })
        );
      }
    );
    req.on('error', () => resolve({ status: 0, body: '', url }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ status: 0, body: '', url });
    });
    req.end();
  });
}

/** Prefer non-member price for directory visitors. */
function normalizeNonMemberPriceLabel(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!text) return 'Enquire now';

  if (/^enquire/i.test(text) || /^see (booking|website|organiser)/i.test(text) || /^ticketed/i.test(text)) {
    return 'Enquire now';
  }

  // Explicit non-member amount first (before bare Free)
  const nonMember =
    text.match(/non[- ]?members?\s*[:=]?\s*(free|£\s*[\d,.]+(?:\s*\+?\s*VAT)?)/i) ||
    text.match(/non[- ]?member\s+(free|£\s*[\d,.]+(?:\s*\+?\s*VAT)?)/i);
  if (nonMember) {
    const v = nonMember[1].replace(/\s+/g, '');
    if (/^free$/i.test(v)) return 'Free';
    const n = v.match(/£([\d,.]+)/);
    if (n) return `From £${n[1]}`;
  }

  // "Free / £20" or "Members free · Non-members £20" → From £20
  const freeSlashPaid = text.match(/^free\b[^£]*£\s*([\d,.]+)/i);
  if (freeSlashPaid) return `From £${freeSlashPaid[1]}`;

  // "Member X / Non-member Y" → From Y
  const slash = text.match(/non[- ]?member[^£]*(£\s*[\d,.]+)/i);
  if (slash) {
    const n = slash[1].replace(/\s+/g, '').replace(/^£/, '');
    return `From £${n}`;
  }

  if (/^free\b/i.test(text)) {
    if (/member and non|everyone|all welcome|non-members?/i.test(text)) return 'Free';
    if (/members?\s*(only|free)/i.test(text) && !/non/i.test(text)) return 'Enquire now';
    // Bare Free with no paid alternative
    if (!/£\s*[\d]/.test(text)) return 'Free';
  }

  // Range like £80 - £950 → From £80
  const range = text.match(/£\s*([\d,.]+)\s*[-–]\s*£?\s*[\d,.]+/);
  if (range) return `From £${range[1]}`;

  // Single price
  const single = text.match(/£\s*([\d,.]+)/);
  if (single) return `From £${single[1]}`;

  if (/^members?\s*(free|only)/i.test(text)) return 'Enquire now';
  return normalizeExternalPriceLabel(text) || 'Enquire now';
}

function extractOgImage(html) {
  const m =
    html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
    html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i);
  if (!m) return '';
  try {
    return new URL(m[1]).toString();
  } catch {
    return String(m[1] || '').trim();
  }
}

async function resolveImageUrl(spec) {
  const direct = spec.imageUrl || spec.image || spec.photoUrl || '';
  if (isUsableEventImageUrl(direct)) return direct;
  const booking = String(spec.bookingUrl || '').trim();
  if (!booking || looksLikeEmailAddress(booking) || /^mailto:/i.test(booking)) return '';
  if (!/^https?:\/\//i.test(booking)) return '';
  const res = await fetchText(booking);
  if (res.status < 200 || res.status >= 400) return '';
  const img = extractOgImage(res.body || '');
  return isUsableEventImageUrl(img) ? img : '';
}

function loadCurated() {
  const byOrg = new Map();
  for (const file of CURATED_FILES) {
    if (!fs.existsSync(file)) continue;
    let data;
    try {
      data = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    const rows = Array.isArray(data) ? data : data.chambers || data.results || [];
    for (const row of rows) {
      const id = row.organiserId || row.id;
      if (!id) continue;
      const prev = byOrg.get(id) || {
        organiserId: id,
        organiserName: row.organiserName || row.name || '',
        contactEmail: row.contactEmail || row.contact || '',
        defaultRegion: row.defaultRegion || '',
        events: [],
      };
      if (!prev.organiserName && row.organiserName) prev.organiserName = row.organiserName;
      if (!prev.contactEmail && (row.contactEmail || row.contact)) {
        prev.contactEmail = row.contactEmail || row.contact;
      }
      for (const ev of row.events || []) {
        if (!ev || !ev.title || !ev.date) continue;
        prev.events.push(ev);
      }
      byOrg.set(id, prev);
    }
  }
  return [...byOrg.values()];
}

async function enrichFromTribeApis(chambers) {
  const hosts = [
    {
      host: 'https://www.brchamber.co.uk',
      id: '98389ba0-023c-4b11-badf-a9fb24d57bcc',
      name: 'Barnsley & Rotherham',
      email: 'info@brchamber.co.uk',
      region: 'sheffield',
    },
    {
      host: 'https://my-chamber.co.uk',
      id: '008e79fb-9eb0-437b-b6cf-0e92181b8728',
      name: 'Mid Yorkshire',
      email: 'events@my-chamber.co.uk',
      region: 'yorkshire',
    },
    {
      host: 'https://dorsetchamber.co.uk',
      id: '4942a019-b2bd-4417-93e1-e0549448fd31',
      name: 'Dorset',
      email: 'contact@dorsetchamber.co.uk',
      region: 'dorset',
    },
  ];

  function isNetworking(title) {
    const t = String(title || '').toLowerCase();
    if (/bid writing|first aid|customs|export documentation|virtual classroom|ppwr|copilot|packaging waste/i.test(t)) {
      return false;
    }
    return /network|breakfast|lunch|dinner|social|forum|mixer|coffee|connect|awards|expo|fair|christmas|open house/i.test(
      t
    );
  }

  for (const h of hosts) {
    const res = await fetchText(
      `${h.host}/wp-json/tribe/events/v1/events?per_page=40&start_date=2026-12-04`
    );
    if (res.status !== 200) continue;
    let events = [];
    try {
      const j = JSON.parse(res.body);
      events = j.events || [];
    } catch {
      continue;
    }
    let chamber = chambers.find((c) => c.organiserId === h.id);
    if (!chamber) {
      chamber = {
        organiserId: h.id,
        organiserName: h.name,
        contactEmail: h.email,
        defaultRegion: h.region,
        events: [],
      };
      chambers.push(chamber);
    }
    chamber.defaultRegion = chamber.defaultRegion || h.region;
    chamber.contactEmail = chamber.contactEmail || h.email;
    for (const e of events) {
      const title = String(e.title || '')
        .replace(/&#8211;/g, '–')
        .replace(/&amp;/g, '&')
        .replace(/&#038;/g, '&')
        .trim();
      if (!isNetworking(title)) continue;
      const start = String(e.start_date || '');
      const m = start.match(/(202[67]-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
      if (!m || `${m[1]}T${m[2]}` < '2026-12-04T00:00') continue;
      const endM = String(e.end_date || '').match(/(202[67]-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
      const imageUrl = e.image && e.image.url ? e.image.url : '';
      const venue = e.venue && (e.venue.venue || e.venue.name) ? e.venue.venue || e.venue.name : '';
      const city = (e.venue && e.venue.city) || '';
      const postcode = (e.venue && (e.venue.zip || e.venue.postcode)) || '';
      const existing = chamber.events.find(
        (x) => String(x.date).slice(0, 10) === m[1] && String(x.title).toLowerCase().includes(title.slice(0, 18).toLowerCase())
      );
      const spec = {
        title,
        titleMatch: title.slice(0, 36),
        eventType: /award/i.test(title) ? 'Awards' : /expo|fair|showcase/i.test(title) ? 'Exhibition' : 'Meeting',
        date: `${m[1]}T${m[2]}:00`,
        endDate: endM ? `${endM[1]}T${endM[2]}:00` : `${m[1]}T${m[2]}:00`,
        venue,
        city,
        postcode,
        priceLabel: e.cost || 'Enquire now',
        bookingUrl: e.url || h.email,
        description: String(e.description || e.excerpt || title)
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 500),
        imageUrl,
      };
      if (existing) {
        if (!existing.imageUrl && imageUrl) existing.imageUrl = imageUrl;
        if (!existing.venue && venue) existing.venue = venue;
        if (!existing.city && city) existing.city = city;
        if (!existing.postcode && postcode) existing.postcode = postcode;
      } else {
        chamber.events.push(spec);
      }
    }
  }
  return chambers;
}

function guessRegion(chamber) {
  if (chamber.defaultRegion) return chamber.defaultRegion;
  const blob = `${chamber.organiserName} ${chamber.events?.[0]?.city || ''}`.toLowerCase();
  for (const [k, v] of Object.entries(REGION_HINTS)) {
    if (blob.includes(k)) return v;
  }
  return null;
}

function dedupeEvents(events) {
  const seen = new Set();
  const out = [];
  for (const ev of events || []) {
    const key = `${String(ev.date).slice(0, 10)}|${String(ev.titleMatch || ev.title)
      .toLowerCase()
      .slice(0, 28)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ev);
  }
  return out.slice(0, 6);
}

async function enrichGeo(spec, defaultRegion) {
  const postcode = String(spec.postcode || '').trim();
  const venue = String(spec.venue || '').trim();
  const addressLine1 = String(spec.addressLine1 || '').trim();
  let city = String(spec.city || '').trim();
  let outcode = parseOutcode(postcode) || '';
  let lat = null;
  let lng = null;
  const derived = deriveLocationFields({ venue, addressLine1, city, postcode });
  if (postcode) {
    const geo = await geocodeUkPostcode(postcode);
    if (geo) {
      if (geo.latitude != null) lat = geo.latitude;
      if (geo.longitude != null) lng = geo.longitude;
      if (!city && geo.city) city = geo.city;
    }
  }
  const locationLabel = derived.location || city || venue || '';
  const regionSlug =
    resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || defaultRegion || null;
  return {
    venue: venue || '',
    addressLine1: addressLine1 || '',
    city: city || '',
    postcode: postcode || '',
    location: locationLabel,
    outcode,
    lat,
    lng,
    regionSlug,
  };
}

async function applyLinkOut(sb, eventId, bookingUrl, priceLabel, imageUrl) {
  const url = normalizeExternalBookingUrl(bookingUrl);
  const label = normalizeExternalPriceLabel(normalizeNonMemberPriceLabel(priceLabel));
  if (!url || !label) {
    console.warn('    Link Out skipped', eventId);
    return;
  }
  const patch = {
    checkout_mode: CHECKOUT_LINK_OUT,
    external_booking_url: url,
    external_price_label: label,
    ticket_sales_enabled: true,
  };
  if (imageUrl && isUsableEventImageUrl(imageUrl)) {
    patch.image_url = eventImageDbValue(imageUrl);
  }
  const { error } = await sb.from('events').update(patch).eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
  else console.log(`  · Link Out: ${label}${imageUrl ? ' + image' : ''}`);
}

async function publishOne(sb, chamber, spec) {
  const priceLabel = normalizeNonMemberPriceLabel(spec.priceLabel);
  let bookingUrl = String(spec.bookingUrl || '').trim();
  if (!bookingUrl || bookingUrl === '#' || /login|members.?only/i.test(bookingUrl)) {
    bookingUrl = chamber.contactEmail || bookingUrl;
  }
  // Prefer enquire-by-email when price is enquire and we have contact email
  if (priceLabel === 'Enquire now' && chamber.contactEmail && !/^https?:/i.test(bookingUrl)) {
    bookingUrl = chamber.contactEmail;
  }

  const imageUrl = await resolveImageUrl({ ...spec, bookingUrl });
  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: chamber.organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log(`  · skip (already listed): ${spec.title}`);
    if (APPLY && plan.existingRows[0]) {
      await applyLinkOut(sb, plan.existingRows[0].id, bookingUrl, priceLabel, imageUrl);
    }
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec, guessRegion(chamber));
  const bookLine = looksLikeEmailAddress(bookingUrl)
    ? `Enquire via ${chamber.organiserName}: ${bookingUrl}`
    : `Book via ${chamber.organiserName}: ${bookingUrl}`;
  const description = [spec.description, bookLine].filter(Boolean).join('\n\n');
  const base = {
    title: spec.title,
    groupId: chamber.organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: spec.eventFormat || 'In person',
    listingStatus: 'published',
    description,
    venue: geo.venue,
    addressLine1: geo.addressLine1,
    city: geo.city,
    postcode: geo.postcode,
    attendanceMode: 'tickets',
  };
  if (imageUrl) base.photoUrl = imageUrl;

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: ${spec.title} | ${spec.date} | ${priceLabel}${
        imageUrl ? ' | img' : ''
      }`
    );
    return null;
  }

  const seriesGroupId =
    plan.seriesGroupId || resolveSeriesGroupId(null, toCreate.length + plan.existingRows.length);
  let events;
  if (toCreate.length === 1) {
    events = [
      await createEvent({
        ...base,
        seriesGroupId,
        date: toCreate[0].date,
        endDate: toCreate[0].endDate,
      }),
    ];
  } else {
    const result = await createEventsForOccurrences(
      { ...base, seriesGroupId },
      toCreate,
      seriesGroupId,
      plan.existingRows[0] ? plan.existingRows[0].id : null
    );
    events = result.events;
  }

  const sourcePrefix = 'chamber-coverage';
  const patch = {
    city: geo.city || null,
    postcode: geo.postcode || null,
    outcode: geo.outcode || null,
    venue: geo.venue || null,
    address: geo.addressLine1 || null,
    location_label: geo.location || geo.city,
    region_slug: geo.regionSlug,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    airtable_id:
      sourcePrefix +
      ':' +
      String(spec.titleMatch || spec.title)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48) +
      ':' +
      String(spec.date).slice(0, 10),
  };
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;
  if (imageUrl) patch.image_url = eventImageDbValue(imageUrl);

  for (const ev of events) {
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(sb, ev.id, bookingUrl, priceLabel, imageUrl);
  }
  console.log(`  · published ${events.length}: ${spec.title}`);
  return events[0];
}

async function backfillExistingChamberImages(sb) {
  console.log('\n=== Backfill images + non-member prices on existing chamber Link Outs ===');
  const { data: orgs } = await sb
    .from('organisers')
    .select('id,name,contact_email,email')
    .or('name.ilike.%chamber%,website.ilike.%chamber%')
    .eq('listing_status', 'published');
  const ids = (orgs || []).map((o) => o.id);
  if (!ids.length) return;
  const { data: events } = await sb
    .from('events')
    .select('id,title,organiser_id,external_booking_url,external_price_label,image_url,checkout_mode')
    .in('organiser_id', ids)
    .gte('starts_at', new Date().toISOString())
    .eq('checkout_mode', CHECKOUT_LINK_OUT)
    .neq('status', 'cancelled')
    .limit(500);
  for (const ev of events || []) {
    const label = normalizeNonMemberPriceLabel(ev.external_price_label);
    let imageUrl = ev.image_url || '';
    if (!isUsableEventImageUrl(imageUrl) && ev.external_booking_url && /^https?:/i.test(ev.external_booking_url)) {
      imageUrl = await resolveImageUrl({ bookingUrl: ev.external_booking_url });
    }
    const patch = { external_price_label: normalizeExternalPriceLabel(label) };
    if (imageUrl && isUsableEventImageUrl(imageUrl) && imageUrl !== ev.image_url) {
      patch.image_url = eventImageDbValue(imageUrl);
    }
    if (!APPLY) {
      if (patch.image_url || label !== ev.external_price_label) {
        console.log(`  · would backfill ${ev.title}: ${label}${patch.image_url ? ' +img' : ''}`);
      }
      continue;
    }
    if (patch.image_url || label !== ev.external_price_label) {
      const { error } = await sb.from('events').update(patch).eq('id', ev.id);
      if (error) console.warn('  backfill fail', ev.id, error.message);
      else console.log(`  · backfilled ${ev.title}: ${label}${patch.image_url ? ' +img' : ''}`);
    }
  }
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  let chambers = loadCurated();
  chambers = await enrichFromTribeApis(chambers);

  let published = 0;
  let skippedThin = 0;
  for (const chamber of chambers) {
    chamber.events = dedupeEvents(chamber.events);
    console.log(`\n=== ${chamber.organiserName || chamber.organiserId} (${chamber.events.length} events)`);
    if (!chamber.events.length) {
      skippedThin++;
      console.log('  · thin calendar — no public dates to seed');
      continue;
    }
    const { data: org } = await sb
      .from('organisers')
      .select('id,name,listing_status,contact_email,email')
      .eq('id', chamber.organiserId)
      .maybeSingle();
    if (!org) {
      console.log('  · organiser missing — skip');
      continue;
    }
    chamber.contactEmail = chamber.contactEmail || org.contact_email || org.email || '';
    console.log(`  · ${org.name} contact=${chamber.contactEmail || 'none'}`);
    for (const spec of chamber.events) {
      await publishOne(sb, chamber, spec);
      published++;
    }
  }

  if (BACKFILL_IMAGES) await backfillExistingChamberImages(sb);

  console.log(
    `\nDone. Chambers with events processed: ${chambers.filter((c) => c.events.length).length}; thin: ${skippedThin}; event rows touched: ${published}.`
  );
  if (!APPLY) console.log('Re-run with --apply to write. Add --backfill-images to refresh existing chamber Link Outs.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
