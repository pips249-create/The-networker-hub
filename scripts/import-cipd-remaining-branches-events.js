#!/usr/bin/env node
/**
 * UK Link Outs: remaining CIPD regional branches (North Yorkshire + rest).
 * Creates organisers even when the Eventbrite calendar is currently empty.
 *
 * Usage:
 *   node scripts/import-cipd-remaining-branches-events.js
 *   node scripts/import-cipd-remaining-branches-events.js --apply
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
const { normalizeEventNicheTags } = require('../api/_lib/event-niche-tags');

const APPLY = process.argv.includes('--apply');
const FILES = [
  {
    sourcePrefix: 'cipd-bedfordshire-and-milton-keynes',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-bedfordshire-and-milton-keynes-branch.json'),
  },
  {
    sourcePrefix: 'cipd-channel-islands',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-channel-islands-branch.json'),
  },
  {
    sourcePrefix: 'cipd-chiltern',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-chiltern-branch.json'),
  },
  {
    sourcePrefix: 'cipd-coventry-and-warwickshire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-coventry-and-warwickshire-branch.json'),
  },
  {
    sourcePrefix: 'cipd-derbyshire-and-nottinghamshire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-derbyshire-and-nottinghamshire-branch.json'),
  },
  {
    sourcePrefix: 'cipd-east-london-and-docklands',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-east-london-and-docklands-branch.json'),
  },
  {
    sourcePrefix: 'cipd-essex-and-ipswich',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-essex-and-ipswich-branch.json'),
  },
  {
    sourcePrefix: 'cipd-gibraltar',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-gibraltar-group.json'),
  },
  {
    sourcePrefix: 'cipd-gloucestershire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-gloucestershire-branch.json'),
  },
  {
    sourcePrefix: 'cipd-hereford-and-worcester',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-hereford-and-worcester-branch.json'),
  },
  {
    sourcePrefix: 'cipd-hertfordshire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-hertfordshire-branch.json'),
  },
  {
    sourcePrefix: 'cipd-isle-of-man',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-isle-of-man-group.json'),
  },
  {
    sourcePrefix: 'cipd-kent',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-kent-branch.json'),
  },
  {
    sourcePrefix: 'cipd-leicestershire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-leicestershire-branch.json'),
  },
  {
    sourcePrefix: 'cipd-lincolnshire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-lincolnshire-branch.json'),
  },
  {
    sourcePrefix: 'cipd-merseyside-and-north-cheshire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-merseyside-and-north-cheshire-branch.json'),
  },
  {
    sourcePrefix: 'cipd-mid-and-north-anglia',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-mid-and-north-anglia-branch.json'),
  },
  {
    sourcePrefix: 'cipd-mid-and-north-wales',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-mid-and-north-wales-branch.json'),
  },
  {
    sourcePrefix: 'cipd-mid-scotland',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-mid-scotland-branch.json'),
  },
  {
    sourcePrefix: 'cipd-north-scotland-and-islands',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-north-scotland-and-islands-branch.json'),
  },
  {
    sourcePrefix: 'cipd-north-staffs-and-south-cheshire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-north-staffs-and-south-cheshire-branch.json'),
  },
  {
    sourcePrefix: 'cipd-north-yorkshire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-north-yorkshire-branch.json'),
  },
  {
    sourcePrefix: 'cipd-northamptonshire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-northamptonshire-branch.json'),
  },
  {
    sourcePrefix: 'cipd-northern-ireland',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-northern-ireland-branch.json'),
  },
  {
    sourcePrefix: 'cipd-shropshire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-shropshire-branch.json'),
  },
  {
    sourcePrefix: 'cipd-south-east-london',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-south-east-london-branch.json'),
  },
  {
    sourcePrefix: 'cipd-south-east-of-scotland',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-south-east-of-scotland-branch.json'),
  },
  {
    sourcePrefix: 'cipd-south-east-wales',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-south-east-wales-branch.json'),
  },
  {
    sourcePrefix: 'cipd-south-london',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-south-london-branch.json'),
  },
  {
    sourcePrefix: 'cipd-south-west-wales',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-south-west-wales-branch.json'),
  },
  {
    sourcePrefix: 'cipd-south-yorkshire-and-district',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-south-yorkshire-and-district-branch.json'),
  },
  {
    sourcePrefix: 'cipd-surrey-and-north-hampshire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-surrey-and-north-hampshire-branch.json'),
  },
  {
    sourcePrefix: 'cipd-sussex',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-sussex-branch.json'),
  },
  {
    sourcePrefix: 'cipd-swindon-and-north-wiltshire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-swindon-and-north-wiltshire-branch.json'),
  },
  {
    sourcePrefix: 'cipd-tees-valley',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-tees-valley-branch.json'),
  },
  {
    sourcePrefix: 'cipd-thames-valley',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-thames-valley-branch.json'),
  },
  {
    sourcePrefix: 'cipd-wales',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-wales.json'),
  },
  {
    sourcePrefix: 'cipd-wessex',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-wessex-branch.json'),
  },
  {
    sourcePrefix: 'cipd-west-london',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-west-london-branch.json'),
  },
  {
    sourcePrefix: 'cipd-west-of-england',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-west-of-england-branch.json'),
  },
  {
    sourcePrefix: 'cipd-west-of-scotland',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-west-of-scotland-branch.json'),
  },
  {
    sourcePrefix: 'cipd-west-yorkshire',
    path: path.join(__dirname, 'data', 'cipd-remaining-cipd-west-yorkshire-branch.json'),
  }
];

function cleanImage(url) {
  const v = eventImageDbValue(url);
  return v ? v.split('?')[0] : null;
}

function sourceId(prefix, organiserId, day, title) {
  return (
    prefix +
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

async function ensureOrg(sb, block) {
  const name = block.organiserName;
  const { data: existing } = await sb
    .from('organisers')
    .select('id, name, listing_status, website, photo_url')
    .ilike('name', name)
    .limit(5);
  let org = (existing || []).find(
    (o) => String(o.name || '').toLowerCase() === name.toLowerCase()
  );
  if (!org && existing && existing[0]) org = existing[0];

  if (!APPLY) {
    console.log(org ? '  · org exists: ' + org.id : '  · would create organiser: ' + name);
    return org ? org.id : null;
  }

  if (!org) {
    org = await createGroup({
      name,
      website: block.website || null,
      description: block.description || null,
      listingStatus: 'published',
      verificationStatus: 'Pending',
      industries: normalizeEventNicheTags(block.industries || []),
      logoUrl: block.logoUrl || null,
    });
    console.log('  · created organiser ' + org.id);
  } else {
    const patch = {
      listing_status: 'published',
      website: block.website || org.website,
      description: block.description || null,
    };
    if (block.industries) patch.industries = normalizeEventNicheTags(block.industries);
    if (block.logoUrl && !org.photo_url) patch.photo_url = block.logoUrl;
    const { error } = await sb.from('organisers').update(patch).eq('id', org.id);
    if (error) console.warn('    org patch failed', error.message);
    else console.log('  · updated organiser ' + org.id);
  }

  await assignUniqueOrganiserSlug(sb, org.id, name);
  return org.id;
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

function bookingForDay(spec, day) {
  const hit = (spec.dates || []).find((d) => d.day === day);
  return (hit && (hit.url || hit.website)) || spec.bookingUrl;
}

async function publishSeries(sb, organiserId, spec, sourcePrefix) {
  const imageUrl = cleanImage(spec.imageUrl);
  if (!imageUrl) {
    console.log('  · skip (no image): ' + spec.title);
    return null;
  }

  const niches = normalizeEventNicheTags(spec.industries || []);
  const occurrences = (spec.dates || []).map((d) => ({
    date: d.day + 'T' + (d.start || '09:00:00'),
    endDate: d.day + 'T' + (d.end || '17:00:00'),
  }));
  if (!occurrences.length) {
    console.log('  · skip (no dates): ' + spec.title);
    return null;
  }

  const plan = await planSeriesDateUpsert(sb, {
    organiserId,
    titlePrefix: spec.titleMatch || spec.title.slice(0, 28),
    occurrences,
    apply: APPLY,
  });

  if (plan.allDatesExist) {
    console.log('  · skip (already listed): ' + spec.title);
    if (APPLY) {
      for (const row of plan.existingRows || []) {
        const day = String(row.starts_at || '').slice(0, 10);
        await applyLinkOut(
          sb,
          row.id,
          bookingForDay(spec, day),
          spec.priceLabel,
          sourceId(sourcePrefix, organiserId, day, spec.title)
        );
        await sb
          .from('events')
          .update({
            image_url: eventImageDbValue(imageUrl),
            photo_url: eventImageDbValue(imageUrl),
            description: spec.description,
            event_type: spec.eventType || 'Meeting',
            industries: niches,
          })
          .eq('id', row.id);
      }
    }
    return plan.existingRows[0] || null;
  }

  const geo = await enrichGeo(spec);
  const base = {
    title: spec.title,
    groupId: organiserId,
    type: spec.eventType || 'Meeting',
    eventFormat: spec.eventFormat || 'In person',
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
  if (!APPLY) {
    console.log(
      '  · would publish: ' +
        spec.title +
        ' × ' +
        toCreate.length +
        ' | ' +
        (spec.eventType || 'Meeting') +
        ' | ' +
        spec.priceLabel +
        (niches.length ? ' | ' + niches.join(', ') : '')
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
    const result = await createEventsForOccurrences(base, toCreate, seriesGroupId);
    events = (result && result.events) || [];
  }

  for (const ev of events) {
    const day = String(ev.date || ev.starts_at || '').slice(0, 10);
    const patch = {
      location_label: geo.location || (spec.eventFormat === 'Online' ? 'Online' : geo.city),
      status: 'published',
      approval_status: 'Approved',
      series_group_id: seriesGroupId,
      image_url: eventImageDbValue(imageUrl),
      photo_url: eventImageDbValue(imageUrl),
      event_type: spec.eventType || 'Meeting',
      description: spec.description,
      industries: niches,
    };
    if (spec.eventFormat === 'Online') {
      patch.city = null;
      patch.venue = null;
      patch.meeting_type = 'Online';
    } else {
      if (geo.city) patch.city = geo.city;
      if (geo.venue) patch.venue = geo.venue;
      if (geo.addressLine1) patch.address = geo.addressLine1;
      if (geo.postcode) patch.postcode = geo.postcode;
      if (geo.outcode) patch.outcode = geo.outcode;
      if (geo.regionSlug) patch.region_slug = geo.regionSlug;
      if (geo.lat != null) patch.latitude = geo.lat;
      if (geo.lng != null) patch.longitude = geo.lng;
      patch.meeting_type = 'In person';
    }
    const { error } = await sb.from('events').update(patch).eq('id', ev.id);
    if (error) console.warn('    patch failed', ev.id, error.message);
    await applyLinkOut(
      sb,
      ev.id,
      bookingForDay(spec, day || String(toCreate[0].date).slice(0, 10)),
      spec.priceLabel,
      sourceId(sourcePrefix, organiserId, day || String(toCreate[0].date).slice(0, 10), spec.title)
    );
  }

  console.log('  · published ' + events.length + ': ' + spec.title);
  return events[0];
}

async function main() {
  if (!isSupabaseConfigured()) {
    console.error('Missing Supabase env');
    process.exit(1);
  }
  const sb = getSupabaseAdmin();
  console.log(APPLY ? 'APPLY mode' : 'DRY-RUN');

  let orgCount = 0;
  let seriesCount = 0;
  let dateCount = 0;

  for (const file of FILES) {
    const raw = JSON.parse(fs.readFileSync(file.path, 'utf8'));
    const dates = (raw.events || []).reduce((n, e) => n + (e.dates || []).length, 0);
    console.log('\n== ' + raw.organiserName + ' == (' + (raw.events || []).length + ' series / ' + dates + ' dates)');
    const organiserId = await ensureOrg(sb, raw);
    orgCount += 1;
    for (const ev of raw.events || []) {
      seriesCount += 1;
      dateCount += (ev.dates || []).length;
      await publishSeries(sb, organiserId, ev, file.sourcePrefix);
    }
  }

  console.log('\nSummary: ' + orgCount + ' organisers, ' + seriesCount + ' series, ' + dateCount + ' dates');
  console.log(APPLY ? 'Done.' : 'Re-run with --apply to write.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
