#!/usr/bin/env node
/**
 * Derby Property Meet (no email) + Brand Backie AI Marketing Suite Link Outs.
 *
 * Usage:
 *   node scripts/import-dpm-brand-backie-events.js
 *   node scripts/import-dpm-brand-backie-events.js --apply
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
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');
const { planSeriesDateUpsert } = require('./lib/coverage-event-upsert');
const { normalizeEventType } = require('../api/_lib/event-types');

const APPLY = process.argv.includes('--apply');
const SOURCE_PREFIX = 'dpm-bb';
const BRAND_BACKIE_ORG = 'cb3b8038-633c-451b-a3bc-0dd6c70b50f0';
const EB_ORG_ID = '115971701801';
const TS_BOOK = 'https://www.ticketsource.com/Derby-Property-Meet';

function cleanImage(url) {
  const v = eventImageDbValue(url);
  return v ? v.split('?')[0] : null;
}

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

function secondWednesdays(year, fromMonth, toMonth) {
  const out = [];
  for (let m = fromMonth; m <= toMonth; m++) {
    const d = new Date(Date.UTC(year, m - 1, 1));
    let count = 0;
    while (d.getUTCMonth() === m - 1) {
      if (d.getUTCDay() === 3) {
        count += 1;
        if (count === 2) {
          out.push(d.toISOString().slice(0, 10));
          break;
        }
      }
      d.setUTCDate(d.getUTCDate() + 1);
    }
  }
  return out;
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
    } catch (_) {
      /* optional */
    }
  }
  const locationLabel =
    String(spec.locationLabel || '').trim() || derived.location || city || venue || '';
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
  const patch = {
    checkout_mode: CHECKOUT_LINK_OUT,
    external_booking_url: normalizeExternalBookingUrl(bookingUrl),
    external_price_label: normalizeExternalPriceLabel(priceLabel),
    ticket_sales_enabled: true,
  };
  if (airtableId) patch.airtable_id = airtableId;
  const { error } = await sb.from('events').update(patch).eq('id', eventId);
  if (error) console.warn('Link Out failed', eventId, error.message);
}

async function ensureDerbyOrg(sb) {
  const { data: existing } = await sb
    .from('organisers')
    .select('id,name,listing_status,website')
    .ilike('name', 'Derby Property Meet')
    .maybeSingle();
  if (existing && existing.id) {
    if (APPLY) {
      await sb
        .from('organisers')
        .update({
          listing_status: 'published',
          website: 'https://derbypropertymeet.co.uk/',
          photo_url:
            'https://derbypropertymeet.co.uk/wp-content/uploads/2022/04/Gold-and-black-classic-real-estate-agent-logo-e1651181081743.png',
          description:
            'Independent property networking every 2nd Wednesday of the month at Nelsons Solicitors in Derby — landlords, developers, investors and trade experts welcome.',
          email: null,
          contact_email: null,
        })
        .eq('id', existing.id);
      await assignUniqueOrganiserSlug(sb, existing.id, 'derby-property-meet');
    }
    console.log('  · Derby Property Meet organiser ' + existing.id);
    return existing.id;
  }
  if (!APPLY) {
    console.log('  · would create Derby Property Meet');
    return null;
  }
  const created = await createGroup({
    name: 'Derby Property Meet',
    website: 'https://derbypropertymeet.co.uk/',
    description:
      'Independent property networking every 2nd Wednesday of the month at Nelsons Solicitors in Derby — landlords, developers, investors and trade experts welcome.',
    contactEmail: null,
    listingStatus: 'published',
    verificationStatus: 'Pending',
  });
  await sb
    .from('organisers')
    .update({
      email: null,
      contact_email: null,
      photo_url:
        'https://derbypropertymeet.co.uk/wp-content/uploads/2022/04/Gold-and-black-classic-real-estate-agent-logo-e1651181081743.png',
    })
    .eq('id', created.id);
  await assignUniqueOrganiserSlug(sb, created.id, 'derby-property-meet');
  console.log('  · created Derby Property Meet (' + created.id + ')');
  return created.id;
}

async function ensureBrandBackie(sb, photoUrl) {
  const patch = {
    listing_status: 'published',
    website: 'https://brandbackie.com/',
    name: 'Brand Backie AI Marketing Suite',
  };
  if (photoUrl) patch.photo_url = photoUrl;
  await sb.from('organisers').update(patch).eq('id', BRAND_BACKIE_ORG);
  if (APPLY) await assignUniqueOrganiserSlug(sb, BRAND_BACKIE_ORG, 'brand-backie-ai-marketing-suite');
  console.log('  · Brand Backie organiser ' + BRAND_BACKIE_ORG);
  return BRAND_BACKIE_ORG;
}

async function publishSeries(sb, spec) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) throw new Error('Missing image for ' + spec.title);
  const occurrences = spec.occurrences || [];
  if (!occurrences.length) return [];

  const plan = await planSeriesDateUpsert(sb, {
    organiserId: spec.organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 36),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log('  · skip series (all dates listed): ' + spec.title);
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        await applyLinkOut(
          sb,
          row.id,
          spec.bookingUrlForDate ? spec.bookingUrlForDate(day) : spec.bookingUrl,
          spec.priceLabel,
          sourceId(spec.organiserId, day, spec.title)
        );
        await sb
          .from('events')
          .update({
            image_url: eventImageDbValue(imageUrl),
            photo_url: eventImageDbValue(imageUrl),
            event_type: normalizeEventType(spec.eventType || 'Meeting'),
            description: spec.description,
          })
          .eq('id', row.id);
      }
    }
    return plan.existingRows || [];
  }

  const geo = await enrichGeo(spec);
  const base = {
    title: spec.title,
    groupId: spec.organiserId,
    type: normalizeEventType(spec.eventType || 'Meeting'),
    eventFormat: spec.eventFormat || 'In person',
    listingStatus: 'published',
    description: spec.description,
    venue: geo.venue,
    addressLine1: geo.addressLine1,
    city: geo.city,
    postcode: geo.postcode,
    attendanceMode: 'tickets',
    photoUrl: imageUrl,
  };

  const toCreate = plan.isNewSeries ? occurrences : plan.missing;
  if (!APPLY) {
    console.log(
      '  · would publish series: ' +
        spec.title +
        ' × ' +
        toCreate.length +
        ' | ' +
        (spec.priceLabel || '') +
        ' | ' +
        base.type
    );
    return [];
  }

  const seriesGroupId =
    plan.seriesGroupId || resolveSeriesGroupId(null, toCreate.length + plan.existingRows.length);
  let events;
  if (toCreate.length === 1) {
    events = [
      await createEvent({
        ...base,
        date: toCreate[0].date,
        endDate: toCreate[0].endDate,
        seriesGroupId,
      }),
    ];
  } else {
    const created = await createEventsForOccurrences(base, toCreate, seriesGroupId);
    events = (created && created.events) || [];
  }

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const day = String(ev.date || ev.starts_at || (toCreate[i] && toCreate[i].date) || '').slice(
      0,
      10
    );
    const booking =
      (toCreate.find((o) => String(o.date).slice(0, 10) === day) || toCreate[i] || {})._url ||
      (spec.bookingUrlForDate ? spec.bookingUrlForDate(day) : spec.bookingUrl);
    await applyLinkOut(
      sb,
      ev.id,
      booking,
      spec.priceLabel,
      sourceId(spec.organiserId, day, spec.title)
    );
    if (geo.lat != null || geo.lng != null || geo.regionSlug || geo.outcode) {
      await sb
        .from('events')
        .update({
          latitude: geo.lat,
          longitude: geo.lng,
          outcode: geo.outcode || null,
          region_slug: geo.regionSlug || null,
          location_label: geo.location || null,
        })
        .eq('id', ev.id);
    }
  }
  console.log('  · published: ' + spec.title + ' × ' + events.length);
  return events;
}

async function fetchBrandBackieEvents() {
  const url =
    'https://www.eventbrite.co.uk/api/v3/organizers/' +
    EB_ORG_ID +
    '/events/?status=live&order_by=start_asc&expand=venue';
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error('Eventbrite HTTP ' + res.status);
  const data = await res.json();
  return data.events || [];
}

function brandBackieMeta(name) {
  const n = String(name || '');
  if (/saturday social/i.test(n)) {
    return {
      title: 'Brand Backie — Saturday Social Networking (London)',
      titleMatch: 'Brand Backie — Saturday Social Networking',
      priceLabel: 'From £15',
      description:
        'Saturday evening networking for digital marketing, growth, AI and tech professionals at Middle Eight Hotel, Covent Garden. Open to guests — meet peers over drinks and practical conversations.',
    };
  }
  if (/growth\s*&\s*ai|growth & ai/i.test(n)) {
    return {
      title: 'Brand Backie — Growth & AI Networking (London)',
      titleMatch: 'Brand Backie — Growth & AI Networking',
      priceLabel: 'From £5',
      description:
        'Midweek networking for digital marketing, growth, AI and business professionals in central London. Connect with marketers, founders and tech peers — guests welcome.',
    };
  }
  return {
    title: 'Brand Backie — AI Marketing Networking (Canary Wharf)',
    titleMatch: 'Brand Backie — AI Marketing Networking',
    priceLabel: 'Free',
    description:
      'Free digital marketing and AI networking evening at Qibo Skybar, Canary Wharf. Meet marketers, business owners and tech professionals working with AI — no membership required.',
  };
}

async function main() {
  if (!isSupabaseConfigured()) throw new Error('Missing Supabase');
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY' : 'DRY-RUN');

  console.log('\n== Derby Property Meet ==');
  const dpmId = await ensureDerbyOrg(sb);
  const dpmDates = ['2026-12-09', ...secondWednesdays(2027, 1, 6)];
  const dpmImage =
    'https://derbypropertymeet.co.uk/wp-content/uploads/2022/04/Gold-and-black-classic-real-estate-agent-logo-e1651181081743.png';
  if (!dpmId) {
    console.log(
      '  · would publish Derby Property Meet × ' + dpmDates.length + ' | £20 | Meeting'
    );
  } else {
    await publishSeries(sb, {
      organiserId: dpmId,
      title: 'Derby Property Meet',
      titleMatch: 'Derby Property Meet',
      eventType: 'Meeting',
      eventFormat: 'In person',
      priceLabel: '£20',
      bookingUrl: TS_BOOK,
      imageUrl: dpmImage,
      venue: 'Nelsons Solicitors',
      addressLine1: 'Sterne House, Lodge Lane',
      city: 'Derby',
      postcode: 'DE1 3WD',
      locationLabel: 'Nelsons Solicitors, Sterne House, Lodge Lane, Derby DE1 3WD',
      description:
        'Independent property networking every 2nd Wednesday of the month at Nelsons Solicitors in Derby. Landlords, developers, investors and trade experts welcome — keynote speakers, Q&A and introductions. Networking from 6pm; formal start 7pm.',
      occurrences: dpmDates.map((day) => ({
        date: day + 'T18:00:00',
        endDate: day + 'T21:00:00',
      })),
    });
  }

  console.log('\n== Brand Backie AI Marketing Suite ==');
  const ebEvents = await fetchBrandBackieEvents();
  console.log('  · Eventbrite live events:', ebEvents.length);
  const groups = new Map();
  for (const e of ebEvents) {
    const meta = brandBackieMeta(e.name?.text || '');
    const key = meta.title;
    if (!groups.has(key)) {
      const v = e.venue || {};
      const addr = v.address || {};
      groups.set(key, {
        meta,
        venue: v.name || '',
        addressLine1: addr.address_1 || '',
        city: addr.city || 'London',
        postcode: addr.postal_code || '',
        imageUrl: cleanImage(e.logo?.original?.url || e.logo?.url),
        occurrences: [],
      });
    }
    const g = groups.get(key);
    if (!g.imageUrl) g.imageUrl = cleanImage(e.logo?.original?.url || e.logo?.url);
    g.occurrences.push({
      date: e.start.local || e.start.utc,
      endDate: e.end.local || e.end.utc,
      _url: e.url,
    });
  }

  const firstImg = [...groups.values()].map((g) => g.imageUrl).find(Boolean);
  await ensureBrandBackie(sb, firstImg);

  for (const [, g] of groups) {
    await publishSeries(sb, {
      organiserId: BRAND_BACKIE_ORG,
      title: g.meta.title,
      titleMatch: g.meta.titleMatch,
      eventType: 'Meeting',
      eventFormat: 'In person',
      priceLabel: g.meta.priceLabel,
      bookingUrl: g.occurrences[0]?._url,
      bookingUrlForDate: (day) => {
        const hit = g.occurrences.find((o) => String(o.date).slice(0, 10) === day);
        return (hit && hit._url) || g.occurrences[0]?._url;
      },
      imageUrl: g.imageUrl,
      venue: g.venue,
      addressLine1: g.addressLine1,
      city: g.city,
      postcode: g.postcode,
      description: g.meta.description,
      occurrences: g.occurrences,
    });
  }

  console.log(APPLY ? '\nDone.' : '\nRe-run with --apply to write.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
