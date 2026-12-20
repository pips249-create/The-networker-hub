#!/usr/bin/env node
/**
 * Blackpool / Fylde wave:
 *  - Extend Property & Poppadoms Lancashire dates
 *  - The Business Breakfast (weekly Wed Blackpool Carers Centre)
 *  - BNI Grand Blackpool (weekly Fri Wellbeing Hub)
 *  - Shout Network Blackpool Friday lunch (Eventbrite)
 *  - BBLG breakfast (29 Jan 2027)
 *
 *   node scripts/import-blackpool-fylde-wave.js
 *   node scripts/import-blackpool-fylde-wave.js --apply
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
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');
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
const SOURCE_PREFIX = 'wave-blackpool-fylde-dec15';

const ORGS = {
  pp: '24b20e5c-b28b-48f8-ab0f-453e12eacfcc',
  shout: '82475b8b-06cb-4d88-8e4e-15c834e63c72',
};

const IMAGES = {
  pp: 'https://propertyandpoppadoms.co.uk/media/800/lampos-aritonang-3oEcy656LIE-unsplash.webp',
  tbb: 'https://www.thebusinessbreakfast.co.uk/wp-content/uploads/2023/05/cropped-RONJAREBRAND8-1.png',
  bni: 'https://www.bni.com/wp-content/themes/bni-redesign/assets/images/bni-logo.svg',
  shout:
    'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1190000000%2F1%2Foriginal.jpg',
  bblg: 'https://bblg.co.uk/wp-content/uploads/2024/01/bblg-logo.png',
};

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

function weekdays(fromYmd, toYmd, weekday /* 0=Sun */) {
  const out = [];
  const cur = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(toYmd + 'T12:00:00Z');
  while (cur.getUTCDay() !== weekday) cur.setUTCDate(cur.getUTCDate() + 1);
  while (cur <= end) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 7);
  }
  return out;
}

async function enrichGeo(spec) {
  const postcode = String(spec.postcode || '').trim();
  const venue = String(spec.venue || '').trim();
  const addressLine1 = String(spec.addressLine1 || '').trim();
  let city = String(spec.city || '').trim();
  let outcode = parseOutcode(postcode) || '';
  let lat = null;
  let lng = null;
  const derived = deriveLocationFields({ venue, addressLine1, city, postcode });
  if (postcode) {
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
  const locationLabel = derived.location || [venue, city, postcode].filter(Boolean).join(', ');
  const regionSlug =
    resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || '';
  return { venue, addressLine1, city, postcode, location: locationLabel, outcode, lat, lng, regionSlug };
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
  const name = block.name;
  const { data: existing } = await sb
    .from('organisers')
    .select('id, name')
    .or(block.matchOr || 'name.ilike.%' + name + '%')
    .limit(8);
  const exact = (existing || []).find(
    (o) => String(o.name || '').toLowerCase() === name.toLowerCase()
  );
  const fuzzy = (existing || []).find((o) =>
    block.nameMatch ? block.nameMatch.test(String(o.name || '')) : false
  );
  let orgId = block.organiserId || (exact || fuzzy || {}).id || null;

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
    await sb.from('organisers').update(patch).eq('id', orgId);
    console.log('  · organiser refreshed');
  }
  await assignUniqueOrganiserSlug(sb, orgId, name);
  return orgId;
}

async function publishOccurrences(sb, organiserId, spec, occurrences, imageUrl) {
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
  if (!occurrences.length) return;

  if (plan.allDatesExist) {
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        if (spec.bookingUrl || spec.bookingUrlForDay) {
          await applyLinkOut(
            sb,
            row.id,
            spec.bookingUrlForDay ? spec.bookingUrlForDay(day) : spec.bookingUrl,
            spec.priceLabel,
            sourceId(organiserId, day, spec.title)
          );
        }
        const patch = {
          image_url: eventImageDbValue(imageUrl),
          photo_url: eventImageDbValue(imageUrl),
          description: spec.description,
          event_type: spec.eventType || 'Meeting',
          meeting_type: 'In person',
        };
        if (niches.length) patch.industries = niches;
        if (spec.venue) patch.venue = spec.venue;
        if (spec.addressLine1) patch.address = spec.addressLine1;
        if (spec.city) patch.city = spec.city;
        if (spec.postcode) patch.postcode = spec.postcode;
        if (spec.recurrencePattern) patch.recurrence_pattern = spec.recurrencePattern;
        await sb.from('events').update(patch).eq('id', row.id);
      }
    }
    return;
  }

  if (!APPLY) {
    console.log('    would publish × ' + (plan.isNewSeries ? occurrences.length : plan.missing.length));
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
    eventFormat: 'In person',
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
      location_label: geo.location || geo.city,
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: eventImageDbValue(imageUrl),
      photo_url: eventImageDbValue(imageUrl),
      event_type: spec.eventType || 'Meeting',
      description: spec.description,
      meeting_type: 'In person',
      city: geo.city || spec.city || '',
    };
    if (niches.length) patch.industries = niches;
    if (geo.outcode) patch.outcode = geo.outcode;
    if (geo.lat != null) patch.latitude = geo.lat;
    if (geo.lng != null) patch.longitude = geo.lng;
    if (geo.regionSlug) patch.region_slug = geo.regionSlug;
    if (geo.addressLine1) patch.address = geo.addressLine1;
    if (spec.recurrencePattern) patch.recurrence_pattern = spec.recurrencePattern;
    await sb.from('events').update(patch).eq('id', ev.id);
    if (spec.bookingUrl || spec.bookingUrlForDay) {
      await applyLinkOut(
        sb,
        ev.id,
        spec.bookingUrlForDay ? spec.bookingUrlForDay(day) : spec.bookingUrl,
        spec.priceLabel,
        sourceId(organiserId, day, spec.title)
      );
    }
  }
}

async function extendPropertyPoppadoms(sb) {
  console.log('\nProperty & Poppadoms — Lancashire (extend)');
  const rows = [
    ['2027-04-14', '1982688376306'],
    ['2027-05-12', '1982688377309'],
    ['2027-06-09', '1982688378312'],
    ['2027-07-14', '1982688379315'],
    ['2027-08-11', '2005725273285'],
    ['2027-09-08', '2005725274288'],
    ['2027-10-13', '2005725275291'],
    ['2027-11-10', '2005725276294'],
  ];
  const description =
    'Property & Poppadoms Lancashire — every second Wednesday evening at Dalvee, Unit 17 Breck Road, Poulton-le-Fylde FY6 7AA. Property networking over a meal for investors and curious newcomers. Small Eventbrite booking fee; purchase a meal on arrival. Book via Eventbrite / propertyandpoppadoms.co.uk. Search for Property & Poppadoms Lancashire, Dalvee Poulton networking or Fylde property investors meet.';

  for (const [day, eid] of rows) {
    await publishOccurrences(
      sb,
      ORGS.pp,
      {
        title: 'Property & Poppadoms — Lancashire',
        titleMatch: 'Property & Poppadoms — Lancashire',
        eventType: 'Networking',
        industries: ['Property'],
        venue: 'Dalvee',
        addressLine1: 'Unit 17 Breck Road',
        city: 'Poulton-le-Fylde',
        postcode: 'FY6 7AA',
        bookingUrl: 'https://www.eventbrite.co.uk/e/property-poppadoms-lancashire-tickets-' + eid,
        priceLabel: 'From £6.25 + VAT',
        description,
      },
      [occ(day, '18:30:00', '22:00:00')],
      IMAGES.pp
    );
  }
}

async function importBusinessBreakfast(sb) {
  console.log('\nThe Business Breakfast');
  const organiserId = await ensureOrganiser(sb, {
    name: 'The Business Breakfast',
    matchOr: 'name.ilike.%The Business Breakfast%,website.ilike.%thebusinessbreakfast.co.uk%',
    nameMatch: /^the business breakfast$/i,
    website: 'https://www.thebusinessbreakfast.co.uk/',
    description:
      'The Business Breakfast is a Fylde Coast referral networking group meeting every Wednesday at Blackpool Carers Centre. Built on relationships and trust since 2013 — exclusive categories, weekly referrals, supporting the Carers Centre.',
    logoUrl: IMAGES.tbb,
  });
  if (!APPLY || organiserId === 'dry-run:new') {
    if (!APPLY) console.log('  · would publish weekly Wednesdays');
    return;
  }

  // Skip bank holidays loosely: include all Wednesdays; group may cancel Christmas week.
  const days = weekdays('2026-12-16', '2027-06-30', 3);
  const description =
    'The Business Breakfast — weekly Wednesday networking, 7:00am at Blackpool Carers Centre, Beaverbrooks House, 147 Newton Drive, Blackpool FY3 8LZ. Relationship-first referral group for Fylde Coast professionals (exclusive categories). Non-profit fees help fund the group and support the Carers Centre. Visitors: contact the group via thebusinessbreakfast.co.uk to arrange a visit. Search for The Business Breakfast Blackpool, Blackpool Carers Centre networking or Fylde Coast Wednesday breakfast networking.';

  await publishOccurrences(
    sb,
    organiserId,
    {
      title: 'The Business Breakfast — Wednesday Meeting',
      titleMatch: 'The Business Breakfast',
      eventType: 'Meeting',
      venue: 'Blackpool Carers Centre',
      addressLine1: 'Beaverbrooks House, 147 Newton Drive',
      city: 'Blackpool',
      postcode: 'FY3 8LZ',
      bookingUrl: 'https://www.thebusinessbreakfast.co.uk/',
      priceLabel: 'Enquire to visit',
      recurrencePattern: 'FREQ=WEEKLY;BYDAY=WE',
      description,
    },
    days.map((d) => occ(d, '07:00:00', '09:00:00')),
    IMAGES.tbb
  );
}

async function importBniGrand(sb) {
  console.log('\nBNI Grand (Blackpool)');
  const organiserId = await ensureOrganiser(sb, {
    name: 'BNI Grand (Blackpool)',
    matchOr: 'name.ilike.%BNI Grand%,website.ilike.%chapterId=r0g16ySlwT1khrimk54rtg%',
    nameMatch: /bni grand/i,
    website:
      'https://bni.co.uk/en-GB/chapterdetail?chapterId=r0g16ySlwT1khrimk54rtg%3D%3D',
    description:
      'BNI Grand is Blackpool’s structured referral networking chapter — weekly Friday breakfast meetings at The Wellbeing Hub for local businesses building trusted referral relationships.',
    logoUrl: null,
  });
  if (!APPLY || organiserId === 'dry-run:new') {
    if (!APPLY) console.log('  · would publish weekly Fridays');
    return;
  }

  const skip = new Set(['2026-12-25', '2027-01-01']);
  const days = weekdays('2026-12-19', '2027-06-12', 5).filter((d) => !skip.has(d));
  const description =
    'BNI Grand (Blackpool) — weekly Friday referral networking, 7:00–9:00am at The Wellbeing Hub, Klassiker House, Avroe Crescent, Blackpool FY4 2DP. Structured BNI meeting for Fylde Coast businesses; visitors welcome (book ahead — places limited). Contact via bni.co.uk chapter page or 07764 684476. Search for BNI Grand Blackpool, Wellbeing Hub Avroe Crescent networking or Blackpool Friday BNI breakfast.';

  await publishOccurrences(
    sb,
    organiserId,
    {
      title: 'BNI Grand — Friday Meeting',
      titleMatch: 'BNI Grand',
      eventType: 'Meeting',
      venue: 'The Wellbeing Hub',
      addressLine1: 'Klassiker House, Avroe Crescent',
      city: 'Blackpool',
      postcode: 'FY4 2DP',
      bookingUrl:
        'https://bni.co.uk/en-GB/chapterdetail?chapterId=r0g16ySlwT1khrimk54rtg%3D%3D',
      priceLabel: 'Visitor — book ahead',
      recurrencePattern: 'FREQ=WEEKLY;BYDAY=FR',
      description,
    },
    days.map((d) => occ(d, '07:00:00', '09:00:00')),
    'https://www.bni.co.uk/media/1131/bni-logo.png'
  );
}

async function importShoutBlackpool(sb) {
  console.log('\nShout Network — Blackpool');
  // Fortnightly Fridays from series / known Eventbrite parent
  const days = [];
  const cur = new Date('2027-01-09T12:00:00Z'); // first Fri after NY in Jan pattern from EB
  const end = new Date('2027-06-26T12:00:00Z');
  // Align to Fri 9 Jan 2027 then every 14 days
  while (cur.getUTCDay() !== 5) cur.setUTCDate(cur.getUTCDate() + 1);
  while (cur <= end) {
    days.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 14);
  }

  let image = IMAGES.shout;
  try {
    const res = await fetch(
      'https://www.eventbrite.co.uk/e/shout-network-blackpool-friday-lunch-group-tickets-2004897561577'
    );
    const html = await res.text();
    const m = html.match(/property="og:image"\s+content="([^"]+)"/i);
    if (m && m[1]) image = m[1];
  } catch (_) {}

  const description =
    'Shout Network Blackpool Friday Lunch Group — fortnightly Fridays, 12:00–2:00pm at Holiday Inn Blackpool, 85 Talbot Road, FY1 1LL. Friendly structured networking: open networking, good news, 60-second shout-outs and a member presentation. Guest visits £15 (incl. VAT/fees); single-sector rules apply. Book on Eventbrite. Search for Shout Network Blackpool, Holiday Inn Talbot Road networking or Blackpool Friday lunch networking.';

  await publishOccurrences(
    sb,
    ORGS.shout,
    {
      title: 'Shout Network Blackpool — Friday Lunch',
      titleMatch: 'Shout Network Blackpool',
      eventType: 'Meeting',
      venue: 'Holiday Inn Blackpool',
      addressLine1: '85 Talbot Road',
      city: 'Blackpool',
      postcode: 'FY1 1LL',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/shout-network-blackpool-friday-lunch-group-tickets-2004897561577',
      priceLabel: '£15 visitor',
      recurrencePattern: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR',
      description,
    },
    days.map((d) => occ(d, '12:00:00', '14:00:00')),
    image
  );
}

async function importBblg(sb) {
  console.log('\nBlackpool Business Leadership Group');
  const organiserId = await ensureOrganiser(sb, {
    name: 'Blackpool Business Leadership Group',
    matchOr: 'name.ilike.%Blackpool Business Leadership%,website.ilike.%bblg.co.uk%',
    nameMatch: /blackpool business leadership/i,
    website: 'https://bblg.co.uk/',
    email: 'info@bblg.co.uk',
    description:
      'Blackpool Business Leadership Group (BBLG) brings Fylde Coast businesses together with public and voluntary partners around Blackpool’s regeneration — free membership and six breakfast meetings a year.',
    logoUrl: null,
  });
  if (!APPLY || organiserId === 'dry-run:new') {
    if (!APPLY) console.log('  · would publish 29 Jan 2027 breakfast');
    return;
  }

  await publishOccurrences(
    sb,
    organiserId,
    {
      title: 'BBLG Breakfast Meeting — Blackpool FC',
      titleMatch: 'BBLG Breakfast',
      eventType: 'Meeting',
      venue: 'Blackpool FC',
      addressLine1: 'Bloomfield Road',
      city: 'Blackpool',
      postcode: 'FY1 6JJ',
      bookingUrl: 'https://bblg.co.uk/become-a-member/',
      priceLabel: 'Free',
      description:
        'Blackpool Business Leadership Group breakfast — Friday 29 January 2027 at Blackpool FC. Breakfast from 7:30am; meeting from 8:30am. Free for Fylde Coast businesses (and regional firms operating in Blackpool). Join BBLG for invitations to six breakfasts a year and regeneration updates. Sign up at bblg.co.uk. Search for BBLG Blackpool breakfast, Blackpool FC business networking or Blackpool Business Leadership Group.',
    },
    [occ('2027-01-29', '07:30:00', '09:30:00')],
    'https://bblg.co.uk/'
  );
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run');
  await extendPropertyPoppadoms(sb);
  await importBusinessBreakfast(sb);
  await importBniGrand(sb);
  await importShoutBlackpool(sb);
  await importBblg(sb);
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
