#!/usr/bin/env node
/**
 * Seed upcoming Chartered Institute of Fundraising events onto the published
 * CIOF organiser pages (staff Link Out import).
 *
 * Sources: ciof.org.uk learning calendar + Eventbrite regional pages.
 * Only includes publicly listed events with a start date after Dec 2026.
 *
 * Usage:
 *   node scripts/import-ciof-events.js            # dry-run
 *   node scripts/import-ciof-events.js --apply    # write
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
const SOURCE_PREFIX = 'ciof-coverage';

const ORGS = {
  main: '4fada2f9-a798-43d4-92ba-22b4e4b2387f',
  centralSouth: '2f1f5e39-194f-49e1-b72b-18ac1cdc49b8',
  eastAnglia: '8c11066a-80cb-4ee9-8840-15827898c840',
  eastMidlands: 'aa60fa2a-5a70-4d25-af1f-bb1278e10aa1',
  northEast: '5aafd40e-f1eb-420b-bcf4-e64e1253052b',
  northWest: 'ca0fef4c-0134-40a9-8bfa-8dbd2911f84a',
  southWest: '9190ffc8-e8eb-40de-8bf2-7f1ebef632be',
  westMidlands: 'c9a4eafd-9b9c-443b-b98a-d3de600428cb',
  yorkshire: '46fbcb64-e410-4a4a-b00e-8e3436802a3d',
};

const CIOF_BANNER =
  'https://ciof.org.uk/media/i4rjh3zu/55319760481_33f51f9e00_c.jpg?width=1600&height=400&v=1dd094410c7ab50';
const YORKSHIRE_IMG =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1188323831%2F220883035214%2F1%2Foriginal.20260706-213847?auto=format%2Ccompress&q=75&sharp=10&s=9130f5a8abb96482cb3e3ac28a2992c1';
const SW_IMG =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1197069520%2F26831002437%2F1%2Foriginal.20261102-110540?auto=format%2Ccompress&q=75&sharp=10&s=9272ba2ff1cdbd96a348d866e44ffc45';
const RIF_IMG =
  'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1190803289%2F59190882989%2F1%2Foriginal.20260811-145104?auto=format%2Ccompress&q=75&sharp=10&s=e30e756857422e8adaf98a3be0a00399';
const YORKSHIRE_GROUP_IMG =
  'https://ciof.org.uk/media/zwta3k3w/yorkshire-group-image.jpg?width=640&height=640&format=webp,webp&quality=70&v=1dc9a73365997b0';
const SW_GROUP_IMG =
  'https://ciof.org.uk/media/4zcduqui/canva-rocky-beach-with-cave.jpg?width=640&height=640&format=webp,webp&quality=70&v=1dc9a732be9c750';

/** @type {Array<Record<string, string>>} */
const EVENTS = [
  {
    organiserKey: 'main',
    title: 'Small Charity & Solo Fundraiser Networking (December 2026)',
    titleMatch: 'Small Charity & Solo Fundraiser',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2026-12-08T10:00:00',
    endDate: '2026-12-08T10:45:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description:
      'Connect with fellow small charity and solo fundraisers in a relaxed, hosted Chartered Institute of Fundraising session. Every quarter, CIOF brings together fundraisers who know what it’s like to wear every hat — so you can share experiences, swap ideas, and build connections that matter.\n\nEach 45-minute session is hosted by a member of the CIOF team, with small group breakouts for real conversation. Previous themes have included protecting your wellbeing, ambition vs capacity, managing workloads, and diversifying income.\n\nFree for CIOF individual and organisational members. Book via MyCIOF on the CIOF learning calendar.',
    priceNote: 'Free for CIOF members',
    priceLabel: 'Free',
    bookingUrl:
      'https://ciof.org.uk/learning-and-events-listing/small-charity-solo-fundraiser-networking-sessions-december-2026/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':small-charity-networking:2026-12-08',
  },
  {
    organiserKey: 'main',
    title: 'Trusts Fundraising - Improving your success (Intermediate)',
    titleMatch: 'Trusts Fundraising - Improving your success',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2026-12-07T10:00:00',
    endDate: '2026-12-07T16:30:00',
    venue: 'Online (Zoom)',
    city: 'Online',
    postcode: '',
    description:
      'Chartered Institute of Fundraising intermediate online course for people already approaching grant-making trusts and foundations (typically 12+ months’ experience), or managers supporting that work.\n\nTrusts and foundations account for a major share of voluntary income. This day helps you improve approaches and build a well-honed application — covering guidelines, powerful language and images, using internal information, format and presentation, and critiquing an application with feedback.',
    priceNote: 'Individual members £211 · Non-individual members £277',
    priceLabel: 'From £211',
    bookingUrl:
      'https://ciof.org.uk/learning-and-events-listing/trusts-fundraising-improving-your-success-intermediate-7-dec-26/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':trusts-intermediate:2026-12-07',
  },
  {
    organiserKey: 'main',
    title: 'Copywriting for Fundraising Masterclass',
    titleMatch: 'Copywriting for Fundraising Masterclass',
    eventType: 'Masterclass',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2026-12-08T10:00:00',
    endDate: '2026-12-08T16:30:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description:
      'Whether you write copy for fundraising letters, brochures, emails, web or social, this Chartered Institute of Fundraising online masterclass boosts capability, confidence and results.\n\nJoin fellow fundraisers for a day packed with fresh ideas, expert insights and advanced techniques. You’ll review more than 100 real-life copy examples and discover which approaches work — and which rarely do. Learn how to plan and write fundraising copy that gets noticed, gets read and gets results, and how to critique copy constructively.\n\nDesigned for people who already have some experience of writing or reviewing fundraising copy.',
    priceNote: 'Individual members £349 · Non-individual members £421',
    priceLabel: 'From £349',
    bookingUrl:
      'https://ciof.org.uk/learning-and-events-listing/copywriting-for-fundraising-masterclass-8-dec-26/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':copywriting-masterclass:2026-12-08',
  },
  {
    organiserKey: 'main',
    title: 'Developing a Legacy Strategy (Management Level)',
    titleMatch: 'Developing a Legacy Strategy',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2026-12-10T10:00:00',
    endDate: '2026-12-10T16:30:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description:
      'Chartered Institute of Fundraising management-level online course to prepare and deliver a detailed legacy strategy, meaningful KPIs, and a cultivation and stewardship programme.\n\nCovers marketplace research, focused legacy messages by generation and channel, objective setting, stewardship of pledgers and enquirers, and activity-driven evaluation. Designed for experienced fundraisers developing a new legacy strategy or focused materials — including those who also hold other responsibilities.',
    priceNote: 'Individual / Remember a Charity £211 · Non-individual £277',
    priceLabel: 'From £211',
    bookingUrl:
      'https://ciof.org.uk/learning-and-events-listing/developing-a-legacy-strategy-management-level-10-dec-26/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':legacy-strategy:2026-12-10',
  },
  {
    organiserKey: 'main',
    title: 'Review and Develop your Portfolio of Fundraising Events',
    titleMatch: 'Review and Develop your Portfolio',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2027-01-21T10:00:00',
    endDate: '2027-01-21T16:30:00',
    venue: 'Online (Zoom)',
    city: 'Online',
    postcode: '',
    description:
      'Chartered Institute of Fundraising online training for fundraisers who want to refresh event fundraising knowledge or review and grow an existing events portfolio.\n\nEvents are a key entry point for organisations. With great stewardship, participants can become long-term donors and advocates. This course helps you build a programme you can manage with the resources you have — aiming for more sign-ups, satisfied supporters, and stronger income.\n\nTopics include reviewing an events portfolio, exploring the market, spotting growth areas, and techniques to increase sign-ups. Suitable if events fundraising is only one part of your role.',
    priceNote: 'Individual members £211 · Non-individual members £277',
    priceLabel: 'From £211',
    bookingUrl:
      'https://ciof.org.uk/learning-and-events-listing/review-and-develop-your-portfolio-of-fundraising-events-21-jan-26/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':events-portfolio-review:2027-01-21',
  },
  {
    organiserKey: 'main',
    title: 'Trust Fundraising - Getting Started',
    titleMatch: 'Trust Fundraising - Getting Started',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2027-01-28T10:00:00',
    endDate: '2027-01-28T16:30:00',
    venue: 'Online (Zoom)',
    city: 'Online',
    postcode: '',
    description:
      'Introductory Chartered Institute of Fundraising online course on fundraising from UK trusts and foundations. Explore how trusts operate, what influences funding decisions, and how to develop strong, targeted applications.\n\nBuild confidence researching funders, developing a compelling case for support, and managing the application and follow-up process. Designed for staff and volunteers with under 12 months’ trust fundraising experience, or anyone building these skills.',
    priceNote: 'Individual members £211 · Non-individual members £277',
    priceLabel: 'From £211',
    bookingUrl:
      'https://ciof.org.uk/learning-and-events-listing/trusts-fundraising-getting-started-28-jan-27/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':trusts-getting-started:2027-01-28',
  },
  {
    organiserKey: 'main',
    title: 'Copywriting for Fundraising Masterclass',
    titleMatch: 'Copywriting for Fundraising Masterclass',
    eventType: 'Masterclass',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2027-02-05T10:00:00',
    endDate: '2027-02-05T16:30:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description:
      'Whether you write copy for fundraising letters, brochures, emails, web or social, this Chartered Institute of Fundraising online masterclass boosts capability, confidence and results.\n\nJoin fellow fundraisers for a day packed with fresh ideas, expert insights and advanced techniques. You’ll review more than 100 real-life copy examples and discover which approaches work — and which rarely do. Learn how to plan and write fundraising copy that gets noticed, gets read and gets results, and how to critique copy constructively.\n\nDesigned for people who already have some experience of writing or reviewing fundraising copy.',
    priceNote: 'Individual members £349 · Non-individual members £421',
    priceLabel: 'From £349',
    bookingUrl:
      'https://ciof.org.uk/learning-and-events-listing/copywriting-for-fundraising-masterclass-5-feb-27/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':copywriting-masterclass:2027-02-05',
  },
  {
    organiserKey: 'main',
    title: 'Innovation and Creativity for Better Fundraising Results',
    titleMatch: 'Innovation and Creativity for Better Fundraising',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2027-02-18T09:30:00',
    endDate: '2027-02-18T16:30:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description:
      'Chartered Institute of Fundraising one-day online course on innovation and creativity for fundraisers. Define what innovation means in practice and learn proven tactics from companies, entrepreneurs and charities you can apply day to day.\n\nLeave with tools to focus ideas, develop personal creativity, build a culture that supports innovation (including when working remotely), and turn high-potential ideas into action with less risk and more impact. For fundraisers in any discipline who want to be more creative and raise more — and for managers leading teams to better results.',
    priceNote: 'Individual members £349 · Non-individual members £421',
    priceLabel: 'From £349',
    bookingUrl:
      'https://ciof.org.uk/learning-and-events-listing/innovation-and-creativity-for-better-fundraising-results-18-feb-27/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':innovation-creativity:2027-02-18',
  },
  {
    organiserKey: 'main',
    title: 'Trusts Fundraising - Improving your success (Intermediate)',
    titleMatch: 'Trusts Fundraising - Improving your success',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2027-03-15T10:00:00',
    endDate: '2027-03-15T16:30:00',
    venue: 'Online (Zoom)',
    city: 'Online',
    postcode: '',
    description:
      'Chartered Institute of Fundraising intermediate online course for people already approaching grant-making trusts and foundations (typically 12+ months’ experience), or managers supporting that work.\n\nTrusts and foundations account for a major share of voluntary income. This day helps you improve approaches and build a well-honed application — covering guidelines, powerful language and images, using internal information, format and presentation, and critiquing an application with feedback.',
    priceNote: 'Individual members £211 · Non-individual members £277',
    priceLabel: 'From £211',
    bookingUrl:
      'https://ciof.org.uk/learning-and-events-listing/trusts-fundraising-improving-your-success-intermediate-15-mar-27/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':trusts-intermediate:2027-03-15',
  },
  {
    organiserKey: 'main',
    title: 'Essentials of Legacy Fundraising',
    titleMatch: 'Essentials of Legacy Fundraising',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2027-03-18T10:00:00',
    endDate: '2027-03-18T16:30:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description:
      'Chartered Institute of Fundraising online course for fundraisers new or relatively new to legacy fundraising. A legacy is often a supporter’s largest gift — worth around £2bn to the sector — yet many charities still lack a legacy strategy.\n\nLearn why people leave gifts in wills, how to handle a sensitive topic, and how to build a simple, effective legacy marketing campaign with minimal investment risk. Covers the marketplace, communication channels, evaluation and realistic KPIs.',
    priceNote: 'Individual / Remember a Charity £211 · Non-individual £277',
    priceLabel: 'From £211',
    bookingUrl:
      'https://ciof.org.uk/learning-and-events-listing/essentials-of-legacy-fundraising-18-mar-27/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':legacy-essentials:2027-03-18',
  },
  {
    organiserKey: 'main',
    title: 'Copywriting for Fundraising Masterclass',
    titleMatch: 'Copywriting for Fundraising Masterclass',
    eventType: 'Masterclass',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2027-03-19T10:00:00',
    endDate: '2027-03-19T16:30:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description:
      'Whether you write copy for fundraising letters, brochures, emails, web or social, this Chartered Institute of Fundraising online masterclass boosts capability, confidence and results.\n\nJoin fellow fundraisers for a day packed with fresh ideas, expert insights and advanced techniques. You’ll review more than 100 real-life copy examples and discover which approaches work — and which rarely do. Learn how to plan and write fundraising copy that gets noticed, gets read and gets results, and how to critique copy constructively.\n\nDesigned for people who already have some experience of writing or reviewing fundraising copy.',
    priceNote: 'Individual members £349 · Non-individual members £421',
    priceLabel: 'From £349',
    bookingUrl:
      'https://ciof.org.uk/learning-and-events-listing/copywriting-for-fundraising-masterclass-19-mar-27/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':copywriting-masterclass:2027-03-19',
  },
  {
    organiserKey: 'main',
    title: 'The Power of Storytelling for Fundraisers',
    titleMatch: 'The Power of Storytelling for Fundraisers',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2027-03-23T09:30:00',
    endDate: '2027-03-23T16:30:00',
    venue: 'Online',
    city: 'Online',
    postcode: '',
    description:
      'Chartered Institute of Fundraising one-day online course on storytelling for fundraisers. A story told well connects, evokes emotion and inspires action — for supporters, volunteers and colleagues.\n\nExplore storytelling structures, practical tips for different audiences, and build confidence by practising real stories. Packed with charity and corporate examples, plus tactics to find stories every day and build a storytelling culture across your organisation.',
    priceNote: 'Individual members £349 · Non-individual members £421',
    priceLabel: 'From £349',
    bookingUrl:
      'https://ciof.org.uk/learning-and-events-listing/the-power-of-storytelling-for-fundraisers-23-mar-27/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':storytelling:2027-03-23',
  },
  {
    organiserKey: 'main',
    title: 'Researchers in Fundraising Conference 2027',
    titleMatch: 'Researchers in Fundraising Conference',
    eventType: 'Conference',
    attendanceMode: 'tickets',
    date: '2027-02-22T09:30:00',
    endDate: '2027-02-22T17:00:00',
    venue: '30 Euston Square',
    addressLine1: '30 Euston Square',
    city: 'London',
    postcode: 'NW1 2FB',
    description:
      'Annual Researchers in Fundraising (RiF) Conference from the Chartered Institute of Fundraising special interest group. Theme: Beyond Today — Preparing for the Next Era of Prospect Research.\n\nSessions across three tracks: Emerging Trends & Donor Intelligence; Data, Systems & Insight; and Strategy, Influence & Organisational Impact. Connect with the prospect research community and explore what’s next for the sector at 30 Euston Square, London.\n\nEarly bird tickets sold out. General admission available. Bursaries were offered via the RiF committee (researchers@ciof.org.uk).',
    priceNote: 'General admission from ~£185 (+ fees)',
    priceLabel: 'From £185',
    bookingUrl: 'https://www.eventbrite.co.uk/e/researchers-in-fundraising-conference-2027-tickets-1992994850247',
    imageUrl: RIF_IMG,
    sourceId: SOURCE_PREFIX + ':rif-conference:2027-02-22',
  },
  {
    organiserKey: 'main',
    title: 'Fundraising in Action 2027',
    titleMatch: 'Fundraising in Action 2027',
    eventType: 'Conference',
    attendanceMode: 'tickets',
    date: '2027-03-23T08:30:00',
    endDate: '2027-03-23T17:30:00',
    venue: 'Royal National Hotel',
    addressLine1: '38-51 Bedford Way',
    city: 'London',
    postcode: 'WC1H 0DG',
    description:
      'Fundraising in Action is the Chartered Institute of Fundraising’s practical professional development event for fundraisers at every career stage.\n\nWhether you’re building confidence, strengthening particular skills or taking on new responsibilities, it’s a day to learn from experienced practitioners, exchange ideas with peers and explore how to make fundraising more effective.\n\nExpect sessions on how we think, communicate and influence; how we make decisions; how we understand supporters; how we use technology; and how we create experiences that encourage people to engage and give.',
    priceNote: 'Members £245 · Non-members £315 · Small charity £195',
    priceLabel: 'From £195',
    bookingUrl: 'https://ciof.org.uk/learning-and-events-listing/fundraising-in-action-2027/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':fundraising-in-action:2027-03-23',
  },
  {
    organiserKey: 'main',
    title: 'Community Fundraising Essentials',
    titleMatch: 'Community Fundraising Essentials',
    eventType: 'Workshop',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2027-05-13T09:30:00',
    endDate: '2027-05-13T12:30:00',
    venue: 'Online (Zoom)',
    city: 'Online',
    postcode: '',
    description:
      'Chartered Institute of Fundraising online course for fundraisers new to community fundraising, or launching community fundraising for the first time.\n\nThrough discussion, practical exercises and real-world examples, explore what community fundraising is, why people choose to fundraise, how to identify suitable opportunities, and how to create an action plan to launch or grow activity. The course also introduces simple ways to use AI tools to generate ideas and save time.\n\nParticularly relevant for Community Fundraising Officers and Executives, supporter engagement professionals, and staff in smaller charities.',
    priceNote: 'Individual members £125 · Non-individual members £145',
    priceLabel: 'From £125',
    bookingUrl:
      'https://ciof.org.uk/learning-and-events-listing/community-fundraising-essentials-13-may-27/',
    imageUrl: CIOF_BANNER,
    sourceId: SOURCE_PREFIX + ':community-fundraising-essentials:2027-05-13',
  },
  {
    organiserKey: 'yorkshire',
    title: 'Yorkshire Fundraising Conference 2027',
    titleMatch: 'Yorkshire Fundraising Conference',
    eventType: 'Conference',
    attendanceMode: 'tickets',
    date: '2027-04-29T09:00:00',
    endDate: '2027-04-29T17:30:00',
    venue: 'The Met Hotel Leeds',
    addressLine1: 'King Street',
    city: 'Leeds',
    postcode: 'LS1 2HQ',
    description:
      'Organised by Chartered Institute of Fundraising Yorkshire. A full day of networking, learning and professional development at The Met Hotel, Leeds.\n\nTheme: Thriving Through Change — From Pressure to Possibility. Three tracks: Strategy and Leadership; Income Generation; and Early Careers. Hear from inspiring speakers, take part in workshops, and connect with fundraisers from across Yorkshire.\n\nEarly bird rates available. Tickets are non-refundable; delegate transfers allowed up to 14 days before (yorkshire@ciof.org.uk). Previous Yorkshire Conference sold out — book early.',
    priceNote: 'From ~£92 early bird (fees may apply)',
    priceLabel: 'From £92',
    bookingUrl: 'https://www.eventbrite.co.uk/e/yorkshire-conference-2027-tickets-2003699720803',
    imageUrl: YORKSHIRE_IMG || YORKSHIRE_GROUP_IMG,
    sourceId: SOURCE_PREFIX + ':yorkshire-conference:2027-04-29',
  },
  {
    organiserKey: 'southWest',
    title: 'South West Fundraising Conference 2027',
    titleMatch: 'South West Fundraising Conference',
    eventType: 'Conference',
    attendanceMode: 'tickets',
    date: '2027-04-29T09:30:00',
    endDate: '2027-04-29T17:00:00',
    venue: "Engineers' House",
    addressLine1: 'Clifton Down',
    city: 'Bristol',
    postcode: 'BS8 3NB',
    description:
      'Chartered Institute of Fundraising South West Conference 2027 at Engineers’ House, Clifton Down, Bristol. Theme: Reasons to be hopeful.\n\nA full day to connect, learn and share with charity professionals from across the South West, facilitated by the CIOF South West committee. Tickets include a full speaker line-up with multiple sessions and a two-course lunch. Agenda and speakers to be announced.\n\nBursaries available for local fundraisers (southwest@ciof.org.uk) — bursary covers one free ticket (not travel or accommodation). Free parking on site.',
    priceNote: 'Early bird from ~£73 (fees may apply)',
    priceLabel: 'From £73',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/chartered-institute-of-fundraising-south-west-conference-2027-tickets-1996439422054',
    imageUrl: SW_IMG || SW_GROUP_IMG,
    sourceId: SOURCE_PREFIX + ':south-west-conference:2027-04-29',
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
  const derived = deriveLocationFields({
    venue,
    addressLine1,
    city,
    postcode,
  });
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
    resolveRegionSlug({
      outcode,
      postcode,
      city,
      location: locationLabel,
    }) || '';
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
    console.log(`  · skip (already listed): ${spec.title}`);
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
    .select('id, name, listing_status, email, contact_email, website')
    .in('id', orgIds);
  if (error) throw new Error(error.message);
  const byId = new Map((orgs || []).map((o) => [o.id, o]));
  for (const id of orgIds) {
    const org = byId.get(id);
    if (!org) {
      console.error('Organiser not found', id);
      process.exit(1);
    }
    console.log(`  · ${org.name} (${org.listing_status}) contact=${org.contact_email || org.email || 'none'}`);
  }

  console.log(
    '\nNote: Central South, East Anglia, East Midlands, North East, North West and West Midlands currently have no publicly listed upcoming events on CIOF/Eventbrite after early Dec 2026.\n'
  );

  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }

  console.log(APPLY ? 'Done. Check CIOF organiser pages /events/.' : 'Re-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
