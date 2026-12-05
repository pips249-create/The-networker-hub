#!/usr/bin/env node
/**
 * Seed upcoming events for organisers from the directory batch:
 * Cheshire Business Networking, Chester Dinner Club, CILT(UK), CIPS (national).
 *
 * CIPS regional branches currently have no publicly listed upcoming dates
 * (after early Dec 2026). Chiltern Chamber already has listings — skipped.
 * CIBN Connect is membership/weekly online without dated public tickets — skipped.
 *
 * Usage:
 *   node scripts/import-cips-cilt-batch-events.js            # dry-run
 *   node scripts/import-cips-cilt-batch-events.js --apply    # write
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { createEvent, createEventsForOccurrences, resolveSeriesGroupId } =
  require('../api/_lib/supabase-organiser-events');
const { deriveLocationFields, resolveRegionSlug, parseOutcode } = require('../api/_lib/uk-outcode');
const { geocodeUkPostcode } = require('../api/_lib/postcode-geocode');
const { eventImageDbValue } = require('../api/_lib/event-image');
const {
  CHECKOUT_LINK_OUT,
  normalizeExternalBookingUrl,
  normalizeExternalPriceLabel,
} = require('../api/_lib/connected-booking-util');
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'cips-cilt-batch';

const ORGS = {
  cbn: '94c86515-0218-42d5-9a55-b43e568ece5f',
  chesterDinner: '49baf4ba-e450-46ba-9420-aff07f0e0c4a',
  cilt: 'f3540b3e-61bd-4b97-a937-babf27e87024',
  cips: 'bca090ca-7844-4f70-926b-05f67660db80',
};

const CBN_IMG =
  'https://cheshirebusinessnetworking.co.uk/wp-content/uploads/2026/03/cheshire-business-networking-group-1280x500px-v4.jpg';
const CDC_IMG = 'https://chesterdinnerclub.com/wp-content/uploads/2025/12/CDC-ARTEZZAN-50-1024x683.webp';
const CDC_LOGO = 'https://chesterdinnerclub.com/wp-content/uploads/2025/12/chester_dcn_logo.avif';
const CILT_WAREHOUSE =
  'https://res.cloudinary.com/ciltproduction/image/upload/cilt/media/ahvpuz5h/shutterstock_2479150763.jpg';
const CILT_WOMEN =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1198900124%2F2519708817241%2F1%2Foriginal.20261130-094344?auto=format%2Ccompress&q=75&sharp=10&s=8e40f072f49f78271a5aa0c23f6a8c4f';
const CILT_TM =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1198526731%2F2009264843313%2F1%2Foriginal.20261123-121424?auto=format%2Ccompress&q=75&sharp=10&s=9214c36107f0eeec42d06852b95e655a';
const CILT_BANNER =
  'https://res.cloudinary.com/ciltproduction/image/upload/cilt/media/zqdhgqba/20250925cilt-084.jpg';
const CIPS_LOGO =
  'https://images4.cmp.optimizely.com/assets/cips_logo_short_blue_rgb-w129px.png/Zz1jMTAwZjIyMmJlMzIxMWYwYjBiZGJhZWE5YmQ2OWM1Zg==';

/** @type {Array<Record<string, string>>} */
const EVENTS = [
  // —— Cheshire Business Networking (Team Chester, every other Thursday) ——
  ...[
    ['2026-12-10', '2026-12-10'],
    ['2027-01-07', '2027-01-07'],
    ['2027-01-21', '2027-01-21'],
    ['2027-02-04', '2027-02-04'],
    ['2027-02-18', '2027-02-18'],
    ['2027-03-04', '2027-03-04'],
  ].map(([d]) => ({
    organiserKey: 'cbn',
    title: 'Team Chester Networking',
    titleMatch: 'Team Chester Networking',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: `${d}T10:00:00`,
    endDate: `${d}T12:00:00`,
    venue: 'The Saughall Arms',
    addressLine1: 'Church Road, Saughall',
    city: 'Chester',
    postcode: 'CH1 6AF',
    description:
      'Cheshire Business Networking – Team Chester. Informal morning networking for local business owners and professionals at The Saughall Arms, Saughall.\n\nMeetings run every other Thursday, 10am–12pm. One seat per profession. Guests are welcome — contact the team to confirm the next meeting date and book your place.\n\nFounded by Leon Broster to help Cheshire entrepreneurs build lasting relationships and unlock referrals.',
    priceNote: 'Guest visits — enquire (typically free first visit)',
    priceLabel: 'Free / enquire',
    bookingUrl: 'https://cheshirebusinessnetworking.co.uk/team-chester/',
    imageUrl: CBN_IMG,
    sourceId: `${SOURCE_PREFIX}:cbn-chester:${d}`,
  })),

  // —— Chester Dinner Club 2027 ——
  {
    organiserKey: 'chesterDinner',
    title: 'Chester Dinner Club – Upstairs at the Grill',
    titleMatch: 'Chester Dinner Club – Upstairs at the Grill',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-13T13:30:00',
    endDate: '2027-01-13T17:00:00',
    venue: 'Upstairs at the Grill',
    addressLine1: '70 Watergate Street',
    city: 'Chester',
    postcode: 'CH1 2LA',
    description:
      'Chester Dinner Club afternoon gathering at Upstairs at the Grill — curated networking over lunch for Chester’s business community.\n\nLimited seats. A contribution from memberships and tickets supports the club’s Charity of the Year. Enquire via hello@dinnerclubnetwork.com or the Chester Dinner Club site to book.',
    priceNote: 'Ticketed dinners historically from ~£75 — confirm when booking',
    priceLabel: 'From £75',
    bookingUrl: 'https://chesterdinnerclub.com/',
    imageUrl: CDC_IMG || CDC_LOGO,
    sourceId: `${SOURCE_PREFIX}:cdc-upstairs:2027-01-13`,
  },
  {
    organiserKey: 'chesterDinner',
    title: 'Chester Dinner Club – March Dinner',
    titleMatch: 'Chester Dinner Club – March Dinner',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-03-04T17:30:00',
    endDate: '2027-03-04T21:00:00',
    venue: 'Venue TBC',
    city: 'Chester',
    postcode: 'CH1 2LA',
    description:
      'Chester Dinner Club evening networking dinner (venue to be confirmed). Designed for meaningful connections over a curated meal with Chester business owners and senior professionals.\n\nLimited seats. Book early via the Dinner Club Network / hello@dinnerclubnetwork.com.',
    priceNote: 'Ticketed — confirm price when booking',
    priceLabel: 'From £75',
    bookingUrl: 'https://chesterdinnerclub.com/',
    imageUrl: CDC_IMG,
    sourceId: `${SOURCE_PREFIX}:cdc-march:2027-03-04`,
  },
  {
    organiserKey: 'chesterDinner',
    title: 'Chester Dinner Club – Chefs Table',
    titleMatch: 'Chester Dinner Club – Chefs Table',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-04-28T13:30:00',
    endDate: '2027-04-28T17:00:00',
    venue: 'Chefs Table (Chester)',
    city: 'Chester',
    postcode: 'CH1 1RU',
    description:
      'Chester Dinner Club Chefs Table afternoon — networking over a special dining experience for the Chester business community.\n\nLimited seats. Enquire via hello@dinnerclubnetwork.com or chesterdinnerclub.com.',
    priceNote: 'Ticketed — confirm price when booking',
    priceLabel: 'From £75',
    bookingUrl: 'https://chesterdinnerclub.com/',
    imageUrl: CDC_IMG,
    sourceId: `${SOURCE_PREFIX}:cdc-chefs:2027-04-28`,
  },
  {
    organiserKey: 'chesterDinner',
    title: 'Chester Dinner Club – Ivy Brassie',
    titleMatch: 'Chester Dinner Club – Ivy Brassie',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-06-17T17:30:00',
    endDate: '2027-06-17T21:00:00',
    venue: 'Ivy Brassie',
    city: 'Chester',
    postcode: 'CH1 2LA',
    description:
      'Chester Dinner Club evening at Ivy Brassie — curated dinner networking for Chester’s business community.\n\nLimited seats. Book via chesterdinnerclub.com or hello@dinnerclubnetwork.com.',
    priceNote: 'Ticketed — confirm price when booking',
    priceLabel: 'From £75',
    bookingUrl: 'https://chesterdinnerclub.com/',
    imageUrl: CDC_IMG,
    sourceId: `${SOURCE_PREFIX}:cdc-ivy:2027-06-17`,
  },
  {
    organiserKey: 'chesterDinner',
    title: 'Chester Dinner Club – The Reserve (Chester Zoo)',
    titleMatch: 'Chester Dinner Club – The Reserve',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-09-08T13:30:00',
    endDate: '2027-09-08T17:00:00',
    venue: 'The Reserve at Chester Zoo',
    addressLine1: 'Chester Zoo',
    city: 'Chester',
    postcode: 'CH2 1EU',
    description:
      'Chester Dinner Club afternoon at The Reserve, Chester Zoo — a standout venue for curated business networking over lunch.\n\nLimited seats. Book via chesterdinnerclub.com or hello@dinnerclubnetwork.com.',
    priceNote: 'Ticketed — confirm price when booking',
    priceLabel: 'From £75',
    bookingUrl: 'https://chesterdinnerclub.com/',
    imageUrl: CDC_IMG,
    sourceId: `${SOURCE_PREFIX}:cdc-reserve:2027-09-08`,
  },

  // —— CILT(UK) ——
  {
    organiserKey: 'cilt',
    title: 'CILT (UK) Backstage at the Birmingham Rep',
    titleMatch: 'Backstage at the Birmingham Rep',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2026-12-07T14:00:00',
    endDate: '2026-12-07T15:30:00',
    venue: 'Birmingham Repertory Theatre',
    addressLine1: '6 Centenary Square',
    city: 'Birmingham',
    postcode: 'B1 2EP',
    description:
      'Chartered Institute of Logistics and Transport (UK) guided backstage tour of operations, spaces and processes at the Birmingham Repertory Theatre.\n\nVery limited numbers. Book via the CILT events calendar (members often receive discounted or free entry to community events).',
    priceNote: 'Members often free/discounted — book via CILT',
    priceLabel: 'Free for members',
    bookingUrl: 'https://ciltuk.org.uk/community-events/all-events/cilt-uk-backstage-at-the-birmingham-rep/',
    imageUrl: CILT_BANNER,
    sourceId: `${SOURCE_PREFIX}:cilt-birmingham-rep:2026-12-07`,
  },
  {
    organiserKey: 'cilt',
    title: 'Smarter warehousing and inventory control',
    titleMatch: 'Smarter warehousing and inventory control',
    eventType: 'Webinar',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2026-12-08T13:00:00',
    endDate: '2026-12-08T14:00:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description:
      'CILT(UK) online session with Angie Milne, Head of Materials Management and Warehousing at ASCO: smarter warehousing and inventory control to cut costs and improve readiness.\n\nCovering root causes of stock-outs and excess stock, processes before technology investment, warehouse optimisation techniques, and measures that show materials are ready when needed.',
    priceNote: 'Members often free/discounted — book via CILT',
    priceLabel: 'Free for members',
    bookingUrl:
      'https://ciltuk.org.uk/community-events/all-events/smarter-warehousing-and-inventory-control-cut-costs-and-improve-readiness/',
    imageUrl: CILT_WAREHOUSE,
    sourceId: `${SOURCE_PREFIX}:cilt-warehousing:2026-12-08`,
  },
  {
    organiserKey: 'cilt',
    title: 'CILT(UK) Member Benefits Webinar',
    titleMatch: 'Member Benefits Webinar',
    eventType: 'Webinar',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2026-12-15T12:00:00',
    endDate: '2026-12-15T13:00:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description:
      'CILT(UK) Membership Representation Group webinar on getting more from membership — benefits, forums, regions and nations, CPD and progression, and how the MRG represents members.\n\nHosted by Ian Kirkpatrick FCILT. Open to new and long-standing members.',
    priceNote: 'Free for members',
    priceLabel: 'Free',
    bookingUrl: 'https://ciltuk.org.uk/community-events/all-events/cilt-uk-member-benefits-webinar-hosted-by-mrg-3/',
    imageUrl: CILT_BANNER,
    sourceId: `${SOURCE_PREFIX}:cilt-member-benefits:2026-12-15`,
  },
  {
    organiserKey: 'cilt',
    title: 'Women in Supply Chain and Transport',
    titleMatch: 'Women in Supply Chain and Transport',
    eventType: 'Conference',
    attendanceMode: 'tickets',
    date: '2027-03-04T08:30:00',
    endDate: '2027-03-04T17:00:00',
    venue: 'GXO Logistics',
    addressLine1: 'Curver Way',
    city: 'Corby',
    postcode: 'NN17 5XN',
    description:
      'CILT(UK) Women in Supply Chain & Transport — From Insight to Action. A full day at GXO Distribution Centre, Corby, with senior leaders, interactive leadership labs, future-skills sessions and networking.\n\nFor women at any career stage in supply chain, transport and logistics, plus allies and employers. Places limited.',
    priceNote: 'Members £60 · Non-members £120 · Non-member + Affiliate £228',
    priceLabel: 'From £60',
    bookingUrl: 'https://www.eventbrite.co.uk/e/ciltuk-women-in-supply-chain-and-transport-tickets-2003507599162',
    imageUrl: CILT_WOMEN,
    sourceId: `${SOURCE_PREFIX}:cilt-women-sc:2027-03-04`,
  },
  {
    organiserKey: 'cilt',
    title: 'Transport Managers Conference 2027',
    titleMatch: 'Transport Managers Conference',
    eventType: 'Conference',
    attendanceMode: 'tickets',
    date: '2027-03-11T08:00:00',
    endDate: '2027-03-11T16:00:00',
    venue: 'Newark Showground',
    addressLine1: 'Lincoln Road',
    city: 'Newark-on-Trent',
    postcode: 'NG24 2NY',
    description:
      'CILT(UK) Transport Managers Conference 2027 — “Compliance: It’s Easy Until It Goes Wrong.” Interactive fireside conference following a serious transport incident from emergency call to Traffic Commissioner hearing.\n\nFor transport managers, compliance specialists, learning providers and TMCPC students. Newark Showground.',
    priceNote: 'Ticketed via Eventbrite (2026 was ~£55 incl. refreshments)',
    priceLabel: 'See Eventbrite',
    bookingUrl: 'https://www.eventbrite.co.uk/e/ciltuk-transport-managers-conference-tickets-2004371885265',
    imageUrl: CILT_TM,
    sourceId: `${SOURCE_PREFIX}:cilt-tm-conference:2027-03-11`,
  },

  // —— CIPS national training (UK) ——
  {
    organiserKey: 'cips',
    title: 'Introduction to AI in Procurement',
    titleMatch: 'Introduction to AI in Procurement',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    date: '2027-01-11T09:00:00',
    endDate: '2027-01-12T17:00:00',
    venue: 'CIPS UK training (see booking)',
    city: 'United Kingdom',
    postcode: '',
    description:
      'CIPS two-day Introduction to AI in Procurement (UK). Practical skills training for procurement professionals exploring how AI can support sourcing, decision-making and operations.\n\nBook via the CIPS procurement training catalogue.',
    priceNote: '£625',
    priceLabel: '£625',
    bookingUrl: 'https://www.cips.org/procurement-training/introduction-to-ai-in-procurement-168452',
    imageUrl: CIPS_LOGO,
    sourceId: `${SOURCE_PREFIX}:cips-intro-ai:2027-01-11`,
  },
  {
    organiserKey: 'cips',
    title: 'Supplier Relationship Management',
    titleMatch: 'Supplier Relationship Management',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    date: '2027-01-19T09:00:00',
    endDate: '2027-01-19T17:00:00',
    venue: 'CIPS UK training (see booking)',
    city: 'United Kingdom',
    postcode: '',
    description:
      'CIPS Supplier Relationship Management training (UK) — build capability to manage strategic suppliers, improve collaboration and drive value through the relationship lifecycle.\n\nBook via CIPS procurement training.',
    priceNote: 'From £315',
    priceLabel: 'From £315',
    bookingUrl: 'https://www.cips.org/procurement-training/supplier-relationship-management-652871',
    imageUrl: CIPS_LOGO,
    sourceId: `${SOURCE_PREFIX}:cips-srm:2027-01-19`,
  },
  {
    organiserKey: 'cips',
    title: 'Sustainable Procurement',
    titleMatch: 'Sustainable Procurement',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    date: '2027-01-20T09:00:00',
    endDate: '2027-01-21T17:00:00',
    venue: 'CIPS UK training (see booking)',
    city: 'United Kingdom',
    postcode: '',
    description:
      'CIPS Sustainable Procurement training (UK), 20–21 January 2027. Practical workshop for procurement professionals embedding sustainability into sourcing and supply decisions.\n\nBook via the CIPS procurement training catalogue.',
    priceNote: '£625',
    priceLabel: '£625',
    bookingUrl: 'https://www.cips.org/procurement-training/sustainable-procurement-869325',
    imageUrl: CIPS_LOGO,
    sourceId: `${SOURCE_PREFIX}:cips-sustainable:2027-01-20`,
  },
  {
    organiserKey: 'cips',
    title: 'Modern Slavery Awareness',
    titleMatch: 'Modern Slavery Awareness',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    date: '2027-02-23T09:00:00',
    endDate: '2027-02-23T17:00:00',
    venue: 'CIPS UK training (see booking)',
    city: 'United Kingdom',
    postcode: '',
    description:
      'CIPS Modern Slavery Awareness training (UK). Helps procurement teams recognise risks and strengthen due diligence across supply chains.\n\nBook via CIPS procurement training.',
    priceNote: '£315',
    priceLabel: '£315',
    bookingUrl: 'https://www.cips.org/procurement-training/modern-slavery-awareness-889394',
    imageUrl: CIPS_LOGO,
    sourceId: `${SOURCE_PREFIX}:cips-modern-slavery:2027-02-23`,
  },
  {
    organiserKey: 'cips',
    title: 'Technology IT Procurement Foundations',
    titleMatch: 'Technology IT Procurement Foundations',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    date: '2027-03-04T09:00:00',
    endDate: '2027-03-05T17:00:00',
    venue: 'CIPS UK training (see booking)',
    city: 'United Kingdom',
    postcode: '',
    description:
      'CIPS Technology / IT Procurement Foundations (UK), 4–5 March 2027. Two-day foundations course for professionals buying technology and IT services.\n\nBook via CIPS procurement training.',
    priceNote: '£625',
    priceLabel: '£625',
    bookingUrl: 'https://www.cips.org/procurement-training/technology-it-procurement-foundations-501832',
    imageUrl: CIPS_LOGO,
    sourceId: `${SOURCE_PREFIX}:cips-it-foundations:2027-03-04`,
  },
  {
    organiserKey: 'cips',
    title: 'Effective Negotiation',
    titleMatch: 'Effective Negotiation',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    date: '2027-05-11T09:00:00',
    endDate: '2027-05-12T17:00:00',
    venue: 'CIPS UK training (see booking)',
    city: 'United Kingdom',
    postcode: '',
    description:
      'CIPS Effective Negotiation training (UK), 11–12 May 2027. Two-day workshop to strengthen negotiation preparation, stakeholder management and commercial outcomes.\n\nBook via CIPS procurement training.',
    priceNote: '£625',
    priceLabel: '£625',
    bookingUrl: 'https://www.cips.org/procurement-training/effective-negotiation-403383',
    imageUrl: CIPS_LOGO,
    sourceId: `${SOURCE_PREFIX}:cips-negotiation:2027-05-11`,
  },
  {
    organiserKey: 'cips',
    title: 'Masterclass in UK Public Procurement',
    titleMatch: 'Masterclass in UK Public Procurement',
    eventType: 'Masterclass',
    attendanceMode: 'tickets',
    date: '2027-05-26T09:00:00',
    endDate: '2027-05-27T17:00:00',
    venue: 'CIPS UK training (see booking)',
    city: 'United Kingdom',
    postcode: '',
    description:
      'CIPS Masterclass in UK Public Procurement, 26–27 May 2027. Advanced masterclass for professionals working with UK public procurement rules and practice.\n\nBook via CIPS procurement training.',
    priceNote: '£625',
    priceLabel: '£625',
    bookingUrl: 'https://www.cips.org/procurement-training/masterclass-in-uk-public-procurement-702689',
    imageUrl: CIPS_LOGO,
    sourceId: `${SOURCE_PREFIX}:cips-public-procurement:2027-05-26`,
  },
  {
    organiserKey: 'cips',
    title: 'AI Strategy for Procurement',
    titleMatch: 'AI Strategy for Procurement',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    date: '2027-06-28T09:00:00',
    endDate: '2027-06-28T17:00:00',
    venue: 'CIPS UK training (see booking)',
    city: 'United Kingdom',
    postcode: '',
    description:
      'CIPS AI Strategy for Procurement (UK), 28 June 2027. Focused session on building a practical AI strategy for procurement teams.\n\nBook via CIPS procurement training.',
    priceNote: '£170',
    priceLabel: '£170',
    bookingUrl: 'https://www.cips.org/procurement-training/ai-strategy-for-procurement-35684',
    imageUrl: CIPS_LOGO,
    sourceId: `${SOURCE_PREFIX}:cips-ai-strategy:2027-06-28`,
  },
];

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
    const geo = await geocodeUkPostcode(postcode);
    if (geo) {
      if (geo.latitude != null) lat = geo.latitude;
      if (geo.longitude != null) lng = geo.longitude;
      if (!city && geo.city) city = geo.city;
    }
  }
  if (/^online$/i.test(city) || /zoom/i.test(venue) || /^online$/i.test(spec.eventFormat || '')) {
    return {
      venue: venue || 'Online',
      addressLine1: '',
      city: 'Online',
      postcode: '',
      location: 'Online',
      outcode: '',
      lat: null,
      lng: null,
      regionSlug: 'london',
    };
  }
  if (/united kingdom/i.test(city) && !postcode) {
    return {
      venue: venue || '',
      addressLine1: '',
      city: 'United Kingdom',
      postcode: '',
      location: 'United Kingdom',
      outcode: '',
      lat: null,
      lng: null,
      regionSlug: '',
    };
  }
  const locationLabel = derived.location || city || venue || '';
  const regionSlug =
    resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || '';
  return {
    venue: venue || '',
    addressLine1: addressLine1 || '',
    city: city || '',
    postcode: postcode || '',
    location: locationLabel,
    outcode,
    lat,
    lng,
    regionSlug,
  };
}

async function applyLinkOut(sb, eventId, spec) {
  const url = normalizeExternalBookingUrl(spec.bookingUrl);
  const priceLabel = normalizeExternalPriceLabel(spec.priceLabel || spec.priceNote);
  if (!url || !priceLabel) return;
  const { error } = await sb
    .from('events')
    .update({
      checkout_mode: CHECKOUT_LINK_OUT,
      external_booking_url: url,
      external_price_label: priceLabel,
      ticket_sales_enabled: true,
    })
    .eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
  else console.log(`  · Link Out: ${priceLabel}`);
}

async function publishOne(sb, spec) {
  const organiserId = ORGS[spec.organiserKey];
  if (!organiserId) throw new Error('Unknown organiserKey ' + spec.organiserKey);

  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log(`  · skip (already listed): ${spec.title} (${String(spec.date).slice(0, 10)})`);
    if (APPLY && plan.existingRows[0]) await applyLinkOut(sb, plan.existingRows[0].id, spec);
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec);
  const description = [spec.description, 'Book / details: ' + spec.bookingUrl].filter(Boolean).join('\n\n');
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: spec.eventFormat || 'In person',
    listingStatus: 'published',
    description,
    venue: geo.venue,
    addressLine1: geo.addressLine1,
    city: geo.city,
    postcode: geo.postcode,
    attendanceMode: spec.attendanceMode || 'tickets',
  };
  if (spec.imageUrl) base.photoUrl = spec.imageUrl;

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: [${spec.organiserKey}] ${spec.title} | ${spec.date} | ${geo.city} ${geo.postcode} | ${spec.priceLabel}`
    );
    return null;
  }

  const seriesGroupId =
    plan.seriesGroupId || resolveSeriesGroupId(null, toCreate.length + plan.existingRows.length);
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
    const result = await createEventsForOccurrences(
      { ...base, seriesGroupId },
      toCreate,
      seriesGroupId,
      plan.existingRows[0] ? plan.existingRows[0].id : null
    );
    events = result.events;
  }

  const patch = {
    city: geo.city,
    postcode: geo.postcode || null,
    outcode: geo.outcode || null,
    venue: geo.venue || null,
    address: geo.addressLine1 || null,
    location_label: geo.location || geo.city,
    region_slug: geo.regionSlug || null,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    airtable_id: spec.sourceId,
  };
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;
  if (spec.imageUrl) patch.image_url = eventImageDbValue(spec.imageUrl);
  if (/online/i.test(geo.city) || /online/i.test(spec.eventFormat || '')) {
    patch.meeting_type = 'Online';
    patch.meeting_link = null;
  }

  for (const ev of events) {
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(sb, ev.id, spec);
  }

  console.log(`  · published ${events.length} date(s): ${spec.title}`);
  return events[0];
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  const orgIds = [...new Set(EVENTS.map((e) => ORGS[e.organiserKey]))];
  const { data: orgs, error } = await sb
    .from('organisers')
    .select('id, name, listing_status, email, website')
    .in('id', orgIds);
  if (error) throw new Error(error.message);
  const byId = new Map((orgs || []).map((o) => [o.id, o]));
  for (const id of orgIds) {
    const org = byId.get(id);
    if (!org) {
      console.error('Organiser not found', id);
      process.exit(1);
    }
    console.log(`  · ${org.name} (${org.listing_status})`);
  }

  console.log(
    '\nSkipped / no public upcoming dates found: Chiltern Chamber (already listed), CIBN Connect, and CIPS regional branches on this directory page.\n'
  );

  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }

  console.log(APPLY ? 'Done.' : 'Re-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
