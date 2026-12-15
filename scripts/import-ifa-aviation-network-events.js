#!/usr/bin/env node
/**
 * Institute of Financial Accountants (Finance & Legal) + The Aviation Network
 * (untagged — no aviation niche) Link Outs.
 *
 *   node scripts/import-ifa-aviation-network-events.js
 *   node scripts/import-ifa-aviation-network-events.js --apply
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
const { normalizeEventType } = require('../api/_lib/event-types');
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'ifa-aviation-batch';
const TODAY = '2026-12-11';
const FINANCE = normalizeEventNicheTags(['Finance & Legal']);

const IFA_LOGO = 'https://www.ifa.org.uk/media/722148/IFA_Logo_Master_HR.png';
const IFA_CONF_BANNER = 'https://www.ifa.org.uk/media/3878240/IFA_CONF_26_LANDING_PAGE_1500X480.png';
const IFA_AI_BANNER = 'https://www.ifa.org.uk/media/3878231/Webheader.png';
const IFA_HOME_BANNER = 'https://www.ifa.org.uk/media/3878238/ifa_conf_27_homepage_banner_1012x585.png';
const AV_LOGO = 'https://www.aviationnetwork.co.uk/assets/images/logo.png';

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
  if (/^online$/i.test(city) || /zoom/i.test(venue) || /^online$/i.test(spec.eventFormat || '')) {
    return {
      venue: venue || 'Online',
      addressLine1: '',
      city: 'Online',
      postcode: '',
      location: 'Online',
      outcode: '',
      lat: null,
      lng: null,
      regionSlug: '',
    };
  }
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

  const industries = Array.isArray(block.industries) ? block.industries : [];

  if (!orgId) {
    const org = await createGroup({
      name: block.organiserName,
      website: block.website || null,
      description: block.description || null,
      contactEmail: block.email || null,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries,
      logoUrl: block.logoUrl || null,
    });
    orgId = org.id;
    console.log('  · created ' + orgId);
  } else {
    const patch = {
      listing_status: 'published',
      website: block.website || null,
      description: block.description || null,
      industries,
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

async function publishOne(sb, organiserId, spec, industries) {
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

  const isOnline =
    /^online$/i.test(spec.city || '') ||
    /^online$/i.test(spec.eventFormat || '') ||
    /zoom/i.test(spec.venue || '');
  const eventType = normalizeEventType(spec.eventType || 'Conference');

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
          image_url: imageUrl,
          photo_url: imageUrl,
          description: spec.description,
          event_type: eventType,
          industries: industries || [],
          ends_at: endDay + 'T' + (spec.end || '17:00:00'),
        };
        if (isOnline) patch.meeting_type = 'Online';
        await sb.from('events').update(patch).eq('id', row.id);
      }
    }
    return;
  }

  if (!APPLY) {
    console.log(
      '    would publish × 1 | ' +
        (spec.priceLabel || '') +
        ' | ' +
        (spec.city || '') +
        ' | ' +
        (spec.bookingUrl || '')
    );
    return;
  }

  const geo = await enrichGeo(spec);
  const seriesGroupId = plan.seriesGroupId || resolveSeriesGroupId(null, 1);
  const ev = await createEvent({
    title: spec.title,
    groupId: organiserId,
    type: eventType,
    eventFormat: isOnline ? 'Online' : 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue || '',
    addressLine1: geo.addressLine1 || '',
    city: geo.city || '',
    postcode: geo.postcode || '',
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
    industries: industries || [],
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
    event_type: eventType,
    description: spec.description,
    meeting_type: isOnline ? 'Online' : 'In person',
    industries: industries || [],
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

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Supabase not configured');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'Dry-run (pass --apply to write)');

  // ——— Institute of Financial Accountants ———
  console.log('\n=== Institute of Financial Accountants ===');
  const ifaId = await ensureOrganiser(sb, {
    organiserName: 'Institute of Financial Accountants',
    website: 'https://www.ifa.org.uk/',
    email: 'events@ifa.org.uk',
    logoUrl: IFA_LOGO,
    industries: FINANCE,
    description:
      'The Institute of Financial Accountants (IFA) — professional body for accountants and finance professionals, with CPD conferences, webinars and the annual IFA Conference & Awards.',
  });

  await publishOne(
    sb,
    ifaId,
    {
      title: 'IFA AI & Emerging Technologies Conference 2027',
      titleMatch: 'IFA AI & Emerging Technologies',
      day: '2027-03-18',
      start: '09:20:00',
      end: '15:00:00',
      venue: 'Online (Zoom)',
      city: 'Online',
      eventFormat: 'Online',
      eventType: 'Conference',
      priceLabel: 'From £55',
      bookingUrl:
        'https://www.ifa.org.uk/cpd/conferences/ai-emerging-technologies-conference-2027-18-march',
      imageUrl: IFA_AI_BANNER,
      description:
        'IFA AI & Emerging Technologies Conference 2027 — Thursday 18 March 2027, 09:20–15:00 (GMT), online via Zoom (6 verifiable CPD hours).\n\n' +
        'A power-packed day for accounting and finance professionals navigating AI and emerging tech: practical insight into how new tools change everyday working routines, processes and client advisory work.\n\n' +
        'Early bird ends Friday 12 February 2027 — IFA members & affiliates from £55 (regular £75); non-members from £75 (regular £95); IFA Direct & university embedded students £35.\n\n' +
        'Register via https://www.ifa.org.uk/cpd/conferences/ai-emerging-technologies-conference-2027-18-march — events@ifa.org.uk\n\n' +
        'Ideal if you are searching for an IFA AI conference, accountancy tech CPD online, or emerging technologies training for finance professionals in 2027.',
    },
    FINANCE
  );

  await publishOne(
    sb,
    ifaId,
    {
      title: 'IFA AML Conference 2027',
      titleMatch: 'IFA AML Conference',
      day: '2027-05-11',
      start: '09:20:00',
      end: '15:00:00',
      venue: 'Online (Zoom)',
      city: 'Online',
      eventFormat: 'Online',
      eventType: 'Conference',
      priceLabel: 'From £65',
      bookingUrl: 'https://www.ifa.org.uk/cpd/conferences/aml-conference-11-may-2027',
      imageUrl: IFA_HOME_BANNER,
      description:
        'IFA AML Conference 2027 — Tuesday 11 May 2027, 09:20–15:00 BST, online via Zoom (6 CPD hours).\n\n' +
        'Gain insights from experts on AML regulatory updates and how best practice can protect your business from being misused for criminal activity. An essential online day to strengthen your organisation’s defences and demonstrate a proactive commitment to compliance and integrity.\n\n' +
        'Early bird ends 9 April 2027 — IFA members & affiliates from £65 (regular £85); non-members from £75 (regular £95); IFA Direct students £40.\n\n' +
        'Register via https://www.ifa.org.uk/cpd/conferences/aml-conference-11-may-2027 — events@ifa.org.uk\n\n' +
        'Looking for an IFA AML conference, anti-money laundering CPD for accountants, or online compliance training for finance firms in May 2027? Book through the Institute of Financial Accountants.',
    },
    FINANCE
  );

  await publishOne(
    sb,
    ifaId,
    {
      title: 'IFA Conference & Awards 2027',
      titleMatch: 'IFA Conference & Awards',
      day: '2027-06-17',
      start: '09:00:00',
      end: '19:00:00',
      venue: 'Royal College of Physicians',
      addressLine1: "11 St Andrews Place, Regent's Park",
      city: 'London',
      postcode: 'NW1 4LE',
      eventType: 'Conference',
      priceLabel: 'From £150',
      bookingUrl: 'https://www.ifa.org.uk/cpd/conferences/ifa-conference-awards-17-june-2027',
      imageUrl: IFA_CONF_BANNER,
      description:
        "IFA Conference & Awards 2027 — Thursday 17 June 2027 at the Royal College of Physicians, 11 St Andrews Place, Regent's Park, London NW1 4LE.\n\n" +
        'Join accounting and finance professionals for a focused one-day conference designed for those working with micro, small and medium-sized enterprises. Expert speakers cover tax updates, regulatory change and practical insights to strengthen advisory skills — with 8 CPD hours — followed by the IFA Awards reception (17:15–19:00).\n\n' +
        'Early bird prices end 2 April 2027 — IFA members & affiliates from £150 (regular £175); non-members from £175 (regular £195); IFA Direct & university embedded students from £62.50.\n\n' +
        'Register via https://www.ifa.org.uk/cpd/conferences/ifa-conference-awards-17-june-2027 — events@ifa.org.uk\n\n' +
        'Ideal if you are searching for the IFA Conference and Awards in London, MSME accountancy CPD at Regent’s Park, or the Institute of Financial Accountants’ flagship in-person day in June 2027.',
    },
    FINANCE
  );

  await publishOne(
    sb,
    ifaId,
    {
      title: 'IFA UAE Webinar: The Importance of Strategic Planning',
      titleMatch: 'IFA UAE Webinar',
      day: '2026-12-19',
      start: '11:00:00',
      end: '12:00:00',
      venue: 'Online',
      city: 'Online',
      eventFormat: 'Online',
      eventType: 'Webinar',
      priceLabel: 'Free',
      bookingUrl: 'https://www.ifa.org.uk/cpd/search-all-events/eventdetails?ec=UAE_1912.',
      imageUrl: IFA_LOGO,
      description:
        'IFA UAE Webinar: The Importance of Strategic Planning — Friday 19 December 2026, 11:00–12:00 (1 CPD hour), online.\n\n' +
        'A free Institute of Financial Accountants webinar for members and finance professionals interested in strategic planning themes for practice and business.\n\n' +
        'Register via https://www.ifa.org.uk/cpd/search-all-events/eventdetails?ec=UAE_1912. — events@ifa.org.uk\n\n' +
        'Free IFA CPD webinar for accountants seeking strategic planning insight online in December 2026.',
    },
    FINANCE
  );

  await publishOne(
    sb,
    ifaId,
    {
      title: 'IFA Saudi Arabia: The Automation Paradox',
      titleMatch: 'IFA Saudi Arabia',
      day: '2026-12-26',
      start: '12:30:00',
      end: '13:30:00',
      venue: 'Online',
      city: 'Online',
      eventFormat: 'Online',
      eventType: 'Webinar',
      priceLabel: 'Free',
      bookingUrl: 'https://www.ifa.org.uk/cpd/search-all-events/eventdetails?ec=SA_2612',
      imageUrl: IFA_LOGO,
      description:
        'IFA Saudi Arabia webinar — The Automation Paradox: Will AI Take Your Job or Make You More Valuable? — Friday 26 December 2026, 12:30–13:30 (1 CPD hour), online.\n\n' +
        'A free Institute of Financial Accountants session exploring how automation and AI reshape accountancy careers and client value.\n\n' +
        'Register via https://www.ifa.org.uk/cpd/search-all-events/eventdetails?ec=SA_2612 — events@ifa.org.uk\n\n' +
        'Free IFA webinar on AI and automation for accountants — online CPD in December 2026.',
    },
    FINANCE
  );

  // ——— The Aviation Network (no niche match — leave untagged) ———
  console.log('\n=== The Aviation Network ===');
  const avId = await ensureOrganiser(sb, {
    organiserName: 'The Aviation Network',
    website: 'https://www.aviationnetwork.co.uk/',
    email: 'sales@aviationnetwork.co.uk',
    logoUrl: AV_LOGO,
    industries: [],
    description:
      'The Aviation Network — monthly Central London networking for professionals across aviation and related sectors. No membership required; breakfasts, lunches and drinks receptions in Mayfair.',
  });

  await publishOne(
    sb,
    avId,
    {
      title: 'Aviation Network Christmas Networking Breakfast — Bonds Mayfair',
      titleMatch: 'Aviation Network Christmas Networking Breakfast',
      day: '2026-12-17',
      start: '08:00:00',
      end: '10:00:00',
      venue: 'Bonds Mayfair',
      addressLine1: '11-16 Dering Street',
      city: 'London',
      postcode: 'W1S 1AR',
      eventType: 'Meeting',
      priceLabel: 'From £44',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/london-aviation-hnwi-networking-xmas-2026-mayfair-networking-breakfast-tickets-1998955181759',
      imageUrl:
        'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1185377682%2F27591438487%2F1%2Foriginal.20260525-181620?w=940&auto=format%2Ccompress&q=75&sharp=10&s=13ab33807a81816980f50154fe58b105',
      description:
        'Aviation Network Christmas Networking Breakfast — Thursday 17 December 2026, 08:00–10:00 at Bonds Mayfair, 11-16 Dering Street, London W1S 1AR.\n\n' +
        'Exclusive aviation-sector business networking breakfast for professionals across all aviation-related fields. No membership required — meet CEOs, MDs, sales leaders, pilots, technicians, cabin crew and catering contacts in Central London.\n\n' +
        'Tickets from about £44 (early bird). Book via the organiser’s ticket page; more dates at https://www.aviationnetwork.co.uk/ — sales@aviationnetwork.co.uk\n\n' +
        'Looking for aviation networking in Mayfair, a London aviation breakfast at Bonds, or The Aviation Network’s December event? Join this Central London industry meetup.',
    },
    []
  );

  await publishOne(
    sb,
    avId,
    {
      title: "Aviation Network Christmas Networking Party — Davy's St James",
      titleMatch: 'Aviation Network Christmas Networking Party',
      day: '2026-12-21',
      start: '18:00:00',
      end: '20:30:00',
      venue: "Davy's at St James'",
      addressLine1: 'Pall Mall',
      city: 'London',
      postcode: 'SW1Y 6QY',
      eventType: 'Meeting',
      priceLabel: 'From £33',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/aviation-network-christmas-networking-party-in-st-james-tickets-2005037783986',
      imageUrl:
        'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1198247492%2F27591438487%2F1%2Foriginal.20261118-153032?w=940&auto=format%2Ccompress&q=75&sharp=10&s=91de29fbeb065ed923d8338f925f09e9',
      description:
        "Aviation Network Christmas Networking Party — Monday 21 December 2026, 18:00–20:30 at Davy's at St James', Pall Mall, London SW1Y 6QY.\n\n" +
        'Drinks reception for professionals working in aviation and related sectors. Expand your network with peers from airlines, operations, sales, technical and hospitality roles — no speeches, no membership fee.\n\n' +
        'Tickets from about £33 (early bird). Details and calendar: https://www.aviationnetwork.co.uk/ — sales@aviationnetwork.co.uk\n\n' +
        'Ideal for aviation industry networking in St James / Mayfair, Christmas drinks for airline and aviation professionals, or The Aviation Network’s December reception.',
    },
    []
  );

  await publishOne(
    sb,
    avId,
    {
      title: 'Aviation Network Networking Lunch — Bonds Mayfair',
      titleMatch: 'Aviation Network Networking Lunch',
      day: '2027-01-06',
      start: '12:30:00',
      end: '14:30:00',
      venue: 'Bonds Mayfair',
      addressLine1: '11-16 Dering Street',
      city: 'London',
      postcode: 'W1S 1AR',
      eventType: 'Meeting',
      priceLabel: 'From £39',
      bookingUrl:
        'https://www.eventbrite.co.uk/e/london-aviation-hnwi-networking-january-2027-mayfair-networking-lunch-tickets-1999485573174',
      imageUrl:
        'https://img.evbuc.com/https%3A%2F%2Fcdn.evbuc.com%2Fimages%2F1185377648%2F27591438487%2F1%2Foriginal.20260525-181557?w=940&auto=format%2Ccompress&q=75&sharp=10&s=31ed86eaa30a5db89d74b06e807e261d',
      description:
        'Aviation Network Networking Lunch — Wednesday 6 January 2027, 12:30–14:30 at Bonds Mayfair, 11-16 Dering Street, London W1S 1AR.\n\n' +
        'Monthly Central London lunch for anyone working in the UK’s aviation fields and related sectors. Meet decision-makers, sales leaders and operational specialists without membership fees or formal presentations.\n\n' +
        'Tickets from about £39 (early bird). Book tickets and see upcoming dates at https://www.aviationnetwork.co.uk/ — sales@aviationnetwork.co.uk\n\n' +
        'Searching for aviation networking lunch in Mayfair, Bonds Mayfair aviation events, or The Aviation Network’s January meetup? This is their flagship lunch format.',
    },
    []
  );

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
