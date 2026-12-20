#!/usr/bin/env node
/**
 * Link Out imports:
 *  - WiBSE (Women in Building Services Engineering) — CIBSE listings
 *  - Wokingham Positive Difference — 2026/27 breakfast programme
 *  - Woman Who — upcoming events
 *
 *   node scripts/import-wibse-wokingham-womanwho.js
 *   node scripts/import-wibse-wokingham-womanwho.js --apply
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
const SOURCE_PREFIX = 'wave-wibse-wpd-ww-dec15';

const ORGS = {
  wibse: '7d98c3e2-dfe7-4711-9b3c-c621a8cbaf95',
  wokingham: 'bf3d4eff-0e63-4151-b27b-8cd17ab9d619',
  womanWho: '273e95bf-a163-4084-8e5e-260c4036badb',
};

const IMAGES = {
  wibse: 'https://www.cibse.org/media/yk0lz1ol/cibse-sharing-pages.png',
  wokingham:
    'https://www.wokinghampositivedifference.co.uk/wp-content/uploads/2021/09/website-logo-Local-Networking.png',
  womanWho:
    'https://uztgzbjrmjbonfniyqcu.supabase.co/storage/v1/object/public/organiser-assets/organisers/273e95bf-a163-4084-8e5e-260c4036badb/1797331496230-lyh4kxpl.png',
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
  const online = /online|virtual/i.test(String(spec.eventFormat || ''));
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
          meeting_type: online ? 'Online' : 'In person',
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
      location_label: geo.location || geo.city || (online ? 'Online' : ''),
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: eventImageDbValue(imageUrl),
      photo_url: eventImageDbValue(imageUrl),
      event_type: spec.eventType || 'Meeting',
      description: spec.description,
      meeting_type: online ? 'Online' : 'In person',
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

async function refreshOrganiser(sb, id, patch) {
  if (!APPLY) {
    console.log('  · would refresh organiser ' + id);
    return;
  }
  await sb.from('organisers').update(patch).eq('id', id);
  console.log('  · organiser refreshed');
}

async function importWibse(sb) {
  console.log('\nWiBSE');
  await refreshOrganiser(sb, ORGS.wibse, {
    listing_status: 'published',
    website: 'https://www.cibse.org/get-involved/equality-diversity-and-inclusion/women-in-building-services-engineering/',
    email: 'wibse@cibse.org',
    contact_email: 'wibse@cibse.org',
    description:
      'WiBSE (Women in Building Services Engineering) is the CIBSE network supporting women joining, staying and progressing in building services. Regional meetups, webinars and industry events — open to allies as well as women.',
    photo_url: IMAGES.wibse,
  });

  // UK Festive Wreathmaking (8 Dec) already archived. Only upcoming WiBSE listing on
  // cibse.org/events/search-events is the MENA Dubai canal walk (17 Dec).
  await publishOccurrences(
    sb,
    ORGS.wibse,
    {
      title: 'WiBSE Connect: Walk by the Bay',
      titleMatch: 'WiBSE Connect',
      eventType: 'Networking',
      eventFormat: 'In person',
      industries: ['Women only', 'Construction'],
      venue: 'Renaissance Hotel, Business Bay (Canal side)',
      addressLine1: 'Business Bay',
      city: 'Dubai',
      postcode: '',
      bookingUrl: 'https://www.eventbrite.co.uk/e/wibse-connect-walk-by-the-bay-tickets-2006127903563',
      priceLabel: 'Free',
      description:
        'WiBSE Connect — Walk by the Bay with CIBSE MENA Woman Professional of the Year 2026, Sheeba Benny. Thursday 17 December, 6:00–7:30pm, meeting at the Renaissance Hotel canal side, Business Bay, Dubai. Relaxed evening of walking, networking and conversation along the Dubai Canal — open to all genders, disciplines and career stages. Bring walking shoes and curiosity. Organised by CIBSE WiBSE MENA. Book free on Eventbrite. Search for WiBSE Connect Walk by the Bay, CIBSE WiBSE Dubai or Women in Building Services Engineering networking.',
    },
    [occ('2026-12-17', '18:00:00', '19:30:00')],
    IMAGES.wibse
  );
  console.log('  · UK WiBSE West Midlands Festive Wreathmaking (8 Dec) already past — left archived');
}

async function importWokingham(sb) {
  console.log('\nWokingham Positive Difference');
  await refreshOrganiser(sb, ORGS.wokingham, {
    listing_status: 'published',
    website: 'https://www.wokinghampositivedifference.co.uk/',
    email: 'wokinghampositivedifference@gmail.com',
    contact_email: 'wokinghampositivedifference@gmail.com',
    description:
      'Wokingham Positive Difference links local business leaders from all sectors in a monthly breakfast to share expertise, debate hot topics and support the wider Wokingham community.',
    photo_url: IMAGES.wokingham,
  });

  const townHall = {
    venue: 'Wokingham Town Hall',
    addressLine1: 'Market Place',
    city: 'Wokingham',
    postcode: 'RG40 1AS',
  };
  const allSaints = {
    venue: 'All Saints Church',
    addressLine1: 'Wiltshire Road',
    city: 'Wokingham',
    postcode: 'RG40 1TN',
  };

  const rows = [
    {
      title: 'Growing Your Business: Where Do You Turn?',
      titleMatch: 'Growing Your Business',
      day: '2027-01-15',
      ...townHall,
      bookingUrl: 'https://www.wokinghampositivedifference.co.uk/event/business-growth/',
      image: 'https://www.wokinghampositivedifference.co.uk/wp-content/uploads/2026/08/131.png',
      description:
        'Wokingham Positive Difference breakfast — Growing Your Business: Where Do You Turn? Friday 15 January 2027, 8:00–9:45am at Wokingham Town Hall, Market Place, RG40 1AS. Every successful business reaches a point where the next stage of growth needs fresh ideas, trusted advice and the right connections. Hear from organisations and people helping Berkshire businesses grow, then network over breakfast. Guests £25 via the organiser site. Search for Wokingham Positive Difference Business Growth or Wokingham Town Hall networking breakfast.',
    },
    {
      title: 'Environment & Sustainability — Future Ready',
      titleMatch: 'Environment & Sustainability',
      day: '2027-02-26',
      ...townHall,
      bookingUrl: 'https://www.wokinghampositivedifference.co.uk/event/environment-sustainability/',
      image: 'https://www.wokinghampositivedifference.co.uk/wp-content/uploads/2026/08/132.png',
      description:
        'Wokingham Positive Difference breakfast — Environment & Sustainability: Future Ready. Friday 26 February 2027, 8:00–9:45am at Wokingham Town Hall, Market Place, RG40 1AS. Practical discussion on how sustainable businesses and stronger communities respond as customers, technology and energy change — and where a busy owner should start. Guests £25. Book via wokinghampositivedifference.co.uk. Search for Wokingham sustainability breakfast networking or Positive Difference Future Ready.',
    },
    {
      title: 'The Strategy Room — Shaping the Future',
      titleMatch: 'The Strategy Room',
      day: '2027-03-19',
      ...townHall,
      bookingUrl: 'https://www.wokinghampositivedifference.co.uk/event/the-strategy-room-shaping-the-future/',
      image: 'https://www.wokinghampositivedifference.co.uk/wp-content/uploads/2026/08/133.png',
      description:
        'Wokingham Positive Difference breakfast — The Strategy Room: Shaping the Future. Friday 19 March 2027, 8:00–9:45am at Wokingham Town Hall, Market Place, RG40 1AS. Grow or consolidate? Invest or wait? Explore how to turn ambition into a workable strategy when information is incomplete, then network with local decision makers over breakfast. Guests £25. Book on the organiser site. Search for Wokingham Strategy Room breakfast or Positive Difference networking March 2027.',
    },
    {
      title: 'Marketing in the Age of AI',
      titleMatch: 'Marketing in the Age of AI',
      day: '2027-04-23',
      ...townHall,
      bookingUrl: 'https://www.wokinghampositivedifference.co.uk/event/marketing-in-the-age-of-ai/',
      image: 'https://www.wokinghampositivedifference.co.uk/wp-content/uploads/2026/08/134.png',
      industries: ['Marketing'],
      description:
        'Wokingham Positive Difference breakfast — Marketing in the Age of AI: keeping marketing human. Friday 23 April 2027, 8:00–9:45am at Wokingham Town Hall, Market Place, RG40 1AS. How AI is changing marketing, brands and customer communication — and how local businesses can use it without losing the human touch. Guests £25. Book via wokinghampositivedifference.co.uk. Search for Wokingham Marketing AI breakfast or Positive Difference April networking.',
    },
    {
      title: 'Speed Coaching and Networking',
      titleMatch: 'Speed Coaching',
      day: '2027-05-21',
      ...allSaints,
      bookingUrl: 'https://www.wokinghampositivedifference.co.uk/event/speed-coaching-and-networking/',
      image: 'https://www.wokinghampositivedifference.co.uk/wp-content/uploads/2026/08/135.png',
      priceLabel: '£25–£30',
      description:
        'Wokingham Positive Difference — Speed Coaching & Networking. Friday 21 May 2027, 8:00–9:45am at All Saints Church, Wiltshire Road, Wokingham RG40 1TN. Fresh conversations and short coaching-style exchanges alongside breakfast networking — ideal if you want a new perspective on a decision, team change or personal development. Tickets from £25. Book on the organiser site. Search for Wokingham Speed Coaching networking or All Saints Wokingham breakfast.',
    },
    {
      title: 'Bright Minds, Real Business',
      titleMatch: 'Bright Minds, Real Business',
      day: '2027-06-25',
      ...townHall,
      bookingUrl: 'https://www.wokinghampositivedifference.co.uk/event/education-training/',
      image: 'https://www.wokinghampositivedifference.co.uk/wp-content/uploads/2026/08/136.png',
      description:
        'Wokingham Positive Difference breakfast — Bright Minds, Real Business: connecting academic expertise with business opportunity. Friday 25 June 2027, 8:00–9:45am at Wokingham Town Hall, Market Place, RG40 1AS. Explore how businesses, universities, colleges and training providers can work together through research, students, internships and specialist skills. Guests £25. Book via wokinghampositivedifference.co.uk. Search for Wokingham Bright Minds breakfast or Positive Difference education networking.',
    },
    {
      title: 'Making the Greatest Impact',
      titleMatch: 'Making the Greatest Impact',
      day: '2027-07-16',
      ...townHall,
      bookingUrl: 'https://www.wokinghampositivedifference.co.uk/event/community/',
      image: 'https://www.wokinghampositivedifference.co.uk/wp-content/uploads/2026/08/137.png',
      description:
        'Wokingham Positive Difference breakfast — Making the Greatest Impact: making every pound, hour and partnership count. Friday 16 July 2027, 8:00–9:45am at Wokingham Town Hall, Market Place, RG40 1AS. Where should businesses and charities invest scarce money, time and skills for the biggest community difference? Network over breakfast with local leaders. Guests £25. Book on the organiser site. Search for Wokingham Greatest Impact breakfast or Positive Difference July networking.',
    },
  ];

  for (const row of rows) {
    await publishOccurrences(
      sb,
      ORGS.wokingham,
      {
        title: row.title,
        titleMatch: row.titleMatch,
        eventType: 'Meeting',
        eventFormat: 'In person',
        industries: row.industries || [],
        venue: row.venue,
        addressLine1: row.addressLine1,
        city: row.city,
        postcode: row.postcode,
        bookingUrl: row.bookingUrl,
        priceLabel: row.priceLabel || '£25',
        description: row.description,
      },
      [occ(row.day, '08:00:00', '09:45:00')],
      row.image || IMAGES.wokingham
    );
  }
}

async function importWomanWho(sb) {
  console.log('\nWoman Who');
  await refreshOrganiser(sb, ORGS.womanWho, {
    listing_status: 'published',
    website: 'https://womanwho.co.uk/',
    email: 'admin@womanwho.co.uk',
    contact_email: 'admin@womanwho.co.uk',
    description:
      'Woman Who creates women-in-business role models through awards, networking, summits and speaker programmes led by Sandra Garlick MBE.',
    photo_url: IMAGES.womanWho,
  });

  const rows = [
    {
      title: 'Amplify Growth Summit 2027',
      titleMatch: 'Amplify Growth Summit',
      day: '2027-01-11',
      start: '09:30:00',
      end: '14:30:00',
      eventFormat: 'Online',
      eventType: 'Seminar',
      city: '',
      venue: '',
      addressLine1: '',
      postcode: '',
      bookingUrl: 'https://womanwho.co.uk/event/amplify-growth-summit-2027/',
      priceLabel: 'Free',
      image:
        'https://womanwho.co.uk/wp-content/uploads/2026/11/Sandra-Garlick-Hosts-the-Amplify-Growth-Summit.png',
      description:
        'Woman Who Amplify Growth Summit 2027 — free virtual summit, Monday 11 January 2027, 9:30am–2:30pm GMT, hosted by Sandra Garlick MBE. A future-focused experience to develop personal and business strategy for the year ahead, with women-in-business peers. Book free tickets at womanwho.co.uk. Search for Woman Who Amplify Growth Summit, Sandra Garlick MBE summit or women in business online networking January 2027.',
    },
    {
      title: 'VIP Day Retreat: The Business Edit',
      titleMatch: 'VIP Day Retreat',
      day: '2027-01-20',
      start: '09:30:00',
      end: '16:30:00',
      eventType: 'Masterclass',
      venue: 'The Woburn Hotel',
      addressLine1: '1 George Street',
      city: 'Woburn',
      postcode: 'MK17 9PX',
      bookingUrl: 'https://womanwho.co.uk/event/vip-day-retreat-the-business-edit/',
      priceLabel: '£397',
      image: 'https://womanwho.co.uk/wp-content/uploads/2026/01/VIP-Business-Strategy-Day.png',
      description:
        'Woman Who VIP Day Retreat: The Business Edit with Sandra Garlick MBE. Wednesday 20 January 2027, 9:30am–4:30pm at The Woburn Hotel, 1 George Street, Woburn MK17 9PX. Step away from day-to-day delivery to refine strategy, visibility, speaking and growth decisions in an intimate retreat setting. Tickets £397 via womanwho.co.uk. Search for Woman Who VIP Business Edit, Sandra Garlick Woburn retreat or women in business strategy day.',
    },
    {
      title: 'Woman Who (East Midlands) Launch Event',
      titleMatch: 'Woman Who (East Midlands)',
      day: '2027-01-25',
      start: '09:30:00',
      end: '11:30:00',
      eventType: 'Networking',
      venue: 'Colwick Hall Hotel',
      addressLine1: 'Colwick Park, Racecourse Road',
      city: 'Nottingham',
      postcode: 'NG2 4BH',
      bookingUrl: 'https://womanwho.co.uk/event/woman-who-east-midlands-launch-event/',
      priceLabel: '',
      image:
        'https://womanwho.co.uk/wp-content/uploads/2026/11/Woman-Who-East-Midlands-Launch-Event.png',
      description:
        'Woman Who East Midlands Launch — Monday 25 January 2027, 9:30–11:30am at Colwick Hall Hotel, Colwick Park, Racecourse Road, Nottingham NG2 4BH. Meet women in business from across the East Midlands, hear the 2027 awards and networking plans, and find out how to get involved. Book via womanwho.co.uk. Search for Woman Who East Midlands launch, Colwick Hall women networking or Woman Who Nottingham.',
    },
    {
      title: 'The Business Catalyst Experience',
      titleMatch: 'Business Catalyst Experience',
      day: '2027-01-29',
      start: '09:30:00',
      end: '16:30:00',
      eventType: 'Workshop',
      venue: 'National Conference Centre',
      addressLine1: 'Coventry Road',
      city: 'Solihull',
      postcode: 'B92 0EJ',
      bookingUrl: 'https://womanwho.co.uk/event/the-business-catalyst-experience/',
      priceLabel: 'From £127',
      image:
        'https://womanwho.co.uk/wp-content/uploads/2026/07/Business-Catalyst-Experience-Event-Poster.png',
      description:
        'Woman Who The Business Catalyst Experience — Friday 29 January 2027, 9:30am–4:30pm at the National Conference Centre, Coventry Road, Solihull B92 0EJ. Interactive growth day with business clinics, mastermind table conversations and purposeful networking so owners leave with practical ideas and new relationships. Tickets from £127 (up to £397). Book at womanwho.co.uk. Search for Woman Who Business Catalyst, Solihull women in business conference or Sandra Garlick Catalyst Experience.',
    },
  ];

  for (const row of rows) {
    await publishOccurrences(
      sb,
      ORGS.womanWho,
      {
        title: row.title,
        titleMatch: row.titleMatch,
        eventType: row.eventType || 'Meeting',
        eventFormat: row.eventFormat || 'In person',
        industries: ['Women only'],
        venue: row.venue,
        addressLine1: row.addressLine1,
        city: row.city,
        postcode: row.postcode,
        bookingUrl: row.bookingUrl,
        priceLabel: row.priceLabel,
        description: row.description,
      },
      [occ(row.day, row.start, row.end)],
      row.image || IMAGES.womanWho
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
  await importWibse(sb);
  await importWokingham(sb);
  await importWomanWho(sb);
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
