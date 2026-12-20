#!/usr/bin/env node
/**
 * Aviation batch (untagged niches — same as The Aviation Network):
 * - Aviation Network Group → International listings (MRO side events)
 * - The Aviation Club UK → UK lunches + Dublin Dinner (intl)
 * - British Aviation Group → UK networking / calendar highlights + PTE Amsterdam (intl)
 *
 *   node scripts/import-aviation-batch-ang-club-bag-events.js
 *   node scripts/import-aviation-batch-ang-club-bag-events.js --apply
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
const { normalizeEventType } = require('../api/_lib/event-types');
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');
const { createAdminInternationalEventListing } = require('../api/_lib/international-event-listings');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'aviation-ang-club-bag';
const TODAY = '2026-12-11';
const EMPTY_INDUSTRIES = [];

const ANG_LOGO = 'https://aviationnetworkgroup.co.uk/assets/pwa/icon-192.png';
const CLUB_LOGO =
  'https://www.aviationclub.org.uk/wp-content/themes/surgeon/library/images/the-aviation-club-uk.png';
const BAG_LOGO = 'https://www.britishaviationgroup.co.uk/wp-content/uploads/2019/11/contact-us-logo.png';
const BAG_DINNER_IMG =
  'https://www.britishaviationgroup.co.uk/wp-content/uploads/2025/10/bag-dinner-3.jpg';
const BAG_HEADER =
  'https://www.britishaviationgroup.co.uk/wp-content/uploads/2024/04/iStock-857615704-header.jpg';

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
  let orgId = block.organiserId || null;
  if (!orgId) {
    const { data: existing } = await sb
      .from('organisers')
      .select('id, name')
      .ilike('name', block.organiserName)
      .limit(8);
    const exact = (existing || []).find(
      (o) => String(o.name || '').toLowerCase() === block.organiserName.toLowerCase()
    );
    orgId = (exact || (existing && existing[0]) || {}).id || null;
  }

  if (!APPLY) {
    console.log(orgId ? '  · org exists: ' + orgId : '  · would create: ' + block.organiserName);
    return orgId || 'dry-run:new';
  }

  if (!orgId) {
    const org = await createGroup({
      name: block.organiserName,
      website: block.website || null,
      description: block.description || null,
      contactEmail: block.email || null,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: EMPTY_INDUSTRIES,
      logoUrl: block.logoUrl || null,
    });
    orgId = org.id;
    console.log('  · created ' + orgId);
  } else {
    const patch = {
      listing_status: 'published',
      website: block.website || null,
      description: block.description || null,
      industries: EMPTY_INDUSTRIES,
    };
    if (block.email) {
      patch.email = block.email;
      patch.contact_email = block.email;
    }
    if (block.logoUrl) patch.photo_url = block.logoUrl;
    const { error } = await sb.from('organisers').update(patch).eq('id', orgId);
    if (error) console.warn('  org patch failed', error.message);
    else console.log('  · organiser refreshed');
  }
  await assignUniqueOrganiserSlug(sb, orgId, block.organiserName);
  return orgId;
}

async function publishUk(sb, organiserId, spec) {
  if (spec.day < TODAY) {
    console.log('  · skip past: ' + spec.title);
    return;
  }
  const imageUrl = eventImageDbValue(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return;
  }
  const eventType = normalizeEventType(spec.eventType || 'Meeting');
  const endDay = spec.endDay || spec.day;
  const occurrences = [
    {
      date: spec.day + 'T' + (spec.start || '09:00:00'),
      endDate: endDay + 'T' + (spec.end || '17:00:00'),
    },
  ];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 36),
    occurrences,
    apply: APPLY,
  });
  console.log(
    '  · ' +
      spec.title +
      ' — missing ' +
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
            image_url: imageUrl,
            photo_url: imageUrl,
            description: spec.description,
            event_type: eventType,
            industries: EMPTY_INDUSTRIES,
            ends_at: endDay + 'T' + (spec.end || '17:00:00'),
          })
          .eq('id', row.id);
      }
    }
    return;
  }

  if (!APPLY) {
    console.log(
      '    would publish UK | ' +
        (spec.priceLabel || '') +
        ' | ' +
        (spec.city || '') +
        ' | ' +
        (spec.bookingUrl || '')
    );
    return;
  }

  const geo = await enrichGeo(spec);
  const seriesGroupId = plan.seriesGroupId || resolveSeriesGroupId(null, 1);
  const ev = await createEvent({
    title: spec.title,
    groupId: organiserId,
    type: eventType,
    eventFormat: 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
    industries: EMPTY_INDUSTRIES,
    seriesGroupId,
    date: occurrences[0].date,
    endDate: occurrences[0].endDate,
  });

  const day = String(ev.date || ev.starts_at || spec.day).slice(0, 10);
  const patch = {
    location_label: geo.location || geo.city,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    image_url: imageUrl,
    photo_url: imageUrl,
    event_type: eventType,
    description: spec.description,
    meeting_type: 'In person',
    industries: EMPTY_INDUSTRIES,
  };
  if (geo.city) patch.city = geo.city;
  if (geo.venue) patch.venue = geo.venue;
  if (geo.addressLine1) patch.address = geo.addressLine1;
  if (geo.postcode) patch.postcode = geo.postcode;
  if (geo.outcode) patch.outcode = geo.outcode;
  if (geo.regionSlug) patch.region_slug = geo.regionSlug;
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;
  const { error } = await sb.from('events').update(patch).eq('id', ev.id);
  if (error) console.warn('    patch failed', error.message);
  await applyLinkOut(
    sb,
    ev.id,
    spec.bookingUrl,
    spec.priceLabel,
    sourceId(organiserId, day, spec.title)
  );
  console.log('    published UK 1');
}

async function importIntl(sb, specs) {
  console.log('\n=== International listings (' + specs.length + ') ===');
  const urls = specs.map((e) => e.externalUrl);
  const { data: existing } = await sb
    .from('international_event_listings')
    .select('id,external_url,starts_on,title')
    .in('external_url', urls);
  const byUrl = new Map((existing || []).map((r) => [String(r.external_url || ''), r]));

  for (const spec of specs) {
    const hit = byUrl.get(spec.externalUrl);
    if (hit) {
      console.log('  · skip intl (exists): ' + spec.title);
      continue;
    }
    if (!APPLY) {
      console.log(
        '  · would add intl: ' +
          spec.title +
          ' | ' +
          spec.city +
          ', ' +
          spec.countryCode +
          ' | ' +
          spec.startsOn +
          ' ' +
          (spec.startsAtLocal || '')
      );
      continue;
    }
    const result = await createAdminInternationalEventListing(
      {
        title: spec.title,
        startsOn: spec.startsOn,
        endsOn: spec.endsOn || spec.startsOn,
        startsAtLocal: spec.startsAtLocal || null,
        city: spec.city,
        countryCode: spec.countryCode,
        countryName: spec.countryName,
        organiserName: spec.organiserName,
        organiserWebsite: spec.organiserWebsite,
        description: spec.description,
        externalUrl: spec.externalUrl,
        imageUrl: spec.imageUrl,
        status: 'approved',
        email: spec.email,
        contactName: spec.organiserName,
      },
      { email: 'admin@import' }
    );
    if (!result.ok) {
      console.warn('  · intl failed: ' + spec.title + ' — ' + (result.message || result.error));
      continue;
    }
    console.log('  · published intl: ' + spec.title);
  }
}

const ANG_INTL = [
  {
    title: 'ANG Midnight Mirage — MRO Middle East 2027',
    startsOn: '2027-02-02',
    endsOn: '2027-02-03',
    startsAtLocal: '20:00',
    city: 'Dubai',
    countryCode: 'AE',
    countryName: 'United Arab Emirates',
    organiserName: 'Aviation Network Group',
    organiserWebsite: 'https://aviationnetworkgroup.co.uk/',
    email: 'info@aviationnetworkgroup.co.uk',
    externalUrl: 'https://aviationnetworkgroup.co.uk/events/ang-midnight-mirage',
    imageUrl: 'https://aviationnetworkgroup.co.uk/assets/admin/img/event/thumbnail/1784192942.png',
    description:
      'ANG Midnight Mirage — Tuesday 2 February 2027, 20:00–midnight at Buddha-Bar, Grosvenor House Dubai (Al Emreef Street), during MRO Middle East.\n\n' +
      'Exclusive Aviation Network Group evening: four-hour open bar, hot and cold food stations, dining area and entertainment for senior aviation / MRO professionals. Tickets £269. Dress: Dubai chic.\n\n' +
      'Book via https://aviationnetworkgroup.co.uk/events/ang-midnight-mirage — info@aviationnetworkgroup.co.uk',
  },
  {
    title: 'Cigars & Guitars — MRO Americas 2027',
    startsOn: '2027-04-12',
    endsOn: '2027-04-13',
    startsAtLocal: '20:00',
    city: 'Orlando',
    countryCode: 'US',
    countryName: 'United States',
    organiserName: 'Aviation Network Group',
    organiserWebsite: 'https://aviationnetworkgroup.co.uk/',
    email: 'info@aviationnetworkgroup.co.uk',
    externalUrl:
      'https://aviationnetworkgroup.co.uk/events/cigars-and-guitars-mro-americas-2027',
    imageUrl: 'https://aviationnetworkgroup.co.uk/assets/admin/img/event/thumbnail/1794835720.png',
    description:
      'Cigars & Guitars — Monday 12 April 2027, 20:00–midnight at Kings Dining & Entertainment, 8255 International Drive, Orlando, FL 32819, during MRO Americas.\n\n' +
      'Live country music, cigar rolling, unlimited bowling/gaming, food and bar — aviation networking night from Aviation Network Group. Tickets £269.\n\n' +
      'Book via https://aviationnetworkgroup.co.uk/events/cigars-and-guitars-mro-americas-2027 — info@aviationnetworkgroup.co.uk',
  },
  {
    title: 'Close Encounters of the MRO Kind — MRO Asia Pacific 2027',
    startsOn: '2027-09-22',
    endsOn: '2027-09-23',
    startsAtLocal: '20:00',
    city: 'Singapore',
    countryCode: 'SG',
    countryName: 'Singapore',
    organiserName: 'Aviation Network Group',
    organiserWebsite: 'https://aviationnetworkgroup.co.uk/',
    email: 'info@aviationnetworkgroup.co.uk',
    externalUrl:
      'https://aviationnetworkgroup.co.uk/events/close-encounters-of-the-mro-kind-mro-asia-pacific-2027',
    imageUrl:
      'https://aviationnetworkgroup.co.uk/assets/admin/img/event/thumbnail/mro-asia-pacific-2027-close-encounters-thumbnail-320x320-v2.jpg',
    description:
      'Close Encounters of the MRO Kind — Wednesday 22 September 2027, 20:00–midnight at LeVeL33, 8 Marina Boulevard, Marina Bay Financial Centre, Singapore, during MRO Asia Pacific.\n\n' +
      'Open bar, canapés, live entertainment, DJ and gaming with aviation networking above Marina Bay. Tickets £269. Smart casual.\n\n' +
      'Book via https://aviationnetworkgroup.co.uk/events/close-encounters-of-the-mro-kind-mro-asia-pacific-2027 — info@aviationnetworkgroup.co.uk',
  },
  {
    title: 'ANG Studio 54 — MRO Europe 2027',
    startsOn: '2027-10-20',
    endsOn: '2027-10-21',
    startsAtLocal: '20:00',
    city: 'Amsterdam',
    countryCode: 'NL',
    countryName: 'Netherlands',
    organiserName: 'Aviation Network Group',
    organiserWebsite: 'https://aviationnetworkgroup.co.uk/',
    email: 'info@aviationnetworkgroup.co.uk',
    externalUrl: 'https://aviationnetworkgroup.co.uk/events/ang-studio-54-mro-europe-2027',
    imageUrl:
      'https://aviationnetworkgroup.co.uk/assets/admin/img/event/thumbnail/mro-europe-2027-studio-54-487.png',
    description:
      'ANG Studio 54 — Wednesday 20 October 2027, 20:00–midnight in Amsterdam (De Hallen Studios) during MRO Europe.\n\n' +
      '1970s disco-themed Aviation Network Group night: unlimited drinks, canapés, hot/cold food, live entertainment and DJ. Tickets £269. Smart casual / 70s glamour welcome.\n\n' +
      'Book via https://aviationnetworkgroup.co.uk/events/ang-studio-54-mro-europe-2027 — info@aviationnetworkgroup.co.uk',
  },
];

const CLUB_DUBLIN_INTL = {
  title: 'Aviation Club UK Dublin Dinner 2027',
  startsOn: '2027-01-24',
  endsOn: '2027-01-24',
  startsAtLocal: '19:00',
  city: 'Dublin',
  countryCode: 'IE',
  countryName: 'Ireland',
  organiserName: 'The Aviation Club UK',
  organiserWebsite: 'https://www.aviationclub.org.uk/',
  email: 'philippa@aviationclub.org.uk',
  externalUrl:
    'https://www.aviationclub.org.uk/event-details/dublin-dinner-sunday-24-january-2027/',
  imageUrl: CLUB_LOGO,
  description:
    'Aviation Club UK Dublin Dinner — Sunday 24 January 2027, 19:00–22:00 at the Royal Dublin Society (RDS) Great Hall, Merrion Road, Ballsbridge, Dublin D04 AK83.\n\n' +
    'Honoured guest speaker Firoz Tarapore, CEO Dubai Aerospace Enterprise (DAE). Club hospitality and aviation industry networking in Dublin.\n\n' +
    'Book via https://www.aviationclub.org.uk/event-details/dublin-dinner-sunday-24-january-2027/ — philippa@aviationclub.org.uk',
};

const BAG_PTE_INTL = {
  title: 'BAG at Passenger Terminal World Expo 2027',
  startsOn: '2027-04-06',
  endsOn: '2027-04-08',
  startsAtLocal: '09:00',
  city: 'Amsterdam',
  countryCode: 'NL',
  countryName: 'Netherlands',
  organiserName: 'British Aviation Group',
  organiserWebsite: 'https://www.britishaviationgroup.co.uk/',
  email: 'contact@britishaviationgroup.co.uk',
  externalUrl:
    'https://members.britishaviationgroup.co.uk/industry-events/event/view/slug/passenger-terminal-world-expo-pte-2027',
  imageUrl: BAG_HEADER,
  description:
    'British Aviation Group stand at Passenger Terminal World Expo (PTE) 2027 — 6–8 April 2027, Amsterdam, The Netherlands.\n\n' +
    'Part of the BAG 2027 events calendar for UK aviation supply-chain companies engaging airports and terminal operators internationally.\n\n' +
    'Details via https://www.britishaviationgroup.co.uk/future-events/ and the BAG Events Calendar 2027 — contact@britishaviationgroup.co.uk',
};

function clubLunch(day, dateLabel, speakerLine) {
  return {
    title: 'Aviation Club UK Lunch — ' + speakerLine,
    titleMatch: 'Aviation Club UK Lunch — ' + speakerLine.slice(0, 28),
    day,
    start: '12:00:00',
    end: '15:00:00',
    venue: 'Royal Over-Seas League',
    addressLine1: 'Over-Seas House, 6 Park Place, St James’s',
    city: 'London',
    postcode: 'SW1A 1LR',
    eventType: 'Meeting',
    priceLabel: 'From £110',
    bookingUrl: 'https://www.aviationclub.org.uk/club-lunches/',
    imageUrl: CLUB_LOGO,
    description:
      'Aviation Club UK lunch — ' +
      dateLabel +
      ' at the Royal Over-Seas League, Over-Seas House, 6 Park Place, St James’s, London SW1A 1LR (or RAC Pall Mall for selected dates).\n\n' +
      'Pre-lunch drinks from noon, then a three-course lunch with wine and guest speaker ' +
      speakerLine +
      '. Open to members and their invited guests — typically ~100 attendees. Finishes by 15:00.\n\n' +
      'Member tickets £110 inc VAT; guest tickets £130. Book via https://www.aviationclub.org.uk/club-lunches/ — philippa@aviationclub.org.uk\n\n' +
      'Ideal for aviation industry networking lunches in St James’s, Aviation Club UK hospitality, or Pall Mall aerospace networking.',
  };
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry-run (pass --apply to write)');

  // ——— Aviation Network Group (international only) ———
  console.log('\n=== Aviation Network Group (organiser record) ===');
  await ensureOrganiser(sb, {
    organiserName: 'Aviation Network Group',
    website: 'https://aviationnetworkgroup.co.uk/',
    email: 'info@aviationnetworkgroup.co.uk',
    logoUrl: ANG_LOGO,
    description:
      'Aviation Network Group (ANG) — exclusive networking evenings for senior aviation and MRO professionals alongside major global exhibitions including MRO Middle East, Americas, Asia Pacific and Europe.',
  });
  await importIntl(sb, ANG_INTL);

  // ——— The Aviation Club UK ———
  console.log('\n=== The Aviation Club UK ===');
  const clubId = await ensureOrganiser(sb, {
    organiserName: 'The Aviation Club UK',
    website: 'https://www.aviationclub.org.uk/',
    email: 'philippa@aviationclub.org.uk',
    logoUrl: CLUB_LOGO,
    description:
      'The Aviation Club UK — club lunches, Young Aviation Professionals receptions, forums and international dinners for aerospace and aviation professionals. Members and invited guests welcome at most functions.',
  });

  await importIntl(sb, [CLUB_DUBLIN_INTL]);

  for (const spec of [
    clubLunch('2027-02-24', 'Wednesday 24 February 2027', 'Gael Meheust, CFM'),
    clubLunch('2027-04-21', 'Wednesday 21 April 2027', 'Martin Gauss, Golf Air'),
    clubLunch(
      '2027-06-29',
      'Tuesday 29 June 2027',
      'Marcus Schnabel, SunExpress Airlines'
    ),
    clubLunch('2027-11-10', 'Wednesday 10 November 2027', 'Ole Orver, oneWorld'),
    clubLunch('2027-12-09', 'Thursday 9 December 2027', 'Sir Jeremy Quinn, Boeing'),
  ]) {
    await publishUk(sb, clubId, spec);
  }

  // ——— British Aviation Group ———
  console.log('\n=== British Aviation Group ===');
  const bagId = await ensureOrganiser(sb, {
    organiserName: 'British Aviation Group',
    website: 'https://www.britishaviationgroup.co.uk/',
    email: 'contact@britishaviationgroup.co.uk',
    logoUrl: BAG_LOGO,
    description:
      'British Aviation Group (BAG) — the UK aerospace and aviation trade association supporting members to win business in the UK and overseas through networking, missions, seminars and the annual BAG programme.',
  });

  await publishUk(sb, bagId, {
    title: 'BIST U.S & BAG US-UK Airport Exchange Reception',
    titleMatch: 'BIST U.S & BAG US-UK Airport',
    day: '2027-01-27',
    start: '18:00:00',
    end: '21:00:00',
    venue: 'Westminster (venue TBC)',
    city: 'London',
    eventType: 'Meeting',
    priceLabel: 'EOI',
    bookingUrl:
      'https://www.britishaviationgroup.co.uk/future-events/expression-of-interest-bist-u-s-bag-us-uk-airport-exchange-reception/',
    imageUrl: BAG_HEADER,
    description:
      'BIST U.S & BAG US-UK Airport Exchange Reception — evening of Wednesday 27 January 2027 in Westminster, London (venue released in January).\n\n' +
      'Part of the Department for Business, Innovation, Science and Trade U.S / BAG US-UK Airport Exchange visit (25–28 January 2027). Networking reception for qualifying aviation and airport stakeholders.\n\n' +
      'Expression of interest via https://www.britishaviationgroup.co.uk/future-events/expression-of-interest-bist-u-s-bag-us-uk-airport-exchange-reception/ — contact@britishaviationgroup.co.uk\n\n' +
      'Looking for BAG airport networking in London, a US-UK aviation exchange reception, or British Aviation Group January 2027 events?',
  });

  await publishUk(sb, bagId, {
    title: 'BAG Members Day 2027',
    titleMatch: 'BAG Members Day',
    day: '2027-02-10',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Turner & Townsend',
    city: 'London',
    eventType: 'Meeting',
    priceLabel: 'Members',
    bookingUrl: 'https://www.britishaviationgroup.co.uk/future-events/bag-events-calendar-2027/',
    imageUrl: BAG_LOGO,
    description:
      'BAG Members Day — Wednesday 10 February 2027 at Turner & Townsend, London.\n\n' +
      'Flagship British Aviation Group members day from the 2027 BAG Events Calendar — networking and programme updates for UK aviation supply-chain companies.\n\n' +
      'Calendar and membership details: https://www.britishaviationgroup.co.uk/future-events/bag-events-calendar-2027/ (PDF calendar) — contact@britishaviationgroup.co.uk\n\n' +
      'Ideal for BAG members seeking the Members Day in London or the British Aviation Group 2027 programme.',
  });

  await publishUk(sb, bagId, {
    title: 'BAG Northern Region Networking Reception',
    titleMatch: 'BAG Northern Region Networking',
    day: '2027-03-01',
    start: '18:00:00',
    end: '21:00:00',
    venue: 'Northern Region (see BAG)',
    city: 'United Kingdom',
    eventType: 'Meeting',
    priceLabel: 'Members',
    bookingUrl: 'https://www.britishaviationgroup.co.uk/future-events/bag-events-calendar-2027/',
    imageUrl: BAG_LOGO,
    description:
      'BAG Northern Region Networking Reception — Monday 1 March 2027 (venue via BAG members communications).\n\n' +
      'Regional networking reception for British Aviation Group members and guests in the Northern region, listed on the BAG Events Calendar 2027.\n\n' +
      'Details: https://www.britishaviationgroup.co.uk/future-events/bag-events-calendar-2027/ — contact@britishaviationgroup.co.uk',
  });

  await publishUk(sb, bagId, {
    title: 'Sustainable Aviation Fuel Supply Chain Initiative 2027',
    titleMatch: 'Sustainable Aviation Fuel Supply',
    day: '2027-03-09',
    start: '09:30:00',
    end: '17:00:00',
    venue: 'The Bridgewater Hall',
    addressLine1: 'Lower Mosley Street',
    city: 'Manchester',
    postcode: 'M2 3WS',
    eventType: 'Conference',
    priceLabel: 'EOI',
    bookingUrl:
      'https://www.britishaviationgroup.co.uk/future-events/sustainable-aviation-fuel-supply-chain-initiative-2027/',
    imageUrl: BAG_HEADER,
    description:
      'Sustainable Aviation Fuel Supply Chain Initiative 2027 — Monday 9 March 2027, 09:30–17:00 at The Bridgewater Hall, Lower Mosley Street, Manchester M2 3WS.\n\n' +
      'Hear from industry leaders, investors, government representatives and project developers shaping sustainable aviation in the UK and internationally, with networking across the SAF ecosystem.\n\n' +
      'Expression of interest via https://www.britishaviationgroup.co.uk/future-events/sustainable-aviation-fuel-supply-chain-initiative-2027/ — contact@britishaviationgroup.co.uk\n\n' +
      'Searching for a SAF conference in Manchester, British Aviation Group sustainable aviation events, or Bridgewater Hall aviation networking in March 2027?',
  });

  await publishUk(sb, bagId, {
    title: 'BAG & Pinsent Masons Summer Seminar and Networking Reception',
    titleMatch: 'BAG & Pinsent Masons Summer',
    day: '2027-06-24',
    start: '16:00:00',
    end: '20:00:00',
    venue: 'Pinsent Masons',
    city: 'London',
    eventType: 'Seminar',
    priceLabel: 'Members',
    bookingUrl: 'https://www.britishaviationgroup.co.uk/future-events/bag-events-calendar-2027/',
    imageUrl: BAG_HEADER,
    description:
      'BAG & Pinsent Masons Summer Seminar and Networking Reception — Thursday 24 June 2027 (London; exact venue via BAG).\n\n' +
      'Summer seminar and networking reception for British Aviation Group members, hosted with Pinsent Masons, listed on the BAG Events Calendar 2027.\n\n' +
      'Calendar: https://www.britishaviationgroup.co.uk/future-events/bag-events-calendar-2027/ — contact@britishaviationgroup.co.uk\n\n' +
      'Ideal for BAG summer networking in London or Pinsent Masons aviation seminar dates in June 2027.',
  });

  await publishUk(sb, bagId, {
    title: 'BAG Annual Dinner 2027',
    titleMatch: 'BAG Annual Dinner',
    day: '2027-09-29',
    start: '18:30:00',
    end: '23:00:00',
    venue: 'London (see BAG)',
    city: 'London',
    eventType: 'Meeting',
    priceLabel: 'Members',
    bookingUrl: 'https://www.britishaviationgroup.co.uk/future-events/bag-events-calendar-2027/',
    imageUrl: BAG_DINNER_IMG,
    description:
      'BAG Annual Dinner — Wednesday 29 September 2027 (alongside the BAG Board & Annual Meeting), London.\n\n' +
      'The British Aviation Group’s flagship annual dinner for members and guests — hospitality and networking across the UK aviation supply chain.\n\n' +
      'Details and membership: https://www.britishaviationgroup.co.uk/future-events/bag-events-calendar-2027/ — contact@britishaviationgroup.co.uk\n\n' +
      'Looking for the BAG Annual Dinner 2027, British Aviation Group black-tie networking, or September aviation dinners in London?',
  });

  await importIntl(sb, [BAG_PTE_INTL]);

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
