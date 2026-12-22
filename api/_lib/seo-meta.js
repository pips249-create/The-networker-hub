/**
 * Dynamic SEO / AEO meta for public event and organiser pages.
 */
const {
  siteOrigin,
  buildSchemaGraph,
  buildBreadcrumbListSchema,
  buildSchemaGraphFromParts,
} = require('./hubert-seo');
const { getStaticPageConfig } = require('./seo-static-pages');
const { getSupabaseAdmin, isSupabaseConfigured } = require('./supabase');
const {
  fetchPublishedEventBySlug,
  fetchEventRowBySlugLoose,
  rowToEvent,
  isPublicEvent,
  isEventPast,
} = require('./supabase-events');
const { getPublicOrganiserForSeo } = require('./supabase-organisers-browse');
const { publicEventSlug } = require('./event-slug');
const { publicOrganiserSlug } = require('./organiser-slug');
const { publicOpportunitySlug } = require('./opportunity-slug');
const { eventImageUrl } = require('./event-image');
const { getNetworkingRegion } = require('./networking-regions');

function formatEventDateLong(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return d.toLocaleDateString('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  } catch (e) {
    return '';
  }
}

function networkingPathForCity(city) {
  const key = String(city || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-');
  if (!key) return '';
  const region = getNetworkingRegion(key);
  return region ? region.path : '';
}
const { buildNetworkingRegionSsr } = require('./networking-region-ssr');
const { buildCityEditorialBlocks } = require('./networking-city-editorial');
const {
  buildNetworkingRegionSeoCopy,
  buildNetworkingRegionFaqSchema,
} = require('./networking-region-content');
const { getOpportunityIndustry } = require('./opportunity-industries');
const { countPublishedOpportunitiesByCategory } = require('./opportunity-industry-ssr');
const {
  buildOpportunityIndustrySeoCopy,
  buildOpportunityIndustryFaqSchema,
} = require('./opportunity-industry-content');
const { getPublicRankingLeaderboard } = require('./organiser-ranking-snapshot');
const { rankingBadgeImageUrl } = require('./ranking-badge-svg');
const { OG_SHARE_IMAGE } = require('./hub-brand');
const {
  buildEventDetailSsr,
  buildOrganiserDetailSsr,
  buildOpportunityDetailSsr,
} = require('./listing-detail-ssr');
const eventSeriesPeers = require('./event-series-peers');

function buildRankingBadgeImageUrl(origin, opts) {
  const o = opts || {};
  return rankingBadgeImageUrl(origin, o.tier, o.period, {
    name: o.name || o.groupName || o.organiserName,
    organiserId: o.organiserId,
  });
}

function trimText(text, max) {
  const raw = String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return '';
  if (raw.length <= max) return raw;
  return raw.slice(0, max - 1).trim() + '…';
}

function absoluteUrl(origin, path) {
  const base = siteOrigin(origin);
  const p = String(path || '').startsWith('/') ? path : '/' + path;
  return base + p;
}

function buildOpenGraphTags(meta) {
  const image = meta.image || '';
  const tags = {
    'og:type': meta.ogType || 'website',
    'og:site_name': 'The Networker UK',
    'og:title': meta.title,
    'og:description': meta.description,
    'og:url': meta.canonical,
    'og:image': image,
    'twitter:card': image ? 'summary_large_image' : 'summary',
    'twitter:title': meta.title,
    'twitter:description': meta.description,
    'twitter:image': image || '',
  };
  if (image) {
    tags['og:image:secure_url'] = image;
    tags['og:image:alt'] = meta.title || 'The Networker UK';
  }
  return tags;
}

function isOnlineAttendance(ev) {
  const fmt = String(ev.meetingType || ev.format || '').toLowerCase();
  return fmt.includes('online') || fmt.includes('virtual');
}

function isHybridAttendance(ev) {
  const fmt = String(ev.meetingType || ev.format || '').toLowerCase();
  return fmt.includes('hybrid');
}

function isoDateValue(value) {
  if (!value) return '';
  const raw = String(value).trim();
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toISOString();
}

function buildEventPlaceLocation(ev) {
  const venueName = String(ev.venue || ev.venueName || '').trim();
  const city = String(ev.city || '').trim();
  const postcode = String(ev.postcode || '').trim();
  const street = String(ev.address || '').trim();
  const fallbackName = String(ev.location || '').trim();
  if (!venueName && !city && !postcode && !street && !fallbackName) return null;

  const address = {
    '@type': 'PostalAddress',
    addressCountry: 'GB',
  };
  if (street) address.streetAddress = street;
  if (city) address.addressLocality = city;
  if (postcode) address.postalCode = postcode;

  const place = {
    '@type': 'Place',
    name: venueName || fallbackName || [city, postcode].filter(Boolean).join(', ') || 'United Kingdom',
    address,
  };

  const lat = Number(ev.lat);
  const lng = Number(ev.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0)) {
    place.geo = {
      '@type': 'GeoCoordinates',
      latitude: lat,
      longitude: lng,
    };
  }

  return place;
}

function buildEventAvailability(ev, ticketSoldOut) {
  if (ev.isEventPast || ev.salesClosedReason === 'ended') {
    return 'https://schema.org/SoldOut';
  }
  if (ticketSoldOut || ev.isSoldOut || ev.salesClosedReason === 'sold_out') {
    return 'https://schema.org/SoldOut';
  }
  if (ev.isTicketSalesScheduled || ev.salesClosedReason === 'scheduled') {
    return 'https://schema.org/PreOrder';
  }
  return 'https://schema.org/InStock';
}

function laterIsoDate(a, b) {
  const aMs = Date.parse(a);
  const bMs = Date.parse(b);
  if (Number.isNaN(aMs)) return b;
  if (Number.isNaN(bMs)) return a;
  return aMs >= bMs ? a : b;
}

/**
 * When this offer becomes available. Google flags a missing offers.validFrom
 * even when sales are already open, so fall through to the listing dates.
 * Use the later of the public open (including platform soft launch) and this
 * tier's sale start, so a held launch and a later tier both stay date-restricted.
 */
function offerValidFrom(ev, ticket) {
  const scheduled = isoDateValue(ev && ev.ticketSalesOpensAt);
  const tierStart = ticket
    ? isoDateValue(ticket.saleStartsAt || ticket.saleStart || ticket.sale_starts_at)
    : '';
  if (scheduled && tierStart) return laterIsoDate(scheduled, tierStart);
  if (tierStart) return tierStart;
  if (scheduled) return scheduled;
  return isoDateValue(ev && (ev.publishedAt || ev.createdAt));
}

function withOfferValidFrom(offer, ev, ticket) {
  const validFrom = offerValidFrom(ev, ticket);
  if (validFrom) offer.validFrom = validFrom;
  return offer;
}

function buildEventOffers(ev, url) {
  const publicTickets = Array.isArray(ev.tickets)
    ? ev.tickets.filter((t) => t && !t.isAlumni)
    : [];

  if (publicTickets.length > 1) {
    return publicTickets.map((t) =>
      withOfferValidFrom(
        {
          '@type': 'Offer',
          name: t.name || t.label || 'Ticket',
          price: Number(t.priceNum) >= 0 ? Number(t.priceNum) : 0,
          priceCurrency: 'GBP',
          availability: buildEventAvailability(ev, Boolean(t.soldOut)),
          url,
        },
        ev,
        t
      )
    );
  }

  if (publicTickets.length === 1) {
    const t = publicTickets[0];
    return withOfferValidFrom(
      {
        '@type': 'Offer',
        name: t.name || t.label || 'Ticket',
        price: Number(t.priceNum) >= 0 ? Number(t.priceNum) : 0,
        priceCurrency: 'GBP',
        availability: buildEventAvailability(ev, Boolean(t.soldOut)),
        url,
      },
      ev,
      t
    );
  }

  if (ev.priceKey === 'enquire') return undefined;

  const isFree = ev.priceKey === 'free' || ev.hasFreeTickets || Number(ev.priceNum) === 0;
  const isPaid = Number(ev.priceNum) > 0 || ev.hasPaidTickets;

  // Google Event rich results expect an Offer — default to free when a £0 tier exists.
  const offer = {
    '@type': 'Offer',
    price: isPaid ? Number(ev.priceNum) || 0 : 0,
    priceCurrency: 'GBP',
    availability: buildEventAvailability(ev, false),
    url,
  };
  if (isFree && !isPaid) offer.name = 'Free entry';
  return withOfferValidFrom(offer, ev);
}

/** Google Event rich results expect Person or PerformingGroup, not Organization. */
function buildEventPerformer(ev, origin) {
  const name = String((ev && ev.organiser) || '').trim();
  if (!name) return null;
  const performer = {
    '@type': 'PerformingGroup',
    name,
  };
  if (ev.organiserSlug) {
    performer.url = absoluteUrl(origin, '/organisers/' + encodeURIComponent(ev.organiserSlug));
  }
  return performer;
}

function buildEventSchema(ev, origin) {
  const base = siteOrigin(origin);
  const slug = ev.slug || publicEventSlug({ slug: ev.slug, title: ev.title });
  const url = absoluteUrl(origin, '/events/' + encodeURIComponent(slug));
  const online = isOnlineAttendance(ev);
  const hybrid = isHybridAttendance(ev);
  const place = buildEventPlaceLocation(ev);
  const statusRaw = String(ev.status || ev.listingStatus || '').toLowerCase();

  let eventAttendanceMode = 'https://schema.org/OfflineEventAttendanceMode';
  if (hybrid) eventAttendanceMode = 'https://schema.org/MixedEventAttendanceMode';
  else if (online) eventAttendanceMode = 'https://schema.org/OnlineEventAttendanceMode';

  let eventStatus = 'https://schema.org/EventScheduled';
  if (statusRaw === 'cancelled' || statusRaw === 'canceled') {
    eventStatus = 'https://schema.org/EventCancelled';
  } else if (statusRaw === 'postponed') {
    eventStatus = 'https://schema.org/EventPostponed';
  }

  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Event',
    '@id': url + '#event',
    name: ev.title,
    description: trimText(ev.description, 500),
    url,
    eventAttendanceMode,
    eventStatus,
  };

  const startDate = isoDateValue(ev.dateRaw || ev.nextDate || ev.dateFieldRaw);
  const endDate = isoDateValue(ev.endDateRaw);
  if (startDate) schema.startDate = startDate;
  if (endDate) schema.endDate = endDate;

  if (hybrid && place) {
    schema.location = [place, { '@type': 'VirtualLocation', url }];
  } else if (online && !place) {
    schema.location = { '@type': 'VirtualLocation', url };
  } else if (place) {
    schema.location = place;
  } else if (online) {
    schema.location = { '@type': 'VirtualLocation', url };
  }

  if (ev.photo) {
    const imageUrl = ev.photo.startsWith('http') ? ev.photo : base + ev.photo;
    schema.image = [imageUrl];
  }

  if (ev.organiser) {
    const organizer = {
      '@type': 'Organization',
      name: ev.organiser,
    };
    if (ev.organiserSlug) {
      organizer.url = absoluteUrl(origin, '/organisers/' + encodeURIComponent(ev.organiserSlug));
    }
    if (ev.organiserLogo) {
      organizer.logo = ev.organiserLogo.startsWith('http')
        ? ev.organiserLogo
        : base + (ev.organiserLogo.startsWith('/') ? ev.organiserLogo : '/' + ev.organiserLogo);
    }
    schema.organizer = organizer;
  }

  const performer = buildEventPerformer(ev, origin);
  if (performer) schema.performer = performer;

  const offers = buildEventOffers(ev, url);
  if (offers) schema.offers = offers;

  return schema;
}

function buildOrganiserSchema(org, origin) {
  const slug = org.slug || publicOrganiserSlug(org);
  const url = absoluteUrl(origin, '/organisers/' + encodeURIComponent(slug));
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: org.name,
    description: trimText(org.description, 500),
    url,
  };

  if (org.photoUrl) schema.image = org.photoUrl;
  if (org.website) schema.sameAs = [org.website];

  if (org.rating > 0 && org.reviews > 0) {
    schema.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: String(org.rating),
      reviewCount: String(org.reviews),
      bestRating: '5',
      worstRating: '1',
    };
  }

  return schema;
}

/** Approved listings that were public but are no longer bookable — soft-land instead of HTTP 404. */
function canSoftLandEventRow(row) {
  if (!row) return false;
  if (String(row.approval_status || '').trim() !== 'Approved') return false;
  const status = String(row.status || '').toLowerCase();
  if (status === 'draft' || status === 'unpublished') return false;
  if (status === 'archived' || status === 'cancelled' || status === 'canceled') return true;
  // Past published rows that failed the published-only slug lookup still deserve a landing.
  return Boolean(isEventPast(row));
}

function buildSoftLandingEventMeta(row, organiser, origin) {
  const titleText = String((row && row.title) || 'Event').trim() || 'Event';
  const eventSlug =
    publicEventSlug({ slug: row.slug, title: row.title }) || String(row.slug || '').trim();
  if (!eventSlug) return null;

  const status = String(row.status || '').toLowerCase();
  const cancelled = status === 'cancelled' || status === 'canceled';
  const past = isEventPast(row) || status === 'archived';
  const dateLabel = formatEventDateLong(row && row.starts_at);
  const venue = String((row && (row.venue || row.location_label)) || '').trim();
  const city = String((row && row.city) || '').trim();
  const cityPath = networkingPathForCity(city);
  const customTitle = String((row && row.seo_title) || '').trim();
  const customDescription = String((row && row.seo_description) || '').trim();
  const endedTitle = cancelled
    ? 'This event was cancelled'
    : past
      ? 'This event has ended'
      : 'Event unavailable';

  let description = customDescription;
  if (!description) {
    if (cancelled) {
      description = `${titleText} was cancelled. Browse upcoming networking events on The Networker UK.`;
    } else if (dateLabel) {
      description =
        `${titleText} took place on ${dateLabel}` +
        (venue ? ` at ${venue}` : city ? ` in ${city}` : '') +
        '. Browse upcoming networking events on The Networker UK.';
    } else {
      description = `${titleText} has ended. Browse upcoming networking events on The Networker UK.`;
    }
  }

  // Keep thin past series dates out of the index. Editorial seo_title marks
  // one-off exhibitions (e.g. AgriScot) that should still answer date queries.
  const allowIndex = Boolean(customTitle) && past && !cancelled;

  const orgName = organiser ? String(organiser.name || '').trim() : '';
  const orgSlug = organiser ? publicOrganiserSlug(organiser) : '';
  const canonical = absoluteUrl(origin, '/events/' + encodeURIComponent(eventSlug));
  const image = absoluteUrl(origin, OG_SHARE_IMAGE);
  const pageTitle = customTitle
    ? /the networker uk/i.test(customTitle)
      ? customTitle
      : `${customTitle} | The Networker UK`
    : `${titleText} – The Networker UK`;
  const meta = {
    title: pageTitle,
    description: trimText(description, 160),
    canonical,
    image,
    ogType: 'article',
  };
  if (!allowIndex) meta.robots = 'noindex, follow';
  const breadcrumbs = buildBreadcrumbListSchema(
    [
      { name: 'Home', path: '/' },
      { name: 'Events', path: '/events/' },
      { name: titleText, path: '/events/' + encodeURIComponent(eventSlug) },
    ],
    origin
  );

  const cityHubUrl = cityPath ? absoluteUrl(origin, cityPath) : '';
  const endedText = cancelled
    ? 'This listing is no longer bookable. Explore upcoming events from this organiser or across The Networker UK.'
    : cityHubUrl
      ? `Tickets are no longer available. Browse upcoming networking in ${city || 'this city'} or leave a review if you attended.`
      : 'Tickets are no longer available. If you attended, use your review email link or sign in to leave feedback — otherwise browse upcoming events.';

  // Soft-landing hero: keep a real event photo when present — never Hub brand OG art.
  const rawHero = String((row && (row.image_url || row.photo_url)) || '').trim();
  const brandHero = /logo-networker-uk-og|logo-networker-uk-on-dark|networker-uk-og/i.test(rawHero);
  const placeholderHero = /event-placeholder|\/assets\/placeholders\//i.test(rawHero);
  let softLandingImageUrl = '';
  if (rawHero && !brandHero && !placeholderHero) {
    softLandingImageUrl = rawHero.startsWith('http')
      ? rawHero
      : absoluteUrl(origin, rawHero.startsWith('/') ? rawHero : '/' + rawHero);
  }

  return {
    ok: true,
    type: 'event',
    slug: eventSlug,
    softLanding: true,
    ...meta,
    openGraph: buildOpenGraphTags(meta),
    schema: buildSchemaGraphFromParts([breadcrumbs], origin),
    breadcrumbs: breadcrumbs.itemListElement,
    detailSsr: {
      title: titleText,
      trail: titleText,
      date: dateLabel,
      time: '',
      city,
      venue,
      address: '',
      locationLine: String((row && (row.location_label || row.city)) || '').trim(),
      price: '',
      category: '',
      format: '',
      about: description,
      hostName: orgName,
      hostUrl: orgSlug
        ? absoluteUrl(origin, '/organisers/' + encodeURIComponent(orgSlug))
        : '',
      imageUrl: softLandingImageUrl,
      ended: true,
      softLandingCheckout: true,
      cancelled: cancelled,
      endedTitle,
      endedText,
      browseEventsUrl: cityHubUrl || absoluteUrl(origin, '/events/'),
      canonical,
    },
  };
}

/**
 * Recurring series: point every non-primary date at the soonest upcoming peer so
 * Google stops treating numbered occurrence URLs as competing duplicates.
 */
async function applySeriesSeoCanonical(meta, row, origin) {
  if (!meta || !row) return meta;
  const seriesGroupId = String(row.series_group_id || '').trim();
  if (!seriesGroupId) return meta;

  try {
    // Resolve through the module object so tests can stub getSupabaseAdmin.
    const supabase = require('./supabase');
    const sb = supabase.getSupabaseAdmin();
    const peers = await eventSeriesPeers.fetchSeriesPeerRows(sb, row);
    const primary = eventSeriesPeers.pickSeriesSeoPrimaryRow(peers);
    if (!primary || primary.id === row.id) return meta;

    const primarySlug = publicEventSlug({ slug: primary.slug, title: primary.title });
    if (!primarySlug) return meta;

    const canonical = absoluteUrl(origin, '/events/' + encodeURIComponent(primarySlug));
    meta.canonical = canonical;
    if (!meta.robots || !/\bnoindex\b/i.test(String(meta.robots))) {
      meta.robots = 'noindex, follow';
    }
    if (meta.openGraph) {
      meta.openGraph = Object.assign({}, meta.openGraph, { 'og:url': canonical });
    }
    if (meta.detailSsr && typeof meta.detailSsr === 'object') {
      meta.detailSsr = Object.assign({}, meta.detailSsr, { canonical });
    }
    return meta;
  } catch (err) {
    console.error(
      'series_seo_canonical_failed',
      err && err.message ? err.message : err
    );
    return meta;
  }
}

async function buildEventMeta(slug, origin) {
  if (!isSupabaseConfigured()) return null;
  const sb = getSupabaseAdmin();
  let row = await fetchPublishedEventBySlug(sb, slug);
  let softLandingOnly = false;
  if (!row) {
    const loose = await fetchEventRowBySlugLoose(sb, slug);
    if (!canSoftLandEventRow(loose)) return null;
    row = loose;
    softLandingOnly = true;
  }

  const [orgRes, ticketsRes] = await Promise.all([
    row.organiser_id
      ? sb
          .from('organisers')
          .select(
            'id, name, slug, photo_url, listing_status, verification_status, average_rating, review_count, website'
          )
          .eq('id', row.organiser_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    softLandingOnly
      ? Promise.resolve({ data: [], error: null })
      : sb
          .from('tickets')
          .select(
            'id, event_id, price, quantity, name, ticket_type, description, sale_ends_at, sale_starts_at, status, visibility'
          )
          .eq('event_id', row.id),
  ]);
  if (orgRes.error) throw new Error(orgRes.error.message);
  if (ticketsRes.error) throw new Error(ticketsRes.error.message);

  const organiser = orgRes.data || null;
  if (softLandingOnly) {
    return applySeriesSeoCanonical(
      buildSoftLandingEventMeta(row, organiser, origin),
      row,
      origin
    );
  }
  if (organiser && !isPublicEvent(row, organiser)) {
    if (canSoftLandEventRow(row)) {
      return applySeriesSeoCanonical(
        buildSoftLandingEventMeta(row, organiser, origin),
        row,
        origin
      );
    }
    return null;
  }

  const tickets = (ticketsRes.data || []).map((t) => ({ ...t, _registrationCount: 0 }));
  const ev = rowToEvent(row, organiser, tickets);
  ev.publishedAt = row.published_at || null;
  const eventSlug = ev.slug || publicEventSlug({ slug: row.slug, title: row.title });
  if (!eventSlug) return null;

  const customTitle = String((row && row.seo_title) || '').trim();
  const customDescription = String((row && row.seo_description) || '').trim();
  const title = customTitle
    ? /the networker uk/i.test(customTitle)
      ? customTitle
      : `${customTitle} | The Networker UK`
    : `${ev.title} – The Networker UK`;
  const bits = [
    ev.dateLine || ev.date,
    ev.location || ev.city,
    ev.organiser ? `by ${ev.organiser}` : '',
    ev.priceKey === 'enquire'
      ? ''
      : ev.price && ev.price !== 'Free'
        ? ev.price
        : ev.priceKey === 'free'
          ? 'Free'
          : '',
  ].filter(Boolean);
  const description =
    customDescription ||
    trimText(ev.description, 120) ||
    `Book ${ev.title} on The Networker UK. ${bits.join(' · ')}`.trim();

  const canonical = absoluteUrl(origin, '/events/' + encodeURIComponent(eventSlug));
  const image = ev.photo
    ? ev.photo.startsWith('http')
      ? ev.photo
      : absoluteUrl(origin, ev.photo.startsWith('/') ? ev.photo : '/' + ev.photo)
    : absoluteUrl(origin, OG_SHARE_IMAGE);

  const meta = {
    title,
    description: trimText(description, 160),
    canonical,
    image,
    ogType: 'article',
  };

  const eventSchema = buildEventSchema(ev, origin);
  const breadcrumbs = buildBreadcrumbListSchema(
    [
      { name: 'Home', path: '/' },
      { name: 'Events', path: '/events/' },
      { name: ev.title, path: '/events/' + encodeURIComponent(eventSlug) },
    ],
    origin
  );

  return applySeriesSeoCanonical(
    {
      ok: true,
      type: 'event',
      slug: eventSlug,
      ...meta,
      openGraph: buildOpenGraphTags(meta),
      schema: buildSchemaGraphFromParts([eventSchema, breadcrumbs], origin),
      breadcrumbs: breadcrumbs.itemListElement,
      detailSsr: buildEventDetailSsr(ev, origin),
    },
    row,
    origin
  );
}

const OPPORTUNITY_TYPE_LABELS = {
  franchise: 'Franchise',
  'side-hustle': 'Side hustle',
  partnership: 'Partnership',
  affiliate: 'Affiliate',
  networking: 'Networking group / Ambassador',
  'network-marketing': 'Network marketing',
  'business-opportunity': 'Business opportunity',
  distributorship: 'Distributorship / Reseller',
};

function buildOpportunitySchema(item, origin) {
  const oppSlug = item.slug || publicOpportunitySlug(item);
  const url = absoluteUrl(origin, '/opportunities/' + encodeURIComponent(oppSlug));
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: item.title,
    description: trimText(item.desc || item.description, 500),
    url,
    category: OPPORTUNITY_TYPE_LABELS[item.type] || item.type || 'Business opportunity',
  };
  if (item.imageUrl) {
    schema.image = item.imageUrl.startsWith('http')
      ? item.imageUrl
      : absoluteUrl(origin, item.imageUrl.startsWith('/') ? item.imageUrl : '/' + item.imageUrl);
  }
  if (item.host) {
    schema.brand = { '@type': 'Organization', name: item.host };
  }
  schema.offers = {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'GBP',
    availability: 'https://schema.org/InStock',
    url,
    description: 'Enquire for investment details',
  };
  return schema;
}

async function buildOpportunityMeta(slug, origin) {
  if (!isSupabaseConfigured()) return null;
  const { getPublishedOpportunityBySlug } = require('./supabase-opportunities');
  const item = await getPublishedOpportunityBySlug(slug);
  if (!item) return null;

  const oppSlug = item.slug || publicOpportunitySlug(item);
  if (!oppSlug) return null;

  const typeLabel = OPPORTUNITY_TYPE_LABELS[item.type] || 'Business opportunity';
  const title = `${item.title} – ${typeLabel} – The Networker UK`;
  const description =
    trimText(item.desc, 160) ||
    `${item.title} — ${typeLabel} listed by ${item.host || 'The Networker UK'}. Enquire on The Networker UK.`;

  const canonical = absoluteUrl(origin, '/opportunities/' + encodeURIComponent(oppSlug));
  const image = item.imageUrl
    ? item.imageUrl.startsWith('http')
      ? item.imageUrl
      : absoluteUrl(origin, item.imageUrl.startsWith('/') ? item.imageUrl : '/' + item.imageUrl)
    : absoluteUrl(origin, OG_SHARE_IMAGE);

  const meta = {
    title,
    description: trimText(description, 160),
    canonical,
    image,
    ogType: 'article',
  };

  const opportunitySchema = buildOpportunitySchema(item, origin);
  const breadcrumbs = buildBreadcrumbListSchema(
    [
      { name: 'Home', path: '/' },
      { name: 'Opportunities', path: '/opportunities/' },
      { name: item.title, path: '/opportunities/' + encodeURIComponent(oppSlug) },
    ],
    origin
  );

  return {
    ok: true,
    type: 'opportunity',
    slug: oppSlug,
    ...meta,
    openGraph: buildOpenGraphTags(meta),
    schema: buildSchemaGraphFromParts([opportunitySchema, breadcrumbs], origin),
    breadcrumbs: breadcrumbs.itemListElement,
    detailSsr: buildOpportunityDetailSsr(item, origin),
  };
}

async function fetchOrganiserUpcomingForSsr(org) {
  if (!org || !org.id || !isSupabaseConfigured()) return [];
  try {
    const sb = getSupabaseAdmin();
    const nowIso = new Date().toISOString();
    const { data, error } = await sb
      .from('events')
      .select('id, title, slug, starts_at, city, venue, location_label, status, approval_status, published_at')
      .eq('organiser_id', org.id)
      .eq('status', 'published')
      .eq('approval_status', 'Approved')
      .not('published_at', 'is', null)
      .gte('starts_at', nowIso)
      .order('starts_at', { ascending: true })
      .limit(8);
    if (error || !data) return [];
    return data.map(function (row) {
      return {
        title: row.title,
        slug: row.slug,
        date: row.starts_at
          ? new Date(row.starts_at).toLocaleDateString('en-GB', {
              weekday: 'short',
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })
          : '',
        city: row.city || row.location_label || '',
        venue: row.venue || '',
        starts_at: row.starts_at,
      };
    });
  } catch (e) {
    console.error('organiser_ssr_upcoming_failed', e && e.message ? e.message : e);
    return [];
  }
}

async function buildOrganiserMeta(slug, origin) {
  const org = await getPublicOrganiserForSeo(slug);
  if (!org || !org.slug) return null;

  const title = `${org.name} – Networking organiser – The Networker UK`;
  const description =
    trimText(org.description, 160) ||
    `${org.name} on The Networker UK — browse upcoming networking events and book tickets.`;

  const canonical = absoluteUrl(origin, '/organisers/' + encodeURIComponent(org.slug));
  const image = org.photoUrl || absoluteUrl(origin, OG_SHARE_IMAGE);

  const meta = {
    title,
    description,
    canonical,
    image,
    ogType: 'profile',
  };

  const organiserSchema = buildOrganiserSchema(org, origin);
  const breadcrumbs = buildBreadcrumbListSchema(
    [
      { name: 'Home', path: '/' },
      { name: 'Events', path: '/events/' },
      { name: org.name, path: '/organisers/' + encodeURIComponent(org.slug) },
    ],
    origin
  );
  const upcoming = await fetchOrganiserUpcomingForSsr(org);

  return {
    ok: true,
    type: 'organiser',
    slug: org.slug,
    ...meta,
    openGraph: buildOpenGraphTags(meta),
    schema: buildSchemaGraphFromParts([organiserSchema, breadcrumbs], origin),
    breadcrumbs: breadcrumbs.itemListElement,
    detailSsr: buildOrganiserDetailSsr(org, origin, upcoming),
  };
}

function buildStaticPageMeta(pageKey, origin) {
  const cfg = getStaticPageConfig(pageKey);
  if (!cfg) return null;

  const canonical = absoluteUrl(origin, cfg.path);
  const image = absoluteUrl(origin, cfg.image || OG_SHARE_IMAGE);
  const meta = {
    title: cfg.title,
    description: trimText(cfg.description, 160),
    canonical,
    image,
    ogType: cfg.ogType || 'website',
  };

  return {
    ok: true,
    type: 'page',
    page: String(pageKey || '').toLowerCase(),
    ...meta,
    openGraph: buildOpenGraphTags(meta),
    schema: buildSchemaGraph(String(pageKey || '').toLowerCase(), origin),
  };
}

/** Cities whose Search Console queries are “business networking events in {city}”. */
const BUSINESS_NETWORKING_EVENTS_TITLE_SLUGS = new Set([
  'glasgow',
  'bristol',
  'edinburgh',
  'manchester',
]);

function usesBusinessNetworkingEventsTitle(slug) {
  return BUSINESS_NETWORKING_EVENTS_TITLE_SLUGS.has(String(slug || '').trim().toLowerCase());
}

function networkingRegionTitle(region, year) {
  if (region.slug === 'online') return `Online Networking Events ${year} | The Networker UK`;
  if (usesBusinessNetworkingEventsTitle(region.slug)) {
    return `Business networking events in ${region.name} ${year} | The Networker UK`;
  }
  return `Networking in ${region.name} ${year} | The Networker UK`;
}

function networkingRegionPageName(region, year) {
  if (region.slug === 'online') return `Online networking events ${year}`;
  if (usesBusinessNetworkingEventsTitle(region.slug)) {
    return `Business networking events in ${region.name} ${year}`;
  }
  return `Networking in ${region.name} ${year}`;
}

async function buildNetworkingRegionMeta(slug, origin) {
  const region = getNetworkingRegion(slug);
  if (!region) return null;

  const { directoryCalendarYear } = require('./directory-calendar-year');
  const year = directoryCalendarYear();
  const canonical = absoluteUrl(origin, region.path);
  const image = absoluteUrl(origin, OG_SHARE_IMAGE);
  const ssr = await buildNetworkingRegionSsr(slug, origin);
  const eventCount = Number(ssr.total) || 0;
  const dateCount = Number(ssr.dateTotal) || eventCount;
  const copy = buildNetworkingRegionSeoCopy(
    region,
    eventCount,
    dateCount,
    ssr.organiserNames || []
  );
  let editorial = {
    sceneHtml: '',
    organisersHtml: '',
    hubsHtml: '',
    listingsHeading: '',
  };
  try {
    const { getSupabaseAdmin, isSupabaseConfigured } = require('./supabase');
    const sb = isSupabaseConfigured() ? getSupabaseAdmin() : null;
    editorial = await buildCityEditorialBlocks(region.slug, sb);
  } catch (e) {
    /* editorial is optional */
  }
  const { getNearbyCountiesForCity } = require('./networking-city-counties');
  const nearbyCountySlugs =
    region.areaType === 'city' || region.areaType === 'London area'
      ? getNearbyCountiesForCity(region.slug)
      : [];
  const nearbyCounties = nearbyCountySlugs
    .map(function (countySlug) {
      return getNetworkingRegion(countySlug);
    })
    .filter(Boolean);
  const datesBeyondListings = dateCount > eventCount && eventCount > 0;
  const countBit = datesBeyondListings
    ? `${eventCount} ${eventCount === 1 ? 'listing' : 'listings'} covering ${dateCount} dates`
    : eventCount > 0
      ? `${eventCount} upcoming ${eventCount === 1 ? 'listing' : 'listings'}`
      : '';

  // Keep meta descriptions in the ~120–160 band Bing/GSC audits expect, while
  // leading with the same city / “business networking events” phrasing as the title.
  let description = trimText(copy.answerText, 160);
  if (usesBusinessNetworkingEventsTitle(region.slug)) {
    const opener =
      eventCount > 0
        ? `Business networking events in ${region.name}: browse ${countBit}.`
        : `Business networking events in ${region.name}.`;
    description = trimText(
      `${opener} Breakfasts, evening mixers, workshops and organiser groups — filter by date and price, then book on The Networker UK.`,
      160
    );
  } else if (eventCount > 0 && region.slug !== 'online') {
    description = trimText(
      `Networking in ${region.name}: browse ${countBit}. Find breakfast meetings, mixers, workshops and local groups — filter by date and price, then book on The Networker UK.`,
      160
    );
  } else if (eventCount > 0 && region.slug === 'online') {
    description = trimText(
      `Browse ${countBit} of online networking — webinars, hybrid sessions and virtual meetings. Filter by date and price, then book on The Networker UK.`,
      160
    );
  }

  const title = networkingRegionTitle(region, year);
  const meta = { title, description, canonical, image, ogType: 'website' };
  const pageName = networkingRegionPageName(region, year);
  const about =
    region.areaType === 'county'
      ? {
          '@type': 'Place',
          name: region.name,
          address: {
            '@type': 'PostalAddress',
            addressRegion: region.name,
            addressCountry: 'GB',
          },
        }
      : {
          '@type': 'Place',
          name: region.name,
          address: {
            '@type': 'PostalAddress',
            addressLocality: region.name,
            addressCountry: 'GB',
          },
        };
  const collectionPage = {
    '@type': 'CollectionPage',
    '@id': canonical + '#directory',
    url: canonical,
    name: pageName,
    description,
    isPartOf: {
      '@type': 'WebSite',
      name: 'The Networker UK',
      url: absoluteUrl(origin, '/'),
    },
    about,
  };
  const breadcrumbs = buildBreadcrumbListSchema(
    [
      { name: 'Home', path: '/' },
      { name: 'Networking', path: '/events/' },
      { name: region.name, path: region.path },
    ],
    origin
  );

  const schemaParts = [collectionPage, breadcrumbs];
  if (ssr.itemList) schemaParts.push(ssr.itemList);
  const faqSchema = buildNetworkingRegionFaqSchema(copy.faqs, canonical);
  if (faqSchema) schemaParts.push(faqSchema);

  return {
    ok: true,
    type: 'networking-region',
    slug: region.slug,
    region: {
      slug: region.slug,
      name: region.name,
      location: region.location,
      path: region.path,
      areaType: region.areaType || 'city',
      year,
    },
    listingsHtml: ssr.listingsHtml,
    listingsTotal: eventCount,
    dateTotal: dateCount,
    listingsHeading: editorial.listingsHeading || '',
    sceneHtml: editorial.sceneHtml || '',
    organisersHtml: editorial.organisersHtml || '',
    hubsHtml: editorial.hubsHtml || '',
    answerText: copy.answerText,
    faqHtml: copy.faqHtml,
    nearbyCounties: nearbyCounties.map(function (county) {
      return { slug: county.slug, name: county.name, path: county.path };
    }),
    ...meta,
    openGraph: buildOpenGraphTags(meta),
    schema: buildSchemaGraphFromParts(schemaParts, origin),
    breadcrumbs: breadcrumbs.itemListElement,
  };
}

async function buildNetworkingNicheMeta(slug, origin) {
  const {
    getNetworkingNiche,
    buildNetworkingNicheSeoCopy,
    buildNetworkingNicheFaqSchema,
  } = require('./networking-niches');
  const { buildNetworkingNicheSsr } = require('./networking-niche-ssr');
  const niche = getNetworkingNiche(slug);
  if (!niche) return null;

  const { directoryCalendarYear } = require('./directory-calendar-year');
  const year = directoryCalendarYear();
  const canonical = absoluteUrl(origin, niche.path);
  const image = absoluteUrl(origin, OG_SHARE_IMAGE);
  const ssr = await buildNetworkingNicheSsr(niche.slug, origin);
  const eventCount = Number(ssr.total) || 0;
  const dateCount = Number(ssr.dateTotal) || eventCount;
  const copy = buildNetworkingNicheSeoCopy(niche, eventCount);

  const countBit =
    dateCount > eventCount && eventCount > 0
      ? `${eventCount} listings covering ${dateCount} dates`
      : `${eventCount} upcoming listings`;
  const description = trimText(
    eventCount > 0
      ? `${niche.heading} in the UK: browse ${countBit}. ${niche.tagline}`
      : `${niche.heading} in the UK. ${niche.tagline}`,
    160
  );
  const title = `${niche.heading} UK ${year} | The Networker UK`;
  const meta = { title, description, canonical, image, ogType: 'website' };
  const collectionPage = {
    '@type': 'CollectionPage',
    '@id': canonical + '#directory',
    url: canonical,
    name: `${niche.heading} ${year}`,
    description,
    isPartOf: {
      '@type': 'WebSite',
      name: 'The Networker UK',
      url: absoluteUrl(origin, '/'),
    },
    about: { '@type': 'Thing', name: niche.name },
  };
  const breadcrumbs = buildBreadcrumbListSchema(
    [
      { name: 'Home', path: '/' },
      { name: 'Networking', path: '/events/' },
      { name: niche.heading, path: niche.path },
    ],
    origin
  );

  const schemaParts = [collectionPage, breadcrumbs];
  if (ssr.itemList) schemaParts.push(ssr.itemList);
  const faqSchema = buildNetworkingNicheFaqSchema(copy.faqs, canonical);
  if (faqSchema) schemaParts.push(faqSchema);

  return {
    ok: true,
    type: 'networking-niche',
    slug: niche.slug,
    niche: {
      slug: niche.slug,
      nicheId: niche.nicheId,
      name: niche.name,
      heading: niche.heading,
      kicker: niche.kicker,
      path: niche.path,
      year,
    },
    relatedNiches: require('./networking-niches')
      .listNetworkingNiches()
      .filter((other) => other.slug !== niche.slug)
      .map((other) => ({ name: other.name, path: other.path })),
    listingsHtml: ssr.listingsHtml,
    listingsTotal: eventCount,
    dateTotal: dateCount,
    answerText: copy.answerText,
    faqHtml: copy.faqHtml,
    ...meta,
    openGraph: buildOpenGraphTags(meta),
    schema: buildSchemaGraphFromParts(schemaParts, origin),
    breadcrumbs: breadcrumbs.itemListElement,
  };
}

async function buildOpportunityIndustryMeta(slug, origin) {
  const industry = getOpportunityIndustry(slug);
  if (!industry) return null;

  const { directoryCalendarYear } = require('./directory-calendar-year');
  const year = directoryCalendarYear();
  const canonical = absoluteUrl(origin, industry.path);
  const image = absoluteUrl(origin, OG_SHARE_IMAGE);
  const listingCount = await countPublishedOpportunitiesByCategory(industry.id);
  const copy = buildOpportunityIndustrySeoCopy(industry, listingCount);

  let description = trimText(copy.answerText, 160);
  if (listingCount > 0) {
    description = trimText(
      `${industry.label} business opportunities: browse ${listingCount} live franchises, side hustles and partnerships on The Networker UK.`,
      160
    );
  }

  const title = `${industry.label} Business Opportunities ${year} | The Networker UK`;
  const meta = { title, description, canonical, image, ogType: 'website' };
  const collectionPage = {
    '@type': 'CollectionPage',
    '@id': canonical + '#directory',
    url: canonical,
    name: `${industry.label} business opportunities ${year}`,
    description,
    isPartOf: {
      '@type': 'WebSite',
      name: 'The Networker UK',
      url: absoluteUrl(origin, '/'),
    },
    about: {
      '@type': 'Thing',
      name: industry.label,
    },
  };
  const breadcrumbs = buildBreadcrumbListSchema(
    [
      { name: 'Home', path: '/' },
      { name: 'Business opportunities', path: '/opportunities/' },
      { name: industry.label, path: industry.path },
    ],
    origin
  );

  const schemaParts = [collectionPage, breadcrumbs];
  const faqSchema = buildOpportunityIndustryFaqSchema(copy.faqs, canonical);
  if (faqSchema) schemaParts.push(faqSchema);

  return {
    ok: true,
    type: 'opportunity-industry',
    slug: industry.id,
    industry: {
      id: industry.id,
      label: industry.label,
      path: industry.path,
      year,
    },
    listingsTotal: listingCount,
    answerText: copy.answerText,
    faqHtml: copy.faqHtml,
    ...meta,
    openGraph: buildOpenGraphTags(meta),
    schema: buildSchemaGraphFromParts(schemaParts, origin),
    breadcrumbs: breadcrumbs.itemListElement,
  };
}

async function buildRankingBadgeMeta(lookup, origin) {
  const key = String(lookup || '').trim();
  const base = siteOrigin(origin);
  const report = await getPublicRankingLeaderboard().catch(() => null);
  const entries = (report && report.entries) || [];
  let entry = null;
  if (key && key !== 'default') {
    const keyLower = key.toLowerCase();
    entry =
      entries.find((row) => String(row.organiser?.id || '') === key) ||
      entries.find((row) => String(row.organiser?.slug || '').toLowerCase() === keyLower) ||
      null;
  }

  if (!entry) {
    const title = 'Ranking badge – The Networker UK';
    const description =
      'Share your Top 10, Top 25 or Top 50 networking group ranking badge from The Networker UK.';
    const canonical = absoluteUrl(origin, '/rankings/badge');
    const meta = {
      ok: true,
      type: 'ranking-badge',
      title,
      description,
      canonical,
      image: absoluteUrl(origin, OG_SHARE_IMAGE),
      ogType: 'website',
    };
    return { ...meta, openGraph: buildOpenGraphTags(meta) };
  }

  const org = entry.organiser || {};
  const badgeLabel = entry.cardLabel || entry.displayLabel || entry.label || 'Top ranking';
  const name = org.name || 'Networking group';
  const title = `${name} — ${badgeLabel} | The Networker UK`;
  const description = `${name} is recognised as a ${badgeLabel} on The Networker UK — ranked by attendee ratings, then review rate.`;
  const qs = new URLSearchParams();
  if (org.id) qs.set('id', org.id);
  else if (org.slug) qs.set('slug', org.slug);
  const canonical = absoluteUrl(origin, '/rankings/badge' + (qs.toString() ? '?' + qs.toString() : ''));
  const image = buildRankingBadgeImageUrl(base, {
    tier: entry.tier,
    period: entry.periodLabel,
    organiserId: org.id,
    name,
  });
  const meta = {
    ok: true,
    type: 'ranking-badge',
    title,
    description,
    canonical,
    image,
    ogType: 'website',
    ranking: {
      tier: entry.tier,
      rank: entry.rank,
      periodLabel: entry.periodLabel,
      cardLabel: badgeLabel,
      organiserName: name,
    },
  };
  return { ...meta, openGraph: buildOpenGraphTags(meta) };
}

const SEO_META_CACHE_TTL_MS = 60_000;
const seoMetaCache = new Map();

function seoMetaCacheKey(type, slug, origin) {
  return String(type || '').toLowerCase() + '|' + String(slug || '').trim() + '|' + siteOrigin(origin);
}

function clearSeoMetaCache() {
  seoMetaCache.clear();
}

async function buildSeoMetaUncached(type, slug, origin) {
  const t = String(type || '').toLowerCase();
  const s = String(slug || '').trim();
  if (t === 'page') return buildStaticPageMeta(s, origin);
  if (t === 'ranking-badge') return buildRankingBadgeMeta(s || 'default', origin);
  if (!s) return null;
  if (t === 'event') return buildEventMeta(s, origin);
  if (t === 'organiser') return buildOrganiserMeta(s, origin);
  if (t === 'opportunity') return buildOpportunityMeta(s, origin);
  if (t === 'networking-region') return await buildNetworkingRegionMeta(s, origin);
  if (t === 'networking-niche') return await buildNetworkingNicheMeta(s, origin);
  if (t === 'opportunity-industry') return await buildOpportunityIndustryMeta(s, origin);
  return null;
}

async function buildSeoMeta(type, slug, origin) {
  const key = seoMetaCacheKey(type, slug, origin);
  const hit = seoMetaCache.get(key);
  if (hit && hit.value !== undefined && hit.expires > Date.now()) return hit.value;
  if (hit && hit.inflight) return hit.inflight;

  const inflight = buildSeoMetaUncached(type, slug, origin)
    .then((value) => {
      seoMetaCache.set(key, { expires: Date.now() + SEO_META_CACHE_TTL_MS, value, inflight: null });
      return value;
    })
    .catch((err) => {
      const current = seoMetaCache.get(key);
      if (current && current.inflight) seoMetaCache.delete(key);
      throw err;
    });
  seoMetaCache.set(key, { expires: 0, value: undefined, inflight });
  return inflight;
}

module.exports = {
  buildSeoMeta,
  buildEventMeta,
  buildEventSchema,
  buildSoftLandingEventMeta,
  applySeriesSeoCanonical,
  buildOrganiserMeta,
  buildOpportunityMeta,
  buildStaticPageMeta,
  buildNetworkingRegionMeta,
  networkingRegionTitle,
  networkingRegionPageName,
  usesBusinessNetworkingEventsTitle,
  buildOpportunityIndustryMeta,
  buildRankingBadgeMeta,
  absoluteUrl,
  trimText,
  clearSeoMetaCache,
};
