#!/usr/bin/env node
/**
 * Global Woman Events calendar → International link-outs + UK Link Out listings.
 *
 * Source: https://globalwomanevents.com/events
 *
 * Usage:
 *   node scripts/import-global-woman-events.js
 *   node scripts/import-global-woman-events.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
const { createGroup } = require('../api/_lib/supabase-organiser');
const { createEvent, resolveSeriesGroupId } = require('../api/_lib/supabase-organiser-events');
const { deriveLocationFields, resolveRegionSlug, parseOutcode } = require('../api/_lib/uk-outcode');
const { geocodeUkPostcode } = require('../api/_lib/postcode-geocode');
const { eventImageDbValue } = require('../api/_lib/event-image');
const {
  CHECKOUT_LINK_OUT,
  normalizeExternalBookingUrl,
  normalizeExternalPriceLabel,
} = require('../api/_lib/connected-booking-util');
const { createAdminInternationalEventListing } = require('../api/_lib/international-event-listings');
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'gwe-cal';
const CALENDAR_URL = 'https://globalwomanevents.com/events';
const ORGANISER_SITE = 'https://globalwomanevents.com/';
const BLURB =
  'Global Woman Club mastermind and networking for women founders, entrepreneurs and business owners. First-time guests are welcome — book via Global Woman Events.';

const MANCHESTER_ORG_ID = 'a71653c6-1e27-4ac2-a6ab-a31e99ece2b4';

/** Non-UK calendar rows → International browse. */
const INTL_EVENTS = [
  {
    title: 'Global Woman Club Los Angeles - Mastermind & Networking',
    startsOn: '2026-12-11',
    startsAtLocal: '09:00',
    endsOn: '2026-12-11',
    city: 'Los Angeles',
    countryCode: 'US',
    countryName: 'United States',
    externalUrl: 'https://globalwomanevents.com/club/3076',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/692850611c534.png',
  },
  {
    title: 'Global Woman Brussels - Mastermind and Networking',
    startsOn: '2026-12-11',
    startsAtLocal: '09:30',
    endsOn: '2026-12-11',
    city: 'Brussels',
    countryCode: 'BE',
    countryName: 'Belgium',
    externalUrl: 'https://globalwomanevents.com/club/4300',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/7XJ1EqDxdzzA6FTXJUgGrQzv1EN5uGwuI7hfzoBR.jpg',
  },
  {
    title: 'Global Woman Stockholm - Mastermind & Networking',
    startsOn: '2026-12-12',
    startsAtLocal: '10:00',
    endsOn: '2026-12-12',
    city: 'Stockholm',
    countryCode: 'SE',
    countryName: 'Sweden',
    externalUrl: 'https://globalwomanevents.com/club/3656',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/dKYzaoMnNdwXX9aJttjRw9A79M723Pr6xQQ5JIil.jpg',
  },
  {
    title: 'Global Woman Düsseldorf - Christmas Edition',
    startsOn: '2026-12-12',
    startsAtLocal: '12:00',
    endsOn: '2026-12-12',
    city: 'Düsseldorf',
    countryCode: 'DE',
    countryName: 'Germany',
    externalUrl: 'https://globalwomanevents.com/club/4370',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/LpMaICwwf03QlfoQe07PCdswakREqjfd7gDf7n5z.png',
  },
  {
    title: 'Global Woman Toronto - Networking',
    startsOn: '2026-12-14',
    startsAtLocal: '18:00',
    endsOn: '2026-12-14',
    city: 'Toronto',
    countryCode: 'CA',
    countryName: 'Canada',
    externalUrl: 'https://globalwomanevents.com/club/4386',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/ENzqkVfUdTna7YsbUWPQUttGqGHDwH0LH4Df4B62.jpg',
  },
  {
    title: 'Global Woman North Carolina - Mastermind & Networking',
    startsOn: '2026-12-19',
    startsAtLocal: '08:30',
    endsOn: '2026-12-19',
    city: 'North Carolina',
    countryCode: 'US',
    countryName: 'United States',
    externalUrl: 'https://globalwomanevents.com/club/4369',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/dripSCOjWzEm8KMUBEqiuuFwFIOyxMMXD4mMyH6c.jpg',
  },
  {
    title: 'Global Woman Cyprus - Mastermind & Networking in Limassol',
    startsOn: '2026-12-19',
    startsAtLocal: '10:30',
    endsOn: '2026-12-19',
    city: 'Limassol',
    countryCode: 'CY',
    countryName: 'Cyprus',
    externalUrl: 'https://globalwomanevents.com/club/3212',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/696df2359f76b.jpg',
  },
  {
    title: 'Global Woman Club Paris - Mastermind & Networking',
    startsOn: '2027-01-14',
    startsAtLocal: '08:30',
    endsOn: '2027-01-14',
    city: 'Paris',
    countryCode: 'FR',
    countryName: 'France',
    externalUrl: 'https://globalwomanevents.com/club/4374',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/OaLxpijnDD2ymy50ZAUqgZVlmVYYfSPsgxL8fD1i.jpg',
  },
  {
    title: 'Global Woman Cyprus - Mastermind & Networking in Limassol',
    startsOn: '2027-01-16',
    startsAtLocal: '10:30',
    endsOn: '2027-01-16',
    city: 'Limassol',
    countryCode: 'CY',
    countryName: 'Cyprus',
    externalUrl: 'https://globalwomanevents.com/club/4286',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/KKhrc9th8rBC88oCxfK7XwLSjxV5Oo8ZtVxqrS7g.jpg',
  },
  {
    title: 'Global Woman Brussels - Mastermind and Networking',
    startsOn: '2027-01-23',
    startsAtLocal: '09:30',
    endsOn: '2027-01-23',
    city: 'Brussels',
    countryCode: 'BE',
    countryName: 'Belgium',
    externalUrl: 'https://globalwomanevents.com/club/4301',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/q4mNTiVgbwe7Mk2dc6pfmGb0YQ4usIt5ibHpLWKu.jpg',
  },
  {
    title: 'Global Woman Orange County - Networking & Mastermind',
    startsOn: '2027-01-30',
    startsAtLocal: '09:45',
    endsOn: '2027-01-30',
    city: 'Orange County',
    countryCode: 'US',
    countryName: 'United States',
    externalUrl: 'https://globalwomanevents.com/club/4340',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/Iq64eqYpaUzfveYYcHM8Bw20IwexYwlrd0QElGHl.png',
  },
  {
    title: 'SPECIAL EDITION Mastermind & Networking in Limassol with Mirela Sula',
    startsOn: '2027-02-26',
    startsAtLocal: '10:30',
    endsOn: '2027-02-26',
    city: 'Limassol',
    countryCode: 'CY',
    countryName: 'Cyprus',
    externalUrl: 'https://globalwomanevents.com/club/4287',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/dJlaZZevL2fD0cfvD0UAG7JkUS5zTEDyjZvG06us.jpg',
  },
  {
    title: 'Global Woman Orange County - Networking & Mastermind',
    startsOn: '2027-02-27',
    startsAtLocal: '09:45',
    endsOn: '2027-02-27',
    city: 'Orange County',
    countryCode: 'US',
    countryName: 'United States',
    externalUrl: 'https://globalwomanevents.com/club/4341',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/Z68gLaOc4Yeo49t8Vd8kvb4EZ0t5GSVGR0m7q4xN.png',
  },
  {
    title: 'Global Woman Cyprus - Mastermind & Networking in Limassol',
    startsOn: '2027-03-20',
    startsAtLocal: '10:30',
    endsOn: '2027-03-20',
    city: 'Limassol',
    countryCode: 'CY',
    countryName: 'Cyprus',
    externalUrl: 'https://globalwomanevents.com/club/4288',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/hwEVu3EWITszgkViX4zjLSZa90WTuFNLiH2b3xkk.jpg',
  },
  {
    title: 'Global Woman Orange County - Networking & Mastermind',
    startsOn: '2027-03-27',
    startsAtLocal: '09:45',
    endsOn: '2027-03-27',
    city: 'Orange County',
    countryCode: 'US',
    countryName: 'United States',
    externalUrl: 'https://globalwomanevents.com/club/4342',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/qdmQm45SYCh3ro8actpp0B1MNuOaTsPGPPdesDYQ.png',
  },
  {
    title: 'Global Woman Cyprus - Mastermind & Networking in Limassol',
    startsOn: '2027-04-17',
    startsAtLocal: '10:30',
    endsOn: '2027-04-17',
    city: 'Limassol',
    countryCode: 'CY',
    countryName: 'Cyprus',
    externalUrl: 'https://globalwomanevents.com/club/4289',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/uISxM3CFQn2lXLGoAIPRoYXHP5YtJJNyK7RmUkcN.jpg',
  },
];

/** UK calendar rows → Networker UK Link Out. */
const UK_EVENTS = [
  {
    organiserKey: 'london',
    title: 'Global Woman Club London - End of Year Mastermind & Celebration',
    titleMatch: 'Global Woman Club London',
    date: '2026-12-13T16:00:00',
    endDate: '2026-12-13T21:00:00',
    venue: 'Richmond Hill Hotel',
    addressLine1: '144-150 Richmond Hill',
    city: 'Richmond',
    postcode: 'TW10 6RW',
    locationLabel: 'Richmond Hill Hotel, 144-150 Richmond Hill, Richmond, Surrey TW10 6RW',
    bookingUrl: 'https://globalwomanevents.com/club/4307',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/xHNVUDniFlwph1j7iDPh0SR153f04DUzaTVgyK68.png',
  },
  {
    organiserKey: 'wimbledon',
    title: 'Global Woman Wimbledon - Mastermind & Networking',
    titleMatch: 'Global Woman Wimbledon',
    date: '2027-01-15T09:00:00',
    endDate: '2027-01-15T14:00:00',
    venue: 'The Dog & Fox',
    addressLine1: '24 High Street, Wimbledon Village',
    city: 'London',
    postcode: 'SW19 5EA',
    locationLabel: 'The Dog & Fox, 24 High Street, Wimbledon Village, London SW19 5EA',
    bookingUrl: 'https://globalwomanevents.com/club/4324',
    imageUrl:
      'https://globalwomanlobby.s3.amazonaws.com/user_content/event_images/QIxjRW5C7Qsa0O0JFPzlV2bj7p3BHh2vyUVIfkV5.png',
  },
];

const UK_ORG_SPECS = {
  london: {
    name: 'Global Woman Club - London',
    website: 'https://globalwomanevents.com/london',
    description:
      'Global Woman Club London runs B2B mastermind and networking events for women founders, entrepreneurs and business owners.',
  },
  wimbledon: {
    name: 'Global Woman Club - Wimbledon',
    website: 'https://globalwomanevents.com/club/4324',
    description:
      'Global Woman Club Wimbledon runs mastermind and networking events for women founders, entrepreneurs and business owners.',
  },
};

function cleanImage(url) {
  const v = eventImageDbValue(url);
  if (!v) return null;
  return v.split('?')[0];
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
    const geo = await geocodeUkPostcode(postcode);
    if (geo) {
      if (geo.latitude != null) lat = geo.latitude;
      if (geo.longitude != null) lng = geo.longitude;
      if (!city && geo.city) city = geo.city;
    }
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

async function ensureUkOrganisers(sb) {
  const { data: ref, error } = await sb
    .from('organisers')
    .select('organiser_account_id,supabase_user_id,email,contact_email,photo_url')
    .eq('id', MANCHESTER_ORG_ID)
    .single();
  if (error) throw new Error(error.message);

  const byKey = {};
  for (const [key, spec] of Object.entries(UK_ORG_SPECS)) {
    const { data: existing } = await sb
      .from('organisers')
      .select('id,name,website,listing_status')
      .ilike('name', spec.name)
      .maybeSingle();

    if (existing && existing.id) {
      byKey[key] = existing.id;
      if (APPLY) {
        const patch = {
          website: spec.website,
          listing_status: 'published',
          organiser_account_id: ref.organiser_account_id,
          supabase_user_id: ref.supabase_user_id,
        };
        await sb.from('organisers').update(patch).eq('id', existing.id);
      }
      console.log('  · UK organiser ' + spec.name + ' (' + existing.id + ')');
      continue;
    }

    if (!APPLY) {
      console.log('  · would create UK organiser ' + spec.name);
      byKey[key] = null;
      continue;
    }

    const created = await createGroup({
      name: spec.name,
      website: spec.website,
      description: spec.description,
      contactEmail: ref.contact_email || ref.email,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      organiserAccountId: ref.organiser_account_id,
      userId: ref.supabase_user_id,
    });
    await sb
      .from('organisers')
      .update({
        photo_url:
          ref.photo_url ||
          'https://www.google.com/s2/favicons?domain=globalwomanevents.com&sz=128',
        organiser_account_id: ref.organiser_account_id,
        supabase_user_id: ref.supabase_user_id,
        email: ref.email,
        contact_email: ref.contact_email || ref.email,
      })
      .eq('id', created.id);
    byKey[key] = created.id;
    console.log('  · created UK organiser ' + spec.name + ' (' + created.id + ')');
  }
  return byKey;
}

async function applyLinkOut(sb, eventId, spec) {
  const url = normalizeExternalBookingUrl(spec.bookingUrl);
  const priceLabel = normalizeExternalPriceLabel(spec.priceLabel || '');
  const patch = {
    checkout_mode: CHECKOUT_LINK_OUT,
    external_booking_url: url,
    ticket_sales_enabled: true,
  };
  if (priceLabel) patch.external_price_label = priceLabel;
  const { error } = await sb.from('events').update(patch).eq('id', eventId);
  if (error) console.warn('    Link Out failed', eventId, error.message);
}

async function publishUkEvent(sb, spec) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip UK (no image): ' + spec.title);
    return;
  }
  if (!spec.organiserId) {
    console.log('  · skip UK (no organiser yet): ' + spec.title);
    return;
  }

  const day = String(spec.date).slice(0, 10);
  const sourceId =
    SOURCE_PREFIX +
    ':uk:' +
    String(spec.organiserId).slice(0, 8) +
    ':' +
    day +
    ':' +
    String(spec.title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40);

  const plan = await planSeriesDateUpsert(sb, {
    organiserId: spec.organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences: [{ date: spec.date, endDate: spec.endDate || spec.date }],
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log('  · skip UK (already listed): ' + spec.title + ' (' + day + ')');
    if (APPLY && plan.existingRows[0]) {
      await applyLinkOut(sb, plan.existingRows[0].id, spec);
      await sb
        .from('events')
        .update({ image_url: eventImageDbValue(imageUrl) })
        .eq('id', plan.existingRows[0].id);
    }
    return;
  }

  if (!APPLY) {
    console.log('  · would publish UK: ' + spec.title + ' | ' + String(spec.date).slice(0, 16));
    return;
  }

  const geo = await enrichGeo(spec);
  const seriesGroupId =
    plan.seriesGroupId || resolveSeriesGroupId(null, 1 + plan.existingRows.length);
  const ev = await createEvent({
    title: spec.title,
    groupId: spec.organiserId,
    type: 'Networking',
    eventFormat: 'In person',
    listingStatus: 'published',
    description: BLURB,
    venue: geo.venue,
    addressLine1: geo.addressLine1,
    city: geo.city,
    postcode: geo.postcode,
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
    seriesGroupId,
    date: spec.date,
    endDate: spec.endDate || spec.date,
  });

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
    airtable_id: sourceId,
    image_url: eventImageDbValue(imageUrl),
    photo_url: eventImageDbValue(imageUrl),
  };
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;
  await sb.from('events').update(patch).eq('id', ev.id);
  await applyLinkOut(sb, ev.id, spec);
  console.log('  · published UK: ' + spec.title + ' (' + day + ')');
}

async function importIntl(sb) {
  console.log('\nInternational (' + INTL_EVENTS.length + ')');
  const urls = INTL_EVENTS.map((e) => e.externalUrl);
  const { data: existing } = await sb
    .from('international_event_listings')
    .select('id,external_url,starts_on,title,status')
    .in('external_url', urls);
  const byUrl = new Map((existing || []).map((r) => [String(r.external_url || ''), r]));

  for (const spec of INTL_EVENTS) {
    const hit = byUrl.get(spec.externalUrl);
    if (hit) {
      console.log('  · skip intl (exists): ' + spec.title + ' (' + spec.startsOn + ')');
      continue;
    }
    if (!APPLY) {
      console.log(
        '  · would add intl: ' +
          spec.title +
          ' | ' +
          spec.city +
          ', ' +
          spec.countryCode +
          ' | ' +
          spec.startsOn +
          ' ' +
          spec.startsAtLocal
      );
      continue;
    }
    const result = await createAdminInternationalEventListing(
      {
        title: spec.title,
        startsOn: spec.startsOn,
        endsOn: spec.endsOn || spec.startsOn,
        startsAtLocal: spec.startsAtLocal,
        city: spec.city,
        countryCode: spec.countryCode,
        countryName: spec.countryName,
        organiserName: 'Global Woman Club',
        organiserWebsite: ORGANISER_SITE,
        description: BLURB,
        externalUrl: spec.externalUrl,
        imageUrl: spec.imageUrl,
        status: 'approved',
        email: 'hello@globalwomanclub.com',
        contactName: 'Global Woman Club',
      },
      { email: 'admin@import' }
    );
    if (!result.ok) {
      console.warn('  · intl failed: ' + spec.title + ' — ' + (result.message || result.error));
      continue;
    }
    console.log('  · published intl: ' + spec.title + ' (' + spec.startsOn + ')');
  }
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');
  console.log('Source: ' + CALENDAR_URL);

  console.log('\nUK organisers');
  const orgIds = await ensureUkOrganisers(sb);

  console.log('\nUK events (' + UK_EVENTS.length + ')');
  for (const spec of UK_EVENTS) {
    await publishUkEvent(sb, {
      ...spec,
      organiserId: orgIds[spec.organiserKey],
      priceLabel: '',
    });
  }

  await importIntl(sb);
  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
