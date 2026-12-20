#!/usr/bin/env node
/**
 * Split Legal niche + import Law Society, Leeds Law Society, ILFM Lunch & Learns;
 * retag Hexagon Legal Network + Spire Barristers to Legal; migrate Finance & Legal → Finance.
 *
 *   node scripts/import-legal-niche-wave1.js
 *   node scripts/import-legal-niche-wave1.js --apply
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
const SOURCE_PREFIX = 'legal-niche-wave1';
const LEGAL = normalizeEventNicheTags(['Legal']);

const LAW_SOC_IMAGE =
  'https://tls-sc104-prd-glo-fde-01-duatf0eka4hpcxe6.a03.azurefd.net/-/media/web/project/tls-sites/the-law-society/logos/law-society-logo-green.svg?rev=a720b51104a64c9aac4bc135f03cf17a';
const LEEDS_IMAGE = 'https://www.leedslawsociety.org.uk/wp-content/uploads/2021/07/lls.png';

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

  if (!occurrences.length) return;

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
}

async function retagLegalOrgs(sb) {
  console.log('\n== Retag Hexagon + Spire → Legal; Finance & Legal → Finance ==');
  const legalOrgIds = [
    '8e097fec-3938-4d3f-9c36-8d198ff71db3', // Hexagon
    '3445a2fc-7c43-4a80-a39d-f323e7baad92', // Spire
  ];

  for (const orgId of legalOrgIds) {
    const { data: rows } = await sb
      .from('events')
      .select('id,title,industries')
      .eq('organiser_id', orgId)
      .gte('starts_at', '2026-12-01');
    console.log('  · legal org', orgId, 'events', (rows || []).length);
    if (!APPLY) continue;
    for (const row of rows || []) {
      await sb.from('events').update({ industries: LEGAL }).eq('id', row.id);
    }
    await sb.from('organisers').update({ industries: LEGAL }).eq('id', orgId);
  }

  // Migrate remaining "Finance & Legal" labels → "Finance"
  const { data: financeLegacy } = await sb
    .from('events')
    .select('id,organiser_id,title,industries')
    .contains('industries', ['Finance & Legal'])
    .limit(500);
  const toFinance = (financeLegacy || []).filter((r) => !legalOrgIds.includes(r.organiser_id));
  console.log('  · Finance & Legal → Finance:', toFinance.length);
  if (APPLY) {
    const FINANCE = normalizeEventNicheTags(['Finance']);
    for (const row of toFinance) {
      const next = normalizeEventNicheTags(
        (row.industries || []).map((x) => (x === 'Finance & Legal' ? 'Finance' : x))
      );
      await sb.from('events').update({ industries: next.length ? next : FINANCE }).eq('id', row.id);
    }
  }
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run (pass --apply to write)');
  console.log('Legal niche labels:', LEGAL);

  await retagLegalOrgs(sb);

  // —— The Law Society ——
  console.log('\n== The Law Society ==');
  const lsId = await ensureOrganiser(sb, {
    organiserId: 'abdbb2e0-f45b-44a8-bea2-d887b2e054b6',
    organiserName: 'The Law Society',
    website: 'https://www.lawsociety.org.uk/events/law-society-conferences',
    email: 'enquiries@lawsociety.org.uk',
    logoUrl: LAW_SOC_IMAGE,
    industries: ['Legal'],
    description:
      'The Law Society of England and Wales — flagship conferences, section events and networking for solicitors and the wider legal profession.',
  });

  const lawSocietyEvents = [
    {
      title: 'Emerging Talent Panel Discussion and Roundtable',
      day: '2027-01-20',
      start: '18:00:00',
      end: '20:30:00',
      url: 'https://communities.lawsociety.org.uk/home/emerging-talent-panel-discussion-and-roundtable-vinson-and-elkins-london-office-20-january-2027/6003890.article',
      venue: 'Vinson & Elkins',
      addressLine1: '20 Fenchurch Street, 24th Floor',
      city: 'London',
      postcode: 'EC3M 3BY',
      type: 'Meeting',
      price: 'Tickets available',
      description:
        'Law Society Competition Section roundtable for junior competition lawyers (up to 6 years’ PQE) at Vinson & Elkins, London — panel, Chatham House discussions, then drinks. Limited places. Book via Law Society Communities.',
    },
    {
      title: 'The new risk landscape: geopolitics and international sanctions',
      day: '2027-02-04',
      start: '12:00:00',
      end: '13:00:00',
      url: 'https://communities.lawsociety.org.uk/risk-and-compliance/the-new-risk-landscape-geopolitics-and-international-sanctions-thurs-4-feb-2027-online/6003898.article',
      online: true,
      type: 'Webinar',
      price: 'Tickets available',
      description:
        'Online Law Society Risk & Compliance webinar on UK and international sanctions — screening, red flags, designated persons and strengthening AML-related sanctions policies. Book via Law Society Communities.',
    },
    {
      title: 'Court of Protection Update — Plymouth',
      day: '2027-02-16',
      start: '12:00:00',
      end: '14:00:00',
      url: 'https://communities.lawsociety.org.uk/private-client/court-of-protection-update-tuesday-16-february-2027-plymouth/6003891.article',
      venue: 'Womble Bond Dickinson',
      addressLine1: 'Ballard House, West Hoe Road',
      city: 'Plymouth',
      postcode: 'PL1 3AE',
      type: 'Seminar',
      price: 'Tickets available',
      description:
        'Law Society Private Client Court of Protection update in Plymouth (with Plymouth Law Society) — personal welfare deputyships, deprivation of liberty and Lum 2026, plus lunch and networking. Book via Law Society Communities.',
    },
    {
      title: "St David’s Day Celebration 2027",
      day: '2027-02-25',
      start: '18:30:00',
      end: '21:30:00',
      url: 'https://www.lawsociety.org.uk/about-us/law-society-wales/news/bilingual/st-davids-day-2027',
      venue: 'The Parkgate Hotel',
      city: 'Cardiff',
      postcode: 'CF10 1EP',
      type: 'Events',
      price: 'Free',
      description:
        'Free Law Society St David’s Day Celebration at The Parkgate Hotel, Cardiff — networking for Wales’ legal community with speakers, Welsh food and drink, and entertainment. Register interest via the Law Society.',
    },
    {
      title: 'Jurisdictional innovation in merger control',
      day: '2027-03-03',
      start: '13:00:00',
      end: '14:00:00',
      url: 'https://communities.lawsociety.org.uk/home/jurisdictional-innovation-in-merger-control-online-weds-3-march-2027/6003818.article',
      online: true,
      type: 'Webinar',
      price: 'Free for Competition Section members',
      description:
        'Online Law Society Competition Section webinar on post Illumina/Grail jurisdictional tools in merger control — call-in powers, value thresholds and overlapping review mechanisms. Free for Competition Section members. Book via Law Society Communities.',
    },
  ];

  for (const e of lawSocietyEvents) {
    await publishOccurrences(
      sb,
      lsId,
      {
        title: e.title,
        titleMatch: e.title.slice(0, 40),
        bookingUrl: e.url,
        priceLabel: e.price,
        eventType: e.type,
        eventFormat: e.online ? 'Online' : 'In person',
        industries: ['Legal'],
        venue: e.venue || '',
        addressLine1: e.addressLine1 || '',
        city: e.city || '',
        postcode: e.postcode || '',
        description: e.description,
      },
      [occ(e.day, e.start, e.end)],
      LAW_SOC_IMAGE
    );
  }

  // —— Leeds Law Society ——
  console.log('\n== Leeds Law Society ==');
  const leedsId = await ensureOrganiser(sb, {
    organiserId: '5c780d8d-7eaa-4a0f-8961-41cc72b76ce9',
    organiserName: 'Leeds Law Society',
    website: 'https://www.leedslawsociety.org.uk/events-training/events/',
    email: 'info@leedslawsociety.org.uk',
    logoUrl: LEEDS_IMAGE,
    industries: ['Legal'],
    description:
      'Leeds Law Society — membership organisation for legal professionals in Leeds, with training, networking lunches and the Annual Legal Dinner.',
  });

  const leedsBook = 'https://www.leedslawsociety.org.uk/events-training/events/';
  const leedsEvents = [
    {
      title: 'Family Law Training — Park Lane Plowden Chambers',
      day: '2026-12-16',
      start: '16:00:00',
      end: '17:30:00',
      type: 'Seminar',
      price: 'Tickets available',
      description:
        'Family law training with Park Lane Plowden Chambers, hosted by Leeds Law Society. Book via Leeds Law Society events.',
    },
    {
      title: "Residential Conveyancers' Roundtable",
      day: '2027-01-20',
      start: '12:00:00',
      end: '12:30:00',
      type: 'Meeting',
      price: 'Tickets available',
      description:
        'Leeds Law Society residential conveyancers’ roundtable — short practice discussion for property solicitors. Book via Leeds Law Society events.',
    },
    {
      title: 'Personal Finance Session',
      day: '2027-02-03',
      start: '12:30:00',
      end: '13:30:00',
      type: 'Webinar',
      online: true,
      price: 'Free',
      description:
        'Leeds Law Society personal finance session for members — practical guidance in a lunchtime format. Book via Leeds Law Society events.',
    },
    {
      title: 'Business and Networking Lunch at Restaurant Bar & Grill',
      day: '2027-02-09',
      start: '12:00:00',
      end: '14:30:00',
      venue: 'Restaurant Bar & Grill',
      city: 'Leeds',
      postcode: 'LS1 5AD',
      type: 'Meeting',
      price: 'From £37+VAT',
      description:
        'Leeds Law Society business and networking lunch at Restaurant Bar & Grill — relaxed conversation-led networking for legal professionals and the wider business community. Members from £37+VAT. Book via Leeds Law Society events.',
    },
    {
      title: "International Women's Day",
      day: '2027-03-08',
      start: '12:00:00',
      end: '14:00:00',
      type: 'Meeting',
      industries: ['Legal', 'Women only'],
      price: 'Tickets available',
      description:
        'Leeds Law Society International Women’s Day event for the local legal community. Book via Leeds Law Society events.',
    },
    {
      title: 'Yorkshire Union Legal Aid Agency',
      day: '2027-04-06',
      start: '12:00:00',
      end: '13:00:00',
      type: 'Seminar',
      price: 'Tickets available',
      description:
        'Leeds Law Society session with the Yorkshire Union Legal Aid Agency. Book via Leeds Law Society events.',
    },
    {
      title: 'Business and Networking Lunch at Restaurant Bar and Grill',
      day: '2027-04-13',
      start: '12:00:00',
      end: '14:30:00',
      venue: 'Restaurant Bar & Grill',
      city: 'Leeds',
      postcode: 'LS1 5AD',
      type: 'Meeting',
      price: 'From £37+VAT',
      description:
        'Leeds Law Society networking lunch at Restaurant Bar & Grill — build connections across the Leeds legal sector. Book via Leeds Law Society events.',
    },
    {
      title: 'Leeds Annual Legal Dinner 2027',
      day: '2027-05-06',
      start: '18:00:00',
      end: '23:30:00',
      venue: 'Queens Hotel',
      addressLine1: 'City Square',
      city: 'Leeds',
      postcode: 'LS1 1PJ',
      type: 'Events',
      price: 'Tickets available',
      description:
        'Leeds Law Society Annual Legal Dinner 2027 at Queens Hotel — flagship evening celebrating Leeds as a centre of legal excellence, with dinner, drinks and entertainment. Book via Leeds Law Society events.',
    },
  ];

  for (const e of leedsEvents) {
    await publishOccurrences(
      sb,
      leedsId,
      {
        title: e.title,
        titleMatch: e.title.slice(0, 40),
        bookingUrl: leedsBook,
        priceLabel: e.price,
        eventType: e.type,
        eventFormat: e.online ? 'Online' : 'In person',
        industries: e.industries || ['Legal'],
        venue: e.venue || '',
        addressLine1: e.addressLine1 || '',
        city: e.city || (e.online ? '' : 'Leeds'),
        postcode: e.postcode || '',
        description: e.description,
      },
      [occ(e.day, e.start, e.end)],
      LEEDS_IMAGE
    );
  }

  // —— ILFM ——
  console.log('\n== The Institute of Legal Finance & Management ==');
  const { data: ilfmOrg } = await sb
    .from('organisers')
    .select('photo_url')
    .eq('id', '0a4ad138-bdfc-483e-ba31-279e7a68e5bf')
    .maybeSingle();
  const ilfmId = await ensureOrganiser(sb, {
    organiserId: '0a4ad138-bdfc-483e-ba31-279e7a68e5bf',
    organiserName: 'The Institute of Legal Finance & Management',
    website: 'https://www.ilfm.org.uk/training-and-events/',
    email: 'info@ilfm.org.uk',
    logoUrl: ilfmOrg && ilfmOrg.photo_url,
    industries: ['Legal'],
    description:
      'ILFM — professional body for legal finance, compliance and practice management, with Lunch & Learn webinars, COFA training and an annual conference.',
  });

  const lunchDays = [
    '2027-01-20',
    '2027-02-17',
    '2027-03-10',
    '2027-04-14',
    '2027-06-16',
    '2027-07-14',
    '2027-10-13',
    '2027-11-17',
  ];
  await publishOccurrences(
    sb,
    ilfmId,
    {
      title: 'ILFM Lunch & Learn Webinar',
      titleMatch: 'ILFM Lunch & Learn',
      bookingUrl: 'https://connect.ilfm.org.uk/courses/',
      priceLabel: 'Members free / £45',
      eventType: 'Webinar',
      eventFormat: 'Online',
      industries: ['Legal'],
      description:
        'ILFM mid-month Lunch & Learn webinar via Zoom — expert guest speakers on legal finance, compliance and practice management. Free for ILFM members; £45 for non-members. Not recorded. Book on ILFMConnect.',
    },
    lunchDays.map((d) => occ(d, '12:00:00', '13:00:00')),
    (ilfmOrg && ilfmOrg.photo_url) || null,
    'FREQ=MONTHLY'
  );

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
