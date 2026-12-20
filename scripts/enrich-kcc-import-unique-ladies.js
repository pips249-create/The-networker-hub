#!/usr/bin/env node
/**
 * 1) Enrich KCC Networking event descriptions with full SEO guest copy
 *    (thin one-liners / parking-only blurbs replaced — not truncated by the product).
 * 2) Import Unique Ladies Networking chapters: Chorley, Hyndburn, Ribble Valley, South Lakes
 *    (Women only) with full guest descriptions.
 *
 *   node scripts/enrich-kcc-import-unique-ladies.js
 *   node scripts/enrich-kcc-import-unique-ladies.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const {
  createEvent,
  createEventsForOccurrences,
  resolveSeriesGroupId,
} = require('../api/_lib/supabase-organiser-events');
const { deriveLocationFields, resolveRegionSlug, parseOutcode } = require('../api/_lib/uk-outcode');
const { geocodeUkPostcode } = require('../api/_lib/postcode-geocode');
const { eventImageDbValue } = require('../api/_lib/event-image');
const {
  CHECKOUT_LINK_OUT,
  normalizeExternalBookingUrl,
  normalizeExternalPriceLabel,
} = require('../api/_lib/connected-booking-util');
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'wave-unique-ladies-kcc-dec15';
const TODAY = '2026-12-15';

const ORGS = {
  kcc: 'f701ab16-96c6-4ff8-ba81-fdbeb01ad4ab',
  unique: 'ea625a8c-1a3c-43ef-baa3-e0a5907afc19',
  hyndburn: '0c74023f-4daf-4384-a426-316b7517d619',
};

const UNIQUE_IMAGE =
  'https://uniqueladies.co.uk/wp-content/uploads/2025/01/UNIQUE-LADIES-LOGO-2024-hi-res-600x292.png';

function sourceId(organiserId, day, title) {
  return (
    SOURCE_PREFIX +
    ':' +
    String(organiserId).slice(0, 8) +
    ':' +
    day +
    ':' +
    String(title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40)
  );
}

function occ(day, start, end) {
  return { date: day + 'T' + start, endDate: day + 'T' + end };
}

function nthWeekdayOfMonth(year, month, weekday, n) {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1));
    const delta = (weekday - first.getUTCDay() + 7) % 7;
    const day = 1 + delta + (n - 1) * 7;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const last = new Date(Date.UTC(year, month, 0));
  const delta = (last.getUTCDay() - weekday + 7) % 7;
  const day = last.getUTCDate() - delta;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function monthPairs(fromY, fromM, toY, toM) {
  const out = [];
  let y = fromY;
  let m = fromM;
  while (y < toY || (y === toY && m <= toM)) {
    out.push([y, m]);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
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
    try {
      const geo = await geocodeUkPostcode(postcode);
      if (geo) {
        if (geo.latitude != null) lat = geo.latitude;
        if (geo.longitude != null) lng = geo.longitude;
        if (!city && geo.city) city = geo.city;
        if (!outcode && geo.outcode) outcode = geo.outcode;
      }
    } catch (_) {}
  }
  const locationLabel = derived.location || [venue, city, postcode].filter(Boolean).join(', ');
  const regionSlug =
    resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || '';
  return { venue, addressLine1, city, postcode, location: locationLabel, outcode, lat, lng, regionSlug };
}

async function applyLinkOut(sb, eventId, bookingUrl, priceLabel, airtableId) {
  const { error } = await sb
    .from('events')
    .update({
      checkout_mode: CHECKOUT_LINK_OUT,
      external_booking_url: normalizeExternalBookingUrl(bookingUrl),
      external_price_label: normalizeExternalPriceLabel(priceLabel),
      ticket_sales_enabled: true,
      airtable_id: airtableId || null,
    })
    .eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
}

async function publishOccurrences(sb, organiserId, spec, occurrences, imageUrl, recurrencePattern) {
  const niches = normalizeEventNicheTags(spec.industries || []);
  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });
  console.log(
    '  · ' +
      spec.title +
      ' — ' +
      occurrences.length +
      ' date(s), missing ' +
      plan.missing.length +
      (plan.allDatesExist ? ' (listed)' : '')
  );
  if (!occurrences.length) return;

  if (plan.allDatesExist) {
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        if (spec.bookingUrl) {
          await applyLinkOut(
            sb,
            row.id,
            spec.bookingUrl,
            spec.priceLabel,
            sourceId(organiserId, day, spec.title)
          );
        }
        const patch = {
          image_url: eventImageDbValue(imageUrl),
          photo_url: eventImageDbValue(imageUrl),
          description: spec.description,
          event_type: spec.eventType || 'Meeting',
        };
        if (niches.length) patch.industries = niches;
        await sb.from('events').update(patch).eq('id', row.id);
      }
    }
    return;
  }

  if (!APPLY) {
    console.log('    would publish × ' + (plan.isNewSeries ? occurrences.length : plan.missing.length));
    return;
  }

  const geo = await enrichGeo(spec);
  const seriesGroupId =
    plan.seriesGroupId ||
    resolveSeriesGroupId(null, occurrences.length + (plan.existingRows || []).length);
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
    industries: niches,
  };
  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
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
    const result = await createEventsForOccurrences(base, toCreate, seriesGroupId);
    events = (result && result.events) || [];
  }

  for (const ev of events) {
    const day = String(ev.date || ev.starts_at || '').slice(0, 10);
    const patch = {
      location_label: geo.location || geo.city,
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: eventImageDbValue(imageUrl),
      photo_url: eventImageDbValue(imageUrl),
      event_type: spec.eventType || 'Meeting',
      description: spec.description,
      meeting_type: 'In person',
    };
    if (recurrencePattern) patch.recurrence_pattern = recurrencePattern;
    if (niches.length) patch.industries = niches;
    if (geo.outcode) patch.outcode = geo.outcode;
    if (geo.lat != null) patch.latitude = geo.lat;
    if (geo.lng != null) patch.longitude = geo.lng;
    if (geo.regionSlug) patch.region_slug = geo.regionSlug;
    if (geo.addressLine1) patch.address = geo.addressLine1;
    await sb.from('events').update(patch).eq('id', ev.id);
    if (spec.bookingUrl) {
      await applyLinkOut(
        sb,
        ev.id,
        spec.bookingUrl,
        spec.priceLabel,
        sourceId(organiserId, day, spec.title)
      );
    }
  }
}

async function refreshOrg(sb, id, patch) {
  if (!APPLY) {
    console.log('  · would refresh org', id);
    return;
  }
  const { error } = await sb.from('organisers').update(patch).eq('id', id);
  if (error) console.warn('  org patch', error.message);
  else console.log('  · organiser refreshed');
}

/** Full SEO guest copy per KCC series — never a one-liner. */
const KCC_DESCRIPTIONS = {
  'KCC Wilmslow Networking':
    'KCC Wilmslow Networking at Browns Restaurant, Station Road, Wilmslow SK9 1BU. Sue’s Keep Calm and Connect format means structured rounds so you meet and chat with everyone in the room — no awkward open networking, no pressure pitches. Ideal for Cheshire business owners who want friendly, feel-good introductions and a full attendee list to follow up. First meeting is free for guests; members can attend unlimited KCC events across Cheshire, Manchester and beyond. Email sue@kccnetworking.co.uk to book. Search for KCC Wilmslow networking, Browns Wilmslow business networking or Keep Calm and Connect Cheshire.',

  'KCC Altrincham Networking':
    'KCC Altrincham Networking at The Bull’s Head, Hale Barns (Wicker Lane, WA15 0HG). Arrive from 10:00am for registration and refreshments, then guided Keep Calm and Connect rounds — typically seven quality conversations so you leave having met the whole room. Free parking on site (register at reception); meeting room on the first floor. First guest meeting is free. Book via sue@kccnetworking.co.uk. Search for KCC Altrincham networking, Bull’s Head Hale Barns business networking or Cheshire Keep Calm and Connect.',

  'KCC Congleton':
    'KCC Congleton Networking at the Lion & Swan Hotel, Congleton CW12 1AH, hosted by KCC Ambassador Rachael Spencer. Relaxed Keep Calm and Connect rounds help you meet every attendee without forced referrals or sales pitches. Parking behind the hotel (side entrance) or nearby at West Street car park, CW12 1JR. First meeting free for new guests. Email sue@kccnetworking.co.uk to join. Search for KCC Congleton networking, Lion and Swan business networking or Congleton Keep Calm and Connect.',

  'KCC Chester and Ellesmere Port':
    'KCC Chester & Ellesmere Port Networking at the Hospice of the Good Shepherd, Gordon Lane, Backford, Chester CH2 4DG. Friendly structured networking where you meet and chat with everyone through Keep Calm and Connect guided rounds — supportive for Cheshire and Wirral business owners. First meeting is free; membership unlocks unlimited KCC events and Connect & Grow days. Email sue@kccnetworking.co.uk. Search for KCC Chester networking, Ellesmere Port business networking or Hospice of the Good Shepherd Backford networking.',

  'EXPLORE - KCC Manchester Deansgate':
    'EXPLORE — KCC Manchester Deansgate Networking at Malmaison Deansgate / Sora Rooftop Bar, 23 Princess Street, Manchester M2 4EB. Every 2nd Thursday: Keep Calm and Connect guided rounds so you leave having connected with all attendees in a city-centre setting. Perfect for Manchester business owners who want structured conversations without pressure pitches. Book via KCC / sue@kccnetworking.co.uk. Search for KCC Manchester Deansgate, Malmaison networking Manchester or Keep Calm and Connect Manchester.',

  'KCC London Central':
    'KCC London Central Networking at The Phoenix, Cavendish Square, London. Keep Calm and Connect guided rounds bring small-business owners together for structured conversations — meet everyone in the room, take the attendee list home and follow up properly. First guest meeting is free. Contact sue@kccnetworking.co.uk to book. Search for KCC London Central networking, Phoenix Cavendish Square business networking or Keep Calm and Connect London.',
};

async function enrichKcc(sb) {
  console.log('\n== Enrich KCC descriptions (full SEO guest copy) ==');
  const { data: rows, error } = await sb
    .from('events')
    .select('id, title, description, starts_at')
    .eq('organiser_id', ORGS.kcc)
    .gte('starts_at', TODAY + 'T00:00:00Z')
    .order('starts_at');
  if (error) {
    console.warn('  list failed', error.message);
    return;
  }

  let patched = 0;
  let skipped = 0;
  for (const row of rows || []) {
    const desc = KCC_DESCRIPTIONS[row.title];
    if (!desc) {
      skipped += 1;
      continue;
    }
    if (!APPLY) {
      patched += 1;
      continue;
    }
    const { error: upErr } = await sb.from('events').update({ description: desc }).eq('id', row.id);
    if (upErr) console.warn('  patch failed', row.id, upErr.message);
    else patched += 1;
  }
  console.log(
    APPLY
      ? '  · patched ' + patched + ' (no template for ' + skipped + ')'
      : '  · would patch ' + patched + ' (no template for ' + skipped + ')'
  );

  // Show Wilmslow before/after length for clarity
  const wilmslow = (rows || []).find((r) => r.title === 'KCC Wilmslow Networking');
  if (wilmslow) {
    console.log(
      '  · Wilmslow was ' +
        String(wilmslow.description || '').length +
        ' chars → ' +
        KCC_DESCRIPTIONS['KCC Wilmslow Networking'].length +
        ' chars'
    );
  }
}

async function importUniqueLadies(sb) {
  console.log('\n== Unique Ladies Networking ==');
  await refreshOrg(sb, ORGS.unique, {
    listing_status: 'published',
    website: 'https://uniqueladies.co.uk/',
    email: 'suzy@uniqueladies.co.uk',
    contact_email: 'suzy@uniqueladies.co.uk',
    industries: normalizeEventNicheTags(['Women only']),
    description:
      'Unique Ladies Networking — free-membership, pay-as-you-go women’s business networking across the North West, with monthly chapter meetings, educational talks and inspirational speakers.',
    photo_url: UNIQUE_IMAGE,
  });
  await refreshOrg(sb, ORGS.hyndburn, {
    listing_status: 'published',
    website: 'https://uniqueladies.co.uk/hyndburn/',
    email: 'collette@uniqueladies.co.uk',
    contact_email: 'collette@uniqueladies.co.uk',
    industries: normalizeEventNicheTags(['Women only']),
    description:
      'Unique Ladies Hyndburn — monthly women’s business networking at Accrington Cricket Club. Pay as you go, free membership, supportive community.',
    photo_url: UNIQUE_IMAGE,
  });

  const months = monthPairs(2027, 1, 2027, 6);

  const chorleyDays = months
    .map(([y, m]) => nthWeekdayOfMonth(y, m, 3, 1))
    .filter((d) => d >= TODAY);
  // Also include Jan if Dec 1st Wed already past — months start Jan 2027
  const hyndburnDays = months.map(([y, m]) => nthWeekdayOfMonth(y, m, 5, 2)); // 2nd Fri
  const ribbleDays = months.map(([y, m]) => nthWeekdayOfMonth(y, m, 4, 3)); // 3rd Thu
  const lakesDays = months.map(([y, m]) => nthWeekdayOfMonth(y, m, 4, -1)); // last Thu

  // Dec 2026 still upcoming where relevant
  const decHyndburn = nthWeekdayOfMonth(2026, 12, 5, 2); // 11 Dec past
  const decRibble = nthWeekdayOfMonth(2026, 12, 4, 3); // 17 Dec
  const decLakes = nthWeekdayOfMonth(2026, 12, 4, -1); // 31 Dec
  if (decRibble >= TODAY) ribbleDays.unshift(decRibble);
  if (decLakes >= TODAY) lakesDays.unshift(decLakes);

  await publishOccurrences(
    sb,
    ORGS.unique,
    {
      title: 'Unique Ladies Chorley — Business Networking',
      titleMatch: 'Unique Ladies Chorley',
      bookingUrl: 'https://uniqueladies.co.uk/chorley/',
      priceLabel: '£20 (1st visit free)',
      eventType: 'Meeting',
      industries: ['Women only'],
      venue: 'Bees Country Kitchen',
      addressLine1: 'Primrose Gardens, Fleet Street',
      city: 'Chorley',
      postcode: 'PR7 2EE',
      description:
        'Unique Ladies Chorley — multi-award-winning women’s business networking, usually the first Wednesday of each month, 9:00–11:30am at Bees Country Kitchen, Primrose Gardens, Fleet Street, Chorley PR7 2EE. Hosted by Suzy Orr. Free membership and pay-as-you-go (£20 per session; first visit complimentary): general networking, round-the-table introductions in smaller groups, a 10-minute educational talk and an inspirational lady speaker. Built on relationships and follow-up, not hard selling. Book via uniqueladies.co.uk/chorley or email suzy@uniqueladies.co.uk. Search for Unique Ladies Chorley, Bees Country Kitchen women’s networking or Lancashire women in business networking.',
    },
    chorleyDays.map((d) => occ(d, '09:00:00', '11:30:00')),
    UNIQUE_IMAGE,
    'FREQ=MONTHLY;BYDAY=1WE'
  );

  await publishOccurrences(
    sb,
    ORGS.hyndburn,
    {
      title: 'Unique Ladies Hyndburn — Business Networking',
      titleMatch: 'Unique Ladies Hyndburn',
      bookingUrl: 'https://uniqueladies.co.uk/hyndburn/',
      priceLabel: '£20 (1st visit free)',
      eventType: 'Meeting',
      industries: ['Women only'],
      venue: 'Accrington Cricket Club',
      addressLine1: 'Thorneyholme Road',
      city: 'Accrington',
      postcode: 'BB5 6BD',
      description:
        'Unique Ladies Hyndburn — women’s business networking on the second Friday of each month, 9:30am–12:00pm at Accrington Cricket Club, Thorneyholme Road, Accrington BB5 6BD. Hosted by Collette Rothwell. Free membership, pay as you go (£20 per session): meet like-minded women in business, hear an educational talk and an inspirational speaker in a supportive, low-pressure room. Ideal for Accrington, Hyndburn and surrounding areas. Book via uniqueladies.co.uk/hyndburn or email collette@uniqueladies.co.uk. Search for Unique Ladies Hyndburn, Accrington Cricket Club women’s networking or Hyndburn women in business.',
    },
    hyndburnDays.map((d) => occ(d, '09:30:00', '12:00:00')),
    UNIQUE_IMAGE,
    'FREQ=MONTHLY;BYDAY=2FR'
  );

  await publishOccurrences(
    sb,
    ORGS.unique,
    {
      title: 'Unique Ladies Ribble Valley — Business Networking',
      titleMatch: 'Unique Ladies Ribble Valley',
      bookingUrl: 'https://uniqueladies.co.uk/ribble-valley/',
      priceLabel: '£20 (1st visit free)',
      eventType: 'Meeting',
      industries: ['Women only'],
      venue: 'Mytton Fold Hotel',
      addressLine1: 'Whalley Road, Langho',
      city: 'Langho',
      postcode: 'BB6 8AB',
      description:
        'Unique Ladies Ribble Valley — monthly women’s business networking at Mytton Fold Hotel, Whalley Road, Langho BB6 8AB, typically 9:00–11:30am (3rd Thursday cadence). Hosted by Nicola Sheard. Free membership and pay-as-you-go (£20 including online community access): round-table introductions, an inspirational speaker and genuine follow-up culture. First visit complimentary. Book via uniqueladies.co.uk/ribble-valley or email nicola@uniqueladies.co.uk. Search for Unique Ladies Ribble Valley, Mytton Fold Langho women’s networking or Ribble Valley women in business.',
    },
    ribbleDays.map((d) => occ(d, '09:00:00', '11:30:00')),
    UNIQUE_IMAGE,
    'FREQ=MONTHLY;BYDAY=3TH'
  );

  await publishOccurrences(
    sb,
    ORGS.unique,
    {
      title: 'Unique Ladies South Lakes — Business Networking',
      titleMatch: 'Unique Ladies South Lakes',
      bookingUrl: 'https://uniqueladies.co.uk/south-lakes/',
      priceLabel: '£20 (1st visit free)',
      eventType: 'Meeting',
      industries: ['Women only'],
      venue: 'Crosscrake Community Hub',
      addressLine1: 'Shyreakes Lane',
      city: 'Kendal',
      postcode: 'LA8 0AB',
      description:
        'Unique Ladies South Lakes — women’s business networking on the last Thursday of each month, 9:30am–12:00pm at Crosscrake Community Hub, Shyreakes Lane, Kendal LA8 0AB. Hosted by Catherine Grindrod-Dean. Free membership, pay as you go: relationship-led networking, follow-up culture and a warm welcome for women at every stage of business. Book via uniqueladies.co.uk/south-lakes or email catherine@uniqueladies.co.uk. Search for Unique Ladies South Lakes, Crosscrake Kendal women’s networking or Cumbria women in business networking.',
    },
    lakesDays.map((d) => occ(d, '09:30:00', '12:00:00')),
    UNIQUE_IMAGE,
    'FREQ=MONTHLY;BYDAY=-1TH'
  );
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run (pass --apply to write)');

  await enrichKcc(sb);
  await importUniqueLadies(sb);

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
