#!/usr/bin/env node
/**
 * Link Out imports:
 *  - The Giraffe Network — weekly Thursday breakfasts (Carlisle)
 *  - Carlisle WIBN Networking Group — monthly lunch meetings
 *
 *   node scripts/import-giraffe-carlisle-wibn.js
 *   node scripts/import-giraffe-carlisle-wibn.js --apply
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
const SOURCE_PREFIX = 'wave-giraffe-carlisle-wibn-dec15';

const ORGS = {
  giraffe: '8550d067-ca6e-4899-8d96-ee7b8bd3b273',
};

const IMAGES = {
  giraffe: 'https://www.thegiraffenetwork.co.uk/images/2022/05/04/the-giraffe-network-logo.png',
  wibn: 'https://hive-wibn.co.uk/storage/158/FBYEjXznWdkzeOwO278kjribGRiBN29ePQuBr0pQ.jpg',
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

/** Thursdays from first Thu on/after fromYmd through toYmd. */
function thursdays(fromYmd, toYmd) {
  const out = [];
  const cur = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(toYmd + 'T12:00:00Z');
  while (cur.getUTCDay() !== 4) cur.setUTCDate(cur.getUTCDate() + 1);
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

async function ensureWibnCarlisle(sb) {
  const name = 'Women In Business Network - Carlisle';
  const website = 'https://wibn.co.uk/group/carlisle-wibn-networking-group/';
  const description =
    'Carlisle WIBN Networking Group — monthly structured women’s networking at Cumbria Park Hotel, hosted by Helen Schollar. Supportive face-to-face meetings for Cumbrian businesswomen across retail, professional services, manufacturing and creative industries.';

  const { data: existing } = await sb
    .from('organisers')
    .select('id, name')
    .or('name.ilike.%Carlisle WIBN%,name.ilike.%WIBN%Carlisle%,website.ilike.%carlisle-wibn%')
    .limit(8);
  const exact = (existing || []).find((o) => /carlisle/i.test(o.name || ''));
  let orgId = (exact || {}).id || null;

  if (!APPLY) {
    console.log(orgId ? '  · org exists: ' + orgId : '  · would create: ' + name);
    return orgId || 'dry-run:new';
  }

  if (!orgId) {
    const org = await createGroup({
      name,
      website,
      description,
      contactEmail: null,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: normalizeEventNicheTags(['Women only']),
      logoUrl: IMAGES.wibn,
    });
    orgId = org.id;
    console.log('  · created ' + orgId);
  } else {
    await sb
      .from('organisers')
      .update({
        listing_status: 'published',
        website,
        description,
        photo_url: IMAGES.wibn,
        industries: normalizeEventNicheTags(['Women only']),
      })
      .eq('id', orgId);
    console.log('  · organiser refreshed');
  }
  await assignUniqueOrganiserSlug(sb, orgId, name);
  return orgId;
}

async function importGiraffe(sb) {
  console.log('\nThe Giraffe Network');
  if (APPLY) {
    await sb
      .from('organisers')
      .update({
        listing_status: 'published',
        website: 'https://www.thegiraffenetwork.co.uk/',
        email: 'info@thegiraffenetwork.co.uk',
        contact_email: 'info@thegiraffenetwork.co.uk',
        photo_url: IMAGES.giraffe,
        description:
          'The Giraffe Network is a supportive weekly breakfast networking group for Carlisle and North Cumbria business owners and employees — trust-first connections, one-minute pitches, member-of-the-week spots and visitor talks, finishing before the school run.',
      })
      .eq('id', ORGS.giraffe);
    console.log('  · organiser refreshed');
  } else {
    console.log('  · would refresh organiser');
  }

  const days = thursdays('2026-12-17', '2027-06-17');
  const description =
    'The Giraffe Network weekly breakfast networking — Thursdays at Cumbria Wildlife Trust, Gosling Syke Office (Room 2), Houghton Road, Houghton, Carlisle CA3 0LD. Gather from 6:45am for a 7:00am start; wrap around 8:10am before the school run. Structure includes 1-minute member pitches, member-of-the-week, shout-outs, knowledge base / visitor talks, then admin. Guests welcome for 1–2 visits (contact the group to book in); membership £40/month. No hard referral quotas — trust-first networking for North Cumbria. Book via thegiraffenetwork.co.uk or info@thegiraffenetwork.co.uk / 07815 806978. Search for Giraffe Network Carlisle, Cumbria Wildlife Trust breakfast networking or Gosling Syke business networking.';

  await publishOccurrences(
    sb,
    ORGS.giraffe,
    {
      title: 'Giraffe Network — Thursday Breakfast',
      titleMatch: 'Giraffe Network',
      eventType: 'Meeting',
      industries: [],
      venue: 'Cumbria Wildlife Trust (Gosling Syke Office)',
      addressLine1: 'Room 2, Houghton Road, Houghton',
      city: 'Carlisle',
      postcode: 'CA3 0LD',
      bookingUrl: 'mailto:info@thegiraffenetwork.co.uk',
      priceLabel: 'Free visitor',
      recurrencePattern: 'FREQ=WEEKLY;BYDAY=TH',
      description,
    },
    days.map((d) => occ(d, '06:45:00', '08:10:00')),
    IMAGES.giraffe
  );
}

async function importCarlisleWibn(sb) {
  console.log('\nCarlisle WIBN');
  const organiserId = await ensureWibnCarlisle(sb);
  if (!APPLY || organiserId === 'dry-run:new') {
    if (!APPLY) {
      console.log('  · would publish 4 monthly meetings');
    }
    return;
  }

  const meetings = [
    { day: '2027-01-12', path: 'carlisle-wibn-meeting-12-01-2027' },
    { day: '2027-02-09', path: 'carlisle-wibn-meeting-09-02-2027' },
    { day: '2027-03-09', path: 'carlisle-wibn-meeting-09-03-2027' },
    { day: '2027-04-13', path: 'carlisle-wibn-meeting-13-04-2027' },
  ];

  const description =
    'Carlisle WIBN Meeting — monthly Women In Business Network lunch at Cumbria Park Hotel, 32 Scotland Road, Carlisle CA3 9DG. Coffee from 11:45am; meeting 12:00–2:00pm with monthly minutes, business support topic, lunch networking, member spotlight and Let’s Talk Business referrals. Hosted by Helen Schollar. Visitors £39 (visiting WIBN members £35); membership £59/month. Guests welcome once or twice before joining. Book via wibn.co.uk. Search for Carlisle WIBN, Cumbria Park Hotel women networking or Women In Business Network Carlisle.';

  for (const m of meetings) {
    await publishOccurrences(
      sb,
      organiserId,
      {
        title: 'Carlisle WIBN Meeting',
        titleMatch: 'Carlisle WIBN Meeting',
        eventType: 'Meeting',
        industries: ['Women only'],
        venue: 'Cumbria Park Hotel',
        addressLine1: '32 Scotland Road',
        city: 'Carlisle',
        postcode: 'CA3 9DG',
        bookingUrl: 'https://wibn.co.uk/event/' + m.path + '/',
        priceLabel: '£39 visitor',
        description,
      },
      [occ(m.day, '12:00:00', '14:00:00')],
      IMAGES.wibn
    );
  }
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run');
  await importGiraffe(sb);
  await importCarlisleWibn(sb);
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
