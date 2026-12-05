#!/usr/bin/env node
/**
 * F–H wave 3: G/H empty organisers with public dated events + real cover images.
 * Also patches wave-2 Harrogate/Harald/FSB image quality when --apply.
 *
 * Usage:
 *   node scripts/import-f-h-wave3-events.js
 *   node scripts/import-f-h-wave3-events.js --apply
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
const SOURCE_PREFIX = 'f-h-wave3';

/** Prefer clean original CDN path (drop Eventbrite transform query). */
function cleanImage(url) {
  const v = eventImageDbValue(url);
  if (!v) return null;
  return v.split('?')[0];
}

const EVENTS = [
  {
    organiserId: 'ea73c0ad-7055-45be-b9c5-3be8d462aefb',
    title: 'GMECN Network Event',
    titleMatch: 'GMECN Network Event',
    eventType: 'Meeting',
    date: '2026-12-14T10:00:00',
    endDate: '2026-12-14T13:00:00',
    venue: 'St Thomas Centre',
    addressLine1: 'Ardwick Green North',
    city: 'Manchester',
    postcode: 'M12 6FZ',
    description: `Welcome to the GMEC Network Meeting! Join GMECN for half a day of networking, learning, and collaboration at the St Thomas Centre on Mon 14th December 2026.

This event is a great opportunity to share ideas, gain insights, and build relationships with others in the field. It has been a fantastic year for GMECN and its members, in particular the launch of the GMECN Hubs Programme, working with global majority led partners across Greater Manchester.

The keynote is from GM Mayor Bev Craig on race equity plans for Greater Manchester, plus Meet the Funders sessions, Human Rights Week activity, Info Exchange and a networking lunch.`,
    priceLabel: 'Free',
    bookingUrl: 'https://www.eventbrite.co.uk/e/gmecn-network-event-tickets-2000472586357',
    imageUrl: 'https://cdn.evbuc.com/images/1193175884/2672813268431/1/original.20260910-160648',
  },
  {
    organiserId: '26922b29-7096-43f7-a86b-d4faa428041d',
    title: 'Harpenden Connect Networking Meeting December 2026',
    titleMatch: 'Harpenden Connect Networking',
    eventType: 'Meeting',
    date: '2026-12-10T10:00:00',
    endDate: '2026-12-10T11:30:00',
    venue: 'Lewis Restaurant at Rothamsted Conference Centre',
    addressLine1: 'West Common',
    city: 'Harpenden',
    postcode: 'AL5 2JQ',
    description: `Harpenden Connect is a local business networking group covering Harpenden and the surrounding area. We meet monthly and the group provides an excellent opportunity for local business owners to promote themselves and create new working relationships.

The group meets the second Thursday of the month from 10am to 11:30am in the Lewis Restaurant inside the Rothamsted Research Conference Centre.

We are currently a free group with no fees and free parking — the only cost is your coffee and pastry.`,
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/harpenden-connect-networking-meeting-december-2026-tickets-1976466110341',
    imageUrl: 'https://cdn.evbuc.com/images/916297993/525141113753/1/original.20241212-134258',
  },
  {
    organiserId: '6bb9f207-3079-48d2-b77a-76edf9e74c7d',
    title: 'A Lunch with the Lieutenant-Governor',
    titleMatch: 'Lunch with the Lieutenant-Governor',
    eventType: 'Meeting',
    date: '2026-12-10T12:00:00',
    endDate: '2026-12-10T14:00:00',
    venue: 'Old Government House',
    addressLine1: "St Ann's Place",
    city: 'St Peter Port',
    postcode: 'GY1 2NU',
    description: `As his term as Lieutenant-Governor draws to a close, His Excellency joins Guernsey Chamber for a festive lunch reflecting on his time serving the Bailiwick and looking ahead to what comes next for our islands.

We'll explore what he has learned about Guernsey, Alderney and Sark from a uniquely independent vantage point; where the Bailiwick's greatest strengths and opportunities lie; how relationships across the Channel Islands might evolve; and reflections on the people, projects and places that have defined his time in office.

Sponsored by Dorey Financial Modelling.`,
    priceLabel: 'Members £30 / Non-members £45',
    bookingUrl: 'https://guernseychamber.glueup.com/event/a-lunch-with-the-lieutenant-governor-192481/',
    imageUrl:
      'https://guernseychamber.glueup.com/resources/public/images/fixed-width/600/486a88dd-38f5-425f-874d-4a0f41a45917.png',
  },
  {
    organiserId: 'b6fc8bfc-7c71-4b30-b006-f5598ad831ff',
    title: 'Christmas networking – Hammersmith',
    titleMatch: 'Christmas networking',
    eventType: 'Meeting',
    date: '2026-12-09T09:00:00',
    endDate: '2026-12-09T11:00:00',
    venue: "Sam's Riverside",
    addressLine1: '1 Crisp Road',
    city: 'London',
    postcode: 'W6 9DN',
    description: `Come and round off the year at our Christmas breakfast networking event at the gorgeous Sam's Riverside on Wednesday 9 December.

Book now to meet local businesses, network with others working in and around Hammersmith and Fulham, and discover partners and local contacts you never knew existed.

Whether you're a seasoned networker or looking to start building your network in Hammersmith and Fulham, we promise you a very warm welcome. Kindly supported by Sam's Riverside.`,
    priceLabel: 'From £10',
    bookingUrl: 'https://tickets.hammersmithnetworking.co.uk/events/hammersmithbusinessnetworking/2514345',
    imageUrl:
      'https://uploads.tickettailorassets.com/c_scale,w_800/v1/production/userfiles/qvrijdpevctzj4sk7nqz.jpg',
  },
  {
    organiserId: 'b6fc8bfc-7c71-4b30-b006-f5598ad831ff',
    title: 'Breakfast networking – January (White City)',
    titleMatch: 'Breakfast networking – January',
    eventType: 'Meeting',
    date: '2027-01-13T09:00:00',
    endDate: '2027-01-13T11:00:00',
    venue: 'BloomsYard White City',
    addressLine1: '195 Wood Lane',
    city: 'London',
    postcode: 'W12 7FQ',
    description: `Come and join us for our first breakfast networking event of the year at new venue BloomsYard White City, on Wednesday 13 January 2027.

Book now to meet local businesses, network with others working in and around Hammersmith and Fulham, and discover partners and local contacts you never knew existed.

Whether you're a seasoned networker or looking to start building your network, we promise you a very warm welcome.`,
    priceLabel: 'From £10',
    bookingUrl: 'https://tickets.hammersmithnetworking.co.uk/events/hammersmithbusinessnetworking/2557085',
    imageUrl:
      'https://uploads.tickettailorassets.com/c_scale,w_800/v1/production/userfiles/rjzxskx2fdv8b9fdc65f.jpg',
  },
  {
    organiserId: 'b6fc8bfc-7c71-4b30-b006-f5598ad831ff',
    title: 'Flat White Friday Fulham | January 2027',
    titleMatch: 'Flat White Friday Fulham',
    eventType: 'Meeting',
    date: '2027-01-22T10:30:00',
    endDate: '2027-01-22T12:00:00',
    venue: 'The Clarion Cafe',
    addressLine1: 'The Fulham Centre, 20 Fulham Broadway',
    city: 'London',
    postcode: 'SW6 1AH',
    description: `Join us for our informal coffee and networking event – Flat White Friday!

Whether you're a seasoned networker or you'd like to extend your business network in Hammersmith & Fulham, come and join us for a fun and friendly event to meet new people. For this event, we're heading to The Clarion Cafe at Huddle Fulham — stay on afterwards and use the co-working space at no extra charge.

Every ticket includes your first tea/coffee.`,
    priceLabel: '£10',
    bookingUrl: 'https://tickets.hammersmithnetworking.co.uk/events/hammersmithbusinessnetworking/2545855',
    imageUrl:
      'https://uploads.tickettailorassets.com/c_scale,w_800/v1/production/userfiles/j6xzqruovpo9zdtukvru.jpg',
  },
  {
    organiserId: 'e1bb058f-a84c-4d29-b03c-fe1e5e42c125',
    title: 'Step Out: Monthly Business Netwalking in Harrogate',
    titleMatch: 'Step Out: Monthly Business Netwalking',
    eventType: 'Meeting',
    date: '2026-12-11T08:45:00',
    endDate: '2026-12-11T10:00:00',
    venue: 'Valley Gardens',
    addressLine1: 'Valley Drive',
    city: 'Harrogate',
    postcode: 'HG1 2SZ',
    description: `Join Artus Digital & Harrogate Chamber for Step Out: a free monthly business netwalk through Valley Gardens. Connect in fresh air!

Held on the second Friday of every month, it offers a relaxed, informal space to make new connections, catch up with peers and get moving before the workday begins. Walking side-by-side naturally takes the pressure off business conversations — no awkward pitches and no forced intros.

Meet from 08.45 at the main bottom entrance of Valley Gardens, set off at 09.05 through Valley Gardens and the Pinewoods toward RHS Harlow Carr, and return by 10.00. Rain or shine.`,
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/step-out-monthly-business-netwalking-in-harrogate-tickets-2001203808462',
    imageUrl: 'https://cdn.evbuc.com/images/1195778948/265091489236/1/original.20261014-135053',
  },
  {
    organiserId: '8b82b227-b0bd-452b-9a03-adad53542777',
    title: 'Hashtag Business Club Online Networking',
    titleMatch: 'Hashtag Business Club Online',
    eventType: 'Meeting',
    eventFormat: 'Online',
    date: '2026-12-08T10:00:00',
    endDate: '2026-12-08T11:00:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description: `Welcome to the Hashtag Business Club Online Networking event! Connect with like-minded professionals from around the world from the comfort of your own home.

Join us for a session filled with virtual networking opportunities. Share your experiences, exchange ideas, and make valuable connections that can help take your business to the next level.

Agenda: Welcome (10:00–10:05), Around the Room introductions (10:05–10:55), and Swapping Virtual Cards (10:55–11:00). Hosted by Andrew Charlton and Steven J Innes.`,
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/hashtag-business-club-online-networking-tickets-1113574062999',
    imageUrl: 'https://cdn.evbuc.com/images/1170368655/162608350028/1/original.20251107-002613',
  },
  {
    organiserId: '8b82b227-b0bd-452b-9a03-adad53542777',
    title: 'Connect Networking Liverpool',
    titleMatch: 'Connect Networking Liverpool',
    eventType: 'Meeting',
    date: '2027-01-13T10:00:00',
    endDate: '2027-01-13T11:30:00',
    venue: 'BOXPARK Liverpool',
    addressLine1: 'Brewery Village, Beaufort Street',
    city: 'Liverpool',
    postcode: 'L8 5XJ',
    description: `Connect Networking Liverpool takes place on Wednesday 13 January 2027 at BOXPARK Liverpool. Doors open at 10:00.

Hashtag Events' Connect Networking pop-ups are 90-minute, low-pressure face-to-face sessions with no memberships, no quotas and no forced pitches — just relaxed contact-building for sole traders, startups and local firms.

Parking is available at Cains Brewery Car Park (approx. one minute walk; postcode L8 5AF).`,
    priceLabel: 'Free',
    bookingUrl: 'https://www.eventbrite.co.uk/e/connect-networking-liverpool-tickets-2003320623914',
    imageUrl: 'https://cdn.evbuc.com/images/1195650403/162608350028/1/original.20261012-233737',
  },
  {
    organiserId: 'f702168c-0d30-4638-ae0c-283025e677e5',
    title: 'Festive Afternoon Tea – Highland Business Women',
    titleMatch: 'Festive Afternoon Tea',
    eventType: 'Meeting',
    date: '2026-12-17T14:30:00',
    endDate: '2026-12-17T16:30:00',
    venue: 'Lochardil House',
    addressLine1: 'Stratherrick Road',
    city: 'Inverness',
    postcode: 'IV2 4LF',
    description: `Come and join us for our final event of the year — festive fun and a delicious afternoon tea at the Lochardil House Hotel.

Whether you're part of a big team, a small business or flying solo, everyone deserves a Christmas celebration. If you're self-employed or usually miss out on the office Christmas party, why not make this yours?

An afternoon of festive treats, plenty of laughs and great company as we round off the year together. Come on your own, bring a colleague or invite a friend.`,
    priceLabel: 'Members £36.25 / Non-members £46.50',
    bookingUrl: 'https://www.tickettailor.com/events/highlandbusinesswomen/2353246',
    imageUrl:
      'https://hbw.scot/wp-content/uploads/2026/08/festive-afternoon-tea-the-alverton-hotel-truro-cornwall-scaled-1.jpg',
  },
  {
    organiserId: '24ae4370-0bcc-41fe-a887-6d169e345f01',
    title: 'How DOES she do it Networking – Woking – December',
    titleMatch: 'How DOES she do it Networking - Woking - December',
    eventType: 'Meeting',
    date: '2026-12-07T10:00:00',
    endDate: '2026-12-07T12:00:00',
    venue: 'Bacaro',
    addressLine1: '44 Commercial Way, Unit 5',
    city: 'Woking',
    postcode: 'GU21 6HW',
    description: `Soul-centred networking for business-owning women (and those thinking about their next steps) hosted by Jo Ferrone of How DOES she do it?!

Join us for a jam-packed morning filled with positive energy, support and inspiration — a unique networking experience connecting fellow business-owning women in Woking, Surrey.

If you haven't been to a networking event before and you're anxious about attending, please don't worry — it is very relaxed and Jo promises to look after you. Jo will be your end-of-year speaker. Hot and cold drinks can be purchased on arrival.`,
    priceLabel: '£20',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/how-does-she-do-it-networking-woking-december-tickets-2005914138185',
    imageUrl: 'https://howdoesshedoit.life/wp-content/uploads/2024/12/HDSDINetworkingWebsite.png',
  },
  {
    organiserId: '24ae4370-0bcc-41fe-a887-6d169e345f01',
    title: 'How DOES she do it Networking – Basingstoke – December',
    titleMatch: 'How DOES she do it Networking - Basingstoke - December',
    eventType: 'Meeting',
    date: '2026-12-15T10:00:00',
    endDate: '2026-12-15T12:00:00',
    venue: 'Cosy Club',
    addressLine1: 'Festival Place',
    city: 'Basingstoke',
    postcode: 'RG21 7BA',
    description: `Soul-centred networking for business-owning women hosted by Jo Ferrone of How DOES she do it?!

A unique networking experience connecting fellow business-owning women in Basingstoke, Hampshire. Jo believes it's so important to get out of the office or house and speak to others in real life.

We welcome a fabulous speaker each month and Jo will be your end-of-year speaker. Tickets cover entry — hot and cold drinks can be purchased on arrival.`,
    priceLabel: '£20',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/how-does-she-do-it-networking-basingstoke-december-tickets-2005919795105',
    imageUrl: 'https://howdoesshedoit.life/wp-content/uploads/2024/12/HDSDINetworkingWebsite.png',
  },
  {
    organiserId: '24ae4370-0bcc-41fe-a887-6d169e345f01',
    title: 'How DOES she do it Networking – Woking – January',
    titleMatch: 'How DOES she do it Networking - Woking - January',
    eventType: 'Meeting',
    date: '2027-01-08T10:00:00',
    endDate: '2027-01-08T12:00:00',
    venue: 'Bacaro',
    addressLine1: '44 Commercial Way, Unit 5',
    city: 'Woking',
    postcode: 'GU21 6HW',
    description: `Soul-centred networking for business-owning women hosted by Jo Ferrone of How DOES she do it?!

Connect with fellow business-owning women in Woking, Surrey at Bacaro. Relaxed welcome if you're new to networking — Jo looks after first-timers.

Sallie King will be sharing a talk with guests. Tickets cover entry; hot and cold drinks purchased on arrival.`,
    priceLabel: '£20',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/how-does-she-do-it-networking-woking-january-tickets-2005920374839',
    imageUrl: 'https://howdoesshedoit.life/wp-content/uploads/2024/12/HDSDINetworkingWebsite.png',
  },
  {
    organiserId: '24ae4370-0bcc-41fe-a887-6d169e345f01',
    title: 'How DOES she do it Networking – Epsom – January',
    titleMatch: 'How DOES she do it Networking - Epsom - January',
    eventType: 'Meeting',
    date: '2027-01-12T10:00:00',
    endDate: '2027-01-12T12:00:00',
    venue: 'Caballo Lounge',
    addressLine1: '11 High Street',
    city: 'Epsom',
    postcode: 'KT19 8DA',
    description: `Soul-centred networking for business-owning women hosted by Jo Ferrone of How DOES she do it?!

Connect with fellow business-owning women in Epsom, Surrey. Relaxed and welcoming if you're new to networking.

Sallie King will be sharing a talk with guests. Tickets cover entry; hot and cold drinks purchased on arrival.`,
    priceLabel: '£20',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/how-does-she-do-it-networking-epsom-january-tickets-2005921836210',
    imageUrl: 'https://howdoesshedoit.life/wp-content/uploads/2024/12/HDSDINetworkingWebsite.png',
  },
  {
    organiserId: 'f8f8e4e0-845b-4875-87fe-dda1a011a810',
    title: 'HOT Networking at Elsie Whiteley Innovation Centre',
    titleMatch: 'HOT Networking at Elsie Whiteley',
    eventType: 'Meeting',
    date: '2026-12-09T08:00:00',
    endDate: '2026-12-09T10:00:00',
    venue: 'The Elsie Whiteley Innovation Centre',
    addressLine1: 'Hopwood Lane',
    city: 'Halifax',
    postcode: 'HX1 5ER',
    description: `HOT Networking is a monthly networking event at Elsie Whiteley Innovation Centre on the 2nd Wednesday of the month — 8am–10am.

Plenty of time to network and talk to people, plus insightful talks that can boost the way you work and your business.

Hosted by local Calderdale charity Halifax Opportunities Trust in partnership with Mid Yorkshire Chamber of Commerce & AD:Venture. Agenda: 8:00–8:30 networking; 8:30–9:00 welcome; 9:00–9:30 talk and Q&A; 9:30–10:00 networking.`,
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/hot-networking-at-elsie-whiteley-innovation-centre-tickets-1978578260840',
    imageUrl: 'https://cdn.evbuc.com/images/1198521378/122277600249/1/original.20261123-101703',
  },
  {
    organiserId: '9ee615c3-c057-4b0e-b054-d49b87f8bdd9',
    title: 'Hive Networking – Thornbury',
    titleMatch: 'Hive Networking',
    eventType: 'Meeting',
    date: '2026-12-09T09:00:00',
    endDate: '2026-12-09T12:00:00',
    venue: 'The Swan Inn',
    addressLine1: '17 High Street, Thornbury',
    city: 'Bristol',
    postcode: 'BS35 2AE',
    description: `We are a business networking group meeting every other week in the Swan Pub Thornbury. Breakfast is included in the meeting fee of £10.

We are a not-for-profit networking group run and owned by the members. We start networking at 9am in the function room upstairs. Around 9:30 breakfast arrives and we get the meeting underway. We wrap up around midday.

Best parking is in Rock Street Car Park (SAT NAV BS35 2FH) — pay & display. Enter the pub from the rear road entrance.`,
    priceLabel: '£10',
    bookingUrl: 'https://www.eventbrite.co.uk/e/hive-networking-tickets-863599398047',
    imageUrl: 'https://hivenetworking.co.uk/wp-content/uploads/2024/10/home-page-2.jpg',
  },
  {
    organiserId: '6e3e85fa-d0cb-4c6f-9892-8b8f1a4865d4',
    title: 'Hull & East Yorkshire Manufacturing Network: Christmas Networking',
    titleMatch: 'Hull & East Yorkshire Manufacturing Network',
    eventType: 'Meeting',
    date: '2026-12-10T08:30:00',
    endDate: '2026-12-10T10:30:00',
    venue: 'Aura Innovation Centre',
    addressLine1: 'Meadow Road',
    city: 'Kingston upon Hull',
    postcode: 'HU13 0GD',
    description: `Join Hull and East Yorkshire manufacturers for festive networking, good conversation and new connections in person.

Early morning start at 8:30am with a hot sandwich and refreshments before work. Short sessions on the free Manufacturing Performance Review Programme and reducing energy costs, then peer networking with HEY Business Growth Hub, Invest Hull, Invest East Yorkshire, Made Smarter and Growing Places Funds.

Limited places for manufacturing businesses.`,
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/hull-east-yorkshire-manufacturing-network-christmas-networking-event-tickets-2004430532681',
    imageUrl: 'https://cdn.evbuc.com/images/1197595894/3004036385135/1/original.20261109-145501',
  },
  {
    organiserId: 'f9a62529-29bb-4d7e-9373-18bfaaa6ad06',
    title: 'The South East Homebuilding & Renovating Show 2027',
    titleMatch: 'Homebuilding & Renovating Show 2027',
    eventType: 'Conference',
    date: '2027-01-16T10:00:00',
    endDate: '2027-01-17T16:30:00',
    venue: 'Farnborough International Exhibition & Conference Centre',
    addressLine1: 'Trenchard Way',
    city: 'Farnborough',
    postcode: 'GU14 6TQ',
    description: `The Homebuilding & Renovating Show is the place to go for anyone who has a home project — big or small. For over 30 years, we've been bringing together the very best experts, advice, and products to help you move forward with confidence.

From free 1:1 consultations to inspiring talks and hundreds of leading brands under one roof — it's everything you need to turn your vision into reality.

Saturday 16 January 2027, 10am–5pm; Sunday 17 January 2027, 10am–4.30pm. Free parking.`,
    priceLabel: 'Advance £8',
    bookingUrl: 'https://registration.homebuildingshow.co.uk/Forms/Form.aspx?FormRef=Hom17Consumer',
    imageUrl:
      'https://cdn.asp.events/CLIENT_Future_P_DE4B06E3_5056_B739_54BDCF002C5DE467/sites/farnborough-homebuilding-/media/hero-header/Farnborough_2027_HBR230.build_costs.hbr196_rp_greene_john_and_patsy_greene_040_web.jpg',
  },
  {
    organiserId: 'bac0fa22-3e59-4bc8-8dff-d5d6054dd124',
    title: 'Birmingham Business Networking by Holland & Co',
    titleMatch: 'Birmingham Business Networking by Holland',
    eventType: 'Meeting',
    date: '2026-12-10T18:00:00',
    endDate: '2026-12-10T19:00:00',
    venue: 'Manahatta',
    addressLine1: '10 Temple Street',
    city: 'Birmingham',
    postcode: 'B2 5BN',
    description: `Join us at the Birmingham Small Business Meetup for an engaging Business Strategy Workshop tailored for small business owners — insights and actionable strategies to grow and scale effectively.

Network with like-minded entrepreneurs, share experiences, and gain valuable advice. Arranged by Holland & Co Chartered Accountants.`,
    priceLabel: 'Free',
    bookingUrl: 'https://www.meetup.com/birmingham-small-business-meetup/events/rjbgttyjcqbnb/',
    imageUrl: 'https://secure.meetupstatic.com/photos/event/a/0/c/9/highres_525041161.jpeg',
  },
  {
    organiserId: 'bac0fa22-3e59-4bc8-8dff-d5d6054dd124',
    title: 'Birmingham Business Networking by Holland & Co',
    titleMatch: 'Birmingham Business Networking by Holland',
    eventType: 'Meeting',
    date: '2026-12-17T18:00:00',
    endDate: '2026-12-17T19:00:00',
    venue: 'Manahatta',
    addressLine1: '10 Temple Street',
    city: 'Birmingham',
    postcode: 'B2 5BN',
    description: `Join us at the Birmingham Small Business Meetup for an engaging Business Strategy Workshop tailored for small business owners — insights and actionable strategies to grow and scale effectively.

Network with like-minded entrepreneurs, share experiences, and gain valuable advice. Arranged by Holland & Co Chartered Accountants.`,
    priceLabel: 'Free',
    bookingUrl: 'https://www.meetup.com/birmingham-small-business-meetup/events/rjbgttyjcqbwb/',
    imageUrl: 'https://secure.meetupstatic.com/photos/event/a/0/c/9/highres_525041161.jpeg',
  },
  {
    organiserId: 'bac0fa22-3e59-4bc8-8dff-d5d6054dd124',
    title: 'Birmingham Business Networking by Holland & Co',
    titleMatch: 'Birmingham Business Networking by Holland',
    eventType: 'Meeting',
    date: '2027-01-07T18:00:00',
    endDate: '2027-01-07T19:00:00',
    venue: 'Manahatta',
    addressLine1: '10 Temple Street',
    city: 'Birmingham',
    postcode: 'B2 5BN',
    description: `Join us at the Birmingham Small Business Meetup for an engaging Business Strategy Workshop tailored for small business owners — insights and actionable strategies to grow and scale effectively.

Network with like-minded entrepreneurs, share experiences, and gain valuable advice. Arranged by Holland & Co Chartered Accountants.`,
    priceLabel: 'Free',
    bookingUrl: 'https://www.meetup.com/birmingham-small-business-meetup/events/rjbgttykccbkb/',
    imageUrl: 'https://secure.meetupstatic.com/photos/event/a/0/c/9/highres_525041161.jpeg',
  },
].map((e) => {
  const imageUrl = cleanImage(e.imageUrl);
  if (!imageUrl) throw new Error('Missing image for ' + e.title);
  const day = String(e.date).slice(0, 10);
  return {
    ...e,
    imageUrl,
    sourceId: `${SOURCE_PREFIX}:${e.organiserId.slice(0, 8)}:${day}:${(e.titleMatch || e.title)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40)}`,
  };
});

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
  if (!spec.imageUrl) {
    console.log(`  · skip (no image): ${spec.title}`);
    return null;
  }

  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: spec.organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log(`  · skip (already listed): ${spec.title} (${String(spec.date).slice(0, 10)})`);
    if (APPLY && plan.existingRows[0]) {
      await applyLinkOut(sb, plan.existingRows[0].id, spec);
      await sb
        .from('events')
        .update({ image_url: eventImageDbValue(spec.imageUrl) })
        .eq('id', plan.existingRows[0].id);
    }
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec);
  const base = {
    title: spec.title,
    groupId: spec.organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: spec.eventFormat || 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue,
    addressLine1: geo.addressLine1,
    city: geo.city,
    postcode: geo.postcode,
    attendanceMode: 'tickets',
    photoUrl: spec.imageUrl,
  };

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: ${spec.title} | ${String(spec.date).slice(0, 16)} | ${spec.priceLabel} | img=${spec.imageUrl.slice(0, 60)}`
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
    image_url: eventImageDbValue(spec.imageUrl),
    photo_url: eventImageDbValue(spec.imageUrl),
  };
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;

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
  console.log(`Wave 3: ${EVENTS.length} events (all require imageUrl).\n`);

  const missingImg = EVENTS.filter((e) => !e.imageUrl);
  if (missingImg.length) {
    console.error('Refuse to proceed — missing images:', missingImg.map((e) => e.title));
    process.exit(1);
  }

  const orgIds = [...new Set(EVENTS.map((e) => e.organiserId))];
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
