#!/usr/bin/env node
/**
 * Wave 2: Creative Cardiff, Essex Business Forum, Edinburgh Connections,
 * Edinburgh Businesswoman's Club.
 *
 * Usage:
 *   node scripts/import-c-e-organisers-wave2-events.js
 *   node scripts/import-c-e-organisers-wave2-events.js --apply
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
const SOURCE_PREFIX = 'c-e-wave2';

const ORGS = {
  creativeCardiff: '5f15e11c-55ab-4d18-bf4d-467680e1666e',
  essexForum: 'ac5c87fb-30cc-4be7-b1f8-00954f6011b2',
  edinburghConnections: '583b4295-09ee-44e3-a399-24f6d53e07ca',
  edinburghBwc: '4f2568ef-bbbb-4106-905e-dcd50cdd2e56',
};

const CC_IMG = 'https://creativecardiff.org.uk/sites/default/files/styles/large/public/default_images/cc-default.png';
const EBF_IMG = 'https://www.essexbusinessforum.com/wp-content/uploads/essex-business-forum-logo.png';
const EC_IMG = 'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F348041559%2F2978375704%2F1%2Foriginal.20220905-082534?w=600&auto=format%2Ccompress&q=75';
const EBC_IMG = 'https://www.edinburghbusinesswomensclub.co.uk/images/logo.png';

/** @type {Array<Record<string, string>>} */
const EVENTS = [
  // —— Creative Cardiff ——
  {
    organiserKey: 'creativeCardiff',
    title: 'Creative Cardiff Festive Party',
    titleMatch: 'Creative Cardiff Festive Party',
    eventType: 'Meeting',
    date: '2026-12-10T18:30:00',
    endDate: '2026-12-10T22:00:00',
    venue: 'The Canopi',
    addressLine1: '59-61 Tudor Street',
    city: 'Cardiff',
    postcode: 'CF11 6AD',
    description:
      "Creative Cardiff's festive end-of-year party for creative freelancers and small creative businesses — live music, dancing, performances and celebration. Free registration via Eventbrite.",
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/creative-cardiff-festive-party-parti-nadolig-caerdydd-creadigol-tickets-2004284348440',
    imageUrl: CC_IMG,
    sourceId: `${SOURCE_PREFIX}:cc-festive:2026-12-10`,
  },
  {
    organiserKey: 'creativeCardiff',
    title: 'Disability Arts Cymru Networking Pop-up',
    titleMatch: 'Disability Arts Cymru Networking',
    eventType: 'Meeting',
    date: '2026-12-09T14:00:00',
    endDate: '2026-12-09T16:00:00',
    venue: 'See Creative Cardiff events page',
    city: 'Cardiff',
    postcode: 'CF24 4HQ',
    description:
      'Disability Arts Cymru networking pop-up listed via Creative Cardiff. Confirm venue and booking on the Creative Cardiff events page.',
    priceLabel: 'Free',
    bookingUrl: 'https://www.creativecardiff.org.uk/events',
    imageUrl: CC_IMG,
    sourceId: `${SOURCE_PREFIX}:cc-dac:2026-12-09`,
  },

  // —— Essex Business Forum (alternate Thursdays after 4 Dec) ——
  ...['2026-12-11', '2026-12-18', '2027-01-08', '2027-01-15', '2027-01-22', '2027-01-29', '2027-02-05', '2027-02-12'].map(
    (d) => ({
      organiserKey: 'essexForum',
      title: 'Essex Business Forum – Weekly Networking Breakfast, Brentwood',
      titleMatch: 'Essex Business Forum – Weekly Networking Breakfast',
      eventType: 'Meeting',
      date: `${d}T06:30:00`,
      endDate: `${d}T08:30:00`,
      venue: 'The Barnyard Café',
      addressLine1: 'Calcott Hall Farm, Ongar Road',
      city: 'Brentwood',
      postcode: 'CM15 9HS',
      description:
        'Essex Business Forum structured weekly breakfast networking (education slot, 60-second intros, 10-minute spotlight, referrals). One member per profession. First visit free with no obligation. Arrive by 6:25am.',
      priceLabel: 'Free first visit',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/essex-business-forum-weekly-networking-breakfast-brentwood-tickets-2004472486165',
      imageUrl: EBF_IMG,
      sourceId: `${SOURCE_PREFIX}:ebf:${d}`,
    })
  ),

  // —— Edinburgh Connections ——
  {
    organiserKey: 'edinburghConnections',
    title: 'Edinburgh Connections Christmas Networking Drinks 2026',
    titleMatch: 'Edinburgh Connections Christmas Networking Drinks',
    eventType: 'Meeting',
    date: '2026-12-17T17:00:00',
    endDate: '2026-12-17T20:00:00',
    venue: 'The Alchemist George Street',
    addressLine1: 'George Street',
    city: 'Edinburgh',
    postcode: 'EH2 2LR',
    description:
      'Edinburgh Connections Christmas networking drinks at The Alchemist, George Street. Book via Eventbrite.',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/edinburgh-connections-christmas-networking-drinks-2026-tickets-1996800128938',
    imageUrl: EC_IMG,
    sourceId: `${SOURCE_PREFIX}:ec-xmas:2026-12-17`,
  },
  {
    organiserKey: 'edinburghConnections',
    title: 'Edinburgh Effective Networking Skills Masterclass',
    titleMatch: 'Edinburgh Effective Networking Skills Masterclass',
    eventType: 'Masterclass',
    date: '2027-02-02T09:15:00',
    endDate: '2027-02-02T12:00:00',
    venue: 'Chaophraya Thai Restaurant',
    city: 'Edinburgh',
    postcode: 'EH2 2PA',
    description:
      'Edinburgh Connections masterclass on effective networking skills at Chaophraya. Book via Eventbrite.',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/edinburgh-effective-networking-skills-masterclass-tickets-2005259734847',
    imageUrl: EC_IMG,
    sourceId: `${SOURCE_PREFIX}:ec-masterclass:2027-02-02`,
  },
  {
    organiserKey: 'edinburghConnections',
    title: 'Coffee Connections Edinburgh',
    titleMatch: 'Coffee Connections Edinburgh',
    eventType: 'Meeting',
    date: '2027-03-10T09:30:00',
    endDate: '2027-03-10T11:00:00',
    venue: 'The Alchemist George Street',
    addressLine1: 'George Street',
    city: 'Edinburgh',
    postcode: 'EH2 2LR',
    description:
      'Edinburgh Connections Coffee Connections morning networking at The Alchemist. Book via Eventbrite.',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/coffee-connections-edinburgh-10032027-tickets-2005769158547',
    imageUrl: EC_IMG,
    sourceId: `${SOURCE_PREFIX}:ec-coffee:2027-03-10`,
  },
  {
    organiserKey: 'edinburghConnections',
    title: 'Breakfast Connections Edinburgh',
    titleMatch: 'Breakfast Connections Edinburgh',
    eventType: 'Meeting',
    date: '2027-02-23T09:00:00',
    endDate: '2027-02-23T11:00:00',
    venue: 'See Eventbrite',
    city: 'Edinburgh',
    postcode: 'EH2 2LR',
    description:
      'Edinburgh Connections Breakfast Connections. Book via Eventbrite.',
    priceLabel: 'Free',
    bookingUrl:
      'https://www.eventbrite.co.uk/e/breakfast-connections-edinburgh-23022027-tickets-2005768012118',
    imageUrl: EC_IMG,
    sourceId: `${SOURCE_PREFIX}:ec-breakfast:2027-02-23`,
  },

  // —— Edinburgh Businesswoman's Club (First Friday; skip 1 Jan NYD) ——
  ...[
    ['2027-02-05', 'February'],
    ['2027-03-05', 'March'],
    ['2027-04-02', 'April'],
  ].map(([d, label]) => ({
    organiserKey: 'edinburghBwc',
    title: `EBC First Friday Networking – ${label}`,
    titleMatch: 'EBC First Friday Networking',
    eventType: 'Meeting',
    date: `${d}T10:00:00`,
    endDate: `${d}T12:00:00`,
    venue: 'Hotel Indigo',
    addressLine1: '20 Princes Street',
    city: 'Edinburgh',
    postcode: 'EH2 2AN',
    description:
      'Edinburgh Businesswomen\'s Club First Friday networking at Hotel Indigo, Princes Street (10am–12 noon). Non-members welcome for up to two First Fridays before joining. Book via the EBC site / members area.',
    priceLabel: 'Guest visit / members',
    bookingUrl: 'https://www.edinburghbusinesswomensclub.co.uk/events.html',
    imageUrl: EBC_IMG,
    sourceId: `${SOURCE_PREFIX}:ebc-friday:${d}`,
  })),

];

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
  const organiserId = ORGS[spec.organiserKey];
  if (!organiserId) throw new Error('Unknown organiserKey ' + spec.organiserKey);

  const occurrences = [{ date: spec.date, endDate: spec.endDate || spec.date }];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log(`  · skip (already listed): ${spec.title} (${String(spec.date).slice(0, 10)})`);
    if (APPLY && plan.existingRows[0]) await applyLinkOut(sb, plan.existingRows[0].id, spec);
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec);
  const description = [spec.description, 'Book / details: ' + spec.bookingUrl].filter(Boolean).join('\n\n');
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: 'In person',
    listingStatus: 'published',
    description,
    venue: geo.venue,
    addressLine1: geo.addressLine1,
    city: geo.city,
    postcode: geo.postcode,
    attendanceMode: 'tickets',
  };
  if (spec.imageUrl) base.photoUrl = spec.imageUrl;

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      `  · would ${plan.isNewSeries ? 'publish' : 'add dates'}: [${spec.organiserKey}] ${spec.title} | ${spec.date} | ${spec.priceLabel}`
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
    region_slug: geo.regionSlug || null,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    airtable_id: spec.sourceId,
  };
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;
  if (spec.imageUrl) patch.image_url = eventImageDbValue(spec.imageUrl);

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

  const orgIds = [...new Set(EVENTS.map((e) => ORGS[e.organiserKey]))];
  const { data: orgs, error } = await sb
    .from('organisers')
    .select('id, name, listing_status')
    .in('id', orgIds);
  if (error) throw new Error(error.message);
  const byId = new Map((orgs || []).map((o) => [o.id, o]));
  for (const id of orgIds) {
    const org = byId.get(id);
    if (!org) {
      console.error('Organiser not found', id);
      process.exit(1);
    }
    console.log(`  · ${org.name} (${org.listing_status})`);
  }

  console.log(`\nWave 2: ${EVENTS.length} events.\n`);
  for (const spec of EVENTS) {
    await publishOne(sb, spec);
  }
  console.log(APPLY ? 'Done.' : 'Re-run with --apply to write.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
