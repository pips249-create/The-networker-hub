#!/usr/bin/env node
/**
 * Replace stub C+E wave descriptions with proper organiser copy.
 * Also fixes vague price labels and broken image URLs where known.
 *
 *   node scripts/fix-c-e-wave-descriptions.js --apply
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

/** @type {Array<{match:(airtable:string,title:string)=>boolean, description:string, priceLabel?:string, imageUrl?:string, bookingUrl?:string}>} */
const FIXES = [
  {
    match: (a) => a.startsWith('c-e-wave4:cs-'),
    description: `Premier business networking in Surrey and Hampshire — no silly titles, no stuffy rules and above all, no pressure to refer. Friendly, structured breakfast meetings for grown-ups.

Connect South meets fortnightly in local venues across the region. Grab a visitor pass for your nearest group, enjoy breakfast, and see how our pressure-free network can help you build lasting, high-value referral relationships.

Why Connect South?
• Regular fortnightly breakfast meetings
• Structured yet relaxed and friendly format
• No referral pressure and no exclusivity clause
• Flexible participation — one membership per organisation, more than one colleague can attend
• Cross collaboration across Surrey and Hampshire memberships

Visitors are welcome. Book online — £22.50 including breakfast.`,
    priceLabel: '£22.50',
    imageUrl:
      'https://connectsouth.uk/__l5e/assets-v1/cfb1d665-aeaf-4bd2-a67b-336cb21fbc86/guildford-harbour-hotel.png',
  },
  {
    match: (a) => a.startsWith('c-e-wave3:esg-xmas') || a.includes('esg-xmas'),
    description: `ESG Network London's Christmas networking reception — talk Environmental, Social and Governance matters over drinks and canapés at The Burlington Arms in Mayfair.

ESG Network is London's premier business network for professionals working within Environmental, Social/Sustainable and Governance sectors.

Each ticket includes two drinks (alcoholic or soft), a food buffet (including vegetarian options) and your own printed attendee sheet to take away.

Relaxed and casual — no dress code, no speeches, no membership fees and no sales presentations. Just book a ticket and enjoy the evening.`,
    priceLabel: 'From £39.95',
    imageUrl: 'https://cdn.evbuc.com/images/1185376960/27591438487/1/original.20260525-180449',
  },
  {
    match: (a) => a.includes('esg-bfast'),
    description: `ESG Network breakfast networking in Mayfair — meet professionals working across Environmental, Social and Governance sectors over a full breakfast buffet.
    
Each ticket includes teas, coffees and juices, a full breakfast food buffet (including vegetarian options) and your own printed attendee sheet to take away.

Relaxed and casual — no dress code, no speeches, no membership fees and no sales presentations. Guests from any professional sector are welcome.`,
    priceLabel: 'From £39.99',
    imageUrl: 'https://cdn.evbuc.com/images/1185377648/27591438487/1/original.20260525-181557',
  },
  {
    match: (a) => a.includes('esg-lunch'),
    description: `ESG Network lunch networking in Mayfair / the City — connect with professionals across Environmental, Social and Governance sectors over lunch.

Each ticket includes a delicious full lunch buffet (including vegetarian options), a drink (alcoholic or soft) and your own printed attendee sheet to take away.

Relaxed and casual — no speeches, no membership fees and no sales presentations. Open to guests from any professional sector.`,
    priceLabel: 'From £39.99',
    imageUrl: 'https://cdn.evbuc.com/images/1185376960/27591438487/1/original.20260525-180449',
  },
  {
    match: (a) => a.includes('esg-stjames') || a.includes('esg-gherkin'),
    description: `ESG Network evening reception — talk Environmental, Social and Governance matters over drinks and canapés.

Each ticket includes two drinks (alcoholic or soft), a food buffet (including vegetarian options) and your own printed attendee sheet to take away.

Relaxed and casual — no dress code, no speeches, no membership fees and no sales presentations. Book a ticket and enjoy the evening.`,
    priceLabel: 'From £39.99',
    imageUrl: 'https://cdn.evbuc.com/images/1185376969/27591438487/1/original.20260525-180457',
  },
  {
    match: (a) => a.startsWith('c-e-wave5:ebn-'),
    description: `Friendly, informal business networking with Effective Business Network. No pressure, no pitch — come as you are, meet great people, and leave with real support and ideas.

What's included:
• Friendly welcome and new connections
• Great conversations and insightful presentations
• Chance to introduce your business
• Delicious breakfast to start your day
• Relaxed, informal networking with a strong business focus

Meetings open with coffee from 7am, introductions and breakfast from 7.30am, then a member presentation. Visiting comes with no immediate obligation — non-members can attend three events before being invited to join.

Please check category availability on the group website before booking.`,
    priceLabel: 'From £20',
    imageUrl: 'https://cdn.evbuc.com/images/1177922682/224319320/1/original.20260219-115538',
  },
  {
    match: (a) => a.includes('ebp-') && (a.includes('upminster') || a.includes('ingatestone') || a.includes('southend-swib') || a.includes('swib')),
    description: `Essex Business Partnerships believe in creating a safe space for women to support other women — building confidence, knowledge and experience while creating the right work/home balance.

Join like-minded women for Supporting Women in Business networking whilst enjoying a refreshing drink with cake. The group meets monthly to exchange information, develop professional and social contacts, and support each other in pursuit of opportunities, collaborations and new business.

Essex Business Partnerships works countywide across Essex, bringing sole traders through to corporates together through communication, connection and collaboration. Everyone is welcome.`,
    priceLabel: 'From £20',
    imageUrl: 'https://images.humanitix.com/i/4b245c26-db82-4c0e-bf01-c3a3fdbe3cf0.png@seo-500.jpg',
  },
  {
    match: (a) => a.includes('ebp-harlow'),
    description: `Harlow lunch networking with Essex Business Partnerships — one of our signature relaxed networking events in a dedicated space at The Social Club, Harlow Innovation Park.

Join us for a lunchtime of networking and connecting with local businesses. EBP works countywide across Essex to help member businesses grow through communication, connection and collaboration. Sole traders through to corporates are welcome — no lock-outs.

Meetings are held on the 3rd Thursday of each month.`,
    priceLabel: 'From £20',
    imageUrl: 'https://images.humanitix.com/i/0689a767-4eef-42ed-812e-1b6438bfa179.png@seo-500.jpg',
  },
  {
    match: (a) => a.includes('ebp-chelmsford') || a.includes('ebp-southend:'),
    description: `Essex Business Partnerships construction networking — meet monthly to exchange information, develop professional and social contacts, and support each other in pursuit of opportunities, collaboration and new business.

Connect with like-minded individuals and groups in a relaxed and informal environment. EBP works countywide across Essex, bringing all types of businesses together to grow through communication, connection and collaboration. Everyone is welcome.`,
    priceLabel: 'From £20',
    imageUrl: 'https://images.humanitix.com/i/0689a767-4eef-42ed-812e-1b6438bfa179.png@seo-500.jpg',
  },
  {
    match: (a) => a.includes('cn-connect') || a.includes(':cn-connect'),
    description: `Join the Cambridge Network team and fellow members for an afternoon of networking over tea, cakes and fruit at our quarterly Cambridge Network Connect.

No presentations — just welcomes and introductions from our CEO, hosts and sponsors, then plenty of time to meet like-minded companies and new people. Stay as long or as little as you like.

Timings:
• 3pm: registration and networking over coffee and cakes
• ~3.15pm: short welcome from our CEO, hosts and sponsors
• Open networking (meet members and the Cambridge Network team)
• 5pm: event ends

Cambridge Network members and current UoC/ARU staff/students: free. Non-members: £30+VAT. Book early — these events usually sell out.`,
    priceLabel: 'From Free',
    imageUrl: 'https://www.cambridgenetwork.co.uk/sites/default/files/CNC%20-%20Dec%2026.png',
  },
  {
    match: (a) => a.includes('elevating:') || a.includes('c-e-wave5:elevating'),
    description: `Christmas Special with Elevating Business — meet face to face, build genuine relationships and enjoy conversations that create lasting connections. No scripts, no rush, just real people talking.

Join business owners, directors and professionals from Gilston, Eastwick, Harlow and the surrounding area for a relaxed morning of networking. Explain what you do, discover how you may be able to help each other, and start relationships that continue long after the event.

What to expect:
• Relaxed, face-to-face business networking
• Genuine conversations without formal sales pitches
• Opportunities for referrals, collaborations and partnerships
• Friendly environment for first-time visitors and experienced networkers

Limited to 30 places. Agenda: arrival and open networking from 9:00, welcome at 9:15, networking through to 11:00.`,
    priceLabel: '£12.99',
    imageUrl: 'https://crm.elevatingbusiness.co.uk/uploads/events/event-20261119-133943-889575ce.jpg',
  },
  {
    match: (a) => a.includes('cwfe-xmas') || a.includes('cwfe:xmas'),
    description: `Running a business means you don't always get an office Christmas party — so CW Female Entrepreneurs is throwing one for you.

Join female entrepreneurs, freelancers and business owners from across London for a festive celebration at Republic London: panel talk, festive pop-up stalls from women-founded businesses, Christmas raffle, drinks, music and proper networking with women who understand the journey.

Whatever kind of year you've had, you deserve to celebrate how far you've come — surrounded by a community that gets it.`,
    priceLabel: '£12.99',
    imageUrl: 'https://cdn.evbuc.com/images/1197642383/1986878931213/1/original.20261110-001633',
  },
  {
    match: (a) => a.includes('cwfe-cg'),
    description: `Connect & Grow — a morning for women entrepreneurs and freelancers. Good conversations, fresh ideas, genuine support and a room full of women who understand what it's like to build a business of your own.

Every Thursday morning we bring women together over coffee to catch up, share what we're working on and help each other figure things out. No formal presentation, no awkward pitching and no pressure to impress.

You might bring a challenge for feedback, ask for recommendations, talk through something difficult, or share a win. Over time those conversations become friendships, collaborations and opportunities.

Come as you are — whether you're just starting out, freelancing, running an established business or exploring your next idea.`,
    priceLabel: '£9.99',
    imageUrl: 'https://cdn.evbuc.com/images/1197052343/1986878931213/1/original.20261102-024850',
  },
  {
    match: (a) => a.startsWith('c-e-wave6:cuppa') || a.includes('cuppa:'),
    description: `Connect Over A Cuppa — a workshop-style morning for women building or growing a business, hosted at Everyman Harrogate.

Expect a focused theme, practical conversation and time to connect with other women in business in a welcoming cinema café setting. Ideal if you want insight and community without a high-pressure networking format.

Tickets are typically £11 via Eventbrite. Check the listing for the session topic and booking details.`,
    priceLabel: '£11',
    imageUrl: 'https://cdn.evbuc.com/images/1180464483/376906881111/1/original.20260323-135002',
  },
  {
    match: (a) => a.includes('cwib-elevate'),
    description: `Elevate – Festive Edition brings together women business owners from a variety of backgrounds for a special day of connection and growth at The Northorpe Barn, Mirfield.

Includes breakfast, lunch and drinks, networking opportunities, guest speakers (TBC), surprises, and a thoughtfully curated goodie bag. Engage with fellow attendees, share experiences and build relationships that could lead to collaborations and support networks.

A chance to recharge, gain new perspectives and celebrate the strength and resilience of women in business.`,
    priceLabel: '£69',
    imageUrl: 'https://cdn.evbuc.com/images/1180255475/294450256024/1/original.20260319-174701',
  },
  {
    match: (a) => a.includes('cwib-morley'),
    description: `Relaxed business networking morning for women in Morley — meet other local women business owners, get to know each other and make connections in a café setting.

Come along to talk about your business, hear what other women are working on and enjoy conversations with people who understand life as a business owner. Coming on your own? You'll be warmly welcomed.

Small group (maximum around 15). Tickets typically £20.`,
    priceLabel: '£20',
  },
  {
    match: (a) => a.includes('cwib-wakefield-xmas') || a.includes('cwib-leeds-xmas'),
    description: `Festive Christmas meal and networking for women business owners with Connect Women in Biz — a sociable evening to celebrate the year, meet other founders and enjoy good company without forced pitching.

Book via Bookwhen / Eventbrite for venue details and ticket options. Food and drinks may be additional depending on the listing.`,
    priceLabel: 'From £10',
  },
  {
    match: (a) => a.includes('cwib-galentines'),
    description: `Connect Women in Biz Galentine's Small Biz Market & Networking — a welcoming day for female founders, solopreneurs, creatives and consultants.

Relaxed community networking with optional lunch. No awkward pitching and no pressure to perform — just genuine connection and a chance to showcase or discover women-led businesses.`,
    priceLabel: 'Free',
  },
  {
    match: (a) => a.includes('cwib-wakefield:2027'),
    description: `Connect Women in Biz evening networking in Wakefield for female founders, solopreneurs, creatives and consultants.

Relaxed, welcoming events focused on genuine connection and business growth — no awkward pitching, no forced networking and no pressure to perform.`,
    priceLabel: 'From Free',
  },
  {
    match: (a) => a.includes('eel-southall'),
    description: `IPL Christmas Meet & Gathering in Southall with EEL Association — festive networking for entrepreneurs and business owners in the community.

Join fellow founders for an evening of connection, celebration and new introductions at Parkside Yards @ The Green Quarter.`,
    priceLabel: '£1',
  },
  {
    match: (a) => a.includes('eel-city'),
    description: `IPL Christmas Party in the City with EEL Association — festive evening networking for entrepreneurs and business owners at The 1 Bar, Appold Street.

Celebrate the season, meet new contacts and enjoy a night out with the IPL / EEL community in the City of London.`,
    priceLabel: '£3',
    imageUrl: 'https://cdn.evbuc.com/images/1198396404/184043811220/1/original.20261120-152039',
  },
  {
    match: (a) => a.includes('c4di-eoy') || a.includes('c4di:eoy'),
    description: `Boost your business before year-end at C4DI's End of Year Business Improvement Workshop.

Join a fast-paced, interactive 90-minute workshop packed with expert advice, fresh ideas and practical tips. Explore 7–8 expert-led Business Improvement Stations covering marketing, content and SEO, websites, accounts and finance, business development, AI and technology, public speaking, podcasting, HR and procurement.

Work in small groups for around 10 minutes at each station before moving on. Ideal for sole traders, start-ups and established businesses.`,
    priceLabel: 'Free',
    imageUrl: 'https://cdn.evbuc.com/images/1196589693/184043811220/1/original.20261026-122641',
  },
  {
    match: (a) => a.includes('c4di-p2p'),
    description: `Port to Port FOUR returns to Hull — the Humber's trade, innovation and international forum at C4DI.

Format includes a Regional Forum (ports, freight and Humber trade infrastructure), an Innovation Forum (technology for ports and logistics), and an International Forum (routes into new markets, with international perspective from Bulgarian partners).

Brought to you by C4DI, the Hull and Humber Chamber of Commerce and the University of Hull. Speakers announced in the new year. Free registration.`,
    priceLabel: 'Free',
    imageUrl: 'https://cdn.evbuc.com/images/1198396404/184043811220/1/original.20261120-152039',
  },
  {
    match: (a) => a.includes('ew-meaningful'),
    description: `Meaningful Business Event from University of York Enterprise Works: Think Global, Act Local, Be Meaningful.

Join the Meaningful Business Network for a free morning of connection and practical conversation about building businesses that create positive impact — locally and globally. Open to regional entrepreneurs and community builders.`,
    priceLabel: 'Free',
  },
  {
    match: (a) => a.includes('nec:2027') || a.includes(':nec:'),
    description: `The National Entrepreneurs Convention 2027 — Entrepreneurs Circle's flagship two-day conference at the ICC Birmingham.

Join thousands of ambitious business owners for practical strategies, peer learning and world-class speakers focused on growing and scaling your business. Tickets available via the official NEC site.`,
    priceLabel: 'From £499 + VAT',
    imageUrl: 'https://nationalentrepreneursconvention.co.uk/img/27/fb-image.jpg',
  },
  {
    match: (a) => a.includes('ewom-tech'),
    description: `AllBright everywoman Tech Forum 2027 — a flagship day for women in technology and digital, bringing together leaders, founders and professionals for insight, connection and inspiration.

Details, speakers and ticket options are published on the official AllBright everywoman Tech Forum site.`,
    priceLabel: 'See tickets',
    imageUrl:
      'https://allbrighteverywoman.com/tech-forum/wp-content/uploads/sites/44/2026/04/ABEW-Tech-Forum-624x208.png',
  },
  {
    match: (a) => a.includes('crs-netwalk'),
    description: `Walk this way — netwalking with CRS Editorial in Roundhay Park, Leeds.

Meet outside The Mansion inside the park at 11am for an open netwalk: make connections, do business, get your steps in and enjoy the park. Netwalking brings people together resulting in connections, friendships and business.

These walks are free to join. Contact Craig via the CRS Editorial page to confirm you're coming.`,
    priceLabel: 'Free',
    imageUrl: 'https://www.crseditorial.co.uk/wp-content/uploads/2024/11/The-Mansion-Roundhay-Park-scaled.jpg',
  },
  {
    match: (a) => a.includes('eagb'),
    description: `EAGB (Executive Association of Great Britain) has been at the heart of London business since 1929 — bringing together exceptional leaders to connect, collaborate and create opportunities that last.

Guest visits welcome you into a high-calibre networking meeting with seasoned professionals and decision makers. Expect quality introductions, excellent hospitality and a culture of integrity and mutual support.

You are welcome to attend two meetings in advance of submitting a membership application. Book a visit via the EAGB website.`,
    // keep existing prices per date where set
  },

  // —— Wave 1 remaining stubs ——
  {
    match: (a) => a.includes('cotswold-bath'),
    description: `Come and join us at the Cotswold Networking Bath meet-up for a great opportunity to connect with local professionals.

Cotswold Networking is a warm, award-winning face-to-face business membership network that fosters connections among local businesses through meetups and social gatherings. We make sure everyone feels like they belong — supporting each other and helping each other's businesses grow, whilst also having fun doing it.

This in-person Bath Central meetup at House of St John's is ideal whether you're an experienced networker or just starting out. Meet like-minded professionals, build relationships and uncover new opportunities.`,
    priceLabel: 'From £30',
    imageUrl: 'https://cdn.evbuc.com/images/1079127803/1338385562923/1/original.20250722-203308',
  },
  {
    match: (a) => a.includes('cn-ai-winter'),
    description: `Are you ready to move beyond AI hype and generalist tools and start solving real-world problems in your work or research?

Over 3 intensive days (6–8 January 2027), gain practical mastery in unsupervised machine learning and large language models, learn how to build agentic and autonomous systems, and walk away with a toolbox to navigate machine learning problems. Hosted online by Cambridge Centre for Data-Driven Discovery and Professional and Continuing Education, University of Cambridge.

Built for active learning through live demonstrations, hands-on labs, collaborative projects and a hackathon — with tutors and teaching assistants throughout. Fees range from £90 to £650 by sector. Register and pay by 5pm UK, Monday 21 December 2026.`,
    priceLabel: 'From £90',
    imageUrl: 'https://www.cambridgenetwork.co.uk/sites/default/files/1%20LinkedIn%20-%20winter%20school.png',
  },
  {
    match: (a) => a.includes('cn-mindfulness'),
    description: `A practical, interactive mindfulness workshop introducing simple techniques to manage everyday workplace stress, strengthen attention and develop resilience.

Modern working life can be demanding. This Cambridge Network session combines short guided practices, reflection and practical exercises you can use professionally and personally — covering stress awareness, breathing and body awareness, attention, and responding to challenge with greater awareness.

Led by The Mindfulness Practice, Cambridge (Mindfulness Now method). No previous experience needed. Online via Google Meet. Standard £45; Cambridge Network members £30 with code CAMNET30.`,
    priceLabel: 'From £30',
    imageUrl: 'https://www.cambridgenetwork.co.uk/sites/default/files/mindfulness_profile_artwork_clean_0.jpg',
  },
  {
    match: (a) => a.includes('cn-ttm'),
    description: `Being a new manager can be tough. Cambridge Network's Transition to Management is a two-day course with a practical toolkit of best-practice dos and don'ts to help new managers avoid mistakes and feel equipped in their first management role.

Aimed at team leaders, supervisors and project managers new to the role (or preparing for promotion). You'll cover the early days of the management mindset, the people dimension (communication, motivation, SMART objectives), building high-performing teams and delegation, and developing others through 1:1s, feedback and performance conversations.

Members typically receive preferential rates (around 33% off). Book via Cambridge Network learning.`,
    priceLabel: 'See Cambridge Network',
  },
  {
    match: (a) => a.includes('dorset-agm'),
    description: `Dorset Chamber Members Only — Annual General Meeting 2026.

11 December | 10.00am–12.00noon | The Hilton, Bournemouth | Free for members.

All Dorset Chamber members are invited to attend the 2026 Annual General Meeting. The AGM sits on the same day as the Christmas Lunch — book the lunch separately if you plan to stay on. Confirm final agenda details when booking on the Chamber site.`,
    priceLabel: 'Free',
    imageUrl: 'https://dorsetchamber.co.uk/wp-content/uploads/2026/11/a5a39013-a692-483a-a642-a3c7690d90f0.png',
  },
  {
    match: (a) => a.includes('dorset-coffee'),
    description: `This event is for members who have recently joined Dorset Chamber only.

Make the most of your Dorset Chamber membership from the very beginning. Our New Members Coffee Morning helps you discover the support, opportunities and connections available as part of the Dorset Chamber community.

Join us at Chamber House for an informal, welcoming session where you can meet the Dorset Chamber team, learn more about your membership and start building relationships with other new members from across Dorset's business community.`,
    priceLabel: 'Free',
    imageUrl: 'https://dorsetchamber.co.uk/wp-content/uploads/2026/11/3e5886a5-0acd-4a40-95f6-657d88f78df0-1024x576.png',
  },
  {
    match: (a) => a.includes('dorset-walk'),
    description: `Join Dorset Chamber for our popular Connecting in Nature breakfast walk at Avon Country Park / Avon Heath.

Physical activity and getting outside are vital to health and wellbeing — which is why this networking walk is so well attended. Dogs are welcome (off-lead on heath outside nesting season, keeping to paths). Avon Heath is an SSSI of rare lowland heathland; in January look for stonechats, Dartford warblers, fungi and possibly roe deer.

Limited spaces — book early via Dorset Chamber. Members £12+VAT; non-members £20+VAT.`,
    priceLabel: 'From £12 + VAT',
    imageUrl: 'https://dorsetchamber.co.uk/wp-content/uploads/2026/11/be72b553-ba0b-4c0a-be5b-93685b0b621e.png',
  },
  {
    match: (a) => a.includes('dorset-export'),
    description: `Export Controls — practical half-day workshop with Dorset Chamber.

8 December 2026, 9.30am–12.30pm, online via Microsoft Teams. Understand your export control responsibilities and trade with greater confidence. Navigating international export controls can be complicated — learn which goods are controlled, when an export licence may be needed, and how compliance fits your operations.

Ideal for export administrators, shipping and logistics coordinators, compliance managers, import/export personnel and anyone responsible for international trade documentation. No previous specialist knowledge required. Presented and hosted by International Trade Matters. Members £200; standard £225.`,
    priceLabel: 'From £200',
    imageUrl: 'https://dorsetchamber.co.uk/wp-content/uploads/2026/11/fd1e6c0e-52b4-4412-bc2b-888515284b03.png',
  },
  {
    match: (a) => a.includes('dorset-commodity'),
    description: `Understanding Commodity Codes — Dorset Chamber international trade training (online via MS Teams).

An introductory course giving fundamental skills to classify goods for import and export, with up-to-date notes and practical experience using the UK Global Tariff. After the course you'll understand what commodity codes are used for, how to classify a range of goods, and where to go for further advice.

For international trade and finance administrators and managers, procurement and technical experts responsible for commodity codes. Mistakes here can be costly — valuable for newcomers and as a refresher. Members £295; standard £350.`,
    priceLabel: 'From £295',
    imageUrl: 'https://dorsetchamber.co.uk/wp-content/uploads/2026/03/6abb0075-ef62-4a3a-9734-ec740a5bef91.png',
  },
  {
    match: (a) => a.includes('egba-agm'),
    description: `East Grinstead Business Association Annual General Meeting at Chartham Park Golf & Country Club.

The agenda includes a review of 2026 and EGBA's plans and priorities for the year ahead. Ask questions, share your views on the Association's activities, and let us know what you want from your membership.

Thursday 25 February 2027, 18:00–20:00. Attendance is free for members and their guests.`,
    priceLabel: 'Free',
    imageUrl: 'https://egba.co.uk/wp-content/uploads/2016/10/chartham-park.jpg',
  },
  {
    match: (a) => a.includes('egba-atrium'),
    description: `EGBA monthly member networking in the newly refurbished Atrium Cinema, East Grinstead — kindly hosted by the venue.

A relaxed evening to catch up with fellow East Grinstead Business Association members and guests. Thursday 28 January 2027, 18:00–20:00. Free to attend — more details on the EGBA events page.`,
    priceLabel: 'Free',
    imageUrl: 'https://egba.co.uk/wp-content/uploads/2026/05/EGBA_with_tag_ranged_left.png',
  },
  {
    match: (a) => a.includes('egba-xmas'),
    description: `Come along to share festive cheer with fellow East Grinstead Business Association members at London Road Bar & Grill.

A great chance to catch up over a glass of something and a few nibbles, and enjoy the vibe at this iconic EG hospitality venue. Tuesday 8 December 2026, 18:00–20:00. Free — email fiona@egba.co.uk to confirm you're coming, or book via the EGBA event page.`,
    priceLabel: 'Free',
    imageUrl: 'https://egba.co.uk/wp-content/uploads/2016/07/LRBG-Logo-Featured-1.jpg',
  },
  {
    match: (a) => a.includes('gm-central') || a.includes('gm-salford'),
    description: `GM Chamber Networking Central brings together businesses from Manchester, Salford and the surrounding areas to build connections, create opportunities and drive change.

Open, inclusive networking with refreshments served. Members free; non-members £22. We celebrate the diversity of our city region and ask all delegates to uphold our professional code. Photos may be taken on the day — flag if you prefer not to feature.`,
    priceLabel: 'From Free',
    imageUrl: 'https://gmc-uat.s3.eu-west-2.amazonaws.com/public/1357/Membership-%281%29.png',
  },
  {
    match: (a) => a.includes('gm-north'),
    description: `Build connections, create opportunities and drive change at GM Chamber Networking North – Bury.

Brings together businesses of all sizes and sectors from Oldham, Rochdale, Bury and surrounding areas — all businesses welcome. Meaningful local connections and a platform for new opportunities. Members free; non-members £22. At Village Hotel Bury.`,
    priceLabel: 'From Free',
    imageUrl: 'https://gmc-uat.s3.eu-west-2.amazonaws.com/public/1357/Membership-%281%29.png',
  },
  {
    match: (a) => a.includes('gm-south'),
    description: `GM Chamber Networking South – Trafford morning networking for businesses across south Greater Manchester.

Build connections, create opportunities and drive change with Chamber members and guests. Open, inclusive and welcoming. Members free; non-members typically £22. Confirm venue on the Chamber events page when booking.`,
    priceLabel: 'From Free',
    imageUrl: 'https://gmc-uat.s3.eu-west-2.amazonaws.com/public/1357/Membership-%281%29.png',
  },
  {
    match: (a) => a.includes('gm-index'),
    description: `Greater Manchester Business Index — quarterly briefing from Greater Manchester Chamber and The Growth Company.

As the GM economy continues to outperform the rest of the UK, understand, interpret and apply key economic indicators in your planning. Live data, clear insights and commentary on confidence, inflation, demand and growth — plus a senior panel and Q&A to help you plan for the year ahead.

December session at KPMG, 1 St Peter's Square, Manchester. Sponsored by Uber for Business.`,
    priceLabel: 'See GM Chamber',
    imageUrl: 'https://gmc-uat.s3.eu-west-2.amazonaws.com/public/1357/Membership-%281%29.png',
  },
  {
    match: (a) => a.includes('c-e-wave2:ebf') || a.includes(':ebf:'),
    description: `Friendly, structured business networking every Thursday morning in Brentwood. Your first visit is free with no obligation to join.

Essex Business Forum (EBF) is an independent networking group of around 30 local businesses — from trades and property to finance, creative and professional services. We've met every week since 2011 and only accept one member per trade or profession, so members actively refer business to each other rather than competing.

Meeting format: education slot, 60-second intros (including visitors), one 10-minute spotlight, then referrals and thank-yous. Members pass around £65,000 of business to each other every month. Arrive by 6:25am at The Barnyard Café, Calcott Hall Farm, Ongar Road, Brentwood CM15 9HS. Free parking. Business or smart casual.`,
    priceLabel: 'Free first visit',
    imageUrl: 'https://cdn.evbuc.com/images/1197411936/3020136512605/1/original.20261106-083540',
  },
];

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

  console.log(APPLY ? 'APPLY' : 'DRY-RUN', 'events', events.length);
  let updated = 0;
  let unmatched = [];

  for (const ev of events || []) {
    const airtable = String(ev.airtable_id || '');
    // Telford already fixed with full copy — skip if already long proper desc
    if (airtable.includes('telford') && (ev.description || '').length > 600) {
      console.log('skip (already good)', airtable);
      continue;
    }
    const fix = FIXES.find((f) => f.match(airtable, ev.title));
    if (!fix) {
      unmatched.push(airtable + ' | ' + ev.title);
      continue;
    }

    const patch = { description: fix.description };
    if (fix.priceLabel) patch.external_price_label = normalizeExternalPriceLabel(fix.priceLabel);
    if (fix.imageUrl) patch.image_url = eventImageDbValue(fix.imageUrl);
    if (fix.bookingUrl) patch.external_booking_url = normalizeExternalBookingUrl(fix.bookingUrl);

    if (!APPLY) {
      console.log('would update', airtable, '→', fix.description.slice(0, 60).replace(/\n/g, ' '), '…');
      updated += 1;
      continue;
    }

    const { error: uerr } = await sb.from('events').update(patch).eq('id', ev.id);
    if (uerr) console.warn('fail', airtable, uerr.message);
    else {
      updated += 1;
      console.log('updated', airtable);
    }
  }

  console.log('\nUpdated', updated);
  if (unmatched.length) {
    console.log('\nUnmatched (still stub):', unmatched.length);
    unmatched.forEach((u) => console.log(' ', u));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
