#!/usr/bin/env node
/**
 * Link Out imports:
 *  - Love Local Networking (Eventbrite — Clitheroe bowling + Pendle Connects)
 *  - Skipton Business Networking (fortnightly breakfasts)
 *  - Network B2B — Cumbria / Carlisle series
 *
 *   node scripts/import-lln-skipton-networkb2b.js
 *   node scripts/import-lln-skipton-networkb2b.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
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
const SOURCE_PREFIX = 'wave-lln-skipton-nb2b-dec15';

const ORGS = {
  lln: 'ef360465-772e-46eb-b286-7c00299b6cf7',
  skipton: 'ff122246-e100-4a00-bfc0-69d6c3172407',
  nb2b: 'cf48e3d1-b9a1-4e89-9aac-201bb5f9714d',
};

const IMAGES = {
  lln: 'https://lovelocalnetworking.co.uk/wp-content/uploads/2016/05/cropped-lln-favicon-32x32.jpg',
  bowl:
    'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1197097305%2F153997181865%2F1%2Foriginal.20261102-172022?w=940&auto=format%2Ccompress&q=75&sharp=10',
  pendle:
    'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1198175362%2F153997181865%2F1%2Foriginal.20261117-171540?w=940&auto=format%2Ccompress&q=75&sharp=10',
  skipton:
    'https://skiptonbusiness.co.uk/wp-content/uploads/2023/09/Skipton-Business-Networking-300x300.png',
  skiptonEb:
    'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1176442349%2F189578391976%2F1%2Foriginal.20260202-122736?w=940&auto=format%2Ccompress&q=75&sharp=10',
  nb2b:
    'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1152849453%2F104883193805%2F1%2Foriginal.20251014-140301?w=940&auto=format%2Ccompress&q=75&sharp=10',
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

/** Fortnightly from first date (inclusive) through toYmd. */
function fortnightlyFrom(fromYmd, toYmd) {
  const out = [];
  const cur = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(toYmd + 'T12:00:00Z');
  while (cur <= end) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 14);
  }
  return out;
}

async function enrichGeo(spec) {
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

async function refreshOrg(sb, id, patch) {
  if (!APPLY) {
    console.log('  · would refresh organiser');
    return;
  }
  await sb.from('organisers').update(patch).eq('id', id);
  if (patch.name) await assignUniqueOrganiserSlug(sb, id, patch.name);
  console.log('  · organiser refreshed');
}

async function importLln(sb) {
  console.log('\nLove Local Networking');
  await refreshOrg(sb, ORGS.lln, {
    listing_status: 'published',
    website: 'https://lovelocalnetworking.co.uk/',
    email: 'rachel@lovelocalnetworking.co.uk',
    contact_email: 'rachel@lovelocalnetworking.co.uk',
    photo_url: IMAGES.lln,
    description:
      'Love Local Networking (lovelocalnetworking) runs informal, pay-as-you-go networking around East Lancashire and the M65 — evening socials and Pendle Connects speaker breakfasts with Pendle Borough Council and Business in the Community. Organised by Rachel Kay.',
  });

  await publishOccurrences(
    sb,
    ORGS.lln,
    {
      title: 'Networking & Bowling at Bowland Social, Holmes Mill',
      titleMatch: 'Networking & Bowling',
      eventType: 'Networking',
      venue: 'Bowland Social, Holmes Mill',
      addressLine1: 'Holmes Mill',
      city: 'Clitheroe',
      postcode: 'BB7 1EB',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/networking-bowling-at-bowland-social-holmes-mill-clitheroe-tickets-2002423210727',
      priceLabel: '£17',
      description:
        'Love Local Networking — Networking & Bowling at Bowland Social, Holmes Mill, Clitheroe BB7 1EB. Tuesday 2 February 2027, 5:00–7:00pm. Duck-pin bowling tournament from 5:30pm (arrive by 5:20pm if playing), light supper included, bar open. Hear from charities Nightsafe and Positive Action (PAC). Informal pay-as-you-go networking — no membership. Book on Eventbrite. Search for Love Local Networking Clitheroe, Holmes Mill bowling networking or Bowland Social business networking.',
    },
    [occ('2027-02-02', '17:00:00', '19:00:00')],
    IMAGES.bowl
  );

  await publishOccurrences(
    sb,
    ORGS.lln,
    {
      title: 'Pendle Connects March 2027 — Networking & Speakers',
      titleMatch: 'Pendle Connects March',
      eventType: 'Seminar',
      venue: 'PAC — Positive Action in the Community',
      addressLine1: '2 Rigby Street',
      city: 'Colne',
      postcode: 'BB8 8JT',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/pendle-connects-march-2027-networking-speakers-pac-colne-tickets-2004942088759',
      priceLabel: 'Free',
      description:
        'Pendle Connects March 2027 — free quarterly networking and speakers at PAC HQ, 2 Rigby Street, Colne. Tuesday 2 March 2027, 8:00–10:00am. Networking from 8am, Pendle Borough update, then speakers including Leroy Philbrook (PAC), Stuart Applegate (BFCitC), Lolli Molyneux, John Hooper (Inspira / Lancashire Careers Hub) and Pendle Borough Council. Pastries and refreshments provided. Open to Pendle businesses and those trading in Pendle. Hosted with Love Local Networking / Rachel Kay. Book free on Eventbrite. Search for Pendle Connects Colne, PAC Rigby Street networking or Love Local Pendle Connects.',
    },
    [occ('2027-03-02', '08:00:00', '10:00:00')],
    IMAGES.pendle
  );
}

async function importSkipton(sb) {
  console.log('\nSkipton Business Networking');
  await refreshOrg(sb, ORGS.skipton, {
    listing_status: 'published',
    website: 'https://skiptonbusiness.co.uk/',
    email: 'hello@skiptonbusiness.co.uk',
    contact_email: 'hello@skiptonbusiness.co.uk',
    photo_url: IMAGES.skipton,
    description:
      'Skipton Business Networking runs fortnightly Wednesday breakfasts at Coopers Café Bar — supportive referrals without pressure, wins sharing and group coaching for businesses across Craven, the Dales, Lancashire and West Yorkshire.',
  });

  const days = fortnightlyFrom('2027-01-06', '2027-06-23');
  const description =
    'Skipton Business Networking breakfast — fortnightly Wednesdays, 8:00–10:00am at Coopers Café Bar, 6/8 Belmont Street, Skipton BD23 1RP. Introduce your business, share fortnightly wins, group coaching and referrals without pressure. Ticket includes breakfast and a drink (~£20). Visitors welcome; membership invitation after two visits. Some professions already filled (marketing, web, accountants, legal, coaching, training, financial advice, travel, IT, venue, architect) — check before booking. Book via Eventbrite / skiptonbusiness.co.uk. Search for Skipton Business Breakfast, Coopers Café Bar networking or Craven business networking.';

  await publishOccurrences(
    sb,
    ORGS.skipton,
    {
      title: 'Skipton Business Networking: Business Breakfast',
      titleMatch: 'Skipton Business Networking',
      eventType: 'Meeting',
      venue: "Coopers Café Bar",
      addressLine1: '6/8 Belmont Street',
      city: 'Skipton',
      postcode: 'BD23 1RP',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/skipton-business-networking-business-breakfast-tickets-1998960541791',
      priceLabel: '£20',
      recurrencePattern: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=WE',
      description,
    },
    days.map((d) => occ(d, '08:00:00', '10:00:00')),
    IMAGES.skiptonEb
  );
}

async function importNetworkB2bCarlisle(sb) {
  console.log('\nNetwork B2B — Cumbria / Carlisle');
  await refreshOrg(sb, ORGS.nb2b, {
    listing_status: 'published',
    website: 'https://networkb2b.co.uk/',
    email: 'admin@networkb2b.co.uk',
    contact_email: 'admin@networkb2b.co.uk',
  });

  // Eventbrite series dates (weekly Tue 09:30–10:30) from parent 158093081663.
  const days = [
    '2027-01-05',
    '2027-01-12',
    '2027-01-19',
    '2027-01-26',
    '2027-02-02',
    '2027-02-09',
    '2027-02-16',
    '2027-02-23',
    '2027-03-02',
    '2027-03-09',
    '2027-03-16',
    '2027-03-23',
    '2027-03-30',
    '2027-04-06',
    '2027-04-13',
    '2027-04-20',
    '2027-04-27',
    '2027-05-04',
    '2027-05-11',
    '2027-05-18',
    '2027-05-25',
    '2027-06-01',
    '2027-06-08',
    '2027-06-15',
    '2027-06-22',
    '2027-06-29',
  ];

  // Network B2B already sells/registers several chapters on hub checkout — do not
  // Link Out Cumbria to Eventbrite. Convert/keep as hub free General admission.
  const description =
    'Network B2B — Cumbria Business Networking Event in Carlisle. Weekly in-person sessions (typically Tuesday mornings, 9:30–10:30am) to connect, share referrals and grow your business in a relaxed setting. One seat per profession; if your category is taken they’ll help you find another local group. Free to visit — book on The Networker UK. Contact 0191 300 9050 / admin@networkb2b.co.uk. Search for Network B2B Carlisle, Cumbria Business Networking Event or Network B2B breakfast networking.';

  await publishOccurrences(
    sb,
    ORGS.nb2b,
    {
      title: 'Cumbria Business Networking Event (Network B2B)',
      titleMatch: 'Cumbria Business Networking',
      eventType: 'Meeting',
      venue: 'Carlisle',
      addressLine1: '',
      city: 'Carlisle',
      postcode: '',
      lat: 54.892473,
      lng: -2.932931,
      // No bookingUrl → not Link Out; hub tickets applied after create.
      recurrencePattern: 'FREQ=WEEKLY;BYDAY=TU',
      description,
      hubCheckout: true,
    },
    days.map((d) => occ(d, '09:30:00', '10:30:00')),
    IMAGES.nb2b
  );

  if (APPLY) {
    const { createTicket } = require('../api/_lib/supabase-organiser-events');
    const { data: cumbria } = await sb
      .from('events')
      .select('id, starts_at, checkout_mode')
      .eq('organiser_id', ORGS.nb2b)
      .ilike('title', '%Cumbria%')
      .order('starts_at');
    for (const row of cumbria || []) {
      await sb
        .from('events')
        .update({
          checkout_mode: 'hub',
          external_booking_url: null,
          external_price_label: null,
          ticket_sales_enabled: true,
          min_ticket_price: 0,
          description,
        })
        .eq('id', row.id);
      const { data: tix } = await sb.from('tickets').select('id').eq('event_id', row.id).limit(1);
      if (!tix || !tix.length) {
        await createTicket({
          eventId: row.id,
          name: 'General admission',
          price: 0,
          status: 'Active',
          ticketType: 'Standard',
          visibility: 'public',
          seriesScope: 'date',
          saleEnd: row.starts_at,
        });
      }
    }
    console.log('  · Cumbria listings set to hub free tickets (' + ((cumbria || []).length) + ')');
  }
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run');
  await importLln(sb);
  await importSkipton(sb);
  await importNetworkB2bCarlisle(sb);
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
