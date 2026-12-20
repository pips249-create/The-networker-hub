#!/usr/bin/env node
/**
 * Import: The Network Group, The Recruitment Network (HR), BITC NI,
 * The Samphire Club, SHARE Network (create organiser), The Square Club.
 *
 *   node scripts/import-network-group-trn-bitc-samphire-share-square.js
 *   node scripts/import-network-group-trn-bitc-samphire-share-square.js --apply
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
const SOURCE_PREFIX = 'wave-share-square-dec15';

const ORGS = {
  tng: '4f906070-6c0a-4c4b-8f94-4464ea7ba38e',
  trn: 'ef124e9f-caab-45ed-8f51-5e5d334d79db',
  bitc: '89ee41e0-cda4-480e-a7b3-52b9af1c7954',
  samphire: '7463e198-aa63-4e2f-867e-916db4101a8a',
  square: '443a43a2-2f7c-4b3d-9ddd-fde5a4ea22eb',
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

async function ensureShareNetwork(sb) {
  console.log('\n== SHARE Network (create organiser if needed) ==');
  const name = 'SHARE Network';
  const { data: existing } = await sb
    .from('organisers')
    .select('id, name, email')
    .or('name.ilike.%SHARE Network%,website.ilike.%share-network.co.uk%')
    .limit(10);
  const exact = (existing || []).find((o) => String(o.name || '').toLowerCase() === name.toLowerCase());
  let orgId = exact ? exact.id : null;

  const patch = {
    listing_status: 'published',
    website: 'https://share-network.co.uk/',
    description:
      'SHARE Network — monthly breakfast networking at Kyte Yorkshire Business Centre, Darrington (ideas, information and inspiration). Visitors welcome.',
    photo_url: 'https://share-network.co.uk/wp-content/uploads/2026/05/michelle-presentation.jpg',
  };

  if (!APPLY) {
    console.log(orgId ? '  · org exists: ' + orgId : '  · would create: ' + name);
    return orgId || 'dry-run:share';
  }

  if (!orgId) {
    const org = await createGroup({
      name,
      website: patch.website,
      description: patch.description,
      contactEmail: null,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      logoUrl: patch.photo_url,
    });
    orgId = org.id;
    console.log('  · created ' + orgId);
  } else {
    const { error } = await sb.from('organisers').update(patch).eq('id', orgId);
    if (error) console.warn('  org patch', error.message);
    else console.log('  · organiser refreshed');
  }
  await assignUniqueOrganiserSlug(sb, orgId, name);
  return orgId;
}

async function importRows(sb, organiserId, rows, defaults = {}) {
  for (const row of rows) {
    const online = !!row.online;
    await publishOccurrences(
      sb,
      organiserId,
      {
        title: row.title,
        titleMatch: (row.titleMatch || row.title).slice(0, 36),
        bookingUrl: row.url,
        priceLabel: row.priceLabel || '',
        eventType: row.eventType || defaults.eventType || 'Meeting',
        eventFormat: online ? 'Online' : 'In person',
        industries: row.industries || defaults.industries || [],
        venue: row.venue || '',
        addressLine1: row.address || '',
        city: row.city || '',
        postcode: row.postcode || '',
        description: row.description,
      },
      [occ(row.day, row.start || '10:00:00', row.end || '12:00:00')],
      row.image || defaults.image || null
    );
  }
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run (pass --apply to write)');

  console.log('\n== The Network Group ==');
  await refreshOrg(sb, ORGS.tng, {
    listing_status: 'published',
    website: 'https://thenetwork-group.com/',
    email: 'info@thenetwork-group.com',
    description:
      'The Network Group — invitation live executive networking forums for CFOs, CISOs, CMOs, CDOs, CIOs and CROs across the UK and Europe.',
  });
  await importRows(sb, ORGS.tng, loadJson('network-group-wave.json'), {
    image: 'https://thenetwork-group.com/wp-content/uploads/tng-live/2026/03/TNG_Wordmark_Blue_Transparent_Cropped.webp',
  });

  console.log('\n== The Recruitment Network ==');
  await refreshOrg(sb, ORGS.trn, {
    listing_status: 'published',
    website: 'https://therecruitmentnetwork.com/',
    email: 'support@therecruitmentnetwork.com',
    industries: normalizeEventNicheTags(['HR']),
    description:
      'The Recruitment Network — free webinars and regional meetups for recruitment business owners and leaders.',
  });
  await importRows(sb, ORGS.trn, loadJson('recruitment-network-wave.json'), {
    industries: ['HR'],
    image: 'https://therecruitmentnetwork.com/hs-fs/hubfs/Events-min.jpg?width=575&name=Events-min.jpg',
  });

  console.log('\n== The Responsible Business Network Northern Ireland ==');
  await refreshOrg(sb, ORGS.bitc, {
    listing_status: 'published',
    website: 'https://www.bitcni.org.uk/',
    email: 'info@bitcni.org.uk',
    description:
      'The Responsible Business Network Northern Ireland (Business in the Community NI) — inclusion, wellbeing and responsible business events.',
  });
  await importRows(sb, ORGS.bitc, loadJson('bitcni-wave.json'), {
    image: 'https://www.bitcni.org.uk/wp-content/uploads/2021/02/Events-page-banner.png',
  });

  console.log('\n== The Samphire Club ==');
  await refreshOrg(sb, ORGS.samphire, {
    listing_status: 'published',
    website: 'https://thesamphireclub.co.uk/',
    email: 'admin@thesamphireclub.com',
    description:
      'The Samphire Club — South West networking coffees, lunches and dinners across Devon and Cornwall.',
  });
  await importRows(sb, ORGS.samphire, loadJson('samphire-wave.json'), {
    image: 'https://sme.software/charityowner/images/11012_SME%20Ticket%20Image%20%20Samphire%20%281%29.png',
  });

  const shareId = await ensureShareNetwork(sb);
  {
    const rows = loadJson('share-network-wave.json');
    const sample = rows[0];
    await publishOccurrences(
      sb,
      shareId,
      {
        title: sample.title,
        titleMatch: 'SHARE Network Breakfast Meeting',
        bookingUrl: sample.url,
        priceLabel: sample.priceLabel,
        eventType: 'Meeting',
        eventFormat: 'In person',
        venue: sample.venue,
        addressLine1: sample.address,
        city: sample.city,
        postcode: sample.postcode,
        description: sample.description,
      },
      rows.map((r) => occ(r.day, r.start, r.end)),
      'https://share-network.co.uk/wp-content/uploads/2026/06/date.png',
      'FREQ=MONTHLY;BYDAY=3TU'
    );
  }

  console.log('\n== The Square Club ==');
  await refreshOrg(sb, ORGS.square, {
    listing_status: 'published',
    website: 'https://www.thesquareclub.co.uk/',
    email: 'enquiries@thesquareclub.co.uk',
    description:
      'The Square Club — monthly networking lunches at Marsham Court Hotel, Bournemouth for business owners and professionals.',
  });
  await importRows(sb, ORGS.square, loadJson('square-club-wave.json'), {
    image: 'https://www.thesquareclub.co.uk/storage/heroes/marshamcourtfeb18-118.jpg',
  });

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
