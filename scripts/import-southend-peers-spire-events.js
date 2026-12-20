#!/usr/bin/env node
/**
 * Link Outs: Southend Peers (weekly Thursday breakfast) + Spire Barristers
 * (free online family/public-law webinars).
 *
 *   node scripts/import-southend-peers-spire-events.js
 *   node scripts/import-southend-peers-spire-events.js --apply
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
const SOURCE_PREFIX = 'southend-peers-spire';
const TODAY = '2026-12-12';
const PEERS_UNTIL = '2027-03-26';

const PEERS_IMAGE = 'https://southendpeers.co.uk/wp-content/themes/southend-peers/images/logo.png';
const SPIRE_LOGO = 'https://spirebarristers.co.uk/wp-content/uploads/2023/02/logo.svg';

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

function thursdaysBetween(fromYmd, untilYmd) {
  const out = [];
  const cur = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(untilYmd + 'T12:00:00Z');
  while (cur.getUTCDay() !== 4) cur.setUTCDate(cur.getUTCDate() + 1);
  while (cur <= end) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 7);
  }
  return out;
}

function occ(day, start, end) {
  return { date: day + 'T' + start, endDate: day + 'T' + end };
}

async function enrichGeo(spec) {
  if (/online/i.test(spec.eventFormat || '')) {
    return {
      venue: null,
      addressLine1: null,
      city: null,
      postcode: null,
      location: 'Online',
      outcode: null,
      lat: null,
      lng: null,
      regionSlug: null,
    };
  }
  const postcode = String(spec.postcode || '').trim();
  const venue = String(spec.venue || '').trim();
  const addressLine1 = String(spec.addressLine1 || '').trim();
  let city = String(spec.city || '').trim();
  let outcode = parseOutcode(postcode) || '';
  let lat = spec.lat != null ? Number(spec.lat) : null;
  let lng = spec.lng != null ? Number(spec.lng) : null;
  const derived = deriveLocationFields({ venue, addressLine1, city, postcode });
  if (postcode) {
    try {
      const geo = await geocodeUkPostcode(postcode);
      if (geo) {
        if (geo.latitude != null && lat == null) lat = geo.latitude;
        if (geo.longitude != null && lng == null) lng = geo.longitude;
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
  const name = block.organiserName;
  let orgId = block.organiserId || null;
  if (!orgId) {
    const { data: existing } = await sb
      .from('organisers')
      .select('id, name')
      .ilike('name', name)
      .limit(8);
    const exact = (existing || []).find(
      (o) => String(o.name || '').toLowerCase() === name.toLowerCase()
    );
    orgId = (exact || (existing && existing[0]) || {}).id || null;
  }

  if (!APPLY) {
    console.log(orgId ? '  · org exists: ' + orgId : '  · would create: ' + name);
    return orgId || 'dry-run:new';
  }

  if (!orgId) {
    const org = await createGroup({
      name,
      website: block.website || null,
      description: block.description || null,
      contactEmail: block.email || null,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: normalizeEventNicheTags(block.industries || []),
      logoUrl: block.logoUrl || null,
    });
    orgId = org.id;
    console.log('  · created ' + orgId);
  } else {
    const patch = {
      listing_status: 'published',
      website: block.website || null,
      description: block.description || null,
    };
    if (block.email) {
      patch.email = block.email;
      patch.contact_email = block.email;
    }
    if (block.logoUrl) patch.photo_url = block.logoUrl;
    if (block.industries && block.industries.length) {
      patch.industries = normalizeEventNicheTags(block.industries);
    }
    const { error } = await sb.from('organisers').update(patch).eq('id', orgId);
    if (error) console.warn('  org patch failed', error.message);
    else console.log('  · organiser refreshed');
  }
  await assignUniqueOrganiserSlug(sb, orgId, name);
  return orgId;
}

async function publishOccurrences(sb, organiserId, spec, occurrences, imageUrl, recurrencePattern) {
  const niches = normalizeEventNicheTags(spec.industries || []);
  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });
  console.log(
    '  · ' +
      spec.title +
      ' — ' +
      occurrences.length +
      ' date(s), missing ' +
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
        const patch = {
          image_url: eventImageDbValue(imageUrl),
          photo_url: eventImageDbValue(imageUrl),
          description: spec.description,
          event_type: spec.eventType || 'Meeting',
        };
        if (niches.length) patch.industries = niches;
        await sb.from('events').update(patch).eq('id', row.id);
      }
    }
    return;
  }

  if (!APPLY) {
    console.log('    would publish × ' + (plan.isNewSeries ? occurrences.length : plan.missing.length));
    return;
  }

  const geo = await enrichGeo(spec);
  const online = /online/i.test(spec.eventFormat || '');
  const seriesGroupId =
    plan.seriesGroupId ||
    resolveSeriesGroupId(null, occurrences.length + (plan.existingRows || []).length);
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: online ? 'Online' : 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
    industries: niches,
  };
  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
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
    const result = await createEventsForOccurrences(base, toCreate, seriesGroupId);
    events = (result && result.events) || [];
  }

  for (const ev of events) {
    const day = String(ev.date || ev.starts_at || '').slice(0, 10);
    const patch = {
      location_label: geo.location || (online ? 'Online' : geo.city),
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: eventImageDbValue(imageUrl),
      photo_url: eventImageDbValue(imageUrl),
      event_type: spec.eventType || 'Meeting',
      description: spec.description,
      meeting_type: online ? 'Online' : 'In person',
    };
    if (recurrencePattern) patch.recurrence_pattern = recurrencePattern;
    if (niches.length) patch.industries = niches;
    if (online) {
      patch.city = null;
      patch.venue = null;
      patch.postcode = null;
      patch.location_label = 'Online';
    } else {
      if (geo.outcode) patch.outcode = geo.outcode;
      if (geo.lat != null) patch.latitude = geo.lat;
      if (geo.lng != null) patch.longitude = geo.lng;
      if (geo.regionSlug) patch.region_slug = geo.regionSlug;
    }
    await sb.from('events').update(patch).eq('id', ev.id);
    await applyLinkOut(
      sb,
      ev.id,
      spec.bookingUrl,
      spec.priceLabel,
      sourceId(organiserId, day, spec.title)
    );
  }
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry run (pass --apply to write)');

  // —— Southend Peers ——
  console.log('\n== Southend Peers ==');
  const peersId = await ensureOrganiser(sb, {
    organiserId: '0ce06dda-6455-4331-9c45-89c1345e2c1a',
    organiserName: 'Southend Peers',
    website: 'https://southendpeers.co.uk/',
    email: 'info@southendpeers.co.uk',
    logoUrl: PEERS_IMAGE,
    description:
      'Southend Peers is a friendly breakfast networking and referral group in Southend-on-Sea. One member per industry category; visitors welcome (contact first).',
  });

  const peersDays = thursdaysBetween(TODAY, PEERS_UNTIL).filter((d) => d > TODAY);
  await publishOccurrences(
    sb,
    peersId,
    {
      title: 'Southend Peers Breakfast Networking',
      titleMatch: 'Southend Peers Breakfast',
      bookingUrl: 'https://southendpeers.co.uk/contact-us/',
      priceLabel: 'Free to visit',
      eventType: 'Meeting',
      venue: 'Park Inn by Radisson Palace',
      addressLine1: 'Church Road',
      city: 'Southend-on-Sea',
      postcode: 'SS1 2AL',
      description:
        'Weekly Thursday breakfast networking with Southend Peers at Park Inn by Radisson Palace (1st Floor), Southend-on-Sea. Open networking from 6:45am, breakfast at 7:00am, then 60-second intros, a 10-minute featured member presentation, and a referral round — relationship-focused, without hard sales pitches. Visitors welcome; contact the group first to book (free to visit).',
    },
    peersDays.map((d) => occ(d, '06:45:00', '08:45:00')),
    PEERS_IMAGE,
    'FREQ=WEEKLY;BYDAY=TH'
  );

  // —— Spire Barristers ——
  console.log('\n== Spire Barristers ==');
  const spireId = await ensureOrganiser(sb, {
    organiserId: '3445a2fc-7c43-4a80-a39d-f323e7baad92',
    organiserName: 'Spire Barristers',
    website: 'https://spirebarristers.co.uk/news-events-resources/events/',
    email: 'events@spirebarristers.co.uk',
    logoUrl: SPIRE_LOGO,
    industries: ['Finance & Legal'],
    description:
      'Spire Barristers — Leeds chambers hosting free live webinars for children, adult social care, family and public law professionals.',
  });

  const spireWebinars = [
    {
      title: 'Webinar: Mental Health Act Reforms',
      day: '2027-01-28',
      url: 'https://spirebarristers.co.uk/2026/11/23/webinar-mental-health-act-reforms/',
      image: 'https://spirebarristers.co.uk/wp-content/uploads/2026/11/SB-MHA-Reforms-Web.png',
      description:
        'Free live webinar with Lauren Gardner examining Mental Health Act reforms and what the proposed changes mean in practice for practitioners and mental health services. Register via Spire Barristers.',
    },
    {
      title: 'Webinar: Practice Direction 12J – The Effective Application',
      day: '2027-02-25',
      url: 'https://spirebarristers.co.uk/2026/11/23/webinar-practice-direction-12j-the-effective-application/',
      image:
        'https://spirebarristers.co.uk/wp-content/uploads/2026/11/SB-Practice-Direction-12J-The-Effective-Application-Web.png',
      description:
        'Free live webinar with Ashley Lord on Practice Direction 12J and its effective application in private law children proceedings where domestic abuse allegations arise. Register via Spire Barristers.',
    },
    {
      title: 'Webinar: No Recourse to Public Funds for Children’s Services',
      day: '2027-03-11',
      url: 'https://spirebarristers.co.uk/2026/11/23/webinar-no-recourse-to-public-funds-for-childrens-services/',
      image: 'https://spirebarristers.co.uk/wp-content/uploads/2026/11/SB-NRPF-Web.png',
      description:
        'Free live webinar with Reagan Persaud on NRPF and Section 17 support — immigration status, destitution assessments, Schedule 3, Human Rights Assessments, and lawful withdrawal of support. Register via Spire Barristers.',
    },
    {
      title: 'Webinar: Court Statement and Writing Skills',
      day: '2027-04-22',
      url: 'https://spirebarristers.co.uk/2026/11/23/webinar-court-statement-and-writing-skills/',
      image: 'https://spirebarristers.co.uk/wp-content/uploads/2026/11/SB-Court-Writing-Web.png',
      description:
        'Free live webinar with Eleanor Suthern on court statement and report writing skills — structure, presentation, and preparing clear written evidence for the Family Court. Register via Spire Barristers.',
    },
    {
      title: 'Webinar: Inherent Jurisdiction',
      day: '2027-05-20',
      url: 'https://spirebarristers.co.uk/2026/11/23/webinar-inherent-jurisdiction/',
      image: 'https://spirebarristers.co.uk/wp-content/uploads/2026/11/SB-IJ-Web.png',
      description:
        'Free live webinar with Ashley Lord exploring the court’s inherent jurisdiction — when it may be engaged and practical considerations for practitioners. Register via Spire Barristers.',
    },
    {
      title: 'Webinar: AGNI Ruling – One Year On',
      day: '2027-06-24',
      url: 'https://spirebarristers.co.uk/2026/11/23/webinar-agni-ruling-one-year-on/',
      image: 'https://spirebarristers.co.uk/wp-content/uploads/2026/11/SB-AGNI-Barbara-Web.png',
      description:
        'Free live webinar with Dr Barbara Green reviewing the first year of case law after the AGNI ruling — key decisions and emerging themes. Register via Spire Barristers.',
    },
  ];

  for (const w of spireWebinars) {
    await publishOccurrences(
      sb,
      spireId,
      {
        title: w.title,
        titleMatch: w.title.slice(0, 40),
        bookingUrl: w.url,
        priceLabel: 'Free',
        eventType: 'Webinar',
        eventFormat: 'Online',
        industries: ['Finance & Legal'],
        description: w.description,
      },
      [occ(w.day, '16:00:00', '16:45:00')],
      w.image || SPIRE_LOGO
    );
  }

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
