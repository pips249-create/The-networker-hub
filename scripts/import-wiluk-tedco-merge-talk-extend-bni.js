#!/usr/bin/env node
/**
 * - Merge Talk Business + Talk Networking → Talk Business UK
 * - Women in the Law UK IWD conference + dinner (Legal + Women only)
 * - TEDCO Business Support workshops
 * - Extend BNI Talk of the Town (West Lothian) weekly evenings
 *
 *   node scripts/import-wiluk-tedco-merge-talk-extend-bni.js
 *   node scripts/import-wiluk-tedco-merge-talk-extend-bni.js --apply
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
const { parseEventDateInputToUtcIso } = require('../api/_lib/event-timezone');
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'wiluk-tedco-talk-bni';
const BNI_UNTIL = '2027-03-31';

const PRIMARY_TALK = '369dbdd7-9b3c-4457-a6cb-5a33586f9b01'; // Talk Business UK
const DUP_TALK = [
  '809f5960-76a7-4aee-9d77-094af75b5dab', // Talk Business
  'e61bfac3-61d5-4934-b0ec-742df0913469', // Talk Networking
];

const WILUK_ID = 'ead9d2a5-f481-4292-8291-25c48c063924';
const TEDCO_ID = '675a44e1-0969-4be2-9574-13a13c91838a';
const TOT_ID = 'aea6a333-8482-4ff2-b897-51387a56d49a';

const WILUK_IMAGE =
  'https://www.womeninthelawuk.com/wp-content/uploads/2018/11/WITLUKlogo600px.png';
const TEDCO_IMAGE = 'https://tedco.org/wp-content/uploads/2018/10/cropped-tedco-logo-32x32.jpg';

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

function addDaysYmd(ymd, days) {
  const d = new Date(ymd + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function enrichGeo(spec) {
  if (/online/i.test(spec.eventFormat || '')) {
    return {
      venue: null,
      addressLine1: null,
      city: null,
      postcode: null,
      location: 'Online',
      outcode: null,
      lat: null,
      lng: null,
      regionSlug: null,
    };
  }
  const postcode = String(spec.postcode || '').trim();
  const venue = String(spec.venue || '').trim();
  const addressLine1 = String(spec.addressLine1 || '').trim();
  let city = String(spec.city || '').trim();
  let outcode = parseOutcode(postcode) || '';
  let lat = spec.lat != null ? Number(spec.lat) : null;
  let lng = spec.lng != null ? Number(spec.lng) : null;
  const derived = deriveLocationFields({ venue, addressLine1, city, postcode });
  if (postcode) {
    try {
      const geo = await geocodeUkPostcode(postcode);
      if (geo) {
        if (geo.latitude != null && lat == null) lat = geo.latitude;
        if (geo.longitude != null && lng == null) lng = geo.longitude;
        if (!city && geo.city) city = geo.city;
        if (!outcode && geo.outcode) outcode = geo.outcode;
      }
    } catch (_) {}
  }
  const locationLabel = derived.location || [venue, city, postcode].filter(Boolean).join(', ');
  const regionSlug =
    resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || '';
  return {
    venue,
    addressLine1,
    city,
    postcode,
    location: locationLabel,
    outcode,
    lat,
    lng,
    regionSlug,
  };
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
  const online = /online/i.test(spec.eventFormat || '');
  const seriesGroupId =
    plan.seriesGroupId ||
    resolveSeriesGroupId(null, occurrences.length + (plan.existingRows || []).length);
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: online ? 'Online' : 'In person',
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
      location_label: geo.location || (online ? 'Online' : geo.city),
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: eventImageDbValue(imageUrl),
      photo_url: eventImageDbValue(imageUrl),
      event_type: spec.eventType || 'Meeting',
      description: spec.description,
      meeting_type: online ? 'Online' : 'In person',
    };
    if (recurrencePattern) patch.recurrence_pattern = recurrencePattern;
    if (niches.length) patch.industries = niches;
    if (online) {
      patch.city = null;
      patch.venue = null;
      patch.postcode = null;
      patch.location_label = 'Online';
    } else {
      if (geo.outcode) patch.outcode = geo.outcode;
      if (geo.lat != null) patch.latitude = geo.lat;
      if (geo.lng != null) patch.longitude = geo.lng;
      if (geo.regionSlug) patch.region_slug = geo.regionSlug;
      if (geo.addressLine1) patch.address = geo.addressLine1;
    }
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

async function mergeTalkDuplicates(sb) {
  console.log('\n== Merge Talk Business duplicates → Talk Business UK ==');
  const { data: primary } = await sb.from('organisers').select('*').eq('id', PRIMARY_TALK).single();
  if (!primary) throw new Error('Talk Business UK primary missing');

  for (const dupId of DUP_TALK) {
    const { data: dup } = await sb.from('organisers').select('id,name').eq('id', dupId).maybeSingle();
    if (!dup) {
      console.log('  · already gone:', dupId);
      continue;
    }
    const { count } = await sb
      .from('events')
      .select('id', { count: 'exact', head: true })
      .eq('organiser_id', dupId);
    console.log('  · merge', dup.name, 'events', count, '→', primary.name);
    if (!APPLY) continue;

    const { error: evErr } = await sb
      .from('events')
      .update({ organiser_id: PRIMARY_TALK })
      .eq('organiser_id', dupId);
    if (evErr) throw new Error(evErr.message);

    for (const table of ['registrations', 'reviews', 'workshops']) {
      const { error } = await sb.from(table).update({ organiser_id: PRIMARY_TALK }).eq('organiser_id', dupId);
      if (error && !/does not exist|schema cache/i.test(error.message || '')) {
        console.warn('   ', table, error.message);
      }
    }

    const { error: delErr } = await sb.from('organisers').delete().eq('id', dupId);
    if (delErr) throw new Error(delErr.message);
    console.log('  · deleted', dup.name);
  }

  if (APPLY) {
    await sb
      .from('organisers')
      .update({
        name: 'Talk Business UK',
        website: 'https://www.talkbusinessuk.com/',
        email: 'hello@talkbusiness.co.uk',
        contact_email: 'hello@talkbusiness.co.uk',
        listing_status: 'published',
        description:
          'Talk Business UK — sector-specific networking and UNO Networking, including Talk Property, Talk Café, Talk Marketing, Talk Hospitality, Talk Charity and Talk Business Women. Join the conversation.',
      })
      .eq('id', PRIMARY_TALK);
    await assignUniqueOrganiserSlug(sb, PRIMARY_TALK, 'Talk Business UK');
    console.log('  · primary refreshed');
  }
}

async function extendTalkOfTheTown(sb) {
  console.log('\n== BNI Talk of the Town (West Lothian) extend ==');
  const { data: rows } = await sb
    .from('events')
    .select('*')
    .eq('organiser_id', TOT_ID)
    .gte('starts_at', '2026-11-01')
    .order('starts_at', { ascending: false })
    .limit(1);
  const tmpl = rows && rows[0];
  if (!tmpl) {
    console.log('  · no template event');
    return;
  }

  // Chapter meets Tuesday evenings 19:00–20:30 (existing rows were wrongly stored as 07:00)
  const lastYmd = String(tmpl.starts_at).slice(0, 10);
  const lastTue = (() => {
    let d = lastYmd;
    while (new Date(d + 'T12:00:00Z').getUTCDay() !== 2) d = addDaysYmd(d, -1);
    return d;
  })();
  const weekly = [];
  let cur = addDaysYmd(lastTue, 7);
  while (cur <= BNI_UNTIL) {
    if (cur > '2026-12-12') weekly.push(cur);
    cur = addDaysYmd(cur, 7);
  }
  console.log('  · template last', lastYmd, 'adding', weekly.length, 'Tuesdays →', BNI_UNTIL);

  const seriesGroupId = tmpl.series_group_id || resolveSeriesGroupId(null, weekly.length + 8);
  const title = tmpl.title || 'Talk of the Town (West Lothian)';
  const description =
    tmpl.description ||
    'Weekly BNI Talk of the Town chapter meeting at Bridgend Golf & Footgolf, West Lothian — structured referral networking, Tuesday evenings. Visitors welcome.';

  for (const day of weekly) {
    const date = day + 'T19:00:00';
    const endDate = day + 'T20:30:00';
    const startIso = parseEventDateInputToUtcIso(date);
    const { data: existing } = await sb
      .from('events')
      .select('id')
      .eq('organiser_id', TOT_ID)
      .eq('starts_at', startIso)
      .maybeSingle();
    // Also skip if a morning duplicate already exists that day
    const { data: sameDay } = await sb
      .from('events')
      .select('id,starts_at')
      .eq('organiser_id', TOT_ID)
      .gte('starts_at', day + 'T00:00:00Z')
      .lt('starts_at', addDaysYmd(day, 1) + 'T00:00:00Z');
    if (existing || (sameDay && sameDay.length)) {
      console.log('  · skip exists', day);
      continue;
    }
    if (!APPLY) {
      console.log('  · would create', day, '19:00–20:30');
      continue;
    }
    const ev = await createEvent({
      title,
      groupId: TOT_ID,
      type: tmpl.event_type || 'Meeting',
      eventFormat: 'In person',
      listingStatus: 'published',
      description,
      venue: tmpl.venue || 'Bridgend Golf & Footgolf',
      addressLine1: tmpl.address || 'Willowdean, Bridgend',
      city: tmpl.city || 'Linlithgow',
      postcode: tmpl.postcode || 'EH49 6NW',
      date,
      endDate,
      seriesGroupId,
      checkoutMode: 'hub',
      attendanceMode: tmpl.attendance_mode || 'category_exclusivity',
      photoUrl: tmpl.image_url || tmpl.photo_url || undefined,
    });
    await sb
      .from('events')
      .update({
        status: 'published',
        approval_status: 'Approved',
        checkout_mode: 'hub',
        series_group_id: seriesGroupId,
        venue: tmpl.venue || 'Bridgend Golf & Footgolf',
        address: tmpl.address || 'Willowdean, Bridgend',
        city: tmpl.city || 'Linlithgow',
        postcode: tmpl.postcode || 'EH49 6NW',
        outcode: tmpl.outcode || 'EH49',
        location_label: tmpl.location_label || 'Bridgend Golf & Footgolf, Linlithgow, EH49 6NW',
        region_slug: tmpl.region_slug,
        latitude: tmpl.latitude,
        longitude: tmpl.longitude,
        image_url: eventImageDbValue(tmpl.image_url || tmpl.photo_url),
        photo_url: eventImageDbValue(tmpl.image_url || tmpl.photo_url),
        recurrence_pattern: 'FREQ=WEEKLY;BYDAY=TU',
        attendance_mode: tmpl.attendance_mode || 'category_exclusivity',
        ticket_sales_enabled: true,
        duplicated_from_event_id: tmpl.id,
      })
      .eq('id', ev.id);
    console.log('  · created', day);
  }
}

async function refreshOrganiser(sb, id, patch) {
  if (!APPLY) return;
  const { error } = await sb.from('organisers').update(patch).eq('id', id);
  if (error) console.warn('  org patch', error.message);
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run (pass --apply to write)');

  await mergeTalkDuplicates(sb);

  // —— Women in the Law UK ——
  console.log('\n== Women in the Law UK ==');
  await refreshOrganiser(sb, WILUK_ID, {
    website: 'https://www.eventbrite.co.uk/o/women-in-the-law-uk-10914334255',
    email: 'womeninthelawuk@gmail.com',
    contact_email: 'womeninthelawuk@gmail.com',
    listing_status: 'published',
    industries: normalizeEventNicheTags(['Legal', 'Women only']),
    photo_url: WILUK_IMAGE,
    description:
      'Women in the Law UK — not-for-profit supporting career progression and leadership for women in law through conferences, dinners and development events. Men and women welcome.',
  });
  await assignUniqueOrganiserSlug(sb, WILUK_ID, 'Women in the Law UK');

  await publishOccurrences(
    sb,
    WILUK_ID,
    {
      title: "International Women's Day Conference",
      titleMatch: "International Women's Day Conference",
      bookingUrl:
        'https://www.eventbrite.co.uk/e/international-womens-day-conference-tickets-2004648064324',
      priceLabel: 'Tickets available',
      eventType: 'Conference',
      industries: ['Legal', 'Women only'],
      venue: 'Irwin Mitchell Solicitors',
      addressLine1: "1 Saint Peter's Square",
      city: 'Manchester',
      postcode: 'M2 3AF',
      description:
        "Women in the Law UK International Women's Day Conference in Manchester at Irwin Mitchell — talks on progressing as a leader and managing imposter syndrome, with senior lawyers and business leaders. Charity partner Smartworks. Book on Eventbrite.",
    },
    [occ('2027-03-04', '09:00:00', '11:00:00')],
    WILUK_IMAGE
  );

  await publishOccurrences(
    sb,
    WILUK_ID,
    {
      title: "Women in the Law UK Annual Dinner - Celebrating International Women's Day",
      titleMatch: 'Women in the Law UK Annual Dinner',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/women-in-the-law-uk-annual-dinner-celebrating-international-womens-day-tickets-1986888312428',
      priceLabel: 'Tickets available',
      eventType: 'Events',
      industries: ['Legal', 'Women only'],
      city: 'Manchester',
      description:
        "Women in the Law UK Annual Dinner celebrating International Women's Day in Manchester — drinks reception, dinner with guest speaker, black tie. Venue TBC. Individual tickets and tables of 10. Book on Eventbrite.",
    },
    [occ('2027-03-04', '19:00:00', '22:30:00')],
    WILUK_IMAGE
  );

  // —— TEDCO ——
  console.log('\n== Tedco / TEDCO Business Support ==');
  await refreshOrganiser(sb, TEDCO_ID, {
    name: 'TEDCO Business Support',
    website: 'https://www.eventbrite.co.uk/o/tedco-business-support-ltd-7474398087',
    email: 'hello@tedco.org',
    contact_email: 'hello@tedco.org',
    listing_status: 'published',
    photo_url: TEDCO_IMAGE,
    description:
      'TEDCO Business Support — North East start-up and growth workshops, one-to-one advice, business planning, finance and marketing support.',
  });
  await assignUniqueOrganiserSlug(sb, TEDCO_ID, 'TEDCO Business Support');

  await publishOccurrences(
    sb,
    TEDCO_ID,
    {
      title: 'How to Master Digital Marketing and Develop Your Brand',
      titleMatch: 'How to Master Digital Marketing',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/how-to-master-digital-marketing-and-develop-your-brand-tickets-2005498817951',
      priceLabel: 'Free',
      eventType: 'Workshop',
      industries: ['Marketing'],
      venue: 'One Trinity Green',
      addressLine1: 'Eldon Street',
      city: 'South Shields',
      postcode: 'NE33 1SA',
      description:
        'Free TEDCO workshop at One Trinity Green, South Shields — brand identity, strategy and voice, plus practical social media for start-ups and new businesses. Regional eligibility applies. Book on Eventbrite.',
    },
    [occ('2027-01-13', '10:00:00', '14:00:00')],
    TEDCO_IMAGE
  );

  await publishOccurrences(
    sb,
    TEDCO_ID,
    {
      title: 'How to Write a Business Plan That Works',
      titleMatch: 'How to Write a Business Plan',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/how-to-write-a-business-plan-that-works-tickets-2005500236193',
      priceLabel: 'Free',
      eventType: 'Workshop',
      venue: 'One Trinity Green',
      addressLine1: 'Eldon Street',
      city: 'South Shields',
      postcode: 'NE33 1SA',
      description:
        'Free TEDCO workshop at One Trinity Green, South Shields — build a usable business plan covering customers, competitors, legal structure and growth tools. Regional eligibility applies. Book on Eventbrite.',
    },
    [occ('2027-01-28', '10:00:00', '12:00:00')],
    TEDCO_IMAGE
  );

  await extendTalkOfTheTown(sb);

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
