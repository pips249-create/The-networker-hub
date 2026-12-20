#!/usr/bin/env node
/**
 * Link Out imports:
 *  - Last Friday Club (Lancashire) — last Friday lunch, property/construction
 *  - BNI Diamond (Preston) — weekly Wed breakfast, Marriott Broughton
 *  - Quay Business Forum (Birkenhead) — monthly breakfast + listed workshop
 *
 *   node scripts/import-lfc-bni-diamond-quay.js
 *   node scripts/import-lfc-bni-diamond-quay.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { createGroup } = require('../api/_lib/supabase-organiser');
const {
  createEvent,
  createEventsForOccurrences,
  resolveSeriesGroupId,
} = require('../api/_lib/supabase-organiser-events');
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');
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
const SOURCE_PREFIX = 'wave-lfc-diamond-quay-dec15';

const IMAGES = {
  lfc: 'https://lastfridayclublancashire.com/wp-content/uploads/2020/02/home2.jpg',
  lfcLogo: 'https://lastfridayclublancashire.com/wp-content/uploads/2020/02/new_logo_main1.png',
  bni: 'https://www.bni.co.uk/media/1131/bni-logo.png',
  quayBreakfast:
    'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1192947440%2F111064196057%2F1%2Foriginal.20260908-085237?w=940&auto=format%2Ccompress&q=75&sharp=10',
  quayWorkshop:
    'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1189693599%2F111064196057%2F1%2Foriginal.20260727-121352?w=940&auto=format%2Ccompress&q=75&sharp=10',
};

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

function weekdays(fromYmd, toYmd, weekday /* 0=Sun */) {
  const out = [];
  const cur = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(toYmd + 'T12:00:00Z');
  while (cur.getUTCDay() !== weekday) cur.setUTCDate(cur.getUTCDate() + 1);
  while (cur <= end) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 7);
  }
  return out;
}

/** Last Friday of calendar month (UTC noon). Skip Jul, Aug, Dec per LFC. */
function lastFridaysThrough(fromYmd, toYmd) {
  const skipMonths = new Set([7, 8, 12]);
  const out = [];
  const end = new Date(toYmd + 'T12:00:00Z');
  let y = Number(fromYmd.slice(0, 4));
  let m = Number(fromYmd.slice(5, 7));
  while (true) {
    if (!skipMonths.has(m)) {
      const d = new Date(Date.UTC(y, m, 0, 12));
      while (d.getUTCDay() !== 5) d.setUTCDate(d.getUTCDate() - 1);
      const ymd = d.toISOString().slice(0, 10);
      if (ymd >= fromYmd && d <= end) out.push(ymd);
    }
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (new Date(Date.UTC(y, m - 1, 1, 12)) > end) break;
  }
  return out;
}

/** Second Wednesday of each month between from/to (inclusive month range). */
function secondWednesdays(fromYmd, toYmd) {
  const out = [];
  const end = new Date(toYmd + 'T12:00:00Z');
  let y = Number(fromYmd.slice(0, 4));
  let m = Number(fromYmd.slice(5, 7));
  while (true) {
    const first = new Date(Date.UTC(y, m - 1, 1, 12));
    const add = (3 - first.getUTCDay() + 7) % 7;
    const second = new Date(Date.UTC(y, m - 1, 1 + add + 7, 12));
    const ymd = second.toISOString().slice(0, 10);
    if (ymd >= fromYmd && second <= end) out.push(ymd);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (new Date(Date.UTC(y, m - 1, 1, 12)) > end) break;
  }
  return out;
}

async function enrichGeo(spec) {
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

async function ensureOrganiser(sb, block) {
  const name = block.name;
  const { data: existing } = await sb
    .from('organisers')
    .select('id, name')
    .or(block.matchOr || 'name.ilike.%' + name + '%')
    .limit(8);
  const exact = (existing || []).find(
    (o) => String(o.name || '').toLowerCase() === name.toLowerCase()
  );
  const fuzzy = (existing || []).find((o) =>
    block.nameMatch ? block.nameMatch.test(String(o.name || '')) : false
  );
  let orgId = block.organiserId || (exact || fuzzy || {}).id || null;

  if (!APPLY) {
    console.log(orgId ? '  · org exists: ' + orgId : '  · would create: ' + name);
    return orgId || 'dry-run:new';
  }

  if (!orgId) {
    const org = await createGroup({
      name,
      website: block.website || null,
      description: block.description || null,
      contactEmail: block.email || null,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: normalizeEventNicheTags(block.industries || []),
      logoUrl: block.logoUrl || null,
    });
    orgId = org.id;
    console.log('  · created ' + orgId);
  } else {
    const patch = {
      listing_status: 'published',
      website: block.website || null,
      description: block.description || null,
    };
    if (block.email) {
      patch.email = block.email;
      patch.contact_email = block.email;
    }
    if (block.logoUrl) patch.photo_url = block.logoUrl;
    if (block.industries && block.industries.length) {
      patch.industries = normalizeEventNicheTags(block.industries);
    }
    await sb.from('organisers').update(patch).eq('id', orgId);
    console.log('  · organiser refreshed');
  }
  await assignUniqueOrganiserSlug(sb, orgId, name);
  return orgId;
}

async function publishOccurrences(sb, organiserId, spec, occurrences, imageUrl) {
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
        if (spec.bookingUrl || spec.bookingUrlForDay) {
          await applyLinkOut(
            sb,
            row.id,
            spec.bookingUrlForDay ? spec.bookingUrlForDay(day) : spec.bookingUrl,
            typeof spec.priceLabelForDay === 'function'
              ? spec.priceLabelForDay(day)
              : spec.priceLabel,
            sourceId(organiserId, day, spec.title)
          );
        }
        const patch = {
          image_url: eventImageDbValue(imageUrl),
          photo_url: eventImageDbValue(imageUrl),
          description: spec.description,
          event_type: spec.eventType || 'Meeting',
          meeting_type: 'In person',
        };
        if (niches.length) patch.industries = niches;
        if (spec.venue) patch.venue = spec.venue;
        if (spec.addressLine1) patch.address = spec.addressLine1;
        if (spec.city) patch.city = spec.city;
        if (spec.postcode) patch.postcode = spec.postcode;
        if (spec.recurrencePattern) patch.recurrence_pattern = spec.recurrencePattern;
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
      city: geo.city || spec.city || '',
    };
    if (niches.length) patch.industries = niches;
    if (geo.outcode) patch.outcode = geo.outcode;
    if (geo.lat != null) patch.latitude = geo.lat;
    if (geo.lng != null) patch.longitude = geo.lng;
    if (geo.regionSlug) patch.region_slug = geo.regionSlug;
    if (geo.addressLine1) patch.address = geo.addressLine1;
    if (spec.recurrencePattern) patch.recurrence_pattern = spec.recurrencePattern;
    await sb.from('events').update(patch).eq('id', ev.id);
    if (spec.bookingUrl || spec.bookingUrlForDay) {
      await applyLinkOut(
        sb,
        ev.id,
        spec.bookingUrlForDay ? spec.bookingUrlForDay(day) : spec.bookingUrl,
        typeof spec.priceLabelForDay === 'function'
          ? spec.priceLabelForDay(day)
          : spec.priceLabel,
        sourceId(organiserId, day, spec.title)
      );
    }
  }
}

async function importLastFridayClub(sb) {
  console.log('\nLast Friday Club (Lancashire)');
  const organiserId = await ensureOrganiser(sb, {
    name: 'Last Friday Club',
    matchOr: 'name.ilike.%Last Friday Club%,website.ilike.%lastfridayclublancashire%',
    nameMatch: /last friday club/i,
    website: 'https://lastfridayclublancashire.com/',
    email: 'k.robinson@andertongables.co.uk',
    industries: ['Property', 'Construction'],
    logoUrl: IMAGES.lfcLogo,
    description:
      'Last Friday Club is a Lancashire networking lunch for property and construction professionals — last Friday of the month (no July, August or December) at Stratos, Preston.',
  });

  const days = lastFridaysThrough('2027-01-01', '2027-11-30');
  const description =
    'Last Friday Club — property and construction networking lunch, 12:30–2:00pm at Stratos, 7 Avenham Street, Preston PR1 3BN. Last Friday of the month (no events in July, August or December). Launched 2019 for Lancashire property and construction professionals. Email k.robinson@andertongables.co.uk to get involved. Search for Last Friday Club Lancashire, Stratos Preston networking or Preston property construction lunch.';

  await publishOccurrences(
    sb,
    organiserId,
    {
      title: 'Last Friday Club — Preston Lunch',
      titleMatch: 'Last Friday Club',
      eventType: 'Networking',
      industries: ['Property', 'Construction'],
      venue: 'Stratos',
      addressLine1: '7 Avenham Street',
      city: 'Preston',
      postcode: 'PR1 3BN',
      bookingUrl: 'mailto:k.robinson@andertongables.co.uk',
      priceLabel: 'Enquire to visit',
      recurrencePattern: 'FREQ=MONTHLY;BYDAY=-1FR',
      description,
    },
    days.map((d) => occ(d, '12:30:00', '14:00:00')),
    IMAGES.lfc
  );
}

async function importBniDiamond(sb) {
  console.log('\nBNI Diamond (Preston)');
  const bookingUrl =
    'https://bnionline.co.uk/lancashire-north-west-diamond/en-GB/visitorregistration?chapterId=10526';
  const organiserId = await ensureOrganiser(sb, {
    name: 'BNI Diamond (Preston)',
    matchOr:
      'name.ilike.%BNI Diamond%,website.ilike.%lancashire-north-west-diamond%,website.ilike.%chapterId=10526%',
    nameMatch: /bni diamond/i,
    website: 'https://bnionline.co.uk/lancashire-north-west-diamond/en-GB/index',
    logoUrl: IMAGES.bni,
    description:
      'BNI Diamond is Preston’s structured referral networking chapter — weekly Wednesday breakfast meetings at the Preston Marriott, Broughton, for local businesses building trusted referral relationships.',
  });

  const skip = new Set(['2026-12-23', '2026-12-30']);
  const days = weekdays('2026-12-16', '2027-06-30', 3).filter((d) => !skip.has(d));
  const description =
    'BNI Diamond (Preston) — weekly Wednesday referral networking, 7:00–9:00am at Preston Marriott, 418 Garstang Road, Broughton, Preston PR3 5JB. Structured BNI meeting for Lancashire businesses; visitors welcome (book ahead — breakfast included, pay at venue). Register via the BNI Diamond visitor page. Search for BNI Diamond Preston, Marriott Broughton networking or Preston Wednesday BNI breakfast.';

  await publishOccurrences(
    sb,
    organiserId,
    {
      title: 'BNI Diamond — Wednesday Meeting',
      titleMatch: 'BNI Diamond',
      eventType: 'Meeting',
      venue: 'Preston Marriott',
      addressLine1: '418 Garstang Road, Broughton',
      city: 'Preston',
      postcode: 'PR3 5JB',
      bookingUrl,
      priceLabel: 'Visitor from £12',
      recurrencePattern: 'FREQ=WEEKLY;BYDAY=WE',
      description,
    },
    days.map((d) => occ(d, '07:00:00', '09:00:00')),
    IMAGES.bni
  );
}

async function importQuayBusinessForum(sb) {
  console.log('\nQuay Business Forum');
  const organiserId = await ensureOrganiser(sb, {
    name: 'Quay Business Forum',
    matchOr: 'name.ilike.%Quay Business Forum%,website.ilike.%quaybusinessforum%',
    nameMatch: /quay business forum/i,
    website: 'https://quaybusinessforum.co.uk/',
    email: 'info@quaybusinessforum.co.uk',
    description:
      'Quay Business Forum is a relaxed monthly breakfast networking event in Birkenhead for Wirral and Liverpool entrepreneurs — short networking, a guest speaker, then time to chat. Venue: The Lauries.',
  });

  const ebByDay = {
    '2027-01-13':
      'https://www.eventbrite.co.uk/e/breakfast-networking-group-for-business-owners-and-leaders-tickets-2005627427626',
  };
  // Dec 9 2026 already passed; keep second-Wed breakfasts Jan–Jun (skip Feb — workshop listed instead)
  const breakfastDays = secondWednesdays('2027-01-01', '2027-06-30').filter(
    (d) => d !== '2027-02-10'
  );
  const breakfastDesc =
    'Quay Business Forum — monthly breakfast networking at The Lauries, 142 Claughton Road, Birkenhead CH41 6EY. Doors ~7:45am; 8:00–10:00am networking and a guest speaker, breakfast included. Relaxed Wirral / Liverpool networking without the hard sell. Book via Quay Business Forum. Search for Quay Business Forum Birkenhead, The Lauries networking or Wirral breakfast business networking.';

  await publishOccurrences(
    sb,
    organiserId,
    {
      title: 'Quay Business Forum — Breakfast Networking',
      titleMatch: 'Quay Business Forum — Breakfast',
      eventType: 'Networking',
      venue: 'The Lauries',
      addressLine1: '142 Claughton Road',
      city: 'Birkenhead',
      postcode: 'CH41 6EY',
      bookingUrlForDay: (day) => ebByDay[day] || 'https://quaybusinessforum.co.uk/#events',
      priceLabel: 'From £10',
      recurrencePattern: 'FREQ=MONTHLY;BYDAY=2WE',
      description: breakfastDesc,
    },
    breakfastDays.map((d) => occ(d, '08:00:00', '10:00:00')),
    IMAGES.quayBreakfast
  );

  await publishOccurrences(
    sb,
    organiserId,
    {
      title: 'Quay Business Forum Workshops — How Your Digital World Hangs Together',
      titleMatch: 'Quay Business Forum Workshops',
      eventType: 'Workshop',
      venue: 'The Lauries',
      addressLine1: '142 Claughton Road',
      city: 'Birkenhead',
      postcode: 'CH41 6EY',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/quay-business-forum-workshops-how-your-digital-world-hangs-together-tickets-2005627959216',
      priceLabel: 'Book online',
      description:
        'Quay Business Forum workshop — How Your Digital World Hangs Together, Wednesday 17 February 2027, 10:00am–12:00pm at The Lauries, 142 Claughton Road, Birkenhead CH41 6EY. Practical digital session for Wirral business owners after the QBF breakfast programme. Book via Quay Business Forum. Search for Quay Business Forum workshop Birkenhead, The Lauries digital workshop or Wirral business digital skills.',
    },
    [occ('2027-02-17', '10:00:00', '12:00:00')],
    IMAGES.quayWorkshop
  );
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run');
  await importLastFridayClub(sb);
  await importBniDiamond(sb);
  await importQuayBusinessForum(sb);
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
