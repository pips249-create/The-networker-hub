#!/usr/bin/env node
/**
 * Seed upcoming Essex Chambers of Commerce networking events onto the existing
 * published organiser page (staff Link Out import).
 *
 * Source: https://membersportal.essexchambers.co.uk/event-search/
 * Organiser already has events@essexchambers.co.uk — keep that contact.
 *
 * Usage:
 *   node scripts/import-essex-chamber-events.js            # dry-run
 *   node scripts/import-essex-chamber-events.js --apply    # write
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { createEvent, createEventsForOccurrences, resolveSeriesGroupId } =
  require('../api/_lib/supabase-organiser-events');
const { deriveLocationFields, resolveRegionSlug, parseOutcode } = require('../api/_lib/uk-outcode');
const { geocodeUkPostcode } = require('../api/_lib/postcode-geocode');
const { eventImageDbValue } = require('../api/_lib/event-image');
const {
  CHECKOUT_LINK_OUT,
  normalizeExternalBookingUrl,
  normalizeExternalPriceLabel,
} = require('../api/_lib/connected-booking-util');
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'essex-chamber-coverage';
const ORGANISER_ID = '7a5a4fd5-108e-4b40-bb18-427a8fa45907';

const EVENTS = [
  {
    title: 'Christmas Networking at the Radisson Blu Stansted',
    titleMatch: 'Christmas Networking at the Radisson',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    date: '2026-12-09T16:30:00',
    endDate: '2026-12-09T18:30:00',
    venue: 'Radisson Blu Hotel London Stansted Airport',
    addressLine1: 'Waltham Close',
    city: 'Stansted',
    postcode: 'CM24 1PP',
    description:
      'Essex Chambers of Commerce Christmas networking at the Radisson Blu Stansted — seasonal hospitality, buffet, and conversation with the Essex business community. Welcome from the hotel and sponsors Dupliq, with the chance to explore conference facilities beside London Stansted Airport.\n\nAgenda (subject to change): registration from 4.30pm, welcome from Essex Chambers and Radisson Blu, sponsor remarks, buffet networking, facility tours. Ends 6.30pm.\n\nFree parking for attendees in the Airport Blue Car Park (CM24 1PP) when you register your vehicle on arrival. Max two attendees per company.',
    priceNote: 'Members £30 + VAT · Non-members £50 + VAT',
    priceLabel: 'From £30',
    bookingUrl:
      'https://membersportal.essexchambers.co.uk/event-details/?id=d4b3f8ed-2984-f111-ab0f-70a8a57836bd&name=Christmas+Networking+at+the+Radisson+Blu+Stansted&type=Networking%20Events',
    imageUrl: 'https://www.essexchambers.co.uk/wp-content/uploads/2026/07/MEBD.png',
    sourceId: SOURCE_PREFIX + ':christmas-radisson-stansted:2026-12-09',
  },
  {
    title: 'December Virtual Networking',
    titleMatch: 'December Virtual Networking',
    eventType: 'Meeting',
    attendanceMode: 'tickets',
    eventFormat: 'Online',
    date: '2026-12-16T10:00:00',
    endDate: '2026-12-16T11:30:00',
    venue: 'Zoom',
    city: 'Online',
    postcode: '',
    description:
      'Essex Chambers of Commerce interactive virtual networking on Zoom — rotate through online rooms to reconnect with familiar faces and meet professionals across the Essex business community.\n\nSign in from 9.50am. Welcome from a Client Relationship Manager, then structured virtual networking. Ends 11.30am. A relaxed way to close 2026 and build momentum for 2027.',
    priceNote: 'Free for members · Non-members £35 + VAT',
    priceLabel: 'Free / £35',
    bookingUrl:
      'https://membersportal.essexchambers.co.uk/event-details/?id=c9b8e866-555f-f111-a826-000d3a86f25d&name=December+Virtual+Networking&type=Networking%20Events',
    imageUrl: 'https://www.essexchambers.co.uk/wp-content/uploads/2026/06/Feb-pic.png',
    sourceId: SOURCE_PREFIX + ':december-virtual-networking:2026-12-16',
  },
];

async function enrichGeo(spec) {
  const postcode = String(spec.postcode || '').trim();
  const venue = String(spec.venue || '').trim();
  const addressLine1 = String(spec.addressLine1 || '').trim();
  let city = String(spec.city || '').trim();
  let outcode = parseOutcode(postcode) || '';
  let lat = null;
  let lng = null;
  const derived = deriveLocationFields({
    venue,
    addressLine1,
    city,
    postcode,
  });
  if (postcode) {
    const geo = await geocodeUkPostcode(postcode);
    if (geo) {
      if (geo.latitude != null) lat = geo.latitude;
      if (geo.longitude != null) lng = geo.longitude;
      if (!city && geo.city) city = geo.city;
    }
  }
  if (/^online$/i.test(city) || /^zoom$/i.test(venue)) {
    return {
      venue: venue || 'Online',
      addressLine1: '',
      city: 'Online',
      postcode: '',
      location: 'Online',
      outcode: '',
      lat: null,
      lng: null,
      regionSlug: 'essex',
    };
  }
  const locationLabel = derived.location || city || venue || '';
  const regionSlug =
    resolveRegionSlug({
      outcode,
      postcode,
      city,
      location: locationLabel,
    }) || 'essex';
  return {
    venue: venue || '',
    addressLine1: addressLine1 || '',
    city: city || 'Essex',
    postcode: postcode || '',
    location: locationLabel,
    outcode,
    lat,
    lng,
    regionSlug,
  };
}

async function applyLinkOut(sb, eventId, spec) {
  const url = normalizeExternalBookingUrl(spec.bookingUrl);
  const priceLabel = normalizeExternalPriceLabel(spec.priceLabel || spec.priceNote);
  if (!url || !priceLabel) return;
  const { error } = await sb
    .from('events')
    .update({
      checkout_mode: CHECKOUT_LINK_OUT,
      external_booking_url: url,
      external_price_label: priceLabel,
      ticket_sales_enabled: true,
    })
    .eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
  else console.log(`  · Link Out: ${priceLabel}`);
}

async function publishOne(sb, spec) {
  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: ORGANISER_ID,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log(`  · skip (already listed): ${spec.title}`);
    if (APPLY && plan.existingRows[0]) await applyLinkOut(sb, plan.existingRows[0].id, spec);
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec);
  const description = [spec.description, 'Book via Essex Chambers: ' + spec.bookingUrl]
    .filter(Boolean)
    .join('\n\n');
  const base = {
    title: spec.title,
    groupId: ORGANISER_ID,
    type: spec.eventType || 'Meeting',
    eventFormat: spec.eventFormat || 'In person',
    listingStatus: 'published',
    description,
    venue: geo.venue,
    addressLine1: geo.addressLine1,
    city: geo.city,
    postcode: geo.postcode,
    attendanceMode: spec.attendanceMode || 'tickets',
  };
  if (spec.imageUrl) base.photoUrl = spec.imageUrl;

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: ${spec.title} | ${spec.date} | ${geo.city} ${geo.postcode} | ${spec.priceLabel}`
    );
    return null;
  }

  const seriesGroupId =
    plan.seriesGroupId || resolveSeriesGroupId(null, toCreate.length + plan.existingRows.length);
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
    const result = await createEventsForOccurrences(
      { ...base, seriesGroupId },
      toCreate,
      seriesGroupId,
      plan.existingRows[0] ? plan.existingRows[0].id : null
    );
    events = result.events;
  }

  const patch = {
    city: geo.city,
    postcode: geo.postcode || null,
    outcode: geo.outcode || null,
    venue: geo.venue || null,
    address: geo.addressLine1 || null,
    location_label: geo.location || geo.city,
    region_slug: geo.regionSlug,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    airtable_id: spec.sourceId,
  };
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;
  if (spec.imageUrl) patch.image_url = eventImageDbValue(spec.imageUrl);
  if (/online/i.test(geo.city) || /online/i.test(spec.eventFormat || '')) {
    patch.meeting_type = 'Online';
    patch.meeting_link = null;
  }

  for (const ev of events) {
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(sb, ev.id, spec);
  }

  console.log(`  · published ${events.length} date(s): ${spec.title}`);
  return events[0];
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log('Organiser: Chamber of Commerce – Essex', ORGANISER_ID);

  const { data: org, error } = await sb
    .from('organisers')
    .select('id, name, listing_status, email, contact_email, website')
    .eq('id', ORGANISER_ID)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!org) {
    console.error('Organiser not found');
    process.exit(1);
  }
  console.log(`  · ${org.name} (${org.listing_status}) contact=${org.contact_email || org.email || 'none'}`);

  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }

  console.log(APPLY ? 'Done. Check /events/ for Essex Chamber listings.' : 'Re-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
