#!/usr/bin/env node
/**
 * Link Outs: Supreme Networking (Telford monthly), Small99 People Planet Pint
 * (screenshot dates), Green Economy calendar (Bolton + Green Hospitality Network).
 *
 *   node scripts/import-supreme-ppp-green-economy.js
 *   node scripts/import-supreme-ppp-green-economy.js --apply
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
const SOURCE_PREFIX = 'supreme-ppp-green';

const SUPREME_IMAGE =
  'https://uztgzbjrmjbonfniyqcu.supabase.co/storage/v1/object/public/organiser-assets/organisers/8f8e5431-2a2b-4f31-af7f-aae82802ba55/1797073306844-lubyonqs.png';
const SMALL99_IMAGE = 'https://small99.co.uk/wp-content/uploads/2023/11/smallB.webp';
const GREEN_IMAGE =
  'https://cdn.evbuc.com/images/1188907259/1896881921343/1/original.20260715-092104';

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

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run (pass --apply to write)');

  // —— Supreme Networking ——
  console.log('\n== Supreme Networking ==');
  const supremeId = await ensureOrganiser(sb, {
    organiserId: '8f8e5431-2a2b-4f31-af7f-aae82802ba55',
    organiserName: 'Supreme Networking',
    website: 'https://www.supremenetworking.co.uk/',
    email: 'info.supremenetworking@gmail.com',
    logoUrl: SUPREME_IMAGE,
    description:
      'Supreme Networking (SNAP) — monthly open professional networking at The Willow, Telford Town Centre. First Thursday of the month; breakfast included for members.',
  });

  const supremeDays = [
    '2027-01-07',
    '2027-02-04',
    '2027-03-04',
    '2027-04-01',
    '2027-05-06',
  ];
  await publishOccurrences(
    sb,
    supremeId,
    {
      title: 'Supreme Networking - Business Networking Event',
      titleMatch: 'Supreme Networking - Business',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/supreme-networking-business-networking-event-tickets-1993792737750',
      priceLabel: 'Free',
      eventType: 'Meeting',
      venue: 'Willow Telford',
      addressLine1: 'Southwater Way, Unit 14',
      city: 'Telford',
      postcode: 'TF3 4JG',
      description:
        'Monthly Supreme Networking at The Willow, Telford Town Centre — connect with local professionals, share ideas and grow your network in a welcoming setting. First Thursday of the month, 10:30am–12:30pm. Visitors welcome (free to book on Eventbrite); membership available for ongoing support.',
    },
    supremeDays.map((d) => occ(d, '10:30:00', '12:30:00')),
    SUPREME_IMAGE,
    'FREQ=MONTHLY;BYDAY=1TH'
  );

  // —— Small99 / People Planet Pint (screenshot) ——
  console.log('\n== Small99 / People Planet Pint ==');
  const smallId = await ensureOrganiser(sb, {
    organiserId: 'd86256fb-1aac-4e6a-875f-aec23b71fd92',
    organiserName: 'Small99',
    website: 'https://peopleplanetpint.co.uk/',
    email: 'adam@small99.co.uk',
    logoUrl: SMALL99_IMAGE,
    description:
      'Small99 runs People Planet Pint — informal local sustainability meetups and book clubs. No pitches, no panels — just like-minded people talking about the planet over a pint.',
  });

  await publishOccurrences(
    sb,
    smallId,
    {
      title: 'Glasgow - People Planet Pint: Book Club',
      titleMatch: 'Glasgow - People Planet Pint: Book',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/glasgow-people-planet-pint-book-club-tickets-1993140775714',
      priceLabel: 'Free',
      eventType: 'Meeting',
      venue: 'Cafe Fame',
      addressLine1: '127 Hope Street',
      city: 'Glasgow',
      postcode: 'G2 6PE',
      description:
        'People Planet Pint Book Club in Glasgow — informal sustainability reading meetup at Cafe Fame. Read (or just come for the chat), discuss nature and climate ideas, leave with one practical takeaway. Book on Eventbrite.',
    },
    [occ('2027-02-03', '18:00:00', '20:00:00')],
    SMALL99_IMAGE
  );

  await publishOccurrences(
    sb,
    smallId,
    {
      title: 'Wigan - People Planet Pint™: Sustainability Meetup',
      titleMatch: 'Wigan - People Planet Pint',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/wigan-people-planet-pinttm-sustainability-meetup-tickets-1615497900709',
      priceLabel: 'Free',
      eventType: 'Meeting',
      venue: 'The Brewery Project Wigan',
      addressLine1: '4 Queen Street',
      city: 'Wigan',
      postcode: 'WN3 4DY',
      description:
        'People Planet Pint sustainability meetup in Wigan — no pitches, presentations or panels. Just like-minded people talking about the planet over a pint at The Brewery Project. Book on Eventbrite.',
    },
    [occ('2027-02-09', '18:30:00', '20:30:00')],
    SMALL99_IMAGE
  );

  // —— Green Economy ——
  console.log('\n== Green Economy ==');
  const greenId = await ensureOrganiser(sb, {
    organiserId: 'aaa31d93-c222-450f-95c5-c3a9fd07ce9c',
    organiserName: 'Green Economy',
    website: 'https://www.greeneconomy.co.uk/events-and-training/events-calendar/',
    email: 'info@greeneconomy.co.uk',
    logoUrl: GREEN_IMAGE,
    description:
      'Green Economy — Greater Manchester social enterprise supporting businesses to cut carbon, grow through green tech and connect via networking and training.',
  });

  await publishOccurrences(
    sb,
    greenId,
    {
      title: 'Green Economy Networking Bolton',
      titleMatch: 'Green Economy Networking Bolton',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/green-economy-networking-bolton-tickets-2004357465134',
      priceLabel: 'Free',
      eventType: 'Meeting',
      venue: 'Bolton Wanderers FC Toughsheet Community Stadium',
      addressLine1: 'Burnden Way',
      city: 'Bolton',
      postcode: 'BL6 6JW',
      description:
        'Free Green Economy networking for green technologies and environmental services — and anyone wanting to work more closely with the sector. Speakers, brunch and collaboration at Bolton Wanderers stadium. Book on Eventbrite.',
    },
    [occ('2027-01-15', '09:30:00', '12:30:00')],
    GREEN_IMAGE
  );

  await publishOccurrences(
    sb,
    greenId,
    {
      title: 'Green Hospitality Network',
      titleMatch: 'Green Hospitality Network',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/green-hospitality-network-tickets-2004477330655',
      priceLabel: 'Free',
      eventType: 'Workshop',
      industries: ['Hospitality & Food'],
      venue: 'Radisson Hotel Manchester City Centre',
      addressLine1: '4 Cheetham Hill Road',
      city: 'Manchester',
      postcode: 'M4 4EW',
      description:
        'Free Green Hospitality Network workshop at Radisson Manchester City Centre (verified net zero hotel) — climate action planning for hospitality: set realistic targets and talk about progress clearly with customers. Book on Eventbrite.',
    },
    [occ('2027-02-22', '13:00:00', '16:00:00')],
    GREEN_IMAGE
  );

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
