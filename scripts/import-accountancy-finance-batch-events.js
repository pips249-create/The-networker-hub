#!/usr/bin/env node
/**
 * Accountancy & finance Link Outs (Finance & Legal niche):
 * Accountex London, FAB.UK show, Alternative Accountancy Management,
 * University of Birmingham Alternative Accounts Europe Conference.
 *
 *   node scripts/import-accountancy-finance-batch-events.js
 *   node scripts/import-accountancy-finance-batch-events.js --apply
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
const SOURCE_PREFIX = 'acct-finance-batch';
const TODAY = '2026-12-11';
const FINANCE = normalizeEventNicheTags(['Finance & Legal']);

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

async function ensureOrganiser(sb, block) {
  let orgId = block.organiserId || null;
  if (!orgId) {
    const { data: existing } = await sb
      .from('organisers')
      .select('id, name')
      .ilike('name', block.organiserName)
      .limit(8);
    const exact = (existing || []).find(
      (o) => String(o.name || '').toLowerCase() === block.organiserName.toLowerCase()
    );
    orgId = (exact || (existing && existing[0]) || {}).id || null;
  }

  if (!APPLY) {
    console.log(orgId ? '  · org exists: ' + orgId : '  · would create: ' + block.organiserName);
    return orgId || 'dry-run:new';
  }

  if (!orgId) {
    const org = await createGroup({
      name: block.organiserName,
      website: block.website || null,
      description: block.description || null,
      contactEmail: block.email || null,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: FINANCE,
      logoUrl: block.logoUrl || null,
    });
    orgId = org.id;
    console.log('  · created ' + orgId);
  } else {
    const patch = {
      listing_status: 'published',
      website: block.website || null,
      description: block.description || null,
      industries: FINANCE,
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
  await assignUniqueOrganiserSlug(sb, orgId, block.organiserName);
  return orgId;
}

async function publishOne(sb, organiserId, spec) {
  if (spec.day < TODAY) {
    console.log('  · skip past: ' + spec.title);
    return;
  }
  const imageUrl = eventImageDbValue(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return;
  }
  const endDay = spec.endDay || spec.day;
  const occurrences = [
    {
      date: spec.day + 'T' + (spec.start || '09:00:00'),
      endDate: endDay + 'T' + (spec.end || '17:00:00'),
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
            image_url: imageUrl,
            photo_url: imageUrl,
            description: spec.description,
            event_type: spec.eventType || 'Exhibition',
            industries: FINANCE,
            ends_at: endDay + 'T' + (spec.end || '17:00:00'),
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
    type: spec.eventType || 'Exhibition',
    eventFormat: 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
    industries: FINANCE,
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
    event_type: spec.eventType || 'Exhibition',
    description: spec.description,
    meeting_type: 'In person',
    industries: FINANCE,
  };
  if (geo.city) patch.city = geo.city;
  if (geo.venue) patch.venue = geo.venue;
  if (geo.addressLine1) patch.address = geo.addressLine1;
  if (geo.postcode) patch.postcode = geo.postcode;
  if (geo.outcode) patch.outcode = geo.outcode;
  if (geo.regionSlug) patch.region_slug = geo.regionSlug;
  if (geo.lat != null) patch.latitude = geo.lat;
  if (geo.lng != null) patch.longitude = geo.lng;
  const { error } = await sb.from('events').update(patch).eq('id', ev.id);
  if (error) console.warn('    patch failed', error.message);
  await applyLinkOut(
    sb,
    ev.id,
    spec.bookingUrl,
    spec.priceLabel,
    sourceId(organiserId, day, spec.title)
  );
  console.log('    published 1');
}

async function refreshFab(sb) {
  const fabId = 'fc7a3f3e-0318-48c3-9c6b-bb6064232c52';
  console.log('\n=== FAB.UK (existing) ===');
  await ensureOrganiser(sb, {
    organiserId: fabId,
    organiserName: 'FAB.UK',
    website: 'https://www.fab.uk/',
    email: 'hello@fab.uk',
    logoUrl:
      'https://cdn.asp.events/CLIENT_Sift_F95C3E53_D70F_DAE6_EAFC2F48F456A450/sites/FAB-2027/media/branding/FAB_FABUK-Logo_Light-3-.png',
    description:
      'FAB — the Finance, Accounting & Bookkeeping Show. The transformation event for accountancy, finance and bookkeeping leaders at the NEC Birmingham.',
  });

  const fabDesc =
    'FAB 2027 | Finance, Accounting & Bookkeeping Show — Wednesday 10–Thursday 11 March 2027 at the NEC Birmingham (B40 1NT).\n\n' +
    'The transformation event for decision-makers in accounting and finance: two days of real conversations, practical ideas and people worth meeting. From AI and automation to evolving client expectations, thousands of finance professionals connect, learn and discover smarter ways of working.\n\n' +
    'Expect expert-led sessions, Connected Buyer Meetings, roundtable debates, AccountingWEB AI Labs with Sage, and opportunities to meet solution providers and peers across practice, mid-tier and finance leadership.\n\n' +
    'Free to attend. Register via https://www.fab.uk/register\n\n' +
    'Ideal if you are searching for an accountancy show at the NEC, a finance and bookkeeping exhibition in Birmingham, or CPD-style learning and networking for accountants, bookkeepers, CFOs and practice owners.';

  const keepId = '16e78bb5-00f6-4ae0-990f-f15c2e65b935';
  if (APPLY) {
    await applyLinkOut(sb, keepId, 'https://www.fab.uk/register', 'Free', sourceId(fabId, '2027-03-10', 'FAB 2027'));
    await sb
      .from('events')
      .update({
        title: 'FAB 2027 | Finance, Accounting & Bookkeeping Show',
        description: fabDesc,
        industries: FINANCE,
        event_type: 'Exhibition',
        venue: 'NEC Birmingham',
        city: 'Birmingham',
        postcode: 'B40 1NT',
        external_price_label: normalizeExternalPriceLabel('Free'),
        external_booking_url: normalizeExternalBookingUrl('https://www.fab.uk/register'),
        checkout_mode: CHECKOUT_LINK_OUT,
        status: 'published',
        approval_status: 'Approved',
        image_url: eventImageDbValue(
          'https://cdn.asp.events/CLIENT_Sift_F95C3E53_D70F_DAE6_EAFC2F48F456A450/sites/FAB-2027/media/images/0994__alistair_veryard_photography_FAB_march_2026__253A6965.png/fit-in/1200x630/filters:no_upscale()'
        ),
      })
      .eq('id', keepId);

    // Soft-cancel duplicate day-split rows that pointed at mailto enquire
    for (const dup of [
      '660547bf-194d-4059-8f35-00be85eb5aa8',
      '2cc4c57c-8d70-4b9b-a6d1-395a9ef67dce',
    ]) {
      await sb
        .from('events')
        .update({ status: 'cancelled', approval_status: 'Rejected' })
        .eq('id', dup);
    }
    console.log('  · refreshed FAB multi-day listing; cancelled 2 duplicate day rows');
  } else {
    console.log('  · would refresh FAB listing + cancel duplicate day rows');
  }
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry-run (pass --apply to write)');

  console.log('\n=== Accountex London ===');
  const accountexId = await ensureOrganiser(sb, {
    organiserName: 'Accountex London',
    website: 'https://www.accountex.co.uk/london/',
    email: 'rgregory@divcom.co.uk',
    logoUrl: 'https://www.accountex.co.uk/london/wp-content/uploads/sites/2/2026/05/ACX26-LOGO_BLK.png',
    description:
      'Accountex London — the world’s largest accounting & finance expo at Excel London. Free to visit, with 300+ exhibitors and a CPD-accredited education programme.',
  });
  await publishOne(sb, accountexId, {
    title: 'Accountex London 2027',
    titleMatch: 'Accountex London 2027',
    day: '2027-05-12',
    endDay: '2027-05-13',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'ExCeL London',
    city: 'London',
    postcode: 'E16 1XL',
    eventType: 'Exhibition',
    priceLabel: 'Free to visit',
    bookingUrl: 'https://www.accountex.co.uk/london/',
    imageUrl: 'https://www.accountex.co.uk/london/wp-content/uploads/sites/2/2026/05/ACX26-LOGO_BLK.png',
    description:
      'Accountex London 2027 — Wednesday 12–Thursday 13 May 2027 at ExCeL London (E16 1XL).\n\n' +
      'Accountex London brings together over 300 top software and service suppliers with a CPD-accredited education programme. Experience 1-to-1 demos from major fintech brands and cutting-edge start-ups, learn from the brightest minds in accounting and finance, and leave with new ideas and confidence about the future.\n\n' +
      'Completely free to visit, with up to 16 CPD hours for attending. Explore 240+ seminars across 17 theatres, meet exhibitors shaping practice tech, tax, advisory and finance operations, and network with accountants, bookkeepers, tax advisers and finance leaders from across the UK.\n\n' +
      'Register and plan your visit via https://www.accountex.co.uk/london/ — contact rgregory@divcom.co.uk\n\n' +
      'Looking for Accountex London tickets, an accountancy exhibition at Excel, or a free CPD finance show in London in May 2027? Accountex is the flagship event for the profession.',
  });

  await refreshFab(sb);

  console.log('\n=== Alternative Accountancy Management ===');
  const altId = await ensureOrganiser(sb, {
    organiserName: 'Alternative Accountancy Management',
    website: 'https://www.alternativeevents.co.uk/accountancy-management/',
    email: 'info@alternativeevents.co.uk',
    logoUrl:
      'https://www.alternativeevents.co.uk/accountancy-management/wp-content/uploads/sites/2/2026/10/2027_AccM-wordpress-scaled-1.png',
    description:
      'Alternative Accountancy Management — a senior leadership event for C-suite and partners from the UK’s top and mid-tier accountancy firms.',
  });
  await publishOne(sb, altId, {
    title: 'Alternative Accountancy Management 2027',
    titleMatch: 'Alternative Accountancy Management 2027',
    day: '2027-03-01',
    endDay: '2027-03-02',
    start: '09:00:00',
    end: '17:00:00',
    venue: 'Wyboston Lakes Resort',
    city: 'Bedfordshire',
    postcode: 'MK44 3AL',
    eventType: 'Conference',
    priceLabel: 'Free for qualifying firms',
    bookingUrl: 'https://www.alternativeevents.co.uk/accountancy-management/register/',
    imageUrl:
      'https://www.alternativeevents.co.uk/accountancy-management/wp-content/uploads/sites/2/2026/10/2027_AccM-wordpress-scaled-1.png',
    description:
      'Alternative Accountancy Management 2027 — 1–2 March 2027 at Wyboston Lakes Resort, Bedfordshire.\n\n' +
      'A senior leadership gathering for C-suite executives and partners from the UK’s top and mid-tier accountancy firms. Challenge conventional thinking, share bold ideas and make better decisions with peers who run complex practices.\n\n' +
      'Qualifying firm delegates typically attend free, including dinner and overnight accommodation (subject to organiser criteria). Expect keynotes, breakouts, CPD-accredited content and high-value networking with practice leaders and solution partners.\n\n' +
      'Apply / register via https://www.alternativeevents.co.uk/accountancy-management/register/ — info@alternativeevents.co.uk\n\n' +
      'Ideal for managing partners, COOs and senior leaders searching for an accountancy management conference, practice leadership networking, or Alternative Events’ AccMgmt programme.',
  });

  console.log('\n=== University of Birmingham — Alternative Accounts Europe ===');
  const bhamId = await ensureOrganiser(sb, {
    organiserName: 'University of Birmingham',
    website: 'https://www.birmingham.ac.uk/',
    email: 'alternativeaccounts-conference@contacts.bham.ac.uk',
    logoUrl:
      'https://www.birmingham.ac.uk/media-library/header-images/header-aerial-view-of-chancellors-court.x63eb136e.png',
    description:
      'University of Birmingham — research conferences and academic events, including the Alternative Accounts Europe Conference at Birmingham Business School.',
  });
  await publishOne(sb, bhamId, {
    title: '9th Alternative Accounts Europe Conference 2027',
    titleMatch: 'Alternative Accounts Europe Conference 2027',
    day: '2027-01-08',
    start: '09:00:00',
    end: '18:00:00',
    venue: 'University House, Birmingham Business School',
    addressLine1: '116 Edgbaston Park Road, Edgbaston',
    city: 'Birmingham',
    postcode: 'B15 2TY',
    eventType: 'Conference',
    priceLabel: 'See website',
    bookingUrl:
      'https://www.birmingham.ac.uk/events/9th-alternative-accounts-europe-conference-2027',
    imageUrl:
      'https://www.birmingham.ac.uk/media-library/header-images/header-aerial-view-of-chancellors-court.x63eb136e.png',
    description:
      '9th Alternative Accounts Europe Conference 2027 — Friday 8 January 2027, 09:00–18:00 (UK) at University House, 116 Edgbaston Park Road, Edgbaston, Birmingham B15 2TY.\n\n' +
      'Hosted by the University of Birmingham / Birmingham Business School, this academic conference explores alternative accounts, critical perspectives and interdisciplinary research connecting accounting with philosophy, sociology and organisation theory.\n\n' +
      'Delegates can also join related networking hospitality around the conference (including a dinner on Thursday 7 January and a post-conference buffet on Friday — see the organiser page for details and booking deadlines). Contact the conference team at alternativeaccounts-conference@contacts.bham.ac.uk.\n\n' +
      'Full programme and registration: https://www.birmingham.ac.uk/events/9th-alternative-accounts-europe-conference-2027\n\n' +
      'For academics, researchers and professionals interested in alternative accounting research, European accounting conferences, or University of Birmingham Business School events in Edgbaston.',
  });

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
