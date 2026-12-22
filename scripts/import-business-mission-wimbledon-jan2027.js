#!/usr/bin/env node
/**
 * the business mission Networking Event at 601, Wimbledon Quarter - 5 Jan 2027.
 *
 *   node scripts/import-business-mission-wimbledon-jan2027.js
 *   node scripts/import-business-mission-wimbledon-jan2027.js --apply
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
const SOURCE_ID = 'business-mission-wimbledon:2027-01-05';

const ORG = {
  name: 'the business mission',
  website: 'https://www.thebusinessmission.com/',
  contactEmail: 'info@thebusinessmission.com',
  logoUrl: 'https://www.thebusinessmission.com/wp-content/uploads/2022/06/logo310.png',
  linkedinUrl: 'https://www.linkedin.com/company/thebusinessmission',
  description:
    'the business mission runs relaxed monthly morning networking events in Wimbledon, with open networking, a fireside chat with a guest business owner and Q&A. Founded by Nancy Steidl, business consultant, author and speaker.',
};

const SPEC = {
  title: 'the business mission Networking Event: Fireside Chat with Caroline Murphy',
  titleMatch: 'the business mission Networking Event',
  startsAt: '2027-01-05T10:00:00Z',
  endsAt: '2027-01-05T12:00:00Z',
  venue: '601',
  addressLine1: 'Centre Court Shopping Centre, 4 Queen\u2019s Road',
  city: 'London',
  postcode: 'SW19 8YE',
  priceLabel: 'Free',
  bookingUrl:
    'https://www.eventbrite.co.uk/e/the-business-mission-networking-event-venue-601-4-queens-rd-tickets-2006253554388',
  imageUrl: 'https://cdn.evbuc.com/images/1176689776/261075170436/1/original.20260204-171927',
  industries: ['Networking', 'Local Business', 'Women in Business'],
  description: `the business mission Networking Event - Tuesday 5 January 2027, 10:00am-12:00 noon at 601, Centre Court Shopping Centre, 4 Queen's Road, Wimbledon, London SW19 8YE.

A relaxed, friendly morning to meet other business owners, connect properly and have real conversations that go beyond swapping details. Hosted by Nancy Steidl of the business mission.

10:00am: Open networking. Arrive, grab a drink and ease into the room.
10:40am: Fireside chat with Caroline Murphy, founder of Flourish by Design and Design Lecturer at Griffith College Dublin. Caroline specialises in women's identity, confidence and leadership development, helping women build authentic confidence around imposter syndrome, self-doubt and career transition.
11:00am-11:15am: Q&A.
11:15am-12:00 noon: Back to networking.

Free to attend. Dress code is business professional (no jeans, trainers or baseball caps). Please don't bring your own food or drink; tea, coffee and pastries are available to buy at the venue. Book online to secure your place. Ideal for Wimbledon business networking, south west London morning networking and women in business events.`,
};

async function ensureOrganiser(sb) {
  const { data: existing } = await sb
    .from('organisers')
    .select('id, name, contact_email, email, photo_url, website')
    .or('name.ilike.%business mission%,website.ilike.%thebusinessmission%')
    .limit(5);
  let org = (existing || [])[0] || null;

  if (!APPLY) {
    console.log(org ? 'Org exists: ' + org.id : 'Would create org: ' + ORG.name);
    return org ? org.id : 'dry-run:new';
  }

  if (!org) {
    org = await createGroup({
      ...ORG,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: normalizeEventNicheTags(SPEC.industries),
    });
    console.log('Created org', org.id);
  } else {
    const patch = {};
    if (!(org.contact_email || org.email)) {
      patch.contact_email = ORG.contactEmail;
      patch.email = ORG.contactEmail;
    }
    if (!org.photo_url) patch.photo_url = ORG.logoUrl;
    if (!org.website) patch.website = ORG.website;
    if (Object.keys(patch).length) await sb.from('organisers').update(patch).eq('id', org.id);
    console.log('Organiser ok', org.id);
  }
  await assignUniqueOrganiserSlug(sb, org.id, ORG.name);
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
