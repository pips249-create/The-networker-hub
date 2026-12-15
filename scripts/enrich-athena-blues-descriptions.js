#!/usr/bin/env node
/**
 * Replace thin / host-bio Athena + Blues descriptions with guest-facing SEO copy.
 *
 *   node scripts/enrich-athena-blues-descriptions.js
 *   node scripts/enrich-athena-blues-descriptions.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');

const APPLY = process.argv.includes('--apply');
const ATHENA_ID = '302e22e3-18fc-4093-b86c-f567706c59cf';
const BLUES_ID = '471eb628-1ff4-4ffc-8f93-18e57054d2c1';
const MIN_CHARS = 320;

function placeFromAthenaTitle(title) {
  let t = String(title || '').trim();
  t = t.replace(/^Athena\s+/i, '');
  t = t.replace(/^In Person\s+/i, '');
  t = t.replace(/\s+2027\s*$/i, '');
  return t.trim() || 'your local area';
}

function visitorLine(priceLabel) {
  const p = String(priceLabel || '').trim();
  if (!p) {
    return 'Visitors are welcome — check the Athena event page for guest details and book at least 48 hours ahead where possible.';
  }
  if (/£\s*0|free/i.test(p)) {
    return 'Guest visits are available — confirm details and reserve your place on the Athena event page (book at least 48 hours ahead where possible).';
  }
  return (
    'Visitors typically pay ' +
    p.replace(/\s*visitors?/i, '').trim() +
    ' to attend as a guest. Book via the Athena event page at least 48 hours ahead where possible.'
  );
}

function athenaDesc(ev) {
  const title = String(ev.title || '').trim();
  const place = placeFromAthenaTitle(title);
  const online = /online/i.test(ev.meeting_type || '') || /online/i.test(ev.location_label || '');
  const book = ev.external_booking_url || 'https://theathenanetwork.com/events/';
  const priceBit = visitorLine(ev.external_price_label);

  if (/Cappuccino Connections/i.test(title) && /In Person|Wembley/i.test(title)) {
    return (
      'In Person Cappuccino Connections – Wembley Park is an informal Athena Network meet-up for women in business across north-west London.\n\n' +
      'Join fellow entrepreneurs and professionals over coffee for relaxed introductions, warm conversation and practical connections — a lighter alternative to a formal monthly group meeting, still with the supportive Athena culture.\n\n' +
      'Sessions usually run mid-morning at Wembley Park. ' +
      priceBit +
      '\n\n' +
      'Book your place: ' +
      book +
      '\n\n' +
      'Ideal if you are searching for women’s business networking in Wembley, Harrow or north-west London, or an in-person Athena Cappuccino Connections session.'
    );
  }

  if (/Cappuccino Connections/i.test(title)) {
    return (
      'Multi Region Cappuccino Connections is The Athena Network’s informal coffee-style networking session for women in business — open across Athena regions.\n\n' +
      'Expect a welcoming online format focused on introductions, conversation and collaboration rather than a long formal agenda. It is a great way to meet Athena members beyond your home group and practise strategic networking in a friendly setting.\n\n' +
      priceBit +
      '\n\n' +
      'Reserve your seat: ' +
      book +
      '\n\n' +
      'Search for Athena Cappuccino Connections if you want flexible women’s networking online with The Athena Network community.'
    );
  }

  if (/Brunch/i.test(title)) {
    return (
      'Women’s Business Networking Brunch – Oxfordshire is an in-person Athena Network gathering for female founders, freelancers and leaders across Oxfordshire.\n\n' +
      'Enjoy a brunch setting with introductions, conversation and space to build strategic connections with other women in business. Athena events combine community, collaboration and practical business development in a supportive environment.\n\n' +
      priceBit +
      '\n\n' +
      'Book via The Athena Network: ' +
      book +
      '\n\n' +
      'A strong fit if you want women’s networking in Oxfordshire, an Athena brunch event, or face-to-face connections with local businesswomen.'
    );
  }

  const formatBit = online
    ? 'This group meets online (typically 12:00–2:00pm), so you can join from anywhere while still building local and regional relationships.'
    : 'This is an in-person Athena meeting — check the booking page for the venue and arrival details.';

  const areaBit = online
    ? ' women in and around ' + place
    : ' women meeting in ' + place;

  return (
    title +
    ' is an Athena Network women’s business networking meeting for' +
    areaBit +
    '.\n\n' +
    'Athena groups help female entrepreneurs and executives connect, collaborate and grow through structured monthly meetings, strategic introductions and a supportive member community. At the meeting you will meet other businesswomen, hear from the group, and explore partnerships, referrals and personal development.\n\n' +
    formatBit +
    ' ' +
    priceBit +
    '\n\n' +
    'Book your visit on The Athena Network: ' +
    book +
    '\n\n' +
    'Looking for women’s networking near ' +
    place +
    ', online Athena meetings, or a welcoming community of women in business? This ' +
    place +
    ' session is a clear place to start.'
  );
}

function bluesDesc(ev) {
  const book =
    ev.external_booking_url ||
    'https://southendunitedfc.ktckts.com/event/seu2627bbcfeb/blues-business-club-february-2027';
  return (
    'Blues Business Club — February 2027 is Southend United’s morning business networking event at Roots Hall in the Blues Legends Lounge.\n\n' +
    'Join local professionals on Tuesday 2 February 2027, 9:00–11:00am, for tea, coffee and pastries, insights from a club official, and relaxed introductions with other Southend and Essex business people. It is a friendly football-club setting designed for conversation, contacts and community — not a hard-sell seminar.\n\n' +
    'Tickets are £10 via Southend United’s ticketing site. Venue: Roots Hall, Victoria Avenue, Southend-on-Sea SS2 6NW (Blues Legends Lounge).\n\n' +
    'Book here: ' +
    book +
    '\n\n' +
    'Ideal if you want business networking in Southend-on-Sea, Essex networking at a football club, or the Blues Business Club at Roots Hall.'
  );
}

function needsRewrite(prev, next) {
  const p = String(prev || '').trim();
  if (!p) return true;
  if (p.length < MIN_CHARS) return true;
  if (p === next) return false;
  // Host-bio / placeholder scrapes
  if (
    /^(I have been|Hi[,’']? I|After a |Sophie |Helen is|As your Regional|Welcome to the|What you should know|Celebrating |Our .+ women’s business networking group is a dynamic)/i.test(
      p
    )
  ) {
    return true;
  }
  // Truncated mid-sentence from scrape cap
  if (p.length >= 470 && p.length <= 480 && !/[.!?]"?$/.test(p)) return true;
  if (/We are the average of the 5 pe$/i.test(p)) return true;
  if (/started volunteer$/i.test(p)) return true;
  return p.length < next.length - 40; // prefer fuller SEO copy when clearly longer
}

async function enrichOrg(sb, organiserId, name, build) {
  console.log('\n=== ' + name + ' ===');
  const { data, error } = await sb
    .from('events')
    .select(
      'id,title,description,meeting_type,location_label,venue,city,external_booking_url,external_price_label,starts_at'
    )
    .eq('organiser_id', organiserId)
    .neq('status', 'cancelled')
    .gte('starts_at', '2026-12-01');
  if (error) throw new Error(error.message);

  let updated = 0;
  let skipped = 0;
  for (const ev of data || []) {
    const next = String(build(ev) || '').trim();
    const prev = String(ev.description || '').trim();
    if (!next || !needsRewrite(prev, next)) {
      skipped += 1;
      console.log('  · keep ' + ev.title + ' (' + prev.length + 'c)');
      continue;
    }
    console.log('  · ' + ev.title + ' — ' + prev.length + ' → ' + next.length + 'c');
    if (!APPLY) continue;
    const { error: upErr } = await sb.from('events').update({ description: next }).eq('id', ev.id);
    if (upErr) console.warn('    failed', upErr.message);
    else updated += 1;
  }
  return { updated, skipped, total: (data || []).length };
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry-run (pass --apply to write)');

  const a = await enrichOrg(sb, ATHENA_ID, 'The Athena Network', athenaDesc);
  const b = await enrichOrg(sb, BLUES_ID, 'The Blues Business Club', bluesDesc);

  console.log(
    '\nDone. athena updated=' +
      a.updated +
      '/' +
      a.total +
      ' skipped=' +
      a.skipped +
      '; blues updated=' +
      b.updated +
      '/' +
      b.total +
      ' skipped=' +
      b.skipped
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
