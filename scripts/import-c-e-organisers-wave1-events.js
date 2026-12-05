#!/usr/bin/env node
/**
 * Wave 1: upcoming public events for empty/low C+E organisers with confirmed
 * dated tickets after 4 Dec 2026.
 *
 * Orgs: Cambridge Network, GM Chamber, Connect Yorkshire, Cotswold Networking Bath,
 * EGBA, Dorset Chamber (extra dates not already listed).
 *
 * Usage:
 *   node scripts/import-c-e-organisers-wave1-events.js
 *   node scripts/import-c-e-organisers-wave1-events.js --apply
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
const SOURCE_PREFIX = 'c-e-wave1';

const ORGS = {
  cambridgeNetwork: '9545af31-ed53-40cb-9fee-7fc6d7ee0124',
  gmChamber: '66e01f74-8041-4fa7-b33a-389b7637ffb0',
  connectYorkshire: '530566ac-e4c5-44bb-a17d-b4639c34279e',
  cotswoldBath: '48b62be6-a19f-470e-b8b4-6041ffd704d8',
  egba: '927d093d-bc93-4c97-867a-34a06e094be7',
  dorsetChamber: '4942a019-b2bd-4417-93e1-e0549448fd31',
};

const CN_LOGO = 'https://www.cambridgenetwork.co.uk/sites/default/files/mindfulness_profile_artwork_clean_0.jpg';
const CN_CONNECT =
  'https://www.cambridgenetwork.co.uk/sites/default/files/styles/crop_freeform/public/default_images/cn_default_image.png';
const GM_IMG = 'https://www.gmchamber.co.uk/media/x0epn2lo/gm-chamber-logo.png';
const CY_IMG =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F348041559%2F2978375704%2F1%2Foriginal.20220905-082534?w=940&auto=format%2Ccompress&q=75&sharp=10&s=c4690f76fae70b854120f9966215d274';
const COTSWOLD_IMG = 'https://cotswoldnetworking.co.uk/wp-content/uploads/2024/01/Cotswold-Networking-Logo.png';
const EGBA_IMG = 'https://egba.co.uk/wp-content/uploads/2016/07/LRBG-Logo-Featured-1.jpg';
const DORSET_IMG = 'https://dorsetchamber.co.uk/wp-content/uploads/2023/01/Dorset-Chamber-Logo.png';

/** @type {Array<Record<string, string>>} */
const EVENTS = [
  // —— Cambridge Network ——
  {
    organiserKey: 'cambridgeNetwork',
    title: 'Cambridge Network Connect, Dec 2026',
    titleMatch: 'Cambridge Network Connect, Dec',
    eventType: 'Meeting',
    date: '2026-12-16T15:00:00',
    endDate: '2026-12-16T17:00:00',
    venue: 'Centre for Computing History',
    addressLine1: "Rene Court, Coldham's Road",
    city: 'Cambridge',
    postcode: 'CB1 3EW',
    description:
      'Quarterly Cambridge Network Connect — informal networking over tea and cakes. Short welcome from the CEO, hosts and sponsors; no presentations. Members and current UoC/ARU staff/students free; non-members £30+VAT.',
    priceLabel: 'From Free',
    bookingUrl: 'https://www.cambridgenetwork.co.uk/events/cambridge-network-connect-dec-2026',
    imageUrl: CN_LOGO,
    sourceId: `${SOURCE_PREFIX}:cn-connect:2026-12-16`,
  },
  {
    organiserKey: 'cambridgeNetwork',
    title: 'Transition to Management',
    titleMatch: 'Transition to Management',
    eventType: 'Workshop',
    date: '2027-01-12T09:30:00',
    endDate: '2027-01-13T16:30:00',
    venue: "St John's Innovation Centre",
    addressLine1: 'Cowley Road',
    city: 'Cambridge',
    postcode: 'CB4 0WS',
    description:
      'Cambridge Network two-day Transition to Management course — practical toolkit for new managers. Members receive preferential rates (typically 33% off). Book via Cambridge Network learning.',
    priceLabel: 'See Cambridge Network',
    bookingUrl: 'https://www.cambridgenetwork.co.uk/civicrm/event/list',
    imageUrl: CN_LOGO,
    sourceId: `${SOURCE_PREFIX}:cn-ttm:2027-01-12`,
  },
  {
    organiserKey: 'cambridgeNetwork',
    title: 'AI for Problem Solving – Online Winter School 2027',
    titleMatch: 'AI for Problem Solving',
    eventType: 'Masterclass',
    eventFormat: 'Online',
    date: '2027-01-06T09:00:00',
    endDate: '2027-01-08T17:00:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description:
      'Three-day online winter school with Cambridge Centre for Data-Driven Discovery — unsupervised ML, LLMs and agentic systems with hands-on labs. Fees £90–£650 by sector. Register and pay by 21 Dec 2026.',
    priceLabel: 'From £90',
    bookingUrl: 'https://www.cambridgenetwork.co.uk/events/ai-problem-solving-online-winter-school-2027',
    imageUrl: CN_LOGO,
    sourceId: `${SOURCE_PREFIX}:cn-ai-winter:2027-01-06`,
  },
  {
    organiserKey: 'cambridgeNetwork',
    title: 'Mindfulness at Work: Practical Tools for Stress Management, Focus and Resilience',
    titleMatch: 'Mindfulness at Work',
    eventType: 'Workshop',
    eventFormat: 'Online',
    date: '2027-01-30T10:00:00',
    endDate: '2027-01-30T11:30:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description:
      'Interactive online mindfulness workshop for Cambridge Network members and professionals — stress awareness, attention and resilience tools. No prior experience needed. Book via Cambridge Network.',
    priceLabel: 'See Cambridge Network',
    bookingUrl:
      'https://www.cambridgenetwork.co.uk/events/mindfulness-work-practical-tools-stress-management-focus-and-resilience',
    imageUrl: CN_LOGO,
    sourceId: `${SOURCE_PREFIX}:cn-mindfulness:2027-01-30`,
  },

  // —— GM Chamber ——
  {
    organiserKey: 'gmChamber',
    title: 'Networking Central – Manchester – December 2026',
    titleMatch: 'Networking Central – Manchester – December',
    eventType: 'Meeting',
    date: '2026-12-09T14:00:00',
    endDate: '2026-12-09T16:00:00',
    venue: 'Junction, Manchester Central Convention Centre',
    addressLine1: 'Windmill Street',
    city: 'Manchester',
    postcode: 'M2 3GX',
    description:
      'GM Chamber Networking Central festive networking with Christmas quiz. Members free; non-members £22. Refreshments served.',
    priceLabel: 'From Free',
    bookingUrl: 'https://www.gmchamber.co.uk/events/networking-central-manchester-december-2026',
    imageUrl: GM_IMG,
    sourceId: `${SOURCE_PREFIX}:gm-central:2026-12-09`,
  },
  {
    organiserKey: 'gmChamber',
    title: 'Greater Manchester Business Index – December',
    titleMatch: 'Greater Manchester Business Index – December',
    eventType: 'Seminar',
    date: '2026-12-16T08:30:00',
    endDate: '2026-12-16T10:30:00',
    venue: 'KPMG',
    addressLine1: "1 St Peter's Square",
    city: 'Manchester',
    postcode: 'M2 3AE',
    description:
      'Quarterly Greater Manchester Business Index briefing with GM Chamber and The Growth Company — data, panel and Q&A to plan for 2027. Book via GM Chamber.',
    priceLabel: 'See GM Chamber',
    bookingUrl: 'https://www.gmchamber.co.uk/events/greater-manchester-business-index-december',
    imageUrl: GM_IMG,
    sourceId: `${SOURCE_PREFIX}:gm-index:2026-12-16`,
  },
  {
    organiserKey: 'gmChamber',
    title: 'Networking North – Bury',
    titleMatch: 'Networking North – Bury',
    eventType: 'Meeting',
    date: '2027-01-27T08:30:00',
    endDate: '2027-01-27T11:00:00',
    venue: 'Village Hotel Bury',
    addressLine1: 'Waterfold Business Park, Rochdale Road',
    city: 'Bury',
    postcode: 'BL9 7BQ',
    description:
      'GM Chamber Networking North at Village Hotel Bury — connections across Oldham, Rochdale, Bury and beyond. Members free; non-members £22.',
    priceLabel: 'From Free',
    bookingUrl: 'https://www.gmchamber.co.uk/events/networking-north-bury-january',
    imageUrl: GM_IMG,
    sourceId: `${SOURCE_PREFIX}:gm-north:2027-01-27`,
  },
  {
    organiserKey: 'gmChamber',
    title: 'Networking South – Trafford – February',
    titleMatch: 'Networking South – Trafford',
    eventType: 'Meeting',
    date: '2027-02-03T08:30:00',
    endDate: '2027-02-03T11:00:00',
    venue: 'See GM Chamber booking page',
    city: 'Trafford',
    postcode: 'M17 8PL',
    description:
      'GM Chamber Networking South – Trafford morning networking. Members free; non-members typically £22. Confirm venue on the Chamber events page when booking.',
    priceLabel: 'From Free',
    bookingUrl: 'https://www.gmchamber.co.uk/events',
    imageUrl: GM_IMG,
    sourceId: `${SOURCE_PREFIX}:gm-south:2027-02-03`,
  },
  {
    organiserKey: 'gmChamber',
    title: 'Networking Central – Salford – February',
    titleMatch: 'Networking Central – Salford',
    eventType: 'Meeting',
    date: '2027-02-09T08:30:00',
    endDate: '2027-02-09T11:00:00',
    venue: 'See GM Chamber booking page',
    city: 'Salford',
    postcode: 'M3 5EQ',
    description:
      'GM Chamber Networking Central – Salford morning networking. Members free; non-members typically £22. Book via GM Chamber events.',
    priceLabel: 'From Free',
    bookingUrl: 'https://www.gmchamber.co.uk/events',
    imageUrl: GM_IMG,
    sourceId: `${SOURCE_PREFIX}:gm-salford:2027-02-09`,
  },

  // —— Connect Yorkshire ——
  {
    organiserKey: 'connectYorkshire',
    title: 'Connect Yorkshire Xmas social',
    titleMatch: 'Connect Yorkshire Xmas social',
    eventType: 'Meeting',
    date: '2026-12-17T16:30:00',
    endDate: '2026-12-17T21:00:00',
    venue: 'McLaren Leeds',
    addressLine1: '2 Aire Valley Drive, Temple Green',
    city: 'Leeds',
    postcode: 'LS9 0AA',
    description:
      'Connect Yorkshire winter social at McLaren Leeds — drinks, canapés and a short talk from Mark Ballance (Parks Motor Group). Toy collection for Yorkshire Children\'s Charity. Professional-services sectors excluded (partner exclusivity).',
    priceLabel: 'Free',
    bookingUrl: 'https://www.eventbrite.co.uk/e/connect-yorkshire-xmas-social-tickets-2003058850944',
    imageUrl: CY_IMG,
    sourceId: `${SOURCE_PREFIX}:cy-xmas:2026-12-17`,
  },
  {
    organiserKey: 'connectYorkshire',
    title: 'Connect Yorkshire PULSE',
    titleMatch: 'Connect Yorkshire PULSE',
    eventType: 'Meeting',
    date: '2027-01-12T09:30:00',
    endDate: '2027-01-12T11:30:00',
    venue: 'Bowcliffe Hall',
    addressLine1: 'Bramham',
    city: 'Wetherby',
    postcode: 'LS23 6LP',
    description:
      'Connect Yorkshire PULSE — share AI tools, techniques and learnings with EIRs and members at Bowcliffe Hall. Professional-services sectors excluded.',
    priceLabel: 'Free',
    bookingUrl: 'https://www.eventbrite.co.uk/e/connect-yorkshire-pulse-tickets-2004475301586',
    imageUrl: CY_IMG,
    sourceId: `${SOURCE_PREFIX}:cy-pulse:2027-01-12`,
  },
  {
    organiserKey: 'connectYorkshire',
    title: 'Find your C.U.R.E – The 4 reasons people buy from businesses',
    titleMatch: 'Find your C.U.R.E',
    eventType: 'Masterclass',
    date: '2027-01-15T09:30:00',
    endDate: '2027-01-15T11:30:00',
    venue: 'Bowcliffe Hall',
    addressLine1: 'Bramham',
    city: 'Wetherby',
    postcode: 'LS23 6LP',
    description:
      'Connect Yorkshire masterclass on the four reasons people buy (C.U.R.E) at Bowcliffe Hall. Book via Eventbrite.',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/find-your-cure-the-4-reasons-people-buy-from-businesses-tickets-2003396806779',
    imageUrl: CY_IMG,
    sourceId: `${SOURCE_PREFIX}:cy-cure:2027-01-15`,
  },
  {
    organiserKey: 'connectYorkshire',
    title: "Building a Business That Doesn't Depend on You",
    titleMatch: "Building a Business That Doesn't Depend on You",
    eventType: 'Masterclass',
    date: '2027-01-28T09:30:00',
    endDate: '2027-01-28T11:30:00',
    venue: 'Rathbones',
    addressLine1: '3 Wellington Place',
    city: 'Leeds',
    postcode: 'LS1 4AP',
    description:
      'CY masterclass panel on succession, wealth extraction, estate planning and stepping back — Phil Harris with Dean Hartley, David Shorrock and Stephanie Parish. Professional-services sectors excluded.',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/building-a-business-that-doesnt-depend-on-you-tickets-2005505135848',
    imageUrl: CY_IMG,
    sourceId: `${SOURCE_PREFIX}:cy-depend:2027-01-28`,
  },
  {
    organiserKey: 'connectYorkshire',
    title: 'Inside a Breach: A Real Case, a Live Scenario, Four Experts',
    titleMatch: 'Inside a Breach',
    eventType: 'Masterclass',
    date: '2027-02-02T09:30:00',
    endDate: '2027-02-02T11:30:00',
    venue: 'Bowcliffe Hall',
    addressLine1: 'Bramham',
    city: 'Wetherby',
    postcode: 'LS23 6LP',
    description:
      'Connect Yorkshire cyber masterclass — real breach case, live scenario and four experts at Bowcliffe Hall. Book via Eventbrite.',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/inside-a-breach-a-real-case-a-live-scenario-four-experts-tickets-2005505803846',
    imageUrl: CY_IMG,
    sourceId: `${SOURCE_PREFIX}:cy-breach:2027-02-02`,
  },
  {
    organiserKey: 'connectYorkshire',
    title: 'Trigger Happy',
    titleMatch: 'Trigger Happy',
    eventType: 'Masterclass',
    date: '2027-02-05T09:30:00',
    endDate: '2027-02-05T11:30:00',
    venue: 'Bowcliffe Hall',
    addressLine1: 'Bramham',
    city: 'Wetherby',
    postcode: 'LS23 6LP',
    description:
      'Connect Yorkshire Trigger Happy session at Bowcliffe Hall. Book via Eventbrite.',
    priceLabel: 'Free',
    bookingUrl: 'https://www.eventbrite.co.uk/e/trigger-happy-tickets-2003403915040',
    imageUrl: CY_IMG,
    sourceId: `${SOURCE_PREFIX}:cy-trigger:2027-02-05`,
  },

  // —— Cotswold Networking Bath ——
  {
    organiserKey: 'cotswoldBath',
    title: 'Cotswold Networking Bath Central – December 2026',
    titleMatch: 'Cotswold Networking Bath Central – December',
    eventType: 'Meeting',
    date: '2026-12-15T19:00:00',
    endDate: '2026-12-15T21:30:00',
    venue: "House of St John's",
    addressLine1: '1 Queen Square',
    city: 'Bath',
    postcode: 'BA1 2HA',
    description:
      'Cotswold Networking Bath Central evening meetup at House of St John’s. Members PAYG £30; non-members £36.',
    priceLabel: 'From £30',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/cotswold-networking-bath-central-december-2026-tickets-1994595552992',
    imageUrl: COTSWOLD_IMG,
    sourceId: `${SOURCE_PREFIX}:cotswold-bath:2026-12-15`,
  },
  {
    organiserKey: 'cotswoldBath',
    title: 'Cotswold Networking Bath – January 2027',
    titleMatch: 'Cotswold Networking Bath – January',
    eventType: 'Meeting',
    date: '2027-01-19T19:00:00',
    endDate: '2027-01-19T21:30:00',
    venue: "House of St John's",
    addressLine1: '1 Queen Square',
    city: 'Bath',
    postcode: 'BA1 2HA',
    description:
      'Cotswold Networking Bath meetup at House of St John’s. Bath members free; PAYG £30; non-members £36.',
    priceLabel: 'From Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/cotswold-networking-bath-january-2027-tickets-1996164638168',
    imageUrl: COTSWOLD_IMG,
    sourceId: `${SOURCE_PREFIX}:cotswold-bath:2027-01-19`,
  },
  {
    organiserKey: 'cotswoldBath',
    title: 'Cotswold Networking Bath – February 2027',
    titleMatch: 'Cotswold Networking Bath – February',
    eventType: 'Meeting',
    date: '2027-02-23T19:00:00',
    endDate: '2027-02-23T21:30:00',
    venue: "House of St John's",
    addressLine1: '1 Queen Square',
    city: 'Bath',
    postcode: 'BA1 2HA',
    description:
      'Cotswold Networking Bath February meetup at House of St John’s. Book via Eventbrite.',
    priceLabel: 'From £30',
    bookingUrl: 'https://www.eventbrite.co.uk/e/2004590438965',
    imageUrl: COTSWOLD_IMG,
    sourceId: `${SOURCE_PREFIX}:cotswold-bath:2027-02-23`,
  },

  // —— EGBA ——
  {
    organiserKey: 'egba',
    title: 'EGBA Christmas drinks – London Road Bar & Grill',
    titleMatch: 'EGBA Christmas drinks',
    eventType: 'Meeting',
    date: '2026-12-08T18:00:00',
    endDate: '2026-12-08T20:00:00',
    venue: 'London Road Bar & Grill',
    addressLine1: '60-62 London Road',
    city: 'East Grinstead',
    postcode: 'RH19 1AB',
    description:
      'East Grinstead Business Association festive drinks and nibbles at London Road Bar & Grill. Email fiona@egba.co.uk or book via the EGBA event page.',
    priceLabel: 'Free',
    bookingUrl:
      'https://egba.co.uk/event-list/join-us-at-london-rd-bar-grill-for-christmas-drinks/',
    imageUrl: EGBA_IMG,
    sourceId: `${SOURCE_PREFIX}:egba-xmas:2026-12-08`,
  },
  {
    organiserKey: 'egba',
    title: 'EGBA Member Networking at The Atrium',
    titleMatch: 'EGBA Member Networking at The Atrium',
    eventType: 'Meeting',
    date: '2027-01-28T18:00:00',
    endDate: '2027-01-28T20:00:00',
    venue: 'The Atrium',
    addressLine1: 'King Street',
    city: 'East Grinstead',
    postcode: 'RH19 3DJ',
    description:
      'EGBA monthly networking at the refurbished Atrium Cinema, East Grinstead. Details on the EGBA events page.',
    priceLabel: 'Free',
    bookingUrl: 'https://egba.co.uk/event-list/egba-member-networking-at-the-atrium/',
    imageUrl: EGBA_IMG,
    sourceId: `${SOURCE_PREFIX}:egba-atrium:2027-01-28`,
  },
  {
    organiserKey: 'egba',
    title: 'EGBA Annual General Meeting at Chartham Park',
    titleMatch: 'EGBA Annual General Meeting',
    eventType: 'Meeting',
    date: '2027-02-25T18:00:00',
    endDate: '2027-02-25T20:00:00',
    venue: 'Chartham Park Golf & Country Club',
    addressLine1: 'Lingfield Road',
    city: 'East Grinstead',
    postcode: 'RH19 2JT',
    description:
      'EGBA AGM at Chartham Park — review of 2026 and priorities for 2027. Free for members and guests.',
    priceLabel: 'Free',
    bookingUrl: 'https://egba.co.uk/event-list/annual-general-meeting-at-chartham-park/',
    imageUrl: EGBA_IMG,
    sourceId: `${SOURCE_PREFIX}:egba-agm:2027-02-25`,
  },

  // —— Dorset Chamber (extras beyond existing Christmas / BreakfAIst / Museum) ——
  {
    organiserKey: 'dorsetChamber',
    title: 'Dorset Chamber Annual General Meeting 2026',
    titleMatch: 'Annual General Meeting 2026',
    eventType: 'Meeting',
    date: '2026-12-11T10:00:00',
    endDate: '2026-12-11T11:30:00',
    venue: 'See Dorset Chamber booking',
    city: 'Dorset',
    postcode: 'BH15 1AU',
    description:
      'Dorset Chamber AGM 2026 — same day as the Christmas Lunch. Confirm time and venue when booking on the Chamber site.',
    priceLabel: 'See Dorset Chamber',
    bookingUrl: 'https://dorsetchamber.co.uk/event/annual-general-meeting-2026/',
    imageUrl: DORSET_IMG,
    sourceId: `${SOURCE_PREFIX}:dorset-agm:2026-12-11`,
  },
  {
    organiserKey: 'dorsetChamber',
    title: 'New Members Coffee Morning – Jan 2027',
    titleMatch: 'New Members Coffee Morning – Jan',
    eventType: 'Meeting',
    date: '2027-01-11T09:30:00',
    endDate: '2027-01-11T11:00:00',
    venue: 'See Dorset Chamber booking',
    city: 'Dorset',
    postcode: 'BH15 1AU',
    description:
      'Dorset Chamber New Members Coffee Morning — informal welcome and networking for new and prospective members. Book via Dorset Chamber.',
    priceLabel: 'Free',
    bookingUrl: 'https://dorsetchamber.co.uk/event/new-members-coffee-morning-jan-2027/',
    imageUrl: DORSET_IMG,
    sourceId: `${SOURCE_PREFIX}:dorset-coffee:2027-01-11`,
  },
  {
    organiserKey: 'dorsetChamber',
    title: 'Connect in Nature Walk – January 2027',
    titleMatch: 'Connect in Nature Walk – January',
    eventType: 'Meeting',
    date: '2027-01-15T09:00:00',
    endDate: '2027-01-15T11:00:00',
    venue: 'See Dorset Chamber booking',
    city: 'Dorset',
    postcode: 'BH15 1AU',
    description:
      'Dorset Chamber Connect in Nature Walk — outdoor networking walk. Book via Dorset Chamber events.',
    priceLabel: 'See Dorset Chamber',
    bookingUrl: 'https://dorsetchamber.co.uk/event/connect-in-nature-walk-january-2027/',
    imageUrl: DORSET_IMG,
    sourceId: `${SOURCE_PREFIX}:dorset-walk:2027-01-15`,
  },
  {
    organiserKey: 'dorsetChamber',
    title: 'Export Controls – Dorset Chamber',
    titleMatch: 'Export Controls',
    eventType: 'Workshop',
    date: '2026-12-08T09:30:00',
    endDate: '2026-12-08T13:30:00',
    venue: 'See Dorset Chamber booking',
    city: 'Dorset',
    postcode: 'BH15 1AU',
    description:
      'Dorset Chamber international trade training: Export Controls. Book via Dorset Chamber events.',
    priceLabel: 'See Dorset Chamber',
    bookingUrl: 'https://dorsetchamber.co.uk/event/export-controls/',
    imageUrl: DORSET_IMG,
    sourceId: `${SOURCE_PREFIX}:dorset-export:2026-12-08`,
  },
  {
    organiserKey: 'dorsetChamber',
    title: 'Understanding Commodity Codes',
    titleMatch: 'Understanding Commodity Codes',
    eventType: 'Workshop',
    date: '2026-12-15T09:30:00',
    endDate: '2026-12-15T13:30:00',
    venue: 'See Dorset Chamber booking',
    city: 'Dorset',
    postcode: 'BH15 1AU',
    description:
      'Dorset Chamber trade training: Understanding Commodity Codes. Book via Dorset Chamber events.',
    priceLabel: 'See Dorset Chamber',
    bookingUrl: 'https://dorsetchamber.co.uk/event/understanding-commodity-codes-18/',
    imageUrl: DORSET_IMG,
    sourceId: `${SOURCE_PREFIX}:dorset-commodity:2026-12-15`,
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
  if (/^online$/i.test(city) || /^online$/i.test(spec.eventFormat || '')) {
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
    attendanceMode: 'tickets',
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
    .select('id, name, listing_status')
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

  console.log(`\nWave 1: ${EVENTS.length} events across ${orgIds.length} organisers.\n`);

  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }

  console.log(APPLY ? 'Done.' : 'Re-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
