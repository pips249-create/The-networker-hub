#!/usr/bin/env node
/**
 * Link Out imports:
 *  - We Are Wakefield
 *  - Wednesday Club (Worcester lunch)
 *  - Wee Bit Social (Coffee & Chat + related)
 *
 *   node scripts/import-waw-wednesday-weebit.js
 *   node scripts/import-waw-wednesday-weebit.js --apply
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
const SOURCE_PREFIX = 'wave-waw-wed-wbs-dec15';

const ORGS = {
  waw: '0841736d-8c7c-463b-b178-4e0aab807eb1',
  wed: '3aef5c9a-5274-4e39-abe8-09f8c4786c0b',
  wbs: '6e268860-6e8c-4be3-9e63-f0e935ee31ca',
};

const IMAGES = {
  waw: 'https://wearewakefield.org.uk/wp-content/uploads/2020/12/waw-icon.png',
  wed: 'https://www.wednesdayclub.org.uk/wp-content/uploads/2019/11/cropped-wc-logo-new.png.webp',
  wbs: 'https://weebitsocial.com/wp-content/uploads/2026/02/WeeBitSocial__Alternative-Mixed-2.png',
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

async function refreshOrg(sb, id, patch) {
  if (!APPLY) {
    console.log('  · would refresh org', id);
    return;
  }
  const { error } = await sb.from('organisers').update(patch).eq('id', id);
  if (error) console.warn('  org patch', error.message);
  else console.log('  · organiser refreshed');
}

async function importWaw(sb) {
  console.log('\n== We Are Wakefield ==');
  await refreshOrg(sb, ORGS.waw, {
    listing_status: 'published',
    website: 'https://wearewakefield.org.uk/',
    email: 'info@wearewakefield.org.uk',
    contact_email: 'claire@wearewakefield.org.uk',
    description:
      'We Are Wakefield — collaborative business community for Wakefield and the Five Towns, with First Friday networking, manufacturing forums and the Wakefield Expo.',
    photo_url: IMAGES.waw,
  });

  const rows = [
    {
      title: 'Member Christmas Party Night at Hodroyd Hall',
      titleMatch: 'Member Christmas Party Night',
      day: '2026-12-17',
      start: '18:30:00',
      end: '23:00:00',
      bookingUrl: 'https://wearewakefield.org.uk/event-booking/',
      priceLabel: '£60',
      venue: 'Hodroyd Hall',
      addressLine1: '',
      city: 'Wakefield',
      postcode: 'S72 9ET',
      eventType: 'Events',
      description:
        'We Are Wakefield Member Christmas Party Night at Hodroyd Hall — Thursday 17 December 2026, 6:30pm–11:00pm. A festive evening for the WAW community to celebrate the year with dinner, networking and entertainment. Tickets £60pp. Book via wearewakefield.org.uk/event-booking. Search for We Are Wakefield Christmas party Hodroyd Hall or Wakefield business Christmas networking.',
    },
    {
      title: 'Building a Carer-Friendly Workplace Together',
      titleMatch: 'Building a Carer-Friendly Workplace',
      day: '2027-01-13',
      start: '09:30:00',
      end: '11:30:00',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/building-a-carer-friendly-workplace-together-tickets-2005719797908',
      priceLabel: 'Free',
      venue: 'The Hepworth Wakefield',
      addressLine1: 'Gallery Walk',
      city: 'Wakefield',
      postcode: 'WF1 5AW',
      eventType: 'Meeting',
      description:
        'Building a Carer-Friendly Workplace Together — We Are Wakefield with Carers Wakefield & District at The Hepworth Wakefield, Wednesday 13 January 2027, 9:30–11:30am. Free morning of pastries, networking and a hands-on workshop on supporting unpaid working carers, plus Hepworth wellbeing resources. Limited to 30 places. Book via Eventbrite / wearewakefield.org.uk. Search for Carer-Friendly Workplace Hepworth Wakefield or We Are Wakefield carers event.',
    },
    {
      title: 'WAW Manufacturing Forum — Carl Stuart, Ossett',
      titleMatch: 'WAW Manufacturing Forum',
      day: '2027-01-21',
      start: '09:30:00',
      end: '11:30:00',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/we-are-wakefield-manufacturing-forum-tickets-2005858781612',
      priceLabel: 'Members / first-timers',
      venue: 'Carl Stuart Bespoke Tailors',
      addressLine1: '4 Church Street',
      city: 'Ossett',
      postcode: 'WF5 9DE',
      eventType: 'Meeting',
      industries: ['Construction'],
      description:
        'We Are Wakefield Manufacturing Forum — manufacturers-only peer session at Carl Stuart Bespoke Tailoring, 4 Church Street, Ossett WF5 9DE, Thursday 21 January 2027, 9:30–11:30am. Key speaker Rob Pinder (cyber security) plus peer networking and refreshments. Previous attendees are asked to join WAW membership for future forums. Book via Eventbrite. Search for WAW Manufacturing Forum Ossett or We Are Wakefield manufacturers networking.',
    },
    {
      title: 'First Friday Networking at Wakefield Cathedral',
      titleMatch: 'First Friday Networking at Wakefield',
      day: '2027-02-05',
      start: '09:30:00',
      end: '11:30:00',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/we-are-wakefield-networking-friday-5th-february-2027-tickets-2005682278687',
      priceLabel: 'Free for members / £30+VAT taster',
      venue: 'Wakefield Cathedral',
      addressLine1: 'Northgate',
      city: 'Wakefield',
      postcode: 'WF1 1HG',
      eventType: 'Meeting',
      description:
        'We Are Wakefield First Friday Networking at Wakefield Cathedral — Friday 5 February 2027, 9:30–11:30am. Breakfast networking with 200+ attendees, member exhibitors and speakers including The Youth Association, Jobcentre Plus and the Cabinet Office Test, Learn & Grow Team. Free for WAW members; first-time taster £30 + VAT (refundable against membership). Book via Eventbrite. Search for We Are Wakefield First Friday Cathedral or Wakefield business networking February 2027.',
    },
    {
      title: 'Wakefield Business Awards The Movie — Vue Castleford',
      titleMatch: 'Wakefield Business Awards The Movie',
      day: '2027-02-09',
      start: '13:00:00',
      end: '15:00:00',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/wakefield-business-awards-the-movie-tickets-2006686684893',
      priceLabel: 'Free / £10 donation',
      venue: 'Vue Cinema Castleford',
      addressLine1: 'Colorado Way',
      city: 'Castleford',
      postcode: 'WF10 4TA',
      eventType: 'Events',
      description:
        'Wakefield Business Awards The Movie at Vue Cinema Castleford (Colorado Way WF10 4TA) — Tuesday 9 February 2027, 1:00–3:00pm. Red-carpet arrival with fizz and canapés from 1pm, then the awards film from 2pm with complimentary popcorn. Free admission with a suggested £10 donation to The Prince of Wales Hospice. Book via Eventbrite. Search for Wakefield Business Awards The Movie Vue Castleford or WAW awards cinema screening.',
    },
    {
      title: 'Wakefield EXPO27',
      titleMatch: 'Wakefield EXPO27',
      day: '2027-03-09',
      start: '09:30:00',
      end: '15:00:00',
      bookingUrl: 'https://www.eventbrite.co.uk/e/wakefield-expo27-tickets-2004372320567',
      priceLabel: 'Free for visitors',
      venue: 'WX — Wakefield Exchange',
      addressLine1: 'Union Street',
      city: 'Wakefield',
      postcode: 'WF1 3AD',
      eventType: 'Events',
      description:
        'Wakefield EXPO27 at WX Wakefield Exchange, Union Street WF1 3AD — Tuesday 9 March 2027, 9:30am–3:00pm. Free visitor tickets for a district showcase of 90+ exhibitors, networking, learning and local business discovery. Free parking on site. Organised by We Are Wakefield. Book via Eventbrite / wakefieldexpo.org.uk. Search for Wakefield EXPO27, WX Exchange business expo or We Are Wakefield Expo.',
    },
  ];

  for (const row of rows) {
    await publishOccurrences(
      sb,
      ORGS.waw,
      {
        title: row.title,
        titleMatch: row.titleMatch,
        bookingUrl: row.bookingUrl,
        priceLabel: row.priceLabel,
        eventType: row.eventType,
        industries: row.industries || [],
        venue: row.venue,
        addressLine1: row.addressLine1,
        city: row.city,
        postcode: row.postcode,
        description: row.description,
      },
      [occ(row.day, row.start, row.end)],
      IMAGES.waw
    );
  }
}

async function importWednesday(sb) {
  console.log('\n== Wednesday Club ==');
  await refreshOrg(sb, ORGS.wed, {
    listing_status: 'published',
    website: 'https://www.wednesdayclub.org.uk/',
    email: 'meetings@wednesdayclub.org.uk',
    contact_email: 'meetings@wednesdayclub.org.uk',
    industries: normalizeEventNicheTags(['Hospitality & Food']),
    description:
      'Wednesday Club — Worcester networking lunches bringing business owners together over food, conversation and community fundraising.',
    photo_url: IMAGES.wed,
  });

  await publishOccurrences(
    sb,
    ORGS.wed,
    {
      title: 'Wednesday Club Networking Lunch — Origin Restaurant & Bar',
      titleMatch: 'Wednesday Club Networking Lunch — Origin',
      bookingUrl:
        'https://www.wednesdayclub.org.uk/event/wednesday-club-networking-lunch-origin-restaurant-bar-wednesday-3-february-2027/',
      priceLabel: null,
      eventType: 'Meeting',
      industries: ['Hospitality & Food'],
      venue: 'Origin Restaurant & Bar',
      addressLine1: '22 Foregate Street',
      city: 'Worcester',
      postcode: 'WR1 1DN',
      description:
        'Wednesday Club Networking Lunch at Origin Restaurant & Bar, 22 Foregate Street, Worcester WR1 1DN — Wednesday 3 February 2027, 12:30pm for 1:00pm (ends 2:00pm). Hosted by member Victoria Cullen (chef, restaurateur and culinary media personality) with a welcome cocktail and Afro-Caribbean buffet. Supporting Worcester Community Trust — raffle prize donations welcome via meetings@wednesdayclub.org.uk. Book via wednesdayclub.org.uk. Search for Wednesday Club Worcester lunch, Origin Restaurant networking or Worcester Afro-Caribbean business lunch.',
    },
    [occ('2027-02-03', '12:30:00', '14:00:00')],
    IMAGES.wed
  );
}

async function importWeeBit(sb) {
  console.log('\n== Wee Bit Social ==');
  await refreshOrg(sb, ORGS.wbs, {
    listing_status: 'published',
    website: 'https://weebitsocial.com/',
    email: 'marti@weebitsocial.com',
    contact_email: 'marti@weebitsocial.com',
    industries: normalizeEventNicheTags(['Marketing']),
    description:
      'Wee Bit Social — low-stress, high-vibe networking, coworking and content workshops for busy small business owners, led by Marti in Edinburgh and Aberdeen.',
    photo_url: IMAGES.wbs,
  });

  const rows = [
    {
      title: 'Wee Bit Social Coffee & Chat — January Edinburgh',
      titleMatch: 'Wee Bit Social Coffee & Chat — January',
      day: '2027-01-13',
      start: '10:00:00',
      end: '12:00:00',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/wee-bit-social-coffee-chat-january-edinburgh-tickets-2003926583355',
      priceLabel: 'From £22.50',
      venue: 'Juniper Edinburgh',
      addressLine1: '20 Princes Street',
      city: 'Edinburgh',
      postcode: 'EH2 2AN',
      industries: [],
      description:
        'Wee Bit Social Coffee & Chat — January Edinburgh at Juniper, 20 Princes Street EH2 2AN, Wednesday 13 January 2027, 10:00am–12:00pm. Relaxed, low-stress networking for small business owners: proper conversations, an expert guest speaker, coffee or tea — no speed networking or cliques. Tickets from £22.50. Book via Eventbrite / weebitsocial.com. Search for Wee Bit Social Coffee and Chat Edinburgh, Juniper Princes Street networking or Marti Wee Bit Social.',
    },
    {
      title: 'Wee Bit Social Coffee & Coworking',
      titleMatch: 'Wee Bit Social Coffee & Coworking',
      day: '2027-01-21',
      start: '09:00:00',
      end: '17:00:00',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/wee-bit-social-coffee-coworking-tickets-2003772525564',
      priceLabel: null,
      venue: 'Lister Place',
      addressLine1: '11 Rutland Street',
      city: 'Edinburgh',
      postcode: 'EH1 2AE',
      industries: [],
      description:
        'Wee Bit Social Coffee & Coworking at Lister Place, 11 Rutland Street, Edinburgh EH1 2AE — Thursday 21 January 2027, 9:00am–5:00pm. Bring your laptop and to-do list for a friendly full-day coworking session with unlimited proper coffee/tea, optional chat, and soundproof booths for calls. Half-day or full-day flexibility. Book via Eventbrite. Search for Wee Bit Social coworking Edinburgh, Lister Place coworking or Marti Wee Bit Social.',
    },
    {
      title: 'Coffee & Content Planning — Messaging for 2027',
      titleMatch: 'Coffee & Content Planning',
      day: '2027-01-27',
      start: '10:00:00',
      end: '17:00:00',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/coffee-content-planning-get-clear-on-your-messaging-content-for-2027-tickets-2004588156137',
      priceLabel: '£92',
      venue: 'Lister Place',
      addressLine1: '11 Rutland Street',
      city: 'Edinburgh',
      postcode: 'EH1 2AE',
      industries: ['Marketing'],
      description:
        'Coffee & Content Planning: Get Clear on Your Messaging & Content for 2027 — Wee Bit Social workshop at Lister Place, Edinburgh, Wednesday 27 January 2027. Morning planning (10am–1pm) with Marti, then optional afternoon coworking until 5pm. Leave with a clear message, 2027 social updates and a realistic content plan. £92 including booking fees; only 8 spaces. Book via Eventbrite. Search for Wee Bit Social content planning, Marti messaging workshop Edinburgh or Coffee and Content Planning 2027.',
    },
    {
      title: 'Wee Bit Social Coffee & Chat — Aberdeen',
      titleMatch: 'Wee Bit Social Coffee & Chat — Aberdeen',
      day: '2027-02-05',
      start: '10:00:00',
      end: '12:00:00',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/wee-bit-social-coffee-chat-aberdeen-networking-tickets-2005469675786',
      priceLabel: 'From £22.50',
      venue: 'Six by Nico Aberdeen',
      addressLine1: '367 Union Street',
      city: 'Aberdeen',
      postcode: 'AB11 6BT',
      industries: [],
      description:
        'Wee Bit Social Coffee & Chat — Aberdeen at Six by Nico, 367 Union Street AB11 6BT, Friday 5 February 2027, 10:00am–12:00pm. Chilled networking for business owners: speaker, great coffee and real conversations — no cliques or speed networking. Book via Eventbrite / weebitsocial.com. Search for Wee Bit Social Aberdeen, Six by Nico networking or Coffee and Chat Aberdeen Marti.',
    },
    {
      title: 'Wee Bit Social Coffee & Chat — February Edinburgh',
      titleMatch: 'Wee Bit Social Coffee & Chat — February',
      day: '2027-02-10',
      start: '10:00:00',
      end: '12:00:00',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/wee-bit-social-coffee-chat-february-edinburgh-tickets-2006113972896',
      priceLabel: 'From £22.50',
      venue: 'Tigerlily Edinburgh',
      addressLine1: '125 George Street',
      city: 'Edinburgh',
      postcode: 'EH2 4JN',
      industries: [],
      description:
        'Wee Bit Social Coffee & Chat — February Edinburgh at Tigerlily, 125 George Street EH2 4JN, Wednesday 10 February 2027, 10:00am–12:00pm. Monthly low-stress networking for small business owners with an expert speaker, coffee and proper chat. Tickets from £22.50. Book via Eventbrite. Search for Wee Bit Social Tigerlily, Coffee and Chat Edinburgh February or Marti Wee Bit Social networking.',
    },
  ];

  for (const row of rows) {
    await publishOccurrences(
      sb,
      ORGS.wbs,
      {
        title: row.title,
        titleMatch: row.titleMatch,
        bookingUrl: row.bookingUrl,
        priceLabel: row.priceLabel,
        eventType: 'Meeting',
        industries: row.industries || [],
        venue: row.venue,
        addressLine1: row.addressLine1,
        city: row.city,
        postcode: row.postcode,
        description: row.description,
      },
      [occ(row.day, row.start, row.end)],
      IMAGES.wbs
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

  await importWaw(sb);
  await importWednesday(sb);
  await importWeeBit(sb);

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
