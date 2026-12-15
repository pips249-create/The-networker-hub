#!/usr/bin/env node
/**
 * Property niche + Link Outs: Catalyst (tag), Developer Show 2027 tour,
 * Property Entrepreneurs Club (rest of calendar), Reading Property Meet (new),
 * and Property niche on screenshot organisers.
 *
 *   node scripts/import-property-batch-events.js
 *   node scripts/import-property-batch-events.js --apply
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
const SOURCE_PREFIX = 'property-batch';
const TODAY = '2026-12-11';
const PROPERTY = normalizeEventNicheTags(['Property']);

const PROPERTY_ORG_IDS = [
  '66b25dbd-15af-4378-b82a-468c65465a90', // Property Breakfast
  '7122e7f4-5b4f-41c2-b67d-c647319e0417', // Property Catalyst Club
  'f1951d8a-8dd6-4561-ad83-bcea972ea7db', // Property Coffee Morning (PCM) - Bradford
  'f8cdb426-f534-45d8-9cc8-192b4ae181b4', // Property Deal Network UK
  'ea02ab9c-66d2-4b4a-902b-7c5c826e0473', // Property Developer Show
  'c3f8b8b3-2acc-4ffc-b151-77dc539ca59c', // Property Directors Club
  '7c783136-8b93-4491-8cf7-8fb1e706565b', // Property Entrepreneurs Club
  'be92d503-066a-4ee3-bd93-262b5dd981f9', // Property Face 2 Face
  'da2088be-02ce-4b29-bf05-c990bf45dca4', // Property Foundations Group
];

function cleanImage(url) {
  return eventImageDbValue(url) || null;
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

function nthWeekdayOfMonth(year, monthIndex0, weekday, nth) {
  const dates = [];
  for (let d = 1; d <= 31; d++) {
    const dt = new Date(Date.UTC(year, monthIndex0, d));
    if (dt.getUTCMonth() !== monthIndex0) break;
    if (dt.getUTCDay() === weekday) dates.push(dt.toISOString().slice(0, 10));
  }
  if (nth === -1) return dates[dates.length - 1] || null;
  return dates[nth - 1] || null;
}

function generateNthWeekdays(nthList, weekday, fromYmd, untilYmd) {
  const out = [];
  const start = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(untilYmd + 'T12:00:00Z');
  let y = start.getUTCFullYear();
  let m = start.getUTCMonth();
  while (true) {
    for (const nth of nthList) {
      const day = nthWeekdayOfMonth(y, m, weekday, nth);
      if (day && day >= fromYmd && day <= untilYmd) out.push(day);
    }
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
    if (new Date(Date.UTC(y, m, 1)) > end) break;
  }
  return [...new Set(out)].sort();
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
      industries: normalizeEventNicheTags(block.industries || PROPERTY),
      logoUrl: block.logoUrl || null,
    });
    orgId = org.id;
    console.log('  · created ' + orgId);
  } else {
    const patch = {
      listing_status: 'published',
      website: block.website || null,
      description: block.description || null,
      industries: normalizeEventNicheTags(block.industries || PROPERTY),
    };
    if (block.email) {
      patch.email = block.email;
      patch.contact_email = block.email;
    }
    if (block.logoUrl) patch.photo_url = block.logoUrl;
    const { error } = await sb.from('organisers').update(patch).eq('id', orgId);
    if (error) console.warn('  org patch failed', error.message);
    else console.log('  · organiser refreshed');
  }
  await assignUniqueOrganiserSlug(sb, orgId, name);
  return orgId;
}

async function tagOrgAndEventsProperty(sb, orgId) {
  if (!orgId || String(orgId).startsWith('dry-run')) return;
  console.log('  · Property niche → org + upcoming events');
  if (!APPLY) return;
  await sb.from('organisers').update({ industries: PROPERTY }).eq('id', orgId);
  const { data: evs } = await sb
    .from('events')
    .select('id, industries')
    .eq('organiser_id', orgId)
    .gte('starts_at', TODAY + 'T00:00:00Z');
  for (const ev of evs || []) {
    const merged = normalizeEventNicheTags([...(ev.industries || []), 'Property']);
    await sb.from('events').update({ industries: merged }).eq('id', ev.id);
  }
}

async function publishOccurrences(sb, organiserId, spec, occurrences, imageUrl, recurrencePattern) {
  const niches = normalizeEventNicheTags(spec.industries || PROPERTY);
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
        await sb
          .from('events')
          .update({
            image_url: eventImageDbValue(imageUrl),
            photo_url: eventImageDbValue(imageUrl),
            description: spec.description,
            event_type: spec.eventType || 'Meeting',
            industries: niches,
          })
          .eq('id', row.id);
      }
    }
    return;
  }

  if (!APPLY) {
    console.log(
      '    would publish × ' + (plan.isNewSeries ? occurrences.length : plan.missing.length)
    );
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
      industries: niches,
    };
    if (recurrencePattern) patch.recurrence_pattern = recurrencePattern;
    if (online) {
      patch.city = null;
      patch.venue = null;
    } else {
      if (geo.city) patch.city = geo.city;
      if (geo.venue) patch.venue = geo.venue;
      if (geo.addressLine1) patch.address = geo.addressLine1;
      if (geo.postcode) patch.postcode = geo.postcode;
      if (geo.outcode) patch.outcode = geo.outcode;
      if (geo.regionSlug) patch.region_slug = geo.regionSlug;
      if (geo.lat != null) patch.latitude = geo.lat;
      if (geo.lng != null) patch.longitude = geo.lng;
    }
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(
      sb,
      ev.id,
      spec.bookingUrl,
      spec.priceLabel,
      sourceId(organiserId, day, spec.title)
    );
  }
  console.log('    published ' + events.length);
}

async function publishOne(sb, organiserId, spec) {
  if (spec.day < TODAY) {
    console.log('  · skip past: ' + spec.title + ' (' + spec.day + ')');
    return;
  }
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return;
  }
  const endDay = spec.endDay || spec.day;
  const occurrences = [
    {
      date: spec.day + 'T' + (spec.start || '09:00:00'),
      endDate: endDay + 'T' + (spec.end || '12:00:00'),
    },
  ];
  await publishOccurrences(sb, organiserId, spec, occurrences, imageUrl, null);
}

async function publishSeries(sb, organiserId, spec) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return;
  }
  const days = (spec.dates || []).filter((d) => d >= TODAY);
  if (!days.length) {
    console.log('  · skip (no upcoming dates): ' + spec.title);
    return;
  }
  const occurrences = days.map((day) => ({
    date: day + 'T' + (spec.start || '09:00:00'),
    endDate: day + 'T' + (spec.end || '11:00:00'),
  }));
  await publishOccurrences(sb, organiserId, spec, occurrences, imageUrl, spec.cadence || 'Series');
}

async function rewritePecBookingUrls(sb, pecId) {
  // Prefer organiser site over Eventbrite checkout shells
  const { data: rows } = await sb
    .from('events')
    .select('id, external_booking_url, external_price_label')
    .eq('organiser_id', pecId)
    .gte('starts_at', TODAY + 'T00:00:00Z');
  for (const row of rows || []) {
    if (!/eventbrite/i.test(row.external_booking_url || '')) continue;
    console.log('  · rewrite EB booking → propertyentrepreneurs.club');
    if (!APPLY) continue;
    await applyLinkOut(
      sb,
      row.id,
      'https://propertyentrepreneurs.club/',
      row.external_price_label || '£15',
      null
    );
  }
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  // —— Property niche on screenshot organisers ——
  console.log('\n== Property niche (attached organisers) ==');
  for (const id of PROPERTY_ORG_IDS) {
    const { data: org } = await sb.from('organisers').select('id, name').eq('id', id).maybeSingle();
    console.log('--', (org && org.name) || id);
    await tagOrgAndEventsProperty(sb, id);
  }

  // —— Catalyst: already dated; refresh booking/image/niche ——
  console.log('\n== Property Catalyst Club ==');
  const catalystId = await ensureOrganiser(sb, {
    organiserId: '7122e7f4-5b4f-41c2-b67d-c647319e0417',
    organiserName: 'Property Catalyst Club',
    website: 'https://propertycatalystclub.co.uk/events/',
    email: 'info@propertycatalystclub.co.uk',
    description:
      'Invitation-only quarterly property networking lunches in Leeds — investors, landlords, developers and deal makers.',
    logoUrl: 'https://propertycatalystclub.co.uk/wp-content/uploads/2023/08/1J6A3080-scaled.jpg',
    industries: PROPERTY,
  });
  const catalystImg =
    'https://propertycatalystclub.co.uk/wp-content/uploads/2023/08/1J6A3080-scaled.jpg';
  // Existing rows were cancelled — republish in place rather than duplicating
  const { data: catalystRows } = await sb
    .from('events')
    .select('id, title, starts_at, status')
    .eq('organiser_id', catalystId)
    .ilike('title', 'Property Catalyst Club Lunch%')
    .gte('starts_at', '2027-01-01');
  if (catalystRows && catalystRows.length) {
    console.log('  · reactivate', catalystRows.length, 'Catalyst lunch(es)');
    if (APPLY) {
      for (const row of catalystRows) {
        const day = String(row.starts_at || '').slice(0, 10);
        await sb
          .from('events')
          .update({
            status: 'published',
            approval_status: 'Approved',
            listing_status: 'published',
            image_url: eventImageDbValue(catalystImg),
            photo_url: eventImageDbValue(catalystImg),
            industries: PROPERTY,
            description:
              'Invitation-only Property Catalyst Club lunch in Leeds. Guest speakers, investment opportunities and networking. Contact info@propertycatalystclub.co.uk to join the guest list.',
            venue: 'Leeds (venue confirmed with invitation)',
            city: 'Leeds',
          })
          .eq('id', row.id);
        await applyLinkOut(
          sb,
          row.id,
          'https://propertycatalystclub.co.uk/events/',
          'Invitation only',
          sourceId(catalystId, day, row.title)
        );
      }
    }
  } else {
    for (const day of ['2027-01-14', '2027-03-18', '2027-06-10', '2027-10-14']) {
      const month = day.slice(5, 7);
      const label =
        month === '01'
          ? 'January'
          : month === '03'
            ? 'March'
            : month === '06'
              ? 'June'
              : 'October';
      await publishOne(sb, catalystId, {
        title: 'Property Catalyst Club Lunch — ' + label + ' 2027',
        titleMatch: 'Property Catalyst Club Lunch — ' + label,
        eventType: 'Meeting',
        day,
        start: '12:00:00',
        end: '15:00:00',
        venue: 'Leeds (venue confirmed with invitation)',
        city: 'Leeds',
        priceLabel: 'Invitation only',
        bookingUrl: 'https://propertycatalystclub.co.uk/events/',
        imageUrl: catalystImg,
        industries: PROPERTY,
        description:
          'Invitation-only Property Catalyst Club lunch in Leeds. Guest speakers, investment opportunities and networking. Contact info@propertycatalystclub.co.uk to join the guest list.',
      });
    }
  }

  // —— Property Developer Show 2027 tour ——
  console.log('\n== Property Developer Show ==');
  const pdsId = await ensureOrganiser(sb, {
    organiserId: 'ea02ab9c-66d2-4b4a-902b-7c5c826e0473',
    organiserName: 'Property Developer Show',
    website: 'https://propertydevelopershow.co.uk/',
    email: 'visit@propertydevelopershow.co.uk',
    description:
      'The Property Developer Show — UK exhibitions bringing together SME developers, investors, suppliers and industry experts.',
    logoUrl: 'https://propertydevelopershow.co.uk/wp-content/uploads/2024/02/Untitled-design-2024-02-13T163023.127.png',
    industries: PROPERTY,
  });
  const pdsImg =
    'https://propertydevelopershow.co.uk/wp-content/uploads/2026/01/DSC07453-scaled.jpg';
  const pdsShows = [
    {
      title: 'Property Developer Show — London',
      day: '2027-03-10',
      venue: 'The Kia Oval',
      addressLine1: 'Kennington',
      city: 'London',
      postcode: 'SE11 5SS',
    },
    {
      title: 'Property Developer Show — Birmingham',
      day: '2027-04-14',
      city: 'Birmingham',
    },
    {
      title: 'Property Developer Show — Wales',
      day: '2027-05-26',
      city: 'Cardiff',
    },
    {
      title: 'Property Developer Show — Manchester',
      day: '2027-07-14',
      city: 'Manchester',
    },
    {
      title: 'Property Developer Show — Leeds',
      day: '2027-09-08',
      city: 'Leeds',
    },
    {
      title: 'Property Developer Show — London (Autumn)',
      day: '2027-09-30',
      venue: 'The Kia Oval',
      addressLine1: 'Kennington',
      city: 'London',
      postcode: 'SE11 5SS',
    },
    {
      title: 'Property Developer Show — Scotland',
      day: '2027-10-20',
      city: 'Glasgow',
    },
  ];
  for (const show of pdsShows) {
    await publishOne(sb, pdsId, {
      ...show,
      titleMatch: show.title,
      eventType: 'Conference',
      start: '10:00:00',
      end: '15:30:00',
      priceLabel: 'Free',
      bookingUrl: 'https://propertydevelopershow.co.uk/be-first-in-line',
      imageUrl: pdsImg,
      industries: PROPERTY,
      description:
        show.title +
        ' — exhibition and networking for UK property developers, investors and suppliers. General access tickets go live 4 January 2027 via propertydevelopershow.co.uk.',
    });
  }

  // —— Property Entrepreneurs Club: rest of 2027 calendar ——
  console.log('\n== Property Entrepreneurs Club ==');
  const pecId = await ensureOrganiser(sb, {
    organiserId: '7c783136-8b93-4491-8cf7-8fb1e706565b',
    organiserName: 'Property Entrepreneurs Club',
    website: 'https://propertyentrepreneurs.club/',
    email: 'hello@propertyentrepreneurs.club',
    description:
      'Property Entrepreneurs Club — Do More Deals evenings in Guildford and Developers Room mornings in Winchester for people doing property deals.',
    logoUrl: 'https://files.leadconnectorhq.com/file/67c81f9acd9cc548f18d4f82/dji-20241115144116-0210-d.jpg',
    industries: PROPERTY,
  });
  await rewritePecBookingUrls(sb, pecId);

  const pecImg =
    'https://files.leadconnectorhq.com/file/67c81f9acd9cc548f18d4f82/dji-20241115144116-0210-d.jpg';
  const pecBook = 'https://propertyentrepreneurs.club/';

  // Refresh existing + add remaining dated calendar events
  const pecEvents = [
    {
      title: 'The Developers Room: Property Round Table',
      titleMatch: 'The Developers Room: Property Round Table',
      day: '2026-12-15',
      start: '09:30:00',
      end: '13:00:00',
      venue: 'voco Winchester',
      city: 'Winchester',
      postcode: 'SO23 8TD',
      priceLabel: '£15',
    },
    {
      title: 'Do More Deals: Property Developers & Entrepreneurs Networking',
      titleMatch: 'Do More Deals: Property Developers',
      day: '2027-01-21',
      start: '18:30:00',
      end: '22:00:00',
      venue: 'The Mandolay Hotel',
      city: 'Guildford',
      postcode: 'GU1 4UG',
      priceLabel: '£15',
    },
    {
      title: 'The Developers Room: Property Round Table',
      titleMatch: 'The Developers Room: Property Round Table',
      day: '2027-02-09',
      start: '09:30:00',
      end: '13:00:00',
      venue: 'voco Winchester',
      city: 'Winchester',
      postcode: 'SO23 8TD',
      priceLabel: '£15',
    },
    {
      title: 'Do More Deals: Property Developers & Entrepreneurs Networking',
      titleMatch: 'Do More Deals: Property Developers',
      day: '2027-03-18',
      start: '18:30:00',
      end: '22:00:00',
      venue: 'The Mandolay Hotel',
      city: 'Guildford',
      postcode: 'GU1 4UG',
      priceLabel: '£15',
    },
    {
      title: 'The Developers Room: Property Round Table',
      titleMatch: 'The Developers Room: Property Round Table',
      day: '2027-04-13',
      start: '09:30:00',
      end: '13:00:00',
      venue: 'voco Winchester',
      city: 'Winchester',
      postcode: 'SO23 8TD',
      priceLabel: '£15',
    },
    {
      title: 'The High-Net Social: London Lunch',
      titleMatch: 'The High-Net Social: London Lunch',
      day: '2027-04-23',
      start: '13:00:00',
      end: '16:00:00',
      venue: 'Lucky Cat',
      city: 'London',
      priceLabel: 'From £60',
    },
    {
      title: 'Do More Deals: Property Developers & Entrepreneurs Networking',
      titleMatch: 'Do More Deals: Property Developers',
      day: '2027-05-20',
      start: '18:30:00',
      end: '22:00:00',
      venue: 'The Mandolay Hotel',
      city: 'Guildford',
      postcode: 'GU1 4UG',
      priceLabel: '£15',
    },
    {
      title: 'Do More Deals: Property Developers & Entrepreneurs Networking',
      titleMatch: 'Do More Deals: Property Developers',
      day: '2027-07-15',
      start: '18:30:00',
      end: '22:00:00',
      venue: 'The Mandolay Hotel',
      city: 'Guildford',
      postcode: 'GU1 4UG',
      priceLabel: '£15',
    },
    {
      title: 'Do More Deals: Property Developers & Entrepreneurs Networking',
      titleMatch: 'Do More Deals: Property Developers',
      day: '2027-09-16',
      start: '18:30:00',
      end: '22:00:00',
      venue: 'The Mandolay Hotel',
      city: 'Guildford',
      postcode: 'GU1 4UG',
      priceLabel: '£15',
    },
    {
      title: 'The High-Net Social: Clay Pigeon Shooting',
      titleMatch: 'The High-Net Social: Clay Pigeon',
      day: '2027-10-06',
      start: '10:00:00',
      end: '16:00:00',
      city: 'London',
      priceLabel: 'Get tickets',
    },
    {
      title: 'The Developers Room: Property Round Table',
      titleMatch: 'The Developers Room: Property Round Table',
      day: '2027-11-09',
      start: '09:30:00',
      end: '13:00:00',
      venue: 'voco Winchester',
      city: 'Winchester',
      postcode: 'SO23 8TD',
      priceLabel: '£15',
    },
    {
      title: 'Do More Deals: Property Developers & Entrepreneurs Networking',
      titleMatch: 'Do More Deals: Property Developers',
      day: '2027-11-18',
      start: '18:30:00',
      end: '22:00:00',
      venue: 'The Mandolay Hotel',
      city: 'Guildford',
      postcode: 'GU1 4UG',
      priceLabel: '£15',
    },
    {
      title: 'The Developers Room: Property Round Table',
      titleMatch: 'The Developers Room: Property Round Table',
      day: '2027-12-14',
      start: '09:30:00',
      end: '13:00:00',
      venue: 'voco Winchester',
      city: 'Winchester',
      postcode: 'SO23 8TD',
      priceLabel: '£15',
    },
    {
      title: 'The High-Net Social: Christmas Lunch',
      titleMatch: 'The High-Net Social: Christmas Lunch',
      day: '2027-12-14',
      start: '13:00:00',
      end: '16:00:00',
      city: 'London',
      priceLabel: 'Get tickets',
    },
  ];

  for (const ev of pecEvents) {
    await publishOne(sb, pecId, {
      ...ev,
      eventType: 'Meeting',
      bookingUrl: pecBook,
      imageUrl: pecImg,
      industries: PROPERTY,
      description:
        ev.title.includes('Developers Room')
          ? 'Property Entrepreneurs Club Developers Room at voco Winchester — round table for people doing deals. £15 (members free + guest).'
          : ev.title.includes('Do More Deals')
            ? 'Do More Deals evening at The Mandolay Hotel, Guildford — keynote, market update and purposeful networking. £15 (members free + guest).'
            : 'Property Entrepreneurs Club High-Net Social — members get priority booking at a discounted rate. See propertyentrepreneurs.club for details.',
    });
  }

  // —— Reading Property Meet ——
  console.log('\n== Reading Property Meet ==');
  const rpmId = await ensureOrganiser(sb, {
    organiserName: 'Reading Property Meet',
    website: 'https://www.adamvickers.co.uk/reading-property-meet',
    email: 'contact@propertyfoundationsgroup.co.uk',
    description:
      "Reading's independent monthly property networking meet at Thames Lido — guest speakers, open networking and a friendly room for investors, landlords, developers and industry professionals. Hosted by Adam Vickers & Karen Stanbridge since 2015.",
    logoUrl:
      'https://kajabi-storefronts-production.kajabi-cdn.com/kajabi-storefronts-production/file-uploads/sites/2148510816/images/5ce4d36-2c45-dd18-e87c-8e02b8402ff3_01-header-packed-room.jpg',
    industries: PROPERTY,
  });
  const rpmImg =
    'https://cdn.evbuc.com/images/1195551957/3010023086737/1/original.20261011-164518';
  const rpmImg2 =
    'https://cdn.evbuc.com/images/1194637491/209227302244/1/original.20260929-154119';
  await publishOne(sb, rpmId, {
    title: 'Reading Property Meet: Beyond Buy-to-Let',
    titleMatch: 'Reading Property Meet: Beyond Buy-to-Let',
    eventType: 'Meeting',
    day: '2027-01-28',
    start: '19:00:00',
    end: '21:00:00',
    venue: 'Thames Lido',
    addressLine1: 'Napier Road',
    city: 'Reading',
    postcode: 'RG1 8FR',
    priceLabel: 'From £12',
    bookingUrl: 'https://www.adamvickers.co.uk/reading-property-meet',
    imageUrl: rpmImg,
    industries: PROPERTY,
    description:
      'Reading Property Meet at Thames Lido — Beyond Buy-to-Let: Why Judgement is the Only Edge Left in Property. Doors 7pm; networking, guest speaker and Q&A. Hosted by Adam Vickers & Karen Stanbridge.',
  });
  await publishOne(sb, rpmId, {
    title: 'Reading Property Meet — February 2027',
    titleMatch: 'Reading Property Meet — February',
    eventType: 'Meeting',
    day: '2027-02-25',
    start: '19:00:00',
    end: '21:00:00',
    venue: 'Thames Lido',
    addressLine1: 'Napier Road',
    city: 'Reading',
    postcode: 'RG1 8FR',
    priceLabel: 'From £12',
    bookingUrl: 'https://www.adamvickers.co.uk/reading-property-meet',
    imageUrl: rpmImg2,
    industries: PROPERTY,
    description:
      'Reading Property Meet at Thames Lido — monthly property networking with a guest speaker. Last Thursday of the month, 7–9pm.',
  });
  // Remaining last-Thursday meets through June (speaker TBA)
  const rpmExtra = generateNthWeekdays([-1], 4, '2027-03-01', '2027-06-30').filter(
    (d) => d !== '2027-01-28' && d !== '2027-02-25'
  );
  await publishSeries(sb, rpmId, {
    title: 'Reading Property Meet',
    titleMatch: 'Reading Property Meet',
    eventType: 'Meeting',
    dates: rpmExtra,
    start: '19:00:00',
    end: '21:00:00',
    venue: 'Thames Lido',
    addressLine1: 'Napier Road',
    city: 'Reading',
    postcode: 'RG1 8FR',
    priceLabel: 'From £12',
    bookingUrl: 'https://www.adamvickers.co.uk/reading-property-meet',
    imageUrl: rpmImg,
    cadence: 'Series',
    industries: PROPERTY,
    description:
      'Reading Property Meet at Thames Lido — last Thursday of the month, 7–9pm. Networking, guest speaker and Q&A for property professionals.',
  });

  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
