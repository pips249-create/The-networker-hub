#!/usr/bin/env node
/**
 * National Landlord Investment Show — 2027 tour Link Outs (free pre-register).
 *
 *   node scripts/import-landlord-investment-show-events.js
 *   node scripts/import-landlord-investment-show-events.js --apply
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
const SOURCE_PREFIX = 'landlord-investment-show';
const TODAY = '2026-12-11';
const PROPERTY = normalizeEventNicheTags(['Property']);

const BOOK = 'https://www.landlordinvestmentshow.co.uk/preregister-2027-shows';
const LOGO =
  'http://static1.squarespace.com/static/5bf8164a0dbda3e7f011c144/t/691dd18bd265e306625b2e3e/1763561867557/LIS+Logo+Established+2013.png?format=1500w';
const HERO =
  'https://images.squarespace-cdn.com/content/v1/5bf8164a0dbda3e7f011c144/1678d2fa-0928-45b5-8a5c-fa6a4483509f/The%2BNumber%2BOne%2BShow%2Bfor%2BProfessional%2BLandlords%2C%2BInvestors%2Band%2BDevelopers.jpg';

const ORG = {
  organiserName: 'National Landlord Investment Show',
  website: 'https://www.landlordinvestmentshow.co.uk/',
  email: 'tracey@landlordinvestmentshow.co.uk',
  logoUrl: LOGO,
  industries: PROPERTY,
  description:
    'The National Landlord Investment Show — the show for professional landlords, investors and developers. Free-to-attend regional exhibitions and seminars nationwide, with education, exhibitors and networking across London, the Midlands, the North and the South West.',
};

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

async function ensureOrganiser(sb) {
  let orgId = null;
  const { data: existing } = await sb
    .from('organisers')
    .select('id, name')
    .ilike('name', ORG.organiserName)
    .limit(8);
  const exact = (existing || []).find(
    (o) => String(o.name || '').toLowerCase() === ORG.organiserName.toLowerCase()
  );
  orgId = (exact || (existing && existing[0]) || {}).id || null;

  if (!APPLY) {
    console.log(orgId ? '  · org exists: ' + orgId : '  · would create: ' + ORG.organiserName);
    return orgId || 'dry-run:new';
  }

  if (!orgId) {
    const org = await createGroup({
      name: ORG.organiserName,
      website: ORG.website,
      description: ORG.description,
      contactEmail: ORG.email,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: PROPERTY,
      logoUrl: ORG.logoUrl,
    });
    orgId = org.id;
    console.log('  · created ' + orgId);
  } else {
    const { error } = await sb
      .from('organisers')
      .update({
        listing_status: 'published',
        website: ORG.website,
        description: ORG.description,
        email: ORG.email,
        contact_email: ORG.email,
        photo_url: ORG.logoUrl,
        industries: PROPERTY,
      })
      .eq('id', orgId);
    if (error) console.warn('  org patch failed', error.message);
    else console.log('  · organiser refreshed');
  }
  await assignUniqueOrganiserSlug(sb, orgId, ORG.organiserName);
  return orgId;
}

function showDesc(spec) {
  return (
    'National Landlord Investment Show — ' +
    spec.regionLabel +
    ' 2027 at ' +
    spec.venue +
    ', ' +
    spec.city +
    (spec.postcode ? ' ' + spec.postcode : '') +
    '.\n\n' +
    'The show for professional landlords, investors and developers: free-to-attend exhibition floors, seminars and education, plus networking with property service providers, lenders, agents and peers. Whether you are scaling a portfolio, exploring development, or catching up on regulation and market insight, the National Landlord Investment Show is built for serious property professionals.\n\n' +
    'Date: ' +
    spec.dayLabel +
    '. Typical show-day programme — check the organiser site for final opening hours and seminar timetable. Pre-register free via https://www.landlordinvestmentshow.co.uk/preregister-2027-shows\n\n' +
    'Looking for a landlord investment show in ' +
    spec.city +
    ', property exhibition networking, or the next National Landlord Investment Show near you? Reserve your free visitor ticket on the official site. Contact: tracey@landlordinvestmentshow.co.uk'
  );
}

const SHOWS = [
  {
    title: 'National Landlord Investment Show London — Old Billingsgate (March 2027)',
    titleMatch: 'Landlord Investment Show London — Old Billingsgate (March',
    day: '2027-03-23',
    dayLabel: 'Tuesday 23 March 2027',
    regionLabel: 'London',
    venue: 'Old Billingsgate',
    city: 'London',
    postcode: 'EC3R 6DX',
    imageUrl:
      'https://images.squarespace-cdn.com/content/v1/5bf8164a0dbda3e7f011c144/1796398825090-D32WZPNN77TXQ0IMSJ44/2027+Show+Date+Buttons+with+images+-+Pre+Register.png',
  },
  {
    title: 'National Landlord Investment Show Southampton — St Mary’s Stadium',
    titleMatch: 'Landlord Investment Show Southampton',
    day: '2027-04-14',
    dayLabel: 'Wednesday 14 April 2027',
    regionLabel: 'Southampton',
    venue: "SFC St Mary's Stadium",
    city: 'Southampton',
    postcode: 'SO14 5FP',
    imageUrl:
      'https://images.squarespace-cdn.com/content/v1/5bf8164a0dbda3e7f011c144/1796398825035-DI51VR0I6IB1OZXVWQ71/2027+Show+Date+Buttons+with+images+-+Pre+Register2.png',
  },
  {
    title: 'National Landlord Investment Show Kent — Mercure Maidstone Great Danes',
    titleMatch: 'Landlord Investment Show Kent',
    day: '2027-04-28',
    dayLabel: 'Wednesday 28 April 2027',
    regionLabel: 'Kent',
    venue: 'Mercure Maidstone Great Danes Hotel',
    city: 'Maidstone',
    postcode: 'ME17 1RE',
    imageUrl:
      'https://images.squarespace-cdn.com/content/v1/5bf8164a0dbda3e7f011c144/1796398826978-DSMDSCG071RF7GJ9RG9H/2027+Show+Date+Buttons+with+images+-+Pre+Register3.png',
  },
  {
    title: 'National Landlord Investment Show Midlands — Cranmore Park, Solihull',
    titleMatch: 'Landlord Investment Show Midlands',
    day: '2027-05-20',
    dayLabel: 'Thursday 20 May 2027',
    regionLabel: 'Midlands',
    venue: 'Cranmore Park Exhibition Centre',
    city: 'Solihull',
    postcode: 'B90 4LF',
    imageUrl:
      'https://images.squarespace-cdn.com/content/v1/5bf8164a0dbda3e7f011c144/1796398827406-8J3VQ8Z427MXVWDM68CC/2027+Show+Date+Buttons+with+images+-+Pre+Register4.png',
  },
  {
    title: 'National Landlord Investment Show Leeds — Royal Armouries',
    titleMatch: 'Landlord Investment Show Leeds',
    day: '2027-06-22',
    dayLabel: 'Tuesday 22 June 2027',
    regionLabel: 'Leeds',
    venue: 'Royal Armouries',
    city: 'Leeds',
    postcode: 'LS10 1LT',
    imageUrl:
      'https://images.squarespace-cdn.com/content/v1/5bf8164a0dbda3e7f011c144/1796398828670-L0FOYYIZ9FIHVB4HN4J3/2027+Show+Date+Buttons+with+images+-+Pre+Register5.png',
  },
  {
    title: 'National Landlord Investment Show North London / Herts — Elstree',
    titleMatch: 'Landlord Investment Show North London',
    day: '2027-07-07',
    dayLabel: 'Wednesday 7 July 2027',
    regionLabel: 'North London / Herts',
    venue: 'DoubleTree by Hilton London Elstree',
    city: 'Elstree',
    postcode: 'WD6 3SB',
    imageUrl:
      'https://images.squarespace-cdn.com/content/v1/5bf8164a0dbda3e7f011c144/1796398829370-INJJCKP3XIBNZIERUXYS/2027+Show+Date+Buttons+with+images+-+Pre+Register6.png',
  },
  {
    title: 'National Landlord Investment Show Bristol & South West — Ashton Gate',
    titleMatch: 'Landlord Investment Show Bristol',
    day: '2027-09-29',
    dayLabel: 'Wednesday 29 September 2027',
    regionLabel: 'Bristol & South West',
    venue: 'BCFC Ashton Gate',
    city: 'Bristol',
    postcode: 'BS3 2EJ',
    imageUrl:
      'https://images.squarespace-cdn.com/content/v1/5bf8164a0dbda3e7f011c144/1796398830388-EWE4D4FJVVLNDNTU7Y2Q/2027+Show+Date+Buttons+with+images+-+Pre+Register7.png',
  },
  {
    title: 'National Landlord Investment Show North West — Concorde, Manchester Airport',
    titleMatch: 'Landlord Investment Show North West',
    day: '2027-10-13',
    dayLabel: 'Wednesday 13 October 2027',
    regionLabel: 'North West',
    venue: 'Concorde Conference Centre',
    city: 'Manchester',
    postcode: 'M90 4WP',
    imageUrl:
      'https://images.squarespace-cdn.com/content/v1/5bf8164a0dbda3e7f011c144/1796398830961-1BSHYQ2APTSFD505XZ2W/2027+Show+Date+Buttons+with+images+-+Pre+Register8.png',
  },
  {
    title: 'National Landlord Investment Show London — Old Billingsgate (October 2027)',
    titleMatch: 'Landlord Investment Show London — Old Billingsgate (October',
    day: '2027-10-27',
    dayLabel: 'Wednesday 27 October 2027',
    regionLabel: 'London',
    venue: 'Old Billingsgate',
    city: 'London',
    postcode: 'EC3R 6DX',
    imageUrl:
      'https://images.squarespace-cdn.com/content/v1/5bf8164a0dbda3e7f011c144/1796398832053-7FZQ8VZVDR79HWH3YXND/2027+Show+Date+Buttons+with+images+-+Pre+Register9.png',
  },
];

async function publishOne(sb, organiserId, spec) {
  if (spec.day < TODAY) {
    console.log('  · skip past: ' + spec.title);
    return;
  }
  const imageUrl = eventImageDbValue(spec.imageUrl) || eventImageDbValue(HERO) || eventImageDbValue(LOGO);
  const description = showDesc(spec);
  const occurrences = [
    {
      date: spec.day + 'T09:30:00',
      endDate: spec.day + 'T16:00:00',
    },
  ];
  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 36),
    occurrences,
    apply: APPLY,
  });
  console.log(
    '  · ' +
      spec.title +
      ' — missing ' +
      plan.missing.length +
      (plan.allDatesExist ? ' (listed)' : '')
  );

  if (plan.allDatesExist) {
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        await applyLinkOut(sb, row.id, BOOK, 'Free — pre-register', sourceId(organiserId, day, spec.title));
        await sb
          .from('events')
          .update({
            image_url: imageUrl,
            photo_url: imageUrl,
            description,
            event_type: 'Exhibition',
            industries: PROPERTY,
          })
          .eq('id', row.id);
      }
    }
    return;
  }

  if (!APPLY) {
    console.log('    would publish × 1');
    return;
  }

  const geo = await enrichGeo(spec);
  const seriesGroupId = plan.seriesGroupId || resolveSeriesGroupId(null, 1);
  const ev = await createEvent({
    title: spec.title,
    groupId: organiserId,
    type: 'Exhibition',
    eventFormat: 'In person',
    listingStatus: 'published',
    description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
    industries: PROPERTY,
    seriesGroupId,
    date: occurrences[0].date,
    endDate: occurrences[0].endDate,
  });

  const day = String(ev.date || ev.starts_at || spec.day).slice(0, 10);
  const patch = {
    location_label: geo.location || geo.city,
    status: 'published',
    approval_status: 'Approved',
    series_group_id: seriesGroupId,
    image_url: imageUrl,
    photo_url: imageUrl,
    event_type: 'Exhibition',
    description,
    meeting_type: 'In person',
    industries: PROPERTY,
  };
  if (geo.city) patch.city = geo.city;
  if (geo.venue) patch.venue = geo.venue;
  if (geo.postcode) patch.postcode = geo.postcode;
  if (geo.outcode) patch.outcode = geo.outcode;
  if (geo.regionSlug) patch.region_slug = geo.regionSlug;
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;
  const { error } = await sb.from('events').update(patch).eq('id', ev.id);
  if (error) console.warn('    patch failed', error.message);
  await applyLinkOut(sb, ev.id, BOOK, 'Free — pre-register', sourceId(organiserId, day, spec.title));
  console.log('    published 1');
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry-run (pass --apply to write)');
  console.log('\n=== National Landlord Investment Show ===');
  const orgId = await ensureOrganiser(sb);
  for (const show of SHOWS) {
    await publishOne(sb, orgId, show);
  }
  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
