#!/usr/bin/env node
/**
 * Expand thin Link Out descriptions for recent imports (SEO-friendly copy).
 *
 *   node scripts/enrich-recent-import-descriptions.js
 *   node scripts/enrich-recent-import-descriptions.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');

const APPLY = process.argv.includes('--apply');

const RIBBONS_CADENCE = {
  'Ribbons Crowthorne': '4th Wednesday of the month from 08:45',
  'Ribbons Newbury': '3rd Thursday of the month from 09:00',
  'Ribbons Shinfield': '1st Tuesday of the month from 09:00',
  'Ribbons Bournemouth': '3rd Thursday of the month from 08:45',
  'Ribbons Basingstoke': '1st Thursday of the month, 08:45–11:00',
  'Ribbons Fleet': '2nd Tuesday of the month from 08:45',
  'Ribbons Southampton': '2nd Thursday of the month from 08:45',
  'Ribbons Winchester': '3rd Wednesday of the month from 08:45',
  'Ribbons Hitchin': '3rd Wednesday of the month from 08:45',
  'Ribbons Lincoln': '2nd Thursday of the month from 08:45',
  'Ribbons Farnham': '2nd Wednesday of the month from 09:00',
  'Ribbons Woking': '3rd Tuesday of the month from 08:45',
};

function ribbonsDesc(ev) {
  const cadence = RIBBONS_CADENCE[ev.title] || 'monthly morning meeting';
  const place = [ev.venue, ev.city, ev.postcode].filter(Boolean).join(', ');
  return (
    ev.title +
    ' is a guided Ribbons Network breakfast meeting for business owners who want intentional, outcome-focused networking — not a free-for-all mixer.\n\n' +
    'Meetings run on the ' +
    cadence +
    (place ? ' at ' + place : '') +
    '. Expect structured introductions, warm facilitation and conversations designed to uncover referrals, collaborations and practical next steps. Ribbons groups meet across Berkshire, Dorset, Hampshire, Hertfordshire, Lincolnshire and Surrey.\n\n' +
    'Guests can visit twice before deciding whether to join. In-person guest visits are £30 per meeting. Book your place via the Ribbons visit page: https://ribbons-network.com/visit/\n\n' +
    'Ideal if you are looking for local business networking near ' +
    (ev.city || 'your area') +
    ', a supportive peer group, and a clear format that respects your morning.'
  );
}

function samDesc(ev) {
  const title = ev.title || '';
  if (/Bradford|Leeds/i.test(title)) {
    return (
      'SAM Networking Bradford / Leeds breakfast meeting — every Wednesday, 7:15–9:00am at Cedar Court Hotel, Mayo Avenue, Rooley Lane, Bradford BD5 8HW (top of the M606).\n\n' +
      'Join a friendly, high-energy Yorkshire business networking breakfast hosted personally by Sam. Expect introductions, open conversation, referrals and a full breakfast with free parking included in the meeting fee. The group is popular with SME owners, freelancers and professionals across Leeds, Bradford and the surrounding corridor.\n\n' +
      'Membership is £40 a month plus the weekly meeting fee (£14 for morning meetings). First-time guests are welcome — book via https://sam-networking.co.uk/bradford-leeds/ or email sam@sam-networking.co.uk.\n\n' +
      'Looking for weekly business networking in Leeds or Bradford with a warm host and a consistent room? SAM’s Wednesday breakfast is built for that.'
    );
  }
  if (/Huddersfield/i.test(title)) {
    return (
      'SAM Networking Huddersfield breakfast meeting — every Friday, 7:15–9:00am at Cedar Court Hotel Ainley Top, Lindley Moor Road, Huddersfield HD3 3RH (two minutes from M62 junction 24).\n\n' +
      'Start the weekend with structured breakfast networking hosted by Sam. Members and guests share updates, swap introductions and build long-term referral relationships in a relaxed, supportive room. Free parking is included with your meeting fee.\n\n' +
      'Morning meeting fee £14 (membership £40/month). Book your first Friday via https://sam-networking.co.uk/huddersfield/ or email sam@sam-networking.co.uk.\n\n' +
      'A strong fit for Huddersfield, Halifax-border and West Yorkshire business owners who want weekly face-to-face networking without a hard sell.'
    );
  }
  if (/Halifax Breakfast/i.test(title)) {
    return (
      'SAM Networking Halifax breakfast meeting — every Thursday, 7:15–9:00am at Cedar Court Hotel Ainley Top, Lindley Moor Road, Huddersfield HD3 3RH, right on the Halifax / Huddersfield border (M62 J24).\n\n' +
      'Weekly early-morning business networking with breakfast, introductions and a community that shows up to help each other grow. Hosted by Sam, who runs every face-to-face SAM meeting personally so the culture stays warm and consistent.\n\n' +
      'Meeting fee £14 for mornings; membership £40/month. Book via https://sam-networking.co.uk/halifax/ or email sam@sam-networking.co.uk.\n\n' +
      'Ideal for Halifax, Elland, Brighouse and Calderdale businesses looking for regular Thursday networking with free parking and a full breakfast.'
    );
  }
  if (/Lunch/i.test(title)) {
    return (
      'SAM Networking Lunch — every Thursday, 11:00am–1:00pm at Cedar Court Hotel Ainley Top, Lindley Moor Road, Huddersfield HD3 3RH (M62 junction 24).\n\n' +
      'A midday alternative to SAM’s breakfast groups: the same supportive Yorkshire networking culture over lunch. Meet SME owners and professionals, share what you do, and build referral relationships without an early alarm.\n\n' +
      'Lunchtime meeting fee £15.50; membership £40/month. Book via https://sam-networking.co.uk/lunch/ or email sam@sam-networking.co.uk.\n\n' +
      'Perfect if you want Thursday business networking in Huddersfield / Halifax but prefer a lunch slot to a 7:15am start.'
    );
  }
  if (/Online/i.test(title)) {
    return (
      'SAM Networking Online — every Tuesday, 8:00–9:00am live on Zoom.\n\n' +
      'A focused one-hour online networking session hosted by Sam, with the same friendly SAM culture as the Yorkshire face-to-face groups. Ideal if you are travelling, working remotely, or want to stay connected between in-person meetings.\n\n' +
      'Meeting fee £14; membership £40/month. Book via https://sam-networking.co.uk/online/ or email sam@sam-networking.co.uk.\n\n' +
      'Join SAM’s Tuesday Zoom networking if you want structured online business networking with a proven host and an engaged member community.'
    );
  }
  return String(ev.description || '');
}

function nexusDesc(ev) {
  const title = ev.title || '';
  if (/London City/i.test(title)) {
    return (
      'Property Nexus London City Property Networking Event — Monday 19 January 2027, 6:30–9:00pm at Be At One Monument, 28 King William Street, London EC4R 9AT.\n\n' +
      'An evening of drinks and introductions for property investors, developers, agents, lenders and property professionals across London and the South East. Property Nexus events are designed for deal-flow conversations, market insight and expanding your property network in a social City setting.\n\n' +
      'Tickets from £35. Book on the organiser site: https://propertynexus.co.uk/etn/london-city-property-networking-event-january-2027/\n\n' +
      'If you are searching for property networking in London, a City drinks event near Monument, or your next Property Nexus meetup, this January evening is the place to be.'
    );
  }
  if (/Pre-MIPIM|MIPIM/i.test(title)) {
    return (
      'Property Nexus Pre-MIPIM Property Networking Event 2027 (the BIG one!) — Monday 2 March 2027, 6:30–9:30pm at Core Bar, Aldermary House, 10–15 Queen Street, London EC4N 1TX.\n\n' +
      'The flagship London kick-off before MIPIM: a larger Property Nexus evening for investors, developers, brokers and property professionals heading into the Cannes season. Expect drinks, high-energy networking and the connections that set up your MIPIM week.\n\n' +
      'Tickets from £35. Book via https://propertynexus.co.uk/etn/pre-mipim-property-networking-event-2027-the-big-one/\n\n' +
      'Book early if you want Pre-MIPIM property networking in London with the Property Nexus community before the main international conference.'
    );
  }
  if (/Birmingham/i.test(title)) {
    return (
      'Property Nexus Birmingham Property Networking Event — Tuesday 17 March 2027, 6:00–8:30pm at All Bar One Brindley Place, Units 12G–13G Waters Edge, Brindley Place, Birmingham B1 2HL.\n\n' +
      'West Midlands property networking for investors, developers, landlords and industry professionals. Mix drinks with introductions in Brindley Place and meet the regional Property Nexus crowd.\n\n' +
      'Tickets from £30. Book via https://propertynexus.co.uk/etn/birmingham-property-networking-event-march-2027/\n\n' +
      'A strong option for Birmingham property networking, Brindley Place drinks events, and anyone building deal flow across the Midlands.'
    );
  }
  if (/Manchester/i.test(title)) {
    return (
      'Property Nexus Manchester Property Networking Event — Tuesday 24 March 2027, 6:00–8:30pm at Be At One Manchester, 80 Deansgate, Manchester M3 2ER.\n\n' +
      'North West property networking on Deansgate — drinks, introductions and conversations for investors, developers and property professionals across Greater Manchester and the wider region.\n\n' +
      'Tickets from £30. Book via https://propertynexus.co.uk/etn/manchester-property-networking-event-march-2027/\n\n' +
      'Join Property Nexus in Manchester if you want evening property networking in the city centre with a focused investor and developer audience.'
    );
  }
  return String(ev.description || '');
}

function revitaliseDesc(ev) {
  if (/Last Wednesday|Revitalise Online/i.test(ev.title || '')) {
    return (
      'Revitalise Online — last Wednesday of the month on Zoom (typically a morning networking break).\n\n' +
      'Revitalise Business Club’s interactive online session is built for business owners who want structure, not small talk. Expect Flash Your Business introductions, Business Meet Exchange rounds, member or speaker spotlights, and Discovery-style conversations that help you stay Active, Engaged, Accountable and Visible.\n\n' +
      'Members and first-time guests are welcome. Visitor tickets are available from around £10.64 depending on the booking link. See upcoming sessions and book via https://revitalisenetworking.online/events\n\n' +
      'Choose this if you want monthly online business networking on Zoom with a clear format, global reach and a supportive Revitalise community.'
    );
  }
  if (/RBC Online/i.test(ev.title || '')) {
    return (
      'RBC Online Monthly Networking Event — Revitalise Business Club’s live Zoom networking experience.\n\n' +
      'Join Flash Your Business introductions, 1:1 Business Meet Roulette, themed Discovery & Opportunity rooms and a member or speaker spotlight. Sessions are designed to create useful connections quickly while keeping energy high and purposeful.\n\n' +
      'Open to RBC members, first-time guests and returning visitors. Book via MyNethub / Revitalise: https://revitalisenetworking.online/events (visitor tickets typically from around £10.64).\n\n' +
      'Ideal for founders and professionals who want structured online networking with Revitalise rather than an unstructured Zoom mixer.'
    );
  }
  return String(ev.description || '');
}

function screenpopDesc(ev) {
  const place = String(ev.title || '').replace(/^ScreenPop\s+/i, '').trim() || ev.city || 'your local group';
  const where = [ev.venue, ev.city, ev.postcode].filter(Boolean).join(', ');
  const book = ev.external_booking_url || 'https://www.screenpop.co.uk/our-groups/';
  const propertyBit = /Property/i.test(ev.title || '')
    ? ' This specialist ScreenPop Property Group is open to people working in property and the trades, with a buffet lunch format and no single-category lockout.\n\n'
    : /Wellness/i.test(ev.title || '')
      ? ' This specialist Wellness group brings together people working in health and wellness, with a single-sector lockout so your seat is protected.\n\n'
      : ' Local ScreenPop Meets groups use a single-category lockout so each profession has a clear seat in the room.\n\n';
  return (
    'ScreenPop Meets — ' +
    place +
    ' is an informal, vibrant monthly business networking meeting for owners and professionals across the East Midlands.\n\n' +
    'Meet at ' +
    (where || place) +
    '. The ScreenPop format is welcoming and collaborative: get to know local business owners, share what you do, and build referrals in a room that feels human rather than corporate.' +
    propertyBit +
    'Guests can usually visit a meeting free of charge when their category is available (and launch meetings for new groups). Membership details are on https://www.screenpop.co.uk/membership-fees/. Find your group and get in touch via ' +
    book +
    '\n\n' +
    'Search for ScreenPop networking in ' +
    (ev.city || place) +
    ' if you want monthly face-to-face business networking across Nottinghamshire, Derbyshire, Leicestershire or Lincolnshire.'
  );
}

function iomDesc(ev) {
  if (/Three Ministers/i.test(ev.title || '')) {
    return (
      'Three Ministers 2027: Charter for Change – What Happens Next? is an Isle of Man Chamber in-person briefing and networking breakfast on Friday 15 January 2027, 08:30–10:30 at Comis Hotel & Golf Resort, Douglas.\n\n' +
      'Hear directly from the Chief Minister and the Ministers for Enterprise and for Justice & Home Affairs as the Chamber explores what the Charter for Change means for Isle of Man businesses in 2027 — policy direction, enterprise priorities and the practical implications for members and the wider business community.\n\n' +
      'Expect a structured programme with ministerial insight, Q&A and time to network with Chamber members, island employers and professional advisers. Ideal for business owners, directors and senior leaders who want early clarity on the political and economic agenda shaping the Isle of Man economy.\n\n' +
      'Tickets and full agenda: book via the Isle of Man Chamber on Glue Up — https://iomchamber.glueup.com/event/201451\n\n' +
      'Looking for Isle of Man business networking, Chamber events in Douglas, or a Three Ministers briefing at Comis Hotel? Reserve your place through the Chamber website.'
    );
  }
  if (/Christmas Party/i.test(ev.title || '')) {
    return (
      'Isle of Man Chamber Christmas Party — festive evening networking with the Chamber community at MannBenham, Douglas.\n\n' +
      'Celebrate the end of the year with fellow Isle of Man business owners, members and guests. Enjoy seasonal hospitality, informal networking and a chance to reconnect with the island’s leading business community before the new year.\n\n' +
      'Book via Isle of Man Chamber: https://iomchamber.glueup.com/event/200422\n\n' +
      'A highlight of the Chamber calendar for anyone involved in Isle of Man business networking and member events in Douglas.'
    );
  }
  return String(ev.description || '');
}

const ORG_BUILDERS = [
  { id: '05e3883b-b0e5-48dc-90b7-2a1e4d0960f3', name: 'Property Nexus', build: nexusDesc },
  { id: '7c4404f4-1e75-4daf-bc5e-ea2a40e8febe', name: 'Revitalise', build: revitaliseDesc },
  { id: '894c525e-79b0-4687-89b5-6e3bd5793d47', name: 'Ribbons', build: ribbonsDesc },
  { id: 'fd00b3ee-ba56-4f52-843f-229317121190', name: 'SAM', build: samDesc },
  { id: '554d0e99-33f9-4ab5-b11e-2b97b8d87df7', name: 'ScreenPop', build: screenpopDesc },
  { id: '423f0d7f-b49a-4032-bc09-0f96940fc79f', name: 'Isle of Man Chamber', build: iomDesc },
];

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry-run (pass --apply to write)');

  let updated = 0;
  let skipped = 0;

  for (const org of ORG_BUILDERS) {
    console.log('\n=== ' + org.name + ' ===');
    const { data, error } = await sb
      .from('events')
      .select(
        'id,title,description,venue,city,postcode,external_booking_url,external_price_label,starts_at'
      )
      .eq('organiser_id', org.id)
      .gte('starts_at', '2026-12-01');
    if (error) {
      console.warn('  fetch failed', error.message);
      continue;
    }

    // One description per title (series share copy)
    const byTitle = new Map();
    for (const ev of data || []) {
      if (!byTitle.has(ev.title)) byTitle.set(ev.title, ev);
    }

    for (const [title, sample] of byTitle) {
      const next = String(org.build(sample) || '').trim();
      const prev = String(sample.description || '').trim();
      if (!next || next === prev) {
        skipped += 1;
        console.log('  · skip (unchanged): ' + title + ' (' + prev.length + ' chars)');
        continue;
      }
      const ids = (data || []).filter((r) => r.title === title).map((r) => r.id);
      console.log(
        '  · ' + title + ' — ' + prev.length + ' → ' + next.length + ' chars × ' + ids.length
      );
      if (!APPLY) continue;
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50);
        const { error: upErr } = await sb.from('events').update({ description: next }).in('id', chunk);
        if (upErr) console.warn('    update failed', upErr.message);
        else updated += chunk.length;
      }
    }
  }

  console.log('\nDone. updated=' + updated + ' skippedTitles=' + skipped);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
