#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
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
const { assignUniqueOrganiserSlug } = require('../api/_lib/organiser-slug');

const ORG = '923f4aed-3d8a-49f6-a2e8-b266b18edb94';
const APPLY = process.argv.includes('--apply');
const API_PATH = path.join('/tmp', 'bpn-api.json');

function cleanImage(url) {
  const v = eventImageDbValue(url);
  return v ? v.split('?')[0] : null;
}

async function enrichGeo({ venue, addressLine1, city, postcode }) {
  let lat = null;
  let lng = null;
  const outcode = parseOutcode(postcode) || '';
  const derived = deriveLocationFields({ venue, addressLine1, city, postcode });
  if (postcode) {
    try {
      const geo = await geocodeUkPostcode(postcode);
      if (geo?.latitude != null) lat = geo.latitude;
      if (geo?.longitude != null) lng = geo.longitude;
      if (!city && geo?.city) city = geo.city;
    } catch (_) {}
  }
  const locationLabel = derived.location || city || venue || '';
  const regionSlug = resolveRegionSlug({ outcode, postcode, city, location: locationLabel }) || '';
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

async function applyLinkOut(sb, eventId, bookingUrl, priceLabel) {
  const { error } = await sb
    .from('events')
    .update({
      checkout_mode: CHECKOUT_LINK_OUT,
      external_booking_url: normalizeExternalBookingUrl(bookingUrl),
      external_price_label: normalizeExternalPriceLabel(priceLabel),
      ticket_sales_enabled: true,
    })
    .eq('id', eventId);
  if (error) console.warn('Link Out failed', eventId, error.message);
}

async function main() {
  if (!isSupabaseConfigured()) throw new Error('Missing Supabase');
  if (!fs.existsSync(API_PATH)) {
    // refresh API dump
    const res = await fetch(
      'https://www.eventbrite.co.uk/api/v3/organizers/27104233761/events/?status=live&order_by=start_asc&expand=venue',
      { headers: { 'User-Agent': 'Mozilla/5.0' } }
    );
    fs.writeFileSync(API_PATH, await res.text());
  }
  const sb = getSupabaseAdmin();
  const api = JSON.parse(fs.readFileSync(API_PATH, 'utf8'));
  const raw = (api.events || []).slice().sort((a, b) => String(a.start.local).localeCompare(String(b.start.local)));
  const christmas = raw.find((e) => /christmas/i.test(e.name?.text || ''));
  const monthly = raw.filter((e) => !/christmas/i.test(e.name?.text || ''));

  console.log(APPLY ? 'APPLY' : 'DRY-RUN', 'monthly', monthly.length, 'christmas', !!christmas);
  if (APPLY) await assignUniqueOrganiserSlug(sb, ORG, 'Bay Property Network');

  const seriesImg =
    cleanImage(monthly[0]?.logo?.original?.url || monthly[0]?.logo?.url) ||
    'https://cdn.evbuc.com/images/1197237484/303928345452/1/original.20190920-103010';
  const bath = monthly.find((e) => e.venue?.name)?.venue;
  const venue = bath?.name || 'The Bath Morecambe';
  const addr = bath?.address?.address_1 || '5-7 Northumberland Street';
  const city = bath?.address?.city || 'Morecambe';
  const pc = bath?.address?.postal_code || 'LA4 4AU';
  const geo = await enrichGeo({ venue, addressLine1: addr, city, postcode: pc });
  const desc =
    'Property networking for the Lancaster and Morecambe Bay area. Bay Property Network meets on the last Wednesday of every month from 7.30pm — free to attend. Hosted by Katie Banks and Peter Baker.';

  const occurrences = monthly.map((e) => ({
    date: e.start.local,
    endDate: e.end.local,
    _url: e.url,
  }));

  if (!APPLY) {
    console.log(
      'would create series occ',
      occurrences.map((o) => o.date.slice(0, 10)).join(', ')
    );
  } else {
    const { data: existing } = await sb
      .from('events')
      .select('id, starts_at, series_group_id, title')
      .eq('organiser_id', ORG)
      .eq('title', 'Bay Property Network')
      .gte('starts_at', new Date().toISOString())
      .neq('status', 'cancelled');
    const existingDates = new Set((existing || []).map((r) => String(r.starts_at).slice(0, 10)));
    const missing = occurrences.filter((o) => !existingDates.has(o.date.slice(0, 10)));
    let seriesId =
      (existing || []).map((r) => r.series_group_id).find(Boolean) ||
      resolveSeriesGroupId(null, Math.max(occurrences.length, 1));
    console.log('existing', (existing || []).length, 'missing', missing.length);

    const base = {
      title: 'Bay Property Network',
      groupId: ORG,
      type: 'Networking',
      eventFormat: 'In person',
      listingStatus: 'published',
      description: desc,
      venue: geo.venue,
      addressLine1: geo.addressLine1,
      city: geo.city,
      postcode: geo.postcode,
      attendanceMode: 'tickets',
      photoUrl: seriesImg,
      seriesGroupId: seriesId,
    };

    let created = [];
    if (missing.length) {
      if ((existing || []).length) {
        await sb
          .from('events')
          .update({ series_group_id: seriesId })
          .in(
            'id',
            existing.map((e) => e.id)
          );
      }
      if (missing.length === 1) {
        created = [
          await createEvent({
            ...base,
            seriesGroupId: seriesId,
            date: missing[0].date,
            endDate: missing[0].endDate,
          }),
        ];
      } else {
        const result = await createEventsForOccurrences(
          { ...base, seriesGroupId: seriesId },
          missing,
          seriesId,
          existing?.[0]?.id || null
        );
        created = result.events;
      }
    }

    for (const ev of created) {
      const key = String(ev.starts_at || '').slice(0, 10);
      const occ = occurrences.find((o) => o.date.slice(0, 10) === key);
      const patch = {
        city: geo.city,
        postcode: geo.postcode,
        outcode: geo.outcode || null,
        venue: geo.venue,
        address: geo.addressLine1,
        location_label: `${venue}, ${addr}, ${city} ${pc}`,
        region_slug: geo.regionSlug || null,
        status: 'published',
        approval_status: 'Approved',
        series_group_id: seriesId,
        image_url: eventImageDbValue(seriesImg),
        photo_url: eventImageDbValue(seriesImg),
      };
      if (geo.lat != null) {
        patch.latitude = geo.lat;
        patch.longitude = geo.lng;
      }
      await sb.from('events').update(patch).eq('id', ev.id);
      await applyLinkOut(
        sb,
        ev.id,
        occ?._url || 'https://www.eventbrite.co.uk/o/bay-property-network-27104233761',
        'Free'
      );
      console.log('  · series', key);
    }
    for (const row of existing || []) {
      const key = String(row.starts_at).slice(0, 10);
      const occ = occurrences.find((o) => o.date.slice(0, 10) === key);
      if (occ) await applyLinkOut(sb, row.id, occ._url, 'Free');
    }
    console.log('series published', created.length, 'new dates');
  }

  if (christmas) {
    const v = christmas.venue || {};
    const cAddr = v.address || {};
    const cGeo = await enrichGeo({
      venue: v.name || 'The Morecambe Hotel',
      addressLine1: cAddr.address_1 || '25 Lord Street',
      city: cAddr.city || 'Morecambe',
      postcode: cAddr.postal_code || 'LA4 5HX',
    });
    const cImg = cleanImage(christmas.logo?.original?.url || christmas.logo?.url) || seriesImg;
    if (!APPLY) {
      console.log('would create Christmas Do', christmas.start.local);
    } else {
      const { data: ex } = await sb
        .from('events')
        .select('id')
        .eq('organiser_id', ORG)
        .ilike('title', 'Bay Property Network: Christmas%')
        .gte('starts_at', '2026-12-01')
        .limit(1);
      if (ex?.length) {
        await applyLinkOut(sb, ex[0].id, christmas.url, 'Free');
        console.log('  · christmas already listed');
      } else {
        const one = await createEvent({
          title: 'Bay Property Network: Christmas Do!',
          groupId: ORG,
          type: 'Networking',
          eventFormat: 'In person',
          listingStatus: 'published',
          description:
            'Bay Property Network Christmas Do! Free property networking for the Lancaster and Morecambe Bay area at The Morecambe Hotel.',
          venue: cGeo.venue,
          addressLine1: cGeo.addressLine1,
          city: cGeo.city,
          postcode: cGeo.postcode,
          attendanceMode: 'tickets',
          photoUrl: cImg,
          date: christmas.start.local,
          endDate: christmas.end.local,
          seriesGroupId: resolveSeriesGroupId(null, 1),
        });
        await sb
          .from('events')
          .update({
            city: cGeo.city,
            postcode: cGeo.postcode,
            outcode: cGeo.outcode || null,
            venue: cGeo.venue,
            address: cGeo.addressLine1,
            location_label: `${cGeo.venue}, ${cGeo.addressLine1}, ${cGeo.city} ${cGeo.postcode}`,
            region_slug: cGeo.regionSlug || null,
            status: 'published',
            approval_status: 'Approved',
            image_url: eventImageDbValue(cImg),
            photo_url: eventImageDbValue(cImg),
            ...(cGeo.lat != null ? { latitude: cGeo.lat, longitude: cGeo.lng } : {}),
          })
          .eq('id', one.id);
        await applyLinkOut(sb, one.id, christmas.url, 'Free');
        console.log('  · christmas', christmas.start.local.slice(0, 10));
      }
    }
  }
  console.log('Done.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
