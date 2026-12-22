#!/usr/bin/env node
/**
 * Import / refresh upcoming 4N (4Networking / 4N Online) meetings from
 * https://4nonline.biz/events via the public Bubble Data API.
 *
 * Multi-paragraph guest SEO copy, specific /event/{slug} booking URLs,
 * images, prices, niches. Skips team-only meetings.
 *
 *   node scripts/import-4n-networking-wave.js
 *   node scripts/import-4n-networking-wave.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });
dotenv.config({ path: path.join(root, '.env.local') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const {
  createEvent,
  createEventsForOccurrences,
  resolveSeriesGroupId,
} = require('../api/_lib/supabase-organiser-events');
const { deriveLocationFields, resolveRegionSlug, parseOutcode } = require('../api/_lib/uk-outcode');
const { geocodeUkPostcode } = require('../api/_lib/postcode-geocode');
const { eventImageDbValue } = require('../api/_lib/event-image');
const {
  CHECKOUT_LINK_OUT,
  normalizeExternalBookingUrl,
  normalizeExternalPriceLabel,
} = require('../api/_lib/connected-booking-util');
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'wave-4n-dec16';
const BUBBLE = 'https://4nonline.biz/api/1.1/obj/event';
const BOOK_BASE = 'https://4nonline.biz/event/';

const ORG_ONLINE = '3c5f98c2-47c3-46e9-93b6-838a60150a49'; // 4N Online
const ORG_F2F = '9e6f4fa2-a434-4dc6-9ef8-4aa296ace742'; // 4Networking

const LOGO =
  'https://ec535d3c064b2be1536143f72163c666.cdn.bubble.io/cdn-cgi/image/w=,h=,f=auto,dpr=1,fit=contain/f1776696717054x978039108600240300/4N%20og.png';

const SKIP_NAMES = /^(team talk)$/i;

function absUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return 'https:' + s;
  if (s.startsWith('http')) return s;
  return '';
}

function postcodeFromAddress(addr) {
  const m = String(addr || '').match(/\b([A-Z]{1,2}\d{1,2}[A-Z]?\s*\d[A-Z]{2})\b/i);
  return m ? m[1].toUpperCase().replace(/\s+/, ' ') : '';
}

function cityFromPlace(place, location) {
  const formatted = place?.formatted_address || place?.address?.address || location || '';
  const parts = String(formatted)
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  // e.g. "Leisure Way, Lowestoft NR32 4TZ, UK" → Lowestoft
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i].replace(/\b[A-Z]{1,2}\d{1,2}[A-Z]?\s*\d[A-Z]{2}\b/i, '').trim();
    if (!p || /^UK$/i.test(p) || /United Kingdom/i.test(p)) continue;
    if (/\d/.test(p) && p.length > 20) continue;
    const bare = p.replace(/\b[A-Z]{1,2}\d{1,2}[A-Z]?\s*\d[A-Z]{2}\b/i, '').trim();
    if (bare) return bare;
  }
  return '';
}

function isFaceToFace(meetType, place) {
  if (place && place.name) return true;
  return /face|brunch|lunch|breakfast|popup/i.test(String(meetType || ''));
}

function isOnline(meetType, place) {
  if (isFaceToFace(meetType, place)) return false;
  return /online|speed|member|4development/i.test(String(meetType || '')) || !place;
}

function priceLabel(e) {
  const m = e['price-member'];
  const nm = e['price-nonmember'];
  if (m == null && nm == null) return 'Enquire now';
  if (Number(m) === 0 && (nm == null || Number(nm) === 0)) return 'Free / enquire';
  if (nm != null && Number(nm) > 0 && m != null) {
    return 'Members £' + Number(m) + ' / guests £' + Number(nm);
  }
  if (m != null && isFaceToFace(e.MeetType, e.place)) {
    return 'From £' + Number(m) + '+ VAT';
  }
  if (m != null) return 'From £' + Number(m);
  return 'Enquire now';
}

function nichesFor(name, keywords, meetType) {
  const blob = [name, keywords, meetType].join(' ').toLowerCase();
  const tags = ['Networking'];
  if (/women|empowered/i.test(blob)) tags.push('Women in Business');
  if (/money|finance|boardroom|b2b/i.test(blob)) tags.push('Finance');
  if (/wellness|neuro/i.test(blob)) tags.push('Wellbeing');
  if (/writer|books|spanish/i.test(blob)) tags.push('Learning & Development');
  if (/brunch|lunch|breakfast|face/i.test(blob)) tags.push('Business Networking');
  return tags;
}

function expandSeo(e) {
  const name = String(e.Name || '').trim();
  const tagline = String(e.Tagline || '').trim();
  const raw = String(e.Description || '').trim();
  const f2f = isFaceToFace(e.MeetType, e.place);
  const venue = e.place?.name || '';
  const addr = e.place?.formatted_address || e.location || '';
  const booking = BOOK_BASE + String(e.Slug || '').trim();
  const formatBit = f2f
    ? 'This is a face-to-face 4Networking meeting'
    : 'This is an online 4N networking meeting on Zoom';
  const venueBit = f2f && venue ? ' at ' + venue + (addr ? ' (' + addr + ')' : '') : '';
  const price = priceLabel(e);

  let body = raw;
  if (body.length < 280) {
    body =
      (tagline ? tagline + '\n\n' : '') +
      (body ? body + '\n\n' : '') +
      formatBit +
      venueBit +
      '. Expect a warm 4N welcome, time to introduce your business, structured 1-to-1s or open conversation depending on the format, and connections with owners and freelancers who show up to help each other grow.';
  }

  // Ensure multi-paragraph + booking CTA (never a one-line stub).
  const paras = body
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  while (paras.length < 3) {
    if (paras.length === 1) {
      paras.push(
        formatBit +
          venueBit +
          '. 4N mixes business and banter — pitches or open networking depending on the meeting, plus space to ask for introductions and share what you need.'
      );
    } else if (paras.length === 2) {
      paras.push(
        'Guests are welcome on most meetings (guest rates shown on the 4N booking page). Bring business cards or a clear one-liner, and come ready to buy as well as sell.'
      );
    } else break;
  }
  paras.push(
    'Tickets ' +
      price +
      '. Book your place on the official 4N event page: ' +
      booking +
      '. Ideal if you want 4Networking ' +
      (f2f ? 'in ' + (cityFromPlace(e.place, e.location) || 'your area') : 'online') +
      ', practical SME connections, and a meeting format that respects your time.'
  );
  return paras.join('\n\n');
}

function titleForHub(name) {
  const n = String(name || '').trim().replace(/\s+/g, ' ');
  if (/^4N/i.test(n)) return n; // includes 4NRGise…
  return '4N ' + n;
}

function titleMatch(name) {
  const n = String(name || '').trim();
  // Match existing hub titles like "4N IPSWICH BRUNCH" / "4N OPEN NETWORKING"
  if (/ipswich/i.test(n)) return '4N IPSWICH';
  if (/open networking/i.test(n)) return '4N OPEN NETWORKING';
  if (/think outside/i.test(n)) return 'THINK OUTSIDE THE BOX';
  if (/b2b/i.test(n)) return '4N - UK B2B';
  if (/neuro/i.test(n)) return '4N Neuro';
  if (/loughborough/i.test(n)) return '4N LOUGHBOROUGH';
  if (/speed networking \(90/i.test(n)) return '4N Speed Networking';
  return titleForHub(n).slice(0, 28);
}

async function fetchUpcoming() {
  const sinceMs = Date.now() - 60 * 60 * 1000; // include meetings starting in the last hour
  const untilMs = Date.now() + 1000 * 60 * 60 * 24 * 70; // ~10 weeks
  const since = new Date(sinceMs).toISOString();
  const until = new Date(untilMs).toISOString();
  const constraints = encodeURIComponent(
    JSON.stringify([
      { key: 'When', constraint_type: 'greater than', value: since },
      { key: 'When', constraint_type: 'less than', value: until },
    ])
  );
  const all = [];
  let cursor = 0;
  for (let page = 0; page < 20; page++) {
    const url =
      BUBBLE +
      '?constraints=' +
      constraints +
      '&sort_field=When&descending=false&limit=100&cursor=' +
      cursor;
    const j = await (await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } })).json();
    const rows = j.response?.results || [];
    if (!rows.length) break;
    all.push(...rows);
    // Bubble often returns cursor:0 even when more remain — advance by page size.
    cursor += rows.length;
    if (!j.response?.remaining) break;
  }
  const seen = new Set();
  return all.filter((e) => {
    if (e.Cancelled || e.TeamOnly) return false;
    if (SKIP_NAMES.test(String(e.Name || '').trim())) return false;
    const when = new Date(e.When).getTime();
    if (!(when >= sinceMs && when <= untilMs)) return false;
    const id = e._id || e.Slug;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

async function enrichGeo(spec) {
  const postcode = String(spec.postcode || '').trim();
  const venue = String(spec.venue || '').trim();
  const addressLine1 = String(spec.addressLine1 || '').trim();
  let city = String(spec.city || '').trim();
  let outcode = parseOutcode(postcode) || '';
  let lat = spec.lat != null ? spec.lat : null;
  let lng = spec.lng != null ? spec.lng : null;
  const derived = deriveLocationFields({ venue, addressLine1, city, postcode });
  if (postcode && (lat == null || lng == null)) {
    try {
      const geo = await geocodeUkPostcode(postcode);
      if (geo) {
        if (geo.latitude != null) lat = geo.latitude;
        if (geo.longitude != null) lng = geo.longitude;
        if (!city && geo.city) city = geo.city;
        if (!outcode && geo.outcode) outcode = geo.outcode;
      }
    } catch (_) {}
  }
  const locationLabel =
    derived.location || [venue, city, postcode].filter(Boolean).join(', ') || (spec.online ? 'Online' : '');
  const regionSlug =
    resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || '';
  return { venue, addressLine1, city, postcode, location: locationLabel, outcode, lat, lng, regionSlug };
}

function sourceId(organiserId, day, title) {
  return (
    SOURCE_PREFIX +
    ':' +
    String(organiserId).slice(0, 8) +
    ':' +
    day +
    ':' +
    String(title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40)
  );
}

async function applyLinkOut(sb, eventId, bookingUrl, priceLbl, airtableId) {
  const { error } = await sb
    .from('events')
    .update({
      checkout_mode: CHECKOUT_LINK_OUT,
      external_booking_url: normalizeExternalBookingUrl(bookingUrl),
      external_price_label: normalizeExternalPriceLabel(priceLbl),
      ticket_sales_enabled: true,
      airtable_id: airtableId || null,
    })
    .eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
}

async function upsertSeries(sb, organiserId, spec, occurrences, imageUrl) {
  const niches = normalizeEventNicheTags(spec.industries || []);
  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });
  console.log(
    '  · ' +
      spec.title +
      ' — ' +
      occurrences.length +
      ' date(s), missing ' +
      plan.missing.length +
      (plan.allDatesExist ? ' (all listed — refresh)' : '')
  );

  const bookingFor = (day) => {
    const hit = (spec.daySlugs || {})[day];
    return hit ? BOOK_BASE + hit : spec.bookingUrl;
  };

  if (plan.allDatesExist || (plan.existingRows || []).length) {
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        await applyLinkOut(sb, row.id, bookingFor(day), spec.priceLabel, sourceId(organiserId, day, spec.title));
        const patch = {
          title: spec.title,
          image_url: eventImageDbValue(imageUrl),
          photo_url: eventImageDbValue(imageUrl),
          description: spec.description,
          event_type: spec.eventType || 'Meeting',
          meeting_type: spec.online ? 'Online' : 'In person',
          status: 'published',
          approval_status: 'Approved',
        };
        if (niches.length) patch.industries = niches;
        if (spec.online) {
          patch.city = null;
          patch.venue = null;
          patch.address = null;
          patch.location_label = 'Online';
        } else {
          if (spec.venue) patch.venue = spec.venue;
          if (spec.addressLine1) patch.address = spec.addressLine1;
          if (spec.city) patch.city = spec.city;
          if (spec.postcode) patch.postcode = spec.postcode;
        }
        await sb.from('events').update(patch).eq('id', row.id);
      }
    }
  }

  if (plan.allDatesExist) return;

  if (!APPLY) {
    console.log('    would create × ' + (plan.isNewSeries ? occurrences.length : plan.missing.length));
    return;
  }

  const geo = await enrichGeo(spec);
  const seriesGroupId =
    plan.seriesGroupId ||
    resolveSeriesGroupId(null, occurrences.length + (plan.existingRows || []).length);
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: spec.online ? 'Online' : 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: spec.online ? '' : geo.venue || '',
    addressLine1: spec.online ? '' : geo.addressLine1 || '',
    city: spec.online ? '' : geo.city || '',
    postcode: spec.online ? '' : geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
    industries: niches,
  };
  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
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
    const result = await createEventsForOccurrences(base, toCreate, seriesGroupId);
    events = (result && result.events) || [];
  }

  for (const ev of events) {
    const day = String(ev.date || ev.starts_at || '').slice(0, 10);
    const patch = {
      location_label: spec.online ? 'Online' : geo.location || geo.city,
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: eventImageDbValue(imageUrl),
      photo_url: eventImageDbValue(imageUrl),
      event_type: spec.eventType || 'Meeting',
      description: spec.description,
      meeting_type: spec.online ? 'Online' : 'In person',
      city: spec.online ? null : geo.city || spec.city || '',
    };
    if (niches.length) patch.industries = niches;
    if (!spec.online) {
      if (geo.outcode) patch.outcode = geo.outcode;
      if (geo.lat != null) patch.latitude = geo.lat;
      if (geo.lng != null) patch.longitude = geo.lng;
      if (geo.regionSlug) patch.region_slug = geo.regionSlug;
      if (geo.addressLine1) patch.address = geo.addressLine1;
      if (geo.venue) patch.venue = geo.venue;
    }
    await sb.from('events').update(patch).eq('id', ev.id);
    await applyLinkOut(sb, ev.id, bookingFor(day), spec.priceLabel, sourceId(organiserId, day, spec.title));
  }
}

function groupBySeries(rows) {
  const map = new Map();
  for (const e of rows) {
    const key = String(e.Name || '').trim();
    if (!key) continue;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(e);
  }
  return map;
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY RUN');
  console.log('Fetching 4N Bubble events…');
  const rows = await fetchUpcoming();
  console.log('Upcoming public meetings:', rows.length);

  const series = groupBySeries(rows);
  let createdish = 0;

  for (const [name, list] of [...series.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    list.sort((a, b) => String(a.When).localeCompare(String(b.When)));
    const sample = list[0];
    const f2f = isFaceToFace(sample.MeetType, sample.place);
    const online = !f2f;
    const organiserId = f2f ? ORG_F2F : ORG_ONLINE;
    const place = sample.place || {};
    const addr = place.formatted_address || place.address?.address || '';
    const postcode = postcodeFromAddress(addr) || postcodeFromAddress(sample.location);
    const city = cityFromPlace(place, sample.location);
    const lat = place.address?.lat ?? null;
    const lng = place.address?.lng ?? null;
    const image = absUrl(sample.Image) || LOGO;
    const daySlugs = {};
    const occurrences = list.map((e) => {
      const day = String(e.When).slice(0, 10);
      daySlugs[day] = e.Slug;
      return {
        date: e.When,
        endDate: e['When-end'] || e.When,
      };
    });

    const spec = {
      title: titleForHub(name),
      titleMatch: titleMatch(name),
      description: expandSeo(sample),
      priceLabel: priceLabel(sample),
      bookingUrl: BOOK_BASE + String(sample.Slug || '').trim(),
      daySlugs,
      online,
      eventType: /speed/i.test(name) ? 'Speed Networking' : 'Meeting',
      venue: f2f ? place.name || '' : '',
      addressLine1: f2f ? String(addr).split(',')[0] || '' : '',
      city: f2f ? city : '',
      postcode: f2f ? postcode : '',
      lat,
      lng,
      industries: nichesFor(name, sample.Keywords, sample.MeetType),
    };

    createdish += occurrences.length;
    await upsertSeries(sb, organiserId, spec, occurrences, image);
  }

  console.log('\nDone. Occurrences considered:', createdish);
  if (!APPLY) console.log('Re-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
