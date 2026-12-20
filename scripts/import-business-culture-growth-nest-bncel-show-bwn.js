#!/usr/bin/env node
/**
 * Link Out imports:
 *  - The Business Culture HEY (business events only)
 *  - The Business Growth Network
 *  - The Business Nest (networking only)
 *  - The Business Network Central & East Lancashire (extend)
 *  - The Business Show London 2027
 *  - The Business Woman's Network (Women only)
 *
 *   node scripts/import-business-culture-growth-nest-bncel-show-bwn.js
 *   node scripts/import-business-culture-growth-nest-bncel-show-bwn.js --apply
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
const SOURCE_PREFIX = 'biz-wave-dec12';

const ORGS = {
  bchey: 'd73f462a-3172-41b2-a7e0-ab2d146236a8',
  bgn: '4bb4d216-e620-4203-9668-8d7f5be6a159',
  nest: '2dd367fd-537c-4d08-bde9-ae8e80daa797',
  bncel: 'fd0b1f14-bc66-43c5-aab9-e80ad54f38ae',
  show: 'f914d979-2021-41c7-bd4a-86b7fb18ee01',
  bwn: 'b2b81955-f9f1-4842-8027-4abc410bc381',
};

const BCHEY_IMAGE = 'https://thebusinessculture.co.uk/hey/wp-content/uploads/2022/06/cropped-TBC-Circle.png';
const BGN_IMAGE =
  'https://www.thebusinessgrowthnetwork.com/wp-content/uploads/2025/11/Untitled-Design-1-Picsart-AiImageEnhancer.png.pagespeed.ce.GjugKV4Ebn.png';
const NEST_IMAGE = null;
const BWN_IMAGE =
  'https://www.thebusinesswomansnetwork.co.uk/wp-content/uploads/2025/03/cropped-bwn_logo_new-600x225.png';
const SHOW_IMAGE =
  'https://cdn.asp.events/CLIENT_Business_DCF4FF16_FAB8_0D4B_807D8955A223D6D8/sites/BSLondon2026/media/6-White_Long-TBSLondon-1-.png/fit-in/600x1200/filters:no_upscale()';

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

function addMonthsYmd(ymd, months) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().slice(0, 10);
}

/** nth weekday in month: weekday 0=Sun..6=Sat, n=1..4 or -1 last */
function nthWeekdayOfMonth(year, month, weekday, n) {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1));
    const delta = (weekday - first.getUTCDay() + 7) % 7;
    const day = 1 + delta + (n - 1) * 7;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const last = new Date(Date.UTC(year, month, 0));
  const delta = (last.getUTCDay() - weekday + 7) % 7;
  const day = last.getUTCDate() - delta;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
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

async function importBchey(sb) {
  console.log('\n== The Business Culture HEY (business only) ==');
  await refreshOrg(sb, ORGS.bchey, {
    listing_status: 'published',
    website: 'https://thebusinessculture.co.uk/hey/',
    email: 'tony@thebchey.net',
    contact_email: 'hello@thebchey.net',
    description:
      'The Business Culture Hull & East Yorkshire — membership club and open business networking, workshops and expos for the Humber region.',
    photo_url: BCHEY_IMAGE,
  });

  const rows = JSON.parse(
    fs.readFileSync(path.join(__dirname, 'data', 'bchey-business-events.json'), 'utf8')
  );
  for (const row of rows) {
    await publishOccurrences(
      sb,
      ORGS.bchey,
      {
        title: row.title,
        titleMatch: row.title.slice(0, 32),
        bookingUrl: row.url,
        priceLabel: row.priceLabel || '',
        eventType: /Expo|Workshop/i.test(row.title) ? 'Events' : 'Meeting',
        eventFormat: 'In person',
        venue: row.venue,
        addressLine1: row.address || '',
        city: row.city,
        postcode: row.postcode || '',
        description: row.description,
      },
      [occ(row.day, row.start, row.end)],
      row.image || BCHEY_IMAGE
    );
  }
}

async function importBgn(sb) {
  console.log('\n== The Business Growth Network ==');
  await refreshOrg(sb, ORGS.bgn, {
    listing_status: 'published',
    website: 'https://www.thebusinessgrowthnetwork.com/',
    email: 'support@thebusinessgrowthnetwork.com',
    contact_email: 'support@thebusinessgrowthnetwork.com',
    description:
      'The Business Growth Network runs Latte Networking, business lunches, AfterHours and national online meetings for SME owners across the UK.',
    photo_url: BGN_IMAGE,
  });

  const rows = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'bgn-events-wave.json'), 'utf8'));
  for (const row of rows) {
    const online = !!row.online || /Online/i.test(row.title);
    const title = row.title.startsWith('BGN ') ? row.title : 'BGN ' + row.title;
    let desc = String(row.description || '').trim();
    if (desc.length < 320) {
      const place = online ? 'online' : row.city || 'the UK';
      desc =
        title +
        ' with The Business Growth Network — business networking for SME owners and professionals' +
        (online ? ' online.' : ' in ' + place + '.') +
        ' Meet peers, share introductions and grow useful connections in a welcoming BGN format. ' +
        (online
          ? 'Join the national online meeting from anywhere.'
          : 'Venue: ' + (row.venue || place) + '.') +
        ' Book via The Business Growth Network. Ideal if you want business networking in ' +
        place +
        ' with The Business Growth Network.';
    }
    await publishOccurrences(
      sb,
      ORGS.bgn,
      {
        title,
        titleMatch: title.slice(0, 36),
        bookingUrl: row.url,
        priceLabel: row.priceLabel || '',
        eventType: /Lunch/i.test(row.title) ? 'Events' : 'Meeting',
        eventFormat: online ? 'Online' : 'In person',
        venue: row.venue || '',
        addressLine1: row.address || '',
        city: row.city || '',
        postcode: row.postcode || '',
        description: desc,
      },
      [occ(row.day, row.start || '09:30:00', row.end || '11:30:00')],
      row.image || BGN_IMAGE
    );
  }
}

async function importNest(sb) {
  console.log('\n== The Business Nest (networking only) ==');
  await refreshOrg(sb, ORGS.nest, {
    listing_status: 'published',
    website: 'https://www.thebusinessnest.co.uk/',
    email: 'thebusinessnestuk@gmail.com',
    contact_email: 'thebusinessnestuk@gmail.com',
    description:
      'The Business Nest hosts pay-as-you-go small business networking across Berkshire — Finchampstead, Reading and online — with speakers, introductions and open networking.',
  });

  const nestEvents = [
    {
      title: 'Business Nest Networking — Finchampstead',
      titleMatch: 'Business Nest Networking — Finchampstead',
      day: '2027-01-12',
      start: '10:00:00',
      end: '12:00:00',
      venue: 'The Greyhound',
      addressLine1: 'Longwater Road',
      city: 'Finchampstead',
      postcode: 'RG40 3TS',
      bookingUrl: 'https://www.thebusinessnest.co.uk/book-online/p/small-business-networking-berkshire-',
      priceLabel: '£16.50',
      description:
        'Business Nest Networking in Finchampstead is a pay-as-you-go morning for Berkshire small business owners. Meet at The Greyhound for introductions, a guest speaker and open networking — hot drinks and pastries included, with attendee connections shared after the event. Tuesday 12 January 2027, 10:00am–12:00pm at Longwater Road, Finchampstead, Wokingham RG40 3TS (free parking). Book via The Business Nest. Ideal for Wokingham and Berkshire business networking without a membership lock-in.',
    },
    {
      title: 'Business Nest Networking — Reading',
      titleMatch: 'Business Nest Networking — Reading',
      day: '2027-02-11',
      start: '10:00:00',
      end: '12:00:00',
      venue: 'Trunkwell House',
      addressLine1: 'Beech Hill Road, Beech Hill',
      city: 'Reading',
      postcode: 'RG7 2AT',
      bookingUrl: 'https://www.thebusinessnest.co.uk/book-online/p/small-business-networking-berkshire',
      priceLabel: '£16.50',
      description:
        'Business Nest Networking in Reading is a pay-as-you-go morning for Berkshire SME owners at Trunkwell House, Beech Hill. Expect introductions, a guest speaker on pitching to grow your business, then open networking — refreshments included and connections shared afterwards. Thursday 11 February 2027, 10:00am–12:00pm at Trunkwell House, Beech Hill Road, Reading RG7 2AT (free parking). Book via The Business Nest. A strong fit for Reading and Berkshire business networking.',
    },
  ];

  for (const row of nestEvents) {
    await publishOccurrences(
      sb,
      ORGS.nest,
      {
        title: row.title,
        titleMatch: row.titleMatch,
        bookingUrl: row.bookingUrl,
        priceLabel: row.priceLabel,
        eventType: 'Meeting',
        eventFormat: 'In person',
        venue: row.venue,
        addressLine1: row.addressLine1,
        city: row.city,
        postcode: row.postcode,
        description: row.description,
      },
      [occ(row.day, row.start, row.end)],
      NEST_IMAGE
    );
  }
}

async function importBncel(sb) {
  console.log('\n== BNCEL extend ==');
  await refreshOrg(sb, ORGS.bncel, {
    listing_status: 'published',
    website: 'https://bncel.co.uk/',
    email: 'karen@bncel.co.uk',
    contact_email: 'karen@bncel.co.uk',
    description:
      'The Business Network Central & East Lancashire — monthly structured networking lunches for around 100 Lancashire business owners, with optional morning seminars.',
  });

  const dates = [
    { day: '2027-03-18', venue: 'Longridge House', city: 'Longridge', postcode: '', title: 'BNCEL March Lunch' },
    { day: '2027-04-15', venue: 'Mytton Fold Hotel', city: 'Blackburn', postcode: 'BB6 8AB', title: 'BNCEL April Lunch' },
    { day: '2027-05-13', venue: 'Mytton Fold Hotel', city: 'Blackburn', postcode: 'BB6 8AB', title: 'BNCEL May Lunch' },
    { day: '2027-06-17', venue: 'Mytton Fold Hotel', city: 'Blackburn', postcode: 'BB6 8AB', title: 'BNCEL June Lunch' },
    { day: '2027-07-15', venue: 'Mytton Fold Hotel', city: 'Blackburn', postcode: 'BB6 8AB', title: 'BNCEL July Lunch' },
    { day: '2027-08-12', venue: 'Mytton Fold Hotel', city: 'Blackburn', postcode: 'BB6 8AB', title: 'BNCEL August Lunch' },
    { day: '2027-09-16', venue: 'Mytton Fold Hotel', city: 'Blackburn', postcode: 'BB6 8AB', title: 'BNCEL September Lunch' },
    { day: '2027-10-14', venue: 'Mytton Fold Hotel', city: 'Blackburn', postcode: 'BB6 8AB', title: 'BNCEL October Lunch' },
    { day: '2027-11-11', venue: 'Mytton Fold Hotel', city: 'Blackburn', postcode: 'BB6 8AB', title: 'BNCEL November Lunch' },
    { day: '2027-12-09', venue: 'Mytton Fold Hotel', city: 'Blackburn', postcode: 'BB6 8AB', title: 'BNCEL December Lunch' },
  ];

  const descBase =
    'BNCEL monthly networking lunch for Lancashire business owners and senior decision makers — optional morning seminar from 10:00, then structured networking and a two-course lunch (typically 11:30–14:15). Guest visits £48 + VAT. Book via https://bncel.co.uk/guest-booking/ or call Karen Tems on 07530 287629. Ideal for Central & East Lancashire business networking.';

  for (const row of dates) {
    await publishOccurrences(
      sb,
      ORGS.bncel,
      {
        title: row.title,
        titleMatch: row.title,
        bookingUrl: 'https://bncel.co.uk/guest-booking/',
        priceLabel: 'Guests £48 + VAT',
        eventType: 'Meeting',
        eventFormat: 'In person',
        venue: row.venue,
        city: row.city,
        postcode: row.postcode,
        description:
          row.title +
          ' with The Business Network Central & East Lancashire. ' +
          descBase +
          (row.venue === 'Longridge House'
            ? ' March venue: Longridge House (see guest booking for arrival details).'
            : ' Venue: Mytton Fold Hotel, Blackburn BB6 8AB.'),
      },
      [occ(row.day, '10:00:00', '14:15:00')],
      'https://bncel.co.uk/wp-content/uploads/2026/12/bncel-dec-2026-13.jpg'
    );
  }

  // Refresh Jan/Feb price labels if needed
  if (APPLY) {
    await sb
      .from('events')
      .update({ external_price_label: normalizeExternalPriceLabel('Guests £48 + VAT') })
      .eq('organiser_id', ORGS.bncel)
      .gte('starts_at', '2027-01-01');
  }
}

async function importShow(sb) {
  console.log('\n== The Business Show London 2027 ==');
  await refreshOrg(sb, ORGS.show, {
    listing_status: 'published',
    website: 'https://www.greatbritishbusinessshow.co.uk/',
    email: 'phoebe.strange@bsmexpo.com',
    contact_email: 'marketing@bsmexpo.com',
    description:
      'The Business Show London — the UK’s flagship SME and startup expo at ExCeL London with exhibitors, seminars, masterclasses and speed networking.',
    photo_url: SHOW_IMAGE,
  });

  await publishOccurrences(
    sb,
    ORGS.show,
    {
      title: 'The Business Show London 2027',
      titleMatch: 'The Business Show London',
      bookingUrl: 'https://www.greatbritishbusinessshow.co.uk/visitor-information',
      priceLabel: 'Free for visitors',
      eventType: 'Events',
      eventFormat: 'In person',
      venue: 'ExCeL London',
      addressLine1: 'Royal Victoria Dock',
      city: 'London',
      postcode: 'E16 1XL',
      description:
        'The Business Show London 2027 returns to ExCeL London on 10–11 November 2027 — the UK’s leading business event for SMEs, founders and startups. Meet hundreds of exhibitors across AI, tech, HR, finance and marketing, plus seminars, masterclasses and speed networking with 25,000+ visitors. Wednesday 10 November 10:00–17:00; Thursday 11 November 10:00–16:00. Trade visitors only. Free visitor registration via The Business Show London. Ideal if you want London business expos, SME networking at ExCeL, or The Business Show 2027.',
    },
    [occ('2027-11-10', '10:00:00', '17:00:00')],
    SHOW_IMAGE
  );

  // Day 2 listing for discoverability
  await publishOccurrences(
    sb,
    ORGS.show,
    {
      title: 'The Business Show London 2027 — Day 2',
      titleMatch: 'The Business Show London 2027 — Day 2',
      bookingUrl: 'https://www.greatbritishbusinessshow.co.uk/visitor-information',
      priceLabel: 'Free for visitors',
      eventType: 'Events',
      eventFormat: 'In person',
      venue: 'ExCeL London',
      addressLine1: 'Royal Victoria Dock',
      city: 'London',
      postcode: 'E16 1XL',
      description:
        'Day 2 of The Business Show London 2027 at ExCeL London — continue meeting exhibitors, catching seminars and building SME connections across the show floor. Thursday 11 November 2027, 10:00am–4:00pm. Free for trade visitors. Register via The Business Show London. Search for Business Show London Day 2, ExCeL SME expo or London business exhibition networking.',
    },
    [occ('2027-11-11', '10:00:00', '16:00:00')],
    SHOW_IMAGE
  );
}

async function importBwn(sb) {
  console.log('\n== The Business Woman\'s Network ==');
  await refreshOrg(sb, ORGS.bwn, {
    listing_status: 'published',
    website: 'https://www.thebusinesswomansnetwork.co.uk/',
    email: 'info@thebusinesswomansnetwork.co.uk',
    contact_email: 'info@thebusinesswomansnetwork.co.uk',
    industries: normalizeEventNicheTags(['Women only']),
    description:
      "The Business Woman's Network (BWN INsiders) — productive women’s business networking online and in Essex / Suffolk / Herts, hosted by Mandie Holgate.",
    photo_url: BWN_IMAGE,
  });

  const virtualDays = [];
  const inPersonDays = [];
  // Dec 2026 – Mar 2027: 3rd Wednesday + 3rd Thursday
  for (const [y, m] of [
    [2026, 12],
    [2027, 1],
    [2027, 2],
    [2027, 3],
  ]) {
    const wed = nthWeekdayOfMonth(y, m, 3, 3); // Wed
    const thu = nthWeekdayOfMonth(y, m, 4, 3); // Thu
    if (wed >= '2026-12-12') virtualDays.push(wed);
    if (thu >= '2026-12-12') inPersonDays.push(thu);
  }

  const virtualDesc =
    "BWN INsiders Virtual Mastermind & Networking — the 3rd Wednesday of each month at 10:00am. Join a supportive, results-focused online room of women business owners and professionals for strategic introductions, market insight and practical growth tactics, hosted by Mandie Holgate. Free for BWN INsiders (£25/month membership). Access details are shared in the INsiders communities; guests can join via https://thebusinesswomansnetwork.co.uk/join/. Ideal for women’s online business networking with The Business Woman’s Network.";

  const inPersonDesc =
    "BWN INsiders In-Person Business Growth Networking across Essex, Suffolk and Hertfordshire — the 3rd Thursday of each month from 10:00am. Facilitated introductions, an INsiders spotlight, a short masterclass and coffee networking for women business owners and professionals. INsiders membership is £25/month; Golden Ticket multi-event passes are also available. Book or join via https://www.thebusinesswomansnetwork.co.uk/networking-events/. Perfect for women’s business networking in Essex, Suffolk or Herts.";

  await publishOccurrences(
    sb,
    ORGS.bwn,
    {
      title: 'BWN INsiders Virtual Mastermind & Networking',
      titleMatch: 'BWN INsiders Virtual Mastermind',
      bookingUrl: 'https://thebusinesswomansnetwork.co.uk/join/',
      priceLabel: 'Free for INsiders (£25/mo)',
      eventType: 'Meeting',
      eventFormat: 'Online',
      industries: ['Women only'],
      description: virtualDesc,
    },
    virtualDays.map((d) => occ(d, '10:00:00', '11:30:00')),
    BWN_IMAGE,
    'FREQ=MONTHLY;BYDAY=3WE'
  );

  await publishOccurrences(
    sb,
    ORGS.bwn,
    {
      title: 'BWN INsiders In-Person Networking (Essex / Suffolk / Herts)',
      titleMatch: 'BWN INsiders In-Person Networking',
      bookingUrl: 'https://www.thebusinesswomansnetwork.co.uk/networking-events/',
      priceLabel: 'INsiders / Golden Ticket',
      eventType: 'Meeting',
      eventFormat: 'In person',
      industries: ['Women only'],
      venue: 'Essex / Suffolk / Herts (see BWN)',
      city: 'Essex',
      postcode: '',
      description: inPersonDesc,
    },
    inPersonDays.map((d) => occ(d, '10:00:00', '12:30:00')),
    BWN_IMAGE,
    'FREQ=MONTHLY;BYDAY=3TH'
  );
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run (pass --apply to write)');

  await importBchey(sb);
  await importBgn(sb);
  await importNest(sb);
  await importBncel(sb);
  await importShow(sb);
  await importBwn(sb);

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
