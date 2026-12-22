#!/usr/bin/env node
/**
 * Workshop volume push toward ≥275 published workshop-ish listings.
 * NatWest / RBS Accelerator Grow Your Sales series, Herts Growth Hub programmes,
 * LinkedIn/AI/sales workshops. Multi-paragraph SEO + Link Out.
 *
 *   node scripts/import-workshop-wave-to-275.js
 *   node scripts/import-workshop-wave-to-275.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });
dotenv.config({ path: path.join(root, '.env.local') });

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
const SOURCE_PREFIX = 'wave-ws-to275';

function img(url) {
  const m = String(url || '').match(/https%3A%2F%2Fcdn\.evbuc\.com[^?&]+/i);
  if (m) {
    try {
      return eventImageDbValue(decodeURIComponent(m[0]));
    } catch (_) {}
  }
  return eventImageDbValue(url);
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
  if (spec.online) {
    return {
      venue: '',
      addressLine1: '',
      city: '',
      postcode: '',
      location: 'Online',
      outcode: '',
      lat: null,
      lng: null,
      regionSlug: '',
    };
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

function websiteHost(raw) {
  try {
    return new URL(String(raw || '').trim()).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

async function ensureOrganiser(sb, block) {
  const name = block.name;
  const host = websiteHost(block.website);
  // Prefer real organiser sites over Eventbrite /o/ pages when matching.
  const websiteOr =
    host && !/eventbrite\./i.test(host)
      ? ',website.ilike.%' + host.replace(/%/g, '') + '%'
      : '';
  const { data: existing } = await sb
    .from('organisers')
    .select('id, name, website')
    .or(
      (block.matchOr || 'name.ilike.%' + name.replace(/%/g, '') + '%') + websiteOr
    )
    .limit(20);
  const exact = (existing || []).find(
    (o) => String(o.name || '').toLowerCase() === name.toLowerCase()
  );
  const fuzzy = (existing || []).find((o) =>
    block.nameMatch ? block.nameMatch.test(String(o.name || '')) : false
  );
  const byWebsite = (existing || []).find((o) => {
    const oh = websiteHost(o.website);
    return host && oh && oh === host && !/eventbrite\./i.test(host);
  });
  let orgId = block.organiserId || (exact || fuzzy || byWebsite || {}).id || null;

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
      industries: normalizeEventNicheTags(block.industries || ['Networking', 'Training']),
      logoUrl: block.logoUrl || null,
    });
    orgId = org.id;
    console.log('  · created org', orgId);
  } else {
    const patch = { listing_status: 'published' };
    // Never overwrite a real site with an Eventbrite organiser / event URL.
    if (block.website && !/eventbrite\.|tickettailor\.|lu\.ma|meetup\.com/i.test(websiteHost(block.website))) {
      patch.website = block.website;
    }
    if (block.description) patch.description = block.description;
    if (block.email) {
      patch.contact_email = String(block.email).toLowerCase();
      patch.email = String(block.email).toLowerCase();
    }
    if (block.logoUrl) patch.photo_url = block.logoUrl;
    await sb.from('organisers').update(patch).eq('id', orgId);
    console.log('  · organiser ok', orgId);
  }
  await assignUniqueOrganiserSlug(sb, orgId, name);
  return orgId;
}

async function upsertWorkshop(sb, organiserId, spec) {
  const niches = normalizeEventNicheTags(spec.industries || ['Sales', 'Training']);
  const occurrences = [{ date: spec.startsAt, endDate: spec.endsAt }];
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
      (plan.allDatesExist ? ' (refresh existing)' : '')
  );

  const imageUrl = img(spec.imageUrl);
  const day = String(spec.startsAt).slice(0, 10);

  if (plan.existingRows && plan.existingRows.length) {
    if (APPLY) {
      for (const row of plan.existingRows) {
        await applyLinkOut(
          sb,
          row.id,
          spec.bookingUrl,
          spec.priceLabel,
          sourceId(organiserId, day, spec.title)
        );
        const patch = {
          title: spec.title,
          description: spec.description,
          status: 'published',
          approval_status: 'Approved',
          event_type: 'Workshop',
          meeting_type: spec.online ? 'Online' : 'In person',
          image_url: imageUrl,
          photo_url: imageUrl,
        };
        if (niches.length) patch.industries = niches;
        if (spec.online) {
          patch.location_label = 'Online';
          patch.city = null;
          patch.venue = null;
        } else {
          if (spec.venue) patch.venue = spec.venue;
          if (spec.city) patch.city = spec.city;
          if (spec.postcode) patch.postcode = spec.postcode;
          if (spec.addressLine1) patch.address = spec.addressLine1;
        }
        await sb.from('events').update(patch).eq('id', row.id);
      }
    }
    if (plan.allDatesExist) return;
  }

  if (!APPLY) {
    console.log('    would create');
    return;
  }

  const geo = await enrichGeo(spec);
  const seriesGroupId =
    plan.seriesGroupId || resolveSeriesGroupId(null, 1 + (plan.existingRows || []).length);
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: 'Workshop',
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
  if (!toCreate.length) return;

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
    const patch = {
      location_label: spec.online ? 'Online' : geo.location || geo.city,
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: imageUrl,
      photo_url: imageUrl,
      event_type: 'Workshop',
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
    await applyLinkOut(
      sb,
      ev.id,
      spec.bookingUrl,
      spec.priceLabel,
      sourceId(organiserId, day, spec.title)
    );
  }
}

const IMG = {
  herts: 'https://cdn.evbuc.com/images/1199892764/1728972888463/1/original.20261216-100118',
  hertsCash: 'https://cdn.evbuc.com/images/1199899989/1728972888463/1/original.20261216-123858',
  leeds: 'https://cdn.evbuc.com/images/1198612224/2991778131841/1/original.20261124-150129',
  birm: 'https://cdn.evbuc.com/images/1189286742/2985331681368/1/original.20260721-090800',
  aiCyclops: 'https://cdn.evbuc.com/images/1198244724/2856902112691/1/original.20261118-145723',
  aiSales: 'https://cdn.evbuc.com/images/1192047650/39985956/1/original.20260827-162408',
  liverpool: 'https://cdn.evbuc.com/images/1195078115/53236245274/1/original.20261005-142056',
  dtre: 'https://cdn.evbuc.com/images/1199191830/204589960502/1/original.20261204-105128',
};

const ORGS = {
  hertsGrowthHub: {
    name: 'Hertfordshire Growth Hub',
    matchOr: 'name.ilike.%Hertfordshire Growth Hub%',
    website: 'https://www.hertfordshiregrowthhub.com/',
  },
  leedsNatwest: {
    name: 'Leeds NatWest Accelerator',
    matchOr: 'name.ilike.%Leeds NatWest Accelerator%',
    website: 'https://www.eventbrite.co.uk/o/leeds-natwest-accelerator-17154864305',
    description: 'NatWest Accelerator Leeds — free founder workshops on sales, funding and growth.',
    industries: ['Sales', 'Startups', 'Training'],
  },
  birmNatwest: {
    name: 'Birmingham NatWest Accelerator',
    matchOr: 'name.ilike.%Birmingham NatWest Accelerator%',
    website: 'https://www.eventbrite.co.uk/o/birmingham-natwest-accelerator-52244276763',
    description: 'NatWest Accelerator Birmingham — free workshops and community for West Midlands founders.',
    industries: ['Sales', 'Startups', 'Training'],
  },
  newcastleNatwest: {
    name: 'Newcastle NatWest Accelerator',
    matchOr: 'name.ilike.%Newcastle NatWest Accelerator%',
    website: 'https://www.eventbrite.co.uk/o/newcastle-natwest-accelerator-17155102964',
    description: 'NatWest Accelerator Newcastle — sales and funding workshops at The Lumen.',
    industries: ['Sales', 'Startups', 'Training'],
  },
  glasgowRbs: {
    name: 'Glasgow Royal Bank Accelerator',
    matchOr: 'name.ilike.%Glasgow Royal Bank Accelerator%',
    website: 'https://www.eventbrite.co.uk/o/glasgow-royal-bank-accelerator-17187308838',
    description: 'Royal Bank Accelerator Glasgow — free founder workshops on sales and funding.',
    industries: ['Sales', 'Startups', 'Training'],
  },
  liverpoolChamber: {
    name: 'Liverpool Chamber of Commerce',
    matchOr:
      'name.ilike.%Liverpool Chamber%,name.ilike.%Chamber of Commerce%Liverpool%,website.ilike.%liverpoolchamber.org.uk%',
    nameMatch: /liverpool.*chamber|chamber.*liverpool/i,
    website: 'https://www.liverpoolchamber.org.uk/',
    description: 'Liverpool Chamber of Commerce — Navigate knowledge-sharing and business support.',
    industries: ['Business Support', 'Networking'],
  },
  dtre: {
    name: 'Diversity Talks Real Estate',
    matchOr: 'name.ilike.%Diversity Talks Real Estate%',
    // Prefer no fake site over an Eventbrite event URL as the organiser website.
    website: null,
    description: 'Practical business development training for real estate professionals.',
    industries: ['Networking', 'Sales', 'Training'],
  },
  aiCyclops: {
    name: 'the AI Cyclops',
    matchOr: 'name.ilike.%AI Cyclops%,website.ilike.%theaicyclops.com%',
    website: 'https://theaicyclops.com',
    description: 'Hands-on AI and LinkedIn masterclasses for UK business owners in Milton Keynes.',
    industries: ['AI', 'Marketing', 'Training'],
  },
  adaptiveSales: {
    name: 'Adaptive Sales Group',
    matchOr: 'name.ilike.%Adaptive Sales%',
    website: 'https://www.adaptivesalesgroup.com/',
    description: 'Adaptive Sales Group — LinkedIn for Business masterclasses and sales training.',
    industries: ['Sales', 'Marketing', 'Training'],
  },
  brighterThinking: {
    name: 'Brighter Thinking Limited',
    matchOr: 'name.ilike.%Brighter Thinking%,website.ilike.%rachelbamber.com%',
    website: 'https://www.rachelbamber.com/',
    description: 'AI skills workshops for sales professionals and B2B founders.',
    industries: ['AI', 'Sales', 'Training'],
  },
  bristolCouncil: {
    name: 'Bristol City Council - Economic Development Team',
    matchOr: 'name.ilike.%Bristol City Council%',
    website: 'https://www.bristol.gov.uk/business',
    description: 'Free business workshops for Bristol-based SMEs via Economic Development.',
    industries: ['Business Support', 'Training'],
  },
  gambica: {
    name: 'GAMBICA',
    matchOr: 'name.ilike.%GAMBICA%',
    website: 'https://www.gambica.org.uk/',
  },
};

function growSalesDesc(city, sessionKey, sessionTitle, when, venueLine) {
  const blurbs = {
    ignite:
      'Workshop 1 of the Sales Accelerator — build a growth-oriented sales mindset, spot barriers and set clear actions for consistent progress.',
    customer:
      'Workshop 2 — deepen customer understanding with personas, validated needs and sharper targeting so your sales strategy fits real buyers.',
    unleash:
      'Workshop 3 — map your sales funnel, pick winning channels and run conversion experiments that make pipeline more predictable.',
    story:
      'Workshop 4 — craft a 60-second pitch, one-pager and pitch deck so you communicate value with confidence.',
    data:
      'Workshop 5 — organise CRM and sales metrics so you track leads, measure what matters and follow up with clarity.',
    playbook:
      'Workshop 6 — pull mindset, customer insight, funnel, story and data into a repeatable sales playbook (DEAL framework).',
  };
  return `Grow Your Sales: ${sessionTitle} — ${when} at ${venueLine}. Part of the free NatWest / Royal Bank Accelerator Sales Accelerator (six expert-led workshops over ~12 weeks; join the series or single sessions).

${blurbs[sessionKey] || 'Practical founder sales training with exercises, peer learning and takeaway actions.'}

Book free online. Ideal for ${city} sales workshops, NatWest Accelerator Grow Your Sales and founder sales training UK.`;
}

function grow(orgKey, city, venue, addressLine1, postcode, imageUrl, rows) {
  return rows.map((r) => ({
    orgKey,
    title: `Grow Your Sales: ${r.sessionTitle} — ${city}`,
    titleMatch: `Grow Your Sales: ${r.sessionTitle} — ${city}`,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    venue,
    addressLine1,
    city,
    postcode,
    priceLabel: 'Free',
    bookingUrl: r.bookingUrl,
    imageUrl,
    industries: ['Sales', 'Startups', 'Training'],
    description: growSalesDesc(city, r.key, r.sessionTitle, r.when, `${venue}, ${city}`),
  }));
}

const WORKSHOPS = [
  // —— Herts Growth Hub programmes (expand series + new titles) ——
  {
    orgKey: 'hertsGrowthHub',
    title: 'Growth Accelerator Programme — 13 Jan 2027',
    titleMatch: 'Growth Accelerator Programme — 13 Jan',
    startsAt: '2027-01-13T13:00:00Z',
    endsAt: '2027-01-13T16:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/growth-accelerator-programme-january-2027-cohort-tickets-2004287762652',
    imageUrl: IMG.herts,
    industries: ['Business Support', 'Sales', 'Training'],
    description: `Growth Accelerator Programme — Wednesday 13 January 2027, 1:00–4:00pm online (session 1 of 3; also 27 Jan and 9 Feb). Hertfordshire Growth Hub cohort for businesses with 3–9 employees, led by Bev Hurley CBE.

Explore growth barriers, strategic planning, sales and marketing effectiveness, customer retention, competitive positioning and profitability — with adviser follow-up support for Hertfordshire SMEs.

Fully funded for Hertfordshire businesses. Book online. Ideal for Hertfordshire Growth Hub workshops and SME growth planning online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Growth Accelerator Programme — 27 Jan 2027',
    titleMatch: 'Growth Accelerator Programme — 27 Jan',
    startsAt: '2027-01-27T13:00:00Z',
    endsAt: '2027-01-27T16:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/growth-accelerator-programme-january-2027-cohort-tickets-2004287762652',
    imageUrl: IMG.herts,
    industries: ['Business Support', 'Sales', 'Training'],
    description: `Growth Accelerator Programme — Tuesday 27 January 2027, 1:00–4:00pm online (session 2 of 3). Continue strategic growth planning with Hertfordshire Growth Hub: sales consistency, positioning and decisions that free you to work on the business.

Fully funded for Hertfordshire businesses. Book the cohort online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Growth Accelerator Programme — 9 Feb 2027',
    titleMatch: 'Growth Accelerator Programme — 9 Feb',
    startsAt: '2027-02-09T13:00:00Z',
    endsAt: '2027-02-09T16:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/growth-accelerator-programme-january-2027-cohort-tickets-2004287762652',
    imageUrl: IMG.herts,
    industries: ['Business Support', 'Sales', 'Training'],
    description: `Growth Accelerator Programme — Tuesday 9 February 2027, 1:00–4:00pm online (session 3 of 3). Final workshop in the January 2027 Hertfordshire Growth Hub cohort — lock in your growth plan and routes into further adviser support.

Fully funded for Hertfordshire businesses. Book online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Cut Costs. Win Customers. Go Greener',
    titleMatch: 'Cut Costs. Win Customers. Go Greener',
    startsAt: '2027-02-03T10:00:00Z',
    endsAt: '2027-02-03T12:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/cut-costs-win-customers-go-greener-tickets-2006060459837',
    imageUrl: IMG.herts,
    industries: ['Business Support', 'Marketing', 'Training'],
    description: `Cut Costs. Win Customers. Go Greener — Wednesday 3 February 2027, 10:00am–12:00pm online with Hertfordshire Growth Hub.

A practical workshop for Hertfordshire SMEs looking to reduce costs, strengthen customer acquisition and take greener operating steps without losing commercial focus.

Fully funded for Hertfordshire businesses. Book online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Bigger Opportunities. Bigger Customers — Session 2',
    titleMatch: 'Bigger Opportunities. Bigger Customers — Session 2',
    startsAt: '2027-02-12T10:00:00Z',
    endsAt: '2027-02-12T12:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/bigger-opportunities-bigger-customers-tickets-2005998465410',
    imageUrl: IMG.herts,
    industries: ['Sales', 'Business Support', 'Training'],
    description: `Bigger Opportunities. Bigger Customers — Session 2: Winning Bigger Customers — Thursday 12 February 2027, 10:00am–12:00pm online. Hertfordshire Growth Hub five-session programme (commit to all five).

Learn how larger organisations buy, engage decision-makers and strengthen B2B sales for higher-value opportunities.

Fully funded for Hertfordshire businesses. Book online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Bigger Opportunities. Bigger Customers — Session 3',
    titleMatch: 'Bigger Opportunities. Bigger Customers — Session 3',
    startsAt: '2027-02-26T10:00:00Z',
    endsAt: '2027-02-26T12:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/bigger-opportunities-bigger-customers-tickets-2005998465410',
    imageUrl: IMG.herts,
    industries: ['Sales', 'Business Support', 'Training'],
    description: `Bigger Opportunities. Bigger Customers — Session 3: Securing Contracts and Supply Chain Opportunities — Thursday 26 February 2027, 10:00am–12:00pm online. Hertfordshire Growth Hub.

Understand procurement, spot tenders that fit, and target contracts that support sustainable growth.

Fully funded for Hertfordshire businesses. Book online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Bigger Opportunities. Bigger Customers — Session 4',
    titleMatch: 'Bigger Opportunities. Bigger Customers — Session 4',
    startsAt: '2027-03-05T10:00:00Z',
    endsAt: '2027-03-05T12:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/bigger-opportunities-bigger-customers-tickets-2005998465410',
    imageUrl: IMG.herts,
    industries: ['Sales', 'Business Support', 'Training'],
    description: `Bigger Opportunities. Bigger Customers — Session 4: Growing Beyond Your Market — Thursday 5 March 2027, 10:00am–12:00pm online. Hertfordshire Growth Hub.

Explore new markets, export routes and a practical expansion strategy for Hertfordshire SMEs ready for larger opportunities.

Fully funded for Hertfordshire businesses. Book online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Bigger Opportunities. Bigger Customers — Session 5',
    titleMatch: 'Bigger Opportunities. Bigger Customers — Session 5',
    startsAt: '2027-03-12T10:00:00Z',
    endsAt: '2027-03-12T12:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/bigger-opportunities-bigger-customers-tickets-2005998465410',
    imageUrl: IMG.herts,
    industries: ['Sales', 'Business Support', 'Training'],
    description: `Bigger Opportunities. Bigger Customers — Session 5: Building Strategic Partnerships — Thursday 12 March 2027, 10:00am–12:00pm online. Final session of the Hertfordshire Growth Hub programme.

Use partnerships, collaborations and supply-chain relationships to access larger opportunities and accelerate growth.

Fully funded for Hertfordshire businesses. Book online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Introduction into Raising Equity',
    titleMatch: 'Introduction into Raising Equity',
    startsAt: '2027-02-11T12:00:00Z',
    endsAt: '2027-02-11T13:30:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/introduction-into-raising-equity-tickets-2006062781782',
    imageUrl: IMG.herts,
    industries: ['Business Support', 'Startups', 'Training'],
    description: `Introduction into Raising Equity — Thursday 11 February 2027, 12:00–1:30pm online with Hertfordshire Growth Hub.

An accessible briefing for Hertfordshire founders exploring equity finance: what investors look for, when equity fits, and how to prepare before you raise.

Fully funded for Hertfordshire businesses. Book online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Cash Flow Strategies for Business Growth',
    titleMatch: 'Cash Flow Strategies for Business Growth',
    startsAt: '2027-02-25T09:30:00Z',
    endsAt: '2027-02-25T13:30:00Z',
    venue: 'The Comet Hotel',
    addressLine1: 'Saint Albans Road West',
    city: 'Hatfield',
    postcode: 'AL10 9RH',
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/cash-flow-strategies-for-business-growth-tickets-2006060418714',
    imageUrl: IMG.hertsCash,
    industries: ['Business Support', 'Training'],
    description: `Cash Flow Strategies for Business Growth — Thursday 25 February 2027, 9:30am–1:30pm at The Comet Hotel, Hatfield AL10 9RH. Hertfordshire Growth Hub.

A four-hour in-person workshop on forecasting cash, releasing working capital, tackling late payments, protecting margins and knowing when external finance helps — plus adviser follow-up.

Fully funded for Hertfordshire businesses. Book online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Your Company Has Grown — Marketing Session 1 (2 Mar)',
    titleMatch: 'Your Company Has Grown — Marketing Session 1',
    startsAt: '2027-03-02T10:00:00Z',
    endsAt: '2027-03-02T12:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/your-company-has-grown-your-marketing-hasnt-caught-up-yet-tickets-2006058635380',
    imageUrl: IMG.herts,
    industries: ['Marketing', 'Business Support', 'Training'],
    description: `Your Company Has Grown. Your Marketing Hasn't Caught Up Yet — Session 1, Tuesday 2 March 2027, 10:00am–12:00pm online. Five-week Hertfordshire Growth Hub programme (2, 9, 16, 23 Mar and 13 Apr).

For founders who need to lead marketing again: goals, audiences, LinkedIn and referrals, budget and ROI — so you direct the team instead of guessing.

Fully funded for Hertfordshire businesses. Book online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Your Company Has Grown — Marketing Session 2 (9 Mar)',
    titleMatch: 'Your Company Has Grown — Marketing Session 2',
    startsAt: '2027-03-09T10:00:00Z',
    endsAt: '2027-03-09T12:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/your-company-has-grown-your-marketing-hasnt-caught-up-yet-tickets-2006058635380',
    imageUrl: IMG.herts,
    industries: ['Marketing', 'Business Support', 'Training'],
    description: `Your Company Has Grown — Marketing Session 2, Tuesday 9 March 2027, 10:00am–12:00pm online. Hertfordshire Growth Hub five-week programme for founders reclaiming marketing leadership.

Fully funded for Hertfordshire businesses. Book online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Your Company Has Grown — Marketing Session 3 (16 Mar)',
    titleMatch: 'Your Company Has Grown — Marketing Session 3',
    startsAt: '2027-03-16T10:00:00Z',
    endsAt: '2027-03-16T12:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/your-company-has-grown-your-marketing-hasnt-caught-up-yet-tickets-2006058635380',
    imageUrl: IMG.herts,
    industries: ['Marketing', 'Business Support', 'Training'],
    description: `Your Company Has Grown — Marketing Session 3, Tuesday 16 March 2027, 10:00am–12:00pm online. Continue the Hertfordshire Growth Hub marketing leadership programme.

Fully funded for Hertfordshire businesses. Book online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Your Company Has Grown — Marketing Session 4 (23 Mar)',
    titleMatch: 'Your Company Has Grown — Marketing Session 4',
    startsAt: '2027-03-23T10:00:00Z',
    endsAt: '2027-03-23T12:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/your-company-has-grown-your-marketing-hasnt-caught-up-yet-tickets-2006058635380',
    imageUrl: IMG.herts,
    industries: ['Marketing', 'Business Support', 'Training'],
    description: `Your Company Has Grown — Marketing Session 4, Tuesday 23 March 2027, 10:00am–12:00pm online. Hertfordshire Growth Hub programme on measurement, ROI and directing marketing with confidence.

Fully funded for Hertfordshire businesses. Book online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Your Company Has Grown — Marketing Session 5 (13 Apr)',
    titleMatch: 'Your Company Has Grown — Marketing Session 5',
    startsAt: '2027-04-13T10:00:00Z',
    endsAt: '2027-04-13T12:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/your-company-has-grown-your-marketing-hasnt-caught-up-yet-tickets-2006058635380',
    imageUrl: IMG.herts,
    industries: ['Marketing', 'Business Support', 'Training'],
    description: `Your Company Has Grown — Marketing Session 5, Tuesday 13 April 2027, 10:00am–12:00pm online. Final session: a 6–12 month marketing plan you lead — Hertfordshire Growth Hub.

Fully funded for Hertfordshire businesses. Book online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Finance and Funding for Growth',
    titleMatch: 'Finance and Funding for Growth',
    startsAt: '2027-03-09T09:30:00Z',
    endsAt: '2027-03-09T13:30:00Z',
    venue: 'The Comet Hotel',
    addressLine1: 'Saint Albans Road West',
    city: 'Hatfield',
    postcode: 'AL10 9RH',
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/finance-and-funding-for-growth-tickets-2006060697548',
    imageUrl: IMG.hertsCash,
    industries: ['Business Support', 'Training'],
    description: `Finance and Funding for Growth — Tuesday 9 March 2027, 9:30am–1:30pm at The Comet Hotel, Hatfield. Hertfordshire Growth Hub in-person workshop for SMEs planning funding and stronger financial foundations.

Fully funded for Hertfordshire businesses. Book online.`,
  },

  // —— Leeds NatWest Grow Your Sales (6) ——
  ...grow(
    'leedsNatwest',
    'Leeds',
    'NatWest Accelerator Leeds',
    '2 Whitehall Quay',
    'LS1 4HR',
    IMG.leeds,
    [
      {
        key: 'ignite',
        sessionTitle: 'Ignite Your Sales Success',
        when: 'Thursday 28 January 2027, 10:00am–12:00pm',
        startsAt: '2027-01-28T10:00:00Z',
        endsAt: '2027-01-28T12:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-ignite-your-sales-success-tickets-2005399109721',
      },
      {
        key: 'customer',
        sessionTitle: 'Master Customer-Obsessed Selling',
        when: 'Thursday 11 February 2027, 10:00am–12:00pm',
        startsAt: '2027-02-11T10:00:00Z',
        endsAt: '2027-02-11T12:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-master-customer-obsessed-selling-tickets-2005465638711',
      },
      {
        key: 'unleash',
        sessionTitle: 'Unleash Your Sales Power',
        when: 'Thursday 25 February 2027, 10:00am–12:00pm',
        startsAt: '2027-02-25T10:00:00Z',
        endsAt: '2027-02-25T12:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-unleash-your-sales-power-tickets-2005465851347',
      },
      {
        key: 'story',
        sessionTitle: 'Tell Your Business Story',
        when: 'Thursday 11 March 2027, 10:00am–12:00pm',
        startsAt: '2027-03-11T10:00:00Z',
        endsAt: '2027-03-11T12:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-tell-your-business-story-tickets-2005465919551',
      },
      {
        key: 'data',
        sessionTitle: 'Unlock Your Data',
        when: 'Thursday 25 March 2027, 10:00am–12:00pm',
        startsAt: '2027-03-25T10:00:00Z',
        endsAt: '2027-03-25T12:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-unlock-your-data-tickets-2005468735975',
      },
      {
        key: 'playbook',
        sessionTitle: 'The Ultimate Sales Playbook',
        when: 'Thursday 15 April 2027, 10:00am–12:00pm',
        startsAt: '2027-04-15T09:00:00Z',
        endsAt: '2027-04-15T11:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-the-ultimate-sales-playbook-tickets-2005470998743',
      },
    ]
  ),

  // —— Birmingham NatWest (available live dates) ——
  ...grow(
    'birmNatwest',
    'Birmingham',
    "2 St Philip's Place",
    "2 Saint Philip's Place",
    'B3 2RB',
    IMG.birm,
    [
      {
        key: 'ignite',
        sessionTitle: 'Ignite Your Sales Success',
        when: 'Thursday 21 January 2027, 9:30am–12:30pm',
        startsAt: '2027-01-21T09:30:00Z',
        endsAt: '2027-01-21T12:30:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-ignite-your-sales-success-tickets-2005638999237',
      },
      {
        key: 'customer',
        sessionTitle: 'Master Customer-Obsessed Selling',
        when: 'Thursday 4 February 2027, 9:30am–12:30pm',
        startsAt: '2027-02-04T09:30:00Z',
        endsAt: '2027-02-04T12:30:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-master-customer-obsessed-selling-tickets-2005639696322',
      },
      {
        key: 'story',
        sessionTitle: 'Tell Your Business Story',
        when: 'Thursday 11 March 2027, 9:30am–12:30pm',
        startsAt: '2027-03-11T09:30:00Z',
        endsAt: '2027-03-11T12:30:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-tell-your-business-story-tickets-2005642311143',
      },
    ]
  ),
  {
    orgKey: 'birmNatwest',
    title: 'Fund Your Business Your Way: Fund Your Vision — Birmingham',
    titleMatch: 'Fund Your Business Your Way: Fund Your Vision — Birmingham',
    startsAt: '2027-01-12T09:30:00Z',
    endsAt: '2027-01-12T12:30:00Z',
    venue: "2 St Philip's Place",
    addressLine1: "2 Saint Philip's Place",
    city: 'Birmingham',
    postcode: 'B3 2RB',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/fund-your-business-your-way-fund-your-vision-tickets-2005643041327',
    imageUrl: IMG.birm,
    industries: ['Startups', 'Business Support', 'Training'],
    description: `Fund Your Business Your Way: Fund Your Vision — Monday 12 January 2027, 9:30am–12:30pm at 2 St Philip's Place, Birmingham B3 2RB. Free NatWest Accelerator workshop for founders clarifying funding options and vision.

Book online. Ideal for Birmingham founder funding workshops and NatWest Accelerator training.`,
  },

  // —— Newcastle ——
  ...grow(
    'newcastleNatwest',
    'Newcastle',
    'The Lumen',
    "Saint James' Boulevard",
    'NE4 5BZ',
    IMG.leeds,
    [
      {
        key: 'ignite',
        sessionTitle: 'Ignite Your Sales Success',
        when: 'Wednesday 20 January 2027, 9:30am–12:00pm',
        startsAt: '2027-01-20T09:30:00Z',
        endsAt: '2027-01-20T12:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-ignite-your-sales-success-tickets-2005547439379',
      },
      {
        key: 'customer',
        sessionTitle: 'Master Customer-Obsessed Selling',
        when: 'Wednesday 3 February 2027, 9:30am–12:00pm',
        startsAt: '2027-02-03T09:30:00Z',
        endsAt: '2027-02-03T12:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-master-customer-obsessed-selling-tickets-2005547742285',
      },
      {
        key: 'unleash',
        sessionTitle: 'Unleash Your Sales Power',
        when: 'Wednesday 24 February 2027, 9:30am–12:00pm',
        startsAt: '2027-02-24T09:30:00Z',
        endsAt: '2027-02-24T12:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-unleash-your-sales-power-tickets-2005547928843',
      },
      {
        key: 'story',
        sessionTitle: 'Tell Your Business Story',
        when: 'Wednesday 10 March 2027, 9:30am–12:00pm',
        startsAt: '2027-03-10T09:30:00Z',
        endsAt: '2027-03-10T12:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-tell-your-business-story-tickets-2005548506571',
      },
      {
        key: 'playbook',
        sessionTitle: 'The Ultimate Sales Playbook',
        when: 'Wednesday 14 April 2027, 9:30am–12:00pm',
        startsAt: '2027-04-14T08:30:00Z',
        endsAt: '2027-04-14T11:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-the-ultimate-sales-playbook-tickets-2005548748294',
      },
    ]
  ),

  // —— Glasgow ——
  ...grow(
    'glasgowRbs',
    'Glasgow',
    'Accelerator Hub',
    '110 Queen Street',
    'G1 3BX',
    IMG.leeds,
    [
      {
        key: 'ignite',
        sessionTitle: 'Ignite Your Sales Success',
        when: 'Thursday 21 January 2027, 10:00am–12:00pm',
        startsAt: '2027-01-21T10:00:00Z',
        endsAt: '2027-01-21T12:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-ignite-your-sales-success-tickets-2006253146167',
      },
      {
        key: 'customer',
        sessionTitle: 'Master Customer-Obsessed Selling',
        when: 'Tuesday 2 February 2027, 10:00am–12:00pm',
        startsAt: '2027-02-02T10:00:00Z',
        endsAt: '2027-02-02T12:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-master-customer-obsessed-selling-tickets-2006253445061',
      },
      {
        key: 'unleash',
        sessionTitle: 'Unleash Your Sales Power',
        when: 'Thursday 25 February 2027, 10:00am–12:00pm',
        startsAt: '2027-02-25T10:00:00Z',
        endsAt: '2027-02-25T12:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-unleash-your-sales-power-tickets-2006253553385',
      },
      {
        key: 'playbook',
        sessionTitle: 'The Ultimate Sales Playbook',
        when: 'Thursday 15 April 2027, 10:00am–12:00pm',
        startsAt: '2027-04-15T09:00:00Z',
        endsAt: '2027-04-15T11:00:00Z',
        bookingUrl:
          'https://www.eventbrite.co.uk/e/grow-your-sales-the-ultimate-sales-playbook-tickets-2006254225395',
      },
    ]
  ),
  {
    orgKey: 'leedsNatwest',
    title: 'Fund Your Business Your Way: Fund Your Vision — Leeds',
    titleMatch: 'Fund Your Business Your Way: Fund Your Vision — Leeds',
    startsAt: '2027-01-21T10:00:00Z',
    endsAt: '2027-01-21T12:00:00Z',
    venue: 'NatWest Accelerator Leeds',
    addressLine1: '2 Whitehall Quay',
    city: 'Leeds',
    postcode: 'LS1 4HR',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/fund-your-business-your-way-fund-your-vision-tickets-2005475063902',
    imageUrl: IMG.leeds,
    industries: ['Startups', 'Business Support', 'Training'],
    description: `Fund Your Business Your Way: Fund Your Vision — Thursday 21 January 2027, 10:00am–12:00pm at NatWest Accelerator Leeds, 2 Whitehall Quay, LS1 4HR.

Clarify funding routes that fit your vision — free founder workshop from Leeds NatWest Accelerator.

Book online.`,
  },

  // —— Other LinkedIn / AI / sales ——
  {
    orgKey: 'liverpoolChamber',
    title: 'Navigate Knowledge Sharing: Sales & Marketing',
    titleMatch: 'Navigate Knowledge Sharing: Sales & Marketing',
    startsAt: '2027-01-20T10:00:00Z',
    endsAt: '2027-01-20T12:00:00Z',
    venue: 'The Old Hall, Cotton Exchange',
    addressLine1: 'Bixteth Street',
    city: 'Liverpool',
    postcode: 'L3 9LQ',
    priceLabel: 'Enquire for price',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/navigate-knowledge-sharing-sales-marketing-tickets-2002944477851',
    imageUrl: IMG.liverpool,
    industries: ['Sales', 'Marketing', 'Networking'],
    description: `Navigate Knowledge Sharing: Sales & Marketing — Wednesday 20 January 2027, 10:00am–12:00pm at The Old Hall, Cotton Exchange, Bixteth Street, Liverpool L3 9LQ. Liverpool Chamber of Commerce.

Join-up sales, marketing, brand and relationships: audience clarity, proposition, visibility, pipeline, content, follow-up and human processes that convert attention into growth.

Book online. Ideal for Liverpool Chamber sales workshops and Merseyside SME marketing training.`,
  },
  {
    orgKey: 'dtre',
    title: 'From Networking to Business Development',
    titleMatch: 'From Networking to Business Development',
    startsAt: '2027-03-03T09:00:00Z',
    endsAt: '2027-03-03T11:00:00Z',
    venue: 'JP Morgan - Victoria Embankment',
    addressLine1: '60 Victoria Embankment',
    city: 'London',
    postcode: 'EC4Y 0JP',
    priceLabel: 'From £195 + VAT',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/from-networking-to-business-development-tickets-2005952527007',
    imageUrl: IMG.dtre,
    industries: ['Networking', 'Sales', 'Training'],
    description: `From Networking to Business Development — Wednesday 3 March 2027, 9:00–11:00am in London (JP Morgan Victoria Embankment). Diversity Talks Real Estate — limited to 20 participants.

Practical skills for growing your network, strengthening client relationships and generating new business — from informal networking to pitches and tenders, with an authentic style that fits you.

Tickets from about £195 + VAT. Ideal for London real estate BD training and networking-to-sales workshops.`,
  },
  {
    orgKey: 'aiCyclops',
    title: 'LinkedIn: Turn Your Profile into a Business Development Tool',
    titleMatch: 'LinkedIn: Turn Your Profile into a Business Development',
    startsAt: '2027-02-23T09:30:00Z',
    endsAt: '2027-02-23T12:30:00Z',
    venue: 'Kents Hill Park Training and Conference Centre',
    addressLine1: 'Timbold Drive',
    city: 'Milton Keynes',
    postcode: 'MK7 6BZ',
    priceLabel: 'Enquire for price',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/linkedin-turn-your-profile-into-a-business-development-tool-tickets-2005404609170',
    imageUrl: IMG.aiCyclops,
    industries: ['Marketing', 'AI', 'Training'],
    description: `LinkedIn: Turn Your Profile into a Business Development Tool — Tuesday 23 February 2027, 9:30am–12:30pm at Kents Hill Park, Milton Keynes MK7 6BZ. Hosted by the AI Cyclops (max 14 places).

Hands-on masterclass using AI to strengthen positioning, plan posts buyers care about, prepare human-reviewed conversation starters and measure engagement that matters — without spam.

Book online. Ideal for Milton Keynes LinkedIn workshops and AI-assisted BD training.`,
  },
  {
    orgKey: 'aiCyclops',
    title: 'Grok Bots: Find More Customers with AI',
    titleMatch: 'Grok Bots: Find More Customers with AI',
    startsAt: '2027-03-10T13:30:00Z',
    endsAt: '2027-03-10T16:30:00Z',
    venue: 'Kents Hill Park Training and Conference Centre',
    addressLine1: 'Timbold Drive',
    city: 'Milton Keynes',
    postcode: 'MK7 6BZ',
    priceLabel: 'Enquire for price',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/grok-bots-find-more-customers-with-ai-tickets-2005404334348',
    imageUrl: IMG.aiCyclops,
    industries: ['AI', 'Sales', 'Training'],
    description: `Grok Bots: Find More Customers with AI — Wednesday 10 March 2027, 1:30–4:30pm at Kents Hill Park, Milton Keynes. the AI Cyclops three-hour masterclass (max 14).

Build a reusable prospect-research and lead-generation workflow: research markets, qualify organisations from public sources, draft personalised outreach for human review, and respect privacy rules.

Book online. Ideal for Milton Keynes AI prospecting workshops and SME lead-gen training.`,
  },
  {
    orgKey: 'adaptiveSales',
    title: 'LinkedIn for Business: a Masterclass ONLINE',
    titleMatch: 'LinkedIn for Business: a Masterclass ONLINE',
    startsAt: '2027-03-25T09:30:00Z',
    endsAt: '2027-03-25T16:30:00Z',
    online: true,
    priceLabel: 'Enquire for price',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/linkedin-for-business-a-masterclass-online-tickets-2006112911722',
    imageUrl: IMG.aiCyclops,
    industries: ['Marketing', 'Sales', 'Training'],
    description: `LinkedIn for Business: a Masterclass ONLINE — Thursday 25 March 2027, 9:30am–4:30pm (two live parts same day). Adaptive Sales Group / Tadpole Training.

Morning: rebuild a client-attractive profile together. Afternoon: search decision-makers, engagement, personal brand and approaching prospects — laptop/tablet required (not phone).

Book online. Ideal for online LinkedIn masterclasses UK and full-day LinkedIn for business training.`,
  },
  {
    orgKey: 'brighterThinking',
    title: 'AI Skills for Sales',
    titleMatch: 'AI Skills for Sales',
    startsAt: '2027-01-21T09:30:00Z',
    endsAt: '2027-01-21T16:30:00Z',
    venue: 'The Screen Club',
    city: 'Leeds',
    postcode: 'LS2 7PA',
    priceLabel: 'Enquire for price',
    bookingUrl: 'https://www.eventbrite.co.uk/e/ai-skills-for-sales-tickets-2003828025566',
    imageUrl: IMG.aiSales,
    industries: ['AI', 'Sales', 'Training'],
    description: `AI Skills for Sales — Thursday 21 January 2027, 9:30am–4:30pm at The Screen Club, Leeds LS2 7PA. Brighter Thinking Limited full-day workshop.

Prompting frameworks, prospect research, persuasive communication, spotting hallucinations, privacy and building AI into a daily sales workflow — for owners, MDs and B2B professionals.

Book online. Ideal for Leeds AI sales workshops and practical AI for B2B selling.`,
  },
  {
    orgKey: 'bristolCouncil',
    title: 'AI for Sales and Marketing',
    titleMatch: 'AI for Sales and Marketing',
    startsAt: '2027-02-23T09:30:00Z',
    endsAt: '2027-02-23T11:30:00Z',
    venue: 'Ambition House',
    addressLine1: '2 Stile Acres',
    city: 'Bristol',
    postcode: 'BS11 0PZ',
    priceLabel: 'Free (Bristol businesses)',
    bookingUrl: 'https://www.eventbrite.co.uk/e/ai-for-sales-and-marketing-tickets-2004808456060',
    imageUrl: IMG.aiSales,
    industries: ['AI', 'Sales', 'Marketing'],
    description: `AI for Sales and Marketing — Tuesday 23 February 2027, 9:30–11:30am at Ambition House, Bristol BS11 0PZ. Free workshop via Bristol City Council Economic Development (eligibility: Bristol area).

Practical insight on using AI to make sales and marketing more effective — for local small business owners seeking new opportunities.

Book online. Ideal for Bristol AI workshops and free SME sales training.`,
  },
  {
    orgKey: 'gambica',
    title: 'Prospecting for New Business in the Time of AI',
    titleMatch: 'Prospecting for New Business in the Time of AI',
    startsAt: '2027-03-24T10:00:00Z',
    endsAt: '2027-03-24T15:30:00Z',
    venue: 'GAMBICA Association Ltd',
    city: 'London',
    postcode: 'E1W 1YZ',
    priceLabel: 'Shared cost (members)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/shared-cost-training-prospecting-for-new-business-in-the-time-of-ai-tickets-2006115534567',
    imageUrl: IMG.aiSales,
    industries: ['Sales', 'AI', 'Industry'],
    description: `Shared-cost training: Prospecting for new business in the time of AI — Wednesday 24 March 2027, 10:00am–3:30pm at GAMBICA, London E1W 1YZ. Members-only shared-cost session with George James trainers.

Cover why prospecting matters, free LinkedIn prospecting tools, AI’s role, and getting appointments with identified prospects.

Book online. / GAMBICA. Ideal for industry association sales training and AI-assisted prospecting workshops London.`,
  },
];

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY' : 'DRY RUN');
  console.log('Workshop specs:', WORKSHOPS.length);

  const orgIds = {};
  for (const [key, block] of Object.entries(ORGS)) {
    console.log('\nOrg:', block.name);
    orgIds[key] = await ensureOrganiser(sb, block);
  }

  console.log('\nWorkshops:');
  for (const w of WORKSHOPS) {
    await upsertWorkshop(sb, orgIds[w.orgKey], w);
  }

  if (!APPLY) console.log('\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
