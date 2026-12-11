#!/usr/bin/env node
/**
 * Seed upcoming events for organisers beginning with D.
 *
 * Imported: Dales Business Women, Danish-UK Association, Devon Women in Business,
 * Dinner Club Network, Do Business Network, Driffield Business Club.
 *
 * Skipped (already listed): Dorset Business Angels (3), Dorset Chamber (4),
 * Dublin Chamber (3), Dylan BNI (67), Digital Media Technology Solutions (1).
 *
 * Skipped (no dated public tickets after 4 Dec 2026 / sales ended / past only):
 * Darlington Business Club (festive social was 2 Dec), Deal Sourcing Network,
 * Denbighshire Small Business Network, Derbyshire CCC 1870 Business Club,
 * Design Network North, DesignHer, DesignPopUp, DevelopHER, Director Golf,
 * Dot Net Liverpool, Down2Business Plymouth, Dr Patricia Rogers,
 * Dragons of Newport (Big Breakfast was Sep), Driven To Network,
 * DrivenNet (calendar ends Jul 2026), Dunbartonshire Chamber, Dundee SEN,
 * Dungannon Enterprise (unpublished), Durham Business Group.
 *
 * Usage:
 *   node scripts/import-d-organisers-batch-events.js            # dry-run
 *   node scripts/import-d-organisers-batch-events.js --apply    # write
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
const SOURCE_PREFIX = 'd-organisers-batch';

const ORGS = {
  dales: '63cafb8e-88bf-448f-b7ae-f18e4fe96185',
  dkuk: 'df550dc1-667d-40df-be19-b6c9fdc28990',
  dwib: '27e247db-dfc0-4dd4-a353-671a22efa88e',
  dinnerClub: 'b73491cd-d286-4316-9464-f4b7e1e65c2d',
  dbn: 'c07cf6da-10f0-4134-84fa-7d0bdbf8e91d',
  driffield: '8002fcc6-88b2-4ed2-8db3-c3f0948a48c6',
};

const DALES_IMG =
  'https://www.dalesbusinesswomen.co.uk/wp-content/uploads/2024/10/cropped-dbw-favi-192x192.png';
const DKUK_XMAS =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1185842776%2F94240506863%2F1%2Foriginal.20260601-080341?crop=focalpoint&fit=crop&w=940&auto=format%2Ccompress&q=75&sharp=10&fp-x=0.5&fp-y=0.5&s=bdfd70007a5056bb9ae3c6768da8b21e';
const DKUK_SCHLOSS =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1198670497%2F94240506863%2F1%2Foriginal.20261125-100813?crop=focalpoint&fit=crop&w=940&auto=format%2Ccompress&q=75&sharp=10&fp-x=0.5&fp-y=0.5&s=c082637b3f2b89ad058551918fa1ab59';
const DKUK_YP =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1197917018%2F94240506863%2F1%2Foriginal.20261113-134641?crop=focalpoint&fit=crop&w=940&auto=format%2Ccompress&q=75&sharp=10&fp-x=0.5&fp-y=0.5&s=d59c05d2b289e617a7853da0521ec2f7';
const DKUK_AI =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1198315985%2F94240506863%2F1%2Foriginal.20261119-125830?crop=focalpoint&fit=crop&w=940&auto=format%2Ccompress&q=75&sharp=10&fp-x=0.496&fp-y=0.013&s=f45318d44122b4367605dddcb5a06a32';
const DWIB_XMAS =
  'https://devonwomeninbusiness.com/wp-content/uploads/2026/10/DWIB-Christmas-Lunch-Menu-Friday-11th-December-2026.jpg';
const DWIB_LOGO =
  'https://devonwomeninbusiness.com/wp-content/uploads/2022/06/Devon-Women-In-Business-Logo.png';
const DCN_IMG = 'https://dinnerclubnetwork.com/wp-content/uploads/2024/12/logo_white.webp';
const DBN_USHAW =
  'https://dtexz08055byc.cloudfront.net/96a71444-a9e7-46e7-97c2-75df1b4332cd/a3092794-7336-419d-b59b-ee50dd2bd7c9/a309286c-c15f-4c1a-ad36-a7d3031a587c/w1200h900-DBN%20Ushaw%20College%20Building.JPG';
const DBN_LOGO =
  'https://pictures.rs-cdn.com/CF-a0e0946e-5012-4d49-a633-39935a754388/width=1200,height=630';
const DRIFFIELD_IMG =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F955363723%2F1352415691123%2F1%2Foriginal.20250207-155129?w=940&auto=format%2Ccompress&q=75&sharp=10&rect=0%2C60%2C1920%2C960&s=7649679ecd6566197a66f1bb79ee0f2c';

/** @type {Array<Record<string, string>>} */
const EVENTS = [
  // —— Dales Business Women ——
  {
    organiserKey: 'dales',
    title: 'Dales Business Women Christmas Social',
    titleMatch: 'Dales Business Women Christmas Social',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2026-12-15T17:30:00',
    endDate: '2026-12-15T19:00:00',
    venue: 'Golden Lion',
    addressLine1: 'Market Place',
    city: 'Leyburn',
    postcode: 'DL8 5AS',
    description:
      'Dales Business Women December evening Christmas social at the Golden Lion, Leyburn (5:30–7:00pm). Friendly rural networking for women in business across the Dales.\n\nGuest tickets £10 (or included in membership). Book via the Dales Business Women site.',
    priceNote: 'Guest £10 / members included',
    priceLabel: '£10 guest',
    bookingUrl: 'https://www.dalesbusinesswomen.co.uk/',
    imageUrl: DALES_IMG,
    sourceId: `${SOURCE_PREFIX}:dales-xmas:2026-12-15`,
  },
  {
    organiserKey: 'dales',
    title: 'Dales Business Women Morning Networking – Northallerton',
    titleMatch: 'Dales Business Women Morning Networking',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-06T09:30:00',
    endDate: '2027-01-06T11:30:00',
    venue: 'Treadmills Business Centre',
    city: 'Northallerton',
    postcode: 'DL6 1JG',
    description:
      'Dales Business Women January morning meeting at Treadmills Business Centre, Northallerton (9:30–11:30am). Speaker session (Nutrition with Ruth) plus networking for women in business.\n\nGuest ticket £10, or included in £10/month membership.',
    priceNote: 'Guest £10',
    priceLabel: '£10 guest',
    bookingUrl: 'https://www.dalesbusinesswomen.co.uk/',
    imageUrl: DALES_IMG,
    sourceId: `${SOURCE_PREFIX}:dales-morning:2027-01-06`,
  },
  {
    organiserKey: 'dales',
    title: 'Dales Business Women Evening Networking – Leyburn',
    titleMatch: 'Dales Business Women Evening Networking',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-19T17:30:00',
    endDate: '2027-01-19T19:00:00',
    venue: 'Golden Lion',
    addressLine1: 'Market Place',
    city: 'Leyburn',
    postcode: 'DL8 5AS',
    description:
      'Dales Business Women January evening meeting at the Golden Lion, Leyburn (5:30–7:00pm). Third-Tuesday evening networking for women in business across the Dales.\n\nGuest tickets £10 / membership included. Details on the Dales Business Women site.',
    priceNote: 'Guest £10',
    priceLabel: '£10 guest',
    bookingUrl: 'https://www.dalesbusinesswomen.co.uk/',
    imageUrl: DALES_IMG,
    sourceId: `${SOURCE_PREFIX}:dales-evening:2027-01-19`,
  },

  // —— Danish-UK Association ——
  {
    organiserKey: 'dkuk',
    title: 'DKUK Annual Christmas Lunch 2026',
    titleMatch: 'DKUK Annual Christmas Lunch',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2026-12-11T11:30:00',
    endDate: '2026-12-11T16:00:00',
    venue: 'Gladstone Library, The Royal Horseguards',
    addressLine1: '2 Whitehall Court, Whitehall',
    city: 'London',
    postcode: 'SW1A 2EJ',
    description:
      'The Danish-UK Association Annual Christmas Lunch at Gladstone Library, The Royal Horseguards — festive lunch for ~200 members and friends from Danish–UK business and cultural communities.\n\nBring clients, friends and colleagues. Programme, prices and cancellation policy on dkuk.org.\n\nMembers £155 · Non-members £195 · YP & OAP member concession £145 (all inc VAT).',
    priceNote: 'Members from £145',
    priceLabel: 'From £145',
    bookingUrl: 'https://dkuk.org/events/dkuk-annual-christmas-lunch-2026/',
    imageUrl: DKUK_XMAS,
    sourceId: `${SOURCE_PREFIX}:dkuk-xmas:2026-12-11`,
  },
  {
    organiserKey: 'dkuk',
    title: 'The Schloss Social: Nordic Edition',
    titleMatch: 'Schloss Social: Nordic Edition',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-12T17:30:00',
    endDate: '2027-01-12T20:00:00',
    venue: "Albert's Schloss Soho",
    addressLine1: '20-24 Shaftesbury Avenue',
    city: 'London',
    postcode: 'W1D 7EU',
    description:
      "DKUK Young Professionals Nordic social at Albert's Schloss Soho. Relaxed après-ski atmosphere with young professionals from the Danish, Finnish and Norwegian chamber communities.\n\nFirst guests get a welcome drink. DKUK YP members; non-members welcome at a small charge. Book via Eventbrite.",
    priceNote: 'Members / small non-member charge',
    priceLabel: 'From Free',
    bookingUrl: 'https://www.eventbrite.co.uk/e/the-schloss-social-nordic-edition-tickets-2005401549017',
    imageUrl: DKUK_SCHLOSS,
    sourceId: `${SOURCE_PREFIX}:dkuk-schloss:2027-01-12`,
  },
  {
    organiserKey: 'dkuk',
    title: 'Young Professionals Christmas Lunch',
    titleMatch: 'Young Professionals Christmas Lunch',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-16T15:00:00',
    endDate: '2027-01-16T20:00:00',
    venue: 'Danish YWCA',
    addressLine1: 'Maresfield Gardens',
    city: 'London',
    postcode: 'NW3 5TF',
    description:
      'DKUK Young Professionals Christmas Lunch at the Danish YWCA — traditional Danish Christmas lunch, dessert and festive company. Ticket includes food; drinks available at the bar.\n\nOpen to DKUK YP members and Danish YWCA residents. Book via Eventbrite.',
    priceNote: 'Ticket includes food',
    priceLabel: 'Get tickets',
    bookingUrl: 'https://www.eventbrite.co.uk/e/young-professionals-christmas-lunch-tickets-2004813333649',
    imageUrl: DKUK_YP,
    sourceId: `${SOURCE_PREFIX}:dkuk-yp-lunch:2027-01-16`,
  },
  {
    organiserKey: 'dkuk',
    title: 'AI Beyond the Hype',
    titleMatch: 'AI Beyond the Hype',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-02-02T18:00:00',
    endDate: '2027-02-02T20:30:00',
    venue: 'The Trafalgar Public House',
    addressLine1: "224-226 King's Road",
    city: 'London',
    postcode: 'SW3 5UA',
    description:
      'Joint Djof and DKUK evening exploring where AI adds real value — and where human judgement still matters. Presentation, conversation and audience Q&A, followed by drinks, canapés and networking.\n\nBook via Eventbrite.',
    priceNote: 'Ticketed',
    priceLabel: 'Get tickets',
    bookingUrl: 'https://www.eventbrite.co.uk/e/ai-beyond-the-hype-tickets-2005079977187',
    imageUrl: DKUK_AI,
    sourceId: `${SOURCE_PREFIX}:dkuk-ai:2027-02-02`,
  },

  // —— Devon Women in Business ——
  {
    organiserKey: 'dwib',
    title: 'DWIB Online Networking (Second Thursday)',
    titleMatch: 'DWIB Online Networking (Second Thursday)',
    eventType: 'Meeting',
    eventFormat: 'Online',
    attendanceMode: 'tickets',
    date: '2026-12-10T09:30:00',
    endDate: '2026-12-10T11:00:00',
    venue: 'Online (Zoom)',
    city: 'Online',
    postcode: '',
    description:
      'Devon Women in Business friendly monthly online networking on the second Thursday of the month (9:30–11:00am on Zoom). Open to members and women exploring the community.\n\nHosts: Louise Jenner and Maureen Townsend. Book via Eventbrite.',
    priceNote: 'Free',
    priceLabel: 'Free',
    bookingUrl: 'https://www.eventbrite.co.uk/e/devon-women-in-business-online-networking-tickets-520499406737',
    imageUrl: DWIB_LOGO,
    sourceId: `${SOURCE_PREFIX}:dwib-online-thu:2026-12-10`,
  },
  {
    organiserKey: 'dwib',
    title: 'DWIB Xmas Lunch 2026',
    titleMatch: 'DWIB Xmas Lunch',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2026-12-11T12:00:00',
    endDate: '2026-12-11T14:30:00',
    venue: 'Winning Post Restaurant, Newton Abbot Racecourse',
    addressLine1: 'Newton Road',
    city: 'Newton Abbot',
    postcode: 'TQ12 3AF',
    description:
      'Devon Women in Business Christmas Lunch at Newton Abbot Racecourse (Winning Post Restaurant). Two-course festive lunch, speaker Dr Kiri, Christmas quiz and festive fun.\n\n£35 non-members / guests; member discounts (£27–£29). Book on the DWIB events page.',
    priceNote: '£27–£35',
    priceLabel: 'From £27',
    bookingUrl: 'https://devonwomeninbusiness.com/dwib-events2/dwib-xmas-lunch-2026/',
    imageUrl: DWIB_XMAS,
    sourceId: `${SOURCE_PREFIX}:dwib-xmas:2026-12-11`,
  },
  {
    organiserKey: 'dwib',
    title: 'DWIB Online Networking (Second Thursday)',
    titleMatch: 'DWIB Online Networking (Second Thursday)',
    eventType: 'Meeting',
    eventFormat: 'Online',
    attendanceMode: 'tickets',
    date: '2027-01-14T09:30:00',
    endDate: '2027-01-14T11:00:00',
    venue: 'Online (Zoom)',
    city: 'Online',
    postcode: '',
    description:
      'Devon Women in Business monthly online networking (second Thursday), 9:30–11:00am on Zoom. Book via Eventbrite.',
    priceNote: 'Free',
    priceLabel: 'Free',
    bookingUrl: 'https://www.eventbrite.co.uk/e/devon-women-in-business-online-networking-tickets-520499406737',
    imageUrl: DWIB_LOGO,
    sourceId: `${SOURCE_PREFIX}:dwib-online-thu:2027-01-14`,
  },
  {
    organiserKey: 'dwib',
    title: 'DWIB Online Networking (Last Monday)',
    titleMatch: 'DWIB Online Networking (Last Monday)',
    eventType: 'Meeting',
    eventFormat: 'Online',
    attendanceMode: 'tickets',
    date: '2027-01-25T12:00:00',
    endDate: '2027-01-25T13:30:00',
    venue: 'Online (Zoom)',
    city: 'Online',
    postcode: '',
    description:
      'Devon Women in Business monthly online networking on the last Monday of the month (12:00–1:30pm on Zoom). Book via Eventbrite.',
    priceNote: 'Free',
    priceLabel: 'Free',
    bookingUrl: 'https://www.eventbrite.co.uk/e/devon-women-in-business-online-networking-tickets-520499406737',
    imageUrl: DWIB_LOGO,
    sourceId: `${SOURCE_PREFIX}:dwib-online-mon:2027-01-25`,
  },
  {
    organiserKey: 'dwib',
    title: 'DWIB Online Networking (Second Thursday)',
    titleMatch: 'DWIB Online Networking (Second Thursday)',
    eventType: 'Meeting',
    eventFormat: 'Online',
    attendanceMode: 'tickets',
    date: '2027-02-11T09:30:00',
    endDate: '2027-02-11T11:00:00',
    venue: 'Online (Zoom)',
    city: 'Online',
    postcode: '',
    description:
      'Devon Women in Business monthly online networking (second Thursday), 9:30–11:00am on Zoom. Book via Eventbrite.',
    priceNote: 'Free',
    priceLabel: 'Free',
    bookingUrl: 'https://www.eventbrite.co.uk/e/devon-women-in-business-online-networking-tickets-520499406737',
    imageUrl: DWIB_LOGO,
    sourceId: `${SOURCE_PREFIX}:dwib-online-thu:2027-02-11`,
  },

  // —— Dinner Club Network ——
  {
    organiserKey: 'dinnerClub',
    title: 'Liverpool Dinner Club – Fogo de Chao',
    titleMatch: 'Liverpool Dinner Club – Fogo',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2026-12-09T13:30:00',
    endDate: '2026-12-09T17:00:00',
    venue: 'Fogo de Chao',
    city: 'Liverpool',
    postcode: 'L2 4SW',
    description:
      'Liverpool Dinner Club afternoon at Fogo de Chao — curated dining and networking for business owners and senior professionals. Limited seats; book early via Dinner Club Network.',
    priceNote: 'Ticketed dinners historically from ~£75',
    priceLabel: 'From £75',
    bookingUrl: 'https://liverpooldinnerclub.com/',
    imageUrl: DCN_IMG,
    sourceId: `${SOURCE_PREFIX}:dcn-liv-fogo:2026-12-09`,
  },
  {
    organiserKey: 'dinnerClub',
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
      'Chester Dinner Club afternoon at Upstairs at the Grill — hosted dinner networking for Chester business owners and senior professionals. Limited seats. Enquire via hello@dinnerclubnetwork.com.',
    priceNote: 'From ~£75',
    priceLabel: 'From £75',
    bookingUrl: 'https://chesterdinnerclub.com/',
    imageUrl: DCN_IMG,
    sourceId: `${SOURCE_PREFIX}:dcn-che-grill:2027-01-13`,
  },
  {
    organiserKey: 'dinnerClub',
    title: 'Manchester Dinner Club – Fenix',
    titleMatch: 'Manchester Dinner Club – Fenix',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-21T17:30:00',
    endDate: '2027-01-21T21:00:00',
    venue: 'Fenix',
    city: 'Manchester',
    postcode: 'M1 2HY',
    description:
      'Manchester Dinner Club evening at Fenix — curated dinner networking for Manchester business owners and senior professionals. Limited seats. Book via Dinner Club Network / manchesterdinnerclub.com.',
    priceNote: 'From ~£75',
    priceLabel: 'From £75',
    bookingUrl: 'https://manchesterdinnerclub.com/',
    imageUrl: DCN_IMG,
    sourceId: `${SOURCE_PREFIX}:dcn-mcr-fenix:2027-01-21`,
  },
  {
    organiserKey: 'dinnerClub',
    title: 'Liverpool Dinner Club – Gusto',
    titleMatch: 'Liverpool Dinner Club – Gusto',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-01-28T17:30:00',
    endDate: '2027-01-28T21:00:00',
    venue: 'Gusto',
    city: 'Liverpool',
    postcode: 'L2 3YL',
    description:
      'Liverpool Dinner Club evening at Gusto — curated dinner networking. Limited seats. Book via liverpooldinnerclub.com or hello@dinnerclubnetwork.com.',
    priceNote: 'From ~£75',
    priceLabel: 'From £75',
    bookingUrl: 'https://liverpooldinnerclub.com/',
    imageUrl: DCN_IMG,
    sourceId: `${SOURCE_PREFIX}:dcn-liv-gusto:2027-01-28`,
  },

  // —— Do Business Network ——
  {
    organiserKey: 'dbn',
    title: 'DBN Networking Meeting – Ushaw Historic House',
    titleMatch: 'DBN Networking Meeting – Ushaw',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2026-12-08T08:30:00',
    endDate: '2026-12-08T10:30:00',
    venue: 'Francis Thompson Room, Ushaw Historic House',
    addressLine1: 'Woodland Road, Ushaw Moor',
    city: 'Durham',
    postcode: 'DH7 7DW',
    description:
      'Do Business Network festive finale networking morning at Ushaw Historic House, County Durham (8:30–10:30am). Free for DBN members; non-members £15 (bring a guest for free on this festive meeting — see booking page).\n\nBook via the DBN shop.',
    priceNote: 'Members free / non-members £15',
    priceLabel: '£15 guest',
    bookingUrl:
      'https://www.dobusinessnetwork.com/shop/product/86687/dbn-meetings-members-attend-for-free--non-members-15-00/',
    imageUrl: DBN_USHAW,
    sourceId: `${SOURCE_PREFIX}:dbn-ushaw:2026-12-08`,
  },
  {
    organiserKey: 'dbn',
    title: 'DBN Business Showcase 2027 – Beamish Hall',
    titleMatch: 'DBN Business Showcase',
    eventType: 'Conference',
    attendanceMode: 'tickets',
    date: '2027-01-19T08:30:00',
    endDate: '2027-01-19T11:00:00',
    venue: 'Beamish Hall Hotel',
    addressLine1: 'Coppy Lane, Beamish, Stanley',
    city: 'Durham',
    postcode: 'DH9 0YB',
    description:
      'Do Business Network Business Showcase at Beamish Hall Hotel — kickstart 2027 with banner stands, product samples, warm introductions and the DBN 2027 vision from director Melanie Cant.\n\nFree for DBN members; £30 for non-member exhibitors (up to two people per company). Book via DBN meetings.',
    priceNote: 'Members free / non-member exhibitors £30',
    priceLabel: 'From Free',
    bookingUrl:
      'https://www.dobusinessnetwork.com/shop/product/86687/dbn-meetings-members-attend-for-free--non-members-15-00/',
    imageUrl: DBN_LOGO,
    sourceId: `${SOURCE_PREFIX}:dbn-showcase:2027-01-19`,
  },
  {
    organiserKey: 'dbn',
    title: 'DBN Networking Meeting – March 2027',
    titleMatch: 'DBN Networking Meeting – March',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2027-03-16T08:30:00',
    endDate: '2027-03-16T10:30:00',
    venue: 'The Greenhouse, Greencroft Industrial Estate',
    city: 'Durham',
    postcode: 'DH9 7XN',
    description:
      'Do Business Network monthly networking meeting at The Greenhouse, Greencroft Industrial Estate, County Durham (8:30–10:30am). Members free; non-member guests £15. Book via the DBN shop.',
    priceNote: 'Members free / guests £15',
    priceLabel: '£15 guest',
    bookingUrl:
      'https://www.dobusinessnetwork.com/shop/product/86687/dbn-meetings-members-attend-for-free--non-members-15-00/',
    imageUrl: DBN_LOGO,
    sourceId: `${SOURCE_PREFIX}:dbn-march:2027-03-16`,
  },

  // —— Driffield Business Club ——
  // Alternate Fridays from Eventbrite series; skip Christmas Day
  ...['2026-12-11', '2027-01-08', '2027-01-22', '2027-02-05', '2027-02-19'].map((d) => ({
    organiserKey: 'driffield',
    title: 'Driffield Business Club Networking Breakfast',
    titleMatch: 'Driffield Business Club Networking Breakfast',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: `${d}T07:15:00`,
    endDate: `${d}T09:00:00`,
    venue: 'Café Leon',
    addressLine1: '47A Market Place',
    city: 'Driffield',
    postcode: 'YO25 6AN',
    description:
      'Driffield & District Business Club fortnightly breakfast networking at Café Leon, Market Place, Driffield (7:15 for 7:30am). Informal networking, discussions and presentations for East Yorkshire businesses.\n\nVisitors welcome — register free via Eventbrite (breakfast available to purchase on the day). Venue is upstairs; stairs-only access.',
    priceNote: 'Free guest registration',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/driffield-business-club-networking-breakfast-tickets-1117848768759',
    imageUrl: DRIFFIELD_IMG,
    sourceId: `${SOURCE_PREFIX}:driffield:${d}`,
  })),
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
    `\nImporting ${EVENTS.length} events. Skipped D orgs with existing listings or no public dated tickets.\n`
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
