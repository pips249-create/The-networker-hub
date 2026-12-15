#!/usr/bin/env node
/**
 * The Business Day (Bridlington Spa) — organiser + 11 June 2027 Link Out.
 *
 *   node scripts/import-the-business-day.js
 *   node scripts/import-the-business-day.js --apply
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
const SOURCE_PREFIX = 'wave-business-day-dec15';

const ORG_NAME = 'The Business Day';
const WEBSITE = 'https://thebusinessday.co.uk/';
const EMAIL = 'becca.coulson@eastriding.gov.uk';
const LOGO = 'https://thebusinessday.co.uk/wp-content/uploads/2022/12/logo.svg.svg';
const IMAGE =
  'https://thebusinessday.co.uk/wp-content/uploads/2026/12/1E1A6348-7B99-4153-A787-67A1F831DD17-1119x758.png';
const BOOK = 'https://thebusinessday.co.uk/apply-for-tickets/';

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
  if (!city) city = 'Bridlington';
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

async function ensureOrganiser(sb) {
  const { data: existing } = await sb
    .from('organisers')
    .select('id, name')
    .or('name.ilike.%The Business Day%,website.ilike.%thebusinessday.co.uk%')
    .limit(8);
  const exact = (existing || []).find(
    (o) => String(o.name || '').toLowerCase() === ORG_NAME.toLowerCase()
  );
  let orgId = (exact || (existing && existing[0]) || {}).id || null;

  const description =
    'The Business Day is an annual Bridlington Spa conference for East Yorkshire business leaders — keynotes, breakout sessions, networking, breakfast, lunch and a champagne reception. Hosted by Gyles Brandreth.';

  if (!APPLY) {
    console.log(orgId ? '  · org exists: ' + orgId : '  · would create: ' + ORG_NAME);
    return orgId || 'dry-run:new';
  }

  if (!orgId) {
    const org = await createGroup({
      name: ORG_NAME,
      website: WEBSITE,
      description,
      contactEmail: EMAIL,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: [],
      logoUrl: LOGO,
    });
    orgId = org.id;
    console.log('  · created ' + orgId);
  } else {
    const { error } = await sb
      .from('organisers')
      .update({
        listing_status: 'published',
        website: WEBSITE,
        description,
        email: EMAIL,
        contact_email: EMAIL,
        photo_url: LOGO,
      })
      .eq('id', orgId);
    if (error) console.warn('  org patch failed', error.message);
    else console.log('  · organiser refreshed');
  }
  await assignUniqueOrganiserSlug(sb, orgId, ORG_NAME);
  return orgId;
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run');

  const organiserId = await ensureOrganiser(sb);

  const title = 'The Business Day 2027';
  const day = '2027-06-11';
  const description =
    'The Business Day 2027 — Friday 11 June at Bridlington Spa, South Marine Drive, Bridlington YO15 3HQ. Doors open 7:30am with breakfast; Gyles Brandreth opens the day at 8:45am (his eighth year hosting), with Davina McCall among the keynote speakers and further names to be announced. Build your own day across main-stage talks in the Edwardian Theatre, sponsor breakouts, interactive stands in the Royal Hall, the all-day Tea Room overlooking South Bay, then a champagne reception from 4:15pm. Breakfast, lunch and refreshments included. Tickets by application — £150 + VAT per person (or £1,350 for 10). Free Park & Ride from South Cliff Holiday Park YO15 3QN. Apply at thebusinessday.co.uk. Search for The Business Day Bridlington Spa, Gyles Brandreth Bridlington or East Yorkshire business conference June 2027.';

  const occurrences = [{ date: day + 'T07:30:00', endDate: day + 'T16:30:00' }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId: organiserId === 'dry-run:new' ? '00000000-0000-0000-0000-000000000000' : organiserId,
    titlePrefix: 'The Business Day',
    occurrences,
    apply: APPLY && organiserId !== 'dry-run:new',
  });

  console.log(
    '  · ' + title + ' — ' + occurrences.length + ' date(s), missing ' + plan.missing.length
  );

  if (!APPLY || organiserId === 'dry-run:new') {
    if (!APPLY) console.log('    would publish × 1');
    console.log('Done.');
    return;
  }

  if (plan.allDatesExist) {
    for (const row of plan.existingRows || []) {
      await applyLinkOut(sb, row.id, BOOK, '£150 + VAT', sourceId(organiserId, day, title));
      await sb
        .from('events')
        .update({
          description,
          image_url: eventImageDbValue(IMAGE),
          photo_url: eventImageDbValue(IMAGE),
          industries: normalizeEventNicheTags([]),
        })
        .eq('id', row.id);
    }
    console.log('Done.');
    return;
  }

  const geo = await enrichGeo({
    venue: 'Bridlington Spa',
    addressLine1: 'South Marine Drive',
    city: 'Bridlington',
    postcode: 'YO15 3HQ',
  });
  const seriesGroupId = plan.seriesGroupId || resolveSeriesGroupId(null, 1);
  const niches = normalizeEventNicheTags([]);
  const ev = await createEvent({
    title,
    groupId: organiserId,
    type: 'Seminar',
    eventFormat: 'In person',
    listingStatus: 'published',
    description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || 'Bridlington',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: IMAGE,
    industries: niches,
    seriesGroupId,
    date: occurrences[0].date,
    endDate: occurrences[0].endDate,
  });

  const patch = {
    location_label: geo.location,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    image_url: eventImageDbValue(IMAGE),
    photo_url: eventImageDbValue(IMAGE),
    event_type: 'Seminar',
    description,
    meeting_type: 'In person',
    city: 'Bridlington',
  };
  if (niches.length) patch.industries = niches;
  if (geo.outcode) patch.outcode = geo.outcode;
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;
  if (geo.regionSlug) patch.region_slug = geo.regionSlug;
  if (geo.addressLine1) patch.address = geo.addressLine1;
  await sb.from('events').update(patch).eq('id', ev.id);
  await applyLinkOut(sb, ev.id, BOOK, '£150 + VAT', sourceId(organiserId, day, title));

  console.log('Done.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
