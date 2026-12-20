#!/usr/bin/env node
/**
 * Aviation & Aerospace wave 2: RAeS, Airlines UK, AirportsUK, UKspace,
 * Aerospace Wales Forum, Make UK Defence, Farnborough International,
 * Routes, Space-Comm Expo. (WEAF skipped — now ADS South West.)
 *
 *   node scripts/import-aerospace-wave2-events.js
 *   node scripts/import-aerospace-wave2-events.js --apply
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
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');
const { createAdminInternationalEventListing } = require('../api/_lib/international-event-listings');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'aerospace-wave2';
const TODAY = '2026-12-11';
const AVIATION = normalizeEventNicheTags(['Aviation & Aerospace']);

const RAES_IMG = 'https://www.google.com/s2/favicons?domain=aerosociety.com&sz=256';
const AIRLINES_UK_LOGO =
  'https://airlinesuk.org/wp-content/uploads/2016/11/airlinesuk-logo-block.jpg';
const AIRPORTS_UK_LOGO =
  'https://airportsuk.org/wp-content/uploads/2024/03/Aoa-logo-1-e1719519452557-300x300.png';
const UKSPACE_LOGO = 'https://www.ukspace.org/wp-content/uploads/2019/02/UKSpace_Logo_RGB.png';
const AWF_LOGO =
  'https://www.aerospacewalesforum.com/wp-content/uploads/2025/06/aerospace-wales-logo-grey.png';
const MAKEUK_IMG = 'https://www.google.com/s2/favicons?domain=makeuk.org&sz=256';
const FIA_IMG = 'https://www.google.com/s2/favicons?domain=farnboroughairshow.com&sz=256';
const ROUTES_LOGO = 'https://static.routesonline.com/images/common/logo.png';
const SPACECOMM_IMG =
  'https://www.google.com/s2/favicons?domain=space-comm.com&sz=256';
const E4E_IMG =
  'https://www.ukspace.org/wp-content/uploads/2026/12/Engineering4Extremes-2027-logo_1200.jpg';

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
  if (/^online$/i.test(city) || /^online$/i.test(spec.eventFormat || '')) {
    return {
      venue: venue || 'Online',
      addressLine1: '',
      city: 'Online',
      postcode: '',
      location: 'Online',
      outcode: '',
      lat: null,
      lng: null,
      regionSlug: '',
    };
  }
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
      industries: AVIATION,
      logoUrl: block.logoUrl || null,
    });
    orgId = org.id;
    console.log('  · created ' + orgId);
  } else {
    const patch = {
      listing_status: 'published',
      website: block.website || null,
      description: block.description || null,
      industries: AVIATION,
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
  const isOnline =
    /^online$/i.test(spec.city || '') || /^online$/i.test(spec.eventFormat || '');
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
        const patch = {
          image_url: imageUrl,
          photo_url: imageUrl,
          description: spec.description,
          event_type: eventType,
          industries: AVIATION,
          ends_at: endDay + 'T' + (spec.end || '17:00:00'),
        };
        if (isOnline) patch.meeting_type = 'Online';
        await sb.from('events').update(patch).eq('id', row.id);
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
    eventFormat: isOnline ? 'Online' : 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
    industries: AVIATION,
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
    meeting_type: isOnline ? 'Online' : 'In person',
    industries: AVIATION,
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
  console.log('\n=== International (' + specs.length + ') ===');
  const urls = specs.map((e) => e.externalUrl);
  const { data: existing } = await sb
    .from('international_event_listings')
    .select('id,external_url,title')
    .in('external_url', urls);
  const byUrl = new Map((existing || []).map((r) => [String(r.external_url || ''), r]));

  for (const spec of specs) {
    if (byUrl.get(spec.externalUrl)) {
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
          spec.startsOn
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

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry-run (pass --apply to write)');
  console.log('Niche:', AVIATION.join(', '));

  // ——— Royal Aeronautical Society ———
  console.log('\n=== Royal Aeronautical Society ===');
  const raesId = await ensureOrganiser(sb, {
    organiserName: 'Royal Aeronautical Society',
    website: 'https://www.aerosociety.com/events-calendar/',
    email: 'events@aerosociety.com',
    logoUrl: RAES_IMG,
    description:
      'Royal Aeronautical Society (RAeS) — the world’s only professional body dedicated to the aerospace community, with conferences, named lectures and the Annual Banquet at No.4 Hamilton Place and partner venues.',
  });

  await publishUk(sb, raesId, {
    title: 'RAeS Weapons Systems & Technology Conference: Long Range Attack',
    titleMatch: 'RAeS Weapons Systems & Technology',
    day: '2027-03-04',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Royal Aeronautical Society Headquarters',
    addressLine1: 'No.4 Hamilton Place',
    city: 'London',
    postcode: 'W1J 7BQ',
    eventType: 'Conference',
    priceLabel: 'From £245',
    bookingUrl:
      'https://www.aerosociety.com/events-calendar/raes-weapons-systems-technology-conference-long-range-attack/',
    imageUrl: RAES_IMG,
    description:
      'RAeS Weapons Systems & Technology Conference: Long Range Attack — Thursday 4 March 2027 at No.4 Hamilton Place, London W1J 7BQ.\n\n' +
      'Defence leaders, military users, government and industry on UK long-range strike programmes. Early bird from £245 (+VAT) for RAeS members until 4 January 2027.\n\n' +
      'Book via https://www.aerosociety.com/events-calendar/raes-weapons-systems-technology-conference-long-range-attack/ — events@aerosociety.com',
  });

  await publishUk(sb, raesId, {
    title: 'RAeS Annual Banquet 2027',
    titleMatch: 'RAeS Annual Banquet 2027',
    day: '2027-05-13',
    start: '19:00:00',
    end: '01:00:00',
    endDay: '2027-05-14',
    venue: 'InterContinental London Park Lane',
    addressLine1: 'One Hamilton Place, Park Lane',
    city: 'London',
    postcode: 'W1J 7QY',
    eventType: 'Meeting',
    priceLabel: 'From £260',
    bookingUrl: 'https://www.aerosociety.com/events-calendar/raes-annual-banquet-2027/',
    imageUrl: RAES_IMG,
    description:
      'RAeS Annual Banquet 2027 — Thursday 13 May 2027 at InterContinental London Park Lane, One Hamilton Place, London W1J 7QY.\n\n' +
      'Premier aerospace hospitality: drinks reception, four-course dinner and late bar until 01:00. Early bird member tickets from £260 (+VAT).\n\n' +
      'https://www.aerosociety.com/events-calendar/raes-annual-banquet-2027/ — events@aerosociety.com',
  });

  await publishUk(sb, raesId, {
    title: '5th RAeS Future Air and Space Defence Summit 2027',
    titleMatch: 'RAeS Future Air and Space Defence',
    day: '2027-05-26',
    endDay: '2027-05-27',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Royal Aeronautical Society Headquarters',
    addressLine1: 'No.4 Hamilton Place',
    city: 'London',
    postcode: 'W1J 7BQ',
    eventType: 'Conference',
    priceLabel: 'From £310',
    bookingUrl:
      'https://www.aerosociety.com/events-calendar/5th-raes-future-air-and-space-defence-summit-2027/',
    imageUrl: RAES_IMG,
    description:
      '5th RAeS Future Air and Space Defence Summit — 26–27 May 2027 at No.4 Hamilton Place, London W1J 7BQ.\n\n' +
      'Two-day summit for military, government, primes and SMEs on future air and space power. Early bird members from £310 (+VAT).\n\n' +
      'https://www.aerosociety.com/events-calendar/5th-raes-future-air-and-space-defence-summit-2027/ — events@aerosociety.com',
  });

  await publishUk(sb, raesId, {
    title: 'RAeS Flight Simulation Conference 2027',
    titleMatch: 'RAeS Flight Simulation Conference',
    day: '2027-10-05',
    endDay: '2027-10-06',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Royal Aeronautical Society Headquarters',
    addressLine1: 'No.4 Hamilton Place',
    city: 'London',
    postcode: 'W1J 7BQ',
    eventType: 'Conference',
    priceLabel: 'From £310',
    bookingUrl:
      'https://www.aerosociety.com/events-calendar/raes-flight-simulation-conference-2027/',
    imageUrl: RAES_IMG,
    description:
      'RAeS Flight Simulation Conference 2027 — 5–6 October 2027 at No.4 Hamilton Place, London (hybrid options available).\n\n' +
      'Regulators, manufacturers, airlines, military and training organisations on flight simulation. Early bird in-person from £310 (+VAT).\n\n' +
      'https://www.aerosociety.com/events-calendar/raes-flight-simulation-conference-2027/ — events@aerosociety.com',
  });

  await publishUk(sb, raesId, {
    title: 'RAeS Edwin A Link Named Lecture 2027',
    titleMatch: 'RAeS Edwin A Link Named Lecture',
    day: '2027-10-05',
    start: '17:00:00',
    end: '19:30:00',
    venue: 'Royal Aeronautical Society Headquarters',
    addressLine1: 'No.4 Hamilton Place',
    city: 'London',
    postcode: 'W1J 7BQ',
    eventType: 'Seminar',
    priceLabel: 'See website',
    bookingUrl: 'https://www.aerosociety.com/events-calendar/raes-edwin-a-link-named-lecture-2027/',
    imageUrl: RAES_IMG,
    description:
      'RAeS Edwin A. Link Named Lecture 2027 — Tuesday 5 October 2027, 17:00–19:30 at No.4 Hamilton Place, London W1J 7BQ.\n\n' +
      'Evening lecture and drinks reception on simulation and the future of flight training.\n\n' +
      'https://www.aerosociety.com/events-calendar/raes-edwin-a-link-named-lecture-2027/ — events@aerosociety.com',
  });

  // ——— Airlines UK (no 2027 date published yet) ———
  console.log('\n=== Airlines UK ===');
  await ensureOrganiser(sb, {
    organiserName: 'Airlines UK',
    website: 'https://www.airlinesuk.org/',
    email: 'info@airlinesuk.org',
    logoUrl: AIRLINES_UK_LOGO,
    description:
      'Airlines UK — trade association for UK-registered airlines. Hosts the annual Airlines conference (with IATA, BAR UK and FlightGlobal) on UK aviation competitiveness and policy.',
  });
  console.log('  · no Airlines 2027 date published yet (Airlines 2026 was 11 Nov) — organiser only');

  // ——— AirportsUK ———
  console.log('\n=== AirportsUK ===');
  const aoaId = await ensureOrganiser(sb, {
    organiserName: 'AirportsUK',
    website: 'https://airportsuk.org/events/',
    email: 'info@airportsuk.org',
    logoUrl: AIRPORTS_UK_LOGO,
    description:
      'AirportsUK (formerly Airport Operators Association) — trade body for UK airports, with an annual dinner, conferences and member forums.',
  });

  await publishUk(sb, aoaId, {
    title: 'AirportsUK Annual Dinner 2027',
    titleMatch: 'AirportsUK Annual Dinner 2027',
    day: '2027-04-13',
    start: '19:00:00',
    end: '23:59:00',
    venue: 'Grosvenor House London',
    addressLine1: '86-90 Park Lane',
    city: 'London',
    postcode: 'W1K 7TN',
    eventType: 'Meeting',
    priceLabel: 'From £456',
    bookingUrl: 'https://airportsuk.org/event/members-only-airportsuk-annual-dinner-2027/',
    imageUrl: AIRPORTS_UK_LOGO,
    description:
      'AirportsUK Annual Dinner 2027 — Tuesday 13 April 2027 from 19:00 at Grosvenor House, 86-90 Park Lane, London W1K 7TN.\n\n' +
      'Members-only flagship dinner for the UK airports community. Tickets from £456 (tables available). Early rates until 15 February 2027.\n\n' +
      'https://airportsuk.org/event/members-only-airportsuk-annual-dinner-2027/ — info@airportsuk.org',
  });

  // ——— UKspace ———
  console.log('\n=== UKspace ===');
  const ukspaceId = await ensureOrganiser(sb, {
    organiserName: 'UKspace',
    website: 'https://www.ukspace.org/events/',
    email: 'communications@ukspace.org',
    logoUrl: UKSPACE_LOGO,
    description:
      'UKspace — official trade association of the UK space industry, promoting conferences, expos and international collaboration for space companies.',
  });

  await publishUk(sb, ukspaceId, {
    title: 'Advanced Technology and Manufacturing Summit 2027',
    titleMatch: 'Advanced Technology and Manufacturing Summit',
    day: '2027-02-02',
    endDay: '2027-02-03',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'ICC Belfast',
    addressLine1: '2 Lanyon Place',
    city: 'Belfast',
    postcode: 'BT1 3WH',
    eventType: 'Conference',
    priceLabel: 'See website',
    bookingUrl: 'https://www.ukspace.org/event/advanced-technology-and-manufacturing-summit/',
    imageUrl: UKSPACE_LOGO,
    description:
      'Advanced Technology and Manufacturing Summit 2027 — 2–3 February 2027 at ICC Belfast, 2 Lanyon Place, BT1 3WH.\n\n' +
      'International convention for advanced manufacturing across aerospace, space, maritime and defence — conference day plus pre-scheduled B2B meetings. Listed by UKspace; register via https://atmsbelfast.com/\n\n' +
      'https://www.ukspace.org/event/advanced-technology-and-manufacturing-summit/ — communications@ukspace.org',
  });

  await publishUk(sb, ukspaceId, {
    title: 'EUCASS 2027 — European Conference for AeroSpace Sciences',
    titleMatch: 'EUCASS 2027',
    day: '2027-06-28',
    endDay: '2027-07-02',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Glasgow (see EUCASS)',
    city: 'Glasgow',
    eventType: 'Conference',
    priceLabel: 'See website',
    bookingUrl: 'https://www.ukspace.org/event/eucass-2027/',
    imageUrl: UKSPACE_LOGO,
    description:
      '12th European Conference for AeroSpace Sciences (EUCASS) 2027 — 28 June–2 July 2027 in Glasgow.\n\n' +
      'Major European aeronautics and space sciences conference. Further programme details via https://eucass2027.eu/\n\n' +
      'https://www.ukspace.org/event/eucass-2027/ — communications@ukspace.org',
  });

  await publishUk(sb, ukspaceId, {
    title: 'Engineered4Extremes Expo (E4E) 2027',
    titleMatch: 'Engineered4Extremes Expo',
    day: '2027-09-14',
    endDay: '2027-09-15',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Farnborough International Exhibition and Conference Centre',
    addressLine1: 'ETPS Road',
    city: 'Farnborough',
    postcode: 'GU14 6FD',
    eventType: 'Exhibition',
    priceLabel: 'See website',
    bookingUrl: 'https://www.ukspace.org/event/engineered4extremes-expo/',
    imageUrl: E4E_IMG,
    description:
      'Engineered4Extremes Expo (E4E) 2027 — 14–15 September 2027 at Farnborough International Exhibition and Conference Centre, GU14 6FD.\n\n' +
      'Expo for extreme-environment engineering and dual-use technology, listed by UKspace. Details: https://engineered4extremes-uk.com/\n\n' +
      'https://www.ukspace.org/event/engineered4extremes-expo/ — communications@ukspace.org',
  });

  // ——— Aerospace Wales Forum ———
  console.log('\n=== Aerospace Wales Forum ===');
  const awfId = await ensureOrganiser(sb, {
    organiserName: 'Aerospace Wales Forum',
    website: 'https://www.aerospacewalesforum.com/events/',
    email: 'enquiries@aerospacewales.aero',
    logoUrl: AWF_LOGO,
    description:
      'Aerospace Wales Forum — trade body for Wales’ aerospace, defence, MRO and space sectors, with expos, partner summits and member networking.',
  });

  await publishUk(sb, awfId, {
    title: 'Wales–India Aerospace Opportunities Webinar',
    titleMatch: 'Wales–India Aerospace Opportunities',
    day: '2026-12-15',
    start: '12:00:00',
    end: '12:40:00',
    venue: 'Online',
    city: 'Online',
    eventFormat: 'Online',
    eventType: 'Webinar',
    priceLabel: 'Free',
    bookingUrl: 'https://www.aerospacewalesforum.com/events/',
    imageUrl: AWF_LOGO,
    description:
      'Wales–India Aerospace Opportunities Webinar — Monday 15 December 2026, 12:00–12:40, online.\n\n' +
      'Aerospace Wales with Welsh Government and UKIBC on India aerospace opportunities.\n\n' +
      'https://www.aerospacewalesforum.com/events/ — enquiries@aerospacewales.aero',
  });

  await publishUk(sb, awfId, {
    title: 'Aerospace @ Wales Manufacturing & Supply Chain Conference 2027',
    titleMatch: 'Aerospace @ Wales Manufacturing',
    day: '2027-02-25',
    start: '09:00:00',
    end: '16:00:00',
    venue: 'International Convention Centre Wales',
    addressLine1: 'Coldra Wood',
    city: 'Newport',
    postcode: 'NP18 1DE',
    eventType: 'Conference',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.ie/e/aerospace-wales-manufacturing-supply-chain-conference-exhibition-2027-tickets-2002177547943',
    imageUrl: AWF_LOGO,
    description:
      'Aerospace & Security @ Wales Manufacturing & Supply Chain Conference & Exhibition 2027 — Thursday 25 February 2027, 09:00–16:00 at ICC Wales, Newport NP18 1DE.\n\n' +
      'Free industry day on aerospace manufacturing, engineering and supply chains within the wider Wales manufacturing conference.\n\n' +
      'Book free via Eventbrite — enquiries@aerospacewales.aero',
  });

  await publishUk(sb, awfId, {
    title: 'Aerospace Wales Expo — International Showcase 2027',
    titleMatch: 'Aerospace Wales Expo — International',
    day: '2027-03-24',
    start: '09:00:00',
    end: '22:00:00',
    venue: 'The Celtic Manor Resort',
    addressLine1: 'Coldra Woods',
    city: 'Newport',
    postcode: 'NP18 1HQ',
    eventType: 'Exhibition',
    priceLabel: 'From £750',
    bookingUrl:
      'https://www.aerospacewalesforum.com/event/aerospace-wales-expo-international-showcase-expo-2027/',
    imageUrl: AWF_LOGO,
    description:
      'Aerospace Wales Expo — International Showcase Expo 2027 — Wednesday 24 March 2027 at The Celtic Manor Resort, Newport NP18 1HQ.\n\n' +
      'Exhibition for aerospace, space and defence (members £750 / non-members £900 +VAT) plus gala dinner. Book via debs@aerospacewales.aero.\n\n' +
      'https://www.aerospacewalesforum.com/event/aerospace-wales-expo-international-showcase-expo-2027/ — enquiries@aerospacewales.aero',
  });

  // ——— Make UK Defence ———
  console.log('\n=== Make UK Defence ===');
  const mukdId = await ensureOrganiser(sb, {
    organiserName: 'Make UK Defence',
    website: 'https://www.makeuk.org/',
    email: 'defence@makeuk.org',
    logoUrl: MAKEUK_IMG,
    description:
      'Make UK Defence — champions the UK defence SME supply chain with networking, Fit for Defence webinars and pavilions at DPRTE and DSEI.',
  });

  await publishUk(sb, mukdId, {
    title: 'Make UK Defence — Fit for Defence Webinar',
    titleMatch: 'Make UK Defence — Fit for Defence',
    day: '2027-01-14',
    start: '10:00:00',
    end: '11:00:00',
    venue: 'Online',
    city: 'Online',
    eventFormat: 'Online',
    eventType: 'Webinar',
    priceLabel: 'See website',
    bookingUrl: 'https://www.makeuk.org/',
    imageUrl: MAKEUK_IMG,
    description:
      'Make UK Defence webinar — Can Your Business Deliver Its Next Stage of Growth? Fit for Defence with Goldratt UK — Wednesday 14 January 2027 (online).\n\n' +
      'Details and booking via Make UK Defence events — defence@makeuk.org',
  });

  await publishUk(sb, mukdId, {
    title: 'Make UK Defence Member Networking — Journey into Defence & Duality',
    titleMatch: 'Make UK Defence Member Networking',
    day: '2027-01-20',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'RML Group (see Make UK Defence)',
    city: 'United Kingdom',
    eventType: 'Meeting',
    priceLabel: 'Members',
    bookingUrl: 'https://www.makeuk.org/',
    imageUrl: MAKEUK_IMG,
    description:
      'Make UK Defence member networking — Journey into Defence & Duality at RML Group — Tuesday 20 January 2027.\n\n' +
      'Defence SME networking session. Contact defence@makeuk.org for booking.',
  });

  await publishUk(sb, mukdId, {
    title: 'Make UK Defence — Collaboration in the UK Defence Supply Chain',
    titleMatch: 'Make UK Defence — Collaboration in',
    day: '2027-02-10',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Independent Forgings and Alloys / Polar Technology',
    city: 'United Kingdom',
    eventType: 'Meeting',
    priceLabel: 'Members',
    bookingUrl: 'https://www.makeuk.org/',
    imageUrl: MAKEUK_IMG,
    description:
      'Make UK Defence — Collaboration in the UK Defence Supply Chain — Tuesday 10 February 2027 with Independent Forgings and Alloys Ltd and Polar Technology.\n\n' +
      'Supply-chain collaboration networking. Contact defence@makeuk.org.',
  });

  await publishUk(sb, mukdId, {
    title: 'DPRTE 2027 — Make UK Defence Pavilion',
    titleMatch: 'DPRTE 2027 — Make UK Defence',
    day: '2027-03-23',
    endDay: '2027-03-24',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Farnborough International Exhibition & Conference Centre',
    city: 'Farnborough',
    postcode: 'GU14 6FD',
    eventType: 'Exhibition',
    priceLabel: 'Pavilion stands',
    bookingUrl: 'https://www.dprte.co.uk/expo/',
    imageUrl: MAKEUK_IMG,
    description:
      'DPRTE 2027 — Make UK Defence Pavilion — 23–24 March 2027 at Farnborough International.\n\n' +
      'Managed exhibition pods for defence SMEs at the UK defence procurement marketplace. Contact defence@makeuk.org to book.\n\n' +
      'Show site: https://www.dprte.co.uk/expo/',
  });

  await publishUk(sb, mukdId, {
    title: 'DSEI 2027 — Make UK Defence Pavilion',
    titleMatch: 'DSEI 2027 — Make UK Defence',
    day: '2027-09-07',
    endDay: '2027-09-10',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'ExCeL London',
    city: 'London',
    postcode: 'E16 1XL',
    eventType: 'Exhibition',
    priceLabel: 'Pavilion / sponsorship',
    bookingUrl: 'https://www.makeuk.org/',
    imageUrl: MAKEUK_IMG,
    description:
      'DSEI 2027 — Make UK Defence Pavilion — 7–10 September 2027 at ExCeL London.\n\n' +
      'Make UK Defence pavilion and sponsorship opportunities at DSEI UK. Contact defence@makeuk.org.',
  });

  await importIntl(sb, [
    {
      title: 'DSEI Germany 2027 — Make UK Defence Pavilion',
      startsOn: '2027-03-09',
      endsOn: '2027-03-12',
      startsAtLocal: '09:00',
      city: 'Hannover',
      countryCode: 'DE',
      countryName: 'Germany',
      organiserName: 'Make UK Defence',
      organiserWebsite: 'https://www.makeuk.org/',
      email: 'defence@makeuk.org',
      externalUrl: 'https://www.makeuk.org/',
      imageUrl: MAKEUK_IMG,
      description:
        'DSEI Germany 2027 — Make UK Defence pavilion — 9–12 March 2027, Messegelände Hannover.\n\n' +
        'First overseas Make UK Defence pavilion (pods sold out; sponsorship packages available). Contact defence@makeuk.org.',
    },
  ]);

  // ——— Farnborough International ———
  console.log('\n=== Farnborough International ===');
  const fiaId = await ensureOrganiser(sb, {
    organiserName: 'Farnborough International',
    website: 'https://www.farnboroughairshow.com/',
    email: null,
    logoUrl: FIA_IMG,
    description:
      'Farnborough International — organiser of the Farnborough International Airshow (FIA), the biennial global aerospace and defence trade show in Hampshire.',
  });

  await publishUk(sb, fiaId, {
    title: 'Farnborough International Airshow 2028',
    titleMatch: 'Farnborough International Airshow 2028',
    day: '2028-07-17',
    endDay: '2028-07-21',
    start: '10:00:00',
    end: '17:30:00',
    venue: 'Farnborough International Exhibition & Conference Centre',
    city: 'Farnborough',
    postcode: 'GU14 6FD',
    eventType: 'Exhibition',
    priceLabel: 'Trade / exhibit',
    bookingUrl: 'https://www.farnboroughairshow.com/',
    imageUrl: FIA_IMG,
    description:
      'Farnborough International Airshow 2028 — Monday 17–Friday 21 July 2028 at Farnborough International Exhibition & Conference Centre, GU14 6FD.\n\n' +
      'Biennial global aerospace and defence trade show (no Airshow in 2027). Trade days Mon–Thu; Pioneers of Tomorrow public/careers day Friday 21 July. Exhibition space largely sold/reserved.\n\n' +
      'https://www.farnboroughairshow.com/',
  });

  // ——— Space-Comm Expo ———
  console.log('\n=== Space-Comm Expo ===');
  const scId = await ensureOrganiser(sb, {
    organiserName: 'Space-Comm Expo',
    website: 'https://www.space-comm.com/',
    email: 'info@spacecomm.co.uk',
    logoUrl: SPACECOMM_IMG,
    description:
      'Space-Comm Expo Europe — European space event connecting commercial space companies with government, defence and investors at ExCeL London.',
  });

  await publishUk(sb, scId, {
    title: 'Space-Comm Expo Europe 2027',
    titleMatch: 'Space-Comm Expo Europe 2027',
    day: '2027-02-24',
    endDay: '2027-02-25',
    start: '09:00:00',
    end: '16:30:00',
    venue: 'ExCeL London',
    city: 'London',
    postcode: 'E16 1XL',
    eventType: 'Exhibition',
    priceLabel: 'Get tickets',
    bookingUrl: 'https://www.space-comm.com/',
    imageUrl: SPACECOMM_IMG,
    description:
      'Space-Comm Expo Europe 2027 — Wednesday 24–Thursday 25 February 2027 at ExCeL London (E16 1XL).\n\n' +
      'European space conference and exhibition on sovereign capability, dual-use, Earth observation, infrastructure and supply chain. Wed 09:00–17:30; Thu 09:00–16:30.\n\n' +
      'https://www.space-comm.com/ — info@spacecomm.co.uk / sales@spacecomm.co.uk',
  });

  // ——— Routes ———
  console.log('\n=== Routes ===');
  const ROUTES_EMAIL = 'routes@informa.com';
  await ensureOrganiser(sb, {
    organiserName: 'Routes',
    website: 'https://www.routesonline.com/events/',
    email: ROUTES_EMAIL,
    logoUrl: ROUTES_LOGO,
    description:
      'Routes — Informa Markets’ global route development forums bringing airlines, airports and destinations together for air service development meetings.',
  });

  await importIntl(sb, [
    {
      title: 'Routes Americas 2027',
      startsOn: '2027-02-10',
      endsOn: '2027-02-12',
      startsAtLocal: '09:00',
      city: 'San Juan',
      countryCode: 'US',
      countryName: 'United States',
      organiserName: 'Routes',
      organiserWebsite: 'https://www.routesonline.com/',
      email: ROUTES_EMAIL,
      externalUrl: 'https://www.routesonline.com/events/287/routes-americas-2027/',
      imageUrl: ROUTES_LOGO,
      description:
        'Routes Americas 2027 — 10–12 February 2027 in San Juan, Puerto Rico.\n\n' +
        'Air service development forum for the Americas — airlines, airports and destinations. Early booking discounts may apply.\n\n' +
        'https://www.routesonline.com/events/287/routes-americas-2027/',
    },
    {
      title: 'Routes Asia 2027',
      startsOn: '2027-03-16',
      endsOn: '2027-03-18',
      startsAtLocal: '09:00',
      city: 'New Delhi',
      countryCode: 'IN',
      countryName: 'India',
      organiserName: 'Routes',
      organiserWebsite: 'https://www.routesonline.com/',
      email: ROUTES_EMAIL,
      externalUrl: 'https://www.routesonline.com/events/289/routes-asia-2027/',
      imageUrl: ROUTES_LOGO,
      description:
        'Routes Asia 2027 — 16–18 March 2027 in New Delhi, India.\n\n' +
        'Regional route development forum for Asian airlines, airports and destinations.\n\n' +
        'https://www.routesonline.com/events/289/routes-asia-2027/',
    },
    {
      title: 'Routes Europe 2027',
      startsOn: '2027-04-20',
      endsOn: '2027-04-22',
      startsAtLocal: '09:00',
      city: 'Antalya',
      countryCode: 'TR',
      countryName: 'Türkiye',
      organiserName: 'Routes',
      organiserWebsite: 'https://www.routesonline.com/',
      email: ROUTES_EMAIL,
      externalUrl: 'https://www.routesonline.com/events/290/routes-europe-2027/',
      imageUrl: ROUTES_LOGO,
      description:
        'Routes Europe 2027 — 20–22 April 2027 in Antalya, Türkiye.\n\n' +
        '20th edition of Routes Europe — European air connectivity meetings for airlines, airports and destinations.\n\n' +
        'https://www.routesonline.com/events/290/routes-europe-2027/',
    },
    {
      title: 'Routes World 2027',
      startsOn: '2027-10-17',
      endsOn: '2027-10-19',
      startsAtLocal: '09:00',
      city: 'Barcelona',
      countryCode: 'ES',
      countryName: 'Spain',
      organiserName: 'Routes',
      organiserWebsite: 'https://www.routesonline.com/',
      email: ROUTES_EMAIL,
      externalUrl: 'https://www.routesonline.com/events/292/routes-world-2027/',
      imageUrl: ROUTES_LOGO,
      description:
        'Routes World 2027 — 17–19 October 2027 in Barcelona, Catalonia.\n\n' +
        '32nd Routes World — global route development event with 230+ airlines and thousands of face-to-face meetings.\n\n' +
        'https://www.routesonline.com/events/292/routes-world-2027/',
    },
  ]);

  console.log('\nSkipped WEAF (now ADS South West — already imported).');
  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
