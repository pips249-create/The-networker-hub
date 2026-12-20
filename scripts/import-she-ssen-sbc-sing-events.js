#!/usr/bin/env node
/**
 * Link Outs: She Thrives Collective, Sheffield Social Enterprise Network,
 * Simply Business Club (upcoming Kent/online), Sing 4 Business (weekly breakfast).
 *
 * Sing 4 Business meets at Stone Golf Club but is open referral networking —
 * do NOT tag Sports & Golf.
 *
 *   node scripts/import-she-ssen-sbc-sing-events.js
 *   node scripts/import-she-ssen-sbc-sing-events.js --apply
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
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'she-ssen-sbc-sing';
const TODAY = '2026-12-12';
const SING_UNTIL = '2027-03-25';

const SHE_IMAGE =
  'https://uploads.tickettailorassets.com/c_fill,dpr_1.0,h_1024,w_1024//v1786440023/production/userfiles/bo_261681/o4ajbgsoudsyyr7vexpw.jpg';
const SSEN_IMAGE =
  'http://static1.squarespace.com/static/669575e242fcd4723f9717bc/t/669578e6a6e1044b385a1b4a/1721071847036/SSEN_Full%2Bcolor_RGB_AW.png?format=1500w';
const SBC_IMAGE =
  'https://simplybusinessclub.co.uk/wp-content/uploads/2022/02/cropped-NEW-Simply-Business-Club-Logo-for-website.png';
const SING_IMAGE =
  'https://static.wixstatic.com/media/ec47515355a74b8b9d9567c61a8e9cb4.jpg/v1/fill/w_1200,h_630,al_c,q_85,enc_avif,quality_auto/ec47515355a74b8b9d9567c61a8e9cb4.jpg';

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

function wednesdaysBetween(fromYmd, untilYmd) {
  const out = [];
  const cur = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(untilYmd + 'T12:00:00Z');
  while (cur.getUTCDay() !== 3) cur.setUTCDate(cur.getUTCDate() + 1);
  while (cur <= end) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 7);
  }
  return out;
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

async function ensureOrganiser(sb, block) {
  const name = block.organiserName;
  let orgId = block.organiserId || null;
  if (!orgId) {
    const { data: existing } = await sb
      .from('organisers')
      .select('id, name')
      .ilike('name', name)
      .limit(8);
    const exact = (existing || []).find(
      (o) => String(o.name || '').toLowerCase() === name.toLowerCase()
    );
    orgId = (exact || (existing && existing[0]) || {}).id || null;
  }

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
    const { error } = await sb.from('organisers').update(patch).eq('id', orgId);
    if (error) console.warn('  org patch failed', error.message);
    else console.log('  · organiser refreshed');
  }
  await assignUniqueOrganiserSlug(sb, orgId, name);
  return orgId;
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

  if (plan.allDatesExist) {
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        await applyLinkOut(
          sb,
          row.id,
          spec.bookingUrl,
          spec.priceLabel,
          sourceId(organiserId, day, spec.title)
        );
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
    }
    await sb.from('events').update(patch).eq('id', ev.id);
    await applyLinkOut(
      sb,
      ev.id,
      spec.bookingUrl,
      spec.priceLabel,
      sourceId(organiserId, day, spec.title)
    );
  }
}

function occ(day, start, end) {
  return { date: day + 'T' + start, endDate: day + 'T' + end };
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run (pass --apply to write)');

  // —— She Thrives Collective (Women only) ——
  console.log('\n== She Thrives Collective ==');
  const sheId = await ensureOrganiser(sb, {
    organiserId: 'dfc5d51d-0bed-4949-bc7d-449291faf34b',
    organiserName: 'She Thrives Collective',
    website: 'https://shethrivescollective.co.uk/cardiff-networking-events/',
    email: 'hello@shethrivescollective.co.uk',
    industries: ['Women only'],
    logoUrl:
      'https://shethrivescollective.co.uk/wp-content/uploads/2025/08/She-Thrives_Brand-Identity_Purple_RGB-Digital-Use-scaled.png',
    description:
      'She Thrives Collective is a supportive community for women growing businesses — monthly in-person networking in Cardiff and Swansea, plus online membership.',
  });

  const sheBook = 'https://www.tickettailor.com/events/shethrivescollective';
  const sheDesc =
    'Women’s networking with She Thrives Collective — a warm community for female founders in South Wales. Book via Ticket Tailor.';

  // Jan 2027 Cardiff already listed — refresh Link Out rather than duplicating.
  await publishOccurrences(
    sb,
    sheId,
    {
      title: "She Thrives Collective Women's Networking Cardiff - 13th January 2027",
      titleMatch: "She Thrives Collective Women's Networking Cardiff",
      bookingUrl: sheBook,
      priceLabel: 'Tickets available',
      eventType: 'Meeting',
      industries: ['Women only'],
      venue: 'West Bute House',
      addressLine1: '33-35 West Bute Street',
      city: 'Cardiff',
      postcode: 'CF10 5LH',
      description: sheDesc,
    },
    [occ('2027-01-13', '10:00:00', '12:00:00')],
    SHE_IMAGE
  );

  await publishOccurrences(
    sb,
    sheId,
    {
      title: 'She Thrives Collective Swansea',
      titleMatch: 'She Thrives Collective Swansea',
      bookingUrl: sheBook,
      priceLabel: 'Tickets available',
      eventType: 'Meeting',
      industries: ['Women only'],
      venue: 'Lighthouse Bar and Kitchen',
      city: 'Mumbles',
      postcode: 'SA3 4JT',
      description: sheDesc,
    },
    [
      occ('2027-01-27', '10:00:00', '12:00:00'),
      occ('2027-02-24', '10:00:00', '12:00:00'),
      occ('2027-04-28', '10:00:00', '12:00:00'),
      occ('2027-05-26', '10:00:00', '12:00:00'),
      occ('2027-06-30', '10:00:00', '12:00:00'),
    ],
    SHE_IMAGE,
    'FREQ=MONTHLY'
  );

  await publishOccurrences(
    sb,
    sheId,
    {
      title: "She Thrives Collective — International Women's Day 2027",
      titleMatch: "International Women's Day 2027",
      bookingUrl: sheBook,
      priceLabel: 'Tickets available',
      eventType: 'Events',
      industries: ['Women only'],
      venue: 'New House Country Hotel',
      city: 'Cardiff',
      postcode: 'CF14 9UA',
      description:
        "International Women's Day 2027 with She Thrives Collective at New House Country Hotel, Cardiff. Book via Ticket Tailor.",
    },
    [occ('2027-03-10', '11:00:00', '14:00:00')],
    SHE_IMAGE
  );

  // —— Sheffield Social Enterprise Network ——
  console.log('\n== Sheffield Social Enterprise Network ==');
  const ssenId = await ensureOrganiser(sb, {
    organiserId: '7dc555c7-5e58-4a26-9bc8-677e35971eba',
    organiserName: 'Sheffield Social Enterprise Network',
    website: 'https://www.ssen.org.uk/',
    email: 'hello@ssen.org.uk',
    logoUrl: SSEN_IMAGE,
    description:
      'Sheffield Social Enterprise Network — supporting a thriving ecosystem of social enterprises across Sheffield.',
  });

  await publishOccurrences(
    sb,
    ssenId,
    {
      title: 'Sheffield Social Enterprise Conference 2027',
      titleMatch: 'Sheffield Social Enterprise Conference',
      bookingUrl: 'https://www.ssen.org.uk/festival-2027',
      priceLabel: 'Free',
      eventType: 'Conference',
      venue: "St Mary's",
      city: 'Sheffield',
      postcode: 'S2 4AN',
      description:
        "Beyond Inclusion: From Participation to Power — opening conference for the Festival of Social Enterprise 2027. Free for SEGA members. Details: ssen.org.uk/festival-2027",
    },
    [occ('2027-03-02', '09:00:00', '17:00:00')],
    SSEN_IMAGE
  );

  // —— Simply Business Club ——
  console.log('\n== Simply Business Club ==');
  const sbcId = await ensureOrganiser(sb, {
    organiserId: 'a29129d0-41d5-42a1-9bcc-3be369929834',
    organiserName: 'Simply Business Club',
    website: 'https://simplybusinessclub.co.uk/',
    email: 'info@simplybusinessmagazine.co.uk',
    logoUrl: SBC_IMAGE,
    description:
      'Simply Business Club — conversational business networking online and in person across Kent, without sector restrictions.',
  });

  await publishOccurrences(
    sb,
    sbcId,
    {
      title: 'Simply Business Club — Online Networking',
      titleMatch: 'Simply Business Club - Online Networking',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/simply-business-club-online-networking-tickets-148321346139',
      priceLabel: '£5',
      eventType: 'Meeting',
      eventFormat: 'Online',
      description:
        'Flexible online conversational networking with Simply Business Club — no lock-in. Book on Eventbrite.',
    },
    [occ('2026-12-14', '11:00:00', '12:30:00')],
    SBC_IMAGE
  );

  await publishOccurrences(
    sb,
    sbcId,
    {
      title: 'Canterbury — Simply Business Club In-Person Networking',
      titleMatch: 'Canterbury, Kent - Simply Business Club',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/canterbury-kent-simply-business-club-in-person-networking-tickets-953203807247',
      priceLabel: 'Tickets available',
      eventType: 'Meeting',
      venue: 'Best Western Abbots Barton Hotel',
      city: 'Canterbury',
      postcode: 'CT1 3DU',
      description:
        'In-person conversational networking with Simply Business Club in Canterbury. Book on Eventbrite.',
    },
    [occ('2026-12-15', '07:15:00', '09:30:00')],
    SBC_IMAGE
  );

  await publishOccurrences(
    sb,
    sbcId,
    {
      title: 'Dover — Simply Business Club Face to Face Networking',
      titleMatch: 'Dover, Kent - Simply Business Club',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/dover-kent-simply-business-club-face-to-face-networking-tickets-1345916435289',
      priceLabel: 'Tickets available',
      eventType: 'Meeting',
      venue: 'Best Western Premier Dover Marina Hotel & Spa',
      city: 'Dover',
      postcode: 'CT17 9BP',
      description:
        'Face-to-face conversational networking with Simply Business Club in Dover. Book on Eventbrite.',
    },
    [occ('2026-12-16', '07:15:00', '09:30:00')],
    SBC_IMAGE
  );

  // Kickstarter already listed — refresh Link Out / copy
  await publishOccurrences(
    sb,
    sbcId,
    {
      title: 'SBC Kickstarter 2027',
      titleMatch: 'SBC Kickstarter 2027',
      bookingUrl: 'https://www.eventbrite.co.uk/e/sbc-kickstarter-2027-tickets-2005504002458',
      priceLabel: 'Tickets available',
      eventType: 'Meeting',
      venue: 'Riverside Whitstable',
      city: 'Whitstable',
      postcode: 'CT5 1BU',
      description:
        'SBC Kickstarter 2027 — Simply Business Club in-person networking in Whitstable. Book on Eventbrite.',
    },
    [occ('2027-01-14', '10:00:00', '12:00:00')],
    SBC_IMAGE
  );

  // —— Sing 4 Business (open networking — NOT golf niche) ——
  console.log('\n== Sing 4 Business ==');
  const singId = await ensureOrganiser(sb, {
    organiserId: 'efd7b336-093c-4106-a76d-3014f59a4d78',
    organiserName: 'Sing 4 Business',
    website: 'https://www.sing4business.co.uk/',
    email: 'info@sing4business.co.uk',
    logoUrl: SING_IMAGE,
    description:
      'SING 4 Business (Staffordshire Independent Networking Group) — friendly weekly breakfast networking for local businesses at Stone Golf Club. One member per sector; visitors welcome.',
  });

  const singDays = wednesdaysBetween(TODAY, SING_UNTIL).filter((d) => d > TODAY);
  await publishOccurrences(
    sb,
    singId,
    {
      title: 'SING 4 Business Breakfast Networking',
      titleMatch: 'SING 4 Business Breakfast',
      bookingUrl: 'https://www.sing4business.co.uk/',
      priceLabel: '£12.50',
      eventType: 'Meeting',
      venue: 'Stone Golf Club',
      city: 'Stone',
      postcode: 'ST15 0ZW',
      description:
        'Weekly Wednesday breakfast networking with SING 4 Business at Stone Golf Club (Staffordshire). Visitors £12.50 for breakfast; members £45/month with sector exclusivity. Open networking — not a golf club. Apply via sing4business.co.uk.',
    },
    singDays.map((d) => occ(d, '07:00:00', '09:00:00')),
    SING_IMAGE,
    'FREQ=WEEKLY;BYDAY=WE'
  );

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
