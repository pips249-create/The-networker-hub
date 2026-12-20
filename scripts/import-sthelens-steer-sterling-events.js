#!/usr/bin/env node
/**
 * Link Outs: St Helens Business Launchpad (Eventbrite), Steer Your Business,
 * plus extend Sterling Networks fortnightly series into Q1 2027.
 *
 *   node scripts/import-sthelens-steer-sterling-events.js
 *   node scripts/import-sthelens-steer-sterling-events.js --apply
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
const SOURCE_PREFIX = 'sthelens-steer-sterling';
const TODAY = '2026-12-12';
const STERLING_UNTIL = '2027-03-31';

const ST_HELENS_IMAGE =
  'https://www.gcinsight.co.uk/media/dvukpfxy/st_helens-logo-site-header.png';
const STEER_IMAGE =
  'https://uztgzbjrmjbonfniyqcu.supabase.co/storage/v1/object/public/organiser-assets/organisers/11e880c2-92b8-479a-9876-a6ec04715724/1794235319922-uuwhh3dn.png';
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

function addDaysYmd(ymd, days) {
  const d = new Date(ymd + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function fortnightlyFrom(lastYmd, untilYmd) {
  const out = [];
  let cur = addDaysYmd(lastYmd, 14);
  while (cur <= untilYmd) {
    if (cur > TODAY) out.push(cur);
    cur = addDaysYmd(cur, 14);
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
    attendanceMode: spec.attendanceMode || 'tickets',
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
    if (spec.attendanceMode) patch.attendance_mode = spec.attendanceMode;
    if (spec.keepHubCheckout) {
      patch.checkout_mode = 'hub';
      patch.ticket_sales_enabled = true;
    }
    await sb.from('events').update(patch).eq('id', ev.id);
    if (spec.bookingUrl && !spec.keepHubCheckout) {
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

async function extendSterling(sb) {
  console.log('\n== Sterling Networks (extend fortnightly series) ==');
  const orgIds = [
    '5786cec0-d8c3-4b65-8e1b-d0fe7a4ede66',
    'f8d13bb0-7581-4715-a428-c4ddec75678c',
    'b6f2fd67-f8e8-4376-9e1c-ebfc75c585ad',
    '89d21149-dac4-49a5-be8f-0f11ff50681a',
    '5ac81739-9051-4a9c-8916-20a927e8714a',
    'aa5ab547-430f-4ace-874b-cc845d5d5d98',
    'dea8110f-4bf1-4272-898e-4d8b181d83c5',
    'b372b88b-1e4b-4479-8e67-584f0a4b42fc',
  ];

  const { data: rows } = await sb
    .from('events')
    .select(
      'id,organiser_id,title,starts_at,ends_at,venue,city,postcode,address,description,image_url,photo_url,event_type,series_group_id,recurrence_pattern,checkout_mode,external_booking_url,external_price_label'
    )
    .in('organiser_id', orgIds)
    .gte('starts_at', '2026-11-01')
    .order('starts_at', { ascending: false });

  const latestByTitle = new Map();
  for (const row of rows || []) {
    const key = row.organiser_id + '|' + row.title;
    if (!latestByTitle.has(key)) latestByTitle.set(key, row);
  }

  for (const row of latestByTitle.values()) {
    const lastDay = String(row.starts_at).slice(0, 10);
    const days = fortnightlyFrom(lastDay, STERLING_UNTIL);
    if (!days.length) {
      console.log('  · ' + row.title + ' — already covered to ' + lastDay);
      continue;
    }
    const startT = String(row.starts_at).slice(11, 19);
    const endT = String(row.ends_at || row.starts_at).slice(11, 19);
    const online = !row.venue && !row.postcode;
    const image = row.image_url || row.photo_url || null;
    await publishOccurrences(
      sb,
      row.organiser_id,
      {
        title: row.title,
        titleMatch: row.title.slice(0, 36),
        // Keep hub tickets (category exclusivity) — do not force Link Out
        bookingUrl: null,
        keepHubCheckout: true,
        attendanceMode: 'category_exclusivity',
        eventType: row.event_type || 'Meeting',
        eventFormat: online ? 'Online' : 'In person',
        venue: row.venue || '',
        addressLine1: row.address || '',
        city: row.city || '',
        postcode: row.postcode || '',
        description:
          row.description ||
          'Fortnightly Sterling Networks meeting. Guest visits welcome — book via the Networker hub or sterlingnetworks.co.uk.',
      },
      days.map((d) => occ(d, startT, endT)),
      image,
      row.recurrence_pattern || 'FREQ=WEEKLY;INTERVAL=2'
    );
  }
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run (pass --apply to write)');

  // —— St Helens Business Launchpad ——
  console.log('\n== St Helens Business Launchpad ==');
  const shId = await ensureOrganiser(sb, {
    organiserId: '38793e15-e428-4c3d-b95a-1cb7a4ee352d',
    organiserName: 'St Helens Business Launchpad',
    website: 'https://www.eventbrite.co.uk/o/st-helens-business-support-service-90863753903',
    email: 'sthelensenquiries@growthco.uk',
    logoUrl: ST_HELENS_IMAGE,
    description:
      'St Helens Business Launchpad — free business support workshops, bootcamps and networking for St Helens businesses, delivered by The Growth Company.',
  });

  const stHelens = [
    {
      title: 'Elevate: St Helens Business Bootcamp',
      day: '2027-01-13',
      start: '09:00:00',
      end: '16:00:00',
      url: 'https://www.eventbrite.co.uk/e/elevate-st-helens-business-bootcamp-tickets-2004965337296',
      venue: 'BrewDog Stadium',
      addressLine1: 'Peasley Cross Lane',
      city: 'St Helens',
      postcode: 'WA9 3AL',
      type: 'Workshop',
      description:
        'Fully-funded full-day Elevate bootcamp for St Helens micro-businesses (up to 3 years trading) at BrewDog Stadium. Growth strategy, 1:1 advisor support, networking, refreshments and lunch. Register interest on Eventbrite.',
    },
    {
      title: 'St Helens Workshop: From Idea to Income',
      day: '2027-01-20',
      start: '09:00:00',
      end: '11:00:00',
      url: 'https://www.eventbrite.co.uk/e/st-helens-workshop-from-idea-to-income-tickets-1991695243087',
      online: true,
      type: 'Workshop',
      description:
        'Free online workshop with St Helens Business Launchpad and Matchbox Associates — turn ideas into income with structured, low-risk product and service development. For St Helens businesses. Book on Eventbrite.',
    },
    {
      title: 'St Helens Business Launchpad: LCR Finance Drop In Clinic',
      day: '2027-01-28',
      start: '10:00:00',
      end: '13:00:00',
      url: 'https://www.eventbrite.co.uk/e/st-helens-business-launchpad-lcr-finance-drop-in-clinic-tickets-2005503594237',
      venue: 'Century House',
      addressLine1: 'Hardshaw Street',
      city: 'St Helens',
      postcode: 'WA10 1QU',
      type: 'Workshop',
      description:
        'Free drop-in with the LCR Finance Hub at Century House, St Helens — 30-minute 1:1 funding advice slots for new and scaling St Helens businesses. Book on Eventbrite.',
    },
    {
      title: 'Developing New Products & Services That Customers Will Pay For',
      day: '2027-02-03',
      start: '09:00:00',
      end: '11:00:00',
      url: 'https://www.eventbrite.co.uk/e/developing-new-products-services-that-customers-will-pay-for-tickets-1988393932779',
      online: true,
      type: 'Workshop',
      description:
        'Free online workshop validating demand before you build — value proposition, pricing tests and low-risk experiments. St Helens Business Launchpad with Innovas Consulting. Book on Eventbrite.',
    },
    {
      title: 'St Helens Workshop: AI as Your Co Founder: Ideate, Validate & Plan',
      day: '2027-02-04',
      start: '09:00:00',
      end: '11:00:00',
      url: 'https://www.eventbrite.co.uk/e/st-helens-workshop-ai-as-your-co-founder-ideate-validate-plan-tickets-1991189818348',
      online: true,
      type: 'Workshop',
      description:
        'Free online AI workshop — ideate, stress-test and complete a Business Model Canvas with AI as a creative partner. St Helens Business Launchpad with Perez Vega Consulting. Book on Eventbrite.',
    },
    {
      title: 'St Helens Connect - Networking for All',
      day: '2027-02-11',
      start: '08:45:00',
      end: '11:00:00',
      url: 'https://www.eventbrite.co.uk/e/st-helens-connect-networking-for-all-tickets-2005714417816',
      venue: 'Mercure St Helens Hotel',
      addressLine1: 'Linkway West',
      city: 'St Helens',
      postcode: 'WA10 1NG',
      type: 'Meeting',
      description:
        'Free open networking for St Helens businesses at Mercure St Helens Hotel — guest speaker, bitesize workshop and conversation-led networking. No pitches. Book on Eventbrite.',
    },
    {
      title: 'Elevate: St Helens Business Bootcamp',
      day: '2027-03-10',
      start: '09:00:00',
      end: '16:00:00',
      url: 'https://www.eventbrite.co.uk/e/elevate-st-helens-business-bootcamp-tickets-2004965741505',
      venue: 'BrewDog Stadium',
      addressLine1: 'Peasley Cross Lane',
      city: 'St Helens',
      postcode: 'WA9 3AL',
      type: 'Workshop',
      description:
        'Fully-funded Elevate bootcamp for St Helens micro-businesses at BrewDog Stadium — growth strategy, advisor support, networking and lunch. Register interest on Eventbrite.',
    },
    {
      title: 'Build a Brand That Works Online (and Saves You Time)',
      day: '2027-03-31',
      start: '09:30:00',
      end: '11:30:00',
      url: 'https://www.eventbrite.co.uk/e/build-a-brand-that-works-online-and-saves-you-time-tickets-1991188367007',
      online: true,
      type: 'Workshop',
      description:
        'Free online branding workshop with St Helens Business Launchpad and Palfrey Greer — simple brand systems and efficient on-brand content. For St Helens businesses. Book on Eventbrite.',
    },
  ];

  for (const e of stHelens) {
    await publishOccurrences(
      sb,
      shId,
      {
        title: e.title,
        titleMatch: e.title.slice(0, 40),
        bookingUrl: e.url,
        priceLabel: 'Free',
        eventType: e.type,
        eventFormat: e.online ? 'Online' : 'In person',
        venue: e.venue || '',
        addressLine1: e.addressLine1 || '',
        city: e.city || '',
        postcode: e.postcode || '',
        description: e.description,
      },
      [occ(e.day, e.start, e.end)],
      ST_HELENS_IMAGE
    );
  }

  // —— Steer Your Business ——
  console.log('\n== Steer Your Business ==');
  const steerId = await ensureOrganiser(sb, {
    organiserId: '11e880c2-92b8-479a-9876-a6ec04715724',
    organiserName: 'Steer Your Business',
    website: 'https://steeryourbusiness.com/events/',
    email: 'sally@steeryourbusiness.com',
    logoUrl: STEER_IMAGE,
    description:
      'Steer Your Business — virtual networking plus Kent and South East business shows with Brilliant Businesses.',
  });

  const connectDays = ['2027-01-06', '2027-01-20', '2027-02-03', '2027-02-17'];
  await publishOccurrences(
    sb,
    steerId,
    {
      title: 'Connect Collaborate Grow',
      titleMatch: 'Connect Collaborate Grow',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/steer-your-business-virtual-networking-tickets-1997140393679',
      priceLabel: 'Free',
      eventType: 'Meeting',
      eventFormat: 'Online',
      description:
        'Free virtual networking with Steer Your Business — Connect. Collaborate. Grow. Meet professionals and peers online to share ideas and explore opportunities. Book on Eventbrite.',
    },
    connectDays.map((d) => occ(d, '10:45:00', '11:45:00')),
    STEER_IMAGE,
    'FREQ=WEEKLY;INTERVAL=2;BYDAY=WE'
  );

  const steerShows = [
    {
      title: 'Maidstone Business Show 2027',
      day: '2027-02-25',
      url: 'https://brilliantbusinesses.biz/maidstone-business-show-2027/',
      venue: 'Mercure Great Danes Hotel',
      addressLine1: 'Ashford Road, Hollingbourne',
      city: 'Maidstone',
      postcode: 'ME17 1RE',
      price: 'Free',
      type: 'Exhibition',
      description:
        'Free Maidstone Business Show at Mercure Great Danes — raise your profile, meet customers and generate leads across Maidstone, Kent and Sussex. Details via Brilliant Businesses.',
    },
    {
      title: 'Be Your Brand',
      day: '2027-03-09',
      start: '09:00:00',
      end: '15:00:00',
      url: 'https://www.beyourbrand.events/',
      venue: 'Village Hotel Maidstone',
      addressLine1: 'Castle View, Forstal Road',
      city: 'Maidstone',
      postcode: 'ME14 3AQ',
      price: '£49',
      type: 'Workshop',
      description:
        'Be Your Brand — a full-day prompt-powered branding workshop at Village Hotel Maidstone. Book via beyourbrand.events.',
    },
    {
      title: 'Tenterden Business Show 2027',
      day: '2027-04-22',
      url: 'https://brilliantbusinesses.biz/tenterden-business-show/',
      venue: 'Tenterden Town Hall',
      addressLine1: '24 High Street',
      city: 'Tenterden',
      postcode: 'TN30 6AN',
      price: 'Free',
      type: 'Exhibition',
      description:
        'Tenterden Business Show at Tenterden Town Hall — networking exhibition for ambitious local businesses. Details via Brilliant Businesses.',
    },
    {
      title: 'Medway Business Show 2027',
      day: '2027-05-27',
      url: 'https://brilliantbusinesses.biz/medway-business-show/',
      venue: 'University of Greenwich, Medway Campus',
      addressLine1: 'Central Avenue',
      city: 'Chatham',
      postcode: 'ME4 4TB',
      price: 'Free',
      type: 'Exhibition',
      description:
        'Free Medway Business and Skills Showcase at University of Greenwich Medway Campus — open to professionals across Medway and Kent. Details via Brilliant Businesses.',
    },
    {
      title: 'Canterbury Business Show 2027',
      day: '2027-06-24',
      url: 'https://brilliantbusinesses.biz/canterbury-business-show-2027/',
      venue: 'Westgate Hall',
      addressLine1: 'Westgate Hall Road',
      city: 'Canterbury',
      postcode: 'CT1 2BT',
      price: 'Free',
      type: 'Exhibition',
      description:
        'Free Canterbury Business Show at Westgate Hall — raise your profile across Canterbury, Kent and Sussex. Details via Brilliant Businesses.',
    },
    {
      title: 'Bromley Business Show 2027',
      day: '2027-09-15',
      url: 'https://brilliantbusinesses.biz/bromley-business-show/',
      venue: 'Oakley House',
      addressLine1: 'Bromley Common',
      city: 'Bromley',
      postcode: 'BR2 8HA',
      price: 'Free',
      type: 'Exhibition',
      description:
        'Free Bromley Business Show at Oakley House, Bromley Common — networking exhibition for Bromley, Kent and Surrey. Details via Brilliant Businesses.',
    },
  ];

  for (const e of steerShows) {
    await publishOccurrences(
      sb,
      steerId,
      {
        title: e.title,
        titleMatch: e.title.slice(0, 40),
        bookingUrl: e.url,
        priceLabel: e.price,
        eventType: e.type,
        venue: e.venue,
        addressLine1: e.addressLine1,
        city: e.city,
        postcode: e.postcode,
        description: e.description,
      },
      [occ(e.day, e.start || '10:00:00', e.end || '15:00:00')],
      STEER_IMAGE
    );
  }

  await extendSterling(sb);

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
