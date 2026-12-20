#!/usr/bin/env node
/**
 * Link Out imports:
 *  - The Trouble Club — Networking Breakfast: Burn The New Year Playbook (Women only)
 *  - The Universe Cafe — recurring Manchester / online series + 100 women (Women only)
 *  - The West End Business Connect — Thursday mornings mailto Link Out
 *  - Thirsty Thursdays — Stokesley The Mill dates 2027
 *
 *   node scripts/import-trouble-universe-westend-thirsty.js
 *   node scripts/import-trouble-universe-westend-thirsty.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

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
const SOURCE_PREFIX = 'wave-t-u-w-thirsty-dec15';
const TODAY = '2026-12-15';

const ORGS = {
  trouble: '7345bd44-3066-4721-ac50-6a9e5ff5f390',
  universe: '8b7e6fb5-ada8-4e29-8a7a-f263a2859f34',
  westend: '0cfb9665-6a36-47dc-82c8-784af003a5c9',
  thirsty: '28b1eeb7-ea68-47ce-a4d8-aa1dfe89a365',
};

const TROUBLE_IMAGE =
  'https://troubleclub.pazaz.studio/assets/46cace10-70af-41e0-bb00-63e13088d150?format=webp&width=1200&height=630&fit=cover';
const UNIVERSE_IMAGE =
  'https://files.leadconnectorhq.com/file/6b0838b921cb268fe0340dc9/in-person-networking.jpg';
const WESTEND_IMAGE =
  'https://static.wixstatic.com/media/ee1953_be61028b2178425bbf3f0491aea1a23f~mv2.png/v1/fill/w_600,h_600,al_c,q_85,usm_0.66_1.00_0.01,enc_avif,quality_auto/TWEBC%20Logo%20Square%20Ratio%20Resize.png';
const THIRSTY_IMAGE =
  'https://uztgzbjrmjbonfniyqcu.supabase.co/storage/v1/object/public/organiser-assets/organisers/28b1eeb7-ea68-47ce-a4d8-aa1dfe89a365/1797327706012-piqwkk5z.png';

const UNIVERSE_EVENTS_URL = 'https://www.theuniversecafe.co.uk/events';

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

function occ(day, start, end) {
  return { date: day + 'T' + start, endDate: day + 'T' + end };
}

/** nth weekday in month: weekday 0=Sun..6=Sat, n=1..4 */
function nthWeekdayOfMonth(year, month, weekday, n) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const delta = (weekday - first.getUTCDay() + 7) % 7;
  const day = 1 + delta + (n - 1) * 7;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function monthPairs(fromY, fromM, toY, toM) {
  const out = [];
  let y = fromY;
  let m = fromM;
  while (y < toY || (y === toY && m <= toM)) {
    out.push([y, m]);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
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
  if (!occurrences.length) return { created: 0, existing: plan.already?.length || 0 };

  if (plan.allDatesExist) {
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        if (spec.bookingUrl) {
          await applyLinkOut(
            sb,
            row.id,
            spec.bookingUrl,
            spec.priceLabel,
            sourceId(organiserId, day, spec.title)
          );
        }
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
    return { created: 0, existing: occurrences.length };
  }

  if (!APPLY) {
    console.log('    would publish × ' + (plan.isNewSeries ? occurrences.length : plan.missing.length));
    return { created: plan.missing.length, existing: 0 };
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
      patch.postcode = null;
      patch.location_label = 'Online';
    } else {
      if (geo.outcode) patch.outcode = geo.outcode;
      if (geo.lat != null) patch.latitude = geo.lat;
      if (geo.lng != null) patch.longitude = geo.lng;
      if (geo.regionSlug) patch.region_slug = geo.regionSlug;
      if (geo.addressLine1) patch.address = geo.addressLine1;
    }
    await sb.from('events').update(patch).eq('id', ev.id);
    if (spec.bookingUrl) {
      await applyLinkOut(
        sb,
        ev.id,
        spec.bookingUrl,
        spec.priceLabel,
        sourceId(organiserId, day, spec.title)
      );
    }
  }
  return { created: events.length, existing: 0 };
}

async function refreshOrg(sb, id, patch) {
  if (!APPLY) {
    console.log('  · would refresh org', id);
    return;
  }
  const { error } = await sb.from('organisers').update(patch).eq('id', id);
  if (error) console.warn('  org patch', error.message);
  else console.log('  · organiser refreshed');
}

async function importTrouble(sb) {
  console.log('\n== The Trouble Club ==');
  await refreshOrg(sb, ORGS.trouble, {
    listing_status: 'published',
    website: 'https://thetroubleclub.com/',
    email: 'members@thetroubleclub.com',
    contact_email: 'members@thetroubleclub.com',
    industries: normalizeEventNicheTags(['Women only']),
    description:
      'The Trouble Club showcases brilliant women on stage and off — talks, networking breakfasts and a community of curious, thoughtful women in London.',
    photo_url: 'https://thetroubleclub.com/_vercel/image?url=%2Fimg%2Ftrouble-logo.svg&w=1536&q=100',
  });

  const desc =
    "Networking Breakfast: Burn The New Year Playbook at The Loft — The Ivy, Covent Garden. A Trouble Club morning for women ready to ditch impossible January checklists and start the year with a clear head. Breakfast, prompt-based exercises, networking and an opt-in attendee list with LinkedIn profiles. Wednesday 13 January 2027, 8:30–10:00am. Live tickets: Unlimited members £1, Core members £40, non-members £59. Book via The Trouble Club. Search for Trouble Club breakfast London, Ivy Loft women’s networking or Burn The New Year Playbook.";

  await publishOccurrences(
    sb,
    ORGS.trouble,
    {
      title: 'Networking Breakfast: Burn The New Year Playbook',
      titleMatch: 'Networking Breakfast: Burn The New',
      bookingUrl:
        'https://thetroubleclub.com/whats-on/networking-breakfast-burn-the-new-year-playbook',
      priceLabel: 'From £1',
      eventType: 'Meeting',
      eventFormat: 'In person',
      industries: ['Women only'],
      venue: 'The Loft — The Ivy',
      addressLine1: 'Central London',
      city: 'London',
      postcode: 'WC2H 9NQ',
      description: desc,
    },
    [occ('2027-01-13', '08:30:00', '10:00:00')],
    TROUBLE_IMAGE
  );
}

async function importUniverse(sb) {
  console.log('\n== The Universe Cafe ==');
  await refreshOrg(sb, ORGS.universe, {
    listing_status: 'published',
    website: 'https://www.theuniversecafe.co.uk/',
    email: 'info@theuniversecafe.co.uk',
    contact_email: 'info@theuniversecafe.co.uk',
    industries: normalizeEventNicheTags(['Women only']),
    description:
      'The Universe Café brings soul-led female entrepreneurs together in Manchester and online — networking, money mindset masterclasses and Law of Attraction workshops with Pam Shanker.',
    photo_url: 'https://lirp.cdn-website.com/618ea840/dms3rep/multi/opt/Universe+Cafe+Logo-1920w.png',
  });

  const months = monthPairs(2026, 12, 2027, 6);

  // In-person: 1st Friday 10:00–12:30 (Jan 2027 uses Thu 7 Jan — New Year’s Day Friday skipped)
  const inPersonDays = [];
  for (const [y, m] of months) {
    if (y === 2027 && m === 1) {
      inPersonDays.push('2027-01-07');
      continue;
    }
    const d = nthWeekdayOfMonth(y, m, 5, 1);
    if (d >= TODAY) inPersonDays.push(d);
  }

  const moneyDays = [];
  const onlineDays = [];
  const richLifeDays = [];
  for (const [y, m] of months) {
    const d2 = nthWeekdayOfMonth(y, m, 3, 2);
    const d3 = nthWeekdayOfMonth(y, m, 3, 3);
    const d4 = nthWeekdayOfMonth(y, m, 3, 4);
    if (d2 >= TODAY) moneyDays.push(d2);
    if (d3 >= TODAY) onlineDays.push(d3);
    if (d4 >= TODAY) richLifeDays.push(d4);
  }

  const inPersonDesc =
    'The Universe Café in-person networking for soul-led female entrepreneurs — the 1st Friday of the month, 10:00am–12:30pm at Revolución de Cuba, Manchester city centre. Round-table networking, business spotlights and guest speakers in a welcoming women-only room. Tickets typically £25. Book via The Universe Café events page. Ideal for women’s business networking in Manchester with Pam Shanker.';

  const moneyDesc =
    'Manifesting Money — a 90-minute online money mindset masterclass on the 2nd Wednesday of the month at 6:00pm. Explore beliefs about charging, receiving and abundance, with practical steps for female founders. Book via The Universe Café. Search for Manifesting Money Universe Café or women’s money mindset workshop online.';

  const onlineDesc =
    'The Universe Café online networking for soul-led female entrepreneurs — the 3rd Wednesday of the month, 12:00–2:00pm. Guest speakers, breakout networking and business spotlights from wherever you are. Book via The Universe Café events page. Perfect for women’s online business networking with Pam Shanker.';

  const richDesc =
    'Manifest Your Rich Life — a Law of Attraction workshop for goal setting and visualisation on the 4th Wednesday of the month at 6:00pm. Reconnect with what you want, raise your vibration and leave with clear goals and next steps. Book via The Universe Café. Search for Manifest Your Rich Life Universe Café or women’s visualisation workshop.';

  await publishOccurrences(
    sb,
    ORGS.universe,
    {
      title: 'The Universe Café — In-Person Networking (Manchester)',
      titleMatch: 'The Universe Café — In-Person',
      bookingUrl: UNIVERSE_EVENTS_URL,
      priceLabel: '£25',
      eventType: 'Meeting',
      eventFormat: 'In person',
      industries: ['Women only'],
      venue: 'Revolución de Cuba Manchester',
      addressLine1: '11 Peter Street',
      city: 'Manchester',
      postcode: 'M2 5QR',
      description: inPersonDesc,
    },
    inPersonDays.map((d) => occ(d, '10:00:00', '12:30:00')),
    UNIVERSE_IMAGE,
    'FREQ=MONTHLY;BYDAY=1FR'
  );

  await publishOccurrences(
    sb,
    ORGS.universe,
    {
      title: 'Manifesting Money — Money Mindset Masterclass',
      titleMatch: 'Manifesting Money — Money Mindset',
      bookingUrl: UNIVERSE_EVENTS_URL,
      eventType: 'Meeting',
      eventFormat: 'Online',
      industries: ['Women only'],
      description: moneyDesc,
    },
    moneyDays.map((d) => occ(d, '18:00:00', '19:30:00')),
    UNIVERSE_IMAGE,
    'FREQ=MONTHLY;BYDAY=2WE'
  );

  await publishOccurrences(
    sb,
    ORGS.universe,
    {
      title: 'The Universe Café — Online Networking',
      titleMatch: 'The Universe Café — Online Networking',
      bookingUrl: UNIVERSE_EVENTS_URL,
      eventType: 'Meeting',
      eventFormat: 'Online',
      industries: ['Women only'],
      description: onlineDesc,
    },
    onlineDays.map((d) => occ(d, '12:00:00', '14:00:00')),
    UNIVERSE_IMAGE,
    'FREQ=MONTHLY;BYDAY=3WE'
  );

  await publishOccurrences(
    sb,
    ORGS.universe,
    {
      title: 'Manifest Your Rich Life — Goal Setting Workshop',
      titleMatch: 'Manifest Your Rich Life — Goal',
      bookingUrl: UNIVERSE_EVENTS_URL,
      eventType: 'Meeting',
      eventFormat: 'Online',
      industries: ['Women only'],
      description: richDesc,
    },
    richLifeDays.map((d) => occ(d, '18:00:00', '19:30:00')),
    UNIVERSE_IMAGE,
    'FREQ=MONTHLY;BYDAY=4WE'
  );

  const hundredDesc =
    '100 women — a one-day Universe Café event for ambitious female entrepreneurs at The Lowry Hotel, Manchester. Workshops, speakers, stalls and networking in a powerful women-only room. Saturday 17 April 2027, 10:00am–4:30pm. Book via The Universe Café. Search for 100 women Manchester Lowry or Universe Café Pam Shanker conference.';

  await publishOccurrences(
    sb,
    ORGS.universe,
    {
      title: '100 women — The Lowry Hotel, Manchester',
      titleMatch: '100 women — The Lowry',
      bookingUrl: UNIVERSE_EVENTS_URL,
      eventType: 'Events',
      eventFormat: 'In person',
      industries: ['Women only'],
      venue: 'The Lowry Hotel',
      addressLine1: '50 Dearmans Place',
      city: 'Manchester',
      postcode: 'M3 5LH',
      description: hundredDesc,
    },
    [occ('2027-04-17', '10:00:00', '16:30:00')],
    UNIVERSE_IMAGE
  );
}

async function importWestEnd(sb) {
  console.log('\n== The West End Business Connect ==');
  await refreshOrg(sb, ORGS.westend, {
    listing_status: 'published',
    website: 'https://www.thewestendbusinessconnect.co.uk/',
    email: 'membership@thewestendbusinessconnect.co.uk',
    contact_email: 'membership@thewestendbusinessconnect.co.uk',
    description:
      'The West End Business Connect brings Glasgow West End professionals together for Thursday morning networking at Broomhill Hyndland Parish Church. Doors open from 07:55; meetings run 08:00–09:30. Contact membership@thewestendbusinessconnect.co.uk.',
    photo_url: WESTEND_IMAGE,
  });

  const mailto = 'membership@thewestendbusinessconnect.co.uk';
  const desc =
    'West End Business Connect Thursday morning networking at Broomhill Hyndland Parish Church, 64–66 Randolph Road, Glasgow G11 7JL. Doors open from 07:55; the session runs 08:00–09:30. A supportive room for local business owners and professionals building long-term relationships in Glasgow’s West End. Email membership@thewestendbusinessconnect.co.uk to join or visit. Search for West End Business Connect Glasgow, Broomhill Hyndland networking or Randolph Road business breakfast.';

  const { data: rows, error } = await sb
    .from('events')
    .select('id, starts_at, title')
    .eq('organiser_id', ORGS.westend)
    .gte('starts_at', TODAY + 'T00:00:00Z')
    .order('starts_at');
  if (error) {
    console.warn('  westend list failed', error.message);
    return;
  }
  console.log('  · future listings', (rows || []).length);
  if (!APPLY) {
    console.log('    would patch mailto Link Out + description on', (rows || []).length);
    return;
  }
  for (const row of rows || []) {
    const day = String(row.starts_at || '').slice(0, 10);
    await applyLinkOut(sb, row.id, mailto, null, sourceId(ORGS.westend, day, row.title));
    await sb
      .from('events')
      .update({
        title: 'West End Business Connect — Business Networking',
        description: desc,
        venue: 'Broomhill Hyndland Parish Church',
        address: '64-66 Randolph Road',
        city: 'Glasgow',
        postcode: 'G11 7JL',
        location_label: 'Broomhill Hyndland Parish Church, 64-66 Randolph Road, Glasgow, G11 7JL',
        image_url: eventImageDbValue(WESTEND_IMAGE),
        photo_url: eventImageDbValue(WESTEND_IMAGE),
        event_type: 'Meeting',
        status: 'published',
        approval_status: 'Approved',
      })
      .eq('id', row.id);
  }
  console.log('  · patched', (rows || []).length);

  // Extend Thursdays through end of June 2027 if coverage stops earlier
  const thursdayDays = [];
  let cursor = new Date(Date.UTC(2027, 3, 29)); // last known ~29 Apr
  const end = new Date(Date.UTC(2027, 5, 30));
  // Find next Thursday after last existing
  const lastDay =
    rows && rows.length
      ? String(rows[rows.length - 1].starts_at).slice(0, 10)
      : '2027-04-29';
  cursor = new Date(lastDay + 'T12:00:00Z');
  cursor.setUTCDate(cursor.getUTCDate() + 1);
  while (cursor.getUTCDay() !== 4) cursor.setUTCDate(cursor.getUTCDate() + 1);
  while (cursor <= end) {
    const ymd = cursor.toISOString().slice(0, 10);
    if (ymd > lastDay) thursdayDays.push(ymd);
    cursor.setUTCDate(cursor.getUTCDate() + 7);
  }

  if (thursdayDays.length) {
    await publishOccurrences(
      sb,
      ORGS.westend,
      {
        title: 'West End Business Connect — Business Networking',
        titleMatch: 'West End Business Connect — Business',
        bookingUrl: mailto,
        eventType: 'Meeting',
        eventFormat: 'In person',
        venue: 'Broomhill Hyndland Parish Church',
        addressLine1: '64-66 Randolph Road',
        city: 'Glasgow',
        postcode: 'G11 7JL',
        description: desc,
      },
      thursdayDays.map((d) => occ(d, '08:00:00', '09:30:00')),
      WESTEND_IMAGE,
      'FREQ=WEEKLY;BYDAY=TH'
    );
  }
}

async function importThirsty(sb) {
  console.log('\n== Thirsty Thursdays (Stokesley) ==');
  await refreshOrg(sb, ORGS.thirsty, {
    listing_status: 'published',
    website: 'https://www.thirstythursdaystokesley.co.uk/',
    email: 'info@thirstythursdaystokesley.co.uk',
    contact_email: 'info@thirstythursdaystokesley.co.uk',
    description:
      'Thirsty Thursday is a free, informal after-work networking group for Stokesley and Hambleton businesses, meeting at The Mill on Springfield from 5–7pm.',
    photo_url: THIRSTY_IMAGE,
  });

  const days = [
    '2027-01-21',
    '2027-02-18',
    '2027-03-18',
    '2027-04-22',
    '2027-05-20',
    '2027-06-17',
    '2027-07-22',
    '2027-09-23',
    '2027-10-21',
    '2027-11-25',
  ];

  const desc =
    'Thirsty Thursday — free after-work networking for Stokesley and Hambleton businesses at The Mill, Springfield, Stokesley. Drop in from 5:00–7:00pm for an informal drink, introductions and local connections. No formal agenda; just meet other traders and professionals. Email info@thirstythursdaystokesley.co.uk or visit thirstythursdaystokesley.co.uk. Search for Thirsty Thursday Stokesley, The Mill Springfield networking or Hambleton business drinks.';

  await publishOccurrences(
    sb,
    ORGS.thirsty,
    {
      title: 'Thirsty Thursday — The Mill, Stokesley',
      titleMatch: 'Thirsty Thursday — The Mill',
      bookingUrl: 'info@thirstythursdaystokesley.co.uk',
      priceLabel: 'Free',
      eventType: 'Meeting',
      eventFormat: 'In person',
      venue: 'The Mill',
      addressLine1: 'Springfield',
      city: 'Stokesley',
      postcode: 'TS9 5ER',
      description: desc,
    },
    days.map((d) => occ(d, '17:00:00', '19:00:00')),
    THIRSTY_IMAGE
  );
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run (pass --apply to write)');

  await importTrouble(sb);
  await importUniverse(sb);
  await importWestEnd(sb);
  await importThirsty(sb);

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
