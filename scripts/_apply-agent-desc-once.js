#!/usr/bin/env node
/**
 * One-shot: apply Link Out description/price/image fixes from research agent payload.
 * Longest-prefix match on airtable_id for published c-e-% events.
 *
 *   node scripts/_apply-agent-desc-once.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const {
  normalizeExternalPriceLabel,
  normalizeExternalBookingUrl,
} = require('../api/_lib/connected-booking-util');
const { eventImageDbValue } = require('../api/_lib/event-image');

const APPLY = process.argv.includes('--apply');

/** @type {Array<{airtablePrefix:string, description:string, priceLabel?:string, imageUrl?:string, bookingUrl?:string}>} */
const FIXES = [
  {
    airtablePrefix: "c-e-wave3:esg-xmas",
    description: "ESG Network London's premier event to talk Environmental, Social & Governance matters over drinks and canapés at The Burlington Arms.\n\nESG Network is London's premier business network dedicated to professionals working within London’s Environmental, Social/Sustainable and Governance sectors.\n\nJoin the Christmas 2026 networking reception to sample food and drinks, chat about the ESG sector, learn more about related topics, make new friends and seek out fresh business leads.\n\nEach ticket includes two drinks (alcoholic or soft), a food buffet (including vegetarian options) and your own printed attendee sheet to take away.\n\n• No dress code\n• No speeches\n• No membership fees\n• No sales presentations",
    priceLabel: "From £39.95",
    imageUrl: "https://cdn.evbuc.com/images/1185376972/27591438487/1/original.20260525-180502",
    bookingUrl: "https://www.eventbrite.co.uk/e/london-esg-network-xmas-at-the-burlington-arms-make-esg-connections-tickets-1998875993906",
  },
  {
    airtablePrefix: "c-e-wave3:esg-bfast",
    description: "ESG Network London's premier event to talk Environmental, Social & Governance matters over breakfast.\n\nESG Network is dedicated to professionals working within London’s Environmental, Social/Sustainable and Governance sectors.\n\nJoin a networking breakfast to sample breakfast and drinks, chat about the ESG sector, learn more about related topics, make new friends and seek out fresh business leads.\n\nEach ticket includes teas, coffees and juices, a full breakfast food buffet (including vegetarian options) and your own printed attendee sheet to take away.\n\n• No dress code\n• No speeches\n• No membership fees\n• No sales presentations — just buy a ticket and turn up",
    priceLabel: "From £39.99",
    imageUrl: "https://cdn.evbuc.com/images/1185377667/27591438487/1/original.20260525-181611",
    bookingUrl: "https://www.eventbrite.co.uk/e/esg-january-mayfair-london-networking-breakfast-make-esg-connections-tickets-1999486101755",
  },
  {
    airtablePrefix: "c-e-wave3:esg-lunch",
    description: "ESG Network London's premier event to talk Environmental, Social & Governance matters over lunch.\n\nESG Network is dedicated to professionals working within London’s Environmental, Social/Sustainable and Governance sectors.\n\nJoin a networking lunch to sample lunch and drinks, chat about the ESG sector, learn more about related topics, make new friends and seek out fresh business leads.\n\nEach ticket includes a full lunch buffet (including vegetarian options), a drink (alcoholic or soft) and your own printed attendee sheet to take away.\n\n• No dress code\n• No speeches\n• No membership fees\n• No sales presentations",
    priceLabel: "From £39.99",
    imageUrl: "https://cdn.evbuc.com/images/1185377660/27591438487/1/original.20260525-181607",
    bookingUrl: "https://www.eventbrite.co.uk/e/london-esg-january-mayfair-networking-lunch-make-esg-connections-tickets-1999681290570",
  },
  {
    airtablePrefix: "c-e-wave3:esg-stjames",
    description: "ESG Network London's premier event to talk Environmental, Social & Governance matters over drinks and canapés in St James.\n\nJoin a networking reception at Davy's at St James' to sample food and drinks, chat about the ESG sector, learn more about related topics, make new friends and seek out fresh business leads.\n\nEach ticket includes two drinks (alcoholic or soft), a food buffet (including vegetarian options) and your own printed attendee sheet to take away.\n\n• No dress code\n• No speeches\n• No membership fees\n• No sales presentations",
    priceLabel: "From £39.99",
    imageUrl: "https://cdn.evbuc.com/images/1185376886/27591438487/1/original.20260525-180351",
    bookingUrl: "https://www.eventbrite.co.uk/e/london-esg-january-stjames-networking-reception-make-esg-connections-tickets-2000007446110",
  },
  {
    airtablePrefix: "c-e-wave3:esg-gherkin",
    description: "ESG Network London's premier event to talk Environmental, Social & Governance matters over drinks and canapés at The Gherkin.\n\nESG Network is London's premier business network dedicated to professionals working within London’s Environmental, Social/Sustainable and Governance sectors.\n\nJoin a networking reception at The Sterling in the Gherkin to sample food and drinks, chat about the ESG sector, learn more about related topics, make new friends and seek out fresh business leads.\n\nEach ticket includes two drinks (alcoholic or soft), a food buffet (including vegetarian options) and your own printed attendee sheet to take away.\n\n• No dress code\n• No speeches\n• No membership fees\n• No sales presentations",
    priceLabel: "From £39.99",
    imageUrl: "https://cdn.evbuc.com/images/1185376886/27591438487/1/original.20260525-180351",
    bookingUrl: "https://www.eventbrite.co.uk/e/london-esg-network-february-reception-at-the-gherkin-make-esg-connections-tickets-2000394909022",
  },
  {
    airtablePrefix: "c-e-wave4:cs-guildford",
    description: "Premier business networking in Surrey and Hampshire. No silly titles, no stuffy rules and above all, no pressure to refer — friendly, structured meetings for grown-ups.\n\nConnect South meets fortnightly in local venues across the region, offering a comfortable, collaborative space designed to fit easily into your schedule. Grab a visitor pass for your nearest group, enjoy a morning coffee, and see how the pressure-free network can help you build lasting, high-value referral relationships.\n\n• Regular fortnightly breakfast meetings\n• Structured yet relaxed and friendly format\n• No referral pressure, no exclusivity clause\n• Flexible participation — one membership per organisation, colleagues can attend\n• Cross collaboration with Surrey and Hampshire memberships\n\nVisitor places are £22.50 per meeting including breakfast. Visit any group up to 4 times with no commitment to join.",
    priceLabel: "£22.50",
    imageUrl: "https://connectsouth.uk/__l5e/assets-v1/cfb1d665-aeaf-4bd2-a67b-336cb21fbc86/guildford-harbour-hotel.png",
    bookingUrl: "https://connectsouth.uk/",
  },
  {
    airtablePrefix: "c-e-wave4:cs-cobham",
    description: "Premier business networking in Surrey and Hampshire. No silly titles, no stuffy rules and above all, no pressure to refer — friendly, structured meetings for grown-ups.\n\nConnect South meets fortnightly in local venues across the region, offering a comfortable, collaborative space designed to fit easily into your schedule. Grab a visitor pass for your nearest group, enjoy a morning coffee, and see how the pressure-free network can help you build lasting, high-value referral relationships.\n\n• Regular fortnightly breakfast meetings\n• Structured yet relaxed and friendly format\n• No referral pressure, no exclusivity clause\n• Flexible participation — one membership per organisation, colleagues can attend\n• Cross collaboration with Surrey and Hampshire memberships\n\nVisitor places are £22.50 per meeting including breakfast. Visit any group up to 4 times with no commitment to join.",
    priceLabel: "£22.50",
    imageUrl: "https://connectsouth.uk/__l5e/assets-v1/cfb1d665-aeaf-4bd2-a67b-336cb21fbc86/guildford-harbour-hotel.png",
    bookingUrl: "https://connectsouth.uk/",
  },
  {
    airtablePrefix: "c-e-wave4:cs-farnham",
    description: "Premier business networking in Surrey and Hampshire. No silly titles, no stuffy rules and above all, no pressure to refer — friendly, structured meetings for grown-ups.\n\nConnect South meets fortnightly in local venues across the region, offering a comfortable, collaborative space designed to fit easily into your schedule. Grab a visitor pass for your nearest group, enjoy a morning coffee, and see how the pressure-free network can help you build lasting, high-value referral relationships.\n\n• Regular fortnightly breakfast meetings\n• Structured yet relaxed and friendly format\n• No referral pressure, no exclusivity clause\n• Flexible participation — one membership per organisation, colleagues can attend\n• Cross collaboration with Surrey and Hampshire memberships\n\nVisitor places are £22.50 per meeting including breakfast. Visit any group up to 4 times with no commitment to join.",
    priceLabel: "£22.50",
    imageUrl: "https://connectsouth.uk/__l5e/assets-v1/cfb1d665-aeaf-4bd2-a67b-336cb21fbc86/guildford-harbour-hotel.png",
    bookingUrl: "https://connectsouth.uk/",
  },
  {
    airtablePrefix: "c-e-wave4:cs-reigate",
    description: "Premier business networking in Surrey and Hampshire. No silly titles, no stuffy rules and above all, no pressure to refer — friendly, structured meetings for grown-ups.\n\nConnect South meets fortnightly in local venues across the region, offering a comfortable, collaborative space designed to fit easily into your schedule. Grab a visitor pass for your nearest group, enjoy a morning coffee, and see how the pressure-free network can help you build lasting, high-value referral relationships.\n\n• Regular fortnightly breakfast meetings\n• Structured yet relaxed and friendly format\n• No referral pressure, no exclusivity clause\n• Flexible participation — one membership per organisation, colleagues can attend\n• Cross collaboration with Surrey and Hampshire memberships\n\nVisitor places are £22.50 per meeting including breakfast. Visit any group up to 4 times with no commitment to join.",
    priceLabel: "£22.50",
    imageUrl: "https://connectsouth.uk/__l5e/assets-v1/cfb1d665-aeaf-4bd2-a67b-336cb21fbc86/guildford-harbour-hotel.png",
    bookingUrl: "https://connectsouth.uk/",
  },
  {
    airtablePrefix: "c-e-wave4:cs-winchester",
    description: "Premier business networking in Surrey and Hampshire. No silly titles, no stuffy rules and above all, no pressure to refer — friendly, structured meetings for grown-ups.\n\nConnect South meets fortnightly in local venues across the region, offering a comfortable, collaborative space designed to fit easily into your schedule. Grab a visitor pass for your nearest group, enjoy a morning coffee, and see how the pressure-free network can help you build lasting, high-value referral relationships.\n\n• Regular fortnightly breakfast meetings\n• Structured yet relaxed and friendly format\n• No referral pressure, no exclusivity clause\n• Flexible participation — one membership per organisation, colleagues can attend\n• Cross collaboration with Surrey and Hampshire memberships\n\nVisitor places are £22.50 per meeting including breakfast. Visit any group up to 4 times with no commitment to join.",
    priceLabel: "£22.50",
    imageUrl: "https://connectsouth.uk/__l5e/assets-v1/cfb1d665-aeaf-4bd2-a67b-336cb21fbc86/guildford-harbour-hotel.png",
    bookingUrl: "https://connectsouth.uk/",
  },
  {
    airtablePrefix: "c-e-wave4:cwib-morley",
    description: "Join Connect Women in Biz for a networking morning in Morley — a chance to meet other local women business owners, get to know each other and make connections in a relaxed café setting.\n\nCome along to talk about your business, hear what other women are working on and enjoy conversations with people who understand life as a business owner. Coming on your own? You’ll be warmly welcomed.\n\n• Time: 10am–12 noon\n• Venue: Nesso Café, 87 Queen Street, Morley, Leeds, LS27 8DX (opposite Morley Town Hall)\n• Group size: maximum of 15 attendees\n\nHosted by Alice Butler, who will welcome you and help everyone settle in. There’ll be a chance to introduce yourself and your business, alongside plenty of relaxed time to chat and connect.",
    priceLabel: "£20",
    imageUrl: "https://dlaqljgi7pm30.cloudfront.net/images/p48o9zlfld17/ndi5g4e2gs7s/version_750_Corinna_Nicol__Email_Header__2.jpeg",
    bookingUrl: "https://bookwhen.com/connectwomeninbiz",
  },
  {
    airtablePrefix: "c-e-wave4:cwib-wakefield-xmas",
    description: "Connect Women in Biz Christmas Meal at Tết Restaurant in Wakefield — an evening of delicious Thai and Vietnamese food, festive drinks and good conversation with women from the community.\n\nNo awkward networking and no forced festive fun — just a lovely meal with women you already know, or soon will.\n\nYour £10 ticket reserves your place at the Christmas meal. Food and drinks are not included — you’ll choose what you’d like and pay Tết directly on the evening. Vegan, vegetarian, gluten-free, nut-free and dairy-free options are available.\n\nCome on your own or with someone you know — you’ll be warmly welcomed either way. Christmas sparkle encouraged.",
    priceLabel: "£10",
    imageUrl: "https://cdn.evbuc.com/images/1195275752/294450256024/1/original.20261007-133920",
    bookingUrl: "https://www.eventbrite.co.uk/e/wakefield-christmas-night-out-for-women-business-owners-tickets-2003063416600",
  },
  {
    airtablePrefix: "c-e-wave4:cwib-leeds-xmas",
    description: "Connect Women in Biz Christmas Night Out at Uyare Restaurant in Leeds — an evening of great food, festive drinks and good conversation with women from the community.\n\nNo awkward networking and no forced festive fun — just a lovely evening with women you already know, or soon will.\n\nYour £10 ticket reserves your place. Food and drinks are not included — you’ll choose from the menu and pay the restaurant on the evening. Uyare serves modern Indian cuisine including small plates, sharing dishes, curries, biryanis, tandoori dishes and vegetarian and vegan options.\n\nCome on your own or bring a friend — you’ll be warmly welcomed either way. Christmas sparkle is encouraged!",
    priceLabel: "£10",
    imageUrl: "https://dlaqljgi7pm30.cloudfront.net/images/p48o9zlfld17/ndi5g4e2gs7s/version_750_Corinna_Nicol__Email_Header__2.jpeg",
    bookingUrl: "https://bookwhen.com/connectwomeninbiz",
  },
  {
    airtablePrefix: "c-e-wave4:cwib-elevate",
    description: "Elevate – Festive Edition brings together women business owners from various backgrounds and specialities at The Northorpe Barn, Mirfield.\n\nBreakfast, lunch and drinks are included so you can relax and socialise in a welcoming environment. This event is not just about learning — it’s also about connecting with fellow attendees, sharing experiences and building relationships that could lead to collaborations and support networks.\n\nEach attendee receives a thoughtfully curated goodie bag filled with resources and treats. Guest speakers TBC, plus a few more surprises.\n\nA chance to recharge, gain new perspectives and celebrate the strength and resilience of women in business.",
    priceLabel: "£69",
    imageUrl: "https://cdn.evbuc.com/images/1188445595/294450256024/1/original.20260319-174701",
    bookingUrl: "https://www.eventbrite.co.uk/e/elevate-business-growth-networking-for-purpose-driven-female-founders-tickets-1993527893594",
  },
  {
    airtablePrefix: "c-e-wave4:cwib-galentines",
    description: "Galentine’s Small Biz Market & Networking — a relaxed morning to meet other local women, discover women-owned businesses, do a little shopping and make new connections, without awkward networking or sales pitches.\n\nFifteen women-owned small businesses showcase what they do alongside relaxed Connect-style networking. Come on your own or bring a business pal. Browse the stalls, chat to the women behind the businesses and meet other local women in business — with the option to stay afterwards for homemade lunch.\n\nVisitor tickets are free and include entry to the market, relaxed networking and the Connect Women in Biz community atmosphere. Optional lunch and mocktail £15; stallholder tickets from £35.",
    priceLabel: "Free",
    imageUrl: "https://cdn.evbuc.com/images/1189208957/294450256024/1/original.20260720-124633",
    bookingUrl: "https://bookwhen.com/connectwomeninbiz",
  },
  {
    airtablePrefix: "c-e-wave5:ebp-chelmsford",
    description: "The Chelmsford Construction group meets monthly on the second Tuesday of the month to exchange information, develop professional and social contacts, and support each other in pursuit of opportunities, collaboration and new business.\n\nMeetings take place at Thirst Drinks Syndicate, 23 Viaduct Road, Chelmsford, CM1 1TS — a chance to connect with like-minded individuals and groups in a relaxed and informal environment whilst enjoying a refreshing drink from the bar.\n\nEssex Business Partnerships works countywide across Essex, bringing businesses together through communication, connection and collaboration. Everyone is welcome with no lock-outs.",
    priceLabel: "From £20",
    imageUrl: "https://images.humanitix.com/i/46181c73-97b7-4fc6-bffd-4e5598368d05.png",
    bookingUrl: "https://events.humanitix.com/chelmsford-construction-winter-jan-apr-and-oct-dec",
  },
  {
    airtablePrefix: "c-e-wave5:ebp-upminster",
    description: "Essex Business Partnerships believe in creating a safe space for women to support other women — building confidence, knowledge and experience while creating the right work/home balance.\n\nJoin the Upminster Supporting Women in Business group at Upminster Court for networking whilst enjoying a refreshing drink with cake. The group meets monthly on the second Monday of the month to exchange information, develop professional and social contacts and support each other in pursuit of opportunities, collaborations and new business.\n\nWorking in collaboration with The Supply Chain Academy at Upminster Court, a grand Edwardian country house. Parking is on site.",
    priceLabel: "From £20",
    imageUrl: "https://images.humanitix.com/i/4b245c26-db82-4c0e-bf01-c3a3fdbe3cf0.png",
    bookingUrl: "https://events.humanitix.com/upminster-supporting-women-in-business",
  },
  {
    airtablePrefix: "c-e-wave5:ebp-southend",
    description: "The Southend Construction group meets monthly on the first Tuesday of the month to exchange information, develop professional and social contacts, and support each other in pursuit of opportunities, collaboration and new business.\n\nMeetings take place at Black Box Brewery, Rochford — a chance to connect with like-minded individuals and groups in a relaxed and informal environment whilst enjoying a refreshing drink from the bar.\n\nEssex Business Partnerships hosts industry-specific construction networking across Essex. Members £20 / guests £25.",
    priceLabel: "From £20",
    imageUrl: "https://images.humanitix.com/i/yGdDTIbYSKyHbsKBzktd@seo-500.jpg",
    bookingUrl: "https://events.humanitix.com/southend-construction",
  },
  {
    airtablePrefix: "c-e-wave5:ebp-harlow",
    description: "Harlow lunch networking is held on the 3rd Thursday of each month at The Social Club, Harlow Innovation Park, Harlow CM17 9TX.\n\nIt is one of EBP’s signature relaxed networking events, using a dedicated space for a lunchtime of networking and connecting with local businesses you can really enjoy.\n\nEssex Business Partnerships works countywide to help member businesses grow through communication, connection and collaboration. Sole traders to large corporates are welcome, with no lock-outs. Members £20 / guests £25.",
    priceLabel: "From £20",
    imageUrl: "https://images.humanitix.com/i/0689a767-4eef-42ed-812e-1b6438bfa179.png",
    bookingUrl: "https://events.humanitix.com/harlow-lunch",
  },
  {
    airtablePrefix: "c-e-wave5:ebp-ingatestone",
    description: "Essex Business Partnerships Supporting Women in Business networking — creating a safe space for women to support other women, build confidence and connect while balancing work and home.\n\nEBP hosts women’s networking across Essex locations including Ingatestone, with a friendly community from sole traders to corporates and no lock-outs.\n\nTypical pricing across EBP events is £20 for members and £25 for guests. Book via Humanitix.",
    priceLabel: "From £20",
    imageUrl: "https://images.humanitix.com/i/UXVmVxIkRyS59HGvommP@seo-500.jpg",
    bookingUrl: "https://events.humanitix.com/host/essex-business-partnerships",
  },
  {
    airtablePrefix: "c-e-wave5:ebp-southend-swib",
    description: "Essex Business Partnerships Supporting Women in Business networking in Southend/Leigh — a friendly space for women business owners to exchange information, develop contacts and support each other.\n\nEBP’s women-in-business groups meet across Essex with a relaxed style and no lock-outs. Typical pricing is £20 for members and £25 for guests.\n\nBook via the Essex Business Partnerships Humanitix host page.",
    priceLabel: "From £20",
    imageUrl: "https://images.humanitix.com/i/UXVmVxIkRyS59HGvommP@seo-500.jpg",
    bookingUrl: "https://events.humanitix.com/host/essex-business-partnerships",
  },
  {
    airtablePrefix: "c-e-wave5:ebn-braintree",
    description: "Friendly, informal business networking. No pressure, no pitch. Come as you are, meet great people, and leave with real support and ideas.\n\nTried networking before and hated it? You’re not alone. Not all networking is awkward, over-structured, or soul-destroying. EBN is the good kind — relaxed, supportive, and genuinely useful.\n\n• Friendly welcome\n• New connections and great conversations\n• Insightful presentations\n• Chance to introduce your business\n• Morning motivation and delicious breakfast\n\nEffective Business Network offers structured, face-to-face networking without pressure — relaxed and informal, yet focused on business. Visitor tickets £20.",
    priceLabel: "£20",
    imageUrl: "https://cdn.evbuc.com/images/1177922682/224319320/1/original.20260219-115538",
    bookingUrl: "https://www.eventbrite.co.uk/e/braintree-breakfast-networking-for-business-owners-professionals-tickets-1126798989109",
  },
  {
    airtablePrefix: "c-e-wave5:ebn-chelmsford",
    description: "Friendly, informal business networking for businesses in and around Chelmsford. No pressure, no pitch. Come as you are, meet great people, and leave with real support and ideas.\n\nEBN is relaxed, supportive networking — a friendly welcome, new connections, insightful presentations, a chance to introduce your business, and a delicious breakfast to start the day.\n\nEffective Business Network offers structured, face-to-face networking without pressure. Visitor tickets £20.",
    priceLabel: "£20",
    imageUrl: "https://cdn.evbuc.com/images/1177923502/224319320/1/original.20260219-121118",
    bookingUrl: "https://www.eventbrite.co.uk/e/chelmsford-business-networking-events-for-business-owners-professionals-tickets-1126812128409",
  },
  {
    airtablePrefix: "c-e-wave5:ebn-longmelford",
    description: "Join professional networking that keeps things friendly, relaxed and welcoming while business gets done — at The Crown Inn, Long Melford.\n\nIf you're a business owner or professional, events mix being welcoming, informal and enjoyable with a business focus so every attendee receives value.\n\nTried networking before and hated it? EBN is the good kind — relaxed, supportive and genuinely useful, with introductions, presentations, breakfast and a warm welcome for beginners. Visitor tickets £20.",
    priceLabel: "£20",
    imageUrl: "https://cdn.evbuc.com/images/1177926107/224319320/1/original.20260219-125901",
    bookingUrl: "https://www.eventbrite.co.uk/e/long-melford-networking-events-for-business-owners-professionals-tickets-1580444755809",
  },
  {
    airtablePrefix: "c-e-wave5:ebn-brentwood",
    description: "Friendly, informal business networking for businesses in and around Brentwood. No pressure, no pitch. Come as you are, meet great people, and leave with real support and ideas.\n\nEBN is relaxed, supportive networking with a friendly welcome, new connections, insightful presentations, a chance to introduce your business, and a delicious breakfast.\n\nEffective Business Network offers structured, face-to-face networking without pressure. Visitor tickets £20.",
    priceLabel: "£20",
    imageUrl: "https://cdn.evbuc.com/images/1177924416/224319320/1/original.20260219-122910",
    bookingUrl: "https://www.eventbrite.co.uk/e/brentwood-breakfast-networking-events-for-business-owners-professionals-tickets-1126784024349",
  },
  {
    airtablePrefix: "c-e-wave5:eel-southall",
    description: "Celebrate Christmas with the IPL community in Southall — an evening of festive networking, new connections and Christmas cheer.\n\nAs the year closes, Indian Professionals in London (IPL) brings the community together for a festive night of networking, music, laughter, food, drinks and great company. Whether you're an IPL regular, joining for the first time, or simply in the mood for Christmas cheer, you're invited.\n\n• Festive networking & socialising\n• New connections & friendships\n• Festive music & DJ\n• Food, drinks and Christmas cheer\n\nSaturday 12 December 2026, 7:00 PM – Midnight at Parkside Yards @ The Green Quarter, 1 Seva Drive, Southall UB1 1GH.",
    priceLabel: "£1",
    imageUrl: "https://cdn.evbuc.com/images/1198149372/212846219571/1/original.20261117-105503",
    bookingUrl: "https://www.eventbrite.co.uk/e/ipl-christmas-meet-gathering-southall-2026-tickets-2004946374578",
  },
  {
    airtablePrefix: "c-e-wave5:eel-city",
    description: "IPL Christmas Party in the City 2026 — London's Desi Christmas celebration with Indian Professionals in London.\n\nJoin an unforgettable festive night filled with music, dancing, laughter, new connections and Christmas cheer. Whether you're coming with friends, colleagues or flying solo, celebrate the season with London's vibrant desi community.\n\n• Meet & greet Santa Claus and festive photos\n• Bollywood, commercial and party anthems\n• Lively party atmosphere and new friendships\n\nFriday 18 December 2026, 7:00 PM – 1:00 AM at The 1 Bar, 18 Appold Street, London EC2A 2AS. Dress to impress and bring your festive energy.",
    priceLabel: "£3",
    imageUrl: "https://cdn.evbuc.com/images/1198334069/212846219571/1/original.20261119-172148",
    bookingUrl: "https://www.eventbrite.co.uk/e/ipl-christmas-party-in-the-city-2026-tickets-2005093134541",
  },
  {
    airtablePrefix: "c-e-wave5:elevating",
    description: "Christmas Special! Elevating Business networking in Gilston & Eastwick — meet face to face, build genuine relationships and enjoy conversations that create lasting connections. No scripts, no rush, just real people talking.\n\nJoin business owners, directors and professionals from Gilston, Eastwick, Harlow and the surrounding area for a relaxed morning of face-to-face networking. Time to meet other local businesses, explain what you do, discover how you may help each other and start relationships that continue after the event.\n\n• Arrival and open networking\n• Welcome and introductions\n• Relaxed business networking and collaboration conversations\n\nOnly 30 places. Wednesday 9 December 2026, 09:00–11:00 at Gilston & Eastwick Village Hall. £10.00 per person.",
    priceLabel: "£10",
    imageUrl: "https://crm.elevatingbusiness.co.uk/uploads/events/event-20261119-133943-889575ce.jpg",
    bookingUrl: "https://elevatingbusiness.co.uk/event/elevating-business-9th-december-2026/",
  },
  {
    airtablePrefix: "c-e-wave5:ew-meaningful",
    description: "Exploring what UK and Japanese SMEs can learn from each other about climate action, sustainability, resource efficiency and resilience.\n\nJoin the Meaningful Business Network and SME Renkei Project Team for an interactive event sharing practical approaches and real-world experiences on building more sustainable and resilient businesses. ReYorkshire bring the conversation back to York and North Yorkshire, exploring circular economy principles such as reuse and materials sharing.\n\nYou'll hear insights from the SME Renkei project, examples from businesses in Japan and Yorkshire, and take part in an interactive World Café session with ReYorkshire.\n\nFree to attend. Tuesday 8 December — registration from 9:30am, lunch from 1pm at The Priory Street Centre, York.",
    priceLabel: "Free",
    imageUrl: "https://cdn.evbuc.com/images/1196175788/968298682963/1/original.20261020-105603",
    bookingUrl: "https://www.eventbrite.co.uk/e/meaningful-business-event-think-global-act-local-be-meaningful-tickets-2003655275867",
  },
  {
    airtablePrefix: "c-e-wave5:nec",
    description: "The National Entrepreneurs Convention 2027 — the biggest business event from Entrepreneurs Circle. Join fellow entrepreneurs for two days focused on business growth at the ICC, Birmingham on 6th & 7th September 2027.\n\nTwo days of actionable strategies to get and keep customers, celebrity guests, networking with thousands of business owners, the National Entrepreneur Awards, exhibition and the famous convention goody bag.\n\nTickets include access to all sessions, entertainment and networking, daily refreshments and buffet lunch, awards ceremony access, workbook/templates (tier dependent) and more. Standard tickets from £499 + VAT.",
    priceLabel: "From £499 + VAT",
    imageUrl: "https://nationalentrepreneursconvention.co.uk/img/27/fb-image.jpg",
    bookingUrl: "https://nationalentrepreneursconvention.co.uk/tickets/",
  },
  {
    airtablePrefix: "c-e-wave5:ewom-tech",
    description: "AllBright everywoman Tech Forum 2027 — a dynamic one-day event that gives women a boost towards leadership positions in technical fields across all industries.\n\nNow in its 13th year, it brings together 700+ women and allies for the latest thinking on tech leadership, cutting-edge applications of new intelligent technologies, role models, and an expanded professional network of supportive, ambitious women in tech.\n\n• Harness agentic AI to remain competitive\n• Tech capabilities and roles of the future\n• Practical training on amplifying your visibility as an innovator\n• Use cases from quantum to robotics\n• Network at the drinks reception\n\nThursday 6 May 2027 at 22 Park Lane, London W1K 1BE.",
    priceLabel: "See allbrighteverywoman.com",
    imageUrl: "https://allbrighteverywoman.com/tech-forum/wp-content/uploads/sites/44/2026/04/ABEW-Tech-Forum-624x208.png",
    bookingUrl: "https://allbrighteverywoman.com/tech-forum/",
  },
  {
    airtablePrefix: "c-e-wave3:cwfe-xmas",
    description: "Running a business can be lonely. Not this Christmas. Join female founders for a panel, pop-up stalls, a raffle and a festive night out.\n\nOn Friday 11th December, female entrepreneurs, freelancers and business owners from across London come together for a proper Christmas celebration — whether 2026 was your best year yet or a tougher one.\n\n• Panel: The Business You Want, the Life You Deserve — grow without sacrificing health, relationships or yourself\n• Festive pop-up stalls from women-founded businesses\n• Christmas raffle with community prizes\n• Drinks, music and conversations with women who get it\n\nComing on your own? Please do — many members came alone to their first event.",
    priceLabel: "£12.99",
    imageUrl: "https://cdn.evbuc.com/images/1197642383/1986878931213/1/original.20261110-001633",
    bookingUrl: "https://www.eventbrite.co.uk/e/cw-female-entrepreneurs-christmas-party-2026-connect-celebrate-grow-tickets-2003375923316",
  },
  {
    airtablePrefix: "c-e-wave6:cwfe-cg",
    description: "Connect & Grow morning for women entrepreneurs and freelancers — good conversations, fresh ideas, genuine support and a room full of women who understand what it's like to build a business of your own.\n\nEvery Thursday, 10:00 AM – 12:00 PM at Another Brother, Ground Floor, 20 Crossharbour Plaza, London E14 9YF.\n\nRunning your own business can feel lonely. You have an idea to talk through, a decision you're struggling with, or a win you wish someone would celebrate. That's why Connect & Grow brings women building their own businesses together over coffee to catch up, share what they're working on and help each other figure things out.\n\nSome mornings a business challenge becomes a new perspective; sometimes a chat becomes an introduction, collaboration, referral or new client.",
    priceLabel: "£9.99",
    imageUrl: "https://cdn.evbuc.com/images/1197052343/1986878931213/1/original.20261102-024850",
    bookingUrl: "https://www.eventbrite.co.uk/e/connect-and-grow-morning-for-women-entrepreneurs-and-freelancers-tickets-1979937855424",
  },
  {
    airtablePrefix: "c-e-wave6:cuppa:2026-12",
    description: "Connect Over A Cuppa is a monthly event for business owners and leaders who want to step away from the day-to-day, hear fresh perspectives and have better conversations about business.\n\nHosted by Edward Ryder of Biskit Ltd, each session brings together business leaders, entrepreneurs and experts to share real experiences, practical ideas and lessons learned. Speakers share what they've actually experienced — what worked, what didn't, opportunities spotted and challenges overcome.\n\nMore than networking: no forced introductions and no expectation that you arrive to sell. Two hours to learn, connect, reflect and take ideas back to your desk.\n\nEvery third Thursday, 09:00–11:00 at Everyman, Harrogate. December theme: Taking the Lead — Building the Next Chapter in an Established Business (speaker Phil Lyons).",
    priceLabel: "£11",
    imageUrl: "https://cdn.evbuc.com/images/1190457674/376906881111/1/original.20260806-132436",
    bookingUrl: "https://www.eventbrite.co.uk/e/connect-over-a-cuppa-tickets-167335752741",
  },
  {
    airtablePrefix: "c-e-wave6:cuppa:2027-01",
    description: "Is Mindset Holding Your Business Back? — the psychology of success, failure and business ambition at Connect Over A Cuppa.\n\nDo your mindset and values match your ambitions for your business? Could the way you think about success, failure and opportunity be influencing how far your business can grow?\n\nKeith Rice returns for a practical, interactive workshop exploring how thinking influences decisions and results. Through exercises and discussion you can challenge limiting beliefs, align values and ambitions, define what success looks like, respond better to setbacks and take away practical NLP-informed techniques.\n\nThursday 21 January 2027, 09:00–11:00 at Everyman, Harrogate.",
    priceLabel: "£11",
    imageUrl: "https://cdn.evbuc.com/images/1196197967/376906881111/1/original.20261020-154306",
    bookingUrl: "https://www.eventbrite.co.uk/e/connect-over-a-cuppa-jan-2027-tickets-2003656771340",
  },
  {
    airtablePrefix: "c-e-wave3:c4di-eoy",
    description: "Boost your business before year-end. Join a fast-paced, interactive 90-minute workshop packed with expert advice, fresh ideas and practical tips to help make 2027 your best business year yet.\n\nExplore 7–8 expert-led Business Improvement Stations covering topics such as:\n• Marketing, content and SEO\n• Websites and online visibility\n• Accounts and finance\n• Business development\n• AI and technology\n• Public speaking and communication\n• Podcasting\n• HR and procurement\n\nWork in small groups for around 10 minutes at each station. Gain fresh ideas, practical advice, connections with local business owners and inspiration to tackle challenges. Free registration.",
    priceLabel: "Free",
    imageUrl: "https://cdn.evbuc.com/images/1196589693/184043811220/1/original.20261026-122641",
    bookingUrl: "https://www.eventbrite.co.uk/e/end-of-year-business-improvement-workshop-tickets-2003821257322",
  },
  {
    airtablePrefix: "c-e-wave3:c4di-p2p",
    description: "The Humber’s trade, innovation and international forum returns to Hull on Thursday 4 March 2027.\n\nPort to Port FOUR keeps the format:\n• Regional Forum: ports, freight and the infrastructure behind Humber trade\n• Innovation Forum: technology businesses building for ports and logistics\n• International Forum: routes into new markets, with an international perspective from Bulgarian partners\n\nBrought to you by C4DI, the Hull and Humber Chamber of Commerce and the University of Hull. Speakers announced in the new year. Free registration.",
    priceLabel: "Free",
    imageUrl: "https://cdn.evbuc.com/images/1198396404/184043811220/1/original.20261120-152039",
    bookingUrl: "https://www.eventbrite.co.uk/e/port-to-port-four-hull-tickets-2004942420752",
  },
  {
    airtablePrefix: "c-e-wave3:eagb-xmas",
    description: "Elevate your networking with EAGB. Relationships first, results follow naturally — high-calibre people, high-calibre opportunities.\n\nEAGB Christmas event on 10 December 2026 at 3 Henrietta Street, Covent Garden, London WC2E 8PS. Guest visit price £120.00.\n\nEach month EAGB welcomes a diverse mix of businesses. Guests can attend meetings before applying for membership; upon acceptance you gain member event pricing and professional development benefits.",
    priceLabel: "£120",
    imageUrl: "https://eagb.org.uk/wp-content/uploads/2026/02/Mask-group8.png",
    bookingUrl: "https://eagb.org.uk/book-a-visit/",
  },
  {
    airtablePrefix: "c-e-wave3:eagb",
    description: "EAGB monthly networking meetings for guests and members — relationships first, results follow naturally.\n\nUpcoming meetings at Innholders Hall, 30 College Street, London EC4R 2RH (including 14 January and 11 February 2027). Guest visit price £160.00.\n\nNo dress code — wear what you feel comfortable in for a business networking event. Wide mix of sectors from legal and financial services to marketing and leadership coaching. Known for inspirational speakers from Olympians and TV personalities to award-winning business leaders.",
    priceLabel: "£160",
    imageUrl: "https://eagb.org.uk/wp-content/uploads/2026/02/Mask-group8.png",
    bookingUrl: "https://eagb.org.uk/book-a-visit/",
  },
  {
    airtablePrefix: "c-e-wave3:crs-netwalk",
    description: "Walk this way — Netwalking with CRS Editorial in 2026.\n\nThe beautiful Roundhay Park in Leeds hosts these netwalks, which have brought people together resulting in connections, friendships and business.\n\nMeet outside The Mansion inside the park at 11am on published 2026 dates (including Tuesday 8 December). Dates are scheduled on different weekdays to help people who can only do certain days.\n\nNetwalking is a fabulous way to meet people, get in your steps and enjoy nature. Contact Craig to join.",
    priceLabel: "Free",
    imageUrl: "https://www.crseditorial.co.uk/wp-content/uploads/2024/11/The-Mansion-Roundhay-Park-scaled.jpg",
    bookingUrl: "https://www.crseditorial.co.uk/walk-this-way-netwalking-with-crs-editorial-in-2026/",
  },
  {
    airtablePrefix: "c-e-wave1:cn-connect",
    description: "Join Cambridge Network team and fellow members for an afternoon of networking over tea, cakes and fruit at the quarterly Cambridge Network Connect event. Meet like-minded companies and new people — no presentations, just welcomes and introductions from the CEO, hosts and sponsors.\n\n• 3pm: registration and networking over coffee and cakes/biscuits\n• ~3.15pm: short welcome from CEO, hosts and sponsors\n• Plenty of time to network or meet the Cambridge Network team\n• 5pm: event ends\n\nMembers and current University of Cambridge / Anglia Ruskin staff and students: free. Non-members: £30+VAT.",
    priceLabel: "From Free",
    imageUrl: "https://www.cambridgenetwork.co.uk/sites/default/files/CNC%20-%20Dec%2026.png",
    bookingUrl: "https://www.cambridgenetwork.co.uk/events/cambridge-network-connect-dec-2026",
  },
  {
    airtablePrefix: "c-e-wave1:gm-central",
    description: "Networking Central brings together businesses from Manchester, Salford and the surrounding areas to build connections, create opportunities and drive change.\n\nAs it's the festive period, along with plenty of networking there is the infamous Christmas Quiz for festive cheer — one of the last networking opportunities of 2026.\n\nRefreshments will be served. Open, inclusive and welcoming. Members free; non-members £22.00.",
    priceLabel: "From Free",
    imageUrl: "https://gmc-uat.s3.eu-west-2.amazonaws.com/public/1357/Membership-%281%29.png",
    bookingUrl: "https://www.gmchamber.co.uk/events/networking-central-manchester-december-2026",
  },
  {
    airtablePrefix: "c-e-wave1:gm-north",
    description: "Networking North – Bury brings together businesses of all sizes and sectors, with experienced professionals from Oldham, Rochdale, Bury and the surrounding areas — all businesses welcome.\n\nThese events help build meaningful connections within the local area, expanding your network and opening opportunities.\n\nOpen, inclusive and welcoming. Members free; non-members £22.00. Village Hotel Bury, Wednesday 27 January 2027, 8:30am–11am.",
    priceLabel: "From Free",
    imageUrl: "https://gmc-uat.s3.eu-west-2.amazonaws.com/public/1357/Membership-%281%29.png",
    bookingUrl: "https://www.gmchamber.co.uk/events/networking-north-bury-january",
  },
  {
    airtablePrefix: "c-e-wave1:cy-xmas",
    description: "Connect Yorkshire winter social at McLaren Leeds — an evening of drinks and canapés at a showroom of one of the most exciting car manufacturers in the world.\n\nMark Ballance, General Sales Manager at Parks Motor Group, delivers a short talk on plans for the future. Proudly supporting Yorkshire Children's Charity with a toy collection (new or good-condition toys welcome).\n\nKindly sponsored by partners Thomas Coombs. Thursday 17 December, 16:30–21:00. CY members free; non-members £10.",
    priceLabel: "From Free",
    imageUrl: "https://cdn.evbuc.com/images/515951049/2978375704/1/original.20230516-154921",
    bookingUrl: "https://www.eventbrite.co.uk/e/connect-yorkshire-xmas-social-tickets-2003058850944",
  },
  {
    airtablePrefix: "c-e-wave1:cy-pulse",
    description: "Connect Yorkshire PULSE — a morning of ideas, discussion and discovery exploring the latest developments in AI at Bowcliffe Hall.\n\nIf you’ve uncovered a useful tool, technique or insight, share it; if you’d rather listen and learn, you’re equally welcome. Tom Gothard and Rana Harvey share latest AI discoveries and practical applications.\n\nThe purpose is simply to exchange ideas and share learnings in a safe space. Tuesday 12 January, 09:30 for 10:00–11:30. CY members free; non-members £10.",
    priceLabel: "From Free",
    imageUrl: "https://cdn.evbuc.com/images/515951049/2978375704/1/original.20230516-154921",
    bookingUrl: "https://www.eventbrite.co.uk/e/connect-yorkshire-pulse-tickets-2004475301586",
  },
  {
    airtablePrefix: "c-e-wave1:cotswold-bath",
    description: "Cotswold Networking Bath meet-up at House of St John's, Bath — a venue with charm and character, providing the perfect atmosphere for local businesses to connect, collaborate and grow.\n\nWhether you’re an experienced networker or just starting out, meet like-minded professionals in the Bath area and uncover exciting opportunities.\n\nMembers PAYG ticket £25; visitors/non-members £30.",
    priceLabel: "From £25",
    imageUrl: "https://cdn.evbuc.com/images/1079127803/1338385562923/1/original.20250722-203308",
    bookingUrl: "https://www.eventbrite.co.uk/e/cotswold-networking-bath-central-december-2026-tickets-1994595552992",
  },
  {
    airtablePrefix: "c-e-wave1:egba-xmas",
    description: "Come along to share festive cheer with fellow East Grinstead Business Association members at London Road Bar & Grill.\n\nA great chance to catch up over a glass of something and a few nibbles, and enjoy the vibe at this iconic EG hospitality venue.\n\nTuesday 8 December 2026, 18:00–20:00 at 60–62 London Road, East Grinstead RH19 1AB. Email fiona@egba.co.uk to let them know you’re coming, or book via the event page.",
    priceLabel: "Free",
    imageUrl: "https://egba.co.uk/wp-content/uploads/2016/07/LRBG-Logo-Featured-1.jpg",
    bookingUrl: "https://egba.co.uk/event-list/join-us-at-london-rd-bar-grill-for-christmas-drinks/",
  },
  {
    airtablePrefix: "c-e-wave1:dorset-agm",
    description: "Dorset Chamber Members Only — Annual General Meeting 2026.\n\n11 December | 10.00am–12.00noon at The Hilton, Bournemouth. Free for Dorset Chamber members.\n\nAll Dorset Chamber members are invited to attend. Booking requires your Dorset Chamber username and password.",
    priceLabel: "Free",
    imageUrl: "https://dorsetchamber.co.uk/wp-content/uploads/2023/01/Dorset-Chamber-Logo.png",
    bookingUrl: "https://dorsetchamber.co.uk/event/annual-general-meeting-2026/",
  },
  {
    airtablePrefix: "c-e-wave1:dorset-nature",
    description: "Join Dorset Chamber for the popular Connecting in Nature breakfast walk at Avon Country Park. Physical activity and getting outside to enjoy nature are vital to overall health and wellbeing.\n\nDogs are welcome (off lead on the heath outside bird nesting season, staying on paths). Avon Heath is a designated SSSI — home to all six native reptile species (hibernating in January) and resident stonechats and Dartford warblers; you may also spot fungi and, if quiet, roe deer.\n\nBook via Dorset Chamber (members login).",
    priceLabel: "See Dorset Chamber",
    imageUrl: "https://dorsetchamber.co.uk/wp-content/uploads/2023/01/Dorset-Chamber-Logo.png",
    bookingUrl: "https://dorsetchamber.co.uk/event/connect-in-nature-walk-january-2027/",
  },
  {
    airtablePrefix: "c-e-wave2:cc-festive",
    description: "Creative Cardiff’s annual festive end-of-year party for the city’s creative freelancers and small business owners — celebration and collaboration for creatives from Cardiff and the wider region.\n\nIf you’re a creative freelancer or work in a small creative organisation, you might miss the traditional office Christmas party. Creative Cardiff hosts a party designed to give Cardiff’s creative sector a chance to come together in the festive spirit, make new connections and celebrate everything that makes the city creative.\n\nFree registration.",
    priceLabel: "Free",
    imageUrl: "https://cdn.evbuc.com/images/882459553/154108053572/1/original.20241024-141133",
    bookingUrl: "https://www.eventbrite.co.uk/e/creative-cardiff-festive-party-parti-nadolig-caerdydd-creadigol-tickets-2004284348440",
  },
  {
    airtablePrefix: "c-e-wave2:ebf",
    description: "Friendly, structured business networking every Thursday morning in Brentwood. Your first visit is free with no obligation to join.\n\nEssex Business Forum is an independent networking group of around 30 local businesses — from trades and property to finance, creative and professional services — meeting every week since 2011 with only one member per trade or profession.\n\n• Education slot to sharpen your business\n• 60-second presentation from every member (and you as a visitor)\n• One detailed 10-minute spotlight\n• Sharing of referrals and thank-yous\n\nArrive by 6:25am.",
    priceLabel: "Free first visit",
    imageUrl: "https://cdn.evbuc.com/images/1197411936/3020136512605/1/original.20261106-083540",
    bookingUrl: "https://www.eventbrite.co.uk/e/essex-business-forum-weekly-networking-breakfast-brentwood-tickets-2004472486165",
  },
  {
    airtablePrefix: "c-e-wave2:ec-xmas",
    description: "Celebrate the holiday season at Edinburgh Connections Christmas Networking Drinks at The Alchemist, George Street.\n\nEnjoy a festive evening with fellow members — welcome drink and nibbles provided. Connect freely, share ideas and embrace the holiday spirit among like-minded professionals.\n\nOpen to members and non-members (priority to members due to limited capacity). Members-only free ticket; non-member guest ticket £25.",
    priceLabel: "From Free",
    imageUrl: "https://cdn.evbuc.com/images/889053813/94766817427/1/original.20241031-172847",
    bookingUrl: "https://www.eventbrite.co.uk/e/edinburgh-connections-christmas-networking-drinks-2026-tickets-1996800128938",
  },
  {
    airtablePrefix: "c-e-wave2:ec-masterclass",
    description: "Edinburgh Effective Networking Skills Masterclass — discover the secrets of successful networking.\n\nIf your in-person or virtual networking isn’t working, this workshop covers networking as a skill and process: planning activities for returns on time, effort, energy and money invested. Participants get discounted access to the Networking Playbook.\n\nLimited places. Standard ticket £35.",
    priceLabel: "£35",
    imageUrl: "https://cdn.evbuc.com/images/1198517954/94766817427/1/original.20260128-180015",
    bookingUrl: "https://www.eventbrite.co.uk/e/edinburgh-effective-networking-skills-masterclass-tickets-2005259734847",
  },
  {
    airtablePrefix: "c-e-wave2:ec-coffee",
    description: "Coffee Connections is one of Edinburgh’s best-known networking events — a welcoming space open to everyone.\n\nStart your morning with great coffee, good conversations and better connections at The Alchemist, George Street. Enjoy relaxed, round-the-room networking at your own pace and meet professionals across industries for customers, peer support, suppliers, collaborations and partnerships.\n\nFirst-time visitors and EC members free; standard pay-as-you-go £20; last-minute £25.",
    priceLabel: "From Free",
    imageUrl: "https://cdn.evbuc.com/images/1199050506/94766817427/1/original.20251029-112202",
    bookingUrl: "https://www.eventbrite.co.uk/e/coffee-connections-edinburgh-10032027-tickets-2005769158547",
  },
  {
    airtablePrefix: "c-e-wave2:ec-breakfast",
    description: "Connect with Edinburgh Connections members and guests over breakfast in private dining at Bonnie & Wild, 4th floor of St James Quarter.\n\nArrive from 9:00 AM for a 9:15 AM breakfast start. Only 20 spaces — register early. Your ticket covers a full breakfast and a hot drink.\n\nA diverse range of members and guests are welcome for in-depth conversation around the table. Breakfast Connections ticket £20.",
    priceLabel: "£20",
    imageUrl: "https://cdn.evbuc.com/images/1199049209/94766817427/1/original.20250829-093807",
    bookingUrl: "https://www.eventbrite.co.uk/e/breakfast-connections-edinburgh-23022027-tickets-2005768012118",
  },
  {
    airtablePrefix: "c-e-wave2:ebc-friday",
    description: "Edinburgh Businesswomen's Club First Friday networking at Hotel Indigo, Princes Street (10am–12 noon).\n\nNon-members are welcome for up to two First Fridays before joining. A regular morning networking format for women in business in Edinburgh.\n\nBook via the EBC site / members area.",
    priceLabel: "Guest visit / members",
    imageUrl: "https://www.edinburghbusinesswomensclub.co.uk/images/logo.png",
    bookingUrl: "https://www.edinburghbusinesswomensclub.co.uk/events.html",
  }
];

function findFix(airtableId) {
  const id = String(airtableId || '');
  let best = null;
  for (const fix of FIXES) {
    const p = fix.airtablePrefix;
    if (!p) continue;
    if (id === p || id.startsWith(p + ':') || id.startsWith(p)) {
      if (!best || p.length > best.airtablePrefix.length) best = fix;
    }
  }
  return best;
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  const { data: events, error } = await sb
    .from('events')
    .select('id,title,airtable_id,description,external_price_label,image_url,external_booking_url')
    .like('airtable_id', 'c-e-%')
    .eq('status', 'published');
  if (error) throw new Error(error.message);

  console.log(APPLY ? 'APPLY' : 'DRY-RUN', 'events', (events || []).length, 'fixes', FIXES.length);

  const updatedIds = [];
  let skipped = 0;

  for (const ev of events || []) {
    const airtable = String(ev.airtable_id || '');
    const fix = findFix(airtable);
    if (!fix) {
      skipped += 1;
      continue;
    }

    const patch = { description: fix.description };
    if (fix.priceLabel) patch.external_price_label = normalizeExternalPriceLabel(fix.priceLabel);
    if (fix.imageUrl) patch.image_url = eventImageDbValue(fix.imageUrl);
    if (fix.bookingUrl) patch.external_booking_url = normalizeExternalBookingUrl(fix.bookingUrl);

    if (!APPLY) {
      console.log('would update', airtable, '←', fix.airtablePrefix, fix.priceLabel || '');
      updatedIds.push(airtable);
      continue;
    }

    const { error: uerr } = await sb.from('events').update(patch).eq('id', ev.id);
    if (uerr) {
      console.warn('fail', airtable, uerr.message);
    } else {
      updatedIds.push(airtable);
      console.log('updated', airtable);
    }
  }

  console.log('\nUpdated count:', updatedIds.length);
  console.log('Updated airtable_ids:');
  updatedIds.sort().forEach((id) => console.log(id));
  console.log('\nSkipped (no prefix match):', skipped);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
