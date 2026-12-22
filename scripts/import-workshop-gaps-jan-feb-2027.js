#!/usr/bin/env node
/**
 * Workshop coverage gaps (Jan–Feb 2027): networking skills, LinkedIn, sales & marketing.
 * Sources: Eventbrite public listings. Multi-paragraph SEO + Link Out booking URLs.
 *
 *   node scripts/import-workshop-gaps-jan-feb-2027.js
 *   node scripts/import-workshop-gaps-jan-feb-2027.js --apply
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
const SOURCE_PREFIX = 'wave-ws-gaps-janfeb27';

function img(url) {
  // Prefer direct CDN when wrapped by Eventbrite img proxy.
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

function isTicketPlatformHost(host) {
  return /eventbrite\.|tickettailor\.|lu\.ma|meetup\.com/i.test(String(host || ''));
}

async function ensureOrganiser(sb, block) {
  const name = block.name;
  const host = websiteHost(block.website);
  const websiteOr =
    host && !isTicketPlatformHost(host)
      ? ',website.ilike.%' + host.replace(/%/g, '') + '%'
      : '';
  const { data: existing } = await sb
    .from('organisers')
    .select('id, name, website')
    .or((block.matchOr || 'name.ilike.%' + name.replace(/%/g, '') + '%') + websiteOr)
    .limit(20);
  const exact = (existing || []).find(
    (o) => String(o.name || '').toLowerCase() === name.toLowerCase()
  );
  const fuzzy = (existing || []).find((o) =>
    block.nameMatch ? block.nameMatch.test(String(o.name || '')) : false
  );
  const byWebsite = (existing || []).find((o) => {
    const oh = websiteHost(o.website);
    return host && oh && oh === host && !isTicketPlatformHost(host);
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
    if (block.website && !isTicketPlatformHost(websiteHost(block.website))) {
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
  const niches = normalizeEventNicheTags(spec.industries || ['Networking', 'Training']);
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

const ORGS = {
  elevate: {
    name: 'Elevate',
    matchOr: 'name.ilike.%Elevate%',
    nameMatch: /^Elevate$/i,
    website: 'https://www.eventbrite.co.uk/o/elevate-527428717667',
    description: 'Elevate delivers practical business workshops and masterclasses for UK owners and professionals.',
    industries: ['Networking', 'Training'],
  },
  jam: {
    name: 'JAM Training & Development',
    matchOr: 'name.ilike.%JAM Training%',
    website: 'https://www.eventbrite.co.uk/o/jonathan-mussen-3008635116483',
    description: 'JAM Training & Development — practical networking and communication workshops led by Jonathan Mussen.',
    industries: ['Networking', 'Training'],
  },
  edinburghConnections: {
    organiserId: '583b4295-09ee-44e3-a399-24f6d53e07ca',
    name: 'Edinburgh Connections',
    website: 'https://www.edinburghconnections.co.uk/',
  },
  businessSheffield: {
    name: 'Business Sheffield',
    matchOr: 'name.ilike.%Business Sheffield%',
    website: 'https://www.sheffield.gov.uk/business',
    description: 'Business Sheffield — free and low-cost support, workshops and networking for Sheffield SMEs.',
    industries: ['Business Support', 'Training'],
  },
  solentFreeport: {
    name: 'Solent Freeport',
    matchOr: 'name.ilike.%Solent Freeport%',
    website: 'https://solentfreeport.com/',
    description: 'Solent Freeport — trade, investment and business skills support across the Solent region.',
    industries: ['Business Support', 'Training'],
  },
  hertsGrowthHub: {
    name: 'Hertfordshire Growth Hub',
    matchOr: 'name.ilike.%Hertfordshire Growth Hub%',
    website: 'https://www.hertfordshiregrowthhub.com/',
    description: 'Hertfordshire Growth Hub — fully funded advice and workshops for Hertfordshire SMEs.',
    industries: ['Business Support', 'Marketing'],
  },
  startupCroydon: {
    name: 'StartUp Croydon',
    matchOr: 'name.ilike.%StartUp Croydon%,name.ilike.%Start Up Croydon%',
    website: 'https://www.startupcroydon.com/',
    description: 'StartUp Croydon — bootcamps, advice and community for founders in Croydon and South London.',
    industries: ['Startups', 'Training'],
  },
  fionaStacey: {
    name: 'Fiona Stacey Sales Specialist',
    matchOr: 'name.ilike.%Fiona Stacey%',
    website: 'https://www.eventbrite.co.uk/o/fiona-stacey-sales-specialist-2761116977591',
    description: 'Sales workshops and strategy days for UK business owners who want a clearer sales plan.',
    industries: ['Sales', 'Training'],
  },
  gambica: {
    name: 'GAMBICA',
    matchOr: 'name.ilike.%GAMBICA%',
    website: 'https://www.gambica.org.uk/',
    description: 'GAMBICA — trade association for instrumentation, control, automation and laboratory technology.',
    industries: ['Industry', 'Training'],
  },
  mavx: {
    name: 'MavX',
    matchOr: 'name.ilike.%MavX%,name.ilike.%MAVX%',
    nameMatch: /^mav.?x/i,
    website: 'https://www.eventbrite.co.uk/o/mavx-london-109214366151',
    description: 'MavX — practical LinkedIn social selling courses for UK business owners and sales teams.',
    industries: ['Sales', 'Marketing', 'Training'],
  },
  beeTheBuzz: {
    name: 'Bee The Buzz',
    matchOr: 'name.ilike.%Bee The Buzz%,name.ilike.%Kamilah McDonald%',
    website: 'https://www.eventbrite.co.uk/o/bee-the-buzz-kamilah-mcdonald-419152275235',
    description: 'Bee The Buzz — messaging and LinkedIn workshops with Kamilah McDonald for SME client attraction.',
    industries: ['Marketing', 'Sales', 'Training'],
  },
  coolVentures: {
    name: 'Cool Ventures Limited',
    matchOr: 'name.ilike.%Cool Ventures%',
    website: 'https://www.eventbrite.co.uk/o/cool-ventures-limited-264096361766',
    description: 'Cool Ventures — free business workshops for Bath & North East Somerset and South Gloucestershire SMEs.',
    industries: ['Business Support', 'Training'],
  },
  socialMediaExecutive: {
    name: 'Social Media Executive Ltd',
    matchOr: 'name.ilike.%Social Media Executive%',
    website: 'https://www.eventbrite.co.uk/o/social-media-executive-ltd-2943470740711',
    description: 'Social Media Executive Ltd — LinkedIn and social media training for UK business owners.',
    industries: ['Marketing', 'Training'],
  },
};

const WORKSHOPS = [
  {
    orgKey: 'jam',
    title: 'Find Your Networking Voice: A Practical JAM Workshop',
    titleMatch: 'Find Your Networking Voice',
    startsAt: '2027-01-14T10:00:00Z',
    endsAt: '2027-01-14T15:00:00Z',
    venue: 'David Lloyd Nottingham',
    addressLine1: 'Aspley Lane',
    city: 'Nottingham',
    postcode: 'NG8 5AR',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/find-your-networking-voice-a-practical-jam-workshop-tickets-2004028723860',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1197080940%2F3008635116483%2F1%2Foriginal.20261102-142703',
    industries: ['Networking', 'Training'],
    description: `Find Your Networking Voice — Thursday 14 January 2027, 10:00am–3:00pm at David Lloyd Nottingham, Aspley Lane, Nottingham NG8 5AR. A practical five-hour in-person workshop from JAM Training & Development with Jonathan Mussen (guest contributor Andy Middleton).

Ever left a networking event thinking you met good people but could have made more of the conversations? This session builds a networking system you can make your own — from preparing for an event and introducing yourself clearly, to starting conversations, listening well, moving on politely and following up with a plan.

Expect short teaching blocks, discussion and guided practice in a group limited to 12, plus real networking over lunch. Lunch, refreshments and a workbook are included. Ideal for business owners, consultants and anyone who networks for their organisation.

Free to book online. Search for Find Your Networking Voice Nottingham, JAM networking workshop or David Lloyd Aspley Lane business training.`,
  },
  {
    orgKey: 'elevate',
    title: 'Strategic Networking Masterclass — Manchester',
    titleMatch: 'Strategic Networking Masterclass',
    startsAt: '2027-01-21T13:30:00Z',
    endsAt: '2027-01-21T16:30:00Z',
    venue: 'Venue TBC',
    city: 'Manchester',
    postcode: '',
    priceLabel: 'Enquire for price',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/strategic-networking-masterclass-tickets-1987311242423',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1198081705%2F527428717667%2F1%2Foriginal.20261116-155702',
    industries: ['Networking', 'Training'],
    description: `Strategic Networking Masterclass — Thursday 21 January 2027, 1:30–4:30pm in Manchester (venue confirmed when you book). Hosted by Elevate.

An interactive half-day workshop covering the full networking cycle: overcoming nerves, building a networking strategy, choosing what to attend, sharpening your online profile, making the most of events and following up well. Elevate also recommends relevant events and can make introductions where helpful.

Built for owners and professionals who know networking matters but avoid rooms because it feels awkward or unstructured. Leave with a clearer plan for where to show up and how to turn conversations into next steps.

Book online. Ideal for Manchester strategic networking training, Elevate masterclasses and practical UK networking skills workshops.`,
  },
  {
    orgKey: 'edinburghConnections',
    title: 'Edinburgh Effective Networking Skills Masterclass',
    titleMatch: 'Edinburgh Effective Networking',
    startsAt: '2027-02-02T09:15:00Z',
    endsAt: '2027-02-02T12:15:00Z',
    venue: 'Chaophraya Thai Restaurant',
    addressLine1: '33 Castle Street',
    city: 'Edinburgh',
    postcode: 'EH2 3DN',
    priceLabel: 'Enquire for price',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/edinburgh-effective-networking-skills-masterclass-tickets-2005259734847',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1176079193%2F94766817427%2F1%2Foriginal.20260128-180015',
    industries: ['Networking', 'Training'],
    description: `Edinburgh Effective Networking Skills Masterclass — Tuesday 2 February 2027, 9:15am–12:15pm at Chaophraya, 33 Castle Street (4th floor), Edinburgh EH2 3DN. Hosted by Edinburgh Connections.

If your in-person or virtual networking feels like “NOTworking”, this interactive masterclass breaks networking into a clear process — what it is, what it isn’t, and how to practise the stages that turn random chats into useful relationships and sales conversations.

You’ll meet like-minded people, promote what you do and try techniques in the room so you leave with confidence, top tips and ideas for building stronger networks in Edinburgh and beyond.

Book online. Search for Edinburgh Connections networking masterclass, Chaophraya Castle Street workshop or effective networking skills Edinburgh.`,
  },
  {
    orgKey: 'fionaStacey',
    title: 'Plan Your Yearly Sales Strategy',
    titleMatch: 'Plan Your Yearly Sales Strategy',
    startsAt: '2027-01-15T09:30:00Z',
    endsAt: '2027-01-15T14:30:00Z',
    venue: 'voco Corby Kettering by IHG',
    city: 'Corby',
    postcode: '',
    priceLabel: 'Enquire for price',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/plan-your-yearly-sales-strategy-tickets-1992424024893',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1187476741%2F2761116977591%2F1%2Foriginal.20260623-132140',
    industries: ['Sales', 'Training'],
    description: `Plan Your Yearly Sales Strategy — Friday 15 January 2027, 9:30am–2:30pm at voco Corby Kettering by IHG, Corby. Led by Fiona Stacey, Sales Specialist.

Start 2027 with a clear sales plan instead of winging it. This in-person workshop covers sales targets, tracking, lead generation, quarterly planning, quick wins and daily habits that help you win more consistently — so you leave confident about the first half of the year.

Aimed at business owners and people in sales-focused roles who want clarity and a scalable pace that fits their business.

Book online. Ideal for Corby sales strategy workshops, Fiona Stacey sales training and January 2027 sales planning days.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Marketing That Works Masterclass — 15 Jan 2027',
    titleMatch: 'Marketing That Works Masterclass — 15 Jan',
    startsAt: '2027-01-15T10:00:00Z',
    endsAt: '2027-01-15T13:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/marketing-that-works-masterclass-january-2027-cohort-tickets-2004285677415',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1199899823%2F1728972888463%2F1%2Foriginal.20261216-123331',
    industries: ['Marketing', 'Business Support'],
    description: `Marketing That Works Masterclass — Friday 15 January 2027, 10:00am–1:00pm online (session 1 of 3). Hertfordshire Growth Hub January 2027 cohort also runs 22 and 29 January.

Built for busy SME owners who need clearer marketing without the noise. Learn audience and messaging, visibility, lead generation, email retention, measurement and low-cost tools — with further Growth Hub support available.

Fully funded for Hertfordshire businesses. Book the cohort online. Ideal for Hertfordshire Growth Hub marketing workshops and practical SME marketing training online.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Marketing That Works Masterclass — 22 Jan 2027',
    titleMatch: 'Marketing That Works Masterclass — 22 Jan',
    startsAt: '2027-01-22T10:00:00Z',
    endsAt: '2027-01-22T13:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/marketing-that-works-masterclass-january-2027-cohort-tickets-2004285677415',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1199899823%2F1728972888463%2F1%2Foriginal.20261216-123331',
    industries: ['Marketing', 'Business Support'],
    description: `Marketing That Works Masterclass — Friday 22 January 2027, 10:00am–1:00pm online (session 2 of 3). Part of Hertfordshire Growth Hub’s January 2027 cohort with sessions on 15, 22 and 29 January.

Continue building a practical marketing approach for your SME: visibility, content, lead generation and tools you can use without a big budget — in a supportive, business-focused online room.

Fully funded for Hertfordshire businesses. Book online. Search for Hertfordshire Growth Hub Marketing That Works or Herts SME marketing masterclass January 2027.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Marketing That Works Masterclass — 29 Jan 2027',
    titleMatch: 'Marketing That Works Masterclass — 29 Jan',
    startsAt: '2027-01-29T10:00:00Z',
    endsAt: '2027-01-29T13:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/marketing-that-works-masterclass-january-2027-cohort-tickets-2004285677415',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1199899823%2F1728972888463%2F1%2Foriginal.20261216-123331',
    industries: ['Marketing', 'Business Support'],
    description: `Marketing That Works Masterclass — Friday 29 January 2027, 10:00am–1:00pm online (session 3 of 3). Final workshop in Hertfordshire Growth Hub’s January 2027 marketing cohort.

Pull together strategy, messaging, channels and measurement so you leave with activity you can run in a busy SME — plus routes into further Growth Hub support.

Fully funded for Hertfordshire businesses. Book online. Ideal for Herts Growth Hub marketing workshops and January 2027 online SME marketing training.`,
  },
  {
    orgKey: 'hertsGrowthHub',
    title: 'Bigger Opportunities. Bigger Customers — Session 1',
    titleMatch: 'Bigger Opportunities. Bigger Customers',
    startsAt: '2027-02-05T10:00:00Z',
    endsAt: '2027-02-05T12:00:00Z',
    online: true,
    priceLabel: 'Free (Hertfordshire businesses)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/bigger-opportunities-bigger-customers-tickets-2005998465410',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1199899951%2F1728972888463%2F1%2Foriginal.20261216-123732',
    industries: ['Sales', 'Business Support'],
    description: `Bigger Opportunities. Bigger Customers — five-session Hertfordshire Growth Hub programme (5 February–12 March 2027), online 10:00am–12:00pm. Session 1 (New Market Opportunities) is Friday 5 February 2027.

Unlock larger customers, contracts and new markets with practical workshops on growth sectors, winning bigger buyers, procurement and supply chains, expanding beyond your current market, and strategic partnerships. Participants are expected to commit to all five sessions and build a growth action plan.

Fully funded for Hertfordshire businesses with up to 249 employees. Book online. Search for Hertfordshire Growth Hub bigger customers programme or Herts SME contract-winning workshops.`,
  },
  {
    orgKey: 'solentFreeport',
    title: 'Get More From Every Trade Event: LinkedIn for Micro Businesses',
    titleMatch: 'Get More From Every Trade Event',
    startsAt: '2027-02-17T10:00:00Z',
    endsAt: '2027-02-17T12:00:00Z',
    venue: 'Gosport Discovery Centre',
    addressLine1: 'High Street',
    city: 'Gosport',
    postcode: 'PO12 1BT',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/get-more-from-every-trade-event-linkedin-for-micro-businesses-tickets-2004712964442',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1198156280%2F2997845333023%2F1%2Foriginal.20261117-131044',
    industries: ['Marketing', 'Networking', 'Training'],
    description: `Get More From Every Trade Event: LinkedIn for Micro Businesses — Wednesday 17 February 2027, 10:00am–12:00pm at Gosport Discovery Centre, High Street, Gosport PO12 1BT. Run with Solent Freeport.

A practical two-hour workshop for micro business owners who go to trade shows and networking days, then watch conversations go quiet. Learn what to do on LinkedIn before, during and after events — profile clarity, in-the-room connecting and a simple follow-up process — without ads or cringe sales tactics.

Aimed at Solent founders and small teams who want trade events to turn into real opportunities. Free via Eventbrite. Ideal for Gosport LinkedIn workshops, Solent Freeport micro business training and trade-event follow-up skills.`,
  },
  {
    orgKey: 'gambica',
    title: 'LinkedIn That Actually Generates Business',
    titleMatch: 'LinkedIn That Actually Generates',
    startsAt: '2027-02-18T11:00:00Z',
    endsAt: '2027-02-18T14:00:00Z',
    venue: 'The Embankment Business Park',
    city: 'Heaton Mersey',
    postcode: '',
    priceLabel: 'Enquire (GAMBICA)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/linkedin-that-actually-generates-business-tickets-2005024824223',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1198234110%2F294700057479%2F1%2Foriginal.20261118-115442',
    industries: ['Marketing', 'Sales', 'Training'],
    description: `LinkedIn That Actually Generates Business — Thursday 18 February 2027, 11:00am–2:00pm at The Embankment Business Park, Heaton Mersey. A GAMBICA workshop with Ian Nicklin (IN Social).

A practical, interactive session for members who want LinkedIn to produce leads and conversations — not vanity metrics. Cover stronger profiles and company pages, content that supports sales, finding decision-makers, and a 30-day action plan with ways to measure what works. Includes a resource pack with checklists and message examples.

Book online. / GAMBICA. Ideal for Stockport Heaton Mersey LinkedIn workshops, GAMBICA member training and B2B LinkedIn that drives pipeline.`,
  },
  {
    orgKey: 'businessSheffield',
    title: 'Using LinkedIn to Build Your Business | Content, Connections and Campaigns',
    titleMatch: 'Using LinkedIn to Build Your Business',
    startsAt: '2027-02-23T10:00:00Z',
    endsAt: '2027-02-23T13:00:00Z',
    venue: 'electric works',
    addressLine1: '3 Concourse Way',
    city: 'Sheffield',
    postcode: 'S1 2BJ',
    priceLabel: 'Enquire for price',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/using-linkedin-to-build-your-business-content-connections-and-campaigns-tickets-2005230734105',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1084357433%2F257028702056%2F1%2Foriginal.20250730-102653',
    industries: ['Marketing', 'Training'],
    description: `Using LinkedIn to Build Your Business — Tuesday 23 February 2027, 10:00am–1:00pm at electric works, 3 Concourse Way, Sheffield S1 2BJ. Hosted by Business Sheffield.

A three-hour in-person workshop for small business owners, sole traders, start-ups and freelancers who want LinkedIn to support marketing and sales — including on the free plan. Cover stronger profiles and pages, growing the right network, content that gets found, meaningful conversations, and a beginner-friendly intro to Campaign Manager.

No advanced LinkedIn knowledge required. Book online. Search for Business Sheffield LinkedIn workshop, electric works Sheffield training or LinkedIn for small business Sheffield.`,
  },
  {
    orgKey: 'startupCroydon',
    title: 'One Day Sales & Marketing Bootcamp',
    titleMatch: 'One Day Sales & Marketing Bootcamp',
    startsAt: '2027-02-25T09:30:00Z',
    endsAt: '2027-02-25T16:30:00Z',
    venue: 'Start Up Croydon Business Centre, Weatherill House',
    city: 'Croydon',
    postcode: '',
    priceLabel: 'From £27',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/one-day-sales-marketing-bootcamp-tickets-2004079652188',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1177942493%2F132804543618%2F1%2Foriginal.20260219-160459',
    industries: ['Sales', 'Marketing', 'Startups'],
    description: `One Day Sales & Marketing Bootcamp — Thursday 25 February 2027, 9:30am–4:30pm at Start Up Croydon Business Centre, Weatherill House, Croydon. Part of StartUp Croydon’s bootcamp series.

A full day to refresh sales processes, clarify features vs benefits, sharpen your USP and elevator pitch, use digital tools and presence, market on a shoestring, and practise networking techniques that support word-of-mouth growth. Join this session alone or alongside other StartUp Croydon bootcamps.

Tickets from about £27. Ideal for Croydon start-up sales training, Weatherill House bootcamps and founders who need practical sales and marketing energy in one day.`,
  },
  {
    orgKey: 'mavx',
    title: 'Win Clients on LinkedIn — Full Day Course (London)',
    titleMatch: 'Win Clients on LinkedIn — Full Day Course (London)',
    startsAt: '2027-01-20T09:30:00Z',
    endsAt: '2027-01-20T16:30:00Z',
    venue: 'DoubleTree by Hilton London - Ealing',
    addressLine1: '2-8 Hanger Lane',
    city: 'London',
    postcode: 'W5 3HN',
    priceLabel: 'From £195',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/win-clients-on-linkedin-full-day-course-london-social-selling-training-tickets-2003003687950',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1195173278%2F2033953623433%2F1%2Foriginal.20261006-132207',
    industries: ['Sales', 'Marketing', 'Training'],
    description: `Win Clients on LinkedIn — full-day social selling course, Wednesday 20 January 2027, 9:30am–4:30pm at DoubleTree by Hilton London – Ealing, 2-8 Hanger Lane, London W5 3HN. Hosted by MavX London.

A practical seven-hour workshop to position your profile and business so ideal clients recognise you as credible, then create content and pipeline without paid ads or aggressive outreach. Covers finding the right people (including Sales Navigator and Boolean search), nurturing leads so conversations feel natural, and DM best practices that book meetings.

Tickets typically from about £195. Ideal for London LinkedIn social selling training, B2B lead generation workshops and Win Clients on LinkedIn courses.`,
  },
  {
    orgKey: 'mavx',
    title: 'Win Clients on LinkedIn — Full Day Course (Manchester)',
    titleMatch: 'Win Clients on LinkedIn — Full Day Course (Manchester)',
    startsAt: '2027-01-21T09:30:00Z',
    endsAt: '2027-01-21T16:30:00Z',
    venue: 'Holiday Inn Manchester - West by IHG',
    addressLine1: 'Liverpool Street',
    city: 'Salford',
    postcode: 'M5 4LT',
    priceLabel: 'From £195',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/win-clients-on-linkedin-full-day-course-manchester-social-selling-tickets-2003005284726',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1195175865%2F2033953623433%2F1%2Foriginal.20261006-134910',
    industries: ['Sales', 'Marketing', 'Training'],
    description: `Win Clients on LinkedIn — full-day social selling course, Thursday 21 January 2027, 9:30am–4:30pm at Holiday Inn Manchester – West, Liverpool Street, Salford M5 4LT. Hosted by MavX Manchester.

Learn how to turn LinkedIn into a reliable client channel: profile positioning, efficient content, searching for ideal buyers, nurture sequences that avoid cold outreach, and outreach messages that get replies. Built for owners and sales professionals who want meetings from the platform — not vanity metrics.

Book online. (passes typically from about £195). Search for Manchester LinkedIn social selling, MavX Win Clients on LinkedIn or Salford B2B LinkedIn training.`,
  },
  {
    orgKey: 'beeTheBuzz',
    title: 'Mastering LinkedIn for Leads and Sales',
    titleMatch: 'Mastering LinkedIn for Leads and Sales',
    startsAt: '2027-01-15T10:00:00Z',
    endsAt: '2027-01-15T14:30:00Z',
    venue: 'The Residence Coworking Bishops Stortford',
    addressLine1: 'Hadham Road',
    city: "Bishop's Stortford",
    postcode: 'CM23 1JG',
    priceLabel: 'From £99',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/mastering-linkedin-for-leads-and-sales-tickets-2004761017169',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1197837618%2F419152275235%2F1%2Foriginal.20261112-114555',
    industries: ['Marketing', 'Sales', 'Training'],
    description: `Mastering LinkedIn for leads and sales — Friday 15 January 2027, 10:00am–2:30pm at The Residence Coworking, Hadham Road, Bishop’s Stortford CM23 1JG. Hosted by Bee The Buzz (Kamilah McDonald).

A small-group workshop (max 15) on attracting ideal clients with posts and engagement that convert — building a network that buys, connecting daily in minutes, writing scroll-stopping content, and turning connections into conversations without cringey DMs. Includes lunch, hands-on profile/post time and a takeaway plan.

Tickets from about £99. Ideal for Hertfordshire LinkedIn workshops, Bishop’s Stortford sales training and SME LinkedIn lead generation.`,
  },
  {
    orgKey: 'coolVentures',
    title: 'LinkedIn for Business: How to Connect, Engage and Grow',
    titleMatch: 'LinkedIn for Business: How to Connect',
    startsAt: '2027-01-26T10:00:00Z',
    endsAt: '2027-01-26T13:00:00Z',
    online: true,
    priceLabel: 'Free (Bath NES & South Glos)',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/linkedin-for-business-how-to-connect-engage-and-grow-tickets-2006121628795',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F987379353%2F264096361766%2F1%2Foriginal.20250319-094053',
    industries: ['Marketing', 'Business Support', 'Training'],
    description: `LinkedIn for Business: How to Connect, Engage and Grow — Tuesday 26 January 2027, 10:00am–1:00pm online. Hosted by Cool Ventures Limited with presenter Holly Bell (Your Marketing Sidekick).

A free three-hour interactive masterclass for small businesses, charities, sole traders and residents in Bath & North East Somerset and South Gloucestershire. Covers standout profiles, who to connect with and why, engaging decision-makers, LinkedIn groups, and posting that builds authority — bring a laptop or tablet.

Book online. Ideal for Bath LinkedIn workshops, South Gloucestershire SME training and free Cool Ventures LinkedIn masterclasses.`,
  },
  {
    orgKey: 'socialMediaExecutive',
    title: 'LinkedIn Masterclass — Four-Week Online Cohort',
    titleMatch: 'LinkedIn Masterclass — Four-Week',
    startsAt: '2027-01-12T09:30:00Z',
    endsAt: '2027-01-12T10:30:00Z',
    online: true,
    priceLabel: 'From £225',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/linkedin-masterclass-tickets-1992129775786',
    imageUrl:
      'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1187799813%2F2943470740711%2F1%2Foriginal.20260628-181253',
    industries: ['Marketing', 'Training'],
    description: `LinkedIn Masterclass — four-week online cohort starting Tuesday 12 January 2027, 9:30–10:30am (then 19 Jan, 26 Jan and 2 Feb 2027). Hosted by Social Media Executive Ltd on Zoom.

Bite-sized weekly sessions for owners, freelancers and small teams: get your profile right, find and connect with clients, create content that earns engagement, then measure progress and build a simple routine. Limited to 10 delegates; sessions can be recorded if you miss one.

Tickets typically £295 (early bird around £225). Book online. Search for online LinkedIn masterclass UK, four-week LinkedIn training or Social Media Executive LinkedIn course.`,
  },
];

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY' : 'DRY RUN');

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
