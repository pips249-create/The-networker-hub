#!/usr/bin/env node
/**
 * Link Outs: Polyspiral, POP Connect (all groups), Power of Women, POWERful Women, PPN hubs.
 *
 *   node scripts/import-polyspiral-pop-pow-ppn-events.js
 *   node scripts/import-polyspiral-pop-pow-ppn-events.js --apply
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
const SOURCE_PREFIX = 'poly-pop-pow-ppn';
const TODAY = '2026-12-11';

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

function parseUsDate(mmddyyyy, timeStr) {
  const [mm, dd, yyyy] = mmddyyyy.split('/').map(Number);
  const m = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})\s*(am|pm)$/i);
  let h = Number(m[1]);
  const min = Number(m[2]);
  const ap = m[3].toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  const day = `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  const start = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:00`;
  const endH = Math.min(h + 3, 23);
  const end = `${String(endH).padStart(2, '0')}:${String(min).padStart(2, '0')}:00`;
  return { day, start, end };
}

function nthWeekdayOfMonth(year, monthIndex0, weekday, nth) {
  // weekday: 0=Sun..6=Sat; nth: 1..4 or -1 for last
  const dates = [];
  for (let d = 1; d <= 31; d++) {
    const dt = new Date(Date.UTC(year, monthIndex0, d));
    if (dt.getUTCMonth() !== monthIndex0) break;
    if (dt.getUTCDay() === weekday) dates.push(dt.toISOString().slice(0, 10));
  }
  if (nth === -1) return dates[dates.length - 1] || null;
  return dates[nth - 1] || null;
}

function weekdayIndex(name) {
  const map = {
    sunday: 0,
    monday: 1,
    tuesday: 2,
    wednesday: 3,
    thursday: 4,
    friday: 5,
    saturday: 6,
  };
  return map[String(name || '').toLowerCase()];
}

function generateMonthlyDates(rule, fromYmd, untilYmd) {
  // rule: { nth: 1|2|3|4|-1, weekday: 'Thursday' }
  const out = [];
  const start = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(untilYmd + 'T12:00:00Z');
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth();
  const wd = weekdayIndex(rule.weekday);
  while (true) {
    const day = nthWeekdayOfMonth(y, m, wd, rule.nth);
    if (day && day >= fromYmd && day <= untilYmd) out.push(day);
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
    if (new Date(Date.UTC(y, m, 1)) > end) break;
  }
  return out;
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
      .select('id, name, website, photo_url')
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
        await sb
          .from('events')
          .update({
            image_url: eventImageDbValue(imageUrl),
            photo_url: eventImageDbValue(imageUrl),
            description: spec.description,
            event_type: spec.eventType || 'Meeting',
            industries: niches.length ? niches : undefined,
          })
          .eq('id', row.id);
      }
    }
    return;
  }

  if (!APPLY) {
    console.log('    would publish × ' + (plan.isNewSeries ? occurrences.length : plan.missing.length));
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
  const occurrences = [
    {
      date: spec.day + 'T' + (spec.start || '09:00:00'),
      endDate: spec.day + 'T' + (spec.end || '12:00:00'),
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

/** Known PPN chapter organisers + calendar next dates */
const PPN_HUBS = [
  {
    hub: 'Blackfriars',
    organiserName: 'PPN (Progressive Property Network) - Blackfriars London',
    organiserId: '38ef8f01-5249-49f4-97ef-42d794d15dc0',
    email: 'blackfriars@progressivepropertynetwork.co.uk',
    date: '01/26/2027',
    time: '6:30pm',
    venue: 'Farringdon Tap',
    addressLine1: '41 Farringdon Street',
    city: 'London',
    postcode: 'EC4A 4AN',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-blackfriars/',
    lat: 51.517876682807966,
    lng: -0.10464516931580273,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2026/02/Godfrey-Morgan-1.png',
  },
  {
    hub: 'Bournemouth',
    organiserName: 'PPN (Progressive Property Network) - Bournemouth',
    organiserId: '58e44d2c-5443-4004-a417-4f6700710cfd',
    email: 'leighashbee@progressivepropertynetwork.co.uk',
    date: '01/13/2027',
    time: '7:00pm',
    city: 'Bournemouth',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-bournemouth/',
    lat: 50.720593146323765,
    lng: -1.8596486772528837,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2022/10/Leigh_Host.png',
  },
  {
    hub: 'Brentwood',
    organiserName: 'PPN (Progressive Property Network) - Brentwood',
    organiserId: '4d14b5ce-24f3-4da6-a981-fd083e1d6f05',
    email: 'brentwood@progressivepropertynetwork.co.uk',
    date: '01/27/2027',
    time: '6:30pm',
    city: 'Brentwood',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-brentwood/',
    lat: 51.60722232609014,
    lng: 0.24932164602629592,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2026/04/Sharon-and-Alex-2.png',
  },
  {
    hub: 'Cambridge',
    organiserName: 'PPN (Progressive Property Network) - Cambridge',
    email: 'cambridge@progressivepropertynetwork.co.uk',
    date: '01/12/2027',
    time: '6:30pm',
    venue: 'Girton Golf Club',
    addressLine1: 'Dodford Lane, Girton',
    city: 'Cambridge',
    postcode: 'CB3 0QE',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-cambridge/',
    lat: 52.24524423490814,
    lng: 0.07621184657901348,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2026/04/Endre-Czirbesz-1.jpg',
  },
  {
    hub: 'Colchester',
    organiserName: 'PPN (Progressive Property Network) - Colchester',
    email: 'colchester@progressivepropertynetwork.co.uk',
    date: '01/06/2027',
    time: '6:30pm',
    city: 'Colchester',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-colchester/',
    lat: 51.8987276137776,
    lng: 0.8665693383521029,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2026/05/Elizabeth-Archer-1.png',
  },
  {
    hub: 'Crawley',
    organiserName: 'PPN (Progressive Property Network) - Crawley',
    email: 'crawley@progressivepropertynetwork.co.uk',
    date: '01/06/2027',
    time: '6:30pm',
    city: 'Crawley',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-crawley/',
    lat: 51.16840943579031,
    lng: -0.1808104890314689,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2025/08/Barry-Forsyth-1.png',
  },
  {
    hub: 'Gloucester',
    organiserName: 'PPN (Progressive Property Network) - Gloucester',
    email: 'gloucester@progressivepropertynetwork.co.uk',
    date: '12/16/2026',
    time: '6:30pm',
    venue: 'Patch Gloucester',
    addressLine1: '5-7 Cathedral Walk',
    city: 'Gloucester',
    postcode: 'GL1 2EZ',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-gloucester/',
    lat: 51.8655,
    lng: -2.241222,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2025/09/Shaun-Keevil-1.png',
  },
  {
    hub: 'Harrow & Watford',
    organiserName: 'PPN (Progressive Property Network) - Harrow & Watford',
    email: 'harrow@progressivepropertynetwork.co.uk',
    date: '01/07/2027',
    time: '6:30pm',
    city: 'Harrow',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-harrow-watford/',
    lat: 51.60656012638395,
    lng: -0.30070844298523486,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2026/02/Vikesh.png',
  },
  {
    hub: 'Ipswich',
    organiserName: 'PPN (Progressive Property Network) - Ipswich',
    organiserId: '61b058d1-8d7d-43f2-a329-f3e50fd8c779',
    email: 'ipswich@progressivepropertynetwork.co.uk',
    date: '12/14/2026',
    time: '6:30pm',
    venue: 'Holiday Inn Ipswich',
    addressLine1: 'The Havens 2, Ransomes Industrial Estate',
    city: 'Ipswich',
    postcode: 'IP3 9SJ',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-ipswich/',
    lat: 52.026910381878984,
    lng: 1.209360185192547,
    imageUrl:
      'https://progressivepropertynetwork.co.uk/wp-content/uploads/2020/11/halstead-Ottley-Ipswich-1-e1606826020840.jpg',
  },
  {
    hub: 'Leamington Spa',
    organiserName: 'PPN (Progressive Property Network) - Leamington Spa',
    organiserId: '03eb21b9-03c9-4b80-bda2-014d0c793d09',
    email: 'leamington@progressivepropertynetwork.co.uk',
    date: '01/20/2027',
    time: '6:30pm',
    city: 'Leamington Spa',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-leamington-spa/',
    lat: 52.26378762638657,
    lng: -1.5223686454942318,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2022/10/Paul-Wells.png',
  },
  {
    hub: 'Leeds',
    organiserName: 'PPN (Progressive Property Network) - Leeds',
    organiserId: 'ff4f82ab-ae0f-4245-b9af-c202e9f3a031',
    email: 'leeds@progressivepropertynetwork.co.uk',
    date: '01/12/2027',
    time: '6:30pm',
    venue: 'Hilton Hotel',
    addressLine1: 'Neville Street',
    city: 'Leeds',
    postcode: 'LS1 4BX',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-leeds/',
    lat: 53.794546890873285,
    lng: -1.5470893587807855,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2026/03/Untitled-120-x-120-px-3.png',
  },
  {
    hub: 'Lincoln',
    organiserName: 'PPN (Progressive Property Network) - Lincoln',
    email: 'lincoln@progressivepropertynetwork.co.uk',
    date: '12/14/2026',
    time: '7:00pm',
    eventFormat: 'Online',
    city: 'Lincoln',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-lincoln/',
    lat: 53.179495677303535,
    lng: -0.624625322747116,
    imageUrl:
      'https://progressivepropertynetwork.co.uk/wp-content/uploads/2024/07/DAVID-OLIVEIRA-2-WHITE-BG-1-2-1.png',
  },
  {
    hub: 'Luton',
    organiserName: 'PPN (Progressive Property Network) - Luton',
    email: 'luton@progressivepropertynetwork.co.uk',
    date: '01/26/2027',
    time: '6:30pm',
    city: 'Luton',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-luton/',
    lat: 51.87253589572038,
    lng: -0.399096322747116,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2024/07/Stanford-PPN-Luton1.png',
  },
  {
    hub: 'South Manchester',
    organiserName: 'PPN (Progressive Property Network) - South Manchester',
    organiserId: '55e8a130-73af-4ab4-b443-cca852af6dc0',
    email: 'mikechadwick@progressivepropertynetwork.co.uk',
    date: '12/10/2026',
    time: '6:30pm',
    venue: 'Pinewood on Wilmslow',
    addressLine1: 'Wilmslow Road, Handforth',
    city: 'Wilmslow',
    postcode: 'SK9 3LF',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-south-manchester/',
    lat: 53.35404968918469,
    lng: -2.216531203701863,
    imageUrl:
      'https://progressivepropertynetwork.co.uk/wp-content/uploads/2020/11/South-Manchester-Mike-Chadwick-e1606823491716.jpg',
  },
  {
    hub: 'Nottingham',
    organiserName: 'PPN (Progressive Property Network) - Nottingham',
    email: 'nottingham@progressivepropertynetwork.co.uk',
    date: '12/10/2026',
    time: '6:30pm',
    city: 'Nottingham',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-nottingham/',
    lat: 52.94600798853991,
    lng: -1.164445830686779,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2025/01/Damian-Mullan-1.png',
  },
  {
    hub: 'Oxford',
    organiserName: 'PPN (Progressive Property Network) - Oxford',
    organiserId: '0d132b54-37d7-48d2-a30b-f5f013a2483e',
    email: 'oxford@progressivepropertynetwork.co.uk',
    date: '12/10/2026',
    time: '6:30pm',
    venue: 'Mercure Thame Lambert Hotel',
    addressLine1: 'London Road, Aston Rowant',
    city: 'Thame',
    postcode: 'OX49 5SQ',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-oxford/',
    lat: 51.678751322893035,
    lng: -0.954966677252884,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2023/06/Sophia-Botchway-1.png',
  },
  {
    hub: 'Sheffield',
    organiserName: 'PPN (Progressive Property Network) - Sheffield',
    organiserId: '7dfee8b7-4884-4500-893b-7115bb1ca77b',
    email: 'sheffield@progressivepropertynetwork.co.uk',
    date: '01/06/2027',
    time: '6:30pm',
    city: 'Sheffield',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-sheffield/',
    lat: 53.394429415852024,
    lng: -1.3737363061195729,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2026/02/cropped_image-1.png',
  },
  {
    hub: 'Stratford International',
    organiserName: 'PPN (Progressive Property Network) - Stratford London',
    organiserId: '7cebc074-68b1-4bd9-8a00-32c9100b9612',
    email: 'stratford@progressivepropertynetwork.co.uk',
    date: '01/12/2027',
    time: '6:30pm',
    city: 'London',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-stratford/',
    lat: 51.54368232097746,
    lng: -0.0006788465661049887,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2021/03/Motiul-Islam_2.jpg',
  },
  {
    hub: 'Warrington',
    organiserName: 'PPN (Progressive Property Network) - Warrington',
    email: 'warrington@progressivepropertynetwork.co.uk',
    date: '12/15/2026',
    time: '7:00pm',
    city: 'Warrington',
    eventUrl: 'https://progressivepropertynetwork.co.uk/event-warrington/',
    lat: 53.35475066857496,
    lng: -2.5776678465661043,
    imageUrl: 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2025/06/Matthew-Jennings-1.png',
  },
];

const POP_GROUPS = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'data', 'pop-connect-groups-raw.json'), 'utf8')
).filter((g) => g.nth != null && g.weekday);

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  // —— Polyspiral ——
  console.log('\n== Polyspiral Events ==');
  const polyId = await ensureOrganiser(sb, {
    organiserId: '40a7004a-18fe-48e3-915d-762b0001ddb9',
    organiserName: 'Polyspiral Events',
    website: 'https://polyspiral.com/',
    email: 'abbie@polyspiral.com',
    description:
      'Polyspiral — multi-award-winning website design, SEO and hosting company in Sudbury, Suffolk, running practical online workshops for business owners.',
    logoUrl: 'https://polyspiral.com/wp-content/uploads/loginLoog-01-e1681466231974.jpg',
  });
  await publishOne(sb, polyId, {
    title: 'Where to start with a website — January 2027',
    titleMatch: 'Where to start with a website',
    eventType: 'Meeting',
    eventFormat: 'Online',
    day: '2027-01-14',
    start: '10:30:00',
    end: '11:30:00',
    priceLabel: 'Free',
    bookingUrl: 'https://polyspiral.com/event/where-to-start-with-a-website-january-2027/',
    imageUrl: 'https://polyspiral.com/wp-content/uploads/where-to-start-with-a-website-ad-01-1-scaled.jpg',
    description:
      'Free online session with Polyspiral on where to start with a business website — platforms, what to include, and how to decide between DIY and hiring a professional. Led by a web designer with 28+ years’ experience.',
  });
  await publishOne(sb, polyId, {
    title: 'Finally Get Your Business Online: 4 Weeks, Start to Finish',
    titleMatch: 'Finally Get Your Business Online',
    eventType: 'Meeting',
    eventFormat: 'Online',
    day: '2027-02-04',
    start: '10:30:00',
    end: '12:00:00',
    priceLabel: '£275',
    bookingUrl:
      'https://polyspiral.com/event/finally-get-your-business-online-4-weeks-start-to-finish-november-2026-2/',
    imageUrl: 'https://polyspiral.com/wp-content/uploads/course-image-feb.jpg',
    description:
      'Four-week online WordPress website course from Polyspiral — build your business site from scratch in small, supportive sessions. £275.',
  });

  // —— POP Connect ——
  console.log('\n== POP Connect ==');
  const popId = await ensureOrganiser(sb, {
    organiserId: 'ff736a89-fdd3-49bd-a006-d459b4fcbc1b',
    organiserName: 'POP Connect',
    website: 'https://www.popconnect.net/',
    email: 'katherine@popconnect.net',
    description:
      'POP Connect networking groups across Essex, Hertfordshire and London borders — structured monthly meetings for business owners, plus ProTrade groups for trades.',
    logoUrl:
      'https://www.popconnect.net/wp-content/uploads/sites/11/2020/07/pop-connect-mixed-networking-blue.jpg',
  });
  const popImage =
    'https://www.popconnect.net/wp-content/uploads/sites/11/2020/07/pop-connect-mixed-networking-blue.jpg';
  console.log('  · POP groups:', POP_GROUPS.length);
  for (const g of POP_GROUPS) {
    const displayName = String(g.name || g.slug)
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\b\w/g, (c) => c.toUpperCase());
    const venueFull = String(g.venue || '').replace(/&amp;/g, '&').trim();
    const venueName = venueFull.split(',')[0].trim() || displayName;
    const addressLine1 = venueFull.includes(',')
      ? venueFull.split(',').slice(1).join(',').replace(/\b[A-Z]{1,2}\d{1,2}[A-Z]?\s*\d[A-Z]{2}\b/, '').trim().replace(/,\s*$/, '')
      : '';
    const dates = generateMonthlyDates(
      { nth: g.nth, weekday: g.weekday },
      '2026-12-11',
      '2027-03-31'
    );
    await publishSeries(sb, popId, {
      title: 'POP Connect — ' + displayName,
      titleMatch: 'POP Connect — ' + displayName,
      eventType: 'Meeting',
      eventFormat: 'In person',
      dates,
      start: g.start || '11:00:00',
      end: g.end || '13:00:00',
      venue: venueName,
      addressLine1,
      city: String(g.city || displayName)
        .replace(/\s*\/\s*.*$/, '')
        .replace(/\s+ProTrade.*$/i, '')
        .replace(/\s+Wellness.*$/i, '')
        .trim(),
      postcode: String(g.postcode || '').replace(/\s+/g, ' ').trim(),
      priceLabel: 'Get tickets',
      bookingUrl: g.url || 'https://www.popconnect.net/pop_groups/' + g.slug + '/',
      imageUrl: popImage,
      cadence: 'monthly',
      description:
        'POP Connect ' +
        displayName +
        ' networking meeting — structured business networking (' +
        (g.when || 'monthly') +
        '). Contact Katherine Pop (katherine@popconnect.net) to visit as a guest.',
    });
  }

  // —— Power of Women ——
  console.log('\n== Power of Women ==');
  const powId = await ensureOrganiser(sb, {
    organiserId: 'c1320ec0-1f92-4f94-82f6-4259df324a9c',
    organiserName: 'Power of Women',
    website: 'https://powerofwomen.org.uk/',
    email: 'hello@powerofwomen.org.uk',
    description:
      'Power of Women CIC — bringing together inspiring women committed to supporting one another and opening doors, through networking, workshops and community events in the North East.',
    logoUrl: 'https://powerofwomen.org.uk/svg/pow_logo.svg',
    industries: ['Women only'],
  });
  await publishOne(sb, powId, {
    title: "PoW 'Next Gen' Young Professionals Social",
    titleMatch: "PoW 'Next Gen'",
    eventType: 'Meeting',
    eventFormat: 'In person',
    day: '2027-01-13',
    start: '17:00:00',
    end: '19:00:00',
    venue: 'Kip and Nook',
    addressLine1: 'Pinkney Carr Farm',
    city: 'Darlington',
    postcode: 'DL2 2RD',
    priceLabel: 'From £6',
    bookingUrl: 'https://powerofwomen.org.uk/events',
    imageUrl: 'https://cdn.evbuc.com/images/1199339939/715703679053/1/original.20261207-155343',
    industries: ['Women only'],
    description:
      "PoW Next Gen Young Professionals Social at Kip & Nook — for women aged 30 and under. Pizza, drinks, games and connections (ticket includes pizza and first drink).",
  });
  await publishOne(sb, powId, {
    title: 'What a Year that was! Quiz of 2026',
    titleMatch: 'What a Year that was',
    eventType: 'Meeting',
    eventFormat: 'In person',
    day: '2027-01-20',
    start: '18:00:00',
    end: '20:00:00',
    venue: 'Pitch! Sports Bar',
    addressLine1: 'Wilson Street',
    city: 'Middlesbrough',
    postcode: 'TS1 1RY',
    priceLabel: 'From £32',
    bookingUrl: 'https://powerofwomen.org.uk/events',
    imageUrl: 'https://cdn.evbuc.com/images/1196172163/715703679053/1/original.20261020-100004',
    industries: ['Women only'],
    description:
      'Power of Women quiz night looking back on 2026 — networking and fun at Pitch! Sports Bar, Middlesbrough.',
  });

  // —— POWERful Women ——
  console.log('\n== POWERful Women ==');
  const pfwId = await ensureOrganiser(sb, {
    organiserId: '8d708bc7-9290-43d5-97f2-eae87e7d12b2',
    organiserName: 'POWERful Women',
    website: 'https://powerfulwomen.org.uk/',
    email: 'info@powerfulwomen.org.uk',
    description:
      'POWERful Women — advancing gender diversity and women’s progress in the UK energy sector through conferences, breakfasts and leadership networks.',
    logoUrl: 'https://powerfulwomen.org.uk/__data/assets/image/0003/1729011/events-hero.jpeg',
    industries: ['Women only'],
  });
  await publishOne(sb, pfwId, {
    title: 'POWERful Women Breakfast — 14 January 2027',
    titleMatch: 'POWERful Women Breakfast — 14 January',
    eventType: 'Meeting',
    eventFormat: 'Online',
    day: '2027-01-14',
    start: '08:30:00',
    end: '10:00:00',
    priceLabel: 'Get tickets',
    bookingUrl: 'https://powerfulwomen.org.uk/events',
    imageUrl: 'https://powerfulwomen.org.uk/__data/assets/image/0003/1729011/events-hero.jpeg',
    industries: ['Women only'],
    description:
      'POWERful Women online breakfast (8:30–10:00 GMT) for women in the energy sector — small interactive mentoring-style session. See powerfulwomen.org.uk/events for the latest host and how to apply.',
  });

  // —— PPN all hubs ——
  console.log('\n== PPN hubs ==');
  const ppnLogo = 'https://progressivepropertynetwork.co.uk/wp-content/uploads/2026/11/ppn-logo-white-text.png';
  for (const hub of PPN_HUBS) {
    console.log('\n-- ' + hub.hub + ' --');
    const orgId = await ensureOrganiser(sb, {
      organiserId: hub.organiserId || null,
      organiserName: hub.organiserName,
      website: hub.eventUrl,
      email: hub.email,
      description:
        'Progressive Property Network (' +
        hub.hub +
        ') — monthly property investor networking. Learn what’s working, meet partners and grow your portfolio.',
      logoUrl: hub.imageUrl || ppnLogo,
      industries: ['Property'],
    });
    const { day, start, end } = parseUsDate(hub.date, hub.time);
    await publishOne(sb, orgId, {
      title: 'PPN ' + hub.hub + ' Property Networking',
      titleMatch: 'PPN ' + hub.hub,
      eventType: 'Meeting',
      eventFormat: hub.eventFormat || 'In person',
      day,
      start,
      end,
      venue: hub.venue || '',
      addressLine1: hub.addressLine1 || '',
      city: hub.city || hub.hub,
      postcode: hub.postcode || '',
      lat: hub.lat,
      lng: hub.lng,
      priceLabel: 'Get tickets',
      bookingUrl: hub.eventUrl,
      imageUrl: hub.imageUrl || ppnLogo,
      industries: ['Property'],
      description:
        'Progressive Property Network ' +
        hub.hub +
        ' — monthly meetup for property investors and aspiring investors. Arrive early for networking; hear what’s working now and meet potential partners.',
    });
  }

  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
