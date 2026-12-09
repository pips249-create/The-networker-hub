#!/usr/bin/env node
/**
 * Property Entrepreneurs Club (Eventbrite) + Property Professionals Breakfast Club
 * (ppbclub.com upcoming meetings, guest fee £30) + London Connector (Eventbrite).
 *
 * Usage:
 *   node scripts/import-pec-ppb-london-connector-events.js
 *   node scripts/import-pec-ppb-london-connector-events.js --apply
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
const SOURCE_PREFIX = 'pec-ppb-lc';
const PPB_PATH = path.join(__dirname, 'data', 'ppb-club-events.json');

const ORGS = {
  pec: {
    id: '7c783136-8b93-4491-8cf7-8fb1e706565b',
    ebOrg: '72142778023',
    priceLabel: '£15',
    defaultDesc:
      "Property Entrepreneurs Club evening or morning for people doing property deals — quality networking, market updates and real deal discussion with active developers, investors and professionals. Tickets £15; no upselling from the stage.",
  },
  lc: {
    id: '2ad40fdc-dbe8-4d16-8045-cf51c8ee8285',
    ebOrg: '14909076066',
    priceLabel: 'Tickets from £7',
    defaultDesc:
      'London Connector® business networking at Hay Hill, Mayfair — founders, investors, directors and professionals for meaningful introductions across business, wealth, luxury and property.',
  },
  ppb: {
    id: 'cbd8656f-02ea-4c5c-8711-747030feea28',
    priceLabel: 'Guest fee £30',
    venue: 'Fora Restaurant',
    addressLine1: '11 Circus Road, St John\'s Wood',
    city: 'London',
    postcode: 'NW8 6NX',
    locationLabel: "Fora Restaurant, 11 Circus Road, St John's Wood, London NW8 6NX",
  },
};

function cleanImage(url) {
  let s = String(url || '').trim();
  if (!s) return null;
  const encoded = s.match(/img\.evbuc\.com\/(https%3A%2F%2Fcdn\.evbuc\.com%2F[^?&]+)/i);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch (_) {}
  }
  const plain = s.match(/https?:\/\/cdn\.evbuc\.com\/[^\s"'?]+/i);
  if (plain) return plain[0];
  const v = eventImageDbValue(s);
  return v ? v.split('?')[0] : null;
}

function stripHtml(text) {
  return String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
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
      }
    } catch (_) {}
  }
  const locationLabel = derived.location || city || venue || '';
  const regionSlug =
    resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || '';
  return {
    venue: venue || '',
    addressLine1: addressLine1 || '',
    city: city || '',
    postcode: postcode || '',
    location: locationLabel,
    outcode,
    lat,
    lng,
    regionSlug,
  };
}

async function applyLinkOut(sb, eventId, bookingUrl, priceLabel) {
  const patch = {
    checkout_mode: CHECKOUT_LINK_OUT,
    external_booking_url: normalizeExternalBookingUrl(bookingUrl),
    ticket_sales_enabled: true,
  };
  const label = normalizeExternalPriceLabel(priceLabel || '');
  if (label) patch.external_price_label = label;
  const { error } = await sb.from('events').update(patch).eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
}

function sourceId(organiserId, day, title, extra) {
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
      .slice(0, 36) +
    (extra ? ':' + extra : '')
  );
}

async function fetchEbEvents(orgId) {
  const url =
    'https://www.eventbrite.co.uk/api/v3/organizers/' +
    orgId +
    '/events/?status=live&order_by=start_asc&expand=venue';
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error('Eventbrite ' + orgId + ' HTTP ' + res.status);
  const data = await res.json();
  return data.events || [];
}

function ebToSpec(e, orgMeta) {
  const title = e.name?.text || 'Untitled';
  const v = e.venue || {};
  const addr = v.address || {};
  const img = cleanImage(e.logo?.original?.url || e.logo?.url);
  const desc =
    stripHtml(e.description?.text || e.summary || '').slice(0, 700) || orgMeta.defaultDesc;
  return {
    organiserId: orgMeta.id,
    title,
    titleMatch: title.slice(0, 48),
    date: e.start.local,
    endDate: e.end.local,
    venue: v.name || '',
    addressLine1: addr.address_1 || '',
    city: addr.city || '',
    postcode: addr.postal_code || '',
    locationLabel: [v.name, addr.address_1, addr.city, addr.postal_code].filter(Boolean).join(', '),
    bookingUrl: e.url,
    priceLabel: orgMeta.priceLabel,
    imageUrl: img,
    description: desc,
    eventType: 'Networking',
    eventFormat: 'In person',
    ebId: String(e.id),
  };
}

async function publishOne(sb, spec) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return null;
  }
  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: spec.organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log('  · skip (already listed): ' + spec.title + ' (' + String(spec.date).slice(0, 10) + ')');
    if (APPLY && plan.existingRows[0]) {
      await applyLinkOut(sb, plan.existingRows[0].id, spec.bookingUrl, spec.priceLabel);
      await sb
        .from('events')
        .update({
          image_url: eventImageDbValue(imageUrl),
          photo_url: eventImageDbValue(imageUrl),
        })
        .eq('id', plan.existingRows[0].id);
    }
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec);
  const base = {
    title: spec.title,
    groupId: spec.organiserId,
    type: spec.eventType || 'Networking',
    eventFormat: spec.eventFormat || 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue,
    addressLine1: geo.addressLine1,
    city: geo.city,
    postcode: geo.postcode,
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
  };

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      '  · would publish: ' +
        spec.title +
        ' | ' +
        String(spec.date).slice(0, 16) +
        ' | ' +
        (spec.priceLabel || '')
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

  const day = String(spec.date).slice(0, 10);
  const patch = {
    city: geo.city,
    postcode: geo.postcode || null,
    outcode: geo.outcode || null,
    venue: geo.venue || null,
    address: geo.addressLine1 || null,
    location_label: spec.locationLabel || geo.location || geo.city,
    region_slug: geo.regionSlug || null,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    airtable_id: sourceId(spec.organiserId, day, spec.title, spec.ebId || spec.slug || ''),
    image_url: eventImageDbValue(imageUrl),
    photo_url: eventImageDbValue(imageUrl),
  };
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;

  for (const ev of events) {
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(sb, ev.id, spec.bookingUrl, spec.priceLabel);
  }
  console.log('  · published ' + events.length + ': ' + spec.title + ' (' + day + ')');
  return events[0];
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  console.log('\nProperty Entrepreneurs Club');
  const pecEb = await fetchEbEvents(ORGS.pec.ebOrg);
  console.log('  live Eventbrite:', pecEb.length);
  for (const e of pecEb) {
    await publishOne(sb, ebToSpec(e, ORGS.pec));
  }

  console.log('\nProperty Professionals Breakfast Club');
  const ppb = JSON.parse(fs.readFileSync(PPB_PATH, 'utf8'));
  for (const row of ppb) {
    await publishOne(sb, {
      organiserId: ORGS.ppb.id,
      title: row.title,
      titleMatch: row.titleMatch,
      date: row.date,
      endDate: row.endDate,
      venue: ORGS.ppb.venue,
      addressLine1: ORGS.ppb.addressLine1,
      city: ORGS.ppb.city,
      postcode: ORGS.ppb.postcode,
      locationLabel: ORGS.ppb.locationLabel,
      bookingUrl: 'https://ppbclub.com/upcoming-meetings/' + row.slug,
      priceLabel: ORGS.ppb.priceLabel,
      imageUrl: row.imageUrl,
      description: row.description,
      eventType: 'Networking',
      eventFormat: 'In person',
      slug: row.slug,
    });
  }

  console.log('\nLondon Connector');
  const lcEb = await fetchEbEvents(ORGS.lc.ebOrg);
  console.log('  live Eventbrite:', lcEb.length);
  for (const e of lcEb) {
    await publishOne(sb, ebToSpec(e, ORGS.lc));
  }

  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
