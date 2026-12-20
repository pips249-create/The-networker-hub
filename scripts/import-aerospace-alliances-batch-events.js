#!/usr/bin/env node
/**
 * Aviation & Aerospace niche batch:
 * CONNECT Aviation (intl), ADS, NWAA, MAA, FAC (org only if empty calendar),
 * Space Wales — plus backfill earlier aviation organisers/events.
 *
 *   node scripts/import-aerospace-alliances-batch-events.js
 *   node scripts/import-aerospace-alliances-batch-events.js --apply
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
const SOURCE_PREFIX = 'aerospace-alliances-batch';
const TODAY = '2026-12-11';
const AVIATION = normalizeEventNicheTags(['Aviation & Aerospace']);

const ADS_LOGO = 'https://www.adsgroup.org.uk/wp-content/uploads/2023/08/ads-logo.png';
const NWAA_LOGO =
  'https://www.aerospace.co.uk/wp-content/uploads/north-west-aerospace-alliance-logo.png';
const MAA_LOGO = 'https://www.midlandsaerospace.org.uk/site/images/logo@2x.png?v=2';
const FAC_LOGO = 'https://fac.org.uk/opengraph.jpg';
const SPACE_WALES_LOGO = 'https://spacewales.co.uk/wp-content/uploads/2021/03/Logo-SW.png';
const CONNECT_IMG =
  'https://event.connect-aviation.com/wp-content/uploads/2020/03/ACAM0216_1200.jpg';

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
  if (/^online$/i.test(city) || /zoom/i.test(venue) || /^online$/i.test(spec.eventFormat || '')) {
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
    /^online$/i.test(spec.city || '') ||
    /^online$/i.test(spec.eventFormat || '') ||
    /zoom/i.test(spec.venue || '');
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

async function backfillAviationNiche(sb) {
  console.log('\n=== Backfill Aviation & Aerospace niche ===');
  const names = [
    'The Aviation Network',
    'Aviation Network Group',
    'The Aviation Club UK',
    'British Aviation Group',
  ];
  if (!APPLY) {
    console.log('  · would tag organisers + their published events: ' + names.join(', '));
    return;
  }
  for (const name of names) {
    const { data: orgs } = await sb.from('organisers').select('id,name').ilike('name', name).limit(5);
    const org = (orgs || []).find((o) => String(o.name || '').toLowerCase() === name.toLowerCase());
    if (!org) {
      console.log('  · missing org: ' + name);
      continue;
    }
    await sb.from('organisers').update({ industries: AVIATION }).eq('id', org.id);
    const { data: events, error } = await sb
      .from('events')
      .update({ industries: AVIATION })
      .eq('organiser_id', org.id)
      .neq('status', 'cancelled')
      .select('id');
    if (error) console.warn('  · events patch failed', name, error.message);
    else console.log('  · tagged ' + name + ' + ' + (events || []).length + ' events');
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

  await backfillAviationNiche(sb);

  // ——— CONNECT Aviation (international) ———
  console.log('\n=== CONNECT Aviation ===');
  await ensureOrganiser(sb, {
    organiserName: 'CONNECT Aviation',
    website: 'https://event.connect-aviation.com/',
    email: 'info@connect-aviation.com',
    logoUrl: CONNECT_IMG,
    description:
      'CONNECT Route Development Forum — Europe’s airline, airport, tourism and destination forum for route development networking (est. 2004).',
  });
  await importIntl(sb, [
    {
      title: 'CONNECT Aviation 2027 — Trieste',
      startsOn: '2027-02-23',
      endsOn: '2027-02-25',
      startsAtLocal: '09:00',
      city: 'Trieste',
      countryCode: 'IT',
      countryName: 'Italy',
      organiserName: 'CONNECT Aviation',
      organiserWebsite: 'https://event.connect-aviation.com/',
      email: 'info@connect-aviation.com',
      externalUrl: 'https://www.connect-aviation.com/connect-register/',
      imageUrl: CONNECT_IMG,
      description:
        'CONNECT Aviation 2027 — Tuesday 23–Thursday 25 February 2027 in Trieste, Italy.\n\n' +
        'Europe’s route development forum bringing together airlines, airports, tourism boards and destinations for structured and informal networking, conference sessions and one-to-one meetings. Established 2004.\n\n' +
        'Register via https://www.connect-aviation.com/connect-register/ — info@connect-aviation.com\n\n' +
        'Ideal for airline route planners, airport commercial teams and destination marketers seeking CONNECT Trieste 2027.',
    },
  ]);

  // ——— ADS ———
  console.log('\n=== ADS Group ===');
  const adsId = await ensureOrganiser(sb, {
    organiserName: 'ADS Group',
    website: 'https://www.adsgroup.org.uk/events/',
    email: 'comms@adsgroup.org.uk',
    logoUrl: ADS_LOGO,
    description:
      'ADS — the UK trade association for aerospace, defence, security and space. UK and international events, pavilions and networking for member companies.',
  });

  await publishUk(sb, adsId, {
    title: 'ADS Business Impact Series: Satellite Constellations',
    titleMatch: 'ADS Business Impact Series: Satellite',
    day: '2027-01-19',
    start: '13:00:00',
    end: '14:00:00',
    venue: 'Online',
    city: 'Online',
    eventFormat: 'Online',
    eventType: 'Webinar',
    priceLabel: 'Free for members',
    bookingUrl:
      'https://www.adsgroup.org.uk/events/business-impact-series-webinar-one-satellite-constellations/',
    imageUrl: ADS_LOGO,
    description:
      'ADS Business Impact Series webinar one — Satellite Constellations — Monday 19 January 2027, 13:00–14:00, online.\n\n' +
      'Free for ADS members. Part of the returning Business Impact Series across space, defence tech and industrial topics.\n\n' +
      'Register via https://www.adsgroup.org.uk/events/business-impact-series-webinar-one-satellite-constellations/ — comms@adsgroup.org.uk',
  });

  await publishUk(sb, adsId, {
    title: 'ADS Annual Dinner 2027',
    titleMatch: 'ADS Annual Dinner 2027',
    day: '2027-02-02',
    endDay: '2027-02-03',
    start: '18:00:00',
    end: '23:00:00',
    venue: 'London (see ADS)',
    city: 'London',
    eventType: 'Meeting',
    priceLabel: 'Sold out / waitlist',
    bookingUrl: 'https://www.adsgroup.org.uk/events/ads-annual-dinner-2027/',
    imageUrl:
      'http://members.adsgroup.org.uk/resource/05%20-%20Events/ADS%20Dinner%202027/Annual%20Dinner%20Banner%201.jpg',
    description:
      'ADS Annual Dinner 2027 — 2–3 February 2027, London.\n\n' +
      'Flagship aerospace, defence, security and space hospitality dinner for ADS members and guests. Listed as sold out — contact ADS for the waitlist.\n\n' +
      'Details: https://www.adsgroup.org.uk/events/ads-annual-dinner-2027/ — comms@adsgroup.org.uk',
  });

  await publishUk(sb, adsId, {
    title: 'ADS Digital Product Passports Workshop',
    titleMatch: 'ADS Digital Product Passports',
    day: '2027-02-03',
    start: '10:00:00',
    end: '16:00:00',
    venue: 'London / Online',
    city: 'London',
    eventType: 'Workshop',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.adsgroup.org.uk/events/digital-product-passports-workshop-from-pilot-proposal-to-action/',
    imageUrl: ADS_LOGO,
    description:
      'ADS Digital Product Passports Workshop: From Pilot Proposal to Action — Wednesday 3 February 2027, 10:00–16:00, London with online attendance option.\n\n' +
      'Free workshop for the aerospace and defence supply chain on Digital Product Passports, provenance and trusted parts data.\n\n' +
      'Register via https://www.adsgroup.org.uk/events/digital-product-passports-workshop-from-pilot-proposal-to-action/ — comms@adsgroup.org.uk',
  });

  await publishUk(sb, adsId, {
    title: 'ADS South West Supply Chain Cluster Workshop',
    titleMatch: 'ADS South West Supply Chain Cluster',
    day: '2027-02-24',
    start: '10:00:00',
    end: '15:00:00',
    venue: 'Yeovil (see ADS)',
    city: 'Yeovil',
    eventType: 'Workshop',
    priceLabel: 'EOI / sold out',
    bookingUrl:
      'https://www.adsgroup.org.uk/events/ads-south-west-supply-chain-cluster-collaboration-for-growth-workshop/',
    imageUrl: ADS_LOGO,
    description:
      'ADS South West Supply Chain Cluster: Collaboration for Growth Workshop — Tuesday 24 February 2027, 10:00–15:00, Yeovil, Somerset.\n\n' +
      'Interactive supply-chain collaboration workshop for South West aerospace and defence companies. Places limited; EOI may be closed — check ADS for waitlist.\n\n' +
      'https://www.adsgroup.org.uk/events/ads-south-west-supply-chain-cluster-collaboration-for-growth-workshop/ — southwest@adsgroup.org.uk',
  });

  await publishUk(sb, adsId, {
    title: 'DPRTE 2027 — ADS Pavilion',
    titleMatch: 'DPRTE 2027 — ADS Pavilion',
    day: '2027-03-23',
    endDay: '2027-03-24',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Farnborough',
    city: 'Farnborough',
    postcode: 'GU14 6XL',
    eventType: 'Exhibition',
    priceLabel: 'Pavilion stands',
    bookingUrl: 'https://www.adsgroup.org.uk/events/dprte-2027-ads-pavilion/',
    imageUrl: ADS_LOGO,
    description:
      'DPRTE 2027 — ADS Pavilion — 23–24 March 2027, Farnborough, UK.\n\n' +
      'ADS pavilion at the Defence Procurement, Research, Technology & Exportability exhibition. Shell-scheme stand packages for UK aerospace and defence suppliers.\n\n' +
      'Book via https://www.adsgroup.org.uk/events/dprte-2027-ads-pavilion/ — comms@adsgroup.org.uk',
  });

  await publishUk(sb, adsId, {
    title: 'ADS South West Conference & Expo 2027',
    titleMatch: 'ADS South West Conference & Expo',
    day: '2027-04-01',
    start: '09:00:00',
    end: '16:00:00',
    venue: 'Bristol (see ADS)',
    city: 'Bristol',
    eventType: 'Conference',
    priceLabel: 'From £150',
    bookingUrl:
      'https://www.adsgroup.org.uk/events/ads-south-west-conference-expo-2027-one-year-strong/',
    imageUrl: ADS_LOGO,
    description:
      'ADS South West Conference & Expo 2027: One Year Strong — Thursday 1 April 2027, 09:00–16:00, Bristol.\n\n' +
      'Regional aerospace and defence conference with exhibition networking. International members from £150; affiliates £200; public £250.\n\n' +
      'Book via https://www.adsgroup.org.uk/events/ads-south-west-conference-expo-2027-one-year-strong/ — southwest@adsgroup.org.uk',
  });

  await importIntl(sb, [
    {
      title: 'IDEX 2027 — United Kingdom Pavilion (ADS)',
      startsOn: '2027-01-25',
      endsOn: '2027-01-29',
      startsAtLocal: '09:00',
      city: 'Abu Dhabi',
      countryCode: 'AE',
      countryName: 'United Arab Emirates',
      organiserName: 'ADS Group',
      organiserWebsite: 'https://www.adsgroup.org.uk/',
      email: 'comms@adsgroup.org.uk',
      externalUrl: 'https://www.adsgroup.org.uk/events/idex-2027-united-kingdom-pavilion/',
      imageUrl: ADS_LOGO,
      description:
        'IDEX 2027 — United Kingdom Pavilion hosted by ADS — 25–29 January 2027, Abu Dhabi.\n\n' +
        'UK pavilion at the International Defence Exhibition. Stand space sold out; waiting list via ADS.\n\n' +
        'https://www.adsgroup.org.uk/events/idex-2027-united-kingdom-pavilion/ — comms@adsgroup.org.uk',
    },
    {
      title: 'Paris Air Show 2027 — United Kingdom Pavilion (ADS)',
      startsOn: '2027-06-14',
      endsOn: '2027-06-20',
      startsAtLocal: '09:00',
      city: 'Paris',
      countryCode: 'FR',
      countryName: 'France',
      organiserName: 'ADS Group',
      organiserWebsite: 'https://www.adsgroup.org.uk/',
      email: 'comms@adsgroup.org.uk',
      externalUrl:
        'https://www.adsgroup.org.uk/events/paris-air-show-2027-united-kingdom-pavilion/',
      imageUrl: ADS_LOGO,
      description:
        'Paris Air Show 2027 — United Kingdom Pavilion hosted by ADS — 14–20 June 2027, Paris, France.\n\n' +
        'UK aerospace pavilion space for ADS members and exhibitors at the Salon International de l’Aéronautique et de l’Espace.\n\n' +
        'https://www.adsgroup.org.uk/events/paris-air-show-2027-united-kingdom-pavilion/ — comms@adsgroup.org.uk',
    },
  ]);

  // ——— NWAA ———
  console.log('\n=== North West Aerospace Alliance ===');
  const nwaaId = await ensureOrganiser(sb, {
    organiserName: 'North West Aerospace Alliance',
    website: 'https://www.aerospace.co.uk/events/',
    email: 'membership@aerospace.co.uk',
    logoUrl: NWAA_LOGO,
    description:
      'North West Aerospace Alliance (NWAA) — regional aerospace trade body supporting North West companies through networking, conferences, supply-chain programmes and the Annual Ball.',
  });

  await publishUk(sb, nwaaId, {
    title: 'NWAA | Seriun Cyber Ready — Preparing for the Future of Defence',
    titleMatch: 'NWAA | Seriun Cyber Ready',
    day: '2027-01-27',
    start: '09:00:00',
    end: '12:00:00',
    venue: 'Burnley College',
    addressLine1: 'Princess Way',
    city: 'Burnley',
    postcode: 'BB12 0AN',
    eventType: 'Seminar',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/cyber-ready-preparing-for-the-future-of-defence-tickets-2006492670591',
    imageUrl: NWAA_LOGO,
    description:
      'NWAA | Seriun Cyber Ready | Preparing for the Future of Defence — Tuesday 27 January 2027, 09:00–12:00 at Burnley College, Princess Way, Burnley BB12 0AN.\n\n' +
      'Free briefing for manufacturers and defence supply-chain businesses on changing UK cyber security requirements, with NWAA and Seriun.\n\n' +
      'Book free via Eventbrite (linked from https://www.aerospace.co.uk/events/seriun-cyber-ready-preparing-for-the-future-of-defence/) — membership@aerospace.co.uk',
  });

  await publishUk(sb, nwaaId, {
    title: 'NWAA Annual Conference 2027',
    titleMatch: 'NWAA Annual Conference 2027',
    day: '2027-02-24',
    start: '08:30:00',
    end: '17:00:00',
    venue: 'Concorde Conference Centre',
    addressLine1: 'Runway Visitor Park, Sunbank Lane',
    city: 'Altrincham',
    postcode: 'WA15 8XQ',
    eventType: 'Conference',
    priceLabel: 'From £245',
    bookingUrl: 'https://www.aerospace.co.uk/events/nwaa-annual-conference-2027/',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1196693872%2F48737442564%2F1%2Foriginal.20261027-160507?w=940&auto=format%2Ccompress&q=75&sharp=10&s=be34f3c0b7152b35afbdd9dd210d8746',
    description:
      'NWAA Annual Conference 2027 — Wednesday 24 February 2027, 08:30–17:00 at Concorde Conference Centre, Altrincham WA15 8XQ.\n\n' +
      'Theme: The Next Growth Frontier — technology, investment and resilience in a changing industrial landscape. North West Aerospace Alliance’s flagship conference day.\n\n' +
      'Tickets from about £245 via https://www.aerospace.co.uk/events/nwaa-annual-conference-2027/ — membership@aerospace.co.uk',
  });

  await publishUk(sb, nwaaId, {
    title: 'EMCON 27 | Engineering & Manufacturing Expo',
    titleMatch: 'EMCON 27 | Engineering',
    day: '2027-04-20',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Beacon of Light',
    city: 'Sunderland',
    postcode: 'SR5 1SN',
    eventType: 'Exhibition',
    priceLabel: 'See website',
    bookingUrl: 'https://www.aerospace.co.uk/events/emcon-27-engineering-manufacturing-expo/',
    imageUrl: NWAA_LOGO,
    description:
      'EMCON 27 | Engineering & Manufacturing Expo — Tuesday 20 April 2027 at the Beacon of Light, Sunderland.\n\n' +
      'North of England cross-sector engineering and manufacturing exhibition (19th edition), promoted via NWAA. Member discount codes may apply — see organiser pages.\n\n' +
      'Details via https://www.aerospace.co.uk/events/emcon-27-engineering-manufacturing-expo/ and https://emcon.show/ — membership@aerospace.co.uk',
  });

  await publishUk(sb, nwaaId, {
    title: 'NWAA Annual Ball 2027',
    titleMatch: 'NWAA Annual Ball 2027',
    day: '2027-11-12',
    start: '19:00:00',
    end: '23:59:00',
    venue: 'Crow Wood Hotel & Spa Resort',
    addressLine1: 'Holme Road',
    city: 'Burnley',
    postcode: 'BB12 0RT',
    eventType: 'Meeting',
    priceLabel: 'Save the date',
    bookingUrl: 'https://www.aerospace.co.uk/events/nwaa-annual-ball-2027-save-the-date/',
    imageUrl: NWAA_LOGO,
    description:
      'NWAA Annual Ball 2027 — Friday 12 November 2027 from 19:00 at Crow Wood Hotel & Spa Resort, Holme Road, Burnley BB12 0RT.\n\n' +
      'Save-the-date for the North West Aerospace Alliance’s charity black-tie ball. Ticket details to follow.\n\n' +
      'https://www.aerospace.co.uk/events/nwaa-annual-ball-2027-save-the-date/ — membership@aerospace.co.uk',
  });

  // ——— MAA ———
  console.log('\n=== Midlands Aerospace Alliance ===');
  const maaId = await ensureOrganiser(sb, {
    organiserName: 'Midlands Aerospace Alliance',
    website: 'https://www.midlandsaerospace.org.uk/events',
    email: 'info@midlandsaerospace.org.uk',
    logoUrl: MAA_LOGO,
    description:
      'Midlands Aerospace Alliance (MAA) — trade body for Midlands aerospace manufacturers and supply-chain companies, with conferences, site visits, golf days and member networking.',
  });

  await publishUk(sb, maaId, {
    title: 'MAA FORGE Project Drop-in Session #1',
    titleMatch: 'MAA FORGE Project Drop-in Session #1',
    day: '2026-12-15',
    start: '13:00:00',
    end: '14:00:00',
    venue: 'Online',
    city: 'Online',
    eventFormat: 'Online',
    eventType: 'Webinar',
    priceLabel: 'Free',
    bookingUrl: 'https://www.midlandsaerospace.org.uk/events/forge-dropin-1',
    imageUrl: MAA_LOGO,
    description:
      'MAA FORGE Project Drop-in Session #1 — Monday 15 December 2026, 13:00–14:00, online.\n\n' +
      'Free drop-in on the FORGE project (same content repeated in session #2). Book via https://www.midlandsaerospace.org.uk/events/forge-dropin-1 — info@midlandsaerospace.org.uk',
  });

  await publishUk(sb, maaId, {
    title: 'MAA FORGE Project Drop-in Session #2',
    titleMatch: 'MAA FORGE Project Drop-in Session #2',
    day: '2027-01-12',
    start: '15:00:00',
    end: '16:00:00',
    venue: 'Online',
    city: 'Online',
    eventFormat: 'Online',
    eventType: 'Webinar',
    priceLabel: 'Free',
    bookingUrl: 'https://www.midlandsaerospace.org.uk/events/forge-dropin-2',
    imageUrl: MAA_LOGO,
    description:
      'MAA FORGE Project Drop-in Session #2 — Tuesday 12 January 2027, 15:00–16:00, online.\n\n' +
      'Free repeat of the FORGE project briefing. https://www.midlandsaerospace.org.uk/events/forge-dropin-2 — info@midlandsaerospace.org.uk',
  });

  await publishUk(sb, maaId, {
    title: 'Inside Safran with the MAA',
    titleMatch: 'Inside Safran with the MAA',
    day: '2027-01-20',
    start: '08:30:00',
    end: '17:00:00',
    venue: 'Safran',
    addressLine1: 'Stafford Road',
    city: 'Wolverhampton',
    eventType: 'Meeting',
    priceLabel: 'From £350',
    bookingUrl: 'https://www.midlandsaerospace.org.uk/events/inside-safran-event-jan-27',
    imageUrl: MAA_LOGO,
    description:
      'Inside Safran with the MAA — Tuesday 20 January 2027, 08:30–17:00 at Safran, Stafford Road, Wolverhampton.\n\n' +
      'Site-visit networking day in the MAA “Inside…” series. Places may be waitlisted — contact joanne.cole@midlandsaerospace.org.uk.\n\n' +
      'https://www.midlandsaerospace.org.uk/events/inside-safran-event-jan-27 — info@midlandsaerospace.org.uk',
  });

  await publishUk(sb, maaId, {
    title: 'MAA Members Event — Meet the Technology Team',
    titleMatch: 'MAA Members Event — Meet the',
    day: '2027-02-10',
    start: '08:30:00',
    end: '11:00:00',
    venue: 'MAA offices',
    addressLine1: 'Business Innovation Centre, Binley Business Park',
    city: 'Coventry',
    postcode: 'CV3 2TX',
    eventType: 'Meeting',
    priceLabel: 'Free for members',
    bookingUrl: 'https://www.midlandsaerospace.org.uk/events/meet-the-technology-team',
    imageUrl: MAA_LOGO,
    description:
      'MAA members event — meet the Technology Team — Wednesday 10 February 2027, 08:30–11:00 at MAA offices, Binley Business Park, Coventry CV3 2TX.\n\n' +
      'Free for MAA members only.\n\n' +
      'https://www.midlandsaerospace.org.uk/events/meet-the-technology-team — info@midlandsaerospace.org.uk',
  });

  await publishUk(sb, maaId, {
    title: 'MAA Annual Conference 2027',
    titleMatch: 'MAA Annual Conference 2027',
    day: '2027-03-17',
    start: '08:00:00',
    end: '15:30:00',
    venue: 'RAF Museum Midlands',
    city: 'Cosford',
    postcode: 'TF11 8UP',
    eventType: 'Conference',
    priceLabel: 'From £350',
    bookingUrl: 'https://www.midlandsaerospace.org.uk/events/Conference-2027',
    imageUrl: MAA_LOGO,
    description:
      'MAA Annual Conference 2027 — Wednesday 17 March 2027, 08:00–15:30 at RAF Museum Midlands, Cosford.\n\n' +
      'Midlands Aerospace Alliance flagship conference: R&D funding, mentoring, sustainable manufacturing and more. MAA members from £350; partner organisation members from £400; non-members £450 (+VAT).\n\n' +
      'Book via https://www.midlandsaerospace.org.uk/events/Conference-2027 — info@midlandsaerospace.org.uk',
  });

  await publishUk(sb, maaId, {
    title: 'MAA Charity Golf Day 2027',
    titleMatch: 'MAA Charity Golf Day',
    day: '2027-05-14',
    start: '08:00:00',
    end: '14:30:00',
    venue: 'Ombersley Golf Club',
    addressLine1: 'Bishops Wood Road, Ombersley',
    city: 'Droitwich',
    postcode: 'WR9 0LE',
    eventType: 'Events',
    priceLabel: 'From £95',
    bookingUrl: 'https://www.midlandsaerospace.org.uk/events/golf-day-may-2027',
    imageUrl: MAA_LOGO,
    description:
      'MAA Charity Golf Day — Friday 14 May 2027, 08:00–14:30 at Ombersley Golf Club, Ombersley, Droitwich WR9 0LE.\n\n' +
      'Members from £95; non-members £115 (+VAT). Sponsorship packages available.\n\n' +
      'https://www.midlandsaerospace.org.uk/events/golf-day-may-2027 — info@midlandsaerospace.org.uk',
  });

  // ——— FAC (organiser; calendar currently empty) ———
  console.log('\n=== Farnborough Aerospace Consortium ===');
  await ensureOrganiser(sb, {
    organiserName: 'Farnborough Aerospace Consortium',
    website: 'https://southeastaerospace.org.uk/events',
    email: 'rachel.abethell@fac.org.uk',
    logoUrl: FAC_LOGO,
    description:
      'Farnborough Aerospace Consortium (FAC) — South East aerospace cluster supporting companies across Farnborough and the wider South East. Events listed at southeastaerospace.org.uk / fac.org.uk.',
  });
  console.log('  · no dated public events listed on FAC calendar right now — organiser only');

  // ——— Space Wales ———
  console.log('\n=== Space Wales ===');
  const swId = await ensureOrganiser(sb, {
    organiserName: 'Space Wales',
    website: 'https://spacewales.co.uk/events-grid/',
    email: 'enquiries@spacewales.co.uk',
    logoUrl: SPACE_WALES_LOGO,
    description:
      'Space Wales — community and industry body for Wales’ space sector, with networking, Spacefest and promotion of major space exhibitions.',
  });

  await publishUk(sb, swId, {
    title: 'Space-Comm Expo Europe 2027',
    titleMatch: 'Space-Comm Expo Europe 2027',
    day: '2027-02-24',
    start: '09:00:00',
    end: '17:30:00',
    venue: 'ExCeL London',
    city: 'London',
    postcode: 'E16 1XL',
    eventType: 'Exhibition',
    priceLabel: 'See website',
    bookingUrl: 'https://spacewales.co.uk/events/space-comm-expo-europe/',
    imageUrl: SPACE_WALES_LOGO,
    description:
      'Space-Comm Expo Europe — Tuesday 24 February 2027, 09:00–17:30 at ExCeL London (E16 1XL).\n\n' +
      'Major European space communications exhibition listed on the Space Wales events grid for Wales’ space community.\n\n' +
      'https://spacewales.co.uk/events/space-comm-expo-europe/ — enquiries@spacewales.co.uk',
  });

  await publishUk(sb, swId, {
    title: 'Wales & West Spacefest 2027',
    titleMatch: 'Wales & West Spacefest 2027',
    day: '2027-03-06',
    start: '09:30:00',
    end: '17:00:00',
    venue: 'Aerospace Bristol',
    city: 'Bristol',
    postcode: 'BS34 5BZ',
    eventType: 'Events',
    priceLabel: 'Free',
    bookingUrl: 'https://spacewales.co.uk/events/wales-west-spacefest-2027/',
    imageUrl: SPACE_WALES_LOGO,
    description:
      'Wales & West Spacefest 2027 — Saturday 6 March 2027, 09:30–17:00 at Aerospace Bristol, BS34 5BZ.\n\n' +
      'Free Space Wales festival to explore space and astronomy — science, industry and outreach across Wales and the West. Exhibit space requests collated by January 2027.\n\n' +
      'https://spacewales.co.uk/events/wales-west-spacefest-2027/ — enquiries@spacewales.co.uk',
  });

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
