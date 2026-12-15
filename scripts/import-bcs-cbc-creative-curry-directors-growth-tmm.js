#!/usr/bin/env node
/**
 * Wave import: BCS, Construction Business Club, Creative Collective, Curry Club,
 * Director's Hub, Founders Circle, Growth Community, Growth Hub, Growth Network,
 * Marketing Meetup (niche retag).
 *
 *   node scripts/import-bcs-cbc-creative-curry-directors-growth-tmm.js
 *   node scripts/import-bcs-cbc-creative-curry-directors-growth-tmm.js --apply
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
const SOURCE_PREFIX = 'wave-bcs-growth-dec12';

const ORGS = {
  bcs: 'c0dd4b6e-9b85-4ae8-add5-cd3c65b4e858',
  cbc: 'd6dbcf59-53cf-4ece-9974-35319f32820f',
  creative: 'eab44aec-da5a-4fca-931d-681a7dab7e23',
  curry: 'adf9b58a-ad35-492c-8e96-7540ab971a28',
  directors: '59a52d43-818f-4ef1-b4e7-6f15fd715a26',
  founders: '92aed127-be86-4d04-a4b3-90505fe7f53c',
  growthComm: '8d461b91-b907-4d36-a452-2236cf29d88e',
  growthHub: '7068efb9-7244-4966-8efb-dd577c55aa68',
  growthNet: '0c5693a7-ebfc-4a7b-a6a6-0d3811427c9a',
  marketing: '9f6696c4-4765-4800-890a-c9160c142769',
};

function loadJson(name) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, 'data', name), 'utf8'));
}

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
          description: spec.description,
          event_type: spec.eventType || 'Meeting',
        };
        if (imageUrl) {
          patch.image_url = eventImageDbValue(imageUrl);
          patch.photo_url = eventImageDbValue(imageUrl);
        }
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
    photoUrl: imageUrl || undefined,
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
      event_type: spec.eventType || 'Meeting',
      description: spec.description,
      meeting_type: online ? 'Online' : 'In person',
    };
    if (imageUrl) {
      patch.image_url = eventImageDbValue(imageUrl);
      patch.photo_url = eventImageDbValue(imageUrl);
    }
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

async function refreshOrg(sb, id, patch) {
  if (!APPLY) {
    console.log('  · would refresh org');
    return;
  }
  const { error } = await sb.from('organisers').update(patch).eq('id', id);
  if (error) console.warn('  org patch', error.message);
  else console.log('  · organiser refreshed');
}

async function importRows(sb, organiserId, rows, defaults = {}) {
  for (const row of rows) {
    const online = !!row.online || /online/i.test(defaults.eventFormat || '');
    await publishOccurrences(
      sb,
      organiserId,
      {
        title: row.title,
        titleMatch: (row.titleMatch || row.title).slice(0, 36),
        bookingUrl: row.url || row.bookingUrl,
        priceLabel: row.priceLabel || '',
        eventType: row.eventType || defaults.eventType || 'Meeting',
        eventFormat: online ? 'Online' : 'In person',
        industries: row.industries || defaults.industries || [],
        venue: row.venue || '',
        addressLine1: row.address || row.addressLine1 || '',
        city: row.city || '',
        postcode: row.postcode || '',
        description: row.description,
      },
      [occ(row.day, row.start || '10:00:00', row.end || '12:00:00')],
      row.image || defaults.image || null,
      row.recurrencePattern || null
    );
  }
}

async function retagMarketing(sb) {
  console.log("\n== The Marketing Meetup (Marketing niche) ==");
  await refreshOrg(sb, ORGS.marketing, {
    listing_status: 'published',
    website: 'https://themarketingmeetup.com/',
    email: 'joe@themarketingmeetup.com',
    industries: normalizeEventNicheTags(['Marketing']),
    description:
      'The Marketing Meetup — community events for marketers: IRL meetups, lightning talks and online sessions across the UK and beyond.',
  });

  if (!APPLY) {
    console.log('  · would retag all upcoming TMM events → Marketing');
    return;
  }
  const niches = normalizeEventNicheTags(['Marketing']);
  const { data, error } = await sb
    .from('events')
    .select('id, title, industries')
    .eq('organiser_id', ORGS.marketing)
    .gte('starts_at', '2026-11-01');
  if (error) {
    console.warn('  fetch failed', error.message);
    return;
  }
  let n = 0;
  for (const row of data || []) {
    const { error: upErr } = await sb.from('events').update({ industries: niches }).eq('id', row.id);
    if (!upErr) n += 1;
  }
  console.log('  · retagged', n, 'events');
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run (pass --apply to write)');

  // BCS — Tech
  console.log('\n== BCS / Chartered Institute of IT ==');
  await refreshOrg(sb, ORGS.bcs, {
    listing_status: 'published',
    website: 'https://www.bcs.org/',
    email: 'groups@bcs.uk',
    industries: normalizeEventNicheTags(['Tech']),
    description:
      'BCS, The Chartered Institute for IT — professional events, webinars and hybrid sessions for the technology community.',
  });
  await importRows(sb, ORGS.bcs, loadJson('bcs-events-wave.json'), {
    industries: ['Tech'],
    image: 'https://www.bcs.org/images/bcs_ogimage.jpg?v=1',
  });

  // Construction Business Club
  console.log('\n== The Construction Business Club ==');
  await refreshOrg(sb, ORGS.cbc, {
    listing_status: 'published',
    website: 'https://www.constructionbusinessclub.co.uk/',
    email: 'jamie@constructionbusinessclub.co.uk',
    industries: normalizeEventNicheTags(['Construction', 'Property']),
    description:
      'The Construction Business Club — Leeds flagship events for ambitious professionals across construction, property and the built environment.',
  });
  // Retag existing CBC events
  if (APPLY) {
    const niches = normalizeEventNicheTags(['Construction', 'Property']);
    await sb.from('events').update({ industries: niches }).eq('organiser_id', ORGS.cbc);
  }
  await importRows(sb, ORGS.cbc, loadJson('cbc-events-wave.json'), {
    industries: ['Construction', 'Property'],
    image: 'https://www.constructionbusinessclub.co.uk/wp-content/uploads/2026/10/leeds-construction-skyline-hero.jpg',
  });

  // Creative Collective
  console.log('\n== The Creative Collective ==');
  await refreshOrg(sb, ORGS.creative, {
    listing_status: 'published',
    website: 'https://thecreativecollectivenetworking.co.uk/',
    email: 'info@thecreativecollectivenetworking.co.uk',
    description:
      'The Creative Collective — fortnightly online networking for creative freelancers with fast intros, breakouts and community energy.',
  });
  // Series upsert by shared title
  {
    const rows = loadJson('creative-collective-wave.json');
    const sample = rows[0];
    await publishOccurrences(
      sb,
      ORGS.creative,
      {
        title: sample.title,
        titleMatch: 'The Creative Collective',
        bookingUrl: sample.url,
        priceLabel: sample.priceLabel,
        eventType: 'Meeting',
        eventFormat: 'Online',
        description: sample.description,
      },
      rows.map((r) => occ(r.day, r.start, r.end)),
      null,
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=WE'
    );
  }

  // Curry Club
  console.log('\n== The Curry Club ==');
  await refreshOrg(sb, ORGS.curry, {
    listing_status: 'published',
    website: 'https://thecurryclubs.co.uk/',
    email: 'info@currynetwork.uk',
    industries: normalizeEventNicheTags(['Hospitality & Food']),
    description:
      'The Curry Club — business networking over curry at city restaurants since 1979, with clubs across the UK.',
  });
  await importRows(sb, ORGS.curry, loadJson('curry-club-wave.json'), {
    industries: ['Hospitality & Food'],
  });

  // Director's Hub
  console.log("\n== The Director's Hub ==");
  await refreshOrg(sb, ORGS.directors, {
    listing_status: 'published',
    website: 'https://www.directorshub.uk/',
    email: 'hello@netxp.co.uk',
    description:
      "The Director's Hub — lunchtime peer hubs for directors, founders and CEOs across Sussex, plus Spice Club curry networking.",
  });
  await importRows(sb, ORGS.directors, loadJson('directors-hub-wave.json'), {
    image: 'https://www.directorshub.uk/wp-content/uploads/2006/12/cropped-hubbanner2025-scaled-1.jpg',
  });

  // Founders Circle
  console.log('\n== The Founders Circle | Clarity House London ==');
  await refreshOrg(sb, ORGS.founders, {
    listing_status: 'published',
    website: 'https://www.clarityhouselondon.com/founderscircle',
    email: 'oyinlola@clarityhouselondon.com',
    contact_email: 'founderscircle@clarityhouselondon.com',
    description:
      'Founders Circle by Clarity House London — members community for entrepreneurs with monthly conversations, companionship and practical support.',
  });
  await importRows(sb, ORGS.founders, loadJson('founders-circle-wave.json'));

  // Growth Community — group by title for series
  console.log('\n== The Growth Community ==');
  await refreshOrg(sb, ORGS.growthComm, {
    listing_status: 'published',
    website: 'https://www.thegrowthcommunity.co.uk/',
    email: 'nicky@thegrowthcommunity.co.uk',
    contact_email: 'info@thegrowthcommunity.co.uk',
    description:
      'The Growth Community — relaxed, purposeful business networking across Yorkshire and Lincolnshire. Guests free up to six visits a year.',
  });
  {
    const rows = loadJson('growth-community-wave.json');
    const byTitle = new Map();
    for (const row of rows) {
      if (!byTitle.has(row.title)) byTitle.set(row.title, []);
      byTitle.get(row.title).push(row);
    }
    for (const [title, group] of byTitle) {
      group.sort((a, b) => a.day.localeCompare(b.day));
      const sample = group[0];
      await publishOccurrences(
        sb,
        ORGS.growthComm,
        {
          title,
          titleMatch: title.slice(0, 40),
          bookingUrl: sample.url,
          priceLabel: sample.priceLabel,
          eventType: 'Meeting',
          eventFormat: 'In person',
          venue: sample.venue,
          city: sample.city,
          postcode: sample.postcode,
          description: sample.description,
        },
        group.map((r) => occ(r.day, r.start, r.end)),
        sample.image || null,
        'FREQ=WEEKLY;INTERVAL=2'
      );
    }
  }

  // Growth Hub
  console.log('\n== The Growth Hub (Gloucestershire) ==');
  await refreshOrg(sb, ORGS.growthHub, {
    listing_status: 'published',
    website: 'https://www.thegrowthhub.biz/',
    email: 'talktous@thegrowthhub.biz',
    description:
      'The Growth Hub — free training, workshops and business support for Gloucestershire SMEs.',
  });
  await importRows(sb, ORGS.growthHub, loadJson('growth-hub-wave.json'), {
    image: 'https://www.thegrowthhub.biz/assets/events/delivery-partner-social.png',
  });

  // Growth Network
  console.log('\n== The Growth Network ==');
  await refreshOrg(sb, ORGS.growthNet, {
    listing_status: 'published',
    website: 'https://growthnet.work/',
    email: 'martin@thegrowthcompany.ie',
    description:
      'The Growth Network — business networking socials, coffee meetups and Founders’ Table gatherings across Ireland.',
  });
  await importRows(sb, ORGS.growthNet, loadJson('growth-network-wave.json'), {
    image: 'https://growthnet.work/__l5e/assets-v1/0eb1bc5e-1672-4c60-a4b1-2104c859ab04/events-sharing.jpg',
  });

  await retagMarketing(sb);

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
