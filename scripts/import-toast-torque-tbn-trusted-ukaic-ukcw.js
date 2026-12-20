#!/usr/bin/env node
/**
 * Link Out imports:
 *  - Toast Networking (Norwich Thursdays)
 *  - Torque Law (Legal)
 *  - Total Business Network
 *  - Trusted Business Community (online recurrings; Simply Tech Talk → Tech)
 *  - UK AI Council (Tech)
 *  - UK Construction Week London + Birmingham (Construction + Property)
 *
 *   node scripts/import-toast-torque-tbn-trusted-ukaic-ukcw.js
 *   node scripts/import-toast-torque-tbn-trusted-ukaic-ukcw.js --apply
 */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');

const root = path.join(__dirname, '..');
if (fs.existsSync(path.join(root, 'local.env'))) dotenv.config({ path: path.join(root, 'local.env') });
dotenv.config({ path: path.join(root, '.env') });

const { getSupabaseAdmin, isSupabaseConfigured } = require('../api/_lib/supabase');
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

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'wave-toast-ukcw-dec15';
const TODAY = '2026-12-15';

const ORGS = {
  toast: '0a7afa39-06d1-4d90-8349-cf446bfef2ad',
  torque: 'd42ab6fb-a1eb-43dd-a2e8-2b675832560f',
  tbn: '47a2d08e-05e5-470e-b923-2c1b5eec6a63',
  trusted: '2a98a613-a0d3-422b-834a-a994d242985f',
  ukaic: '593948ac-7b8e-48d0-b7a4-a23e2b66ce5a',
  ukcw: 'bc7d99fd-c5ea-4e07-aca4-7283dae66ff6',
};

const IMAGES = {
  toast:
    'https://uztgzbjrmjbonfniyqcu.supabase.co/storage/v1/object/public/organiser-assets/organisers/0a7afa39-06d1-4d90-8349-cf446bfef2ad/1797327806761-uefqvz39.png',
  torque: 'https://torquelaw.co.uk/wp-content/themes/tl2021/images/og-placeholder.png',
  tbn: 'https://totalbusinessnetwork.com/wp-content/uploads/2024/04/5045H2B_TGT_BusinessNetworkLogo-Landscape-scaled.jpg',
  trusted: 'https://trustedbusinesscommunity.com/wp-content/uploads/2026/08/cropped-ttbca-hero-11.png',
  ukaic:
    'https://uztgzbjrmjbonfniyqcu.supabase.co/storage/v1/object/public/organiser-assets/organisers/593948ac-7b8e-48d0-b7a4-a23e2b66ce5a/1794582931399-rebsqrub.png',
  ukcw:
    'https://cdn.asp.events/CLIENT_Media_10_B9D470DF_5056_B739_5443B4BBAA6F8ED4/sites/ukcwLondon2027/media/UKCW-Logo-2027-dates.png/fit-in/200x400/filters:no_upscale()',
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

function occ(day, start, end) {
  return { date: day + 'T' + start, endDate: day + 'T' + end };
}

function nthWeekdayOfMonth(year, month, weekday, n) {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1));
    const delta = (weekday - first.getUTCDay() + 7) % 7;
    const day = 1 + delta + (n - 1) * 7;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const last = new Date(Date.UTC(year, month, 0));
  const delta = (last.getUTCDay() - weekday + 7) % 7;
  const day = last.getUTCDate() - delta;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Weekday dates from fromYmd through toYmd inclusive (weekday 0=Sun..6=Sat) */
function weekdaysBetween(fromYmd, toYmd, weekday) {
  const out = [];
  const cur = new Date(fromYmd + 'T12:00:00Z');
  const end = new Date(toYmd + 'T12:00:00Z');
  while (cur.getUTCDay() !== weekday) cur.setUTCDate(cur.getUTCDate() + 1);
  while (cur <= end) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 7);
  }
  return out;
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
  if (!occurrences.length) return { created: 0, existing: plan.already?.length || 0 };

  if (plan.allDatesExist) {
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        if (spec.bookingUrl) {
          await applyLinkOut(
            sb,
            row.id,
            spec.bookingUrl,
            spec.priceLabel,
            sourceId(organiserId, day, spec.title)
          );
        }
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
    return { created: 0, existing: occurrences.length };
  }

  if (!APPLY) {
    console.log('    would publish × ' + (plan.isNewSeries ? occurrences.length : plan.missing.length));
    return { created: plan.missing.length, existing: 0 };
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
      if (geo.addressLine1) patch.address = geo.addressLine1;
    }
    await sb.from('events').update(patch).eq('id', ev.id);
    if (spec.bookingUrl) {
      await applyLinkOut(
        sb,
        ev.id,
        spec.bookingUrl,
        spec.priceLabel,
        sourceId(organiserId, day, spec.title)
      );
    }
  }
  return { created: events.length, existing: 0 };
}

async function refreshOrg(sb, id, patch) {
  if (!APPLY) {
    console.log('  · would refresh org', id);
    return;
  }
  const { error } = await sb.from('organisers').update(patch).eq('id', id);
  if (error) console.warn('  org patch', error.message);
  else console.log('  · organiser refreshed');
}

async function importToast(sb) {
  console.log('\n== Toast Networking ==');
  await refreshOrg(sb, ORGS.toast, {
    listing_status: 'published',
    website: 'https://www.toastnetworking.co.uk/',
    email: 'toastnetworking@gmail.com',
    contact_email: 'toastnetworking@gmail.com',
    description:
      'Toast Networking — friendly Thursday morning business breakfasts at YMCA Norfolk, Norwich. Three free guest breakfasts before you join; members pay venue hire and breakfast only.',
    photo_url: IMAGES.toast,
  });

  const days = weekdaysBetween('2026-12-17', '2027-06-24', 4); // Thu (15 Dec 2026 is Tue)
  const desc =
    'Toast Networking business breakfast every Thursday at 7:15–9:00am at YMCA Norfolk, Aylsham Road, Norwich NR3 2HF. Convivial networking for people who want serious referrals without heavy introduction targets — make friends, get support and have breakfast. Guests can try three free breakfasts with no obligation before joining; members simply pay for venue hire and breakfast. Enquire via toastnetworking.co.uk/join. Search for Toast Networking Norwich, YMCA Aylsham Road breakfast or Norwich Thursday business networking.';

  await publishOccurrences(
    sb,
    ORGS.toast,
    {
      title: 'Toast Networking — Thursday Business Breakfast',
      titleMatch: 'Toast Networking — Thursday',
      bookingUrl: 'https://www.toastnetworking.co.uk/join',
      priceLabel: 'Free for guests',
      eventType: 'Meeting',
      eventFormat: 'In person',
      venue: 'YMCA Norfolk',
      addressLine1: 'Aylsham Road',
      city: 'Norwich',
      postcode: 'NR3 2HF',
      description: desc,
    },
    days.map((d) => occ(d, '07:15:00', '09:00:00')),
    IMAGES.toast,
    'FREQ=WEEKLY;BYDAY=TH'
  );
}

async function importTorque(sb) {
  console.log('\n== Torque Law ==');
  await refreshOrg(sb, ORGS.torque, {
    listing_status: 'published',
    website: 'https://torquelaw.co.uk/',
    email: 'info@torquelaw.co.uk',
    contact_email: 'info@torquelaw.co.uk',
    industries: normalizeEventNicheTags(['Legal']),
    description:
      'Torque Law — specialist employment law boutique in York. Practical updates, manager training and free virtual Ask the Experts sessions for HR and employers.',
    photo_url: IMAGES.torque,
  });

  const rows = [
    {
      title: 'Employment Law Update 2027',
      titleMatch: 'Employment Law Update 2027',
      day: '2027-01-26',
      start: '08:00:00',
      end: '12:00:00',
      bookingUrl: 'https://torquelaw.co.uk/events/employment-rights-act-update-2027/',
      priceLabel: 'From £100 + VAT',
      eventFormat: 'In person',
      venue: 'The Milner York',
      addressLine1: 'Station Road',
      city: 'York',
      postcode: 'YO24 1AA',
      description:
        'Employment Law Update 2027 with Torque Law at The Milner, York — a practical half-day (8:00am–12:00pm) on Employment Rights Act reforms, unfair dismissal, fire and rehire, flexible working, zero-hours and more, with peer roundtables for HR and employers. Tickets from £100 + VAT (£90 + VAT for two or more from the same organisation). Book via Torque Law. Search for Torque Law York employment update or Employment Rights Act briefing Yorkshire.',
    },
    {
      title: "Managers' Essential Employment Law Course 2027",
      titleMatch: "Managers' Essential Employment Law",
      day: '2027-03-04',
      start: '09:30:00',
      end: '16:00:00',
      bookingUrl: 'https://torquelaw.co.uk/events/managers-essential-employment-law-course-2026-2/',
      priceLabel: '£450 + VAT',
      eventFormat: 'In person',
      venue: 'York (see Torque Law booking)',
      addressLine1: '',
      city: 'York',
      postcode: 'YO26 6QR',
      description:
        "Managers' Essential Employment Law Course 2027 with Torque Law — a full-day interactive course (9:30am–4:00pm) for managers and leaders covering recruitment, equality, disciplinary, absence, grievances and ending employment under the Employment Rights Act 2025. Includes materials, certificate, refreshments and lunch. £450 + VAT. Book via Torque Law. Search for Torque Law managers employment course York or HR manager legal training.",
    },
    {
      title: 'Ask the Experts: Menopause in the Workplace',
      titleMatch: 'Ask the Experts: Menopause',
      day: '2027-03-16',
      start: '09:30:00',
      end: '10:30:00',
      bookingUrl: 'https://torquelaw.co.uk/events/ask-the-experts-menopause-in-the-workplace/',
      priceLabel: 'Free',
      eventFormat: 'Online',
      description:
        'Ask the Experts: Menopause in the Workplace — free virtual Torque Law session (9:30–10:30am) guiding employers on supporting menopausal employees and menopause action plans. Book via Torque Law. Search for menopause workplace law webinar or Torque Law Ask the Experts.',
    },
    {
      title: 'Ask the Experts: Flexible Working',
      titleMatch: 'Ask the Experts: Flexible Working',
      day: '2027-06-10',
      start: '09:30:00',
      end: '10:30:00',
      bookingUrl: 'https://torquelaw.co.uk/events/ask-the-experts-flexible-working/',
      priceLabel: 'Free',
      eventFormat: 'Online',
      description:
        'Ask the Experts: Flexible Working — free virtual Torque Law hour (9:30–10:30am) on handling flexible working requests reasonably and by default under upcoming reforms. Book via Torque Law. Search for flexible working law webinar employers or Torque Law Ask the Experts.',
    },
    {
      title: 'Ask the Experts: Zero Hour Contracts',
      titleMatch: 'Ask the Experts: Zero Hour',
      day: '2027-09-21',
      start: '09:30:00',
      end: '10:30:00',
      bookingUrl: 'https://torquelaw.co.uk/events/ask-the-experts-zero-hour-contracts/',
      priceLabel: 'Free',
      eventFormat: 'Online',
      description:
        'Ask the Experts: Zero Hour Contracts — free virtual Torque Law session (9:30–10:30am) helping employers who use casual or zero-hours workers prepare for guaranteed hours and shift-notice changes. Book via Torque Law. Search for zero-hours contracts employment law webinar or Torque Law Ask the Experts.',
    },
    {
      title: 'Coffee Morning: Festive Case Round-Up 2027',
      titleMatch: 'Coffee Morning: Festive Case Round-Up 2027',
      day: '2027-12-09',
      start: '09:30:00',
      end: '10:30:00',
      bookingUrl: 'https://torquelaw.co.uk/events/coffee-morning-festive-case-round-up/',
      priceLabel: 'Free',
      eventFormat: 'Online',
      description:
        'Coffee Morning: Festive Case Round-Up 2027 — Torque Law’s free virtual yuletide look back at key employment cases from the year (9:30–10:30am on Zoom). Book via Torque Law. Search for Torque Law festive case round-up or employment law coffee morning webinar.',
    },
  ];

  for (const row of rows) {
    await publishOccurrences(
      sb,
      ORGS.torque,
      {
        title: row.title,
        titleMatch: row.titleMatch,
        bookingUrl: row.bookingUrl,
        priceLabel: row.priceLabel,
        eventType: 'Meeting',
        eventFormat: row.eventFormat,
        industries: ['Legal'],
        venue: row.venue,
        addressLine1: row.addressLine1,
        city: row.city,
        postcode: row.postcode,
        description: row.description,
      },
      [occ(row.day, row.start, row.end)],
      IMAGES.torque
    );
  }
}

async function importTbn(sb) {
  console.log('\n== Total Business Network ==');
  await refreshOrg(sb, ORGS.tbn, {
    listing_status: 'published',
    website: 'https://totalbusinessnetwork.com/',
    email: 'liz@totalbusinessnetwork.com',
    contact_email: 'liz@totalbusinessnetwork.com',
    description:
      'Total Business Network (TBN) — structured brunch and online networking across Bath, Wiltshire & Cotswolds, Hampshire and Dorset.',
    photo_url: IMAGES.tbn,
  });

  const book = 'https://totalbusinessnetwork.com/tbn-events/';
  const rows = [
    {
      title: 'TBN Bath Christmas Lunch',
      day: '2026-12-15',
      start: '12:00:00',
      end: '15:00:00',
      price: 'From £58 + VAT',
      venue: 'Bath (see TBN)',
      addressLine1: '',
      city: 'Bath',
      postcode: 'BA1 1BP',
      format: 'In person',
      desc: 'TBN Bath Christmas Lunch — festive networking lunch with Total Business Network in Bath, 12:00–3:00pm. Members £53 + VAT / visitors £58 + VAT. Book via totalbusinessnetwork.com/tbn-events. Search for TBN Bath Christmas lunch or Total Business Network festive networking.',
    },
    {
      title: 'TBN Online',
      day: '2026-12-17',
      start: '09:00:00',
      end: '10:30:00',
      price: 'Free',
      format: 'Online',
      desc: 'TBN Online — free Total Business Network virtual networking, 9:00–10:30am. Members and visitors welcome. Book via totalbusinessnetwork.com/tbn-events. Search for TBN Online networking or Total Business Network virtual brunch.',
    },
    {
      title: 'TBN Wiltshire & Cotswolds Brunch',
      day: '2027-01-07',
      start: '09:00:00',
      end: '11:00:00',
      price: 'From £32 + VAT',
      venue: 'Bassett Down Golf Club',
      addressLine1: 'Hay Lane',
      city: 'Swindon',
      postcode: 'SN4 9QW',
      format: 'In person',
      desc: 'TBN Wiltshire & Cotswolds Brunch at Bassett Down Golf Club — structured table-swap networking with buffet brunch, 9:00–11:00am. Visitors from £32 + VAT. Book via Total Business Network. Search for TBN Wiltshire Cotswolds brunch or Bassett Down business networking.',
    },
    {
      title: 'TBN Hampshire Brunch',
      day: '2027-01-14',
      start: '09:00:00',
      end: '11:00:00',
      price: 'From £32 + VAT',
      venue: 'Burley Manor',
      addressLine1: '1 Ringwood Road',
      city: 'Burley',
      postcode: 'BH24 4BS',
      format: 'In person',
      desc: 'TBN Hampshire Brunch at Burley Manor in the New Forest — table-swap networking over brunch, 9:00–11:00am. Visitors from £32 + VAT. Book via Total Business Network. Search for TBN Hampshire brunch Burley Manor or New Forest business networking.',
    },
    {
      title: 'TBN Online',
      day: '2027-01-21',
      start: '09:00:00',
      end: '10:30:00',
      price: 'Free',
      format: 'Online',
      desc: 'TBN Online — free Total Business Network virtual networking, 9:00–10:30am. Book via totalbusinessnetwork.com/tbn-events.',
    },
    {
      title: 'TBN Bath Brunch',
      day: '2027-01-26',
      start: '09:00:00',
      end: '11:00:00',
      price: 'From £32 + VAT',
      venue: 'The Bath Townhouse (Coppa Club)',
      addressLine1: '18-19 Old Bond Street',
      city: 'Bath',
      postcode: 'BA1 1BP',
      format: 'In person',
      desc: 'TBN Bath Brunch at The Bath Townhouse / Coppa Club — structured networking brunch for Bath businesses, 9:00–11:00am. Visitors from £32 + VAT. Book via Total Business Network. Search for TBN Bath brunch Coppa Club or Bath Townhouse networking.',
    },
    {
      title: 'TBN Dorset Brunch',
      day: '2027-01-28',
      start: '09:00:00',
      end: '11:00:00',
      price: 'From £32 + VAT',
      venue: 'Bayside Business Centre',
      addressLine1: '48 Willis Way, Sovereign Business Park',
      city: 'Poole',
      postcode: 'BH15 3TB',
      format: 'In person',
      desc: 'TBN Dorset Brunch at Bayside Business Centre, Poole — table-swap networking with brunch, 9:00–11:00am. Visitors from £32 + VAT. Book via Total Business Network. Search for TBN Dorset brunch Poole or Total Business Network Dorset.',
    },
    {
      title: 'TBN Hampshire Brunch',
      day: '2027-02-11',
      start: '09:00:00',
      end: '11:00:00',
      price: 'From £32 + VAT',
      venue: 'Burley Manor',
      addressLine1: '1 Ringwood Road',
      city: 'Burley',
      postcode: 'BH24 4BS',
      format: 'In person',
      desc: 'TBN Hampshire Brunch at Burley Manor — New Forest networking brunch with Total Business Network, 9:00–11:00am. Visitors from £32 + VAT. Book via totalbusinessnetwork.com/tbn-events.',
    },
    {
      title: 'TBN Online',
      day: '2027-02-18',
      start: '09:00:00',
      end: '10:30:00',
      price: 'Free',
      format: 'Online',
      desc: 'TBN Online — free Total Business Network virtual networking, 9:00–10:30am. Book via totalbusinessnetwork.com/tbn-events.',
    },
    {
      title: 'TBN Bath Brunch',
      day: '2027-02-23',
      start: '09:00:00',
      end: '11:00:00',
      price: 'From £32 + VAT',
      venue: 'The Bath Townhouse (Coppa Club)',
      addressLine1: '18-19 Old Bond Street',
      city: 'Bath',
      postcode: 'BA1 1BP',
      format: 'In person',
      desc: 'TBN Bath Brunch at The Bath Townhouse / Coppa Club — structured networking brunch, 9:00–11:00am. Visitors from £32 + VAT. Book via Total Business Network.',
    },
    {
      title: 'TBN Dorset Brunch',
      day: '2027-02-25',
      start: '09:00:00',
      end: '11:00:00',
      price: 'From £32 + VAT',
      venue: 'Bayside Business Centre',
      addressLine1: '48 Willis Way, Sovereign Business Park',
      city: 'Poole',
      postcode: 'BH15 3TB',
      format: 'In person',
      desc: 'TBN Dorset Brunch at Bayside Business Centre, Poole — table-swap networking brunch, 9:00–11:00am. Visitors from £32 + VAT. Book via Total Business Network.',
    },
  ];

  for (const row of rows) {
    if (row.day < TODAY) continue;
    await publishOccurrences(
      sb,
      ORGS.tbn,
      {
        title: row.title,
        titleMatch: row.title + ' ' + row.day.slice(0, 7),
        bookingUrl: book,
        priceLabel: row.price,
        eventType: 'Meeting',
        eventFormat: row.format,
        venue: row.venue,
        addressLine1: row.addressLine1,
        city: row.city,
        postcode: row.postcode,
        description: row.desc,
      },
      [occ(row.day, row.start, row.end)],
      IMAGES.tbn
    );
  }
}

async function importTrusted(sb) {
  console.log('\n== Trusted Business Community ==');
  await refreshOrg(sb, ORGS.trusted, {
    listing_status: 'published',
    website: 'https://trustedbusinesscommunity.com/',
    email: 'info@trustedbusinesscommunity.com',
    contact_email: 'info@trustedbusinesscommunity.com',
    description:
      'Trusted Business Community Association — vetted online networking for values-driven business owners, with weekly community sessions and specialist hubs.',
    photo_url: IMAGES.trusted,
  });

  const book = 'https://trustedbusinesscommunity.com/business-networking/';
  const through = '2027-03-26';

  const monday = weekdaysBetween(TODAY, through, 1).filter((d) => d >= '2026-12-15');
  const thursday = weekdaysBetween(TODAY, through, 4);
  const friday = weekdaysBetween(TODAY, through, 5);

  // Monthly specials Dec 2026 – Mar 2027
  const western = [];
  const techTalk = [];
  const health = [];
  const marketplace = [];
  const startup = [];
  for (const [y, m] of [
    [2026, 12],
    [2027, 1],
    [2027, 2],
    [2027, 3],
  ]) {
    const w3 = nthWeekdayOfMonth(y, m, 3, 3);
    const tLast = nthWeekdayOfMonth(y, m, 4, -1);
    const tue1 = nthWeekdayOfMonth(y, m, 2, 1);
    const thu3 = nthWeekdayOfMonth(y, m, 4, 3);
    const tueLast = nthWeekdayOfMonth(y, m, 2, -1);
    if (w3 >= TODAY && w3 <= through) western.push(w3);
    if (tLast >= TODAY && tLast <= through) techTalk.push(tLast);
    if (tue1 >= TODAY && tue1 <= through) health.push(tue1);
    if (thu3 >= TODAY && thu3 <= through) marketplace.push(thu3);
    if (tueLast >= TODAY && tueLast <= through) startup.push(tueLast);
  }

  await publishOccurrences(
    sb,
    ORGS.trusted,
    {
      title: 'Love Mondays — Online Networking',
      titleMatch: 'Love Mondays — Online',
      bookingUrl: book,
      priceLabel: 'Guest pass / members',
      eventType: 'Meeting',
      eventFormat: 'Online',
      description:
        'Love Mondays with the Trusted Business Community — every Monday 6:30–7:30pm UK time. A relaxed online hour for business owners and professionals to start the week with conversation, ideas and introductions. Hosted by Kelly Thompson. Apply for a guest pass via trustedbusinesscommunity.com. Search for Trusted Business Community Love Mondays or online Monday networking.',
    },
    monday.map((d) => occ(d, '18:30:00', '19:30:00')),
    IMAGES.trusted,
    'FREQ=WEEKLY;BYDAY=MO'
  );

  await publishOccurrences(
    sb,
    ORGS.trusted,
    {
      title: 'The Thursday Edition — Online Networking',
      titleMatch: 'The Thursday Edition — Online',
      bookingUrl: book,
      priceLabel: 'Guest pass / members',
      eventType: 'Meeting',
      eventFormat: 'Online',
      description:
        'The Thursday Edition — Trusted Business Community online meeting every Thursday 9:00–10:00am UK time for conversation, introductions and collaboration. Hosted by Ian Reid. Guest passes available via trustedbusinesscommunity.com/business-networking. Search for Trusted Business Community Thursday Edition or online Thursday business networking.',
    },
    thursday.map((d) => occ(d, '09:00:00', '10:00:00')),
    IMAGES.trusted,
    'FREQ=WEEKLY;BYDAY=TH'
  );

  await publishOccurrences(
    sb,
    ORGS.trusted,
    {
      title: 'Friday Coffee Drop-In — Online Networking',
      titleMatch: 'Friday Coffee Drop-In — Online',
      bookingUrl: book,
      priceLabel: 'Guest pass / members',
      eventType: 'Meeting',
      eventFormat: 'Online',
      description:
        'Friday Coffee Drop-In — Trusted Business Community flagship weekly online session every Friday 9:00am–12:00 noon UK time. Drop in when you can, stay as long as you like for informal conversations. Hosted by Sean Hewitt, Ian Reid, Carolyn Hobbs & Sue Ellen. Guest passes via trustedbusinesscommunity.com. Search for Trusted Business Community Friday Coffee Drop-In.',
    },
    friday.map((d) => occ(d, '09:00:00', '12:00:00')),
    IMAGES.trusted,
    'FREQ=WEEKLY;BYDAY=FR'
  );

  await publishOccurrences(
    sb,
    ORGS.trusted,
    {
      title: 'International Western Business Growth Hub',
      titleMatch: 'International Western Business Growth',
      bookingUrl: book,
      priceLabel: 'Guest pass / members',
      eventType: 'Meeting',
      eventFormat: 'Online',
      description:
        'International Western Business Growth Hub — third Wednesday of the month, 4:30–6:00pm UK time. Cross-border online networking as one region ends its day and another begins. Hosted by Sean Hewitt. Join via Trusted Business Community. Search for Trusted Business Community Western Hub or international online business networking.',
    },
    western.map((d) => occ(d, '16:30:00', '18:00:00')),
    IMAGES.trusted,
    'FREQ=MONTHLY;BYDAY=3WE'
  );

  await publishOccurrences(
    sb,
    ORGS.trusted,
    {
      title: 'Simply Tech Talk',
      titleMatch: 'Simply Tech Talk',
      bookingUrl: book,
      priceLabel: 'Guest pass / members',
      eventType: 'Meeting',
      eventFormat: 'Online',
      industries: ['Tech'],
      description:
        'Simply Tech Talk — last Thursday of the month, 1:00–2:00pm UK time. Technology without unnecessary jargon: an hour on the tools and trends affecting businesses today. Hosted by Kelly Thompson for the Trusted Business Community. Search for Simply Tech Talk Trusted Business Community or online tech for business owners.',
    },
    techTalk.map((d) => occ(d, '13:00:00', '14:00:00')),
    IMAGES.trusted,
    'FREQ=MONTHLY;BYDAY=-1TH'
  );

  await publishOccurrences(
    sb,
    ORGS.trusted,
    {
      title: 'Health & Wellness Networking Hour',
      titleMatch: 'Health & Wellness Networking',
      bookingUrl: book,
      priceLabel: 'Free',
      eventType: 'Meeting',
      eventFormat: 'Online',
      description:
        'Health & Wellness — first Tuesday of the month from 5:30pm UK time. A free Trusted Business Community specialist hour for conversations around health, wellness and everyday business life. Hosted by Alison Dawkes. Open to the wider community via trustedbusinesscommunity.com.',
    },
    health.map((d) => occ(d, '17:30:00', '18:30:00')),
    IMAGES.trusted,
    'FREQ=MONTHLY;BYDAY=1TU'
  );

  await publishOccurrences(
    sb,
    ORGS.trusted,
    {
      title: 'The Marketplace Sales Floor',
      titleMatch: 'The Marketplace Sales Floor',
      bookingUrl: book,
      priceLabel: 'Free',
      eventType: 'Meeting',
      eventFormat: 'Online',
      description:
        'The Marketplace Sales Floor — third Thursday of the month from 6:00pm UK time. Free Trusted Business Community event focused on sales, the marketplace and turning opportunities into results. Hosted by Marc Burns. Join via trustedbusinesscommunity.com/business-networking.',
    },
    marketplace.map((d) => occ(d, '18:00:00', '19:00:00')),
    IMAGES.trusted,
    'FREQ=MONTHLY;BYDAY=3TH'
  );

  await publishOccurrences(
    sb,
    ORGS.trusted,
    {
      title: 'The StartUp Hub',
      titleMatch: 'The StartUp Hub',
      bookingUrl: book,
      priceLabel: 'Free',
      eventType: 'Meeting',
      eventFormat: 'Online',
      description:
        'The StartUp Hub — last Tuesday of the month from 1:00pm UK time. Free Trusted Business Community session for entrepreneurs with Sean Hewitt and a panel of experts on starting and growing a business. Join via trustedbusinesscommunity.com.',
    },
    startup.map((d) => occ(d, '13:00:00', '14:00:00')),
    IMAGES.trusted,
    'FREQ=MONTHLY;BYDAY=-1TU'
  );
}

async function importUkaic(sb) {
  console.log('\n== UK AI Council ==');
  await refreshOrg(sb, ORGS.ukaic, {
    listing_status: 'published',
    website: 'https://ukaic.org/',
    email: 'momidi@ukaic.org',
    contact_email: 'momidi@ukaic.org',
    industries: normalizeEventNicheTags(['Tech']),
    description:
      'UK AI Council — independent membership body for people shaping, deploying and governing AI across the UK, with roadshows, summits and working sessions.',
    photo_url: IMAGES.ukaic,
  });

  const book = 'https://ukaic.org/events';
  const rows = [
    {
      title: 'Experience AI: The UK Civic AI Summit',
      day: '2027-01-14',
      start: '09:30:00',
      end: '17:00:00',
      venue: 'University of Bedfordshire',
      addressLine1: 'Luton Campus',
      city: 'Luton',
      postcode: 'LU1 3JU',
      price: 'By invitation',
      bookingUrl: 'https://experienceai.co.uk/',
      desc: 'Experience AI: The UK Civic AI Summit at the University of Bedfordshire, Luton — Thursday 14 January 2027, 9:30am–5:00pm. Live demos, hands-on workshops and talks on civic AI for councils, public services and businesses. Attendance by invitation; request an invite via experienceai.co.uk. Search for UK Civic AI Summit Luton or Experience AI UK AI Council.',
    },
    {
      title: 'Putting AI to Work in Scotland: Glasgow Roadshow',
      day: '2027-01-21',
      start: '09:15:00',
      end: '18:00:00',
      venue: 'Barclays Eagle Labs Glasgow',
      addressLine1: '58 Kingston Street, Kinning Park',
      city: 'Glasgow',
      postcode: 'G5 8BP',
      price: 'Free afternoon',
      bookingUrl: book,
      desc: 'Putting AI to Work in Scotland — UK AI Council Glasgow roadshow at Barclays Eagle Labs (58 Kingston St, G5 8BP). Morning UK AI Foundation course (paid) and free afternoon talks, panels and networking until 6:00pm on 21 January 2027. Book via ukaic.org/events. Search for UK AI Council Glasgow roadshow or Eagle Labs AI networking Scotland.',
    },
    {
      title: 'UK AI Council Cardiff Roadshow',
      day: '2027-01-28',
      start: '09:30:00',
      end: '17:00:00',
      venue: 'Tramshed Tech',
      addressLine1: 'Pendyris Street',
      city: 'Cardiff',
      postcode: 'CF11 6BH',
      price: null,
      bookingUrl: book,
      desc: 'UK AI Council Cardiff roadshow at Tramshed Tech, Pendyris Street, Cardiff CF11 6BH — 28 January 2027. Part of the Council’s multi-city programme building AI capability across the UK. Details and booking via ukaic.org/events. Search for UK AI Council Cardiff Tramshed Tech or Wales AI networking roadshow.',
    },
    {
      title: 'UK AI Council Liverpool Roadshow',
      day: '2027-02-04',
      start: '09:30:00',
      end: '17:00:00',
      venue: 'Avenue HQ',
      addressLine1: '17 Mann Island',
      city: 'Liverpool',
      postcode: 'L3 1BP',
      price: null,
      bookingUrl: book,
      desc: 'UK AI Council Liverpool roadshow at Avenue HQ, 17 Mann Island, Liverpool L3 1BP — 4 February 2027. Working sessions and networking for people adopting, building and governing AI. Book via ukaic.org/events. Search for UK AI Council Liverpool Avenue HQ or Merseyside AI roadshow.',
    },
  ];

  for (const row of rows) {
    await publishOccurrences(
      sb,
      ORGS.ukaic,
      {
        title: row.title,
        titleMatch: row.title.slice(0, 32),
        bookingUrl: row.bookingUrl,
        priceLabel: row.price,
        eventType: 'Events',
        eventFormat: 'In person',
        industries: ['Tech'],
        venue: row.venue,
        addressLine1: row.addressLine1,
        city: row.city,
        postcode: row.postcode,
        description: row.desc,
      },
      [occ(row.day, row.start, row.end)],
      IMAGES.ukaic
    );
  }
}

async function importUkcw(sb) {
  console.log('\n== UK Construction Week ==');
  await refreshOrg(sb, ORGS.ukcw, {
    listing_status: 'published',
    website: 'https://www.ukconstructionweek.com/',
    email: 'kajal.ravalia@m10group.co.uk',
    contact_email: 'kajal.ravalia@m10group.co.uk',
    industries: normalizeEventNicheTags(['Construction', 'Property']),
    description:
      'UK Construction Week — the national construction and built environment shows at ExCeL London and NEC Birmingham, uniting specialist markets from retrofit to digitalisation.',
    photo_url: IMAGES.ukcw,
  });

  const niches = ['Construction', 'Property'];

  const londonDays = [
    { day: '2027-05-11', end: '17:00:00', label: 'Day 1' },
    { day: '2027-05-12', end: '17:00:00', label: 'Day 2' },
    { day: '2027-05-13', end: '16:00:00', label: 'Day 3' },
  ];
  for (const d of londonDays) {
    await publishOccurrences(
      sb,
      ORGS.ukcw,
      {
        title: `UK Construction Week London 2027 — ${d.label}`,
        titleMatch: `UK Construction Week London 2027 — ${d.label}`,
        bookingUrl: 'https://www.ukconstructionweek.com/london',
        priceLabel: 'Free for visitors',
        eventType: 'Events',
        eventFormat: 'In person',
        industries: niches,
        venue: 'ExCeL London',
        addressLine1: 'Royal Victoria Dock, 1 Western Gateway',
        city: 'London',
        postcode: 'E16 1XL',
        description: `UK Construction Week London 2027 ${d.label} at ExCeL London — nine specialist construction events under one roof (Futurebuild, Building Safety, MMC+, Digitalisation + AI and more). Open ${d.day === '2027-05-13' ? '10:00am–4:00pm' : '10:00am–5:00pm'}. Free for trade visitors; register via ukconstructionweek.com/london. Search for UKCW London 2027, ExCeL construction show or UK Construction Week London networking.`,
      },
      [occ(d.day, '10:00:00', d.end)],
      IMAGES.ukcw
    );
  }

  const brumDays = [
    { day: '2027-09-28', end: '17:00:00', label: 'Day 1' },
    { day: '2027-09-29', end: '17:00:00', label: 'Day 2' },
    { day: '2027-09-30', end: '16:00:00', label: 'Day 3' },
  ];
  for (const d of brumDays) {
    await publishOccurrences(
      sb,
      ORGS.ukcw,
      {
        title: `UK Construction Week Birmingham 2027 — ${d.label}`,
        titleMatch: `UK Construction Week Birmingham 2027 — ${d.label}`,
        bookingUrl: 'https://www.ukconstructionweek.com/birmingham',
        priceLabel: 'Free for visitors',
        eventType: 'Events',
        eventFormat: 'In person',
        industries: niches,
        venue: 'NEC Birmingham',
        addressLine1: 'North Avenue, Marston Green',
        city: 'Birmingham',
        postcode: 'B40 1NT',
        description: `UK Construction Week Birmingham 2027 ${d.label} at the NEC — The Construction Reset returns 28–30 September 2027 with stages, demos, Build Connect Lounge and supply-chain networking. Open ${d.day === '2027-09-30' ? '10:00am–4:00pm' : '10:00am–5:00pm'}. Free for trade visitors; details via ukconstructionweek.com/birmingham. Search for UKCW Birmingham 2027, NEC construction show or UK Construction Week Birmingham networking.`,
      },
      [occ(d.day, '10:00:00', d.end)],
      IMAGES.ukcw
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

  await importToast(sb);
  await importTorque(sb);
  await importTbn(sb);
  await importTrusted(sb);
  await importUkaic(sb);
  await importUkcw(sb);

  console.log('\nDone.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
