#!/usr/bin/env node
/**
 * F–H wave 2: Female Founder UK, Face2Face Maidenhead, Fresh Walks, FAB.UK,
 * Family Business United, FSB, GPN, Glasgow Girls Club, Goldfinch, Grafters,
 * Green Economy, GROW, Harrogate Business Group, HMBiz, Female Business Network,
 * Harald BNI (Stockton).
 *
 * Usage:
 *   node scripts/import-f-h-wave2-events.js
 *   node scripts/import-f-h-wave2-events.js --apply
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
const SOURCE_PREFIX = 'f-h-wave2';

const ORGS = {
  femaleFounderUk: '9ccba776-9e47-4427-9331-cfc52fd29770',
  face2face: 'f77e6ade-7c67-4b95-9133-159b29190786',
  freshWalks: 'c039a1d2-1261-498b-8053-5811ac533281',
  fabUk: 'fc7a3f3e-0318-48c3-9c6b-bb6064232c52',
  fbu: 'a509281f-b8be-491a-8664-c745c76b266c',
  fsbThamesValley: '50e88d9f-1372-4a66-b28b-eda952258300',
  fsbNi: '787ebc37-a34b-4dbe-a0a8-dddbbbe2d4d6',
  gpn: '181efa46-918d-464f-bbae-f6c080e07125',
  glasgowGirls: '373cdaaf-39a5-4800-b3a6-dbdcfa1b7681',
  goldfinch: '582eb095-bc22-4aac-be5d-bf4b64a31f36',
  grafters: '36067d39-bc09-4531-b3fd-ccdf3b12249c',
  greenEconomy: 'aaa31d93-c222-450f-95c5-c3a9fd07ce9c',
  grow: '31936a2f-f230-4d54-b9ac-ce507d163b49',
  harrogateBg: '8f3ef1f1-4058-495c-991d-ada374b970fd',
  hmbiz: 'cb8f01d4-b6dc-4c68-8267-1ff8f7036b04',
  femaleBizNet: 'd13859ae-86e6-4c9f-bacb-84c44fb530cf',
  haraldBni: 'de3ef9aa-00c3-4349-8273-5e2d95718923',
};

function fridays(fromIso, count) {
  const out = [];
  let d = new Date(fromIso + 'T12:00:00');
  while (out.length < count) {
    if (d.getDay() === 5) out.push(d.toISOString().slice(0, 10));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/** @type {Array<Record<string, string>>} */
const EVENTS = [
  {
    organiserKey: 'femaleFounderUk',
    title: 'Female Founder UK Manchester Meet Up',
    titleMatch: 'Female Founder UK Manchester',
    eventType: 'Meeting',
    date: '2027-01-12T10:30:00',
    endDate: '2027-01-12T12:30:00',
    venue: 'NatWest Accelerator Manchester',
    addressLine1: 'Spinningfields Square',
    city: 'Manchester',
    postcode: 'M3 3AP',
    description: `Calling all Manchester Female Founders and women in business to join our in-person gathering.

Female Founder UK™ is the official brand for Britain’s female founders and we’re coming to Manchester. Whether you're just starting out, growing, scaling or building a legacy business, come and meet other women building businesses across Manchester.

Max Freer will share why Visibility, Validation and Recognition matter. SASS Media will host a live founder panel and Q&A, plus plenty of time to network.`,
    priceLabel: '£10',
    bookingUrl: 'https://www.eventbrite.co.uk/e/female-founder-uk-manchester-meet-up-tickets-1984571268086',
    imageUrl: 'https://cdn.evbuc.com/images/1194807928/303857818193/1/original.20261001-113846',
    sourceId: `${SOURCE_PREFIX}:ffuk-manchester:2027-01-12`,
  },
  {
    organiserKey: 'face2face',
    title: 'Face2Face Maidenhead Co-Working & Conversations',
    titleMatch: 'Face2Face Maidenhead Co-Working',
    eventType: 'Meeting',
    date: '2027-01-08T10:00:00',
    endDate: '2027-01-08T12:30:00',
    venue: 'Sip & Conquer',
    addressLine1: '120 High Street',
    city: 'Maidenhead',
    postcode: 'SL6 1PT',
    description: `A small co-working group followed by networking & feedback at Sip & Conquer on Maidenhead High Street.

First hour: work on something you want done (newsletter, social posts, presentation prep or admin). Second hour: discuss what you're working on, ask for accountability, spark ideas and give feedback. Numbers limited. First drink complimentary.`,
    priceLabel: '£12',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/face2face-maidenhead-co-working-conversations-tickets-2005478317634',
    imageUrl: 'https://cdn.evbuc.com/images/1198693613/372236157319/1/original.20261125-171852',
    sourceId: `${SOURCE_PREFIX}:f2f-cowork:2027-01-08`,
  },
  {
    organiserKey: 'face2face',
    title: 'Face2Face Maidenhead Business Networking',
    titleMatch: 'Face2Face Maidenhead Business Networking',
    eventType: 'Meeting',
    date: '2027-01-14T10:00:00',
    endDate: '2027-01-14T12:00:00',
    venue: 'Norden Farm Centre for the Arts',
    addressLine1: 'Altwood Road',
    city: 'Maidenhead',
    postcode: 'SL6 4PF',
    description: `Friendly business networking without the membership at Norden Farm.

10am welcome and tea/coffee; 10:30 relaxed introductions; 11am talk from Jane Corry, Chief Executive & Artistic Director of Norden Farm; 11:30 networking; 12pm ends. Free parking onsite. Tickets £12 / £6 directory members.`,
    priceLabel: '£12',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/face2face-maidenhead-business-networking-tickets-2003763708191',
    imageUrl: 'https://cdn.evbuc.com/images/1196349203/372236157319/1/original.20261022-094516',
    sourceId: `${SOURCE_PREFIX}:f2f-net:2027-01-14`,
  },
  {
    organiserKey: 'freshWalks',
    title: 'Walks for Women: Wootton Circular',
    titleMatch: 'Walks for Women: Wootton',
    eventType: 'Meeting',
    date: '2026-12-08T10:00:00',
    endDate: '2026-12-08T12:00:00',
    venue: 'Briddlesford Lodge Farm',
    addressLine1: 'Briddlesford Road',
    city: 'Wootton Bridge',
    postcode: 'PO33 4RY',
    description: `A tranquil 6km loop from Briddlesford Farm to Wootton Bridge — woods, lanes and Isle of Wight charm.

Freshwalks Walks for Women: invigorating outdoor networking for women in business. Come alone — most Freshwalkers do — or bring a colleague. Distance 6.25km, grade Easy.`,
    priceLabel: '£15',
    bookingUrl: 'https://www.eventbrite.co.uk/e/walks-for-women-wootton-circular-tickets-2002125223439',
    imageUrl: 'https://cdn.evbuc.com/images/1194183766/20105024876/1/original.20260923-115721',
    sourceId: `${SOURCE_PREFIX}:fw-wootton:2026-12-08`,
  },
  {
    organiserKey: 'freshWalks',
    title: 'Walks for Women: Marple & Strines',
    titleMatch: 'Walks for Women: Marple',
    eventType: 'Meeting',
    date: '2026-12-09T10:30:00',
    endDate: '2026-12-09T13:30:00',
    venue: 'Marple train station',
    addressLine1: 'Brabyns Brow',
    city: 'Marple',
    postcode: 'SK6 7DA',
    description: `A festive waterside ramble on the fringes of the Peak District — Peak Forest Canal, Strines and the River Goyt.

Freshwalks Walks for Women outdoor networking. Distance 9km, grade Easy. Come alone or with a colleague.`,
    priceLabel: '£16.67',
    bookingUrl: 'https://www.eventbrite.co.uk/e/walks-for-women-marple-strines-tickets-1995954317092',
    imageUrl: 'https://cdn.evbuc.com/images/896290223/20105024876/1/original.20241111-133145',
    sourceId: `${SOURCE_PREFIX}:fw-marple:2026-12-09`,
  },
  {
    organiserKey: 'freshWalks',
    title: 'Vale of Edale Circular',
    titleMatch: 'Vale of Edale Circular',
    eventType: 'Meeting',
    date: '2026-12-18T09:30:00',
    endDate: '2026-12-18T16:30:00',
    venue: 'The Penny Pot Cafe',
    addressLine1: 'Station Approach',
    city: 'Edale',
    postcode: 'S33 7ZA',
    description: `A glorious winter hike around the Vale of Edale — Mam Tor, Lose Hill and Win Hill.

Freshwalks classic hike: a day of hiking and networking outdoors. Distance 22km, grade Very hard. Come alone — most Freshwalkers do — or invite a colleague.`,
    priceLabel: '£25',
    bookingUrl: 'https://www.eventbrite.co.uk/e/vale-of-edale-circular-tickets-1995911546163',
    imageUrl: 'https://cdn.evbuc.com/images/1118132433/20105024876/1/original.20250908-222739',
    sourceId: `${SOURCE_PREFIX}:fw-edale:2026-12-18`,
  },
  {
    organiserKey: 'fabUk',
    title: 'FAB 2027 | Finance, Accounting & Bookkeeping Show',
    titleMatch: 'FAB 2027',
    eventType: 'Conference',
    date: '2027-03-10T09:00:00',
    endDate: '2027-03-11T17:00:00',
    venue: 'NEC Birmingham',
    addressLine1: 'National Exhibition Centre',
    city: 'Birmingham',
    postcode: 'B40 1NT',
    description: `The transformation event for decision-makers in accounting and finance — two days of real conversations, practical ideas and people worth meeting.

From AI and automation to evolving client expectations, thousands of finance professionals connect, learn and discover smarter ways of working. Free registration.`,
    priceLabel: 'Free',
    bookingUrl: 'https://www.fab.uk/register',
    imageUrl:
      'https://cdn.asp.events/CLIENT_Sift_F95C3E53_D70F_DAE6_EAFC2F48F456A450/sites/FAB-2027/media/images/0994__alistair_veryard_photography_FAB_march_2026__253A6965.png/fit-in/1200x630/filters:no_upscale()',
    sourceId: `${SOURCE_PREFIX}:fabuk:2027-03-10`,
  },
  {
    organiserKey: 'fbu',
    title: 'The Family Business Festive Food Parcel 2026 (Haymans of London)',
    titleMatch: 'Family Business Festive Food Parcel',
    eventType: 'Meeting',
    date: '2026-12-09T18:00:00',
    endDate: '2026-12-09T20:00:00',
    venue: 'Haymans Gin Distillery',
    city: 'London',
    postcode: 'SW12 0GT',
    description: `Join the family business community in making a real difference this Christmas with Family Business United and The Pantry UK.

Network at Haymans distillery, taste a drink, and bring a food parcel for redistribution via The Pantry school network. Free ticket.`,
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/the-family-business-festive-food-parcel-2026-tickets-2004163463871',
    imageUrl: 'https://cdn.evbuc.com/images/639221219/89723032359/1/original.20231110-113629',
    sourceId: `${SOURCE_PREFIX}:fbu-food:2026-12-09`,
  },
  {
    organiserKey: 'fbu',
    title: 'Scottish Family Business Insights',
    titleMatch: 'Scottish Family Business Insights',
    eventType: 'Meeting',
    date: '2027-02-11T08:30:00',
    endDate: '2027-02-11T11:00:00',
    venue: 'The Beacon, Barclays Glasgow Campus',
    addressLine1: '4 Clyde Place',
    city: 'Glasgow',
    postcode: 'G5 8DP',
    description: `Panel discussion with leading Scottish female family business owners on their roles in the family and the family business.

Breakfast networking, seminar and coffee overlooking the Clyde. Registration 8.45am; seminar 9.30am; networking 10.30am.`,
    priceLabel: 'From £30',
    bookingUrl: 'https://www.eventbrite.co.uk/e/scottish-family-business-insights-tickets-1997689501074',
    imageUrl: 'https://cdn.evbuc.com/images/1190882673/89723032359/1/original.20260812-120509',
    sourceId: `${SOURCE_PREFIX}:fbu-scotland:2027-02-11`,
  },
  {
    organiserKey: 'fbu',
    title: 'The Great British Family Business Conference 2027',
    titleMatch: 'Great British Family Business Conference',
    eventType: 'Conference',
    date: '2027-03-18T08:30:00',
    endDate: '2027-03-18T16:30:00',
    venue: 'The Royal Geographical Society (with IBG)',
    addressLine1: '1 Kensington Gore',
    city: 'London',
    postcode: 'SW7 2AR',
    description: `Family Business United’s flagship national conference — learn and network with the family business sector in London.

A day packed with insight celebrating the contribution family firms make, with networking throughout. Registration from 8.30am.`,
    priceLabel: 'From £90',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/the-great-british-family-business-conference-2027-tickets-1985361639107',
    imageUrl: 'https://cdn.evbuc.com/images/1180029285/89723032359/1/original.20260317-105153',
    sourceId: `${SOURCE_PREFIX}:fbu-conf:2027-03-18`,
  },
  {
    organiserKey: 'fbu',
    title: 'Family Business Tour & Insight At Hall & Woodhouse',
    titleMatch: 'Hall & Woodhouse',
    eventType: 'Meeting',
    date: '2027-04-06T10:30:00',
    endDate: '2027-04-06T14:00:00',
    venue: 'Hall & Woodhouse',
    addressLine1: 'The Brewery',
    city: 'Blandford St. Mary',
    postcode: 'DT11 9LS',
    description: `Behind-the-scenes tour and insight at Hall & Woodhouse, one of the UK’s oldest family-owned breweries (founded 1777).

Hear from seventh-generation family member Anthony Woodhouse, then tour and buffet lunch. Places limited.`,
    priceLabel: 'From £42',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/family-business-tour-insight-at-hall-woodhouse-tickets-1999155621279',
    imageUrl: 'https://cdn.evbuc.com/images/1192174679/89723032359/1/original.20260829-111952',
    sourceId: `${SOURCE_PREFIX}:fbu-hallwood:2027-04-06`,
  },
  {
    organiserKey: 'fsbThamesValley',
    title: 'FSB Connect Reigate & Banstead',
    titleMatch: 'FSB Connect Reigate',
    eventType: 'Meeting',
    date: '2026-12-10T08:00:00',
    endDate: '2026-12-10T10:00:00',
    venue: 'Reigate Town Hall',
    addressLine1: 'Castlefield Road',
    city: 'Reigate',
    postcode: 'RH2 0SH',
    description: `Friendly FSB Connect morning at Reigate Town Hall — build relationships, share your business story and connect with the local business community.

Hear updates on support for small businesses plus a mini masterclass from Xav Anderson on using video to promote products and services. Free to attend.`,
    priceLabel: 'Free',
    bookingUrl:
      'https://events.fsb.org.uk/en/8d2bI2X7/g/fJqTd8nh8e/fsb-connect-reigate-and-banstead-3aJ8PzCpB/overview',
    imageUrl: 'https://www.fsb.org.uk/static/images/fsb-logo.svg',
    sourceId: `${SOURCE_PREFIX}:fsb-reigate:2026-12-10`,
  },
  {
    organiserKey: 'fsbNi',
    title: 'FSB Connect Northern Ireland',
    titleMatch: 'FSB Connect Northern Ireland',
    eventType: 'Meeting',
    date: '2026-12-16T10:30:00',
    endDate: '2026-12-16T12:30:00',
    venue: 'FSB NI',
    addressLine1: '143 Royal Avenue',
    city: 'Belfast',
    postcode: 'BT1 1FH',
    description: `Last FSB NI networking event of 2026 — catch up with other small businesses in Belfast City Centre.

Open to members and non-members. Free in-person session at the FSBNI office. Register via the FSB events portal.`,
    priceLabel: 'Free',
    bookingUrl:
      'https://events.fsb.org.uk/en/8d2bI2X7/g/fJqTd8nh8e/fsb-connect-northern-ireland-16-december-3aJ8PzpnJ/overview',
    imageUrl: 'https://www.fsb.org.uk/static/images/fsb-logo.svg',
    sourceId: `${SOURCE_PREFIX}:fsb-ni:2026-12-16`,
  },
  {
    organiserKey: 'gpn',
    title: 'GPN with Martin Bartsch – Networking evening and dinner',
    titleMatch: 'GPN with Martin Bartsch',
    eventType: 'Meeting',
    date: '2027-01-26T18:30:00',
    endDate: '2027-01-26T20:30:00',
    venue: 'The Civil Service Club',
    addressLine1: '13-15 Great Scotland Yard',
    city: 'London',
    postcode: 'SW1A 2HJ',
    description: `Gay Professional Network evening of social and business networking, followed by optional dinner — hosted by Jean-François Dor since 2010.

Meet every 4th Tuesday (except August and December) at the Civil Service Club. This month: Grow on Results – Digital Growth, Affiliate and Partner Marketing for LGBTQ+ Businesses with Martin Bartsch. Members Free; Non-Members from £10 early bird / £15.`,
    priceLabel: 'From £10',
    bookingUrl:
      'https://www.outsavvy.com/event/39759/gpn-with-martin-bartsch-founder-sobermo-and-happycodes-networking-evening-and-dinner',
    imageUrl: 'https://www.gpn.one/wp-content/uploads/gpn-logo.png',
    sourceId: `${SOURCE_PREFIX}:gpn:2027-01-26`,
  },
  {
    organiserKey: 'glasgowGirls',
    title: 'Multi-Club Virtual Networking for Women in Business – December',
    titleMatch: 'Multi-Club Virtual Networking',
    eventType: 'Meeting',
    eventFormat: 'Online',
    date: '2026-12-17T10:00:00',
    endDate: '2026-12-17T11:00:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description: `Monthly power hour of virtual networking with Glasgow Girls Club’s Glow Club and partner women’s networks across Scotland.

Collaborative, supportive and rich in opportunity for business owners, side-hustlers and career scalers. Free for collaborating network members; £10 + VAT for non-members.`,
    priceLabel: 'From £10',
    bookingUrl:
      'https://www.eventbrite.com/e/multi-club-virtual-networking-for-women-in-business-december-tickets-2005307044351',
    imageUrl: 'https://cdn.evbuc.com/images/1198560245/298494891664/1/original.20261123-204211',
    sourceId: `${SOURCE_PREFIX}:ggc-virtual:2026-12-17`,
  },
  {
    organiserKey: 'goldfinch',
    title: 'Poole Networking – 8 Dec 2026',
    titleMatch: 'Poole Networking Tues 8th December',
    eventType: 'Meeting',
    date: '2026-12-08T10:00:00',
    endDate: '2026-12-08T12:00:00',
    venue: 'The Canford',
    addressLine1: '53 Cliff Drive',
    city: 'Poole',
    postcode: 'BH13 7JF',
    description: `Relaxed, informal Goldfinch Gatherings networking for female business owners at The Canford, Poole.

10am–12pm. Ticket includes one hot or cold soft drink. Genuine connections and unwavering support — tax deductible ticket.`,
    priceLabel: '£19.50',
    bookingUrl: 'https://goldfinchgatherings.co.uk/product/poole-networking-tues-8th-december-2026-10am-12pm/',
    imageUrl:
      'https://christinas164.sg-host.com/wp-content/uploads/2025/03/Goldfinch-Gatherings-Dorset-Networking-1.jpg',
    sourceId: `${SOURCE_PREFIX}:goldfinch-poole:2026-12-08`,
  },
  {
    organiserKey: 'goldfinch',
    title: 'Christmas Lunch – Bournemouth – 15 Dec 2026',
    titleMatch: 'Christmas Lunch | Tuesday 15th December',
    eventType: 'Meeting',
    date: '2026-12-15T12:00:00',
    endDate: '2026-12-15T15:00:00',
    venue: 'The Green House Hotel',
    addressLine1: '4 Grove Road',
    city: 'Bournemouth',
    postcode: 'BH1 3AX',
    description: `The Christmas party self-employed business owners actually get — with other fabulous Goldfinch Gatherings members.

Three-course lunch plus tea & coffee included; drinks purchased separately. 12pm arrival; food 12.30–2.30pm. Free parking.`,
    priceLabel: '£49.50',
    bookingUrl:
      'https://goldfinchgatherings.co.uk/product/christmas-lunch-tuesday-15th-december-bournemouth-dorset/',
    imageUrl:
      'https://christinas164.sg-host.com/wp-content/uploads/2025/03/Goldfinch-Gatherings-Dorset-Networking-1.jpg',
    sourceId: `${SOURCE_PREFIX}:goldfinch-xmas:2026-12-15`,
  },
  {
    organiserKey: 'grafters',
    title: 'Grafters Henley-on-Thames – FREE Visitor Day',
    titleMatch: 'Grafters Henley-on-Thames',
    eventType: 'Meeting',
    date: '2026-12-09T08:30:00',
    endDate: '2026-12-09T10:00:00',
    venue: 'Henley Rugby Club',
    addressLine1: 'Dry Leas, Marlow Road',
    city: 'Henley-on-Thames',
    postcode: 'RG9 2JA',
    description: `Last Grafters Henley-on-Thames meeting of 2026 — construction and property professionals welcome.

One exclusive seat per trade. First two visits completely FREE. Build genuine referral relationships with local construction and property pros.`,
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.com/e/grafters-henley-on-thames-free-business-networking-visitor-day-tickets-2004369870238',
    imageUrl: 'https://cdn.evbuc.com/images/1197251340/2556769830971/1/original.20261104-120121',
    sourceId: `${SOURCE_PREFIX}:grafters-henley:2026-12-09`,
  },
  {
    organiserKey: 'grafters',
    title: 'Grafters Southampton – LAST Visitor Day of 2026',
    titleMatch: 'Grafters Southampton',
    eventType: 'Meeting',
    date: '2026-12-10T08:30:00',
    endDate: '2026-12-10T10:00:00',
    venue: 'DoubleTree by Hilton Southampton',
    addressLine1: 'Bracken Place',
    city: 'Southampton',
    postcode: 'SO16 3RB',
    description: `Grafters Southampton visitor day for construction and property business owners — one seat per discipline.

Friendly welcome, introduce your business, discover how Grafters works. First visit completely FREE, no obligation.`,
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.com/e/grafters-southampton-last-visitor-day-of-2026-tickets-2004370241348',
    imageUrl: 'https://cdn.evbuc.com/images/1197251888/2556769830971/1/original.20261104-121236',
    sourceId: `${SOURCE_PREFIX}:grafters-soton:2026-12-10`,
  },
  {
    organiserKey: 'grafters',
    title: 'Grafters Bournemouth – Last Visitor Day of 2026',
    titleMatch: 'Grafters Bournemouth',
    eventType: 'Meeting',
    date: '2026-12-11T08:30:00',
    endDate: '2026-12-11T10:00:00',
    venue: 'SmartBase',
    addressLine1: 'Target Road',
    city: 'East Parley',
    postcode: 'BH23 6NW',
    description: `Grafters Bournemouth FREE visitor day for construction and property professionals. One seat per trade. Free parking. No obligation to join.`,
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.com/e/grafters-bournemouth-last-visitor-day-of-2026-tickets-2004371438930',
    imageUrl: 'https://cdn.evbuc.com/images/1197251340/2556769830971/1/original.20261104-120121',
    sourceId: `${SOURCE_PREFIX}:grafters-bmth:2026-12-11`,
  },
  {
    organiserKey: 'grafters',
    title: 'Grafters Bicester – LAST Visitor Day of 2026',
    titleMatch: 'Grafters BICESTER',
    eventType: 'Meeting',
    date: '2026-12-16T08:30:00',
    endDate: '2026-12-16T10:00:00',
    venue: 'Bicester Hotel Golf and Spa',
    addressLine1: 'Green Lane',
    city: 'Chesterton',
    postcode: 'OX26 1TH',
    description: `Grafters Bicester FREE networking for construction and property professionals. One exclusive seat per trade. Tea and coffee included.`,
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.com/e/grafters-bicester-last-visitor-day-of-2026-tickets-2004372349654',
    imageUrl: 'https://cdn.evbuc.com/images/1197251340/2556769830971/1/original.20261104-120121',
    sourceId: `${SOURCE_PREFIX}:grafters-bicester:2026-12-16`,
  },
  {
    organiserKey: 'greenEconomy',
    title: 'Green Economy Networking Bolton',
    titleMatch: 'Green Economy Networking Bolton',
    eventType: 'Meeting',
    date: '2027-01-15T09:30:00',
    endDate: '2027-01-15T12:30:00',
    venue: 'Bolton Wanderers FC Toughsheet Community Stadium',
    addressLine1: 'Burnden Way',
    city: 'Bolton',
    postcode: 'BL6 6JW',
    description: `Green Economy Networking for the green technologies and environmental services sector — and those wanting to work more closely with it.

Network with installers and providers, hear short presentations, and learn how Green Economy and partners can help your business grow. Free. Speakers include SP Electricity North West, NatWest, Solar Nerd and Green Economy.`,
    priceLabel: 'Free',
    bookingUrl: 'https://www.eventbrite.co.uk/e/green-economy-networking-bolton-tickets-2004357465134',
    imageUrl: 'https://cdn.evbuc.com/images/1188907259/1896881921343/1/original.20260715-092104',
    sourceId: `${SOURCE_PREFIX}:green-bolton:2027-01-15`,
  },
  {
    organiserKey: 'grow',
    title: 'GROW Business Network Event – Winter Social',
    titleMatch: 'GROW Business Network Event - Winter Social',
    eventType: 'Meeting',
    date: '2026-12-17T14:00:00',
    endDate: '2026-12-17T17:00:00',
    venue: 'The Mezzanine, Ormskirk Food & Drink Market',
    addressLine1: 'Moorgate',
    city: 'Ormskirk',
    postcode: 'L39 4RT',
    description: `GROW Christmas Social — Generate Revenue, Opportunities, Work.

Free festive networking at The Mezzanine, Ormskirk Food & Drink Market. Wear a Christmas jumper, bar open, food available. Celebrate another year of growth and collaboration.`,
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/grow-business-network-event-winter-social-tickets-1981011682269',
    imageUrl: 'https://cdn.evbuc.com/images/747504729/1108381456033/1/original.20240419-102258',
    sourceId: `${SOURCE_PREFIX}:grow-xmas:2026-12-17`,
  },
  {
    organiserKey: 'hmbiz',
    title: 'Herefordshire means Christmas',
    titleMatch: 'Herefordshire means Christmas',
    eventType: 'Meeting',
    date: '2026-12-16T10:00:00',
    endDate: '2026-12-16T15:30:00',
    venue: 'Belmont Abbey',
    addressLine1: 'Ruckhall Lane',
    city: 'Hereford',
    postcode: 'HR2 9RZ',
    description: `Herefordshire Means Christmas at Belmont Abbey Chapter House.

Free members-only Christmas networking 10am–12pm, then lunch from 12.30pm open to members and non-members (Members £35 + VAT; Non-Members £50 + VAT) with a delicious 2-course meal.`,
    priceLabel: 'From £35',
    bookingUrl: 'https://www.eventbrite.co.uk/e/herefordshire-means-christmas-tickets-2002804591447',
    imageUrl: 'https://cdn.evbuc.com/images/1194908047/253903952860/1/original.20261002-140841',
    sourceId: `${SOURCE_PREFIX}:hmbiz-xmas:2026-12-16`,
  },
  {
    organiserKey: 'femaleBizNet',
    title: 'Quietly Confident Business Summit 2027',
    titleMatch: 'Quietly Confident Business Summit',
    eventType: 'Conference',
    eventFormat: 'Online',
    date: '2027-01-11T09:00:00',
    endDate: '2027-01-18T17:00:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description: `Quietly Confident Business Summit — make 2027 your most joyful year in business without hustling harder or being someone you're not.

Online in January: 20 speakers, live Q&As, networking and guided planning. Workshop days 13–14 Jan, mastermind Q&As 15 Jan, networking 11 Jan, planning session 18 Jan. Promo code SUMMIT2027 for £37 before year-end.`,
    priceLabel: '£37',
    bookingUrl: 'https://femalebusinessnetwork.co.uk/summit',
    imageUrl: 'https://img1.wsimg.com/isteam/ip/2374f4cd-7cae-44d2-b39f-ee45fb579812/FBN%20landscape.png',
    sourceId: `${SOURCE_PREFIX}:fbn-summit:2027-01-11`,
  },
];

const HOLIDAY_SKIP = new Set(['2026-12-25', '2027-01-01']);

// Harrogate weekly Fridays Dec 2026 – Mar 2027 (skip Christmas / New Year)
for (const day of fridays('2026-12-05', 16)) {
  if (HOLIDAY_SKIP.has(day)) continue;
  EVENTS.push({
    organiserKey: 'harrogateBg',
    title: 'Harrogate Business Group – Breakfast Networking',
    titleMatch: 'Harrogate Business Group',
    eventType: 'Meeting',
    date: `${day}T07:15:00`,
    endDate: `${day}T09:00:00`,
    venue: 'Cedar Court Hotel Harrogate',
    addressLine1: 'Park Parade',
    city: 'Harrogate',
    postcode: 'HG1 5AH',
    description: `Harrogate Business Group meets every Friday at Cedar Court Hotel for professional learning, growth and breakfast networking.

Informal coffee networking, 60-second pitches, full English/continental breakfast, short presentation and workshop. Building relationships and opportunities — not the same old networking group. Visitors £14 pay at reception.`,
    priceLabel: '£14',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/harrogate-business-group-professional-learning-growth-and-development-tickets-512822113747',
    imageUrl: 'https://www.google.com/s2/favicons?domain=harrogatebusinessgroup.co.uk&sz=128',
    sourceId: `${SOURCE_PREFIX}:hbg:${day}`,
  });
}

// Harald BNI weekly Fridays (skip Christmas / New Year)
for (const day of fridays('2026-12-05', 16)) {
  if (HOLIDAY_SKIP.has(day)) continue;
  EVENTS.push({
    organiserKey: 'haraldBni',
    title: 'BNI Harald (Stockton) Weekly Meeting',
    titleMatch: 'BNI Harald (Stockton)',
    eventType: 'Meeting',
    date: `${day}T06:30:00`,
    endDate: `${day}T08:30:00`,
    venue: 'Brunel Group House',
    addressLine1: '9 Falcon Court, Preston Farm Industrial Estate',
    city: 'Stockton-on-Tees',
    postcode: 'TS18 3TS',
    description: `Harald is a leading BNI chapter in the North East — consistently top 10 nationwide, passing in excess of £3.6 million of new business annually.

Meet every Friday 6.30–8.30am at Brunel Group House, Stockton. One person per professional specialty. Visitors may attend twice before deciding on membership. Register via BNI Durham & Teesside.`,
    priceLabel: 'Apply Now',
    bookingUrl: 'https://bni-dt.co.uk/en-GB/visitorregistration?chapterId=10313',
    imageUrl: 'https://bni-dt.co.uk/images/bni-logo.png',
    sourceId: `${SOURCE_PREFIX}:harald:${day}`,
  });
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
  const priceLabel = normalizeExternalPriceLabel(spec.priceLabel);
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
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: spec.eventFormat || 'In person',
    listingStatus: 'published',
    description: spec.description,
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
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: [${spec.organiserKey}] ${spec.title} | ${String(spec.date).slice(0, 16)} | ${spec.priceLabel}`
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

  for (const ev of events) {
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(sb, ev.id, spec);
  }

  console.log(`  · published ${events.length}: ${spec.title} (${String(spec.date).slice(0, 10)})`);
  return events[0];
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log(`Wave 2: ${EVENTS.length} events.\n`);

  const orgIds = [...new Set(EVENTS.map((e) => ORGS[e.organiserKey]))];
  const { data: orgs, error } = await sb.from('organisers').select('id,name,listing_status').in('id', orgIds);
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
  console.log('');

  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }
  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
