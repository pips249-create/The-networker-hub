#!/usr/bin/env node
/**
 * FRESH Live Business Club at The Old Horse, Leicester - 28 Jan 2027.
 *
 *   node scripts/import-fresh-live-leicester-jan2027.js
 *   node scripts/import-fresh-live-leicester-jan2027.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });
dotenv.config({ path: path.join(root, '.env.local') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { createEvent, resolveSeriesGroupId } = require('../api/_lib/supabase-organiser-events');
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
const SOURCE_ID = 'fresh-live-leicester:2027-01-28';

const ORG_ID = 'e35ca658-2379-4dae-8b87-39fcb13f2cc9';
const ORG_NAME = 'FRESH Business Networking';

const SPEC = {
  title: 'FRESH Live Business Club at The Old Horse, Leicester',
  titleMatch: 'FRESH Live Business',
  startsAt: '2027-01-28T12:00:00Z',
  endsAt: '2027-01-28T14:30:00Z',
  venue: 'The Old Horse',
  addressLine1: 'London Road',
  city: 'Leicester',
  postcode: 'LE2 1NE',
  priceLabel: 'From \u00a336.65',
  bookingUrl:
    'https://www.eventbrite.co.uk/e/fresh-live-business-networking-business-club-the-old-horse-london-road-tickets-2006488974536',
  imageUrl: 'https://cdn.evbuc.com/images/1199609764/267011630794/1/original.20261211-100710',
  industries: ['Networking', 'Local Business'],
  description: `FRESH Live Business Club - Thursday 28 January 2027, 12:00pm-2:30pm at The Old Horse, London Road, Leicester LE2 1NE.

The first FRESH Live Business Club of 2027, and a new venue for the Leicestershire business community. A relaxed afternoon of good food, great conversations and fresh business connections, whether you want to meet new people, catch up with familiar faces or raise awareness of your business.

FRESH networking is relaxed, informal and fresh: no forced guests and no forced referrals, just genuine conversations with like-minded business owners and professionals across Leicester and Leicestershire. Book online to secure your place. Ideal for Leicester business networking, Leicestershire business lunches and a fresh start to 2027.`,
};

async function ensureOrganiser(sb) {
  const { data: org } = await sb.from('organisers').select('id,name').eq('id', ORG_ID).maybeSingle();
  if (!org) throw new Error('FRESH organiser not found');
  console.log('Organiser ok', org.id, org.name);
  return org.id;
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
    'Event: ' + SPEC.title + ' - missing ' + plan.missing.length + (plan.allDatesExist ? ' (exists)' : '')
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
  console.log('Published', ev.id, geo.regionSlug || '');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
