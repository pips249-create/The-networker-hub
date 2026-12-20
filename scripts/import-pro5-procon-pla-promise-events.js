#!/usr/bin/env node
/**
 * Link Outs: Pro 5 (majors + recurring group dates), Procon Nottinghamshire,
 * Product-Led Alliance (UK), Promise for Business.
 *
 *   node scripts/import-pro5-procon-pla-promise-events.js
 *   node scripts/import-pro5-procon-pla-promise-events.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { createGroup } = require('../api/_lib/supabase-organiser');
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
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'pro5-procon-pla-promise';
const TODAY = '2026-12-11';
const PRO5_GROUPS = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'data', 'pro5-groups-next.json'), 'utf8')
);

const PRO5_IMAGE = 'https://www.pro5networking.co.uk/images/pro5/event-cavendish-1600.webp';
const PRO5_EVENTS_IMAGE = 'https://www.pro5networking.co.uk/images/pro5/events-hero-1600.webp';

/** slug → organiser display name (must match DB / create name) */
const PRO5_SLUG_ORG = {
  billericay: 'Pro 5 Networking Danbury',
  bradford: 'Pro 5 Networking Bradford',
  cheshire: 'Pro 5 Networking Cheshire',
  dartford: 'Pro 5 Networking Dartford',
  derby: 'Pro 5 Networking Derby',
  gainsborough: 'Pro 5 Networking Gainsborough',
  harrogate: 'Pro 5 Networking Harrogate',
  hartlepool: 'Pro 5 Networking Hartlepool',
  huddersfield: 'Pro 5 Networking Huddersfield',
  leeds: 'Pro 5 Networking Leeds',
  leicester: 'Pro 5 Networking Leicester',
  liverpool: 'Pro 5 Networking Liverpool',
  manchester: 'Pro 5 Networking Manchester',
  newbiggin: 'Pro 5 Networking Newbiggin',
  'north-lincolnshire': 'Pro 5 Networking North Lincolnshire',
  northants: 'Pro 5 Networking Northants',
  nottingham: 'Pro 5 Networking Nottingham',
  norwich: 'Pro 5 Networking Norwich',
  sheffield: 'Pro 5 Networking Sheffield',
  'sittingbourne-milton': 'Pro 5 Networking Sittingbourne & Milton',
  'south-manchester': 'Pro 5 Networking South Manchester',
  'the-essex': 'Pro 5 Networking The Essex',
  'weald-of-kent': 'Pro 5 Networking Weald of Kent',
  'west-lancashire': 'Pro 5 Networking West Lancashire',
  'west-midlands': 'Pro 5 Networking West Midlands',
  wirral: 'Pro 5 Networking Wirral',
  worksop: 'Pro 5 Networking', // Worksop series lives on national org
};

function cleanImage(url) {
  return eventImageDbValue(url) || null;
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

function membershipPriceLabel(membership) {
  const m = String(membership || '').match(/£\s*(\d+)/);
  if (!m) return 'Get tickets';
  return 'From £' + m[1] + ' + VAT / month';
}

function nthWeekdayOfMonth(year, monthIndex0, weekday, nth) {
  const dates = [];
  for (let d = 1; d <= 31; d++) {
    const dt = new Date(Date.UTC(year, monthIndex0, d));
    if (dt.getUTCMonth() !== monthIndex0) break;
    if (dt.getUTCDay() === weekday) dates.push(dt.toISOString().slice(0, 10));
  }
  if (nth === -1) return dates[dates.length - 1] || null;
  return dates[nth - 1] || null;
}

function generateNthWeekdays(nthList, weekday, fromYmd, untilYmd) {
  const out = [];
  const start = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(untilYmd + 'T12:00:00Z');
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth();
  while (true) {
    for (const nth of nthList) {
      const day = nthWeekdayOfMonth(y, m, weekday, nth);
      if (day && day >= fromYmd && day <= untilYmd) out.push(day);
    }
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
    if (new Date(Date.UTC(y, m, 1)) > end) break;
  }
  return [...new Set(out)].sort();
}

async function enrichGeo(spec) {
  if (/online/i.test(spec.eventFormat || '')) {
    return {
      venue: null,
      addressLine1: null,
      city: null,
      postcode: null,
      location: 'Online',
      outcode: null,
      lat: null,
      lng: null,
      regionSlug: null,
    };
  }
  const postcode = String(spec.postcode || '').trim();
  const venue = String(spec.venue || '').trim();
  const addressLine1 = String(spec.addressLine1 || '').trim();
  let city = String(spec.city || '').trim();
  let outcode = parseOutcode(postcode) || '';
  let lat = spec.lat != null ? Number(spec.lat) : null;
  let lng = spec.lng != null ? Number(spec.lng) : null;
  const derived = deriveLocationFields({ venue, addressLine1, city, postcode });
  if (postcode) {
    try {
      const geo = await geocodeUkPostcode(postcode);
      if (geo) {
        if (geo.latitude != null && lat == null) lat = geo.latitude;
        if (geo.longitude != null && lng == null) lng = geo.longitude;
        if (!city && geo.city) city = geo.city;
        if (!outcode && geo.outcode) outcode = geo.outcode;
      }
    } catch (_) {}
  }
  const locationLabel = derived.location || [venue, city, postcode].filter(Boolean).join(', ');
  const regionSlug =
    resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || '';
  return {
    venue,
    addressLine1,
    city,
    postcode,
    location: locationLabel,
    outcode,
    lat,
    lng,
    regionSlug,
  };
}

async function applyLinkOut(sb, eventId, bookingUrl, priceLabel, airtableId) {
  const { error } = await sb
    .from('events')
    .update({
      checkout_mode: CHECKOUT_LINK_OUT,
      external_booking_url: normalizeExternalBookingUrl(bookingUrl),
      external_price_label: normalizeExternalPriceLabel(priceLabel),
      ticket_sales_enabled: true,
      airtable_id: airtableId || null,
    })
    .eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
}

async function ensureOrganiser(sb, block) {
  const name = block.organiserName;
  let orgId = block.organiserId || null;
  if (!orgId) {
    const { data: existing } = await sb
      .from('organisers')
      .select('id, name')
      .ilike('name', name)
      .limit(8);
    const exact = (existing || []).find(
      (o) => String(o.name || '').toLowerCase() === name.toLowerCase()
    );
    orgId = (exact || (existing && existing[0]) || {}).id || null;
  }

  if (!APPLY) {
    console.log(orgId ? '  · org exists: ' + orgId : '  · would create: ' + name);
    return orgId || 'dry-run:new';
  }

  if (!orgId) {
    const org = await createGroup({
      name,
      website: block.website || null,
      description: block.description || null,
      contactEmail: block.email || null,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: normalizeEventNicheTags(block.industries || []),
      logoUrl: block.logoUrl || null,
    });
    orgId = org.id;
    console.log('  · created ' + orgId);
  } else {
    const patch = {
      listing_status: 'published',
      website: block.website || null,
      description: block.description || null,
    };
    if (block.email) {
      patch.email = block.email;
      patch.contact_email = block.email;
    }
    if (block.logoUrl) patch.photo_url = block.logoUrl;
    if (block.industries && block.industries.length) {
      patch.industries = normalizeEventNicheTags(block.industries);
    }
    const { error } = await sb.from('organisers').update(patch).eq('id', orgId);
    if (error) console.warn('  org patch failed', error.message);
    else console.log('  · organiser refreshed');
  }
  await assignUniqueOrganiserSlug(sb, orgId, name);
  return orgId;
}

async function publishOccurrences(sb, organiserId, spec, occurrences, imageUrl, recurrencePattern) {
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
      (plan.allDatesExist ? ' (listed)' : '')
  );

  if (plan.allDatesExist) {
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        await applyLinkOut(
          sb,
          row.id,
          spec.bookingUrl,
          spec.priceLabel,
          sourceId(organiserId, day, spec.title)
        );
        const patch = {
          image_url: eventImageDbValue(imageUrl),
          photo_url: eventImageDbValue(imageUrl),
          description: spec.description,
          event_type: spec.eventType || 'Meeting',
        };
        if (niches.length) patch.industries = niches;
        await sb.from('events').update(patch).eq('id', row.id);
      }
    }
    return;
  }

  if (!APPLY) {
    console.log(
      '    would publish × ' + (plan.isNewSeries ? occurrences.length : plan.missing.length)
    );
    return;
  }

  const geo = await enrichGeo(spec);
  const online = /online/i.test(spec.eventFormat || '');
  const seriesGroupId =
    plan.seriesGroupId ||
    resolveSeriesGroupId(null, occurrences.length + (plan.existingRows || []).length);
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: online ? 'Online' : 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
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
      location_label: geo.location || (online ? 'Online' : geo.city),
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: eventImageDbValue(imageUrl),
      photo_url: eventImageDbValue(imageUrl),
      event_type: spec.eventType || 'Meeting',
      description: spec.description,
      meeting_type: online ? 'Online' : 'In person',
    };
    if (recurrencePattern) patch.recurrence_pattern = recurrencePattern;
    if (niches.length) patch.industries = niches;
    if (online) {
      patch.city = null;
      patch.venue = null;
    } else {
      if (geo.city) patch.city = geo.city;
      if (geo.venue) patch.venue = geo.venue;
      if (geo.addressLine1) patch.address = geo.addressLine1;
      if (geo.postcode) patch.postcode = geo.postcode;
      if (geo.outcode) patch.outcode = geo.outcode;
      if (geo.regionSlug) patch.region_slug = geo.regionSlug;
      if (geo.lat != null) patch.latitude = geo.lat;
      if (geo.lng != null) patch.longitude = geo.lng;
    }
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(
      sb,
      ev.id,
      spec.bookingUrl,
      spec.priceLabel,
      sourceId(organiserId, day, spec.title)
    );
  }
  console.log('    published ' + events.length);
}

async function publishOne(sb, organiserId, spec) {
  if (spec.day < TODAY) {
    console.log('  · skip past: ' + spec.title + ' (' + spec.day + ')');
    return;
  }
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return;
  }
  const endDay = spec.endDay || spec.day;
  const occurrences = [
    {
      date: spec.day + 'T' + (spec.start || '09:00:00'),
      endDate: endDay + 'T' + (spec.end || '12:00:00'),
    },
  ];
  await publishOccurrences(sb, organiserId, spec, occurrences, imageUrl, null);
}

async function publishSeries(sb, organiserId, spec) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return;
  }
  const days = (spec.dates || []).filter((d) => d >= TODAY);
  if (!days.length) {
    console.log('  · skip (no upcoming dates): ' + spec.title);
    return;
  }
  const occurrences = days.map((day) => ({
    date: day + 'T' + (spec.start || '09:00:00'),
    endDate: day + 'T' + (spec.end || '11:00:00'),
  }));
  await publishOccurrences(sb, organiserId, spec, occurrences, imageUrl, spec.cadence || 'monthly');
}

function venueNameFrom(venueFull) {
  const v = String(venueFull || '').replace(/&amp;/g, '&').trim();
  return v.split(',')[0].trim() || v;
}

function cityFromVenue(venueFull, fallback) {
  const parts = String(venueFull || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    const maybe = parts[parts.length - 2];
    if (!/^[A-Z]{1,2}\d/.test(maybe)) return maybe;
  }
  return fallback || '';
}

async function fixPro5PairsDate(sb, organiserId) {
  // Site says Friday 2 July 2027; DB had 2 June 2027
  const { data: rows } = await sb
    .from('events')
    .select('id, starts_at, title')
    .eq('organiser_id', organiserId)
    .ilike('title', '%Pro 5 Pairs%')
    .gte('starts_at', '2027-01-01');
  for (const row of rows || []) {
    const day = String(row.starts_at || '').slice(0, 10);
    if (day === '2027-07-02') continue;
    console.log('  · fix Pairs date ' + day + ' → 2027-07-02');
    if (!APPLY) continue;
    await sb
      .from('events')
      .update({
        starts_at: '2027-07-02T09:00:00+00:00',
        ends_at: '2027-07-02T17:00:00+00:00',
      })
      .eq('id', row.id);
  }
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  // —— Pro 5 major fixtures ——
  console.log('\n== Pro 5 major fixtures ==');
  const pro5NationalId = await ensureOrganiser(sb, {
    organiserId: '02f81de9-866b-44d7-8e18-ef0d67054f6d',
    organiserName: 'Pro 5 Networking',
    industries: ['Sports & Golf'],
    website: 'https://www.pro5networking.co.uk/pro5-events',
    email: 'info@pro5networking.co.uk',
    description:
      "Pro 5 Networking — the UK's foremost golf business community for founders, directors and senior decision-makers.",
    logoUrl: 'https://www.pro5networking.co.uk/pro5-icon-512-v3.png',
  });
  await fixPro5PairsDate(sb, pro5NationalId);

  await publishOne(sb, pro5NationalId, {
    title: 'The first ever Pro 5 Winter Wander',
    titleMatch: 'The first ever Pro 5 Winter Wander',
    eventType: 'Meeting',
    day: '2027-02-26',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Southport & Ainsdale Golf Club',
    city: 'Southport',
    postcode: 'PR8 3LG',
    priceLabel: '£99 + VAT',
    bookingUrl: 'https://www.pro5networking.co.uk/register-interest/winter-wander-2027',
    imageUrl: PRO5_EVENTS_IMAGE,
    description:
      'Inaugural Pro 5 Winter Wander at Southport & Ainsdale Golf Club — bacon roll on arrival, 18 holes on a championship links, individual and team competitions. £99 + VAT.',
  });
  await publishOne(sb, pro5NationalId, {
    title: 'Pro 5 Pairs 2027',
    titleMatch: 'Pro 5 Pairs',
    eventType: 'Meeting',
    day: '2027-07-02',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Cavendish Golf Club',
    city: 'Buxton',
    postcode: 'SK17 6XF',
    priceLabel: '£99 + VAT',
    bookingUrl: 'https://www.pro5networking.co.uk/register-interest/pro5-pairs-2027',
    imageUrl: PRO5_IMAGE,
    description:
      'Pro 5 Pairs 2027 at Cavendish Golf Club (Alister MacKenzie design) — breakfast, 18 holes, pairings drawn on the day, food afterwards. £99 + VAT.',
  });
  await publishOne(sb, pro5NationalId, {
    title: 'Pro 5 Open 2027',
    titleMatch: 'Pro 5 Open 2027',
    eventType: 'Meeting',
    day: '2027-09-12',
    endDay: '2027-09-13',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Macdonald Hill Valley Hotel, Golf & Spa',
    city: 'Whitchurch',
    postcode: 'SY13 2AL',
    priceLabel: '£159 + VAT',
    bookingUrl: 'https://www.pro5networking.co.uk/register-interest/pro5-open-2027',
    imageUrl: PRO5_EVENTS_IMAGE,
    description:
      'Two-day Pro 5 Open 2027 at Macdonald Hill Valley — two rounds of championship golf, overnight BBEM, and Champion Golfer of the Year. £159 + VAT (40% deposit within 7 days).',
  });

  // —— Pro 5 recurring groups ——
  console.log('\n== Pro 5 recurring groups ==');
  for (const g of PRO5_GROUPS) {
    const orgName = PRO5_SLUG_ORG[g.slug];
    if (!orgName) {
      console.log('  · skip unmapped slug', g.slug);
      continue;
    }
    if (!g.dates || !g.dates.length) {
      console.log('  · skip (no timed dates):', g.slug, g.nextMeeting || '');
      continue;
    }
    console.log('\n-- ' + orgName + ' --');
    const orgId = await ensureOrganiser(sb, {
      organiserName: orgName,
      website: g.url,
      email: 'info@pro5networking.co.uk',
      description:
        "Pro 5 Networking — golf business networking for founders, directors and senior decision-makers. Visitors welcome.",
      logoUrl: 'https://www.pro5networking.co.uk/pro5-icon-512-v3.png',
      industries: ['Sports & Golf'],
    });
    const short = orgName.replace(/^Pro 5 Networking\s*/, '') || 'Worksop';
    // Prefer existing series title so we extend rather than fork
    let title = g.slug === 'worksop' ? 'Pro 5 Networking Worksop' : 'Pro 5 — ' + short;
    if (orgId && orgId !== 'dry-run:new') {
      const { data: prior } = await sb
        .from('events')
        .select('title, starts_at')
        .eq('organiser_id', orgId)
        .order('starts_at', { ascending: false })
        .limit(20);
      const hit = (prior || []).find((r) => {
        const t = String(r.title || '');
        if (/Winter Wander|Pairs 2027|Open 2027|on Tour/i.test(t)) return false;
        if (g.slug === 'worksop') return /Worksop/i.test(t);
        if (g.slug === 'billericay') return /Danbury/i.test(t);
        return new RegExp(short.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(t);
      });
      if (hit && hit.title) {
        title = String(hit.title).replace(/\s*\([^)]*\)\s*$/, '').trim();
      }
    }
    const titleMatch = title.slice(0, 40);
    const venueFull = g.venue || '';
    const venue = venueNameFrom(venueFull);
    const byStart = {};
    for (const d of g.dates) {
      if (d.day < TODAY) continue;
      if (!byStart[d.start]) byStart[d.start] = [];
      byStart[d.start].push(d.day);
    }
    for (const [start, days] of Object.entries(byStart)) {
      const endH = Math.min(Number(start.slice(0, 2)) + 3, 23);
      const end = String(endH).padStart(2, '0') + start.slice(2);
      await publishSeries(sb, orgId, {
        title,
        titleMatch,
        eventType: 'Meeting',
        dates: days,
        start,
        end,
        venue,
        city: cityFromVenue(venueFull, short),
        postcode: g.postcode || '',
        priceLabel: membershipPriceLabel(g.membership),
        bookingUrl: g.url,
        imageUrl: PRO5_IMAGE,
        cadence: 'monthly',
        description:
          'Pro 5 Networking ' +
          short +
          ' — monthly golf business networking. ' +
          (g.guest ? 'Guest visits ' + g.guest + '. ' : '') +
          (g.membership ? 'Membership ' + g.membership + '.' : ''),
      });
    }
  }

  // —— Procon Nottinghamshire ——
  console.log('\n== Procon Nottinghamshire ==');
  const proconId = await ensureOrganiser(sb, {
    organiserId: '5b41a20f-3e6f-4a2e-89f0-7c89da716318',
    organiserName: 'Procon Nottinghamshire',
    website: 'https://www.procon-nottinghamshire.co.uk/',
    email: 'info@procon-nottinghamshire.co.uk',
    description:
      'ProCon Nottinghamshire — networking and knowledge events for property and construction professionals across Nottinghamshire.',
    logoUrl: 'https://www.procon-nottinghamshire.co.uk/assets/icons/apple-touch-icon.png',
    industries: ['Property'],
  });
  await publishOne(sb, proconId, {
    title: 'Building Safety Act — Discussion and Case Studies',
    titleMatch: 'Building Safety Act',
    eventType: 'Meeting',
    day: '2027-01-28',
    start: '09:00:00',
    end: '12:00:00',
    venue: 'Holywell Park Conference Centre',
    addressLine1: 'Holywell Way, Loughborough University Science and Enterprise Park',
    city: 'Loughborough',
    postcode: 'LE11 3GR',
    priceLabel: '£45',
    bookingUrl:
      'https://www.procon-nottinghamshire.co.uk/events/event-building-safety-act-reality-and-case-studies',
    imageUrl: 'https://www.procon-nottinghamshire.co.uk/assets/icons/apple-touch-icon-144-precomposed.png',
    industries: ['Property'],
    description:
      'ProCon Nottinghamshire panel on the Building Safety Act — presentations, case studies and networking (9:00 arrival & breakfast; 9:30–12:00). Non-member guest £45.',
  });

  // —— Product-Led Alliance (UK) ——
  console.log('\n== Product-Led Alliance (UK) ==');
  const plaId = await ensureOrganiser(sb, {
    organiserId: '60238ae5-16c0-4274-905c-0d54d6d2bde6',
    organiserName: 'Product-Led Alliance',
    website: 'https://www.productledalliance.com/events/',
    email: 'support@pmmalliance.com',
    description:
      'Product-Led Alliance — global community of product leaders, with summits and festivals for product, product ops and CPO audiences.',
    logoUrl:
      'https://storage.ghost.io/c/06/40/064053a7-301f-45ab-974f-9f6baeaffcc5/content/images/size/w1200/2024/08/PLA_Meta_Images_--1--1.png',
    industries: ['Tech'],
  });
  const plaUk = [
    {
      title: 'Product-Led Festival London',
      titleMatch: 'Product-Led Festival London',
      day: '2027-06-16',
      start: '09:00:00',
      end: '18:00:00',
      priceLabel: 'From £350',
      bookingUrl: 'https://world.productledalliance.com/location/londonjune/register',
      imageUrl:
        'https://assetsacara.com/production/organizations/628726c0645e9fcb6e3fee28/1771862168758-META-PLEDFestival.webp',
      description:
        'Product-Led Festival London — a day of product-led growth talks and networking for product leaders.',
    },
    {
      title: 'Chief Product Officer Summit London',
      titleMatch: 'Chief Product Officer Summit London',
      day: '2027-11-30',
      start: '09:00:00',
      end: '18:00:00',
      priceLabel: 'From £400',
      bookingUrl: 'https://world.productledalliance.com/location/cpolondon/register',
      imageUrl:
        'https://assetsacara.com/production/organizations/628726c0645e9fcb6e3fee28/1734543068298-CPO-Summit-Meta-2025-7.webp',
      description:
        'Chief Product Officer Summit London — for C-suite, VP and senior director product leaders.',
    },
    {
      title: 'Product-Led Summit London',
      titleMatch: 'Product-Led Summit London',
      day: '2027-12-01',
      endDay: '2027-12-02',
      start: '09:00:00',
      end: '18:00:00',
      venue: 'InterContinental London - The O2',
      city: 'London',
      postcode: 'SE10 0AG',
      priceLabel: 'From £650',
      bookingUrl: 'https://world.productledalliance.com/location/london/register',
      imageUrl:
        'https://assetsacara.com/production/organizations/628726c0645e9fcb6e3fee28/1734533419769-PL-Summit-Meta-2025-18.webp',
      description:
        'Product-Led Summit London at InterContinental London – The O2 — two days of product-led growth content and networking.',
    },
    {
      title: 'Product Operations Summit London',
      titleMatch: 'Product Operations Summit London',
      day: '2027-12-01',
      endDay: '2027-12-02',
      start: '09:00:00',
      end: '18:00:00',
      venue: 'InterContinental London - The O2',
      city: 'London',
      postcode: 'SE10 0AG',
      priceLabel: 'From £650',
      bookingUrl: 'https://world.productledalliance.com/location/popslondon/register',
      imageUrl:
        'https://assetsacara.com/production/organizations/628726c0645e9fcb6e3fee28/1784726974697-META-ProductOperationsSummit.webp',
      description:
        'Product Operations Summit London at InterContinental London – The O2 — for product operations and product leadership teams.',
    },
  ];
  for (const ev of plaUk) {
    await publishOne(sb, plaId, {
      ...ev,
      eventType: 'Conference',
      eventFormat: 'In person',
      city: ev.city || 'London',
      industries: ['Tech'],
    });
  }

  // —— Promise for Business ——
  console.log('\n== Promise for Business ==');
  const promiseId = await ensureOrganiser(sb, {
    organiserId: '15194ca0-4670-4ecb-b98d-f4fccf1c8bd4',
    organiserName: 'Promise for Business',
    website: 'https://www.promiseforbusiness.co.uk/meet',
    email: 'mail@richardpavey.co.uk',
    description:
      'Promise for Business — a supportive member-owned business group in Leith, Edinburgh, meeting twice monthly for referrals, advice and breakfast networking.',
    logoUrl:
      'https://www.promiseforbusiness.co.uk/application/files/5715/4989/6791/promise-retinal-logo.png',
  });
  const promiseDates = generateNthWeekdays([1, 3], 4, '2026-12-11', '2027-03-31');
  await publishSeries(sb, promiseId, {
    title: 'Promise for Business — Leith Breakfast Meeting',
    titleMatch: 'Promise for Business — Leith',
    eventType: 'Meeting',
    dates: promiseDates,
    start: '07:00:00',
    end: '08:30:00',
    venue: 'Mitchell House',
    addressLine1: '5 Mitchell Street',
    city: 'Edinburgh',
    postcode: 'EH6 7BG',
    priceLabel: 'Get tickets',
    bookingUrl: 'https://www.promiseforbusiness.co.uk/meet',
    imageUrl:
      'https://www.promiseforbusiness.co.uk/application/files/5715/4989/6791/promise-retinal-logo.png',
    cadence: 'Series',
    description:
      'Promise for Business meets on the first and third Thursday of each month, 7:00–8:30am at Mitchell House, Leith — continental breakfast, hot rolls, and structured referral networking. Call 07810 647308 or email mail@richardpavey.co.uk to visit.',
  });

  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
