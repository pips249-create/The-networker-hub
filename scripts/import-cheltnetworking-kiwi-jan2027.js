#!/usr/bin/env node
/**
 * #CheltNetworking in Person at The Kiwi Fruit is Cute — 21 Jan 2027.
 *
 *   node scripts/import-cheltnetworking-kiwi-jan2027.js
 *   node scripts/import-cheltnetworking-kiwi-jan2027.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });
dotenv.config({ path: path.join(root, '.env.local') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { createGroup } = require('../api/_lib/supabase-organiser');
const { createEvent, resolveSeriesGroupId } = require('../api/_lib/supabase-organiser-events');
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
const SOURCE_ID = 'cheltnetworking-kiwi:2027-01-21';

const SPEC = {
  title: '#CheltNetworking in Person at The Kiwi Fruit is Cute',
  titleMatch: '#CheltNetworking in Person at The Kiwi',
  startsAt: '2027-01-21T11:00:00Z',
  endsAt: '2027-01-21T12:30:00Z',
  venue: 'The Kiwi Fruit is Cute',
  addressLine1: 'First Floor, Normandy House, 305-309 High Street',
  city: 'Cheltenham',
  postcode: 'GL50 3HW',
  priceLabel: 'Free',
  bookingUrl:
    'https://www.eventbrite.co.uk/e/cheltnetworking-in-person-at-the-kiwi-fruit-is-cute-tickets-2006826650534',
  imageUrl: 'https://cdn.evbuc.com/images/1199820503/162318873780/1/original.20261215-103141',
  industries: ['Networking', 'Local Business'],
  description: `#CheltNetworking in Person at The Kiwi Fruit is Cute - Thursday 21 January 2027, 11:00am-12:30pm. First Floor, Normandy House, 305-309 High Street, Cheltenham GL50 3HW.

Hosted by Belinda Wilson / Glos.info in an independent haberdashery, gift shop and community craft space run by Siobhan, Sam and Zarina. Free in-person networking for local business people, with 30 Seconds of Fame to say what you do, plus refreshments (donations welcome). Online booking is essential.

Also look out for weekly Thursday 11am Zoom #CheltNetworking sessions via glos.info. Ideal for Cheltenham free networking, #CheltNetworking in person and High Street community business meetups.`,
};

async function ensureOrganiser(sb) {
  const name = '#CheltNetworking / Glos.info';
  const { data: existing } = await sb
    .from('organisers')
    .select('id, name')
    .or('name.ilike.%CheltNetworking%,name.ilike.%Glos.info%,name.ilike.%GlosJobs%')
    .limit(10);
  const exact = (existing || []).find((o) => String(o.name || '').toLowerCase() === name.toLowerCase());
  const fuzzy = (existing || []).find((o) => /cheltnetworking|glos\.info|glosjobs/i.test(String(o.name || '')));
  let orgId = (exact || fuzzy || {}).id || null;

  if (!APPLY) {
    console.log(orgId ? 'Org exists: ' + orgId : 'Would create org: ' + name);
    return orgId || 'dry-run:new';
  }

  if (!orgId) {
    const org = await createGroup({
      name,
      website: 'https://www.glos.info/cheltnetworking',
      description:
        '#CheltNetworking from Glos.info - free in-person and Zoom networking for Cheltenham and Gloucestershire businesses. Hosted by Belinda Wilson.',
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: normalizeEventNicheTags(['Networking', 'Local Business']),
    });
    orgId = org.id;
    console.log('Created org', orgId);
  } else {
    console.log('Organiser ok', orgId);
  }
  await assignUniqueOrganiserSlug(sb, orgId, name);
  return orgId;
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
  const regionSlug = resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || '';
  return { venue, addressLine1, city, postcode, location: locationLabel, outcode, lat, lng, regionSlug };
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY' : 'DRY RUN');

  const organiserId = await ensureOrganiser(sb);
  const niches = normalizeEventNicheTags(SPEC.industries);
  const occurrences = [{ date: SPEC.startsAt, endDate: SPEC.endsAt }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: SPEC.titleMatch,
    occurrences,
    apply: APPLY,
  });
  console.log(
    'Event: ' + SPEC.title + ' — missing ' + plan.missing.length + (plan.allDatesExist ? ' (exists)' : '')
  );

  if (!APPLY) {
    if (!plan.allDatesExist) console.log('Would create');
    console.log('Re-run with --apply to write.');
    return;
  }
  if (plan.allDatesExist) {
    console.log('Already present - skipping create');
    return;
  }

  const imageUrl = eventImageDbValue(SPEC.imageUrl);
  const geo = await enrichGeo(SPEC);
  const seriesGroupId = plan.seriesGroupId || resolveSeriesGroupId(null, 1);
  const ev = await createEvent({
    title: SPEC.title,
    groupId: organiserId,
    type: 'Meeting',
    eventFormat: 'In person',
    listingStatus: 'published',
    description: SPEC.description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
    industries: niches,
    seriesGroupId,
    date: SPEC.startsAt,
    endDate: SPEC.endsAt,
  });

  const patch = {
    location_label: geo.location || geo.city,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    image_url: imageUrl,
    photo_url: imageUrl,
    event_type: 'Meeting',
    description: SPEC.description,
    meeting_type: 'In person',
    city: geo.city || SPEC.city,
    checkout_mode: CHECKOUT_LINK_OUT,
    external_booking_url: normalizeExternalBookingUrl(SPEC.bookingUrl),
    external_price_label: normalizeExternalPriceLabel(SPEC.priceLabel),
    ticket_sales_enabled: true,
    airtable_id: SOURCE_ID,
  };
  if (niches.length) patch.industries = niches;
  if (geo.outcode) patch.outcode = geo.outcode;
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;
  if (geo.regionSlug) patch.region_slug = geo.regionSlug;
  if (geo.addressLine1) patch.address = geo.addressLine1;
  if (geo.venue) patch.venue = geo.venue;

  const { error } = await sb.from('events').update(patch).eq('id', ev.id);
  if (error) {
    console.error('Patch failed', error.message);
    process.exit(1);
  }
  console.log('Published', ev.id);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
