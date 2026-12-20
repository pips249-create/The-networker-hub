#!/usr/bin/env node
/**
 * Link Out imports:
 *  - Keswick and Cockermouth WIBN Networking Group
 *  - Barrow Property Meet (launch + Eventbrite)
 *
 *   node scripts/import-keswick-wibn-barrow-property.js
 *   node scripts/import-keswick-wibn-barrow-property.js --apply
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
const SOURCE_PREFIX = 'wave-keswick-wibn-barrow-dec15';

const IMAGES = {
  wibn: 'https://hive-wibn.co.uk/storage/160/hjh3M8ndhjF7AgwHo2E6YwceIwa1tHYDUzRWkUKo.jpg',
  barrow:
    'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1150000000%2F122070264991%2F1%2Foriginal.20260101-000000%3Fb=0',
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
  let orgId = (exact || fuzzy || {}).id || null;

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
          meeting_type: 'In person',
        };
        if (niches.length) patch.industries = niches;
        if (spec.venue) patch.venue = spec.venue;
        if (spec.addressLine1) patch.address = spec.addressLine1;
        if (spec.city) patch.city = spec.city;
        if (spec.postcode) patch.postcode = spec.postcode;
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

async function importKeswickWibn(sb) {
  console.log('\nKeswick and Cockermouth WIBN');
  const organiserId = await ensureOrganiser(sb, {
    name: 'Women In Business Network - Keswick & Cockermouth',
    matchOr:
      'name.ilike.%Keswick%Cockermouth%,name.ilike.%Cockermouth%WIBN%,website.ilike.%keswick-and-cockermouth%',
    nameMatch: /keswick|cockermouth/i,
    website: 'https://wibn.co.uk/group/keswick-and-cockermouth-wibn-networking-group/',
    description:
      'Keswick and Cockermouth WIBN Networking Group — monthly women’s networking at Lodore Falls Hotel & Spa, hosted by Helen Schollar. Real relationships and referrals for Lake District businesswomen.',
    industries: ['Women only'],
    logoUrl: IMAGES.wibn,
  });

  if (!APPLY || organiserId === 'dry-run:new') {
    if (!APPLY) console.log('  · would publish 4 monthly meetings');
    return;
  }

  const meetings = [
    { day: '2027-01-01', path: 'keswick-and-cockermouth-wibn-meeting-01-01-2027' },
    { day: '2027-02-05', path: 'keswick-and-cockermouth-wibn-meeting-05-02-2027' },
    { day: '2027-03-05', path: 'keswick-and-cockermouth-wibn-meeting-05-03-2027' },
    { day: '2027-04-02', path: 'keswick-and-cockermouth-wibn-meeting-02-04-2027' },
  ];

  const description =
    'Keswick and Cockermouth WIBN Meeting — monthly Women In Business Network lunch at Lodore Falls Hotel & Spa, Derwentwater, Keswick CA12 5UX. Coffee from 11:45am; meeting 12:00–2:00pm with monthly minutes, business support topic, lunch networking, member spotlight and Let’s Talk Business. Hosted by Helen Schollar. Visitors £39 (visiting WIBN members £35); membership £59/month. Guests welcome once or twice before joining. Book via wibn.co.uk. Search for Keswick WIBN, Cockermouth Women In Business Network or Lodore Falls Hotel networking.';

  for (const m of meetings) {
    await publishOccurrences(
      sb,
      organiserId,
      {
        title: 'Keswick and Cockermouth WIBN Meeting',
        titleMatch: 'Keswick and Cockermouth WIBN',
        eventType: 'Meeting',
        industries: ['Women only'],
        venue: 'Lodore Falls Hotel & Spa',
        addressLine1: 'Derwentwater',
        city: 'Keswick',
        postcode: 'CA12 5UX',
        bookingUrl: 'https://wibn.co.uk/event/' + m.path + '/',
        priceLabel: '£39 visitor',
        description,
      },
      [occ(m.day, '12:00:00', '14:00:00')],
      IMAGES.wibn
    );
  }
}

async function importBarrowProperty(sb) {
  console.log('\nBarrow Property Meet');
  const organiserId = await ensureOrganiser(sb, {
    name: 'Barrow Property Meet',
    matchOr: 'name.ilike.%Barrow Property Meet%,website.ilike.%BarrowPropertyMeet%',
    nameMatch: /barrow property meet/i,
    website: 'https://www.facebook.com/BarrowPropertyMeet/',
    description:
      'Barrow Property Meet brings together investors, developers, landlords, builders, trades and property professionals across Barrow and Furness for monthly networking, local market insight and business opportunities. Supported by Coastal Lettings and Furness Building Services.',
    industries: ['Property'],
    logoUrl: null,
  });

  if (!APPLY || organiserId === 'dry-run:new') {
    if (!APPLY) console.log('  · would publish launch meeting 14 Jan 2027');
    return;
  }

  // Prefer a stable image: Derby Inn / Eventbrite often block hotlink — use FB page og or skip.
  // Fetch Eventbrite page image if available via a known CDN pattern; fall back to null-safe org later.
  let image =
    'https://www.thederbybarrow.co.uk/wp-content/uploads/2023/01/derby-inn-barrow.jpg';
  try {
    const res = await fetch(
      'https://www.eventbrite.co.uk/e/barrow-property-meet-tickets-2006689267618'
    );
    const html = await res.text();
    const m = html.match(
      /property="og:image"\s+content="([^"]+)"|content="([^"]+)"\s+property="og:image"/i
    );
    const og = (m && (m[1] || m[2])) || '';
    if (og && /^https?:\/\//i.test(og)) image = og;
  } catch (_) {}

  const description =
    'Barrow Property Meet launch — Thursday 14 January 2027, 6:30–8:30pm upstairs at The Derby Inn, 246–248 Dalton Road, Barrow-in-Furness LA14 1PN. Connecting first-time investors through to developers, landlords, builders, trades and property professionals across Barrow and Furness. Opening talk: Will Mallard on Barrow Property Market Opportunities in 2027, plus a local market update, Q&A and facilitated introductions (host Jason Mobbs). £25 including food and booking fees (pizza and a pint before 7pm). Planned as a monthly second-Thursday meet (breaks in August and December). Book on Eventbrite. Search for Barrow Property Meet, Derby Inn Dalton Road networking or Furness property investors meet.';

  await publishOccurrences(
    sb,
    organiserId,
    {
      title: 'Barrow Property Meet — Launch Evening',
      titleMatch: 'Barrow Property Meet',
      eventType: 'Networking',
      industries: ['Property'],
      venue: 'The Derby Inn',
      addressLine1: '246-248 Dalton Road',
      city: 'Barrow-in-Furness',
      postcode: 'LA14 1PN',
      bookingUrl: 'https://www.eventbrite.co.uk/e/barrow-property-meet-tickets-2006689267618',
      priceLabel: '£25 incl. food',
      description,
    },
    [occ('2027-01-14', '18:30:00', '20:30:00')],
    image
  );
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run');
  await importKeswickWibn(sb);
  await importBarrowProperty(sb);
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
